const { sanitizeLogText } = require('../log-safety.cjs')
const { uniqueModelIds } = require('../provider-model-catalog.cjs')
const {
  getCapabilitySecretRef,
  validateProviderConfigInput
} = require('../provider-owner-policy.cjs')

const DEFAULT_CONFIG = {
  provider: 'openai-compatible',
  baseUrl: 'https://api.openai.com/v1',
  model: 'gpt-image-2',
  apiKeyRef: getCapabilitySecretRef('image'),
  organization: '',
  project: '',
  timeoutMs: 120000,
  maxConcurrentJobs: 1
}

const PROVIDER_GENERATION_TIMEOUT_MS = 120000
const DEFAULT_GPT_IMAGE_2_QUALITY = 'high'
const REQUESTED_PROVIDER_OUTPUT_COUNT = 1
const MAX_PROVIDER_OUTPUT_COUNT = 3
const VERIFIED_CREATOR_WORKFLOW_IMAGE_MODELS = Object.freeze(['gpt-image-2', 'gpt-image-1', 'gpt-image-1.5'])
const DIRECT_TRANSPARENT_IMAGE_MODELS = new Set(['gpt-image-1', 'gpt-image-1.5'])
const MAX_PROVIDER_IMAGE_URL_REDIRECTS = 3
// Reference images are conditioning inputs, not final assets. Keeping them
// bounded avoids multi-megabyte multipart uploads that can spend the whole
// provider timeout in the upstream image edit queue.
const MAX_REFERENCE_IMAGE_DIMENSION = 768
const MAX_REFERENCE_IMAGE_BYTES = 512 * 1024
const MAX_LOSSLESS_REFERENCE_DIMENSION = 1536
const REFERENCE_IMAGE_WEBP_QUALITY = 85
const SAFE_TRACE_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9:_-]{0,127}$/

const normalizeImageModelCapabilityKey = (value) => String(value || '').trim().toLowerCase()
const isGptImage2Model = (value) => normalizeImageModelCapabilityKey(value) === 'gpt-image-2'

const normalizeTraceId = (value) => {
  const normalized = String(value || '').trim()
  return SAFE_TRACE_ID_PATTERN.test(normalized) ? normalized : ''
}

const normalizeImageTraceContext = (value = {}) => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  return Object.fromEntries([
    ['runId', normalizeTraceId(value.runId)],
    ['actionId', normalizeTraceId(value.actionId)],
    ['stage', normalizeTraceId(value.stage)],
    ['candidateId', normalizeTraceId(value.candidateId)]
  ].filter(([, entry]) => entry))
}

const isPlainObject = (value) => value && typeof value === 'object' && !Array.isArray(value)

const normalizeBaseUrl = (value, fallback) => String(value || fallback || '').trim().replace(/\/+$/, '')

const buildProviderEndpointUrl = (baseUrl, endpoint) => {
  const normalizedBase = normalizeBaseUrl(baseUrl)
  const normalizedEndpoint = `/${String(endpoint || '').replace(/^\/+/, '')}`
  return `${normalizedBase}${normalizedEndpoint}`
}

const getUrlHost = (value) => {
  try {
    return new URL(String(value || '')).host
  } catch (_) {
    return ''
  }
}

const hasLegacyProviderConfig = (config = {}) => (
  Object.hasOwn(config, 'defaultBackend') ||
  isPlainObject(config.cloud) ||
  isPlainObject(config.local)
)

const flatConfigLooksDefault = (config = {}) => (
  String(config?.provider || DEFAULT_CONFIG.provider).trim() === DEFAULT_CONFIG.provider &&
  normalizeBaseUrl(config?.baseUrl, DEFAULT_CONFIG.baseUrl) === DEFAULT_CONFIG.baseUrl &&
  String(config?.model || DEFAULT_CONFIG.model).trim() === DEFAULT_CONFIG.model &&
  Number(config?.timeoutMs ?? DEFAULT_CONFIG.timeoutMs) === DEFAULT_CONFIG.timeoutMs &&
  Number(config?.maxConcurrentJobs ?? DEFAULT_CONFIG.maxConcurrentJobs) === DEFAULT_CONFIG.maxConcurrentJobs
)

