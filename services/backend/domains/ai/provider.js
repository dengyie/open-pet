import crypto from 'node:crypto'
import {
  DEFAULT_AI_CONFIG,
  DEFAULT_MAX_CONVERSATIONS,
  DEFAULT_MAX_HISTORY_MESSAGES,
  DEFAULT_REQUEST_TIMEOUT_MS,
  MAX_CONVERSATION_ID_CHARS,
  MAX_USER_MESSAGE_CHARS,
  StructuredToolArgumentsError,
  assertProviderByteLimit,
  createLinkedAbortSignal,
  createProviderError,
  createProviderOperationDetails,
  createProviderResponseParseError,
  createTimeoutError,
  getBehaviorToolDefinition,
  isStreamingUnsupportedProviderResponse,
  joinUrl,
  normalizeCompletionConfig,
  normalizeEndpointForLog,
  providerErrorDiagnostic,
  raceWithLinkedAbort,
  resolveRuntimeProviderConfig,
  safeTransportDiagnostic,
  sanitizeDiagnosticText
} from './provider/config-helpers.js'
import {
  classifyProviderResponse,
  consumeOpenAiSseStream,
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
  normalizeConversationId
} from './provider/history-store.js'
import { createProviderSettingsManager } from './provider/settings-manager.js'
import { createModelDiscoveryHandlers } from './provider/model-discovery.js'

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

  const {
    getRawConfig,
    persistModelCatalog,
    persistVisionModelCatalog,
    getConfig,
    saveConfig,
    saveApiKey,
    saveVisionApiKey,
    clearVisionApiKey,
    getEffectiveVisionConfig
  } = createProviderSettingsManager({
    settingsService,
    secretService,
    conversationStore,
    historyLimit,
    createRequestId,
    recordLog
  })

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

  const {
    testConnection,
    discoverModels,
    discoverVisionModels
  } = createModelDiscoveryHandlers({
    getRawConfig,
    getEffectiveVisionConfig,
    secretService,
    fetchImpl,
    requestTimeoutMs,
    responseLimits,
    createRequestId,
    recordLog,
    complete,
    persistModelCatalog,
    persistVisionModelCatalog
  })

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
