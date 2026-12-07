// @ts-check

/**
 * @typedef {import('../../../../apps/desktop/src/shared/openpet-contracts.ts').AiBehaviorConfig} AiBehaviorConfig
 * @typedef {import('../../../../apps/desktop/src/shared/openpet-contracts.ts').AiBehaviorDecision} AiBehaviorDecision
 * @typedef {import('../../../../apps/desktop/src/shared/openpet-contracts.ts').AiBehaviorIntent} AiBehaviorIntent
 * @typedef {import('../../../../apps/desktop/src/shared/openpet-contracts.ts').AiBehaviorResult} AiBehaviorResult
 * @typedef {import('../../../../apps/desktop/src/shared/openpet-contracts.ts').AiBehaviorRule} AiBehaviorRule
 * @typedef {import('../../../../apps/desktop/src/shared/openpet-contracts.ts').AiConfigViewState} AiConfigViewState
 * @typedef {import('../../../../apps/desktop/src/shared/openpet-contracts.ts').AiMemoryItemViewState} AiMemoryItemViewState
 * @typedef {import('../../../../apps/desktop/src/shared/openpet-contracts.ts').AiMemoryJobViewState} AiMemoryJobViewState
 * @typedef {import('../../../../apps/desktop/src/shared/openpet-contracts.ts').AiMemoryProfileViewState} AiMemoryProfileViewState
 * @typedef {import('../../../../apps/desktop/src/shared/openpet-contracts.ts').AiPersona} AiPersona
 * @typedef {import('../../../../apps/desktop/src/shared/openpet-contracts.ts').AiPersonaDraftViewState} AiPersonaDraftViewState
 * @typedef {import('../../../../apps/desktop/src/shared/openpet-contracts.ts').AiPersonaOverride} AiPersonaOverride
 * @typedef {import('../../../../apps/desktop/src/shared/openpet-contracts.ts').AiPersonaProfileViewState} AiPersonaProfileViewState
 * @typedef {import('../../../../apps/desktop/src/shared/openpet-contracts.ts').ImageGenerationConfigViewState} ImageGenerationConfigViewState
 * @typedef {import('../../../../apps/desktop/src/shared/openpet-contracts.ts').ImageGenerationHealthCheckResult} ImageGenerationHealthCheckResult
 * @typedef {import('../../../../apps/desktop/src/shared/openpet-contracts.ts').ImageGenerationSaveApiKeyResult} ImageGenerationSaveApiKeyResult
 * @typedef {import('../../../../apps/desktop/src/shared/openpet-contracts.ts').ProviderModelCatalogViewState} ProviderModelCatalogViewState
 */

const {
  toFiniteNumber,
  toNonNegativeInteger,
  toRecord,
  toViewString,
  uniqueStrings
} = require('./common.cjs')

const IMAGE_HEALTH_MODEL_PROBE_STATUSES = new Set(['ok', 'unavailable', 'failed', 'timed_out'])
const AI_BEHAVIOR_RULE_ACTION_TYPES = new Set(['say', 'playAction', 'setEvent'])
const AI_BEHAVIOR_DISPLAY_MODES = new Set(['none', 'bubble', 'action', 'event'])

/**
 * @param {unknown} catalog
 * @returns {ProviderModelCatalogViewState}
 */
const createProviderModelCatalogView = (catalog = {}) => {
  const input = toRecord(catalog)
  return {
    cacheKey: typeof input.cacheKey === 'string' ? input.cacheKey : '',
    models: Array.isArray(input.models) ? uniqueStrings(input.models) : [],
    fetchedAt: typeof input.fetchedAt === 'string' ? input.fetchedAt : '',
    source: input.source === 'saved' ? 'saved' : 'none'
  }
}

/**
 * @param {unknown} config
 * @returns {AiConfigViewState}
 */
