import {
  classifyConnectionError,
  createLinkedAbortSignal,
  createProviderError,
  createProviderOperationDetails,
  isOptionalModelsProbeStatus,
  isPlainObject,
  joinUrl,
  normalizeEndpointForLog,
  normalizeVisionConfig,
  raceWithLinkedAbort,
  resolveRuntimeProviderConfig,
  sanitizeBaseUrlForDisplay,
  sanitizeDiagnosticText
} from './config-helpers.js'
import { extractDiscoveredModelIds, readJsonBody } from './stream-parser.js'

const probeAvailableModels = async ({ config, fetchImpl, apiKey, requestTimeoutMs, responseLimits }) => {
  if (config.provider !== 'openai-compatible' || typeof fetchImpl !== 'function') {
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

const createModelDiscoveryHandlers = ({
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
}) => {
  const fetchProviderModels = async ({ config, apiKey, linkedSignal, baseResult, label }) => {
    const response = await raceWithLinkedAbort(fetchImpl(joinUrl(config.baseUrl, '/models'), {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json'
      },
      signal: linkedSignal.signal
    }), linkedSignal)
    const status = response?.status || 'error'
    if (!response?.ok) {
      if (isOptionalModelsProbeStatus(response?.status)) {
        return {
          response,
          status,
          outcome: {
            ok: true,
            ...baseResult,
            models: [],
            code: 'provider_reachable_models_unavailable',
            message: `${label} provider is reachable, but the optional /models probe is unavailable`
          }
        }
      }
      const { body } = await readJsonBody(response, linkedSignal, responseLimits.jsonBytes)
      throw createProviderError({ status, code: body?.error?.code })
    }
    const { body, ok: bodyParsed } = await readJsonBody(response, linkedSignal, responseLimits.jsonBytes)
    if (!bodyParsed || !isPlainObject(body) || !Array.isArray(body.data)) {
      return {
        response,
        status,
        outcome: {
          ok: true,
          ...baseResult,
          models: [],
          code: 'provider_reachable_models_unavailable',
          message: `${label} provider is reachable, but the optional /models probe returned an unreadable or invalid response`
        }
      }
    }
    return {
      response,
      status,
      models: extractDiscoveredModelIds(body, { secrets: [apiKey] })
    }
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
    let caughtStatus = 0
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
      const fetched = await fetchProviderModels({ config, apiKey, linkedSignal, baseResult, label: 'AI' })
      response = fetched.response
      if (fetched.outcome) return completeDiscovery(fetched.outcome)

      await persistModelCatalog(config, fetched.models)
      return completeDiscovery({
        ok: true,
        ...baseResult,
        models: fetched.models,
        code: 'ok',
        message: 'AI provider model discovery succeeded'
      })
    } catch (error) {
      caughtStatus = Number(error?.providerStatus) || 0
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
          status: response?.status || caughtStatus || 0,
          modelCount: Array.isArray(discoveryResult?.models) ? discoveryResult.models.length : 0,
          errorCode: succeeded ? '' : String(discoveryResult?.code || 'model_discovery_error'),
          errorMessage: succeeded ? '' : sanitizeDiagnosticText(discoveryResult?.message || 'AI provider model discovery failed')
        }
      })
    }
  }

  const discoverVisionModels = async () => {
    const config = getRawConfig()
    const storedVisionConfig = normalizeVisionConfig(config.vision)
    const storedEffectiveVisionConfig = getEffectiveVisionConfig
      ? getEffectiveVisionConfig()
      : storedVisionConfig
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
      const fetched = await fetchProviderModels({
        config: visionConfig,
        apiKey,
        linkedSignal,
        baseResult,
        label: 'Vision'
      })
      response = fetched.response
      if (fetched.outcome) {
        return completeDiscovery(fetched.outcome, { status: fetched.status })
      }
      if (followsChat) await persistModelCatalog(visionConfig, fetched.models)
      else await persistVisionModelCatalog(visionConfig, fetched.models)
      return completeDiscovery({
        ok: true,
        ...baseResult,
        models: fetched.models,
        code: 'ok',
        message: 'Vision provider model discovery succeeded'
      }, { status: fetched.status })
    } catch (error) {
      const classified = classifyConnectionError(error)
      return completeDiscovery({
        ok: false,
        ...baseResult,
        models: [],
        code: classified.code,
        message: classified.message
      }, { status: Number(error?.providerStatus) || response?.status || 0 })
    } finally {
      linkedSignal?.clear()
    }
  }

  return {
    testConnection,
    discoverModels,
    discoverVisionModels
  }
}

export {
  createModelDiscoveryHandlers,
  probeAvailableModels
}
