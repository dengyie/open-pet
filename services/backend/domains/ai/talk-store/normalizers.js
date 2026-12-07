import crypto from 'node:crypto'

const SCHEMA_VERSION = 1
const DEFAULT_CONTEXT_POLICY = Object.freeze({
  maxContextMessages: 20,
  maxContextTurns: 10
})
const MESSAGE_ROLES = new Set(['user', 'assistant'])
const MAX_MESSAGE_CHARS = 8000
const MEMORY_SCOPES = new Set(['global', 'petPack'])
const MEMORY_OPERATIONS = new Set(['create', 'update', 'reinforce', 'ignore'])
const MEMORY_STATUSES = new Set(['active', 'superseded', 'deleted'])
const MAX_MEMORY_TEXT_CHARS = 500
const MAX_MEMORY_TAGS = 12
const MAX_MESSAGES_PER_CONVERSATION = 400
const MAX_EXTERNAL_CONVERSATIONS = 500
// Cap active memories so the store cannot grow without bound. Traces/utterances
// already have caps; memories did not, which made every persist() write and
// findActiveMemory() scan linearly slower over time. Pruning keeps the active
// set to the most important/confident/recent entries; the rest move into a
// bounded inactive audit history.
const MAX_ACTIVE_MEMORIES = 200
const MAX_INACTIVE_MEMORIES = 400
const MAX_MEMORY_JOBS = 200
const MAX_PET_UTTERANCE_TEXT_CHARS = 1000
const MAX_PET_UTTERANCES_PER_PACK = 100
const DEFAULT_RECENT_PET_UTTERANCE_LIMIT = 6
const DEFAULT_RECENT_PET_UTTERANCE_CHARS = 1200
const MAX_TRACE_ITEMS = 50
const DEFAULT_TRACE_LIMIT = 20
const MAX_TRACE_RECORDS = 200

const isPlainObject = (value) => Boolean(value && typeof value === 'object' && !Array.isArray(value))

const createEmptyState = () => ({
  schemaVersion: SCHEMA_VERSION,
  sessions: {},
  conversations: {},
  messages: {},
  personaOverrides: {},
  memories: {},
  petUtterances: {},
  memoryJobs: {},
  traces: {}
})

const clone = (value) => JSON.parse(JSON.stringify(value))

const createSessionId = ({ entrypoint, petPackId }) => `${entrypoint || 'control-center'}:${petPackId || 'legacy-cat'}`

const createMessageId = ({ sessionId, conversationId }) => `${sessionId}:${conversationId}:message:${crypto.randomUUID()}`

const createMemoryId = () => `memory:${Date.now().toString(36)}:${Math.random().toString(36).slice(2, 10)}`

const createTraceId = () => `trace:${Date.now().toString(36)}:${Math.random().toString(36).slice(2, 10)}`

const createPetUtteranceId = () => `pet-utterance:${Date.now().toString(36)}:${Math.random().toString(36).slice(2, 10)}`

const createMemoryJobId = () => `memory-job:${Date.now().toString(36)}:${Math.random().toString(36).slice(2, 10)}`

const hashText = (value) => crypto.createHash('sha256').update(String(value || '')).digest('hex')

const normalizeMessages = (messages) => {
  if (!Array.isArray(messages)) return []
  return messages.map((message) => {
    if (!isPlainObject(message) || !MESSAGE_ROLES.has(message.role)) return null
    const content = typeof message.content === 'string' ? message.content.trim().slice(0, MAX_MESSAGE_CHARS) : ''
    if (!content) return null
    return {
      ...message,
      id: typeof message.id === 'string' && message.id ? message.id : '',
      role: message.role,
      content,
      createdAt: typeof message.createdAt === 'string' ? message.createdAt : ''
    }
  }).filter(Boolean)
}