const createAiConfigView = (config = {}) => {
  const input = toRecord(config)
  const memory = toRecord(input.memory)
  const behavior = toRecord(input.behavior)
  const vision = toRecord(input.vision)
  return {
    enabled: Boolean(input.enabled),
    provider: typeof input.provider === 'string' ? input.provider : '',
    baseUrl: typeof input.baseUrl === 'string' ? input.baseUrl : '',
    model: typeof input.model === 'string' ? input.model : '',
    apiKeyRef: typeof input.apiKeyRef === 'string' ? input.apiKeyRef : '',
    systemPrompt: typeof input.systemPrompt === 'string' ? input.systemPrompt : '',
    memory: {
      enabled: Boolean(memory.enabled)
    },
    behavior: {
      enabled: Boolean(behavior.enabled),
      useTools: Boolean(behavior.useTools),
      cooldownMs: toNonNegativeInteger(behavior.cooldownMs),
      rules: Array.isArray(behavior.rules) ? behavior.rules.filter((item) => item && typeof item === 'object') : [],
      decisions: Array.isArray(behavior.decisions) ? behavior.decisions.filter((item) => item && typeof item === 'object') : []
    },
    vision: {
      mode: vision.mode === 'override' ? 'override' : 'follow-chat',
      provider: typeof vision.provider === 'string' ? vision.provider : '',
      baseUrl: typeof vision.baseUrl === 'string' ? vision.baseUrl : '',
      model: typeof vision.model === 'string' ? vision.model : '',
      apiKeyRef: typeof vision.apiKeyRef === 'string' ? vision.apiKeyRef : '',
      hasApiKey: Boolean(vision.hasApiKey),
      modelCatalog: createProviderModelCatalogView(vision.modelCatalog),
      effectiveProvider: typeof vision.effectiveProvider === 'string' ? vision.effectiveProvider : '',
      effectiveBaseUrl: typeof vision.effectiveBaseUrl === 'string' ? vision.effectiveBaseUrl : '',
      effectiveModel: typeof vision.effectiveModel === 'string' ? vision.effectiveModel : '',
      effectiveHasApiKey: Boolean(vision.effectiveHasApiKey)
    },
    hasApiKey: Boolean(input.hasApiKey),
    modelCatalog: createProviderModelCatalogView(input.modelCatalog)
  }
}

/**
 * @param {unknown} value
 * @returns {AiBehaviorIntent | null}
 */
const createAiBehaviorIntentView = (value) => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const input = toRecord(value)
  return {
    ...(typeof input.label === 'string' ? { label: input.label } : {}),
    ...(typeof input.kind === 'string' ? { kind: input.kind } : {}),
    actionId: toViewString(input.actionId),
    bubbleText: toViewString(input.bubbleText),
    ...(typeof input.reason === 'string' ? { reason: input.reason } : {}),
    ...(typeof input.displayMode === 'string' && AI_BEHAVIOR_DISPLAY_MODES.has(input.displayMode)
      ? { displayMode: /** @type {'none' | 'bubble' | 'action' | 'event'} */ (input.displayMode) }
      : {}),
    intent: toViewString(input.intent),
    confidence: toFiniteNumber(input.confidence)
  }
}

/**
 * @param {unknown} replay
 * @returns {{ reply: string, behaviorIntent: AiBehaviorIntent | null }}
 */
const createAiBehaviorReplayView = (replay) => {
  const input = toRecord(replay)
  return {
    reply: toViewString(input.reply),
    behaviorIntent: createAiBehaviorIntentView(input.behaviorIntent)
  }
}

/**
 * @param {unknown} rule
 * @param {number} index
 * @returns {AiBehaviorRule | null}
 */
const createAiBehaviorRuleView = (rule, index = 0) => {
  if (!rule || typeof rule !== 'object' || Array.isArray(rule)) return null
  const input = toRecord(rule)
  const when = toRecord(input.when)
  const then = toRecord(input.then)
  return {
    id: toViewString(input.id) || `rule-${index + 1}`,
    enabled: input.enabled !== false,
    priority: toFiniteNumber(input.priority),
    when: {
      intent: toViewString(when.intent),
      minConfidence: toFiniteNumber(when.minConfidence),
      contains: uniqueStrings(when.contains),
      actionKind: toViewString(when.actionKind)
    },
    then: {
      type: typeof then.type === 'string' && AI_BEHAVIOR_RULE_ACTION_TYPES.has(then.type)
        ? /** @type {'say' | 'playAction' | 'setEvent'} */ (then.type)
        : 'playAction',
      text: toViewString(then.text),
      actionId: toViewString(then.actionId),
      event: toViewString(then.event),
      message: toViewString(then.message)
    }
  }
}

/**
 * @param {AiBehaviorRule | null} rule
 * @returns {rule is AiBehaviorRule}
 */
const isAiBehaviorRuleView = (rule) => Boolean(rule)

/**
 * @param {unknown} decision
 * @param {number} index
 * @returns {AiBehaviorDecision | null}
 */