const pickLegacyProviderConfig = (config = {}) => {
  const legacyBackend = ['cloud', 'local'].includes(config?.defaultBackend) ? config.defaultBackend : 'cloud'
  const legacyCloud = isPlainObject(config.cloud) ? config.cloud : {}
  const legacyLocal = isPlainObject(config.local) ? config.local : {}
  if (legacyBackend === 'local') {
    return {
      provider: legacyLocal.provider || 'openai-compatible',
      baseUrl: legacyLocal.baseUrl || legacyLocal.endpoint || DEFAULT_CONFIG.baseUrl,
      model: legacyLocal.model || DEFAULT_CONFIG.model,
      organization: legacyLocal.organization || legacyCloud.organization || '',
      project: legacyLocal.project || legacyCloud.project || '',
      timeoutMs: legacyLocal.timeoutMs,
      maxConcurrentJobs: legacyLocal.maxConcurrentJobs
    }
  }
  return {
    provider: legacyCloud.provider || 'openai-compatible',
    baseUrl: legacyCloud.baseUrl || DEFAULT_CONFIG.baseUrl,
    model: legacyCloud.model || DEFAULT_CONFIG.model,
    organization: legacyCloud.organization || '',
    project: legacyCloud.project || '',
    timeoutMs: legacyCloud.timeoutMs || config.timeoutMs,
    maxConcurrentJobs: legacyCloud.maxConcurrentJobs || config.maxConcurrentJobs
  }
}

const normalizeConfig = (config = {}) => {
  const legacy = pickLegacyProviderConfig(config)
  const preferLegacy = hasLegacyProviderConfig(config) && flatConfigLooksDefault(config)
  return {
    ...DEFAULT_CONFIG,
    provider: String(preferLegacy ? legacy.provider : (config?.provider || legacy.provider || DEFAULT_CONFIG.provider)).trim() || DEFAULT_CONFIG.provider,
    baseUrl: normalizeBaseUrl(preferLegacy ? legacy.baseUrl : (config?.baseUrl || legacy.baseUrl), DEFAULT_CONFIG.baseUrl),
    model: String(preferLegacy ? legacy.model : (config?.model || legacy.model || DEFAULT_CONFIG.model)).trim() || DEFAULT_CONFIG.model,
    apiKeyRef: DEFAULT_CONFIG.apiKeyRef,
    organization: String(config?.organization || legacy.organization || '').trim(),
    project: String(config?.project || legacy.project || '').trim(),
    timeoutMs: Math.max(1000, Number(preferLegacy ? legacy.timeoutMs : (config?.timeoutMs ?? legacy.timeoutMs ?? DEFAULT_CONFIG.timeoutMs)) || DEFAULT_CONFIG.timeoutMs),
    maxConcurrentJobs: Math.max(1, Number(preferLegacy ? legacy.maxConcurrentJobs : (config?.maxConcurrentJobs ?? legacy.maxConcurrentJobs ?? DEFAULT_CONFIG.maxConcurrentJobs)) || DEFAULT_CONFIG.maxConcurrentJobs)
  }
}

const toPersistedConfig = (config = {}) => {
  const normalized = normalizeConfig(config)
  return {
    provider: normalized.provider,
    baseUrl: normalized.baseUrl,
    model: normalized.model,
    apiKeyRef: normalized.apiKeyRef,
    organization: normalized.organization,
    project: normalized.project,
    timeoutMs: normalized.timeoutMs,
    maxConcurrentJobs: normalized.maxConcurrentJobs
  }
}

const resolveImageRuntimeConfig = (config = {}) => ({
  ...config,
  ...validateProviderConfigInput({
    provider: config.provider,
    baseUrl: config.baseUrl,
    model: config.model,
    label: 'Image',
    allowedProviders: ['openai-compatible', 'openai']
  }),
  apiKeyRef: DEFAULT_CONFIG.apiKeyRef
})

const maskSecret = (value) => {
  const text = String(value || '').trim()
  if (!text) return ''
  return `••••${text.slice(-4)}`
}

const getMaxConcurrentJobs = (config) => Math.max(1, Number(config?.maxConcurrentJobs ?? DEFAULT_CONFIG.maxConcurrentJobs) || DEFAULT_CONFIG.maxConcurrentJobs)

const getConfigLogDetails = (config) => ({
  provider: config.provider,
  model: config.model,
  baseUrlHost: getUrlHost(config.baseUrl),
  timeoutMs: Number(config.timeoutMs) || DEFAULT_CONFIG.timeoutMs,
  maxConcurrentJobs: getMaxConcurrentJobs(config)
})

const isAbortError = (error) => (
  error?.name === 'AbortError' ||
  error?.code === 'ABORT_ERR'
)

const createAbortError = (reason) => {
  if (reason instanceof Error) return reason
  const error = new Error('Image generation request was canceled')
  error.name = 'AbortError'
  error.code = 'ABORT_ERR'
  return error
}

