import type {
  AiBehaviorRule,
  AiConnectionTestResult,
  AiPersonaOverride,
  AiTalkTraceDiagnosticsFilters,
  HatchPetAgentConfigSaveRequest,
  HatchPetAgentConfigView,
  ImageGenerationConfigViewState,
  ImageGenerationHealthCheckResult,
  ProviderModelDiscoveryResult
} from '@openpet/shared/src/openpet-contracts.ts'

export interface PersonaDraft {
  name: string
  identity: string
  tone: string
  speakingStyle: string
  relationshipToUser: string
  actionStyle: string
  coreTraitsText: string
  boundariesText: string
}

const PERSONA_FIELDS = [
  'name',
  'identity',
  'tone',
  'speakingStyle',
  'relationshipToUser',
  'actionStyle'
] as const

const CONNECTION_MESSAGE_REPLACEMENTS: Array<[RegExp, string]> = [
  [/^AI API key is not configured$/, '聊天 API Key 未配置'],
  [/^AI provider rejected the API key$/, '聊天 Provider 拒绝了当前 API Key'],
  [/^AI provider endpoint or model was not found$/, '聊天 Provider 的接口或模型不存在'],
  [/^AI provider rate limit exceeded$/, '聊天 Provider 已触发限流'],
  [/^AI provider is temporarily unavailable$/, '聊天 Provider 暂时不可用'],
  [/^AI provider returned an error response$/, '聊天 Provider 返回了错误响应'],
  [/^AI provider connection test succeeded$/, '聊天 Provider 连接测试通过']
]

const CONNECTION_PROBE_MESSAGE_REPLACEMENTS: Array<[RegExp, string]> = [
  [/^AI provider model discovery timed out$/, '聊天 Provider 模型列表探测超时'],
  [/^AI provider rate limit exceeded$/, '聊天 Provider 已触发限流'],
  [/^AI provider is temporarily unavailable$/, '聊天 Provider 暂时不可用'],
  [/^AI provider model discovery failed$/, '聊天 Provider 模型列表探测失败'],
  [/^AI provider is reachable, but the optional \/models probe is unavailable$/, '聊天 Provider 可达，但模型列表探测不可用；请手动确认模型名称。']
]

const MODEL_DISCOVERY_MESSAGE_REPLACEMENTS: Array<[RegExp, string]> = [
  [/^AI provider rate limit exceeded$/, 'Provider 已触发限流'],
  [/^AI provider is temporarily unavailable$/, 'Provider 暂时不可用'],
  [/^AI provider rejected the API key$/, 'Provider 拒绝了当前 API Key'],
  [/^AI provider endpoint or model was not found$/, 'Provider 的接口或模型不存在'],
  [/^AI provider request failed with status (\d+)$/, 'Provider 请求失败，HTTP 状态 $1'],
  [/^AI provider model discovery failed$/, 'Provider 未能返回模型列表']
]

const IMAGE_HEALTH_MESSAGE_REPLACEMENTS: Array<[RegExp, string]> = [
  [/^Cloud image generation API key is missing$/, 'Image generation API key is missing'],
  [/^Image generation API key is missing$/, '图片 API Key 未配置'],
  [/^Cloud provider is reachable, but the optional \/models probe is unavailable$/, 'provider 可达，但模型列表探测不可用'],
  [/^Image Provider is reachable, but the optional \/models probe is unavailable$/, 'provider 可达，但模型列表探测不可用']
]

const applyMessageReplacements = (
  raw: string,
  replacements: Array<[RegExp, string]>
): string => {
  let result = raw
  for (const [pattern, replacement] of replacements) {
    result = result.replace(pattern, replacement)
  }
  return result
}

const CONNECTION_PROBE_TO_DISCOVERY_CODE: Record<string, string> = {
  unavailable: 'provider_reachable_models_unavailable',
  timed_out: 'timeout',
  failed: 'probe_failed',
  rate_limited: 'rate_limited',
  provider_unavailable: 'provider_unavailable'
}