const normalizePetUtterance = (utterance) => {
  if (!isPlainObject(utterance)) return null
  const text = typeof utterance.text === 'string'
    ? utterance.text.trim().replace(/\s+/g, ' ').slice(0, MAX_PET_UTTERANCE_TEXT_CHARS)
    : ''
  const petPackId = typeof utterance.petPackId === 'string' ? utterance.petPackId.trim() : ''
  if (!text || !petPackId) return null
  const ttlMs = Number(utterance.ttlMs)
  return {
    ...utterance,
    id: typeof utterance.id === 'string' && utterance.id ? utterance.id : '',
    petPackId,
    text,
    source: typeof utterance.source === 'string' ? utterance.source.trim().slice(0, 120) : '',
    ttlMs: Number.isFinite(ttlMs) && ttlMs > 0 ? Math.round(ttlMs) : 0,
    createdAt: typeof utterance.createdAt === 'string' && utterance.createdAt ? utterance.createdAt : ''
  }
}

const normalizePetUtterances = (petUtterances) => {
  if (!isPlainObject(petUtterances)) return {}
  return Object.fromEntries(
    Object.entries(petUtterances).map(([petPackId, utterances]) => {
      const packId = typeof petPackId === 'string' ? petPackId.trim() : ''
      const normalized = (Array.isArray(utterances) ? utterances : [])
        .map((utterance) => normalizePetUtterance({ ...utterance, petPackId: utterance?.petPackId || packId }))
        .filter(Boolean)
        .slice(-MAX_PET_UTTERANCES_PER_PACK)
      return [packId, normalized]
    }).filter(([petPackId]) => Boolean(petPackId))
  )
}

const normalizeState = (value) => {
  const input = isPlainObject(value) ? value : {}
  const state = createEmptyState()
  state.schemaVersion = Number(input.schemaVersion) || SCHEMA_VERSION
  state.sessions = isPlainObject(input.sessions) ? input.sessions : {}
  state.conversations = isPlainObject(input.conversations) ? input.conversations : {}
  state.messages = isPlainObject(input.messages)
    ? Object.fromEntries(Object.entries(input.messages).map(([key, messages]) => [key, normalizeMessages(messages)]))
    : {}
  state.personaOverrides = isPlainObject(input.personaOverrides) ? input.personaOverrides : {}
  state.memories = isPlainObject(input.memories) ? input.memories : {}
  state.petUtterances = normalizePetUtterances(input.petUtterances)
  state.memoryJobs = isPlainObject(input.memoryJobs) ? input.memoryJobs : {}
  state.traces = isPlainObject(input.traces) ? input.traces : {}
  return state
}

const normalizeMemoryTags = (tags) => {
  if (!Array.isArray(tags)) return []
  return Array.from(new Set(tags.map((tag) => (typeof tag === 'string' ? tag.trim() : '')).filter(Boolean))).slice(0, MAX_MEMORY_TAGS)
}

const normalizeScore = (value, fallback = 0.5) => {
  const number = Number(value)
  if (!Number.isFinite(number)) return fallback
  return Math.min(1, Math.max(0, number))
}

const normalizeMemoryOperation = (operation, petPackId) => {
  if (!isPlainObject(operation)) return null
  const op = typeof operation.operation === 'string' ? operation.operation.trim() : ''
  if (!MEMORY_OPERATIONS.has(op)) return null
  if (op === 'ignore') return { operation: op }
  const scope = typeof operation.scope === 'string' ? operation.scope.trim() : ''
  const text = typeof operation.text === 'string' ? operation.text.trim().replace(/\s+/g, ' ').slice(0, MAX_MEMORY_TEXT_CHARS) : ''
  if (!MEMORY_SCOPES.has(scope) || !text) return null
  return {
    operation: op,
    scope,
    petPackId: scope === 'petPack' ? petPackId : '',
    text,
    tags: normalizeMemoryTags(operation.tags),
    confidence: normalizeScore(operation.confidence),
    importance: normalizeScore(operation.importance),
    targetId: typeof operation.targetId === 'string' ? operation.targetId.trim() : '',
    reason: typeof operation.reason === 'string' ? operation.reason.trim().slice(0, 240) : ''
  }
}

