import { createRequire } from 'node:module'
import {
  DEFAULT_AI_CONFIG,
  DEFAULT_HATCH_PET_AGENT_CONFIG,
  DEFAULT_MAX_CONVERSATIONS,
  DEFAULT_MAX_HISTORY_MESSAGES,
  DEFAULT_REQUEST_TIMEOUT_MS,
  MAX_CONVERSATION_ID_CHARS,
  MAX_USER_MESSAGE_CHARS,
  StructuredToolArgumentsError,
  assertProviderByteLimit,
  assertProviderConfigPayload,
  buildEffectiveVisionConfig,
  classifyConnectionError,
  createHatchPetAgentPublicConfig,
  createLinkedAbortSignal,
  createProviderError,
  createProviderOperationDetails,
  createProviderResponseParseError,
  createTimeoutError,
  findOwnerFieldOverrides,
  getBehaviorToolDefinition,
  getCapabilitySecretRef,
  getConfigLogDetails,
  getScopedProviderModelCatalog,
  isOptionalModelsProbeStatus,
  isPlainObject,
  isStreamingUnsupportedProviderResponse,
  joinUrl,
  mergeHatchPetConfigWithoutDisplayDowngrade,
  normalizeCompletionConfig,
  normalizeConfig,
  normalizeEndpointForLog,
  normalizeHatchPetAgentConfig,
  normalizeVisionConfig,
  providerErrorDiagnostic,
  raceWithLinkedAbort,
  resolveRuntimeProviderConfig,
  safeTransportDiagnostic,
  sanitizeBaseUrlForDisplay,
  sanitizeDiagnosticText,
  validateProviderConfigInput
} from './provider/config-helpers.js'
import {
  classifyProviderResponse,
  consumeOpenAiSseStream,
  extractDiscoveredModelIds,
  hasReadableStreamBody,
  normalizeProviderResponseLimits,
  parseChatResult,
  parseNamedToolCall,
  readJsonBody,
  readSniffedJsonBody,
  readStreamTextChunks,
  replayPrefetchedTextChunks,
  sniffProviderResponseBody,
  validateStructuredToolDefinition
} from './provider/stream-parser.js'
import {
  assertValidConversationId,
  createHistoryStore,
  normalizeConversationId,
  normalizeConversationStore
} from './provider/history-store.js'

const require = createRequire(import.meta.url)
const crypto = require('crypto')
const { createSavedProviderModelCatalog } = require('../../../../packages/shared/runtime/provider-model-catalog.cjs')

const probeAvailableModels = async ({ config, fetchImpl, apiKey, requestTimeoutMs, responseLimits }) => {
  if (config.provider !== 'openai-compatible') {
    return {
      modelsProbe: 'failed',
      availableModels: [],
      currentModelDiscovered: false
    }
  }
  if (typeof fetchImpl !== 'function') {
    return {
      modelsProbe: 'failed',
      availableModels: [],
      currentModelDiscovered: false
    }
  }

  let response
  const linkedSignal = createLinkedAbortSignal(null, requestTimeoutMs)
  try {
    response = await raceWithLinkedAbort(fetchImpl(joinUrl(config.baseUrl, '/models'), {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json'
      },
      signal: linkedSignal.signal
    }), linkedSignal)
    if (!response || typeof response.ok !== 'boolean') {
      return {
        modelsProbe: 'failed',
        availableModels: [],
        currentModelDiscovered: false
      }
    }

    if (!response.ok) {
      const status = Number(response.status) || 0
      if (status === 408 || status === 504) {
        return { modelsProbe: 'timed_out', modelsProbeMessage: 'AI provider model discovery timed out', availableModels: [], currentModelDiscovered: false }
      }
      if ([401, 403, 404, 405, 501].includes(status)) {
        return {
          modelsProbe: 'unavailable',
          modelsProbeMessage: 'AI provider is reachable, but the optional /models probe is unavailable',
          availableModels: [],
          currentModelDiscovered: false
        }
      }
      if (status === 429) {
        return { modelsProbe: 'rate_limited', modelsProbeMessage: 'AI provider rate limit exceeded', availableModels: [], currentModelDiscovered: false }
      }
      if (status >= 500) {
        return { modelsProbe: 'provider_unavailable', modelsProbeMessage: 'AI provider is temporarily unavailable', availableModels: [], currentModelDiscovered: false }
      }
      return {
        modelsProbe: 'failed',
        modelsProbeMessage: 'AI provider model discovery failed',
        availableModels: [],
        currentModelDiscovered: false
      }
    }

    const parsed = await readJsonBody(response, linkedSignal, responseLimits.jsonBytes)
    if (!parsed.ok) {
      return {
        modelsProbe: 'failed',
        modelsProbeMessage: 'AI provider model discovery failed',
        availableModels: [],
        currentModelDiscovered: false
      }
    }
    if (!isPlainObject(parsed.body) || !Array.isArray(parsed.body.data)) {
      return {
        modelsProbe: 'unavailable',
        modelsProbeMessage: 'AI provider is reachable, but the optional /models probe is unavailable',
        availableModels: [],
        currentModelDiscovered: false
      }
    }
    const availableModels = extractDiscoveredModelIds(parsed.body, { secrets: [apiKey], sort: false })

    return {
      modelsProbe: 'ok',
      modelsProbeMessage: 'AI provider model discovery succeeded',
      availableModels,
      currentModelDiscovered: availableModels.includes(String(config.model || '').trim())
    }
  } catch (error) {
    const timedOut = error?.name === 'TimeoutError' || linkedSignal.isTimeout()
    return {
      modelsProbe: timedOut ? 'timed_out' : 'failed',
      modelsProbeMessage: timedOut ? 'AI provider model discovery timed out' : 'AI provider model discovery failed',
      availableModels: [],
      currentModelDiscovered: false
    }
  } finally {
    linkedSignal.clear()
  }
}