const IMAGE_HEALTH_PROBE_TO_DISCOVERY_CODE: Record<string, string> = {
  unavailable: 'provider_reachable_models_unavailable',
  timed_out: 'timeout',
  failed: 'probe_failed'
}

export const getMainConversationId = (petPackId: string): string | undefined => (
  petPackId ? `control-center:${petPackId}:main` : undefined
)

export const parseBehaviorRules = (rulesText: string): AiBehaviorRule[] => {
  const parsed: unknown = JSON.parse(rulesText || '[]')
  if (!Array.isArray(parsed)) throw new Error('Behavior rules must be a JSON array')
  return parsed as AiBehaviorRule[]
}

export const personaToDraft = (override: AiPersonaOverride): PersonaDraft => ({
  name: override.name || '',
  identity: override.identity || '',
  tone: override.tone || '',
  speakingStyle: override.speakingStyle || '',
  relationshipToUser: override.relationshipToUser || '',
  actionStyle: override.actionStyle || '',
  coreTraitsText: Array.isArray(override.coreTraits) ? override.coreTraits.join('\n') : '',
  boundariesText: Array.isArray(override.boundaries) ? override.boundaries.join('\n') : ''
})

export const normalizePersonaListText = (value: string): string[] => (
  value
    .split('\n')
    .map((item) => item.trim())
    .filter(Boolean)
)

export const buildPersonaOverrideFromDraft = (draft: PersonaDraft): AiPersonaOverride => {
  const override: AiPersonaOverride = {}
  for (const field of PERSONA_FIELDS) {
    const value = draft[field].trim()
    if (value) override[field] = value
  }
  const coreTraits = normalizePersonaListText(draft.coreTraitsText)
  const boundaries = normalizePersonaListText(draft.boundariesText)
  if (coreTraits.length) override.coreTraits = coreTraits
  if (boundaries.length) override.boundaries = boundaries
  return override
}

export const rebindTraceDiagnosticsFilters = ({
  currentFilters,
  petPackId,
  conversationId
}: {
  currentFilters: AiTalkTraceDiagnosticsFilters
  petPackId: string
  conversationId: string
}): AiTalkTraceDiagnosticsFilters => {
  if (String(currentFilters.conversationId || '').trim()) {
    return {
      petPackId,
      conversationId
    }
  }
  if (String(currentFilters.petPackId || '').trim()) {
    return {
      petPackId,
      conversationId: ''
    }
  }
  return {
    petPackId: '',
    conversationId: ''
  }
}

export const formatConnectionStatus = ({
  result,
  hasUnsavedConfigChanges,
  hasUnsavedApiKeyDraft
}: {
  result: AiConnectionTestResult
  hasUnsavedConfigChanges: boolean
  hasUnsavedApiKeyDraft: boolean
}): string => {
  const context = `${result.provider} · ${result.baseUrl} · ${result.model} · ${result.elapsedMs}ms`
  const notice = (hasUnsavedConfigChanges || hasUnsavedApiKeyDraft)
    ? '当前存在未保存修改；本次测试使用已保存配置。'
    : ''
  const withNotice = (text: string) => (notice ? `${notice} ${text}` : text)
  const localizedMessage = applyMessageReplacements(String(result.message || ''), CONNECTION_MESSAGE_REPLACEMENTS)
  const localizedProbeMessage = applyMessageReplacements(String(result.modelsProbeMessage || ''), CONNECTION_PROBE_MESSAGE_REPLACEMENTS)

  if (result.ok && result.modelsProbe === 'ok' && result.currentModelDiscovered === false) {
    return withNotice('聊天 Provider 可达，但当前保存的聊天 Model 未出现在 /models 返回列表中；请手动确认模型名称或网关映射。')
  }
  if (result.ok) {
    const probeMessages: Record<string, string> = {
      unavailable: '聊天 Provider 可达，但模型列表探测不可用；请手动确认模型名称。',
      rate_limited: localizedProbeMessage || '聊天 Provider 已触发限流',
      provider_unavailable: localizedProbeMessage || '聊天 Provider 暂时不可用',
      timed_out: localizedProbeMessage || '聊天 Provider 可达，但模型列表探测超时。',
      failed: localizedProbeMessage || '聊天 Provider 可达，但模型列表探测失败。'
    }
    const probeDetail = result.modelsProbe ? probeMessages[result.modelsProbe] : undefined
    if (probeDetail) return withNotice(probeDetail)
  }

  const details = result.ok
    ? `连接正常：${context}${result.reply ? ` · ${result.reply}` : ''}`
    : `连接失败：${localizedMessage || result.code || 'Unknown error'} · ${context}`
  return withNotice(details)
}