const getSafeTransportCauseCode = (error) => String(
  error?.cause?.code || error?.code || ''
).replace(/[^A-Za-z0-9._-]/g, '').slice(0, 80)

const sanitizeErrorMessage = (error, maxChars = 240) => sanitizeLogText(error?.message || error, { maxChars })

const normalizeTimeoutMs = (value, fallback) => {
  const numeric = Number(value)
  return Number.isFinite(numeric) && numeric > 0 ? numeric : fallback
}

const normalizeProviderQuality = (value, fallback = '') => {
  const normalized = String(value || '').trim().toLowerCase()
  if (['low', 'medium', 'high', 'auto'].includes(normalized)) return normalized
  return fallback
}

const getProviderImageQuality = ({ model, constraints = {} }) => {
  const explicit = normalizeProviderQuality(constraints.quality)
  if (explicit) return explicit
  return isGptImage2Model(model) ? DEFAULT_GPT_IMAGE_2_QUALITY : ''
}

const getProviderGenerationBackgroundMode = ({ model, constraints }) => {
  const capabilityKey = normalizeImageModelCapabilityKey(model)
  if (capabilityKey === 'gpt-image-2') return 'omitted'
  return DIRECT_TRANSPARENT_IMAGE_MODELS.has(capabilityKey) && constraints.transparent
    ? 'transparent'
    : 'white'
}

const normalizeProviderOutputCount = (value) => {
  if (!Number.isInteger(value) || value < 1 || value > MAX_PROVIDER_OUTPUT_COUNT) {
    throw new Error(`Image outputCount must be an integer from 1 to ${MAX_PROVIDER_OUTPUT_COUNT}`)
  }
  return value
}

const sanitizeModelId = (value) => String(value || '')
  .replace(/[\u0000-\u001F\u007F]/g, '')
  .trim()

const isVerifiedCreatorWorkflowImageModel = (value) => VERIFIED_CREATOR_WORKFLOW_IMAGE_MODELS
  .includes(normalizeImageModelCapabilityKey(sanitizeModelId(value)))

const createCreatorWorkflowModelPolicy = ({ config, catalog }) => {
  const discoveredModels = Array.isArray(catalog?.models)
    ? uniqueModelIds(catalog.models.map(sanitizeModelId).filter(Boolean))
    : []
  const preferredModel = sanitizeModelId(config.model)
  const verifiedModelsByCapability = new Map()
  const addVerifiedModel = (modelId) => {
    const capabilityKey = normalizeImageModelCapabilityKey(modelId)
    if (!capabilityKey || verifiedModelsByCapability.has(capabilityKey)) return
    verifiedModelsByCapability.set(capabilityKey, modelId)
  }
  if (isVerifiedCreatorWorkflowImageModel(preferredModel)) addVerifiedModel(preferredModel)
  discoveredModels.filter(isVerifiedCreatorWorkflowImageModel).forEach(addVerifiedModel)
  const verifiedModels = uniqueModelIds([...verifiedModelsByCapability.values()])
  const preferredCapabilityKey = normalizeImageModelCapabilityKey(preferredModel)
  return {
    evidenceScope: 'creator-one-click-default',
    preferredModel,
    verifiedModels,
    fallbackModels: verifiedModels.filter((modelId) => (
      normalizeImageModelCapabilityKey(modelId) !== preferredCapabilityKey
    )),
    discoveredModels,
    preferredModelVerified: isVerifiedCreatorWorkflowImageModel(preferredModel)
  }
}

const extractProviderBusinessError = (body) => {
  if (!isPlainObject(body)) return ''
  if (Array.isArray(body.data)) return ''
  const message = String(body.error?.message || body.message || body.msg || '').trim()
  if (!message) return ''
  return message.slice(0, 240)
}

const isOptionalModelsProbeStatus = (status) => [404, 405, 501].includes(Number(status))

const classifyImageProviderHttpFailure = (status) => {
  const normalizedStatus = Number(status)
  if (normalizedStatus === 401 || normalizedStatus === 403) {
    return {
      code: 'auth_failed',
      message: 'Image Provider rejected the API key'
    }
  }
  return {
    code: 'provider_unhealthy',
    message: `Image Provider responded with HTTP ${status}`
  }
}

const extractDiscoveredModels = (body, { secrets = [] } = {}) => {
  const source = Array.isArray(body?.data)
    ? body.data
    : Array.isArray(body?.models)
      ? body.models
      : []
  return uniqueModelIds(
    source.map((entry) => (typeof entry === 'string' ? entry : entry?.id)),
    { secrets, sort: false }
  )
}