const normalizeExistingMemory = (memory, now = () => new Date().toISOString()) => ({
  ...memory,
  id: typeof memory?.id === 'string' && memory.id ? memory.id : createMemoryId(),
  scope: MEMORY_SCOPES.has(memory?.scope) ? memory.scope : 'global',
  petPackId: typeof memory?.petPackId === 'string' ? memory.petPackId : '',
  text: typeof memory?.text === 'string' ? memory.text.trim().slice(0, MAX_MEMORY_TEXT_CHARS) : '',
  tags: normalizeMemoryTags(memory?.tags),
  confidence: normalizeScore(memory?.confidence),
  importance: normalizeScore(memory?.importance),
  sourceConversationId: typeof memory?.sourceConversationId === 'string' ? memory.sourceConversationId : '',
  sourceMessageIds: Array.isArray(memory?.sourceMessageIds) ? memory.sourceMessageIds.filter((id) => typeof id === 'string' && id) : [],
  createdAt: typeof memory?.createdAt === 'string' && memory.createdAt ? memory.createdAt : now(),
  updatedAt: typeof memory?.updatedAt === 'string' && memory.updatedAt ? memory.updatedAt : now(),
  lastUsedAt: typeof memory?.lastUsedAt === 'string' ? memory.lastUsedAt : '',
  lastEvidenceAt: typeof memory?.lastEvidenceAt === 'string' ? memory.lastEvidenceAt : '',
  useCount: Math.max(0, Number(memory?.useCount) || 0),
  status: MEMORY_STATUSES.has(memory?.status) ? memory.status : 'active',
  supersedes: typeof memory?.supersedes === 'string' ? memory.supersedes : '',
  reason: typeof memory?.reason === 'string' ? memory.reason : ''
})

const normalizePersonaOverride = (override) => {
  if (!isPlainObject(override)) return {}
  const result = {}
  for (const field of ['name', 'identity', 'tone', 'speakingStyle', 'relationshipToUser', 'actionStyle']) {
    if (typeof override[field] === 'string' && override[field].trim()) result[field] = override[field].trim()
  }
  for (const field of ['coreTraits', 'boundaries']) {
    if (Array.isArray(override[field])) {
      const values = override[field].map((item) => (typeof item === 'string' ? item.trim() : '')).filter(Boolean)
      if (values.length) result[field] = values
    }
  }
  return result
}

const summarizeMessage = (message) => ({
  id: typeof message?.id === 'string' ? message.id : '',
  role: MESSAGE_ROLES.has(message?.role) ? message.role : 'user',
  contentChars: typeof message?.content === 'string' ? message.content.length : 0,
  contentSha256: hashText(message?.content || ''),
  createdAt: typeof message?.createdAt === 'string' ? message.createdAt : ''
})

const summarizeMemory = (memory) => {
  const normalized = isPlainObject(memory) ? memory : {}
  const text = typeof normalized.text === 'string' ? normalized.text : ''
  return {
    id: typeof normalized.id === 'string' ? normalized.id : '',
    scope: MEMORY_SCOPES.has(normalized.scope) ? normalized.scope : 'global',
    petPackId: typeof normalized.petPackId === 'string' ? normalized.petPackId : '',
    conversationId: typeof normalized.sourceConversationId === 'string' ? normalized.sourceConversationId : '',
    textChars: text.length,
    textSha256: hashText(text),
    tags: normalizeMemoryTags(normalized.tags),
    confidence: normalizeScore(normalized.confidence),
    importance: normalizeScore(normalized.importance),
    sourceConversationId: typeof normalized.sourceConversationId === 'string' ? normalized.sourceConversationId : '',
    sourceMessageIds: Array.isArray(normalized.sourceMessageIds) ? normalized.sourceMessageIds.filter((id) => typeof id === 'string' && id) : [],
    status: MEMORY_STATUSES.has(normalized.status) ? normalized.status : 'active',
    useCount: Math.max(0, Number(normalized.useCount) || 0),
    createdAt: typeof normalized.createdAt === 'string' ? normalized.createdAt : '',
    updatedAt: typeof normalized.updatedAt === 'string' ? normalized.updatedAt : '',
    lastUsedAt: typeof normalized.lastUsedAt === 'string' ? normalized.lastUsedAt : '',
    lastEvidenceAt: typeof normalized.lastEvidenceAt === 'string' ? normalized.lastEvidenceAt : ''
  }
}