const createAiBehaviorDecisionView = (decision, index = 0) => {
  if (!decision || typeof decision !== 'object' || Array.isArray(decision)) return null
  const input = toRecord(decision)
  const displayMode = typeof input.displayMode === 'string' && AI_BEHAVIOR_DISPLAY_MODES.has(input.displayMode)
    ? /** @type {'none' | 'bubble' | 'action' | 'event'} */ (input.displayMode)
    : ''
  return {
    id: Number.isFinite(Number(input.id)) ? Number(input.id) : index + 1,
    timestamp: toViewString(input.timestamp),
    matched: Boolean(input.matched),
    type: toViewString(input.type),
    ruleId: toViewString(input.ruleId),
    reason: toViewString(input.reason),
    actionId: toViewString(input.actionId),
    label: toViewString(input.label),
    kind: toViewString(input.kind),
    event: toViewString(input.event),
    intent: toViewString(input.intent),
    ...(typeof input.providerReason === 'string' ? { providerReason: input.providerReason } : {}),
    ...(displayMode ? { displayMode } : {}),
    inputSummary: toViewString(input.inputSummary),
    cooldown: Boolean(input.cooldown),
    fallback: Boolean(input.fallback),
    blockedReason: toViewString(input.blockedReason),
    replay: createAiBehaviorReplayView(input.replay),
    ...(input.replayRedacted !== undefined ? { replayRedacted: Boolean(input.replayRedacted) } : {})
  }
}

/**
 * @param {AiBehaviorDecision | null} decision
 * @returns {decision is AiBehaviorDecision}
 */
const isAiBehaviorDecisionView = (decision) => Boolean(decision)

/**
 * @param {unknown} decisions
 * @returns {AiBehaviorDecision[]}
 */
const createAiBehaviorDecisionListView = (decisions) => (
  Array.isArray(decisions)
    ? decisions
      .map((decision, index) => createAiBehaviorDecisionView(decision, index))
      .filter(isAiBehaviorDecisionView)
    : []
)

/**
 * @param {unknown} config
 * @returns {AiBehaviorConfig}
 */
const createAiBehaviorConfigView = (config = {}) => {
  const input = toRecord(config)
  return {
    enabled: Boolean(input.enabled),
    useTools: input.useTools !== false,
    cooldownMs: toNonNegativeInteger(input.cooldownMs),
    rules: Array.isArray(input.rules)
      ? input.rules
        .map((rule, index) => createAiBehaviorRuleView(rule, index))
        .filter(isAiBehaviorRuleView)
      : [],
    decisions: createAiBehaviorDecisionListView(input.decisions)
  }
}

/**
 * @param {unknown} result
 * @returns {AiBehaviorResult}
 */
const createAiBehaviorResultView = (result = {}) => {
  const input = toRecord(result)
  const replayOf = Number(input.replayOf)
  const displayMode = typeof input.displayMode === 'string' && AI_BEHAVIOR_DISPLAY_MODES.has(input.displayMode)
    ? /** @type {'none' | 'bubble' | 'action' | 'event'} */ (input.displayMode)
    : ''
  return {
    matched: Boolean(input.matched),
    reason: toViewString(input.reason),
    ...(typeof input.type === 'string' ? { type: input.type } : {}),
    ...(input.ruleId !== undefined ? { ruleId: toViewString(input.ruleId) } : {}),
    ...(input.actionId !== undefined ? { actionId: toViewString(input.actionId) } : {}),
    ...(input.label !== undefined ? { label: toViewString(input.label) } : {}),
    ...(input.kind !== undefined ? { kind: toViewString(input.kind) } : {}),
    ...(input.event !== undefined ? { event: toViewString(input.event) } : {}),
    ...(input.intent !== undefined ? { intent: toViewString(input.intent) } : {}),
    ...(typeof input.providerReason === 'string' ? { providerReason: input.providerReason } : {}),
    ...(displayMode ? { displayMode } : {}),
    ...(input.cooldown !== undefined ? { cooldown: Boolean(input.cooldown) } : {}),
    ...(input.fallback !== undefined ? { fallback: Boolean(input.fallback) } : {}),
    ...(input.blockedReason !== undefined ? { blockedReason: toViewString(input.blockedReason) } : {}),
    ...(Number.isFinite(replayOf) ? { replayOf } : {})
  }
}

/**
 * @param {unknown} persona
 * @returns {AiPersona}
 */
const createAiPersonaView = (persona = {}) => {
  const input = toRecord(persona)
  return {
    name: typeof input.name === 'string' ? input.name : '',
    identity: typeof input.identity === 'string' ? input.identity : '',
    tone: typeof input.tone === 'string' ? input.tone : '',
    coreTraits: uniqueStrings(input.coreTraits),
    speakingStyle: typeof input.speakingStyle === 'string' ? input.speakingStyle : '',
    relationshipToUser: typeof input.relationshipToUser === 'string' ? input.relationshipToUser : '',
    actionStyle: typeof input.actionStyle === 'string' ? input.actionStyle : '',
    boundaries: uniqueStrings(input.boundaries)
  }
}