const shouldTryFallbackImageModel = (error) => {
  // A fallback is safe only after the Provider explicitly rejected this model.
  // Transport failures and 5xx responses may hide a completed, billable request.
  return [400, 404, 422].includes(Number(error?.httpStatus))
}

const normalizePromptCompilerEvidence = (value = {}) => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const taskType = String(value.taskType || '').trim()
  const stage = String(value.stage || '').trim()
  const aspectRatio = String(value.aspectRatio || '').trim()
  const normalizeIdentifier = (entry, maxLength = 120) => {
    const text = String(entry || '').trim().slice(0, maxLength)
    return /^[a-z0-9][a-z0-9._:-]*$/i.test(text) ? text : ''
  }
  const promptClauseIds = Array.isArray(value.promptClauseIds)
    ? value.promptClauseIds.map((entry) => normalizeIdentifier(entry)).filter(Boolean).slice(0, 64)
    : []
  return {
    visualPlanVersion: Math.max(0, Number(value.visualPlanVersion) || 0),
    providerImageTaskVersion: Math.max(0, Number(value.providerImageTaskVersion) || 0),
    promptCompilerVersion: Math.max(0, Number(value.promptCompilerVersion || value.version) || 0),
    promptRenderer: normalizeIdentifier(value.promptRenderer),
    modelCapabilityProfile: normalizeIdentifier(value.modelCapabilityProfile),
    taskType: /^[a-z][a-z-]{0,79}$/.test(taskType) ? taskType : '',
    stage: /^[a-z][a-z-]{0,79}$/.test(stage) ? stage : '',
    width: Math.max(0, Number(value.width) || 0),
    height: Math.max(0, Number(value.height) || 0),
    aspectRatio: /^\d+:\d+$/.test(aspectRatio) ? aspectRatio : '',
    referenceImageCount: Math.max(0, Number(value.referenceImageCount) || 0),
    requestedOutputCount: Math.max(0, Number(value.requestedOutputCount) || 0),
    backgroundStrategy: normalizeIdentifier(value.backgroundStrategy),
    frameBeatCount: Math.max(0, Number(value.frameBeatCount) || 0),
    promptCharacterCount: Math.max(0, Number(value.promptCharacterCount) || 0),
    promptClauseIds,
    promptSafety: String(value.promptSafety || '').trim()
  }
}

const normalizePromptVariantConstraints = (value = {}, fallback = {}) => ({
  width: Math.max(0, Number(value.width ?? fallback.width) || 0),
  height: Math.max(0, Number(value.height ?? fallback.height) || 0),
  transparent: Boolean(value.transparent ?? fallback.transparent),
  backgroundStrategy: String(value.backgroundStrategy || fallback.backgroundStrategy || '').trim(),
  ...(normalizeProviderQuality(value.quality || fallback.quality)
    ? { quality: normalizeProviderQuality(value.quality || fallback.quality) }
    : {})
})

const resolvePromptVariantCapabilityContract = (model) => {
  const capabilityKey = normalizeImageModelCapabilityKey(model)
  if (capabilityKey === 'gpt-image-2') {
    return {
      profile: 'gpt-image-2-v1',
      backgroundStrategy: 'solid-background-then-local-removal',
      transparent: false
    }
  }
  if (DIRECT_TRANSPARENT_IMAGE_MODELS.has(capabilityKey)) {
    return {
      profile: 'gpt-image-edit-transparent-v1',
      backgroundStrategy: 'direct-transparent-output',
      transparent: true
    }
  }
  return {
    profile: `generic-image-edit-v1:${capabilityKey.slice(0, 80)}`,
    backgroundStrategy: 'solid-background-then-local-removal',
    transparent: false
  }
}

const assertPromptVariantCapabilityContract = ({ model, prompt, promptCompiler, constraints }) => {
  if (!promptCompiler) return
  const hasCapabilityEvidence = (
    Number(promptCompiler.promptCompilerVersion) >= 3 ||
    Boolean(promptCompiler.modelCapabilityProfile) ||
    Boolean(promptCompiler.backgroundStrategy)
  )
  if (!hasCapabilityEvidence) return
  const expected = resolvePromptVariantCapabilityContract(model)
  if (
    promptCompiler.modelCapabilityProfile !== expected.profile ||
    promptCompiler.backgroundStrategy !== expected.backgroundStrategy ||
    Boolean(constraints.transparent) !== expected.transparent ||
    (constraints.backgroundStrategy && constraints.backgroundStrategy !== expected.backgroundStrategy) ||
    (!expected.transparent && /\btransparent\b/i.test(prompt))
  ) {
    const error = new Error(`Image Provider prompt variant capability contract does not match model ${sanitizeModelId(model)}`)
    error.code = 'image_prompt_capability_conflict'
    throw error
  }
}

