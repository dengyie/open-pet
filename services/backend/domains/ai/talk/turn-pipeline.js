import {
  compileMemoryContextPrompt,
  compileRecentPetActivityPrompt,
  compileSystemPrompt,
  normalizeActionCandidates,
  normalizeString
} from './prompt-compiler.js'
import {
  createBubbleSegments,
  createReplyBubble,
  normalizeBubbleDisplayMode,
  sanitizeProviderBaseUrl,
  summarizeBehavior
} from './bubble-formatter.js'
import { getRecentMessages } from './memory-relevance.js'

const getUnresolvedUserPrefixLength = (history, userContents) => {
  const unresolvedUserContents = []
  for (let index = history.length - 1; index >= 0; index -= 1) {
    const message = history[index]
    if (message?.role !== 'user') break
    unresolvedUserContents.unshift(normalizeString(message.content))
  }
  if (!unresolvedUserContents.length || unresolvedUserContents.length > userContents.length) return 0
  return unresolvedUserContents.every((content, index) => content === userContents[index])
    ? unresolvedUserContents.length
    : 0
}

const createTurnRequest = ({
  message,
  messageBatch,
  entrypoint,
  conversationId = 'main',
  requestId,
  generateRequestId = false
}) => {
  const normalizedBatch = Array.isArray(messageBatch)
    ? messageBatch.map(normalizeString).filter(Boolean)
    : []
  const content = normalizeString(message)
  const userContents = normalizedBatch.length ? normalizedBatch : [content].filter(Boolean)
  const normalizedRequestId = normalizeString(requestId)
  const safeRequestId = (
    normalizedRequestId || (generateRequestId ? `chat-${Date.now().toString(36)}` : '')
  ).slice(0, 120)
  return {
    entrypoint,
    requestedConversationId: normalizeString(conversationId) || 'main',
    requestId: safeRequestId,
    userContents,
    diagnostics: {
      entrypoint,
      requestId: safeRequestId,
      messageChars: userContents.join('\n').length,
      messageCount: userContents.length
    }
  }
}

const buildSuccessBehaviorTraceFields = (behaviorIntent) => ({
  hasBehaviorIntent: Boolean(behaviorIntent),
  behaviorIntentIntent: normalizeString(behaviorIntent?.intent),
  behaviorIntentDisplayMode: normalizeBubbleDisplayMode(behaviorIntent?.displayMode),
  behavior: {
    providerIntent: behaviorIntent ? summarizeBehavior(behaviorIntent) : null,
    finalDecision: null
  }
})

