import { normalizeString } from './prompt-compiler.js'
import {
  sanitizeDiagnosticText,
  sanitizeProviderBaseUrl,
  summarizeBehavior
} from './bubble-formatter.js'

const MAX_RECENT_PET_ACTIVITY_ITEMS = 6
const MAX_RECENT_PET_ACTIVITY_CHARS = 1200

const splitTalkConversationId = (conversationId) => {
  const normalized = normalizeString(conversationId)
  const parts = normalized.split(':').filter(Boolean)
  if (parts.length < 3) return null
  return {
    sessionId: parts.slice(0, 2).join(':'),
    conversationId: parts.slice(2).join(':')
  }
}

const getPetPackIdFromSessionId = (sessionId) => {
  const normalized = normalizeString(sessionId)
  if (!normalized) return ''
  const [, ...rest] = normalized.split(':')
  return normalizeString(rest.join(':'))
}

const resolveTraceErrorCode = (error) => {
  if (error?.providerCode) return sanitizeDiagnosticText(error.providerCode)
  if (error?.providerStatus) return `provider_http_${Number(error.providerStatus) || 0}`
  if (error?.name === 'AbortError') return 'chat_aborted'
  const message = normalizeString(error?.message).toLowerCase()
  if (message.includes('disabled')) return 'chat_disabled'
  if (message.includes('too long')) return 'message_too_long'
  if (message.includes('empty')) return 'empty_message'
  if (message.includes('timed out')) return 'provider_timeout'
  return 'chat_failed'
}

const uniqueScopes = (items = []) => Array.from(new Set(
  (Array.isArray(items) ? items : [])
    .map((item) => normalizeString(item?.scope))
    .filter((scope) => scope === 'global' || scope === 'petPack')
))