/**
 * @param {unknown} persona
 * @returns {AiPersonaOverride}
 */
const createAiPersonaOverrideView = (persona = {}) => {
  const input = toRecord(persona)
  return {
    ...(typeof input.name === 'string' ? { name: input.name } : {}),
    ...(typeof input.identity === 'string' ? { identity: input.identity } : {}),
    ...(typeof input.tone === 'string' ? { tone: input.tone } : {}),
    ...(Array.isArray(input.coreTraits) ? { coreTraits: uniqueStrings(input.coreTraits) } : {}),
    ...(typeof input.speakingStyle === 'string' ? { speakingStyle: input.speakingStyle } : {}),
    ...(typeof input.relationshipToUser === 'string' ? { relationshipToUser: input.relationshipToUser } : {}),
    ...(typeof input.actionStyle === 'string' ? { actionStyle: input.actionStyle } : {}),
    ...(Array.isArray(input.boundaries) ? { boundaries: uniqueStrings(input.boundaries) } : {})
  }
}

/**
 * @param {unknown} profile
 * @returns {AiPersonaProfileViewState}
 */
const createAiPersonaProfileView = (profile = {}) => {
  const input = toRecord(profile)
  return {
    petPackId: typeof input.petPackId === 'string' ? input.petPackId : '',
    petPackDisplayName: typeof input.petPackDisplayName === 'string' ? input.petPackDisplayName : '',
    packPersona: createAiPersonaView(input.packPersona),
    overridePersona: createAiPersonaOverrideView(input.overridePersona),
    effectivePersona: createAiPersonaView(input.effectivePersona),
    compiledPersonaPrompt: typeof input.compiledPersonaPrompt === 'string' ? input.compiledPersonaPrompt : '',
    compiledSystemPrompt: typeof input.compiledSystemPrompt === 'string' ? input.compiledSystemPrompt : ''
  }
}

/**
 * @param {unknown} draft
 * @returns {AiPersonaDraftViewState}
 */
const createAiPersonaDraftView = (draft = {}) => {
  const input = toRecord(draft)
  return {
    petPackId: typeof input.petPackId === 'string' ? input.petPackId : '',
    petPackDisplayName: typeof input.petPackDisplayName === 'string' ? input.petPackDisplayName : '',
    draftPersona: createAiPersonaOverrideView(input.draftPersona),
    compiledPersonaPrompt: typeof input.compiledPersonaPrompt === 'string' ? input.compiledPersonaPrompt : ''
  }
}

/**
 * @param {unknown} memory
 * @returns {AiMemoryItemViewState}
 */
const createAiMemoryItemView = (memory = {}) => {
  const input = toRecord(memory)
  const status = ['active', 'superseded', 'deleted'].includes(input.status) ? input.status : 'active'
  return {
    id: typeof input.id === 'string' ? input.id : '',
    scope: input.scope === 'petPack' ? 'petPack' : 'global',
    petPackId: typeof input.petPackId === 'string' ? input.petPackId : '',
    text: typeof input.text === 'string' ? input.text : '',
    tags: uniqueStrings(input.tags),
    confidence: toFiniteNumber(input.confidence),
    importance: toFiniteNumber(input.importance),
    sourceConversationId: typeof input.sourceConversationId === 'string' ? input.sourceConversationId : '',
    sourceMessageIds: uniqueStrings(input.sourceMessageIds),
    createdAt: typeof input.createdAt === 'string' ? input.createdAt : '',
    updatedAt: typeof input.updatedAt === 'string' ? input.updatedAt : '',
    lastUsedAt: typeof input.lastUsedAt === 'string' ? input.lastUsedAt : '',
    lastEvidenceAt: typeof input.lastEvidenceAt === 'string' ? input.lastEvidenceAt : '',
    useCount: toNonNegativeInteger(input.useCount),
    status: /** @type {'active' | 'superseded' | 'deleted'} */ (status),
    supersedes: typeof input.supersedes === 'string' ? input.supersedes : '',
    reason: typeof input.reason === 'string' ? input.reason : ''
  }
}

/**
 * @param {unknown} job
 * @returns {AiMemoryJobViewState}
 */
