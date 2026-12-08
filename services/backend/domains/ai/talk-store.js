import { createRequire } from 'node:module'
import {
  DEFAULT_CONTEXT_POLICY,
  DEFAULT_RECENT_PET_UTTERANCE_CHARS,
  DEFAULT_RECENT_PET_UTTERANCE_LIMIT,
  DEFAULT_TRACE_LIMIT,
  MAX_EXTERNAL_CONVERSATIONS,
  MAX_MEMORY_JOBS,
  MAX_MESSAGES_PER_CONVERSATION,
  MAX_PET_UTTERANCES_PER_PACK,
  MAX_TRACE_ITEMS,
  MAX_TRACE_RECORDS,
  SCHEMA_VERSION,
  clone,
  createEmptyState,
  createMemoryJobId,
  createMessageId,
  createPetUtteranceId,
  createSessionId,
  createTraceId,
  createTraceView,
  isPlainObject,
  normalizeDiagnosticBehaviorDecision,
  normalizeDiagnosticConversation,
  normalizeDiagnosticMemoryJob,
  normalizeDiagnosticProvider,
  normalizeDiagnosticTrace,
  normalizeExistingMemory,
  normalizeMessages,
  normalizePersonaOverride,
  normalizePetUtterance,
  normalizeState,
  normalizeTraceEntry,
  summarizeMemory
} from './talk-store/normalizers.js'
import {
  createActiveMemoryIndex,
  pruneActiveMemories,
  pruneInactiveMemories,
  rankActiveMemories,
  resolveMemoryCandidate
} from './talk-store/memory-policy.js'

const require = createRequire(import.meta.url)

const fs = require('fs')
const { writeJsonAtomic } = require('../../../../packages/shared/runtime/json-file-utils.cjs')

const backupCorruptStore = (storePath, now) => {
  if (!fs.existsSync(storePath)) return ''
  const suffix = String(now()).replace(/[:.]/g, '-')
  const backupPath = `${storePath}.corrupt-${suffix}`
  fs.copyFileSync(storePath, backupPath)
  return backupPath
}

const loadState = ({ storePath, now }) => {
  if (!fs.existsSync(storePath)) return createEmptyState()
  try {
    return normalizeState(JSON.parse(fs.readFileSync(storePath, 'utf-8')))
  } catch (_) {
    backupCorruptStore(storePath, now)
    return createEmptyState()
  }
}