const normalizeTraceDecision = (decision) => {
  if (!isPlainObject(decision)) return null
  return {
    intent: typeof decision.intent === 'string' ? decision.intent.trim().slice(0, 120) : '',
    actionId: typeof decision.actionId === 'string' ? decision.actionId.trim().slice(0, 120) : '',
    confidence: Number.isFinite(Number(decision.confidence)) ? Number(decision.confidence) : 0,
    matched: Boolean(decision.matched),
    type: typeof decision.type === 'string' ? decision.type.trim().slice(0, 120) : '',
    ruleId: typeof decision.ruleId === 'string' ? decision.ruleId.trim().slice(0, 120) : '',
    reason: typeof decision.reason === 'string' ? decision.reason.trim().slice(0, 240) : '',
    displayMode: typeof decision.displayMode === 'string' ? decision.displayMode.trim().slice(0, 40) : ''
  }
}

const normalizeTraceBehavior = (behavior = {}) => {
  if (!isPlainObject(behavior)) return { providerIntent: null, finalDecision: null }
  return {
    providerIntent: normalizeTraceDecision(behavior.providerIntent),
    finalDecision: normalizeTraceDecision(behavior.finalDecision)
  }
}

const normalizeTraceEntry = (trace = {}) => {
  if (!isPlainObject(trace)) return null
  const id = typeof trace.id === 'string' ? trace.id.trim() : ''
  if (!id) return null
  const explicitType = typeof trace.type === 'string' && trace.type.trim() ? trace.type.trim() : ''
  const inferredType = explicitType || (Array.isArray(trace.filteredMemoryCandidates) ? 'ai-talk-memory-filter' : 'ai-talk-chat')
  return {
    id,
    type: inferredType,
    petPackId: typeof trace.petPackId === 'string' ? trace.petPackId.trim() : '',
    conversationId: typeof trace.conversationId === 'string' ? trace.conversationId.trim() : '',
    personaHash: typeof trace.personaHash === 'string' ? trace.personaHash.trim() : '',
    provider: typeof trace.provider === 'string' ? trace.provider.trim() : '',
    baseUrl: typeof trace.baseUrl === 'string' ? trace.baseUrl.trim() : '',
    model: typeof trace.model === 'string' ? trace.model.trim() : '',
    entrypoint: typeof trace.entrypoint === 'string' ? trace.entrypoint.trim() : '',
    historyCount: Math.max(0, Number(trace.historyCount) || 0),
    messagesCount: Math.max(0, Number(trace.messagesCount) || 0),
    messageChars: Math.max(0, Number(trace.messageChars) || 0),
    memoryContextCount: Math.max(0, Number(trace.memoryContextCount) || 0),
    memoryIdsInjected: Array.isArray(trace.memoryIdsInjected)
      ? trace.memoryIdsInjected.filter((memoryId) => typeof memoryId === 'string' && memoryId.trim())
      : [],
    recentPetActivityCount: Math.max(0, Number(trace.recentPetActivityCount) || 0),
    toolsCount: Math.max(0, Number(trace.toolsCount) || 0),
    streaming: trace.streaming === true,
    status: typeof trace.status === 'string' && trace.status.trim()
      ? trace.status.trim().slice(0, 40)
      : (trace.success === false ? 'failed' : 'completed'),
    chunkCount: Math.max(0, Number(trace.chunkCount) || 0),
    partialReplyChars: Math.max(0, Number(trace.partialReplyChars) || 0),
    elapsedMs: Math.max(0, Number(trace.elapsedMs) || 0),
    providerLatencyMs: Math.max(0, Number(trace.providerLatencyMs) || 0),
    finishReason: typeof trace.finishReason === 'string' ? trace.finishReason.trim().slice(0, 120) : '',
    cancelReason: typeof trace.cancelReason === 'string' ? trace.cancelReason.trim().slice(0, 120) : '',
    memoryExtractionScheduled: trace.memoryExtractionScheduled === true,
    behaviorDecisionScheduled: trace.behaviorDecisionScheduled === true,
    replyChars: Math.max(0, Number(trace.replyChars) || 0),
    bubbleSegmentCount: Math.max(0, Number(trace.bubbleSegmentCount) || 0),
    hasBehaviorIntent: Boolean(trace.hasBehaviorIntent),
    behaviorIntentIntent: typeof trace.behaviorIntentIntent === 'string' ? trace.behaviorIntentIntent.trim().slice(0, 120) : '',
    behaviorIntentDisplayMode: typeof trace.behaviorIntentDisplayMode === 'string' ? trace.behaviorIntentDisplayMode.trim().slice(0, 40) : '',
    behavior: normalizeTraceBehavior(trace.behavior),
    memoryJobId: typeof trace.memoryJobId === 'string' ? trace.memoryJobId.trim() : '',
    persistedMessageCount: Math.max(0, Number(trace.persistedMessageCount) || 0),
    displayMode: typeof trace.displayMode === 'string' ? trace.displayMode.trim().slice(0, 40) : '',
    errorCode: typeof trace.errorCode === 'string' ? trace.errorCode.trim().slice(0, 120) : '',
    providerStatus: Math.max(0, Number(trace.providerStatus) || 0),
    success: trace.success !== false,
    requestId: typeof trace.requestId === 'string' ? trace.requestId.trim().slice(0, 120) : '',
    createdAt: typeof trace.createdAt === 'string' && trace.createdAt ? trace.createdAt : '',
    updatedAt: typeof trace.updatedAt === 'string' && trace.updatedAt ? trace.updatedAt : '',
    filteredMemoryCandidates: Array.isArray(trace.filteredMemoryCandidates)
      ? trace.filteredMemoryCandidates
        .map((candidate) => ({
          operation: typeof candidate?.operation === 'string' ? candidate.operation.trim().slice(0, 120) : '',
          scope: typeof candidate?.scope === 'string' ? candidate.scope.trim().slice(0, 120) : '',
          reason: typeof candidate?.reason === 'string' ? candidate.reason.trim().slice(0, 120) : ''
        }))
        .filter((candidate) => candidate.operation || candidate.scope || candidate.reason)
      : []
  }
}