const createTraceAndConversationService = ({
  aiService,
  aiTalkStore,
  petUtteranceLogService = null,
  resolveActivePack,
  resolvePersona,
  recordLog
}) => {
  const getRecentPetActivity = (petPackId) => {
    if (typeof petUtteranceLogService?.listRecent === 'function') {
      return petUtteranceLogService.listRecent({
        petPackId,
        limit: MAX_RECENT_PET_ACTIVITY_ITEMS,
        maxChars: MAX_RECENT_PET_ACTIVITY_CHARS
      })
    }
    if (typeof aiTalkStore.listRecentPetUtterances === 'function') {
      return aiTalkStore.listRecentPetUtterances({
        petPackId,
        limit: MAX_RECENT_PET_ACTIVITY_ITEMS,
        maxChars: MAX_RECENT_PET_ACTIVITY_CHARS
      })
    }
    return []
  }

  const recordChatTrace = (trace = {}) => {
    if (typeof aiTalkStore.recordTrace !== 'function') return null
    try {
      return aiTalkStore.recordTrace(trace)
    } catch (_) {
      return null
    }
  }

  const getTraceExport = ({ limit = 20 } = {}) => {
    const { petPackId } = resolveActivePack()
    if (typeof aiTalkStore.listTraces !== 'function') return { petPackId, traces: [] }
    return {
      petPackId,
      traces: aiTalkStore.listTraces({ petPackId, type: 'ai-talk-chat', limit })
    }
  }

  const migrateLegacyConversationIfNeeded = ({ manifest, petPackId, personaHash } = {}) => {
    if (typeof aiTalkStore.migrateLegacyConversation !== 'function' || typeof aiService.getConversation !== 'function') {
      return { migrated: false, skipped: true, reason: 'legacy migration unavailable', messageCount: 0 }
    }
    const packId = normalizeString(petPackId) || normalizeString(manifest?.id) || 'legacy-cat'
    const legacyMessages = aiService.getConversation('control-center')
    const result = aiTalkStore.migrateLegacyConversation({
      entrypoint: 'control-center',
      petPackId: packId,
      personaHash,
      messages: legacyMessages
    })
    if (result.migrated) {
      recordLog({
        level: 'info',
        event: 'ai-talk.legacy-conversation.migrated',
        message: 'AI talk legacy conversation migrated into pet-pack store',
        details: {
          petPackId: packId,
          sessionId: result.sessionId || '',
          conversationId: result.conversationId || '',
          messageCount: result.messageCount
        }
      })
    }
    return result
  }

  const exportTraceDiagnostics = ({ behaviorDecisions = [], filters = {} } = {}) => {
    if (typeof aiTalkStore.exportTraceDiagnostics !== 'function') {
      throw new Error('AI talk trace diagnostics are not available')
    }
    const provider = typeof aiService.getConfig === 'function' ? aiService.getConfig() : {}
    return aiTalkStore.exportTraceDiagnostics({ provider, behaviorDecisions, filters })
  }

  const getConversation = (conversationId) => {
    const parsed = splitTalkConversationId(conversationId)
    if (parsed) {
      const { petPackId: activePetPackId } = resolveActivePack()
      const requestedPetPackId = getPetPackIdFromSessionId(parsed.sessionId)
      if (requestedPetPackId === activePetPackId) {
        migrateLegacyConversationIfNeeded({
          sessionId: parsed.sessionId,
          conversationId: parsed.conversationId,
          petPackId: requestedPetPackId
        })
      }
      return aiTalkStore.getMessages(parsed.sessionId, parsed.conversationId)
    }
    const { manifest, petPackId } = resolveActivePack()
    const { personaHash } = resolvePersona(manifest, petPackId)
    migrateLegacyConversationIfNeeded({ manifest, petPackId, personaHash })
    const { sessionId, conversationId: mainConversationId } = aiTalkStore.ensureMainConversation({
      entrypoint: 'control-center',
      petPackId,
      personaHash
    })
    migrateLegacyConversationIfNeeded({
      sessionId,
      conversationId: mainConversationId,
      petPackId
    })
    return aiTalkStore.getMessages(sessionId, mainConversationId)
  }

  const listConversations = ({ entrypoint = 'control-center', petPackId = '' } = {}) => {
    const activePetPackId = normalizeString(petPackId) || resolveActivePack().petPackId
    if (typeof aiTalkStore.listConversations !== 'function') throw new Error('AI talk conversations are not available')
    return { conversations: aiTalkStore.listConversations({ entrypoint, petPackId: activePetPackId }) }
  }

  const deleteConversation = (conversationId) => {
    const parsed = splitTalkConversationId(conversationId)
    if (!parsed || getPetPackIdFromSessionId(parsed.sessionId) !== resolveActivePack().petPackId) {
      const error = new Error('Conversation does not belong to the active pet pack')
      error.code = 'NOT_FOUND'
      throw error
    }
    if (typeof aiTalkStore.deleteConversation !== 'function') throw new Error('AI talk conversations are not available')
    return aiTalkStore.deleteConversation(`${parsed.sessionId}:${parsed.conversationId}`)
  }

  const recordTraceBehaviorOutcome = ({ conversationId, behavior } = {}) => {
    if (typeof aiTalkStore.updateTrace !== 'function') return null
    return aiTalkStore.updateTrace({
      conversationId,
      patch: {
        behavior: {
          finalDecision: summarizeBehavior(behavior)
        }
      }
    })
  }

  const exportTrace = ({ conversationId } = {}) => {
    if (typeof aiTalkStore.getLatestTraceByConversation !== 'function') {
      throw new Error('AI talk trace export is not available')
    }
    const trace = aiTalkStore.getLatestTraceByConversation(conversationId)
    if (!trace) throw new Error('AI talk trace was not found')
    return JSON.stringify({
      schemaVersion: 1,
      exportedAt: new Date().toISOString(),
      trace
    }, null, 2)
  }

  const getLatestTraceSummary = ({ conversationId } = {}) => {
    if (typeof aiTalkStore.getLatestTraceByConversation !== 'function') {
      throw new Error('AI talk trace summary is not available')
    }
    const trace = aiTalkStore.getLatestTraceByConversation(conversationId)
    if (!trace) throw new Error('AI talk trace was not found')
    const parsedConversation = splitTalkConversationId(trace.conversationId || conversationId)
    const messages = parsedConversation && typeof aiTalkStore.getMessages === 'function'
      ? aiTalkStore.getMessages(parsedConversation.sessionId, parsedConversation.conversationId)
      : []
    const latestAssistantMessage = messages
      .filter((message) => message?.role === 'assistant')
      .at(-1) || null
    const bubbleSegmentCount = Array.isArray(latestAssistantMessage?.bubbleSegments)
      ? latestAssistantMessage.bubbleSegments.length
      : 0
    const displayMode = normalizeString(latestAssistantMessage?.displayMode)
      || normalizeString(trace?.behavior?.providerIntent?.displayMode)
      || normalizeString(trace?.behavior?.finalDecision?.displayMode)
      || 'auto'

    return {
      traceId: normalizeString(trace.id),
      createdAt: normalizeString(trace.createdAt),
      updatedAt: normalizeString(trace.updatedAt || trace.createdAt),
      conversation: {
        conversationId: normalizeString(trace?.conversation?.conversationId || trace.conversationId),
        petPackId: normalizeString(trace?.conversation?.petPackId || trace.petPackId),
        petPackDisplayName: normalizeString(trace?.conversation?.petPackDisplayName || trace.petPackId)
      },
      provider: {
        provider: normalizeString(trace?.provider?.provider),
        baseUrl: sanitizeProviderBaseUrl(trace?.provider?.baseUrl),
        model: normalizeString(trace?.provider?.model)
      },
      request: {
        entrypoint: normalizeString(trace?.request?.entrypoint),
        historyCount: Number.isFinite(Number(trace?.request?.historyCount)) ? Number(trace.request.historyCount) : 0,
        messagesCount: Number.isFinite(Number(trace?.request?.messagesCount)) ? Number(trace.request.messagesCount) : 0,
        messageChars: Number.isFinite(Number(trace?.request?.messageChars)) ? Number(trace.request.messageChars) : 0,
        toolsCount: Number.isFinite(Number(trace?.request?.toolsCount)) ? Number(trace.request.toolsCount) : 0,
        recentPetActivityCount: Number.isFinite(Number(trace?.request?.recentPetActivityCount)) ? Number(trace.request.recentPetActivityCount) : 0
      },
      memory: {
        injectedCount: Array.isArray(trace?.memory?.injected) ? trace.memory.injected.length : 0,
        usedCount: Array.isArray(trace?.memory?.used) ? trace.memory.used.length : 0,
        injectedScopes: uniqueScopes(trace?.memory?.injected),
        usedScopes: uniqueScopes(trace?.memory?.used)
      },
      behavior: {
        providerIntent: trace?.behavior?.providerIntent
          ? summarizeBehavior(trace.behavior.providerIntent)
          : null,
        finalDecision: trace?.behavior?.finalDecision
          ? summarizeBehavior(trace.behavior.finalDecision)
          : null
      },
      result: {
        streaming: trace?.result?.streaming === true,
        status: normalizeString(trace?.result?.status),
        chunkCount: Number.isFinite(Number(trace?.result?.chunkCount)) ? Number(trace.result.chunkCount) : 0,
        partialReplyChars: Number.isFinite(Number(trace?.result?.partialReplyChars)) ? Number(trace.result.partialReplyChars) : 0,
        elapsedMs: Number.isFinite(Number(trace?.result?.elapsedMs)) ? Number(trace.result.elapsedMs) : 0,
        providerLatencyMs: Number.isFinite(Number(trace?.result?.providerLatencyMs)) ? Number(trace.result.providerLatencyMs) : 0,
        finishReason: normalizeString(trace?.result?.finishReason),
        cancelReason: normalizeString(trace?.result?.cancelReason),
        memoryExtractionScheduled: trace?.result?.memoryExtractionScheduled === true,
        behaviorDecisionScheduled: trace?.result?.behaviorDecisionScheduled === true,
        replyChars: Number.isFinite(Number(trace?.result?.replyChars)) ? Number(trace.result.replyChars) : 0,
        persistedMessageCount: Number.isFinite(Number(trace?.result?.persistedMessageCount)) ? Number(trace.result.persistedMessageCount) : 0,
        bubbleSegmentCount,
        displayMode
      }
    }
  }

  return {
    getRecentPetActivity,
    recordChatTrace,
    getTraceExport,
    migrateLegacyConversationIfNeeded,
    exportTraceDiagnostics,
    getConversation,
    listConversations,
    deleteConversation,
    recordTraceBehaviorOutcome,
    exportTrace,
    getLatestTraceSummary
  }
}

export {
  createTraceAndConversationService,
  getPetPackIdFromSessionId,
  resolveTraceErrorCode,
  splitTalkConversationId,
  uniqueScopes
}