const createAiMemoryJobView = (job = {}) => {
  const input = toRecord(job)
  return {
    id: typeof input.id === 'string' ? input.id : '',
    petPackId: typeof input.petPackId === 'string' ? input.petPackId : '',
    conversationId: typeof input.conversationId === 'string' ? input.conversationId : '',
    status: typeof input.status === 'string' ? input.status : 'unknown',
    createdAt: typeof input.createdAt === 'string' ? input.createdAt : '',
    updatedAt: typeof input.updatedAt === 'string' ? input.updatedAt : '',
    errorCode: typeof input.errorCode === 'string' ? input.errorCode : '',
    appliedCount: toNonNegativeInteger(input.appliedCount),
    filteredCount: toNonNegativeInteger(input.filteredCount)
  }
}

/**
 * @param {unknown} profile
 * @returns {AiMemoryProfileViewState}
 */
const createAiMemoryProfileView = (profile = {}) => {
  const input = toRecord(profile)
  return {
    petPackId: typeof input.petPackId === 'string' ? input.petPackId : '',
    petPackDisplayName: typeof input.petPackDisplayName === 'string' ? input.petPackDisplayName : '',
    globalMemories: Array.isArray(input.globalMemories) ? input.globalMemories.map(createAiMemoryItemView) : [],
    petPackMemories: Array.isArray(input.petPackMemories) ? input.petPackMemories.map(createAiMemoryItemView) : [],
    recentJobs: Array.isArray(input.recentJobs) ? input.recentJobs.map(createAiMemoryJobView) : []
  }
}

/**
 * @param {unknown} config
 * @returns {ImageGenerationConfigViewState}
 */
const createImageGenerationConfigView = (config = {}) => {
  const input = toRecord(config)
  return {
    provider: typeof input.provider === 'string' ? input.provider : '',
    baseUrl: typeof input.baseUrl === 'string' ? input.baseUrl : '',
    model: typeof input.model === 'string' ? input.model : '',
    apiKeyRef: typeof input.apiKeyRef === 'string' ? input.apiKeyRef : '',
    organization: typeof input.organization === 'string' ? input.organization : '',
    project: typeof input.project === 'string' ? input.project : '',
    timeoutMs: toNonNegativeInteger(input.timeoutMs),
    maxConcurrentJobs: toNonNegativeInteger(input.maxConcurrentJobs),
    hasApiKey: Boolean(input.hasApiKey),
    apiKeyPreview: typeof input.apiKeyPreview === 'string' ? input.apiKeyPreview : '',
    apiKeyLabel: typeof input.apiKeyLabel === 'string' && input.apiKeyLabel ? input.apiKeyLabel : 'Image API Key',
    modelCatalog: createProviderModelCatalogView(input.modelCatalog)
  }
}

/**
 * @param {unknown} result
 * @returns {ImageGenerationSaveApiKeyResult}
 */
const createImageGenerationApiKeyResult = (result = {}) => {
  const input = toRecord(result)
  return {
    apiKeyRef: typeof input.apiKeyRef === 'string' ? input.apiKeyRef : '',
    hasApiKey: Boolean(input.hasApiKey),
    apiKeyPreview: typeof input.apiKeyPreview === 'string' ? input.apiKeyPreview : ''
  }
}

/**
 * @param {unknown} result
 * @returns {ImageGenerationHealthCheckResult}
 */
const createImageGenerationHealthCheckResult = (result = {}) => {
  const input = toRecord(result)
  const modelsProbe = typeof input.modelsProbe === 'string' && IMAGE_HEALTH_MODEL_PROBE_STATUSES.has(input.modelsProbe)
    ? /** @type {'ok' | 'unavailable' | 'failed' | 'timed_out'} */ (input.modelsProbe)
    : undefined
  const usage = toRecord(input.usage)
  const estimatedCostUsd = Number(usage.estimatedCostUsd)
  return {
    ok: Boolean(input.ok),
    provider: typeof input.provider === 'string' ? input.provider : '',
    code: typeof input.code === 'string' ? input.code : '',
    message: typeof input.message === 'string' ? input.message : '',
    ...(modelsProbe ? { modelsProbe } : {}),
    ...(Array.isArray(input.availableModels) ? { availableModels: uniqueStrings(input.availableModels) } : {}),
    ...(input.currentModelDiscovered !== undefined ? { currentModelDiscovered: Boolean(input.currentModelDiscovered) } : {}),
    ...(Number.isFinite(estimatedCostUsd) ? { usage: { estimatedCostUsd } } : {})
  }
}

module.exports = {
  createAiBehaviorConfigView,
  createAiBehaviorDecisionListView,
  createAiBehaviorResultView,
  createAiConfigView,
  createAiMemoryProfileView,
  createAiPersonaDraftView,
  createAiPersonaProfileView,
  createImageGenerationApiKeyResult,
  createImageGenerationConfigView,
  createImageGenerationHealthCheckResult
}