const createTraceView = (trace, memories = {}) => {
  const normalized = normalizeTraceEntry(trace)
  if (!normalized) return null
  const injected = normalized.memoryIdsInjected
    .map((memoryId) => summarizeMemory(memories?.[memoryId]))
    .filter((memory) => memory.id)
  const providerIntent = normalized.behavior.providerIntent || (
    normalized.hasBehaviorIntent
      ? {
          intent: normalized.behaviorIntentIntent,
          actionId: '',
          confidence: 0,
          matched: false,
          type: '',
          ruleId: '',
          reason: '',
          displayMode: normalized.behaviorIntentDisplayMode
        }
      : null
  )
  return {
    ...normalized,
    updatedAt: normalized.updatedAt || normalized.createdAt,
    conversation: {
      conversationId: normalized.conversationId,
      petPackId: normalized.petPackId,
      petPackDisplayName: normalized.petPackId
    },
    provider: {
      provider: normalized.provider,
      baseUrl: normalized.baseUrl,
      model: normalized.model
    },
    request: {
      entrypoint: normalized.entrypoint,
      historyCount: normalized.historyCount,
      messagesCount: normalized.messagesCount,
      messageChars: normalized.messageChars,
      toolsCount: normalized.toolsCount,
      recentPetActivityCount: normalized.recentPetActivityCount
    },
    memory: {
      injected,
      used: injected
    },
    behavior: {
      providerIntent,
      finalDecision: normalized.behavior.finalDecision
    },
    result: {
      streaming: normalized.streaming,
      status: normalized.status,
      chunkCount: normalized.chunkCount,
      partialReplyChars: normalized.partialReplyChars,
      elapsedMs: normalized.elapsedMs,
      providerLatencyMs: normalized.providerLatencyMs,
      finishReason: normalized.finishReason,
      cancelReason: normalized.cancelReason,
      memoryExtractionScheduled: normalized.memoryExtractionScheduled,
      behaviorDecisionScheduled: normalized.behaviorDecisionScheduled,
      replyChars: normalized.replyChars,
      persistedMessageCount: normalized.persistedMessageCount,
      bubbleSegmentCount: normalized.bubbleSegmentCount,
      displayMode: normalized.displayMode || normalized.behaviorIntentDisplayMode || ''
    }
  }
}