const createAiTalkStore = ({ storePath, repository = null, now = () => new Date().toISOString() } = {}) => {
  if (!repository && !storePath) throw new Error('storePath or repository is required')
  if (repository && (typeof repository.loadState !== 'function' || typeof repository.commitState !== 'function')) {
    throw new TypeError('AI repository requires loadState and commitState')
  }
  let state = repository ? normalizeState(repository.loadState()) : loadState({ storePath, now })
  let committedState = clone(state)

  const recoverOrphanedMemoryJobs = () => {
    const timestamp = now()
    let interruptedCount = 0
    for (const [id, job] of Object.entries(state.memoryJobs || {})) {
      if (job?.status !== 'pending') continue
      state.memoryJobs[id] = {
        ...job,
        status: 'interrupted',
        errorCode: 'process_restarted',
        updatedAt: timestamp
      }
      interruptedCount += 1
    }
    return interruptedCount
  }

  const recoveredMemoryJobCount = recoverOrphanedMemoryJobs()

  const pruneConversationMessages = () => {
    let removedCount = 0
    for (const [conversationKey, messages] of Object.entries(state.messages || {})) {
      const normalized = normalizeMessages(messages)
      const retained = normalized.slice(-MAX_MESSAGES_PER_CONVERSATION)
      removedCount += Math.max(0, normalized.length - retained.length)
      state.messages[conversationKey] = retained
    }
    return removedCount
  }

  const pruneExternalConversations = () => {
    const external = Object.entries(state.conversations || {})
      .map(([key, conversation], order) => ({ key, conversation, order }))
      .filter(({ conversation }) => conversation?.id !== 'main')
      .sort((left, right) => {
        const leftTime = String(left.conversation?.updatedAt || left.conversation?.createdAt || '')
        const rightTime = String(right.conversation?.updatedAt || right.conversation?.createdAt || '')
        const timeOrder = leftTime.localeCompare(rightTime)
        return timeOrder !== 0 ? timeOrder : left.order - right.order
      })
    const overflow = external.slice(0, Math.max(0, external.length - MAX_EXTERNAL_CONVERSATIONS))
    if (!overflow.length) return 0

    for (const { key } of overflow) {
      delete state.conversations[key]
      delete state.messages[key]
    }
    for (const [sessionId, session] of Object.entries(state.sessions || {})) {
      const activeKey = `${sessionId}:${session?.activeConversationId || ''}`
      if (state.conversations[activeKey]) continue
      const candidates = Object.values(state.conversations)
        .filter((conversation) => conversation?.sessionId === sessionId)
        .sort((left, right) => {
          if (left.id === 'main' && right.id !== 'main') return -1
          if (right.id === 'main' && left.id !== 'main') return 1
          return String(right.updatedAt || right.createdAt || '').localeCompare(String(left.updatedAt || left.createdAt || ''))
        })
      state.sessions[sessionId] = {
        ...session,
        activeConversationId: candidates[0]?.id || ''
      }
    }
    return overflow.length
  }

  const pruneMemoryJobs = () => {
    const entries = Object.entries(state.memoryJobs || {}).map(([id, job], order) => ({ id, job, order }))
    if (entries.length <= MAX_MEMORY_JOBS) return 0
    entries.sort((left, right) => {
      const leftPending = left.job?.status === 'pending'
      const rightPending = right.job?.status === 'pending'
      if (leftPending !== rightPending) return leftPending ? -1 : 1
      const updatedOrder = String(right.job?.updatedAt || '').localeCompare(String(left.job?.updatedAt || ''))
      if (updatedOrder !== 0) return updatedOrder
      const createdOrder = String(right.job?.createdAt || '').localeCompare(String(left.job?.createdAt || ''))
      if (createdOrder !== 0) return createdOrder
      return right.order - left.order
    })
    state.memoryJobs = Object.fromEntries(entries.slice(0, MAX_MEMORY_JOBS).map(({ id, job }) => [id, job]))
    return entries.length - MAX_MEMORY_JOBS
  }

  const prunedMessageCount = pruneConversationMessages()
  const prunedExternalConversationCount = pruneExternalConversations()
  const prunedMemoryJobCount = pruneMemoryJobs()

  const activeIndex = createActiveMemoryIndex()

  const setMemory = (memoryId, memory) => {
    const id = typeof memoryId === 'string' && memoryId ? memoryId : memory?.id
    if (!id) return null
    const current = state.memories[id] ? normalizeExistingMemory(state.memories[id], now) : null
    activeIndex.remove(current, state.memories)
    const normalized = normalizeExistingMemory({ ...memory, id }, now)
    state.memories[id] = normalized
    activeIndex.add(normalized)
    return normalized
  }

  const rebuildActiveMemoryIndexes = () => {
    activeIndex.rebuild(state.memories, now)
  }

  const findActiveMemory = (memory) => activeIndex.find(memory, state.memories)

  const runPruneActiveMemories = () => pruneActiveMemories({
    memories: state.memories,
    activeIndex,
    now,
    setMemory
  })

  const runPruneInactiveMemories = () => pruneInactiveMemories({
    memories: state.memories
  })

  // The store is synchronous within one backend process. The repository diffs
  // records inside a transaction; failed commits must also roll back this view.
  const persist = (changes) => {
    try {
      if (changes && typeof repository?.commitChanges === 'function') {
        repository.commitChanges(state, changes)
        for (const [collection, keys] of Object.entries(changes)) {
          if (keys === null) committedState[collection] = clone(state[collection])
          else for (const key of keys) {
            if (Object.hasOwn(state[collection], key)) committedState[collection][key] = clone(state[collection][key])
            else delete committedState[collection][key]
          }
        }
      } else {
        if (repository) repository.commitState(state)
        else writeJsonAtomic(storePath, state)
        committedState = clone(state)
      }
    } catch (error) {
      state = clone(committedState)
      rebuildActiveMemoryIndexes()
      throw error
    }
  }

  rebuildActiveMemoryIndexes()
  const prunedActiveMemoryCount = runPruneActiveMemories()
  const prunedInactiveMemoryCount = runPruneInactiveMemories()
  if (
    recoveredMemoryJobCount > 0 ||
    prunedMessageCount > 0 ||
    prunedExternalConversationCount > 0 ||
    prunedMemoryJobCount > 0 ||
    prunedActiveMemoryCount > 0 ||
    prunedInactiveMemoryCount > 0
  ) persist()

  const getState = () => clone(state)

  const getProviderConversations = () => Object.fromEntries(
    Object.values(state.conversations)
      .filter((conversation) => conversation.sessionId === 'legacy:global')
      .map((conversation) => [conversation.id, clone(state.messages[`legacy:global:${conversation.id}`] || [])])
  )

  const replaceProviderConversations = (conversations = {}, { importOnly = false } = {}) => {
    const sessionId = 'legacy:global'
    if (importOnly && state.sessions[sessionId]) return false
    const timestamp = now()
    state.sessions[sessionId] ||= { id: sessionId, entrypoint: 'legacy', petPackId: 'global', createdAt: timestamp, updatedAt: timestamp }
    for (const [key, conversation] of Object.entries(state.conversations)) {
      if (conversation.sessionId !== sessionId) continue
      if (!Object.hasOwn(conversations, conversation.id)) {
        delete state.conversations[key]
        delete state.messages[key]
      }
    }
    for (const [id, messages] of Object.entries(conversations)) {
      const key = `${sessionId}:${id}`
      state.conversations[key] = { ...state.conversations[key], id, sessionId, entrypoint: 'legacy', petPackId: 'global', createdAt: state.conversations[key]?.createdAt || timestamp, updatedAt: timestamp }
      state.messages[key] = normalizeMessages(messages)
    }
    persist()
    return true
  }

  const clearConversation = (key) => {
    if (!Object.hasOwn(state.conversations, key)) return false
    state.messages[key] = []
    state.conversations[key] = { ...state.conversations[key], updatedAt: now() }
    persist({ conversations: [key], messages: [key] })
    return true
  }

  const ensureConversation = ({
    entrypoint = 'control-center',
    petPackId,
    conversationId = 'main',
    personaHash = ''
  } = {}) => {
    if (!petPackId || typeof petPackId !== 'string') throw new Error('petPackId is required')
    const timestamp = now()
    const sessionId = createSessionId({ entrypoint, petPackId })
    const normalizedConversationId = typeof conversationId === 'string' && conversationId.trim()
      ? conversationId.trim()
      : 'main'
    const conversationKey = `${sessionId}:${normalizedConversationId}`
    if (!state.sessions[sessionId]) {
      state.sessions[sessionId] = {
        id: sessionId,
        entrypoint,
        petPackId,
        activeConversationId: normalizedConversationId,
        createdAt: timestamp,
        updatedAt: timestamp
      }
    }
    const created = !state.conversations[conversationKey]
    let identityChanged = created
    if (created) {
      state.conversations[conversationKey] = {
        id: normalizedConversationId,
        sessionId,
        petPackId,
        title: '',
        personaPackId: petPackId,
        personaHash: personaHash || '',
        responseMode: 'complete',
        summary: '',
        summaryUpdatedAt: '',
        contextPolicy: { ...DEFAULT_CONTEXT_POLICY },
        createdAt: timestamp,
        updatedAt: timestamp
      }
      state.messages[conversationKey] = []
    } else if (personaHash && state.conversations[conversationKey].personaHash !== personaHash) {
      identityChanged = true
      state.conversations[conversationKey] = {
        ...state.conversations[conversationKey],
        personaHash,
        updatedAt: timestamp
      }
    }
    const previousSession = state.sessions[sessionId]
    // Control-center reads call ensureMainConversation on every poll; rewriting
    // the session row and committing each time is pure write amplification.
    const activeConversationChanged = previousSession?.activeConversationId !== normalizedConversationId
    if (activeConversationChanged) {
      state.sessions[sessionId] = {
        ...state.sessions[sessionId],
        activeConversationId: normalizedConversationId,
        updatedAt: timestamp
      }
    }
    if (created) pruneExternalConversations()
    if (created) {
      persist(undefined)
    } else if (identityChanged || activeConversationChanged) {
      persist({ sessions: [sessionId], conversations: [conversationKey] })
    }
    return {
      sessionId,
      conversationId: normalizedConversationId,
      conversation: clone(state.conversations[conversationKey])
    }
  }

  const ensureMainConversation = (input = {}) => ensureConversation({ ...input, conversationId: 'main' })

  const getMessages = (sessionId, conversationId = 'main') => {
    return clone(state.messages[`${sessionId}:${conversationId}`] || [])
  }

  const listConversations = ({ entrypoint = '', petPackId = '' } = {}) => {
    const requestedEntrypoint = typeof entrypoint === 'string' ? entrypoint.trim() : ''
    const requestedPetPackId = typeof petPackId === 'string' ? petPackId.trim() : ''
    return Object.entries(state.conversations || {})
      .map(([key, conversation]) => {
        const messages = normalizeMessages(state.messages[key] || [])
        return {
          id: typeof conversation?.id === 'string' ? conversation.id : '',
          conversationId: key,
          sessionId: typeof conversation?.sessionId === 'string' ? conversation.sessionId : '',
          entrypoint: typeof state.sessions?.[conversation?.sessionId]?.entrypoint === 'string'
            ? state.sessions[conversation.sessionId].entrypoint
            : '',
          petPackId: typeof conversation?.petPackId === 'string' ? conversation.petPackId : '',
          title: typeof conversation?.title === 'string' ? conversation.title : '',
          messageCount: messages.length,
          createdAt: typeof conversation?.createdAt === 'string' ? conversation.createdAt : '',
          updatedAt: typeof conversation?.updatedAt === 'string' ? conversation.updatedAt : ''
        }
      })
      .filter((conversation) => (
        (!requestedEntrypoint || conversation.entrypoint === requestedEntrypoint) &&
        (!requestedPetPackId || conversation.petPackId === requestedPetPackId)
      ))
      .sort((left, right) => String(right.updatedAt || '').localeCompare(String(left.updatedAt || '')))
      .slice(0, MAX_EXTERNAL_CONVERSATIONS)
  }

  const deleteConversation = (conversationId) => {
    const key = typeof conversationId === 'string' ? conversationId.trim() : ''
    if (!key || !state.conversations[key]) return { conversationId: key, deleted: false }
    const conversation = state.conversations[key]
    delete state.conversations[key]
    delete state.messages[key]
    if (conversation?.sessionId && state.sessions?.[conversation.sessionId]) {
      const session = state.sessions[conversation.sessionId]
      if (session.activeConversationId === conversation.id) {
        state.sessions[conversation.sessionId] = { ...session, activeConversationId: 'main', updatedAt: now() }
      }
    }
    persist()
    return { conversationId: key, deleted: true }
  }

  const appendMessages = (sessionId, conversationId = 'main', messages = []) => {
    const conversationKey = `${sessionId}:${conversationId}`
    if (!state.conversations[conversationKey]) throw new Error(`AI talk conversation does not exist: ${conversationKey}`)
    const timestamp = now()
    const current = state.messages[conversationKey] || []
    const normalized = normalizeMessages(messages).map((message) => ({
      ...message,
      id: message.id || createMessageId({ sessionId, conversationId }),
      createdAt: message.createdAt || timestamp
    }))
    state.messages[conversationKey] = [...current, ...normalized].slice(-MAX_MESSAGES_PER_CONVERSATION)
    state.conversations[conversationKey] = {
      ...state.conversations[conversationKey],
      updatedAt: timestamp
    }
    persist({ conversations: [conversationKey], messages: [conversationKey] })
    return getMessages(sessionId, conversationId)
  }

  const importMessagesIfEmpty = (sessionId, conversationId = 'main', messages = []) => {
    const conversationKey = `${sessionId}:${conversationId}`
    if (!state.conversations[conversationKey]) throw new Error(`AI talk conversation does not exist: ${conversationKey}`)
    const current = state.messages[conversationKey] || []
    if (current.length) return []
    const timestamp = now()
    const normalized = normalizeMessages(messages).map((message) => ({
      ...message,
      id: message.id || createMessageId({ sessionId, conversationId }),
      createdAt: message.createdAt || timestamp
    }))
    if (!normalized.length) return []
    state.messages[conversationKey] = normalized.slice(-MAX_MESSAGES_PER_CONVERSATION)
    state.conversations[conversationKey] = {
      ...state.conversations[conversationKey],
      updatedAt: timestamp
    }
    persist({ conversations: [conversationKey], messages: [conversationKey] })
    return getMessages(sessionId, conversationId)
  }

  const getPersonaOverride = (petPackId) => {
    const key = typeof petPackId === 'string' ? petPackId.trim() : ''
    if (!key) return {}
    return clone(normalizePersonaOverride(state.personaOverrides[key]))
  }

  const savePersonaOverride = (petPackId, override = {}) => {
    const key = typeof petPackId === 'string' ? petPackId.trim() : ''
    if (!key) throw new Error('petPackId is required')
    const normalized = normalizePersonaOverride(override)
    if (Object.keys(normalized).length) state.personaOverrides[key] = normalized
    else delete state.personaOverrides[key]
    persist({ personaOverrides: [key] })
    return getPersonaOverride(key)
  }

  const recordPetUtterance = (utterance = {}) => {
    const timestamp = now()
    const normalized = normalizePetUtterance({
      ...utterance,
      id: typeof utterance.id === 'string' && utterance.id ? utterance.id : createPetUtteranceId(),
      createdAt: typeof utterance.createdAt === 'string' && utterance.createdAt ? utterance.createdAt : timestamp
    })
    if (!normalized) throw new Error('Valid pet utterance text and petPackId are required')
    const current = Array.isArray(state.petUtterances[normalized.petPackId])
      ? state.petUtterances[normalized.petPackId]
      : []
    state.petUtterances[normalized.petPackId] = [...current, normalized].slice(-MAX_PET_UTTERANCES_PER_PACK)
    persist({ petUtterances: [normalized.petPackId] })
    return clone(normalized)
  }

  const listRecentPetUtterances = ({ petPackId, limit = DEFAULT_RECENT_PET_UTTERANCE_LIMIT, maxChars = DEFAULT_RECENT_PET_UTTERANCE_CHARS } = {}) => {
    const packId = typeof petPackId === 'string' ? petPackId.trim() : ''
    if (!packId) return []
    const max = Math.max(0, Number(limit) || 0)
    const charBudget = Math.max(0, Number(maxChars) || 0)
    const utterances = Array.isArray(state.petUtterances[packId])
      ? state.petUtterances[packId].map(normalizePetUtterance).filter(Boolean)
      : []
    const selected = []
    let usedChars = 0
    for (const utterance of utterances.slice().reverse()) {
      if (max && selected.length >= max) break
      const nextChars = usedChars + utterance.text.length
      if (charBudget && selected.length > 0 && nextChars > charBudget) break
      selected.push(utterance)
      usedChars = nextChars
      if (charBudget && usedChars >= charBudget) break
    }
    return clone(selected.reverse())
  }

  const clearPetUtterances = (petPackId) => {
    const packId = typeof petPackId === 'string' ? petPackId.trim() : ''
    if (!packId) throw new Error('petPackId is required')
    const deletedCount = Array.isArray(state.petUtterances[packId]) ? state.petUtterances[packId].length : 0
    delete state.petUtterances[packId]
    if (deletedCount > 0) persist()
    return { petPackId: packId, deletedCount }
  }

  const applyMemoryOperations = ({ petPackId, conversationId = '', messageIds = [], operations = [] } = {}) => {
    const packId = typeof petPackId === 'string' ? petPackId.trim() : ''
    if (!packId) throw new Error('petPackId is required')
    const timestamp = now()
    const applied = []
    const filtered = []
    for (const candidate of operations) {
      const resolution = resolveMemoryCandidate({
        candidate,
        petPackId: packId,
        conversationId,
        messageIds,
        timestamp,
        memories: state.memories,
        findActiveMemory,
        now
      })
      if (resolution.action === 'ignore') continue
      if (resolution.action === 'filtered') {
        filtered.push(resolution.filtered)
        continue
      }
      setMemory(resolution.memory.id, resolution.memory)
      applied.push(resolution.applied)
    }
    let filterTraceId = ''
    let removedTraceIds = []
    if (filtered.length) {
      filterTraceId = createTraceId()
      state.traces[filterTraceId] = {
        id: filterTraceId,
        type: 'ai-talk-memory-filter',
        petPackId: packId,
        conversationId,
        filteredMemoryCandidates: filtered,
        createdAt: timestamp
      }
      removedTraceIds = pruneTraces()
    }
    runPruneActiveMemories()
    runPruneInactiveMemories()
    persist({
      memories: null,
      ...(filterTraceId ? { traces: [filterTraceId, ...removedTraceIds] } : {})
    })
    return { applied, filtered }
  }

  const listMemories = ({ petPackId, scope = '', limit = 8 } = {}) => {
    return clone(rankActiveMemories({
      memories: state.memories,
      activeIds: activeIndex.listIds(),
      petPackId,
      scope,
      limit
    }))
  }

  const markMemoriesUsed = (memoryIds = []) => {
    if (!Array.isArray(memoryIds)) return { updatedCount: 0, memories: [] }
    const timestamp = now()
    const ids = Array.from(new Set(memoryIds.map((id) => (typeof id === 'string' ? id.trim() : '')).filter(Boolean)))
    const updated = []
    for (const id of ids) {
      if (!state.memories[id]) continue
      const memory = normalizeExistingMemory(state.memories[id], now)
      if (!memory.id || memory.status !== 'active') continue
      const next = normalizeExistingMemory({
        ...memory,
        lastUsedAt: timestamp,
        updatedAt: timestamp,
        useCount: Math.max(0, Number(memory.useCount) || 0) + 1
      }, now)
      setMemory(id, next)
      updated.push(next)
    }
    if (updated.length) persist({ memories: updated.map((memory) => memory.id) })
    return { updatedCount: updated.length, memories: clone(updated) }
  }

  const deleteMemory = (memoryId) => {
    const id = typeof memoryId === 'string' ? memoryId.trim() : ''
    if (!id || !state.memories[id]) return null
    setMemory(id, {
      ...state.memories[id],
      status: 'deleted',
      updatedAt: now()
    })
    runPruneInactiveMemories()
    persist()
    return clone(state.memories[id])
  }

  const clearPetPackMemories = (petPackId) => {
    const packId = typeof petPackId === 'string' ? petPackId.trim() : ''
    if (!packId) throw new Error('petPackId is required')
    const timestamp = now()
    let deletedCount = 0
    for (const id of activeIndex.listIds()) {
      const memory = state.memories[id]
      if (memory?.scope !== 'petPack' || memory.petPackId !== packId) continue
      setMemory(id, {
        ...memory,
        status: 'deleted',
        updatedAt: timestamp
      })
      deletedCount += 1
    }
    if (deletedCount > 0) {
      runPruneInactiveMemories()
      persist()
    }
    return { petPackId: packId, deletedCount }
  }

  const createMemoryJob = ({ petPackId, conversationId } = {}) => {
    const id = createMemoryJobId()
    state.memoryJobs[id] = {
      id,
      petPackId: typeof petPackId === 'string' ? petPackId : '',
      conversationId: typeof conversationId === 'string' ? conversationId : '',
      status: 'pending',
      createdAt: now(),
      updatedAt: now(),
      errorCode: ''
    }
    pruneMemoryJobs()
    persist({ memoryJobs: null })
    return state.memoryJobs[id] ? clone(state.memoryJobs[id]) : null
  }

  const finishMemoryJob = (jobId, patch = {}) => {
    if (!jobId || !state.memoryJobs[jobId]) return null
    if (state.memoryJobs[jobId].status !== 'pending') return clone(state.memoryJobs[jobId])
    state.memoryJobs[jobId] = {
      ...state.memoryJobs[jobId],
      status: typeof patch.status === 'string' ? patch.status : state.memoryJobs[jobId].status,
      errorCode: typeof patch.errorCode === 'string' ? patch.errorCode : '',
      appliedCount: Number.isFinite(Number(patch.appliedCount)) ? Number(patch.appliedCount) : state.memoryJobs[jobId].appliedCount,
      filteredCount: Number.isFinite(Number(patch.filteredCount)) ? Number(patch.filteredCount) : state.memoryJobs[jobId].filteredCount,
      updatedAt: now()
    }
    pruneMemoryJobs()
    persist({ memoryJobs: [jobId] })
    return state.memoryJobs[jobId] ? clone(state.memoryJobs[jobId]) : null
  }

  const interruptPendingMemoryJobs = (errorCode = 'shutdown_interrupted') => {
    const normalizedErrorCode = typeof errorCode === 'string' && errorCode.trim()
      ? errorCode.trim().slice(0, 120)
      : 'shutdown_interrupted'
    const timestamp = now()
    let interruptedCount = 0
    for (const [id, job] of Object.entries(state.memoryJobs || {})) {
      if (job?.status !== 'pending') continue
      state.memoryJobs[id] = {
        ...job,
        status: 'interrupted',
        errorCode: normalizedErrorCode,
        updatedAt: timestamp
      }
      interruptedCount += 1
    }
    if (interruptedCount > 0) {
      pruneMemoryJobs()
      persist()
    }
    return { interruptedCount }
  }

  const pruneTraces = () => {
    const beforeKeys = Object.keys(state.traces || {})
    const traceEntries = Object.entries(state.traces || {})
      .map(([traceId, trace]) => [traceId, normalizeTraceEntry(trace)])
      .filter(([, trace]) => trace)
      .sort((a, b) => String(b[1].createdAt || '').localeCompare(String(a[1].createdAt || '')))
    const kept = traceEntries.slice(0, MAX_TRACE_RECORDS)
    state.traces = Object.fromEntries(kept)
    return beforeKeys.filter((id) => !Object.hasOwn(state.traces, id))
  }

  const recordTrace = (trace = {}) => {
    const normalized = normalizeTraceEntry({
      ...trace,
      id: typeof trace.id === 'string' && trace.id.trim() ? trace.id.trim() : createTraceId(),
      createdAt: typeof trace.createdAt === 'string' && trace.createdAt ? trace.createdAt : now()
    })
    if (!normalized) throw new Error('Valid AI talk trace is required')
    state.traces[normalized.id] = normalized
    const removedTraceIds = pruneTraces()
    persist({ traces: [normalized.id, ...removedTraceIds] })
    return clone(normalized)
  }

  const listTraces = ({ petPackId = '', type = 'ai-talk-chat', limit = DEFAULT_TRACE_LIMIT } = {}) => {
    const packId = typeof petPackId === 'string' ? petPackId.trim() : ''
    const typeFilter = typeof type === 'string' ? type.trim() : ''
    const max = Math.max(0, Number(limit) || 0)
    const traces = Object.values(state.traces || {})
      .map(normalizeTraceEntry)
      .filter(Boolean)
      .filter((trace) => !typeFilter || trace.type === typeFilter)
      .filter((trace) => !packId || trace.petPackId === packId)
      .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))
    return clone(max ? traces.slice(0, max) : traces)
  }

  const getLatestTraceByConversation = (conversationId = '') => {
    const normalizedConversationId = typeof conversationId === 'string' ? conversationId.trim() : ''
    const traces = Object.values(state.traces || {})
      .map(normalizeTraceEntry)
      .filter(Boolean)
      .filter((trace) => trace.type === 'ai-talk-chat')
      .filter((trace) => !normalizedConversationId || trace.conversationId === normalizedConversationId)
      .sort((a, b) => String(b.updatedAt || b.createdAt || '').localeCompare(String(a.updatedAt || a.createdAt || '')))
    return createTraceView(traces[0], state.memories)
  }

  const updateTrace = ({ conversationId = '', traceId = '', patch = {} } = {}) => {
    const targetTrace = traceId
      ? normalizeTraceEntry(state.traces[traceId])
      : getLatestTraceByConversation(conversationId)
    if (!targetTrace?.id || !state.traces[targetTrace.id]) return null
    const current = normalizeTraceEntry(state.traces[targetTrace.id])
    const next = normalizeTraceEntry({
      ...current,
      ...patch,
      behavior: {
        ...current.behavior,
        ...(isPlainObject(patch.behavior) ? patch.behavior : {})
      },
      updatedAt: now()
    })
    if (!next) return null
    state.traces[next.id] = next
    persist({ traces: [next.id] })
    return createTraceView(next, state.memories)
  }

  const migrateLegacyConversation = ({
    entrypoint = 'control-center',
    petPackId = 'legacy-cat',
    personaHash = '',
    messages = []
  } = {}) => {
    const normalizedMessages = normalizeMessages(messages)
    if (!normalizedMessages.length) {
      return { migrated: false, skipped: true, reason: 'no legacy messages', messageCount: 0 }
    }
    const { sessionId, conversationId } = ensureMainConversation({ entrypoint, petPackId, personaHash })
    const conversationKey = `${sessionId}:${conversationId}`
    const current = state.messages[conversationKey] || []
    if (current.length > 0) {
      return {
        migrated: false,
        skipped: true,
        reason: 'target conversation already has messages',
        sessionId,
        conversationId,
        messageCount: current.length
      }
    }
    const timestamp = now()
    state.messages[conversationKey] = normalizedMessages.map((message, index) => ({
      ...message,
      id: message.id || createMessageId({ sessionId, conversationId, index }),
      createdAt: message.createdAt || timestamp
    }))
    state.conversations[conversationKey] = {
      ...state.conversations[conversationKey],
      updatedAt: timestamp
    }
    state.sessions[sessionId] = {
      ...state.sessions[sessionId],
      updatedAt: timestamp
    }
    persist()
    return {
      migrated: true,
      skipped: false,
      reason: '',
      sessionId,
      conversationId,
      messageCount: state.messages[conversationKey].length
    }
  }

  const exportTraceDiagnostics = ({ provider = {}, behaviorDecisions = [], filters = {} } = {}) => {
    const filterPetPackId = typeof filters.petPackId === 'string' ? filters.petPackId.trim() : ''
    const filterConversationId = typeof filters.conversationId === 'string' ? filters.conversationId.trim() : ''
    const matchesFilters = ({ petPackId = '', conversationId = '' } = {}) => {
      if (filterPetPackId && petPackId !== filterPetPackId) return false
      if (filterConversationId && conversationId !== filterConversationId) return false
      return true
    }
    const conversations = Object.entries(state.conversations || {})
      .map(([conversationKey, conversation]) => (
        normalizeDiagnosticConversation(conversationKey, conversation, state.messages[conversationKey])
      ))
      .filter((conversation) => matchesFilters({
        petPackId: conversation.petPackId,
        conversationId: conversation.key
      }))
      .sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')))
      .slice(0, MAX_TRACE_ITEMS)
    const memories = Object.values(state.memories || {})
      .map(summarizeMemory)
      .filter((memory) => matchesFilters({
        petPackId: memory.petPackId,
        conversationId: memory.conversationId
      }))
      .sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')))
      .slice(0, MAX_TRACE_ITEMS)
    const memoryJobs = Object.values(state.memoryJobs || {})
      .map(normalizeDiagnosticMemoryJob)
      .filter((job) => matchesFilters({
        petPackId: job.petPackId,
        conversationId: job.conversationId
      }))
      .sort((a, b) => String(b.updatedAt || b.createdAt || '').localeCompare(String(a.updatedAt || a.createdAt || '')))
      .slice(0, MAX_TRACE_ITEMS)
    const traces = Object.values(state.traces || {})
      .map(normalizeDiagnosticTrace)
      .filter((trace) => matchesFilters({
        petPackId: trace.petPackId,
        conversationId: trace.conversationId
      }))
      .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))
      .slice(0, MAX_TRACE_ITEMS)
    const filteredBehaviorDecisions = (Array.isArray(behaviorDecisions) ? behaviorDecisions : [])
      .filter((decision) => {
        if (!filterPetPackId && !filterConversationId) return true
        const petPackId = typeof decision?.petPackId === 'string' ? decision.petPackId : ''
        const conversationId = typeof decision?.conversationId === 'string' ? decision.conversationId : ''
        if (!petPackId && !conversationId) return false
        return matchesFilters({ petPackId, conversationId })
      })
    return JSON.stringify({
      schemaVersion: 1,
      exportedAt: now(),
      redaction: {
        messages: 'content omitted; contentChars and contentSha256 retained',
        memories: 'text omitted; textChars and textSha256 retained',
        provider: 'api keys and credentials omitted by provider view contract',
        behavior: 'decision free text and replay payloads omitted'
      },
      provider: normalizeDiagnosticProvider(provider),
      conversations,
      memories,
      memoryJobs,
      traces,
      behaviorDecisions: filteredBehaviorDecisions
        .slice(0, MAX_TRACE_ITEMS)
        .map(normalizeDiagnosticBehaviorDecision)
    }, null, 2)
  }

  return {
    clearConversation,
    getProviderConversations,
    replaceProviderConversations,
    appendMessages,
    applyMemoryOperations,
    createMemoryJob,
    clearPetPackMemories,
    deleteMemory,
    ensureConversation,
    ensureMainConversation,
    listConversations,
    deleteConversation,
    finishMemoryJob,
    getMessages,
    getLatestTraceByConversation,
    getPersonaOverride,
    getState,
    exportTraceDiagnostics,
    importMessagesIfEmpty,
    interruptPendingMemoryJobs,
    listRecentPetUtterances,
    listMemories,
    listTraces,
    markMemoriesUsed,
    migrateLegacyConversation,
    persist,
    recordTrace,
    recordPetUtterance,
    clearPetUtterances,
    updateTrace,
    savePersonaOverride
  }
}

export {
  DEFAULT_CONTEXT_POLICY,
  SCHEMA_VERSION,
  createAiTalkStore,
  createEmptyState,
  normalizeState
}