const createAiService = ({
  settingsService,
  secretService,
  fetchImpl = globalThis.fetch,
  requestTimeoutMs = DEFAULT_REQUEST_TIMEOUT_MS,
  maxHistoryMessages = DEFAULT_MAX_HISTORY_MESSAGES,
  maxConversations = DEFAULT_MAX_CONVERSATIONS,
  providerResponseLimits = {},
  conversationStore = null,
  appLogService,
  idFactory = () => crypto.randomUUID()
}) => {
  if (!settingsService) throw new Error('settingsService is required')
  if (!secretService) throw new Error('secretService is required')

  const historyLimit = Math.max(0, Number(maxHistoryMessages) || 0)
  const conversationLimit = Math.max(0, Number(maxConversations) || 0)
  const responseLimits = normalizeProviderResponseLimits(providerResponseLimits)
  const historyStore = createHistoryStore({
    settingsService,
    conversationStore,
    historyLimit,
    conversationLimit
  })

  const createRequestId = (value = '') => {
    const requested = String(value || '').replace(/[\u0000-\u001F\u007F]/g, '').trim().slice(0, 120)
    if (requested) return requested
    const generated = String(idFactory?.() || '').replace(/[\u0000-\u001F\u007F]/g, '').trim().slice(0, 120)
    return generated || `ai-${Date.now().toString(36)}`
  }

  const getRawConfig = () => normalizeConfig(settingsService.get().ai)
  const getStoredAiState = () => (isPlainObject(settingsService.get().ai) ? settingsService.get().ai : {})
  const getModelCatalog = (config = getRawConfig(), storedState = getStoredAiState()) => (
    getScopedProviderModelCatalog({
      capability: 'chat',
      provider: config.provider,
      baseUrl: config.baseUrl,
      catalog: storedState.modelCatalog,
      secrets: [secretService.getSecretValue(config.apiKeyRef)]
    })
  )

  const recordLog = (entry) => {
    try {
      appLogService?.record?.({
        actor: 'system',
        scope: 'ai-provider',
        ...entry
      })
    } catch (_) {
      // Diagnostics must never break AI chat.
    }
  }

  const persistModelCatalog = (config, models) => {
    const nextCatalog = createSavedProviderModelCatalog({
      capability: 'chat',
      provider: config.provider,
      baseUrl: config.baseUrl,
      models,
      fetchedAt: new Date().toISOString(),
      secrets: [secretService.getSecretValue(config.apiKeyRef)]
    })
    const write = settingsService.update((settings) => {
      const currentAi = isPlainObject(settings.ai) ? settings.ai : {}
      return {
        ...settings,
        ai: {
          ...normalizeConfig(currentAi),
          conversations: normalizeConversationStore(currentAi.conversations, historyLimit),
          modelCatalog: nextCatalog,
          visionModelCatalog: currentAi.visionModelCatalog
        }
      }
    })
    return write && typeof write.then === 'function' ? write.then(() => nextCatalog) : nextCatalog
  }

  const persistVisionModelCatalog = (visionConfig, models) => {
    const nextCatalog = createSavedProviderModelCatalog({
      capability: 'vision',
      provider: visionConfig.provider,
      baseUrl: visionConfig.baseUrl,
      models,
      fetchedAt: new Date().toISOString(),
      secrets: [secretService.getSecretValue(visionConfig.apiKeyRef)]
    })
    const write = settingsService.update((settings) => {
      const currentAi = isPlainObject(settings.ai) ? settings.ai : {}
      return {
        ...settings,
        ai: {
          ...normalizeConfig(currentAi),
          conversations: normalizeConversationStore(currentAi.conversations, historyLimit),
          modelCatalog: currentAi.modelCatalog,
          visionModelCatalog: nextCatalog
        }
      }
    })
    return write && typeof write.then === 'function' ? write.then(() => nextCatalog) : nextCatalog
  }

  const getConfig = () => {
    const config = getRawConfig()
    const storedState = getStoredAiState()
    const hatchPetKeyRef = config.hatchPet.configMode === 'follow-chat'
      ? config.apiKeyRef
      : config.hatchPet.apiKeyRef
    return {
      ...config,
      baseUrl: sanitizeBaseUrlForDisplay(config.baseUrl),
      hasApiKey: Boolean(secretService.getSecretValue(config.apiKeyRef)),
      vision: buildEffectiveVisionConfig({ config, secretService, storedState }),
      hatchPet: createHatchPetAgentPublicConfig(
        config.hatchPet,
        Boolean(secretService.getSecretValue(hatchPetKeyRef))
      ),
      modelCatalog: getModelCatalog(config, storedState)
    }
  }

  const saveConfig = (partialConfig) => {
    assertProviderConfigPayload(partialConfig, 'AI Provider')
    const requestId = createRequestId()
    const ownerFieldOverrides = findOwnerFieldOverrides(partialConfig, {
      topLevel: ['apiKeyRef'],
      nested: { vision: ['apiKeyRef'], hatchPet: ['apiKeyRef'] }
    })
    if (ownerFieldOverrides.length) {
      recordLog({
        scope: 'ai-settings',
        level: 'warn',
        event: 'ai.settings.owner-fields.rejected',
        message: 'AI Provider owner-controlled fields were rejected',
        details: {
          ...createProviderOperationDetails({
            capability: 'chat',
            operation: 'save-config',
            config: getRawConfig(),
            configSource: 'chat',
            requestId,
            outcome: 'rejected'
          }),
          fields: ownerFieldOverrides
        }
      })
      throw new Error(`AI Provider owner-controlled fields cannot be changed: ${ownerFieldOverrides.join(', ')}`)
    }

    const buildNextAi = (settings) => {
      const currentAi = isPlainObject(settings?.ai) ? settings.ai : {}
      const editableConfig = {}
      for (const field of ['enabled', 'provider', 'baseUrl', 'model', 'systemPrompt', 'memory']) {
        if (Object.hasOwn(partialConfig, field)) editableConfig[field] = partialConfig[field]
      }
      const merged = {
        ...currentAi,
        ...editableConfig,
        behavior: currentAi.behavior,
        baseUrl: Object.hasOwn(editableConfig, 'baseUrl')
          ? editableConfig.baseUrl
          : sanitizeBaseUrlForDisplay(currentAi.baseUrl)
      }
      const submittedVision = isPlainObject(partialConfig.vision) ? partialConfig.vision : {}
      const editableVision = {}
      for (const field of ['mode', 'provider', 'baseUrl', 'model']) {
        if (Object.hasOwn(submittedVision, field)) editableVision[field] = submittedVision[field]
      }
      const nextVision = normalizeVisionConfig({
        ...(isPlainObject(currentAi.vision) ? currentAi.vision : {}),
        ...editableVision,
        baseUrl: Object.hasOwn(editableVision, 'baseUrl')
          ? editableVision.baseUrl
          : sanitizeBaseUrlForDisplay(currentAi.vision?.baseUrl)
      })
      const nextHatchPet = normalizeHatchPetAgentConfig({
        ...mergeHatchPetConfigWithoutDisplayDowngrade(
          currentAi.hatchPet,
          partialConfig?.hatchPet
        )
      })
      let nextAi = {
        ...normalizeConfig({
          ...merged,
          vision: nextVision,
          hatchPet: nextHatchPet
        }),
        conversations: conversationStore ? settings?.ai?.conversations : normalizeConversationStore(settings?.ai?.conversations, historyLimit),
        modelCatalog: currentAi.modelCatalog,
        visionModelCatalog: currentAi.visionModelCatalog
      }
      const validated = validateProviderConfigInput({
        provider: nextAi.provider,
        baseUrl: nextAi.baseUrl,
        model: nextAi.model,
        label: 'AI'
      })
      nextAi = { ...nextAi, ...validated }
      if (nextVision.mode === 'override') {
        const validatedVision = validateProviderConfigInput({
          provider: nextVision.provider,
          baseUrl: nextVision.baseUrl,
          model: nextVision.model,
          label: 'Vision'
        })
        nextAi.vision = {
          ...nextAi.vision,
          ...validatedVision,
          apiKeyRef: getCapabilitySecretRef('vision')
        }
      }
      const hatchPetUpdatedProviderFields = isPlainObject(partialConfig?.hatchPet)
        && ['provider', 'baseUrl', 'model'].some((field) => Object.hasOwn(partialConfig.hatchPet, field))
      if (nextHatchPet.configMode === 'override' || hatchPetUpdatedProviderFields) {
        const validatedHatchPet = validateProviderConfigInput({
          provider: nextHatchPet.provider,
          baseUrl: nextHatchPet.baseUrl,
          model: nextHatchPet.model,
          label: 'Hatch Pet'
        })
        nextAi.hatchPet = {
          ...nextAi.hatchPet,
          ...validatedHatchPet,
          apiKeyRef: DEFAULT_HATCH_PET_AGENT_CONFIG.apiKeyRef
        }
      }
      return nextAi
    }
    let savedAi = null
    const write = typeof settingsService.update === 'function'
      ? settingsService.update((settings) => {
          savedAi = buildNextAi(settings)
          return { ...settings, ai: savedAi }
        })
      : (() => {
          const settings = settingsService.get()
          savedAi = buildNextAi(settings)
          return settingsService.save({ ...settings, ai: savedAi })
        })()
    const finishSave = () => {
      recordLog({
        scope: 'ai-settings',
        level: 'info',
        event: 'ai.settings.saved',
        message: 'AI provider settings saved',
        details: {
          ...createProviderOperationDetails({
            capability: 'chat',
            operation: 'save-config',
            config: savedAi,
            configSource: 'chat',
            requestId,
            outcome: 'completed'
          }),
          ...getConfigLogDetails(savedAi)
        }
      })
      return getConfig()
    }
    return write && typeof write.then === 'function' ? write.then(finishSave) : finishSave()
  }

  const saveApiKey = (value) => {
    const apiKey = String(value || '').trim()
    if (!apiKey) throw new Error('API Key 不能为空')
    const config = getRawConfig()
    const requestId = createRequestId()
    const updatedAt = new Date().toISOString()
    secretService.setSecret({ id: config.apiKeyRef, value: apiKey, label: 'AI API Key' })
    recordLog({
      scope: 'ai-settings',
      level: 'info',
      event: 'ai.settings.api-key.saved',
      message: 'AI provider API key saved',
      details: {
        ...createProviderOperationDetails({
          capability: 'chat',
          operation: 'save-secret',
          config,
          configSource: 'chat',
          requestId,
          outcome: 'completed'
        }),
        ...getConfigLogDetails(config),
        apiKeyRef: config.apiKeyRef,
        updatedAt
      }
    })
    return {
      apiKeyRef: config.apiKeyRef,
      hasApiKey: true,
      updatedAt
    }
  }

  const saveVisionApiKey = (value) => {
    const apiKey = String(value || '').trim()
    if (!apiKey) throw new Error('Vision API Key 不能为空')
    const config = getRawConfig()
    const visionConfig = normalizeVisionConfig(config.vision)
    const requestId = createRequestId()
    const updatedAt = new Date().toISOString()
    secretService.setSecret({ id: visionConfig.apiKeyRef, value: apiKey, label: 'Vision API Key' })
    recordLog({
      scope: 'ai-settings',
      level: 'info',
      event: 'ai.settings.vision-api-key.saved',
      message: 'Vision provider API key saved',
      details: {
        ...createProviderOperationDetails({
          capability: 'vision',
          operation: 'save-secret',
          config: visionConfig,
          configSource: 'vision-override',
          requestId,
          outcome: 'completed'
        }),
        provider: visionConfig.provider,
        model: visionConfig.model,
        endpoint: normalizeEndpointForLog(visionConfig.baseUrl),
        apiKeyRef: visionConfig.apiKeyRef,
        updatedAt
      }
    })
    return {
      apiKeyRef: visionConfig.apiKeyRef,
      hasApiKey: true,
      updatedAt
    }
  }

  const clearVisionApiKey = () => {
    const config = getRawConfig()
    const visionConfig = normalizeVisionConfig(config.vision)
    const requestId = createRequestId()
    secretService.deleteSecret?.(visionConfig.apiKeyRef)
    recordLog({
      scope: 'ai-settings',
      level: 'info',
      event: 'ai.settings.vision-api-key.cleared',
      message: 'Vision provider API key cleared',
      details: {
        ...createProviderOperationDetails({
          capability: 'vision',
          operation: 'clear-secret',
          config: visionConfig,
          configSource: 'vision-override',
          requestId,
          outcome: 'completed'
        }),
        provider: visionConfig.provider,
        model: visionConfig.model,
        endpoint: normalizeEndpointForLog(visionConfig.baseUrl),
        apiKeyRef: visionConfig.apiKeyRef
      }
    })
    return {
      apiKeyRef: visionConfig.apiKeyRef,
      hasApiKey: false
    }
  }

  const getEffectiveVisionConfig = () => {
    const config = getRawConfig()
    const storedState = getStoredAiState()
    return buildEffectiveVisionConfig({ config, secretService, storedState })
  }

  const getConversation = (conversationId) => historyStore.getConversation(conversationId)
  const clearConversation = (conversationId) => historyStore.clearConversation(conversationId)

  const completeWithConfig = async ({
    messages,
    tools = [],
    resolvedConfig,
    capability,
    configSource,
    requestId,
    signal = null
  } = {}) => {
    const config = normalizeCompletionConfig(resolvedConfig)
    const apiKey = secretService.getSecretValue(config.apiKeyRef)
    const startedAt = Date.now()
    const baseDetails = {
      ...createProviderOperationDetails({
        capability,
        operation: 'complete',
        config,
        configSource,
        requestId
      }),
      endpoint: normalizeEndpointForLog(config.baseUrl),
      messagesCount: Array.isArray(messages) ? messages.length : 0,
      toolsCount: Array.isArray(tools) ? tools.length : 0,
      timeoutMs: requestTimeoutMs,
      hasApiKey: Boolean(apiKey)
    }
    recordLog({
      level: 'info',
      event: 'ai.provider.request.started',
      message: 'AI provider request started',
      details: { ...baseDetails, outcome: 'started' }
    })
    let response
    let linkedSignal = null
    try {
      const runtimeConfig = resolveRuntimeProviderConfig(config, capability === 'vision' ? 'Vision' : 'AI')
      if (!apiKey) throw new Error('AI API key is not configured')
      if (typeof fetchImpl !== 'function') throw new Error('fetch is not available')

      linkedSignal = createLinkedAbortSignal(signal, requestTimeoutMs)
      const body = {
        model: runtimeConfig.model,
        messages
      }
      if (tools.length) body.tools = tools

      try {
        response = await raceWithLinkedAbort(fetchImpl(joinUrl(runtimeConfig.baseUrl, '/chat/completions'), {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${apiKey}`,
            'Content-Type': 'application/json'
          },
          signal: linkedSignal.signal,
          body: JSON.stringify(body)
        }), linkedSignal)
      } catch (error) {
        if (error?.name === 'AbortError' || error?.name === 'TimeoutError') throw error
        const safeError = new Error('AI provider request failed')
        Object.defineProperty(safeError, 'diagnosticMessage', {
          value: sanitizeDiagnosticText(error?.message || error),
          enumerable: false
        })
        throw safeError
      }

      const { body: data } = await readJsonBody(response, linkedSignal, responseLimits.jsonBytes)
      if (!response.ok) {
        throw createProviderError({
          status: response.status,
          code: data?.error?.code
        })
      }
      const result = parseChatResult(data)
      assertProviderByteLimit(Buffer.byteLength(result.reply, 'utf8'), responseLimits.replyBytes, linkedSignal)
      recordLog({
        level: 'info',
        event: 'ai.provider.request.completed',
        message: 'AI provider request completed',
        details: {
          ...baseDetails,
          outcome: 'completed',
          status: response.status,
          durationMs: Date.now() - startedAt,
          elapsedMs: Date.now() - startedAt,
          replyChars: String(result.reply || '').length,
          hasBehaviorIntent: Boolean(result.behaviorIntent)
        }
      })
      return {
        ...result,
        elapsedMs: Date.now() - startedAt
      }
    } catch (error) {
      recordLog({
        level: 'error',
        event: 'ai.provider.request.failed',
        message: 'AI provider request failed',
        details: {
          ...baseDetails,
          outcome: 'failed',
          status: error?.providerStatus || response?.status || 0,
          providerCode: error?.providerCode || '',
          durationMs: Date.now() - startedAt,
          elapsedMs: Date.now() - startedAt,
          errorName: sanitizeDiagnosticText(error?.name || 'Error'),
          transportErrorName: sanitizeDiagnosticText(error?.cause?.name || ''),
          transportErrorCode: safeTransportDiagnostic(error?.cause?.code || error?.code),
          errorMessage: providerErrorDiagnostic(error)
        }
      })
      throw error
    } finally {
      linkedSignal?.clear()
    }
  }

  const complete = async (request = {}) => {
    const requestId = createRequestId(request?.requestId)
    if (Object.hasOwn(request, 'configOverride')) {
      recordLog({
        level: 'warn',
        event: 'ai.provider.owner-fields.rejected',
        message: 'AI Provider owner-controlled completion config was rejected',
        details: {
          ...createProviderOperationDetails({
            capability: 'chat',
            operation: 'complete',
            config: getRawConfig(),
            configSource: 'chat',
            requestId,
            outcome: 'rejected'
          }),
          fields: ['configOverride']
        }
      })
      throw new Error('AI Provider owner-controlled configOverride cannot be supplied by consumers')
    }
    return completeWithConfig({
      messages: request.messages,
      tools: request.tools,
      signal: request.signal,
      resolvedConfig: getRawConfig(),
      capability: 'chat',
      configSource: 'chat',
      requestId
    })
  }

  const completeVision = async ({ messages, tools = [], requestId = '', signal = null } = {}) => {
    const visionConfig = getEffectiveVisionConfig()
    return completeWithConfig({
      messages,
      tools,
      signal,
      resolvedConfig: visionConfig,
      capability: 'vision',
      configSource: visionConfig.mode === 'override' ? 'vision-override' : 'vision-follow-chat',
      requestId: createRequestId(requestId)
    })
  }

  const streamComplete = async (request = {}) => {
    const safeRequestId = createRequestId(request?.requestId)
    if (Object.hasOwn(request, 'configOverride')) {
      recordLog({
        level: 'warn',
        event: 'ai.provider.owner-fields.rejected',
        message: 'AI Provider owner-controlled stream config was rejected',
        details: {
          ...createProviderOperationDetails({
            capability: 'chat',
            operation: 'stream',
            config: getRawConfig(),
            configSource: 'chat',
            requestId: safeRequestId,
            outcome: 'rejected'
          }),
          fields: ['configOverride']
        }
      })
      throw new Error('AI Provider owner-controlled configOverride cannot be supplied by consumers')
    }
    const {
      messages,
      tools = [],
      signal = null,
      onDelta = null
    } = request
    if (Array.isArray(tools) && tools.length) {
      const result = await complete({ messages, tools, requestId: safeRequestId, signal })
      return {
        ...result,
        streaming: false,
        fallback: true,
        fallbackReason: 'tools-not-supported',
        chunkCount: 0,
        finishReason: ''
      }
    }

    const config = normalizeCompletionConfig(getRawConfig())
    const apiKey = secretService.getSecretValue(config.apiKeyRef)
    const startedAt = Date.now()
    const capability = 'chat'
    const configSource = 'chat'
    const baseDetails = {
      ...createProviderOperationDetails({
        capability,
        operation: 'stream',
        config,
        configSource,
        requestId: safeRequestId
      }),
      endpoint: normalizeEndpointForLog(config.baseUrl),
      messagesCount: Array.isArray(messages) ? messages.length : 0,
      toolsCount: Array.isArray(tools) ? tools.length : 0,
      timeoutMs: requestTimeoutMs,
      hasApiKey: Boolean(apiKey)
    }
    recordLog({
      level: 'info',
      event: 'ai.provider.stream.started',
      message: 'AI provider stream started',
      details: { ...baseDetails, outcome: 'started' }
    })

    let response
    let linkedSignal = null
    const streamState = {
      reply: '',
      replyBytes: 0,
      chunkCount: 0,
      finishReason: ''
    }
    try {
      const runtimeConfig = resolveRuntimeProviderConfig(config, 'AI')
      if (!apiKey) throw new Error('AI API key is not configured')
      if (typeof fetchImpl !== 'function') throw new Error('fetch is not available')

      linkedSignal = createLinkedAbortSignal(signal, requestTimeoutMs)
      try {
        response = await raceWithLinkedAbort(fetchImpl(joinUrl(runtimeConfig.baseUrl, '/chat/completions'), {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${apiKey}`,
            'Content-Type': 'application/json'
          },
          signal: linkedSignal.signal,
          body: JSON.stringify({
            model: runtimeConfig.model,
            messages,
            stream: true
          })
        }), linkedSignal)
      } catch (error) {
        if (error?.name === 'AbortError' || error?.name === 'TimeoutError') throw error
        const safeError = new Error('AI provider stream failed')
        Object.defineProperty(safeError, 'diagnosticMessage', {
          value: sanitizeDiagnosticText(error?.message || error),
          enumerable: false
        })
        throw safeError
      }

      if (!response.ok) {
        const { body: data } = await readJsonBody(response, linkedSignal, responseLimits.jsonBytes)
        const providerMessage = typeof data?.error?.message === 'string' ? data.error.message : ''
        const providerCode = typeof data?.error?.code === 'string' ? data.error.code : ''
        const providerError = createProviderError({
          status: response.status,
          code: providerCode
        })
        if (isStreamingUnsupportedProviderResponse({
          code: providerCode,
          message: providerMessage
        })) {
          linkedSignal.clear()
          linkedSignal = null
          const fallbackResult = await complete({ messages, tools, requestId: safeRequestId, signal })
          recordLog({
            level: 'info',
            event: 'ai.provider.stream.completed',
            message: 'AI provider stream completed through non-streaming fallback',
            details: {
              ...baseDetails,
              outcome: 'completed',
              status: response.status,
              durationMs: Date.now() - startedAt,
              elapsedMs: Date.now() - startedAt,
              chunkCount: 0,
              replyChars: String(fallbackResult.reply || '').length,
              finishReason: '',
              fallback: true,
              fallbackReason: 'unsupported-stream'
            }
          })
          return {
            ...fallbackResult,
            streaming: false,
            fallback: true,
            fallbackReason: 'unsupported-stream',
            chunkCount: 0,
            finishReason: ''
          }
        }
        throw providerError
      }

      let responseMode = classifyProviderResponse(response)
      let sniffedResponse = null
      if (hasReadableStreamBody(response.body)) {
        sniffedResponse = await sniffProviderResponseBody(response.body, linkedSignal, responseMode, responseLimits.streamBytes)
        responseMode = sniffedResponse.mode
      }

      if (responseMode === 'json') {
        let data
        if (sniffedResponse) {
          data = await readSniffedJsonBody(sniffedResponse, linkedSignal)
        } else {
          const parsed = await readJsonBody(response, linkedSignal, responseLimits.jsonBytes)
          if (!parsed.ok) throw createProviderResponseParseError()
          data = parsed.body
        }
        const result = parseChatResult(data)
        assertProviderByteLimit(Buffer.byteLength(result.reply, 'utf8'), responseLimits.replyBytes, linkedSignal)
        const nonStreamFinishReason = typeof data?.choices?.[0]?.finish_reason === 'string'
          ? data.choices[0].finish_reason
          : ''
        recordLog({
          level: 'info',
          event: 'ai.provider.stream.completed',
          message: 'AI provider stream completed through the response JSON fallback',
          details: {
            ...baseDetails,
            outcome: 'completed',
            status: response.status,
            durationMs: Date.now() - startedAt,
            elapsedMs: Date.now() - startedAt,
            chunkCount: 0,
            replyChars: String(result.reply || '').length,
            finishReason: nonStreamFinishReason,
            fallback: true,
            fallbackReason: 'non-stream-response'
          }
        })
        return {
          ...result,
          elapsedMs: Date.now() - startedAt,
          streaming: false,
          fallback: true,
          fallbackReason: 'non-stream-response',
          chunkCount: 0,
          finishReason: nonStreamFinishReason
        }
      }

      const streamChunks = sniffedResponse
        ? replayPrefetchedTextChunks(sniffedResponse)
        : readStreamTextChunks(response.body, linkedSignal, responseLimits.streamBytes)
      const { reply, chunkCount, finishReason } = await consumeOpenAiSseStream({
        streamChunks,
        linkedSignal,
        replyBytesLimit: responseLimits.replyBytes,
        onDelta,
        state: streamState
      })

      recordLog({
        level: 'info',
        event: 'ai.provider.stream.completed',
        message: 'AI provider stream completed',
        details: {
          ...baseDetails,
          outcome: 'completed',
          status: response.status,
          durationMs: Date.now() - startedAt,
          elapsedMs: Date.now() - startedAt,
          chunkCount,
          replyChars: reply.length,
          finishReason
        }
      })
      return {
        reply,
        behaviorIntent: null,
        elapsedMs: Date.now() - startedAt,
        streaming: true,
        fallback: false,
        fallbackReason: '',
        chunkCount,
        finishReason
      }
    } catch (error) {
      const reportedError = error?.name === 'AbortError' && linkedSignal?.isTimeout?.()
        ? createTimeoutError()
        : error
      recordLog({
        level: 'error',
        event: 'ai.provider.stream.failed',
        message: 'AI provider stream failed',
        details: {
          ...baseDetails,
          outcome: 'failed',
          status: reportedError?.providerStatus || response?.status || 0,
          providerCode: reportedError?.providerCode || '',
          durationMs: Date.now() - startedAt,
          elapsedMs: Date.now() - startedAt,
          chunkCount: streamState.chunkCount,
          partialReplyChars: streamState.reply.length,
          errorName: sanitizeDiagnosticText(reportedError?.name || 'Error'),
          errorMessage: providerErrorDiagnostic(reportedError)
        }
      })
      throw reportedError
    } finally {
      linkedSignal?.clear()
    }
  }

  const completeStructuredTool = async ({
    messages,
    tool,
    configOverride = null,
    signal = null,
    timeoutMs = requestTimeoutMs
  } = {}) => {
    const normalizedMessages = Array.isArray(messages) ? messages : []
    const toolName = validateStructuredToolDefinition(tool)
    const config = normalizeCompletionConfig(configOverride || getRawConfig())
    const apiKey = secretService.getSecretValue(config.apiKeyRef)
    const effectiveTimeoutMs = Math.min(120000, Math.max(1000, Number(timeoutMs) || requestTimeoutMs))
    const startedAt = Date.now()
    const configSource = typeof configOverride?.source === 'string' && configOverride.source.trim()
      ? configOverride.source.trim().slice(0, 80)
      : (configOverride ? 'override' : 'chat')
    const baseDetails = {
      configSource,
      provider: config.provider,
      model: config.model,
      endpoint: normalizeEndpointForLog(config.baseUrl),
      messagesCount: normalizedMessages.length,
      toolName,
      timeoutMs: effectiveTimeoutMs,
      hasApiKey: Boolean(apiKey)
    }
    recordLog({
      level: 'info',
      event: 'ai.structured.request.started',
      message: 'Structured AI provider request started',
      details: baseDetails
    })
    let response
    try {
      const runtimeConfig = resolveRuntimeProviderConfig(
        config,
        configSource === 'vision-override' || configSource === 'vision-follow-chat' ? 'Vision' : 'AI'
      )
      if (!apiKey) throw new Error('AI API key is not configured')
      if (typeof fetchImpl !== 'function') throw new Error('fetch is not available')

      const linkedSignal = createLinkedAbortSignal(signal, effectiveTimeoutMs)
      let data = {}
      try {
        response = await raceWithLinkedAbort(fetchImpl(joinUrl(runtimeConfig.baseUrl, '/chat/completions'), {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${apiKey}`,
            'Content-Type': 'application/json'
          },
          signal: linkedSignal.signal,
          body: JSON.stringify({
            model: runtimeConfig.model,
            messages: normalizedMessages,
            tools: [tool],
            tool_choice: {
              type: 'function',
              function: { name: toolName }
            }
          })
        }), linkedSignal)
        const parsed = await readJsonBody(response, linkedSignal, responseLimits.jsonBytes)
        if (response.ok && !parsed.ok) throw createProviderResponseParseError()
        data = parsed.body
      } catch (error) {
        if (error?.name === 'AbortError' && linkedSignal.isTimeout()) {
          throw createTimeoutError()
        }
        throw error
      } finally {
        linkedSignal.clear()
      }

      if (!response.ok) {
        throw createProviderError({
          status: response.status,
          code: data?.error?.code
        })
      }
      const argumentsValue = parseNamedToolCall(data, toolName)
      const elapsedMs = Date.now() - startedAt
      recordLog({
        level: 'info',
        event: 'ai.structured.request.completed',
        message: 'Structured AI provider request completed',
        details: {
          ...baseDetails,
          status: response.status,
          elapsedMs
        }
      })
      return {
        arguments: argumentsValue,
        model: runtimeConfig.model,
        provider: runtimeConfig.provider,
        elapsedMs
      }
    } catch (error) {
      recordLog({
        level: 'error',
        event: 'ai.structured.request.failed',
        message: 'Structured AI provider request failed',
        details: {
          ...baseDetails,
          status: error?.providerStatus || response?.status || 0,
          providerCode: error?.providerCode || '',
          elapsedMs: Date.now() - startedAt,
          errorName: sanitizeDiagnosticText(error?.name || 'Error'),
          transportErrorName: sanitizeDiagnosticText(error?.cause?.name || ''),
          transportErrorCode: safeTransportDiagnostic(error?.cause?.code || error?.code),
          errorMessage: providerErrorDiagnostic(error)
        }
      })
      throw error
    }
  }

  const chat = async ({ message, conversationId }) => {
    const normalizedConversationId = assertValidConversationId(normalizeConversationId(conversationId))
    return historyStore.enqueueConversation(normalizedConversationId, async () => {
      const config = getRawConfig()
      if (!config.enabled) throw new Error('AI chat is disabled')
      const history = normalizedConversationId ? getConversation(normalizedConversationId) : []
      const content = String(message || '').trim()
      if (!content) throw new Error('AI chat message is empty')
      if (content.length > MAX_USER_MESSAGE_CHARS) throw new Error('AI chat message is too long')
      const userMessage = { role: 'user', content }
      const messages = []
      if (config.systemPrompt) messages.push({ role: 'system', content: config.systemPrompt })
      messages.push(...history, userMessage)
      const tools = config.behavior.enabled && config.behavior.useTools ? [getBehaviorToolDefinition()] : []
      const result = await complete({ messages, tools })
      let nextMessages
      if (normalizedConversationId) {
        nextMessages = historyStore.rememberConversation(normalizedConversationId, [...history, userMessage, { role: 'assistant', content: result.reply }])
      }
      return { conversationId: normalizedConversationId || undefined, reply: result.reply, behaviorIntent: result.behaviorIntent || undefined, messages: nextMessages }
    })
  }

  const testConnection = async () => {
    const config = getRawConfig()
    const apiKey = secretService.getSecretValue(config.apiKeyRef)
    const hasApiKey = Boolean(apiKey)
    const startedAt = Date.now()
    const requestId = createRequestId()
    const baseResult = {
      provider: config.provider,
      baseUrl: sanitizeBaseUrlForDisplay(config.baseUrl),
      model: config.model,
      hasApiKey
    }
    recordLog({
      scope: 'ai-settings',
      level: 'info',
      event: 'ai.settings.connection-test.started',
      message: 'AI provider connection test started',
      details: {
        ...createProviderOperationDetails({
          capability: 'chat',
          operation: 'connection-test',
          config,
          configSource: 'chat',
          requestId,
          outcome: 'started'
        }),
        ...baseResult
      }
    })
    try {
      const result = await complete({
        requestId,
        messages: [
          { role: 'user', content: 'Reply with ok.' }
        ]
      })
      const modelProbe = await probeAvailableModels({
        config,
        fetchImpl,
        apiKey,
        requestTimeoutMs,
        responseLimits
      })
      const response = {
        ok: true,
        ...baseResult,
        elapsedMs: Date.now() - startedAt,
        reply: String(result.reply || '').slice(0, 120),
        code: 'ok',
        message: 'AI provider connection test succeeded',
        ...modelProbe
      }
      if (response.modelsProbe === 'ok') {
        persistModelCatalog(config, response.availableModels)
      }
      recordLog({
        scope: 'ai-settings',
        level: 'info',
        event: 'ai.settings.connection-test.completed',
        message: 'AI provider connection test completed',
        details: {
          ...createProviderOperationDetails({
            capability: 'chat',
            operation: 'connection-test',
            config,
            configSource: 'chat',
            requestId,
            outcome: 'completed'
          }),
          ...baseResult,
          durationMs: response.elapsedMs,
          elapsedMs: response.elapsedMs,
          replyChars: response.reply.length,
          modelsProbe: response.modelsProbe || 'failed',
          availableModelsCount: Array.isArray(response.availableModels) ? response.availableModels.length : 0
        }
      })
      return response
    } catch (error) {
      const classified = classifyConnectionError(error)
      const response = {
        ok: false,
        ...baseResult,
        elapsedMs: Date.now() - startedAt,
        code: classified.code,
        message: classified.message
      }
      recordLog({
        scope: 'ai-settings',
        level: 'error',
        event: 'ai.settings.connection-test.failed',
        message: 'AI provider connection test failed',
        details: {
          ...createProviderOperationDetails({
            capability: 'chat',
            operation: 'connection-test',
            config,
            configSource: 'chat',
            requestId,
            outcome: 'failed'
          }),
          ...baseResult,
          durationMs: response.elapsedMs,
          elapsedMs: response.elapsedMs,
          status: error?.providerStatus || 0,
          providerCode: error?.providerCode || '',
          code: classified.code,
          message: classified.message
        }
      })
      return response
    }
  }

  const discoverModels = async () => {
    const storedConfig = getRawConfig()
    let config = storedConfig
    const apiKey = secretService.getSecretValue(storedConfig.apiKeyRef)
    const startedAt = Date.now()
    const requestId = createRequestId()
    const baseResult = {
      provider: config.provider,
      baseUrl: sanitizeBaseUrlForDisplay(config.baseUrl),
      model: config.model,
      hasApiKey: Boolean(apiKey)
    }
    recordLog({
      scope: 'ai-settings',
      level: 'info',
      event: 'ai.settings.model-discovery.started',
      message: 'AI provider model discovery started',
      details: {
        ...createProviderOperationDetails({
          capability: 'chat',
          operation: 'discover-models',
          config,
          configSource: 'chat',
          requestId,
          outcome: 'started'
        }),
        ...baseResult
      }
    })
    let response
    let linkedSignal = null
    let discoveryResult = null
    const completeDiscovery = (result) => {
      discoveryResult = result
      return result
    }
    try {
      config = resolveRuntimeProviderConfig(storedConfig, 'AI')
      if (!apiKey) {
        return completeDiscovery({
          ok: false,
          ...baseResult,
          models: [],
          code: 'missing_api_key',
          message: 'AI API key is not configured'
        })
      }
      if (config.provider !== 'openai-compatible') {
        return completeDiscovery({
          ok: false,
          ...baseResult,
          models: [],
          code: 'unsupported_provider',
          message: 'Unsupported AI provider'
        })
      }
      if (typeof fetchImpl !== 'function') {
        return completeDiscovery({
          ok: false,
          ...baseResult,
          models: [],
          code: 'fetch_unavailable',
          message: 'Fetch is not available'
        })
      }

      linkedSignal = createLinkedAbortSignal(null, requestTimeoutMs)
      response = await raceWithLinkedAbort(fetchImpl(joinUrl(config.baseUrl, '/models'), {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json'
        },
        signal: linkedSignal.signal
      }), linkedSignal)

      if (!response.ok) {
        if (isOptionalModelsProbeStatus(response.status)) {
          return completeDiscovery({
            ok: true,
            ...baseResult,
            models: [],
            code: 'provider_reachable_models_unavailable',
            message: 'AI provider is reachable, but the optional /models probe is unavailable'
          })
        }
        const { body } = await readJsonBody(response, linkedSignal, responseLimits.jsonBytes)
        throw createProviderError({
          status: response.status,
          code: body?.error?.code
        })
      }
      const { body, ok: bodyParsed } = await readJsonBody(response, linkedSignal, responseLimits.jsonBytes)
      if (!bodyParsed || !isPlainObject(body) || !Array.isArray(body.data)) {
        return completeDiscovery({
          ok: true,
          ...baseResult,
          models: [],
          code: 'provider_reachable_models_unavailable',
          message: 'AI provider is reachable, but the optional /models probe returned an unreadable or invalid response'
        })
      }

      const discoveredModels = extractDiscoveredModelIds(body, { secrets: [apiKey] })
      await persistModelCatalog(config, discoveredModels)
      return completeDiscovery({
        ok: true,
        ...baseResult,
        models: discoveredModels,
        code: 'ok',
        message: 'AI provider model discovery succeeded'
      })
    } catch (error) {
      const classified = classifyConnectionError(error)
      return completeDiscovery({
        ok: false,
        ...baseResult,
        models: [],
        code: classified.code,
        message: classified.message
      })
    } finally {
      linkedSignal?.clear()
      const succeeded = discoveryResult?.ok === true
      recordLog({
        scope: 'ai-settings',
        level: succeeded ? 'info' : 'error',
        event: succeeded ? 'ai.settings.model-discovery.completed' : 'ai.settings.model-discovery.failed',
        message: succeeded ? 'AI provider model discovery completed' : 'AI provider model discovery failed',
        details: {
          ...createProviderOperationDetails({
            capability: 'chat',
            operation: 'discover-models',
            config,
            configSource: 'chat',
            requestId,
            outcome: succeeded ? 'completed' : 'failed'
          }),
          ...baseResult,
          durationMs: Date.now() - startedAt,
          elapsedMs: Date.now() - startedAt,
          status: response?.status || 0,
          modelCount: Array.isArray(discoveryResult?.models) ? discoveryResult.models.length : 0,
          errorCode: succeeded ? '' : String(discoveryResult?.code || 'model_discovery_error'),
          errorMessage: succeeded ? '' : sanitizeDiagnosticText(discoveryResult?.message || 'AI provider model discovery failed')
        }
      })
    }
  }

  const discoverVisionModels = async () => {
    const config = getRawConfig()
    const storedState = getStoredAiState()
    const storedVisionConfig = normalizeVisionConfig(config.vision)
    const storedEffectiveVisionConfig = buildEffectiveVisionConfig({ config, secretService, storedState })
    let visionConfig = storedEffectiveVisionConfig
    const followsChat = storedVisionConfig.mode !== 'override'
    const configSource = followsChat ? 'vision-follow-chat' : 'vision-override'
    const requestId = createRequestId()
    const startedAt = Date.now()
    const baseResult = {
      provider: visionConfig.provider,
      baseUrl: sanitizeBaseUrlForDisplay(visionConfig.baseUrl),
      model: visionConfig.model,
      hasApiKey: Boolean(secretService.getSecretValue(visionConfig.apiKeyRef))
    }
    recordLog({
      level: 'info',
      event: 'ai.vision-models.started',
      message: 'Vision provider model discovery started',
      details: {
        ...createProviderOperationDetails({
          capability: 'vision',
          operation: 'discover-models',
          config: visionConfig,
          configSource,
          requestId,
          outcome: 'started'
        }),
        requestId,
        provider: visionConfig.provider,
        model: visionConfig.model,
        endpoint: normalizeEndpointForLog(visionConfig.baseUrl)
      }
    })
    const completeDiscovery = (result, { level = result.ok ? 'info' : 'error', status = 0 } = {}) => {
      recordLog({
        level,
        event: result.ok ? 'ai.vision-models.completed' : 'ai.vision-models.failed',
        message: result.ok ? 'Vision provider model discovery completed' : 'Vision provider model discovery failed',
        details: {
          ...createProviderOperationDetails({
            capability: 'vision',
            operation: 'discover-models',
            config: visionConfig,
            configSource,
            requestId,
            outcome: result.ok ? 'completed' : 'failed'
          }),
          durationMs: Date.now() - startedAt,
          status,
          modelCount: Array.isArray(result.models) ? result.models.length : 0,
          errorCode: result.ok ? '' : result.code,
          errorMessage: result.ok ? '' : sanitizeDiagnosticText(result.message)
        }
      })
      return result
    }
    let linkedSignal = null
    let response = null
    try {
      visionConfig = resolveRuntimeProviderConfig(storedEffectiveVisionConfig, 'Vision')
      const apiKey = secretService.getSecretValue(visionConfig.apiKeyRef)
      if (!apiKey) {
        return completeDiscovery({
          ok: false,
          ...baseResult,
          models: [],
          code: 'missing_api_key',
          message: 'Vision API key is not configured'
        })
      }
      if (visionConfig.provider !== 'openai-compatible') {
        return completeDiscovery({
          ok: false,
          ...baseResult,
          models: [],
          code: 'unsupported_provider',
          message: 'Unsupported vision provider'
        })
      }
      if (typeof fetchImpl !== 'function') {
        return completeDiscovery({
          ok: false,
          ...baseResult,
          models: [],
          code: 'fetch_unavailable',
          message: 'Fetch is not available'
        })
      }
      linkedSignal = createLinkedAbortSignal(null, requestTimeoutMs)
      response = await raceWithLinkedAbort(fetchImpl(joinUrl(visionConfig.baseUrl, '/models'), {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json'
        },
        signal: linkedSignal.signal
      }), linkedSignal)
      const status = response?.status || 'error'
      if (!response?.ok) {
        if (isOptionalModelsProbeStatus(status)) {
          return completeDiscovery({
            ok: true,
            ...baseResult,
            models: [],
            code: 'provider_reachable_models_unavailable',
            message: 'Vision provider is reachable, but the optional /models probe is unavailable'
          }, { status })
        }
        const { body } = await readJsonBody(response, linkedSignal, responseLimits.jsonBytes)
        throw createProviderError({ status, code: body?.error?.code })
      }
      const { body, ok: bodyParsed } = await readJsonBody(response, linkedSignal, responseLimits.jsonBytes)
      if (!bodyParsed || !isPlainObject(body) || !Array.isArray(body.data)) {
        return completeDiscovery({
          ok: true,
          ...baseResult,
          models: [],
          code: 'provider_reachable_models_unavailable',
          message: 'Vision provider is reachable, but the optional /models probe returned an unreadable or invalid response'
        }, { status })
      }
      const discoveredModels = extractDiscoveredModelIds(body, { secrets: [apiKey] })
      if (followsChat) await persistModelCatalog(visionConfig, discoveredModels)
      else await persistVisionModelCatalog(visionConfig, discoveredModels)
      return completeDiscovery({
        ok: true,
        ...baseResult,
        models: discoveredModels,
        code: 'ok',
        message: 'Vision provider model discovery succeeded'
      }, { status })
    } catch (error) {
      const classified = classifyConnectionError(error)
      return completeDiscovery({
        ok: false,
        ...baseResult,
        models: [],
        code: classified.code,
        message: classified.message
      }, { status: response?.status || 0 })
    } finally {
      linkedSignal?.clear()
    }
  }

  return {
    getConfig,
    getEffectiveVisionConfig,
    saveConfig,
    saveApiKey,
    saveVisionApiKey,
    clearVisionApiKey,
    getConversation,
    clearConversation,
    chat,
    complete,
    completeVision,
    streamComplete,
    completeStructuredTool,
    testConnection,
    discoverModels,
    discoverVisionModels
  }
}

export {
  DEFAULT_AI_CONFIG,
  DEFAULT_MAX_CONVERSATIONS,
  DEFAULT_MAX_HISTORY_MESSAGES,
  DEFAULT_REQUEST_TIMEOUT_MS,
  MAX_CONVERSATION_ID_CHARS,
  MAX_USER_MESSAGE_CHARS,
  StructuredToolArgumentsError,
  getBehaviorToolDefinition,
  parseNamedToolCall,
  parseChatResult,
  createAiService
}