const normalizeDiagnosticConversation = (conversationKey, conversation, rawMessages) => {
  const messages = normalizeMessages(rawMessages || [])
  return {
    key: conversationKey,
    conversationId: conversationKey,
    id: typeof conversation?.id === 'string' ? conversation.id : '',
    sessionId: typeof conversation?.sessionId === 'string' ? conversation.sessionId : '',
    petPackId: typeof conversation?.petPackId === 'string' ? conversation.petPackId : '',
    personaPackId: typeof conversation?.personaPackId === 'string' ? conversation.personaPackId : '',
    personaHash: typeof conversation?.personaHash === 'string' ? conversation.personaHash : '',
    responseMode: typeof conversation?.responseMode === 'string' ? conversation.responseMode : '',
    messageCount: messages.length,
    messages: messages.map(summarizeMessage).slice(-MAX_TRACE_ITEMS),
    createdAt: typeof conversation?.createdAt === 'string' ? conversation.createdAt : '',
    updatedAt: typeof conversation?.updatedAt === 'string' ? conversation.updatedAt : ''
  }
}

const normalizeDiagnosticMemoryJob = (job) => ({
  id: typeof job?.id === 'string' ? job.id : '',
  petPackId: typeof job?.petPackId === 'string' ? job.petPackId : '',
  conversationId: typeof job?.conversationId === 'string' ? job.conversationId : '',
  status: typeof job?.status === 'string' ? job.status : '',
  errorCode: typeof job?.errorCode === 'string' ? job.errorCode : '',
  appliedCount: Number.isFinite(Number(job?.appliedCount)) ? Number(job.appliedCount) : 0,
  filteredCount: Number.isFinite(Number(job?.filteredCount)) ? Number(job.filteredCount) : 0,
  createdAt: typeof job?.createdAt === 'string' ? job.createdAt : '',
  updatedAt: typeof job?.updatedAt === 'string' ? job.updatedAt : ''
})

const normalizeDiagnosticTrace = (trace) => ({
  id: typeof trace?.id === 'string' ? trace.id : '',
  petPackId: typeof trace?.petPackId === 'string' ? trace.petPackId : '',
  conversationId: typeof trace?.conversationId === 'string' ? trace.conversationId : '',
  requestId: typeof trace?.requestId === 'string' ? trace.requestId : '',
  streaming: trace?.streaming === true,
  status: typeof trace?.status === 'string' ? trace.status : '',
  chunkCount: Number.isFinite(Number(trace?.chunkCount)) ? Number(trace.chunkCount) : 0,
  partialReplyChars: Number.isFinite(Number(trace?.partialReplyChars)) ? Number(trace.partialReplyChars) : 0,
  replyChars: Number.isFinite(Number(trace?.replyChars)) ? Number(trace.replyChars) : 0,
  elapsedMs: Number.isFinite(Number(trace?.elapsedMs)) ? Number(trace.elapsedMs) : 0,
  providerLatencyMs: Number.isFinite(Number(trace?.providerLatencyMs)) ? Number(trace.providerLatencyMs) : 0,
  finishReason: typeof trace?.finishReason === 'string' ? trace.finishReason : '',
  cancelReason: typeof trace?.cancelReason === 'string' ? trace.cancelReason : '',
  memoryExtractionScheduled: trace?.memoryExtractionScheduled === true,
  behaviorDecisionScheduled: trace?.behaviorDecisionScheduled === true,
  filteredMemoryCandidates: Array.isArray(trace?.filteredMemoryCandidates)
    ? trace.filteredMemoryCandidates.map((candidate) => ({
        operation: typeof candidate?.operation === 'string' ? candidate.operation : '',
        scope: typeof candidate?.scope === 'string' ? candidate.scope : '',
        reason: typeof candidate?.reason === 'string' ? candidate.reason : ''
      }))
    : [],
  createdAt: typeof trace?.createdAt === 'string' ? trace.createdAt : ''
})