const normalizeProviderPromptVariants = ({ variants, prompt, promptCompiler, constraints, model }) => {
  const source = Array.isArray(variants) && variants.length
    ? variants.slice(0, 8)
    : [{ model, prompt, promptCompiler, constraints }]
  const seen = new Set()
  const normalized = []
  for (const entry of source) {
    if (!isPlainObject(entry)) continue
    const candidateModel = sanitizeModelId(entry.model)
    const capabilityKey = normalizeImageModelCapabilityKey(candidateModel)
    const candidatePrompt = String(entry.prompt || '').trim()
    if (!candidateModel || !capabilityKey || !candidatePrompt || candidatePrompt.length > 12000 || seen.has(capabilityKey)) continue
    const candidateConstraints = normalizePromptVariantConstraints(entry.constraints, constraints)
    if (!candidateConstraints.width || !candidateConstraints.height) continue
    const normalizedPromptCompiler = normalizePromptCompilerEvidence(entry.promptCompiler)
    assertPromptVariantCapabilityContract({
      model: candidateModel,
      prompt: candidatePrompt,
      promptCompiler: normalizedPromptCompiler,
      constraints: candidateConstraints
    })
    seen.add(capabilityKey)
    normalized.push({
      model: candidateModel,
      prompt: candidatePrompt,
      promptCompiler: normalizedPromptCompiler,
      constraints: candidateConstraints
    })
  }
  return normalized
}

const createProviderModelAttempt = ({ model, ok, timeoutMs, durationMs, error = '', errorCode = '', httpStatus = 0, requestId = '', traceContext = null }) => ({
  model: sanitizeModelId(model),
  ok: Boolean(ok),
  timeoutMs: Math.max(0, Number(timeoutMs) || 0),
  durationMs: Math.max(0, Number(durationMs) || 0),
  ...(errorCode ? { errorCode: String(errorCode).slice(0, 80) } : {}),
  ...(Number(httpStatus) > 0 ? { httpStatus: Math.min(599, Number(httpStatus)) } : {}),
  ...(requestId ? { requestId: normalizeTraceId(requestId) } : {}),
  ...(traceContext && Object.keys(traceContext).length ? { traceContext } : {}),
  ...(error ? { error: sanitizeLogText(error, { maxChars: 240 }) } : {})
})

module.exports = {
  DEFAULT_CONFIG,
  PROVIDER_GENERATION_TIMEOUT_MS,
  DEFAULT_GPT_IMAGE_2_QUALITY,
  REQUESTED_PROVIDER_OUTPUT_COUNT,
  MAX_PROVIDER_OUTPUT_COUNT,
  VERIFIED_CREATOR_WORKFLOW_IMAGE_MODELS,
  DIRECT_TRANSPARENT_IMAGE_MODELS,
  MAX_PROVIDER_IMAGE_URL_REDIRECTS,
  MAX_REFERENCE_IMAGE_DIMENSION,
  MAX_REFERENCE_IMAGE_BYTES,
  MAX_LOSSLESS_REFERENCE_DIMENSION,
  REFERENCE_IMAGE_WEBP_QUALITY,
  normalizeImageModelCapabilityKey,
  isGptImage2Model,
  normalizeTraceId,
  normalizeImageTraceContext,
  isPlainObject,
  normalizeBaseUrl,
  buildProviderEndpointUrl,
  getUrlHost,
  hasLegacyProviderConfig,
  flatConfigLooksDefault,
  pickLegacyProviderConfig,
  normalizeConfig,
  toPersistedConfig,
  resolveImageRuntimeConfig,
  maskSecret,
  getMaxConcurrentJobs,
  getConfigLogDetails,
  isAbortError,
  createAbortError,
  getSafeTransportCauseCode,
  sanitizeErrorMessage,
  normalizeTimeoutMs,
  normalizeProviderQuality,
  getProviderImageQuality,
  getProviderGenerationBackgroundMode,
  normalizeProviderOutputCount,
  sanitizeModelId,
  isVerifiedCreatorWorkflowImageModel,
  createCreatorWorkflowModelPolicy,
  extractProviderBusinessError,
  isOptionalModelsProbeStatus,
  classifyImageProviderHttpFailure,
  extractDiscoveredModels,
  shouldTryFallbackImageModel,
  normalizePromptCompilerEvidence,
  normalizePromptVariantConstraints,
  resolvePromptVariantCapabilityContract,
  assertPromptVariantCapabilityContract,
  normalizeProviderPromptVariants,
  createProviderModelAttempt
}