export const formatImageGenerationHealthStatus = (result: ImageGenerationHealthCheckResult): string => {
  const label = '图片 Provider'
  const message = applyMessageReplacements(String(result.message || result.code || ''), IMAGE_HEALTH_MESSAGE_REPLACEMENTS)
  if (result.ok && result.modelsProbe === 'ok' && result.currentModelDiscovered === false) {
    return `${label} 可达，但当前保存的图片 Model 未出现在 /models 返回列表中；请手动确认模型名称或网关映射。`
  }
  if (result.ok) {
    if (result.code === 'provider_reachable_models_unavailable') {
      return `${label} 可达，但模型列表探测不可用；可继续尝试生成。`
    }
    return `${label} 健康检查通过：${message}`
  }
  return `${label} 健康检查失败：${message}`
}

export const formatModelDiscoveryStatus = (label: string, result: ProviderModelDiscoveryResult): string => {
  const code = String(result.code || '').trim().toLowerCase()
  if (code === 'rate_limited') return `${label} Provider 已触发限流：请稍后重试。`
  if (code === 'provider_unavailable') return `${label} Provider 暂时不可用：请检查 Provider 状态后重试。`
  if (result.ok) {
    if (result.code === 'provider_reachable_models_unavailable') {
      return `${label} 可达，但模型列表探测不可用；请手动填写模型名。`
    }
    if (result.models.length) {
      return `${label} 已发现 ${result.models.length} 个模型。`
    }
    return `${label} 探测完成，但 provider 没有返回可用模型。`
  }
  if (code.includes('timeout')) {
    return `${label} 模型探测超时：${result.message === 'AI provider model discovery timed out' ? 'Provider 模型列表探测超时' : result.message || result.code || '未知错误'}`
  }
  const message = applyMessageReplacements(String(result.message || ''), MODEL_DISCOVERY_MESSAGE_REPLACEMENTS)
  return `${label} 模型探测失败：${message || result.code || '未知错误'}`
}

export const createChatModelDiscoveryFromConnectionTest = (result: AiConnectionTestResult): ProviderModelDiscoveryResult => ({
  ok: result.modelsProbe === 'ok' || result.modelsProbe === 'unavailable',
  provider: String(result.provider || '').trim(),
  baseUrl: String(result.baseUrl || '').trim(),
  model: String(result.model || '').trim(),
  hasApiKey: Boolean(result.hasApiKey),
  models: Array.isArray(result.availableModels) ? result.availableModels : [],
  code: (result.modelsProbe && CONNECTION_PROBE_TO_DISCOVERY_CODE[result.modelsProbe])
    || String(result.code || '').trim()
    || (result.ok ? 'ok' : 'unknown_error'),
  message: String(result.modelsProbeMessage || result.message || '').trim()
})

