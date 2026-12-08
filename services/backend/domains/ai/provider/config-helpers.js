import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)

const { sanitizeLogText } = require('../../../../../packages/shared/runtime/log-safety.cjs')
const {
  getScopedProviderModelCatalog
} = require('../../../../../packages/shared/runtime/provider-model-catalog.cjs')
const {
  assertProviderBaseUrl,
  assertProviderConfigPayload,
  createProviderOperationDetails,
  findOwnerFieldOverrides,
  getCapabilitySecretRef,
  sanitizeProviderBaseUrlForDisplay: sanitizeBaseUrlForDisplay,
  validateProviderConfigInput
} = require('../../../../../packages/shared/runtime/provider-owner-policy.cjs')
const {
  DEFAULT_HATCH_PET_AGENT_CONFIG,
  createHatchPetAgentPublicConfig,
  normalizeHatchPetAgentConfig
} = require('../../../../../packages/shared/runtime/hatch-pet-agent-contracts.cjs')

const DEFAULT_AI_CONFIG = {
  enabled: false,
  provider: 'openai-compatible',
  baseUrl: 'https://api.openai.com/v1',
  model: 'gpt-4o-mini',
  apiKeyRef: getCapabilitySecretRef('chat'),
  systemPrompt: 'You are a friendly desktop pet companion.',
  memory: {
    enabled: false
  },
  behavior: {
    enabled: false,
    useTools: true,
    cooldownMs: 1500,
    rules: [],
    decisions: []
  },
  vision: {
    mode: 'follow-chat',
    provider: 'openai-compatible',
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-4o-mini',
    apiKeyRef: getCapabilitySecretRef('vision')
  },
  hatchPet: DEFAULT_HATCH_PET_AGENT_CONFIG
}

const DEFAULT_REQUEST_TIMEOUT_MS = 30000
const DEFAULT_MAX_HISTORY_MESSAGES = 20
const DEFAULT_MAX_CONVERSATIONS = 20
const MAX_CONVERSATION_ID_CHARS = 160
const MAX_STORED_MESSAGE_CHARS = 8000
const MAX_USER_MESSAGE_CHARS = 4000
const BEHAVIOR_TOOL_NAME = 'openpet_behavior'
const LEGACY_BEHAVIOR_TOOL_NAME = 'ibot_behavior'
const DISPLAY_MODES = Object.freeze(['none', 'bubble', 'action', 'event'])

const HISTORY_ROLES = new Set(['user', 'assistant'])

class StructuredToolArgumentsError extends Error {}

const isPlainObject = (value) => value && typeof value === 'object' && !Array.isArray(value)

const normalizeActionCandidates = (actions = []) => (
  (Array.isArray(actions) ? actions : [])
    .map((action) => {
      const id = typeof action?.id === 'string' ? action.id.trim() : ''
      if (!id) return null
      return {
        id,
        label: typeof action.label === 'string' && action.label.trim() ? action.label.trim() : id,
        kind: typeof action.kind === 'string' && action.kind.trim() ? action.kind.trim() : 'custom'
      }
    })
    .filter(Boolean)
    .slice(0, 80)
)

const normalizeBehaviorConfig = (behavior = {}) => ({
  ...DEFAULT_AI_CONFIG.behavior,
  ...(isPlainObject(behavior) ? behavior : {}),
  enabled: Boolean(behavior?.enabled),
  useTools: behavior?.useTools !== false,
  cooldownMs: Math.max(0, Number(behavior?.cooldownMs ?? DEFAULT_AI_CONFIG.behavior.cooldownMs) || 0),
  rules: Array.isArray(behavior?.rules) ? behavior.rules : [],
  decisions: Array.isArray(behavior?.decisions) ? behavior.decisions : []
})

const normalizeMemoryConfig = (memory = {}) => ({
  ...DEFAULT_AI_CONFIG.memory,
  ...(isPlainObject(memory) ? memory : {}),
  enabled: Boolean(memory?.enabled)
})

const normalizeVisionMode = (value) => (value === 'override' ? 'override' : 'follow-chat')