const normalizeDiagnosticBehaviorDecision = (decision) => ({
  id: Number.isFinite(Number(decision?.id)) ? Number(decision.id) : 0,
  timestamp: Number.isFinite(Date.parse(decision?.timestamp))
    ? new Date(Date.parse(decision.timestamp)).toISOString()
    : '',
  matched: Boolean(decision?.matched),
  type: ['say', 'playAction', 'setEvent'].includes(decision?.type) ? decision.type : '',
  displayMode: ['none', 'bubble', 'action', 'event'].includes(decision?.displayMode) ? decision.displayMode : '',
  cooldown: Boolean(decision?.cooldown),
  fallback: Boolean(decision?.fallback),
  replayRedacted: true
})

const normalizeDiagnosticProvider = (provider = {}) => ({
  enabled: Boolean(provider.enabled),
  provider: typeof provider.provider === 'string' ? provider.provider : '',
  baseUrl: typeof provider.baseUrl === 'string' ? provider.baseUrl : '',
  model: typeof provider.model === 'string' ? provider.model : '',
  hasApiKey: Boolean(provider.hasApiKey),
  memoryEnabled: Boolean(provider.memory?.enabled),
  behaviorEnabled: Boolean(provider.behavior?.enabled)
})

export {
  DEFAULT_CONTEXT_POLICY,
  DEFAULT_RECENT_PET_UTTERANCE_CHARS,
  DEFAULT_RECENT_PET_UTTERANCE_LIMIT,
  DEFAULT_TRACE_LIMIT,
  MAX_ACTIVE_MEMORIES,
  MAX_EXTERNAL_CONVERSATIONS,
  MAX_INACTIVE_MEMORIES,
  MAX_MEMORY_JOBS,
  MAX_MEMORY_TAGS,
  MAX_MEMORY_TEXT_CHARS,
  MAX_MESSAGES_PER_CONVERSATION,
  MAX_MESSAGE_CHARS,
  MAX_PET_UTTERANCES_PER_PACK,
  MAX_PET_UTTERANCE_TEXT_CHARS,
  MAX_TRACE_ITEMS,
  MAX_TRACE_RECORDS,
  MEMORY_OPERATIONS,
  MEMORY_SCOPES,
  MEMORY_STATUSES,
  MESSAGE_ROLES,
  SCHEMA_VERSION,
  clone,
  createEmptyState,
  createMemoryId,
  createMemoryJobId,
  createMessageId,
  createPetUtteranceId,
  createSessionId,
  createTraceId,
  createTraceView,
  hashText,
  isPlainObject,
  normalizeDiagnosticBehaviorDecision,
  normalizeDiagnosticConversation,
  normalizeDiagnosticMemoryJob,
  normalizeDiagnosticProvider,
  normalizeDiagnosticTrace,
  normalizeExistingMemory,
  normalizeMemoryOperation,
  normalizeMemoryTags,
  normalizeMessages,
  normalizePersonaOverride,
  normalizePetUtterance,
  normalizePetUtterances,
  normalizeScore,
  normalizeState,
  normalizeTraceBehavior,
  normalizeTraceEntry,
  summarizeMemory,
  summarizeMessage
}
