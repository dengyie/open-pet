import {
  MAX_ACTIVE_MEMORIES,
  MAX_INACTIVE_MEMORIES,
  MAX_MEMORY_TAGS,
  MEMORY_SCOPES,
  createMemoryId,
  hashText,
  normalizeExistingMemory,
  normalizeMemoryOperation,
  normalizeScore
} from './normalizers.js'

const SENSITIVE_MEMORY_PATTERNS = [
  /\bsk-[A-Za-z0-9_-]{12,}\b/i,
  /\bsk-cpa-[A-Za-z0-9_-]{12,}\b/i,
  /\b(api[_ -]?key|token|password|passcode|otp|one[- ]?time code)\b\s*[:=]?\s*\S{6,}/i,
  /\b\d{13,19}\b/,
  /\b\d{3}-\d{2}-\d{4}\b/,
  /\b\d{5,}\s+[\w\s]{3,}\s+(street|st\.|road|rd\.|avenue|ave\.|lane|ln\.|drive|dr\.)\b/i
]

const normalizeMemoryTextKey = (value) => String(value || '').trim().replace(/\s+/g, ' ').toLowerCase()

const hasSensitiveMemoryText = (text) => {
  const value = String(text || '')
  return SENSITIVE_MEMORY_PATTERNS.some((pattern) => pattern.test(value))
}

const createActiveMemoryKey = (memory) => [
  memory.scope,
  memory.scope === 'petPack' ? memory.petPackId : '',
  normalizeMemoryTextKey(memory.text)
].join('\u0000')

const scoreMemory = (memory) => Number(memory?.importance || 0) + Number(memory?.confidence || 0)

const createActiveMemoryIndex = () => {
  let activeMemoryIds = new Set()
  let activeMemoryKeyIndex = new Map()

  const add = (memory) => {
    if (memory?.status !== 'active' || !memory.id) return
    activeMemoryIds.add(memory.id)
    activeMemoryKeyIndex.set(createActiveMemoryKey(memory), memory.id)
  }

  const remove = (memory, memories = {}) => {
    if (memory?.status !== 'active' || !memory.id) return
    activeMemoryIds.delete(memory.id)
    const key = createActiveMemoryKey(memory)
    if (activeMemoryKeyIndex.get(key) !== memory.id) return
    activeMemoryKeyIndex.delete(key)
    for (const candidateId of activeMemoryIds) {
      const candidate = memories[candidateId]
      if (candidate?.status === 'active' && createActiveMemoryKey(candidate) === key) {
        activeMemoryKeyIndex.set(key, candidateId)
        break
      }
    }
  }

  const rebuild = (memories = {}, now = () => new Date().toISOString()) => {
    activeMemoryIds = new Set()
    activeMemoryKeyIndex = new Map()
    for (const [id, candidate] of Object.entries(memories)) {
      const memory = normalizeExistingMemory({ ...candidate, id: candidate?.id || id }, now)
      memories[id] = memory
      add(memory)
    }
  }

  const find = (memory, memories = {}) => {
    const memoryId = activeMemoryKeyIndex.get(createActiveMemoryKey(memory))
    return memoryId ? memories[memoryId] : undefined
  }

  const listIds = () => Array.from(activeMemoryIds)

  return {
    add,
    find,
    listIds,
    rebuild,
    remove
  }
}

const selectActiveMemoriesToDemote = (activeMemories, maxActive = MAX_ACTIVE_MEMORIES) => {
  const list = Array.isArray(activeMemories) ? activeMemories.filter((memory) => memory && memory.id) : []
  if (list.length <= maxActive) return []
  const ranked = list
    .map((memory) => ({
      id: memory.id,
      score: scoreMemory(memory),
      updatedAt: String(memory.updatedAt || '')
    }))
    .sort((a, b) => {
      if (a.score !== b.score) return a.score - b.score
      return a.updatedAt.localeCompare(b.updatedAt)
    })
  return ranked.slice(0, list.length - maxActive).map((entry) => entry.id)
}

const selectInactiveMemoriesToEvict = (memoriesRecord, maxInactive = MAX_INACTIVE_MEMORIES) => {
  const inactive = Object.entries(memoriesRecord || {})
    .filter(([, memory]) => memory?.status !== 'active')
    .map(([id, memory], order) => ({ id, memory, order }))
    .sort((left, right) => {
      const updatedOrder = String(right.memory?.updatedAt || '').localeCompare(String(left.memory?.updatedAt || ''))
      if (updatedOrder !== 0) return updatedOrder
      return right.order - left.order
    })
  if (inactive.length <= maxInactive) return []
  return inactive.slice(maxInactive).map(({ id }) => id)
}