const normalizeVisionConfig = (vision = {}) => ({
  mode: normalizeVisionMode(vision?.mode),
  provider: vision?.provider || DEFAULT_AI_CONFIG.vision.provider,
  baseUrl: String(vision?.baseUrl || DEFAULT_AI_CONFIG.vision.baseUrl).replace(/\/+$/, ''),
  model: vision?.model || DEFAULT_AI_CONFIG.vision.model,
  apiKeyRef: getCapabilitySecretRef('vision')
})

const normalizeConfig = (config = {}) => ({
  provider: config.provider || DEFAULT_AI_CONFIG.provider,
  baseUrl: String(config.baseUrl || DEFAULT_AI_CONFIG.baseUrl).replace(/\/+$/, ''),
  model: config.model || DEFAULT_AI_CONFIG.model,
  apiKeyRef: getCapabilitySecretRef('chat'),
  systemPrompt: config.systemPrompt ?? DEFAULT_AI_CONFIG.systemPrompt,
  enabled: Boolean(config.enabled),
  memory: normalizeMemoryConfig(config.memory),
  behavior: normalizeBehaviorConfig(config.behavior),
  vision: normalizeVisionConfig(config.vision),
  hatchPet: normalizeHatchPetAgentConfig(config.hatchPet)
})

const normalizeCompletionConfig = (config = {}) => ({
  provider: config.provider || DEFAULT_AI_CONFIG.provider,
  baseUrl: String(config.baseUrl || DEFAULT_AI_CONFIG.baseUrl).replace(/\/+$/, ''),
  model: config.model || DEFAULT_AI_CONFIG.model,
  apiKeyRef: config.apiKeyRef || getCapabilitySecretRef('chat')
})

const getBehaviorToolDefinition = ({ actions = [] } = {}) => {
  const candidates = normalizeActionCandidates(actions)
  const actionDescription = candidates.length
    ? `Optional action id. Choose only from the current pet actions: ${candidates.map((action) => `${action.id}: ${action.label} (${action.kind})`).join('; ')}. Leave empty when no action fits.`
    : 'Optional action id. Leave empty unless the current pet has a matching action.'
  return {
    type: 'function',
    function: {
      name: BEHAVIOR_TOOL_NAME,
      description: 'Choose a safe OpenPet behavior for this assistant reply.',
      parameters: {
        type: 'object',
        properties: {
          intent: { type: 'string', description: 'Short behavior intent, such as greet, celebrate, rest, or focus.' },
          actionId: {
            type: 'string',
            description: actionDescription,
            ...(candidates.length ? { enum: candidates.map((action) => action.id) } : {})
          },
          confidence: { type: 'number', description: 'Confidence from 0 to 1 that this behavior fits the reply.' },
          bubbleText: { type: 'string', description: 'Short pet bubble line. Keep it concise and user-facing.' },
          reason: { type: 'string', description: 'Short non-secret reason for the selected behavior.' },
          displayMode: {
            type: 'string',
            enum: DISPLAY_MODES,
            description: 'How OpenPet should present the behavior: none, bubble, action, or event.'
          }
        },
        required: ['intent', 'confidence']
      }
    }
  }
}

const mergeHatchPetConfigWithoutDisplayDowngrade = (currentConfig = {}, partialConfig = {}) => {
  const current = isPlainObject(currentConfig) ? currentConfig : {}
  const partial = isPlainObject(partialConfig) ? partialConfig : {}
  const next = {
    ...current,
    ...partial,
    budgets: {
      ...(isPlainObject(current.budgets) ? current.budgets : {}),
      ...(isPlainObject(partial.budgets) ? partial.budgets : {})
    }
  }
  const currentBaseUrl = typeof current.baseUrl === 'string' ? current.baseUrl : ''
  const nextBaseUrl = typeof partial.baseUrl === 'string' ? partial.baseUrl : ''
  if (
    currentBaseUrl &&
    nextBaseUrl &&
    sanitizeBaseUrlForDisplay(currentBaseUrl) === nextBaseUrl &&
    currentBaseUrl !== nextBaseUrl
  ) {
    next.baseUrl = currentBaseUrl
  }
  return next
}