export const createImageModelDiscoveryFromHealth = (
  result: ImageGenerationHealthCheckResult,
  activeConfig: ImageGenerationConfigViewState
): ProviderModelDiscoveryResult => ({
  ok: result.modelsProbe === 'ok' || result.modelsProbe === 'unavailable',
  provider: String(activeConfig.provider || '').trim(),
  baseUrl: String(activeConfig.baseUrl || '').trim(),
  model: String(activeConfig.model || '').trim(),
  hasApiKey: Boolean(activeConfig.hasApiKey),
  models: Array.isArray(result.availableModels) ? result.availableModels : [],
  code: (result.modelsProbe && IMAGE_HEALTH_PROBE_TO_DISCOVERY_CODE[result.modelsProbe])
    || String(result.code || '').trim()
    || (result.ok ? 'ok' : 'unknown_error'),
  message: result.modelsProbe === 'timed_out'
    ? 'Image Provider model discovery timed out after 25000ms'
    : result.modelsProbe === 'failed'
      ? 'Image Provider model discovery failed'
      : String(result.message || '').trim()
})

export const getImageTransparencyCompatibilityHint = (model: string): string => {
  const normalizedModel = String(model || '').trim()
  const normalizedModelId = normalizedModel.toLowerCase()
  if (!normalizedModel) return '请输入图片模型后再确认透明背景兼容策略。'
  if (normalizedModelId === 'gpt-image-2') {
    return 'gpt-image-2 使用不透明纯色背景合同：OpenPet host 不额外传 background 参数，生成后由本地去背流程产出透明素材。'
  }
  if (normalizedModelId === 'gpt-image-1' || normalizedModelId === 'gpt-image-1.5') {
    return `${normalizedModel} 已注册直接透明输出能力：OpenPet host 会发送 background=transparent，并请求 b64_json 输出。`
  }
  return `${normalizedModel} 未注册直接透明输出能力：OpenPet host 会发送 background=white，要求不透明纯色背景，并在生成后执行本地去背。`
}

export const defaultHatchPetAgentConfig: HatchPetAgentConfigView = {
  enabled: false,
  executionMode: 'shadow',
  configMode: 'follow-chat',
  provider: 'openai-compatible',
  baseUrl: 'https://api.openai.com/v1',
  model: 'gpt-4o-mini',
  apiKeyRef: 'ai.hatch-pet',
  systemPromptVersion: 1,
  requireIdentityReviewBeforeActions: false,
  budgets: {
    maxIdentityRegenerations: 1,
    maxActionAttemptsPerAction: 3,
    maxEvaluationAttemptsPerArtifact: 3,
    maxEvaluatorCalls: 68,
    maxProviderCalls: 64,
    maxElapsedMs: 3600000,
    maxEstimatedCost: null
  },
  hasApiKey: false,
  configSource: 'chat-fallback',
  effectiveProvider: 'openai-compatible',
  effectiveBaseUrl: 'https://api.openai.com/v1',
  effectiveModel: 'gpt-4o-mini'
}

export const cloneHatchPetAgentConfig = (config: HatchPetAgentConfigView): HatchPetAgentConfigView => ({
  ...config,
  budgets: { ...config.budgets }
})

export const buildHatchPetAgentConfigSaveRequest = (config: HatchPetAgentConfigView): HatchPetAgentConfigSaveRequest => ({
  enabled: config.enabled,
  configMode: config.configMode,
  provider: config.provider,
  baseUrl: config.baseUrl,
  model: config.model,
  requireIdentityReviewBeforeActions: config.requireIdentityReviewBeforeActions,
  budgets: {
    maxIdentityRegenerations: config.budgets.maxIdentityRegenerations,
    maxActionAttemptsPerAction: config.budgets.maxActionAttemptsPerAction,
    maxEvaluationAttemptsPerArtifact: config.budgets.maxEvaluationAttemptsPerArtifact,
    maxEvaluatorCalls: config.budgets.maxEvaluatorCalls,
    maxProviderCalls: config.budgets.maxProviderCalls,
    maxElapsedMs: config.budgets.maxElapsedMs,
    maxEstimatedCost: config.budgets.maxEstimatedCost
  }
})