// Keep the active memory set bounded. When it exceeds MAX_ACTIVE_MEMORIES,
// demote the lowest-value entries (importance + confidence, then recency) to
// 'superseded' before bounded inactive-history pruning. Active lookup remains
// O(active) instead of growing with all-time history.
const pruneActiveMemories = ({
  memories,
  activeIndex,
  now = () => new Date().toISOString(),
  maxActive = MAX_ACTIVE_MEMORIES,
  setMemory
}) => {
  const activeIds = activeIndex.listIds()
  if (activeIds.length <= maxActive) return 0
  const demoteIds = selectActiveMemoriesToDemote(
    activeIds.map((id) => memories[id]).filter(Boolean),
    maxActive
  )
  if (!demoteIds.length) return 0
  const timestamp = now()
  for (const id of demoteIds) {
    setMemory(id, { ...memories[id], status: 'superseded', updatedAt: timestamp })
  }
  return demoteIds.length
}

const pruneInactiveMemories = ({ memories, maxInactive = MAX_INACTIVE_MEMORIES }) => {
  const evictIds = selectInactiveMemoriesToEvict(memories, maxInactive)
  for (const id of evictIds) delete memories[id]
  return evictIds.length
}

const rankActiveMemories = ({ memories, activeIds, petPackId = '', scope = '', limit = 8 } = {}) => {
  const packId = typeof petPackId === 'string' ? petPackId.trim() : ''
  const scopeFilter = MEMORY_SCOPES.has(scope) ? scope : ''
  const max = Math.max(0, Number(limit) || 0)
  const ranked = Array.from(activeIds || [])
    .map((id) => memories?.[id])
    .filter(Boolean)
    .filter((memory) => (
      (!scopeFilter || memory.scope === scopeFilter) &&
      (memory.scope === 'global' || (memory.scope === 'petPack' && memory.petPackId === packId))
    ))
    .sort((a, b) => {
      const scoreA = scoreMemory(a)
      const scoreB = scoreMemory(b)
      if (scoreA !== scoreB) return scoreB - scoreA
      return String(b.updatedAt || '').localeCompare(String(a.updatedAt || ''))
    })
  return max ? ranked.slice(0, max) : ranked
}

const resolveMemoryCandidate = ({
  candidate,
  petPackId,
  conversationId = '',
  messageIds = [],
  timestamp,
  memories = {},
  findActiveMemory,
  createId = createMemoryId,
  now = () => timestamp || new Date().toISOString()
}) => {
  const memory = normalizeMemoryOperation(candidate, petPackId)
  if (!memory || memory.operation === 'ignore') return { action: 'ignore' }
  if (hasSensitiveMemoryText(memory.text)) {
    return {
      action: 'filtered',
      filtered: { operation: memory.operation, scope: memory.scope, reason: 'sensitive' }
    }
  }
  const existing = memory.targetId ? memories[memory.targetId] : findActiveMemory(memory)
  if (existing?.status === 'active') {
    const next = normalizeExistingMemory({
      ...existing,
      text: memory.operation === 'update' ? memory.text : existing.text,
      tags: Array.from(new Set([...(existing.tags || []), ...memory.tags])).slice(0, MAX_MEMORY_TAGS),
      confidence: Math.max(normalizeScore(existing.confidence), memory.confidence),
      importance: Math.max(normalizeScore(existing.importance), memory.importance),
      sourceMessageIds: Array.from(new Set([...(existing.sourceMessageIds || []), ...messageIds])),
      updatedAt: timestamp,
      lastEvidenceAt: timestamp,
      useCount: memory.operation === 'reinforce'
        ? Math.max(0, Number(existing.useCount) || 0) + 1
        : Math.max(0, Number(existing.useCount) || 0),
      reason: memory.reason || existing.reason
    }, now)
    return {
      action: 'upsert',
      memory: next,
      applied: { id: next.id, operation: memory.operation, scope: next.scope }
    }
  }
  const id = createId()
  const created = normalizeExistingMemory({
    id,
    scope: memory.scope,
    petPackId: memory.scope === 'petPack' ? petPackId : '',
    text: memory.text,
    tags: memory.tags,
    confidence: memory.confidence,
    importance: memory.importance,
    sourceConversationId: conversationId,
    sourceMessageIds: messageIds,
    createdAt: timestamp,
    updatedAt: timestamp,
    lastEvidenceAt: timestamp,
    status: 'active',
    reason: memory.reason
  }, now)
  return {
    action: 'create',
    memory: created,
    applied: { id, operation: 'create', scope: memory.scope }
  }
}

export {
  createActiveMemoryIndex,
  createActiveMemoryKey,
  hashText,
  hasSensitiveMemoryText,
  normalizeMemoryTextKey,
  pruneActiveMemories,
  pruneInactiveMemories,
  rankActiveMemories,
  resolveMemoryCandidate,
  scoreMemory,
  selectActiveMemoriesToDemote,
  selectInactiveMemoriesToEvict
}