const joinUrl = (baseUrl, endpointPath = '') => {
  const base = String(baseUrl || '').replace(/\/+$/, '')
  const suffix = String(endpointPath || '').replace(/^\/+/, '')
  return suffix ? `${base}/${suffix}` : base
}

const normalizeEndpointForLog = (baseUrl) => {
  try {
    const url = new URL(String(baseUrl || ''))
    return `${url.origin}${url.pathname.replace(/\/$/, '')}/chat/completions`
  } catch (_) {
    return 'invalid-ai-base-url'
  }
}

const getConfigLogDetails = (config) => ({
  provider: config.provider,
  model: config.model,
  endpoint: normalizeEndpointForLog(config.baseUrl),
  enabled: config.enabled === true,
  memoryEnabled: config.memory?.enabled === true,
  behaviorEnabled: config.behavior?.enabled === true,
  hatchPetEnabled: config.hatchPet?.enabled === true,
  hatchPetExecutionMode: config.hatchPet?.executionMode || 'shadow',
  hatchPetConfigMode: config.hatchPet?.configMode || 'follow-chat',
  hasSystemPrompt: Boolean(String(config.systemPrompt || '').trim())
})

const resolveRuntimeProviderConfig = (config, label = 'AI') => {
  const normalized = normalizeCompletionConfig(config)
  return {
    ...normalized,
    ...validateProviderConfigInput({
      provider: normalized.provider,
      baseUrl: normalized.baseUrl,
      model: normalized.model,
      label
    })
  }
}

const buildEffectiveVisionConfig = ({ config, secretService, storedState }) => {
  const normalizedVision = normalizeVisionConfig(config?.vision)
  if (normalizedVision.mode !== 'override') {
    const chatApiKey = secretService.getSecretValue(config.apiKeyRef)
    return {
      ...normalizedVision,
      provider: config.provider,
      baseUrl: config.baseUrl,
      model: config.model,
      apiKeyRef: config.apiKeyRef,
      hasApiKey: Boolean(chatApiKey),
      modelCatalog: getScopedProviderModelCatalog({
        capability: 'chat',
        provider: config.provider,
        baseUrl: config.baseUrl,
        catalog: storedState?.modelCatalog,
        secrets: [chatApiKey]
      }),
      effectiveProvider: config.provider,
      effectiveBaseUrl: sanitizeBaseUrlForDisplay(config.baseUrl),
      effectiveModel: config.model,
      effectiveHasApiKey: Boolean(chatApiKey)
    }
  }
  const visionApiKey = secretService.getSecretValue(normalizedVision.apiKeyRef)
  return {
    ...normalizedVision,
    hasApiKey: Boolean(visionApiKey),
    modelCatalog: getScopedProviderModelCatalog({
      capability: 'vision',
      provider: normalizedVision.provider,
      baseUrl: normalizedVision.baseUrl,
      catalog: storedState?.visionModelCatalog,
      secrets: [visionApiKey]
    }),
    effectiveProvider: normalizedVision.provider,
    effectiveBaseUrl: sanitizeBaseUrlForDisplay(normalizedVision.baseUrl),
    effectiveModel: normalizedVision.model,
    effectiveHasApiKey: Boolean(visionApiKey)
  }
}

const createTimeoutController = (timeoutMs) => {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  return {
    signal: controller.signal,
    clear: () => clearTimeout(timer)
  }
}

const createTimeoutError = () => {
  const error = new Error('AI provider request timed out')
  error.name = 'TimeoutError'
  return error
}

const createProviderResponseTooLargeError = () => {
  const error = new Error('AI provider response exceeded the configured byte limit')
  error.name = 'ProviderResponseTooLargeError'
  error.providerCode = 'response_too_large'
  return error
}

const createProviderResponseParseError = () => {
  const error = new Error('AI provider response body could not be parsed')
  error.name = 'ProviderResponseParseError'
  error.providerCode = 'response_parse_failed'
  return error
}