const createTurnPipeline = ({
  aiService,
  aiTalkStore,
  resolveActivePack,
  resolvePersona,
  migrateLegacyConversationIfNeeded,
  getMemoryContext,
  markMemoryContextUsed,
  getRecentPetActivity,
  scheduleMemoryExtraction,
  getBehaviorToolDefinition,
  recordLog,
  maxUserMessageChars
}) => {
  const resolveConversationHandle = ({
    entrypoint = 'control-center',
    petPackId,
    personaHash = '',
    conversationId = 'main'
  } = {}) => {
    const normalizedConversationId = normalizeString(conversationId) || 'main'
    return normalizedConversationId === 'main'
      ? aiTalkStore.ensureMainConversation({ entrypoint, petPackId, personaHash })
      : aiTalkStore.ensureConversation({
          entrypoint,
          petPackId,
          conversationId: normalizedConversationId,
          personaHash
        })
  }

  const resolveTurnContext = ({ request, requireStreaming = false, activePack = null }) => {
    const { diagnostics, entrypoint, requestedConversationId, userContents } = request
    if (!userContents.length) throw new Error('AI chat message is empty')
    if (userContents.some((item) => item.length > maxUserMessageChars)) throw new Error('AI chat message is too long')
    const config = typeof aiService.getConfig === 'function' ? aiService.getConfig() : { enabled: true }
    Object.assign(diagnostics, {
      provider: normalizeString(config.provider),
      model: normalizeString(config.model)
    })
    if (!config.enabled) throw new Error('AI chat is disabled')
    if (requireStreaming && typeof aiService.streamComplete !== 'function') throw new Error('AI streaming is not available')

    const { manifest, petPackId } = activePack || resolveActivePack()
    diagnostics.petPackId = petPackId
    const { persona, systemPrompt: personaPrompt, personaHash } = resolvePersona(manifest, petPackId)
    diagnostics.personaHash = personaHash
    migrateLegacyConversationIfNeeded({ manifest, petPackId, personaHash })
    const { sessionId, conversationId } = resolveConversationHandle({
      entrypoint,
      petPackId,
      personaHash,
      conversationId: requestedConversationId
    })
    migrateLegacyConversationIfNeeded({ sessionId, conversationId, petPackId })
    const conversationPublicId = `${sessionId}:${conversationId}`
    diagnostics.conversationId = conversationPublicId
    return {
      ...request,
      config,
      manifest,
      petPackId,
      persona,
      personaPrompt,
      personaHash,
      sessionId,
      conversationId,
      conversationPublicId
    }
  }

  const prepareTurn = (context) => {
    const {
      config,
      diagnostics,
      manifest,
      petPackId,
      personaPrompt,
      sessionId,
      conversationId,
      conversationPublicId,
      userContents
    } = context
    const history = aiTalkStore.getMessages(sessionId, conversationId)
    const userMessages = userContents.map((entry) => ({ role: 'user', content: entry }))
    const unresolvedPrefixLength = getUnresolvedUserPrefixLength(history, userContents)
    const pendingUserMessages = userMessages.slice(unresolvedPrefixLength)
    const memoryContext = getMemoryContext({ petPackId, userMessage: userContents.join('\n'), history })
    const memoryIdsInjected = memoryContext.map((memory) => memory.id).filter(Boolean)
    const memoryContextPrompt = compileMemoryContextPrompt(memoryContext)
    const recentPetActivity = getRecentPetActivity(petPackId)
    const recentPetActivityPrompt = compileRecentPetActivityPrompt(recentPetActivity)
    const actionCandidates = normalizeActionCandidates(manifest.actions)
    const tools = config.behavior?.enabled && config.behavior?.useTools !== false
      ? [getBehaviorToolDefinition({ actions: actionCandidates })]
      : []
    const messages = [
      { role: 'system', content: compileSystemPrompt({ personaPrompt, globalPrompt: config.systemPrompt }) },
      ...(memoryContextPrompt ? [{ role: 'system', content: memoryContextPrompt }] : []),
      ...(recentPetActivityPrompt ? [{ role: 'system', content: recentPetActivityPrompt }] : []),
      ...getRecentMessages(history).map(({ role, content }) => ({ role, content })),
      ...pendingUserMessages
    ]
    if (pendingUserMessages.length) aiTalkStore.appendMessages(sessionId, conversationId, pendingUserMessages)
    Object.assign(diagnostics, {
      historyCount: history.length,
      messagesCount: messages.length,
      memoryContextCount: memoryContext.length,
      recentPetActivityCount: recentPetActivity.length,
      actionCandidateCount: actionCandidates.length,
      toolsCount: tools.length,
      memoryEnabled: config.memory?.enabled === true,
      behaviorEnabled: config.behavior?.enabled === true
    })
    if (recentPetActivity.length) {
      recordLog({
        level: 'info',
        event: 'ai-talk.pet-activity.injected',
        message: 'AI talk recent pet activity injected',
        details: {
          petPackId,
          conversationId: conversationPublicId,
          activityCount: recentPetActivity.length
        }
      })
    }
    return {
      ...context,
      history,
      userMessages,
      pendingUserMessages,
      memoryContext,
      memoryIdsInjected,
      recentPetActivity,
      actionCandidates,
      tools,
      messages,
      traceContext: {
        petPackId,
        conversationPublicId,
        personaHash: context.personaHash,
        provider: normalizeString(config.provider),
        baseUrl: sanitizeProviderBaseUrl(config.baseUrl),
        model: normalizeString(config.model),
        historyCount: history.length,
        messagesCount: messages.length,
        memoryContextCount: memoryContext.length,
        memoryIdsInjected,
        recentPetActivityCount: recentPetActivity.length,
        toolsCount: tools.length,
        persistedMessageCount: aiTalkStore.getMessages(sessionId, conversationId).length
      }
    }
  }

  const finalizeSuccessfulTurn = ({ turn, reply, behaviorIntent }) => {
    if (!reply.trim()) throw new Error('AI provider returned an empty response')
    const bubbleSegments = createBubbleSegments(reply)
    const bubble = createReplyBubble({ reply, behaviorIntent })
    const nextMessages = aiTalkStore.appendMessages(turn.sessionId, turn.conversationId, [{ role: 'assistant', content: reply }])
    markMemoryContextUsed({
      petPackId: turn.petPackId,
      conversationId: turn.conversationPublicId,
      memories: turn.memoryContext
    })
    const sourceMessages = nextMessages.slice(-(turn.userMessages.length + 1))
    const memoryExtractionScheduled = turn.config.memory?.enabled === true && typeof aiTalkStore.applyMemoryOperations === 'function'
    scheduleMemoryExtraction({
      config: turn.config,
      petPackId: turn.petPackId,
      conversationPublicId: turn.conversationPublicId,
      sourceMessages,
      userMessage: turn.userContents.join('\n'),
      assistantReply: reply,
      persona: turn.persona
    })
    return {
      reply,
      bubble,
      bubbleSegments,
      behaviorIntent: behaviorIntent || undefined,
      messages: nextMessages,
      memoryExtractionScheduled,
      behaviorDecisionScheduled: Boolean(behaviorIntent),
      persistedMessageCount: nextMessages.length
    }
  }

  return {
    createTurnRequest,
    resolveTurnContext,
    prepareTurn,
    finalizeSuccessfulTurn,
    buildSuccessBehaviorTraceFields
  }
}

export {
  createTurnPipeline,
  createTurnRequest
}