const createLinkedAbortSignal = (externalSignal, timeoutMs) => {
  const timeout = createTimeoutController(timeoutMs)
  const controller = new AbortController()
  let abortReason = ''
  const abortFromExternal = () => {
    if (!abortReason) abortReason = 'external'
    controller.abort()
  }
  const abortFromTimeout = () => {
    if (!abortReason) abortReason = 'timeout'
    controller.abort()
  }
  if (externalSignal?.aborted) abortFromExternal()
  else if (timeout.signal.aborted) abortFromTimeout()
  externalSignal?.addEventListener?.('abort', abortFromExternal, { once: true })
  timeout.signal.addEventListener?.('abort', abortFromTimeout, { once: true })
  return {
    signal: controller.signal,
    isTimeout: () => abortReason === 'timeout',
    abort: (reason) => {
      if (!abortReason) abortReason = 'internal'
      controller.abort(reason)
    },
    clear: () => {
      externalSignal?.removeEventListener?.('abort', abortFromExternal)
      timeout.signal.removeEventListener?.('abort', abortFromTimeout)
      timeout.clear()
    }
  }
}

const createAbortError = (linkedSignal) => {
  if (linkedSignal?.isTimeout?.()) return createTimeoutError()
  if (linkedSignal?.signal?.reason?.code === 'RESPONSE_BODY_TOO_LARGE') return createProviderResponseTooLargeError()
  if (linkedSignal?.signal?.reason?.name === 'ProviderResponseTooLargeError') return linkedSignal.signal.reason
  const error = new Error('AI provider request aborted')
  error.name = 'AbortError'
  return error
}

const raceWithLinkedAbort = async (operation, linkedSignal) => {
  const pendingOperation = Promise.resolve(operation)
  if (!linkedSignal?.signal) return await pendingOperation
  if (linkedSignal.signal.aborted) {
    pendingOperation.catch(() => {})
    throw createAbortError(linkedSignal)
  }
  let abortHandler
  const aborted = new Promise((_, reject) => {
    abortHandler = () => reject(createAbortError(linkedSignal))
    linkedSignal.signal.addEventListener('abort', abortHandler, { once: true })
  })
  try {
    return await Promise.race([pendingOperation, aborted])
  } finally {
    linkedSignal.signal.removeEventListener('abort', abortHandler)
  }
}

const assertProviderByteLimit = (currentBytes, maxBytes, linkedSignal) => {
  if (currentBytes <= maxBytes) return
  const error = createProviderResponseTooLargeError()
  linkedSignal?.abort?.(error)
  throw error
}

const sanitizeDiagnosticText = (value) => sanitizeLogText(value, { maxChars: 240 })

const providerErrorDiagnostic = (error) => {
  if (error?.providerStatus) return 'AI provider returned an error response'
  if (error?.providerCode === 'response_parse_failed') return 'AI provider response body could not be parsed'
  if (error?.providerCode === 'response_too_large') return 'AI provider response exceeded the configured limit'
  if (error?.name === 'TimeoutError') return 'AI provider request timed out'
  if (error?.name === 'AbortError') return 'AI provider request canceled'
  if (error instanceof StructuredToolArgumentsError) return 'AI provider returned invalid tool arguments'
  return 'AI provider request failed'
}

const safeTransportDiagnostic = (value) => {
  const normalized = String(value || '').trim()
  return /^[A-Za-z0-9_.:-]{1,80}$/.test(normalized) ? normalized : ''
}

const getSafeProviderErrorMessage = (status, code) => {
  const normalizedStatus = Number(status) || 0
  if (normalizedStatus === 401 || normalizedStatus === 403) return 'AI provider authentication failed'
  if (normalizedStatus === 404) return 'AI provider endpoint or model was not found'
  if (normalizedStatus === 429) return 'AI provider rate limit exceeded'
  if (normalizedStatus >= 500) return 'AI provider is temporarily unavailable'
  if (normalizedStatus >= 400) return 'AI provider returned an error response'
  if (code) return `AI provider request failed: ${String(code).slice(0, 64)}`
  return 'AI provider request failed'
}

const createProviderError = ({ status, code }) => {
  const safeCode = sanitizeDiagnosticText(code)
  const error = new Error(getSafeProviderErrorMessage(status, safeCode))
  error.providerStatus = status
  error.providerCode = safeCode
  return error
}

const isStreamingUnsupportedProviderResponse = ({ code, message } = {}) => {
  const details = `${String(code || '')} ${String(message || '')}`.toLowerCase()
  const unsupported = '(?:unsupported|not[_\\s-]?supported|does\\s+not\\s+support)'
  return new RegExp(`(?:stream.{0,32}${unsupported}|${unsupported}.{0,32}stream)`).test(details)
}

const isOptionalModelsProbeStatus = (status) => [404, 405, 501].includes(Number(status))

const classifyConnectionError = (error) => {
  if (error?.message === 'AI API key is not configured') {
    return { code: 'missing_api_key', message: 'AI API key is not configured' }
  }
  if (/^Unsupported AI provider:/.test(error?.message || '')) {
    return { code: 'unsupported_provider', message: 'Unsupported AI provider' }
  }
  if (error?.message === 'fetch is not available') {
    return { code: 'fetch_unavailable', message: 'Fetch is not available' }
  }
  if (error?.providerCode === 'response_too_large') {
    return { code: 'response_too_large', message: 'AI provider response exceeded the configured byte limit' }
  }
  if (error?.name === 'AbortError' || error?.message === 'AI provider request timed out') {
    return { code: 'timeout', message: 'AI provider request timed out' }
  }
  if (error?.providerStatus) {
    const status = Number(error.providerStatus) || 0
    if (status === 401 || status === 403) return { code: 'auth_failed', message: 'AI provider rejected the API key' }
    if (status === 404) return { code: 'model_or_endpoint_not_found', message: 'AI provider endpoint or model was not found' }
    if (status === 408 || status === 504) return { code: 'timeout', message: 'AI provider request timed out' }
    if (status === 429) return { code: 'rate_limited', message: 'AI provider rate limit exceeded' }
    if (status >= 500) return { code: 'provider_unavailable', message: 'AI provider is temporarily unavailable' }
    return { code: 'provider_http_error', message: `AI provider request failed with status ${status}` }
  }
  if (error?.message === 'AI provider returned an empty response') {
    return { code: 'empty_response', message: 'AI provider returned an empty response' }
  }
  return { code: 'network_error', message: 'AI provider request failed' }
}

export {
  BEHAVIOR_TOOL_NAME,
  DEFAULT_AI_CONFIG,
  DEFAULT_HATCH_PET_AGENT_CONFIG,
  DEFAULT_MAX_CONVERSATIONS,
  DEFAULT_MAX_HISTORY_MESSAGES,
  DEFAULT_REQUEST_TIMEOUT_MS,
  DISPLAY_MODES,
  HISTORY_ROLES,
  LEGACY_BEHAVIOR_TOOL_NAME,
  MAX_CONVERSATION_ID_CHARS,
  MAX_STORED_MESSAGE_CHARS,
  MAX_USER_MESSAGE_CHARS,
  StructuredToolArgumentsError,
  assertProviderBaseUrl,
  assertProviderByteLimit,
  assertProviderConfigPayload,
  buildEffectiveVisionConfig,
  classifyConnectionError,
  createAbortError,
  createHatchPetAgentPublicConfig,
  createLinkedAbortSignal,
  createProviderError,
  createProviderOperationDetails,
  createProviderResponseParseError,
  createProviderResponseTooLargeError,
  createTimeoutController,
  createTimeoutError,
  findOwnerFieldOverrides,
  getBehaviorToolDefinition,
  getCapabilitySecretRef,
  getConfigLogDetails,
  getSafeProviderErrorMessage,
  getScopedProviderModelCatalog,
  isOptionalModelsProbeStatus,
  isPlainObject,
  isStreamingUnsupportedProviderResponse,
  joinUrl,
  mergeHatchPetConfigWithoutDisplayDowngrade,
  normalizeActionCandidates,
  normalizeBehaviorConfig,
  normalizeCompletionConfig,
  normalizeConfig,
  normalizeEndpointForLog,
  normalizeHatchPetAgentConfig,
  normalizeMemoryConfig,
  normalizeVisionConfig,
  normalizeVisionMode,
  providerErrorDiagnostic,
  raceWithLinkedAbort,
  resolveRuntimeProviderConfig,
  safeTransportDiagnostic,
  sanitizeBaseUrlForDisplay,
  sanitizeDiagnosticText,
  validateProviderConfigInput
}
