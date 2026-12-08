import { createRequire } from "node:module"
import crypto from "node:crypto"
import {
  FALLBACK_PERSONA,
  compileMemoryContextPrompt,
  compilePersonaPrompt,
  compileSystemPrompt,
  mergePersona,
  normalizeString
} from "./talk/prompt-compiler.js"
import {
  createBubbleSegments,
  normalizeBubbleDisplayMode,
  normalizeProviderText,
  sanitizeDiagnosticText,
  sanitizeProviderBaseUrl
} from "./talk/bubble-formatter.js"
import { createPersonaService } from "./talk/persona-service.js"
import { createMemoryService } from "./talk/memory-service.js"
import {
  createTraceAndConversationService,
  resolveTraceErrorCode
} from "./talk/trace-and-conversation.js"
import {
  createCanceledStreamResult,
  createDisposedError,
  createStreamLifecycle,
  throwIfAborted
} from "./talk/stream-lifecycle.js"
import { createTurnPipeline } from "./talk/turn-pipeline.js"

const require = createRequire(import.meta.url)

const { getBehaviorToolDefinition } = require('./provider.js')

const MAX_USER_MESSAGE_CHARS = 4000

const hashText = (value) => crypto.createHash('sha256').update(value).digest('hex')

const createAiTalkService = ({
  aiService,
  aiTalkStore,
  petPackService,
  appLogService,
  petUtteranceLogService = null,
  setTimeoutFn = setTimeout,
  clearTimeoutFn = clearTimeout,
  streamUpdateIntervalMs = 40
} = {}) => {
  if (!aiService) throw new Error('aiService is required')
  if (!aiTalkStore) throw new Error('aiTalkStore is required')
  if (!petPackService) throw new Error('petPackService is required')

  const recordLog = (entry) => {
    try {
      appLogService?.record?.({
        actor: 'system',
        scope: 'ai-talk',
        ...entry
      })
    } catch (_) {
      // Diagnostics must never break AI chat.
    }
  }

  const resolveActivePack = () => {
    const pack = petPackService.getActivePetPack?.()
    const manifest = pack?.manifest || {}
    const petPackId = normalizeString(manifest.id) || 'legacy-cat'
    return { pack, manifest, petPackId }
  }

  const conversationQueues = new Map()
  let disposed = false

  const enqueueConversation = (conversationKey, task) => {
    if (!conversationKey) return task()
    const previous = conversationQueues.get(conversationKey) || Promise.resolve()
    const queued = previous.catch(() => {}).then(task)
    const marker = queued.catch(() => {}).finally(() => {
      if (conversationQueues.get(conversationKey) === marker) conversationQueues.delete(conversationKey)
    })
    conversationQueues.set(conversationKey, marker)
    return queued
  }

  const {
    streamingRequests,
    streamCoalescers,
    emitStreamState,
    createStreamCoalescer,
    cancelRequest,
    disposeStreams
  } = createStreamLifecycle({
    recordLog,
    setTimeoutFn,
    clearTimeoutFn,
    streamUpdateIntervalMs
  })

  const {
    resolvePersona,
    getPersonaProfile,
    savePersonaOverride,
    generatePersonaDraft
  } = createPersonaService({
    aiService,
    aiTalkStore,
    resolveActivePack,
    recordLog,
    hashText
  })

  const {
    getMemoryContext,
    markMemoryContextUsed,
    getMemoryProfile,
    createMemory,
    deleteMemory,
    clearPetPackMemories,
    scheduleMemoryExtraction,
    flushMemoryJobs,
    abortPendingMemoryJobs,
    interruptPendingMemoryJobs
  } = createMemoryService({
    aiService,
    aiTalkStore,
    resolveActivePack,
    recordLog,
    isDisposed: () => disposed
  })

  const {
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
  } = createTraceAndConversationService({
    aiService,
    aiTalkStore,
    petUtteranceLogService,
    resolveActivePack,
    resolvePersona,
    recordLog
  })

  const {
    createTurnRequest,
    resolveTurnContext,
    prepareTurn,
    finalizeSuccessfulTurn,
    buildSuccessBehaviorTraceFields
  } = createTurnPipeline({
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
    maxUserMessageChars: MAX_USER_MESSAGE_CHARS
  })

  const streamChat = async ({ message, messageBatch = null, entrypoint = 'control-center', requestId, onState = null, signal = null } = {}) => {
    const startedAt = Date.now()
    const controller = new AbortController()
    const turnRequest = createTurnRequest({ message, messageBatch, entrypoint, requestId, generateRequestId: true })
    const safeRequestId = turnRequest.requestId
    const abort = () => {
      cancelRequest({ requestId: safeRequestId, reason: 'user-cancel' })
      controller.abort()
    }
    signal?.addEventListener('abort', abort, { once: true })
    if (signal?.aborted) abort()
    const userContents = turnRequest.userContents
    const diagnostics = turnRequest.diagnostics
    let registryEntry = null
    let streamCoalescer = null
    let partialReply = ''
    let chunkCount = 0
    let terminalStatus = 'failed'
    let cancelReason = ''
    let providerLatencyMs = 0
    let finishReason = ''
    let traceContext = {
      petPackId: '',
      conversationPublicId: '',
      personaHash: '',
      provider: '',
      baseUrl: '',
      model: '',
      historyCount: 0,
      messagesCount: 0,
      memoryContextCount: 0,
      memoryIdsInjected: [],
      recentPetActivityCount: 0,
      toolsCount: 0,
      persistedMessageCount: 0
    }

    try {
      if (disposed) {
        emitStreamState({
          requestId: safeRequestId,
          entrypoint,
          status: 'canceled',
          partialReply,
          chunkCount
        }, onState)
        return createCanceledStreamResult({ requestId: safeRequestId, partialReply, providerLatencyMs })
      }
      throwIfAborted(controller.signal)
      const turnContext = resolveTurnContext({ request: turnRequest, requireStreaming: true })
      if (disposed) {
        emitStreamState({
          requestId: safeRequestId,
          conversationId: turnContext.conversationPublicId,
          petPackId: turnContext.petPackId,
          entrypoint,
          status: 'canceled',
          partialReply,
          chunkCount
        }, onState)
        return createCanceledStreamResult({
          requestId: safeRequestId,
          conversationId: turnContext.conversationPublicId,
          partialReply,
          providerLatencyMs
        })
      }
      return await enqueueConversation(turnContext.conversationPublicId, async () => {
        if (disposed) {
          emitStreamState({
            requestId: safeRequestId,
            conversationId: turnContext.conversationPublicId,
            petPackId: turnContext.petPackId,
            entrypoint,
            status: 'canceled',
            partialReply,
            chunkCount
          }, onState)
          return createCanceledStreamResult({
            requestId: safeRequestId,
            conversationId: turnContext.conversationPublicId,
            partialReply,
            providerLatencyMs
          })
        }
        throwIfAborted(controller.signal)
        const turn = prepareTurn(turnContext)
        const {
          config,
          conversationPublicId,
          history,
          memoryContext,
          memoryIdsInjected,
          messages,
          personaHash,
          petPackId,
          recentPetActivity,
          tools
        } = turn
        traceContext = turn.traceContext

        registryEntry = {
          requestId: safeRequestId,
          conversationId: conversationPublicId,
          petPackId,
          entrypoint,
          status: 'started',
          controller,
          cancelReason: ''
        }
        streamingRequests.set(safeRequestId, registryEntry)
        streamCoalescer = createStreamCoalescer({ requestId: safeRequestId, onState })
        streamCoalescers.set(safeRequestId, streamCoalescer)
        emitStreamState({ ...registryEntry, partialReply, chunkCount }, onState)
        recordLog({
          level: 'info',
          event: 'ai-talk.stream.started',
          message: 'AI talk stream started',
          details: diagnostics
        })

        const result = await aiService.streamComplete({
          messages,
          tools,
          requestId: safeRequestId,
          signal: controller.signal,
          onDelta: (delta) => {
            if (registryEntry.status === 'canceling' || registryEntry.status === 'canceled') {
              recordLog({
                level: 'warn',
                event: 'ai-talk.stream.late-chunk-ignored',
                message: 'AI talk stream late chunk ignored',
                details: {
                  requestId: safeRequestId,
                  conversationId: conversationPublicId,
                  petPackId
                }
              })
              return
            }
            const text = typeof delta === 'string' ? delta : ''
            if (!text) return
            registryEntry.status = 'streaming'
            chunkCount += 1
            partialReply += text
            streamCoalescer.schedule({ ...registryEntry, partialReply, chunkCount })
          }
        })

        if (registryEntry.status === 'canceling') {
          const error = new Error('AI talk stream canceled')
          error.name = 'AbortError'
          throw error
        }

        providerLatencyMs = Number.isFinite(Number(result.elapsedMs)) ? Number(result.elapsedMs) : 0
        finishReason = normalizeString(result.finishReason)
        const reply = normalizeProviderText(result.reply || partialReply)
        streamCoalescer.flush()
        const finalized = finalizeSuccessfulTurn({ turn, reply, behaviorIntent: result.behaviorIntent })
        const {
          bubble,
          bubbleSegments,
          memoryExtractionScheduled,
          messages: nextMessages
        } = finalized
        terminalStatus = 'completed'
        registryEntry.status = 'completed'
        streamingRequests.delete(safeRequestId)
        recordLog({
          level: 'info',
          event: 'ai-talk.stream.completed',
          message: 'AI talk stream completed',
          details: {
            ...diagnostics,
            elapsedMs: Date.now() - startedAt,
            providerLatencyMs,
            chunkCount: Number.isFinite(Number(result.chunkCount)) ? Number(result.chunkCount) : chunkCount,
            replyChars: reply.length,
            persistedMessageCount: nextMessages.length,
            finishReason,
            hasBehaviorIntent: Boolean(result.behaviorIntent)
          }
        })
        recordChatTrace({
          requestId: safeRequestId,
          type: 'ai-talk-chat',
          petPackId,
          conversationId: conversationPublicId,
          personaHash,
          provider: normalizeString(config.provider),
          baseUrl: sanitizeProviderBaseUrl(config.baseUrl),
          model: normalizeString(config.model),
          entrypoint,
          historyCount: history.length,
          messagesCount: messages.length,
          messageChars: userContents.join('\n').length,
          memoryContextCount: memoryContext.length,
          memoryIdsInjected,
          recentPetActivityCount: recentPetActivity.length,
          toolsCount: tools.length,
          streaming: result.streaming !== false,
          status: terminalStatus,
          chunkCount: Number.isFinite(Number(result.chunkCount)) ? Number(result.chunkCount) : chunkCount,
          partialReplyChars: partialReply.length,
          elapsedMs: Date.now() - startedAt,
          providerLatencyMs,
          finishReason,
          cancelReason: '',
          memoryExtractionScheduled,
          behaviorDecisionScheduled: Boolean(result.behaviorIntent),
          replyChars: reply.length,
          bubbleSegmentCount: bubbleSegments.length,
          ...buildSuccessBehaviorTraceFields(result.behaviorIntent),
          persistedMessageCount: nextMessages.length,
          displayMode: normalizeBubbleDisplayMode(bubble.displayMode || result.behaviorIntent?.displayMode),
          success: true,
          errorCode: ''
        })
        emitStreamState({ ...registryEntry, partialReply: reply, chunkCount }, onState)
        streamCoalescer.dispose()
        return {
          conversationId: conversationPublicId,
          reply: finalized.reply,
          bubble: finalized.bubble,
          bubbleSegments: finalized.bubbleSegments,
          behaviorIntent: finalized.behaviorIntent,
          messages: finalized.messages,
          requestId: safeRequestId,
          providerLatencyMs
        }
      })
    } catch (error) {
      streamCoalescer?.flush()
      const canceled = registryEntry?.status === 'canceling' || error?.name === 'AbortError'
      terminalStatus = canceled ? 'canceled' : 'failed'
      cancelReason = registryEntry?.cancelReason || (canceled ? 'user-cancel' : '')
      if (registryEntry) {
        registryEntry.status = terminalStatus
        emitStreamState({
          ...registryEntry,
          status: terminalStatus,
          partialReply,
          chunkCount,
          errorMessage: canceled ? '' : sanitizeDiagnosticText(error?.message)
        }, onState)
        streamingRequests.delete(safeRequestId)
      }
      streamCoalescer?.dispose()
      recordLog({
        level: canceled ? 'info' : 'error',
        event: canceled ? 'ai-talk.stream.canceled' : 'ai-talk.stream.failed',
        message: canceled ? 'AI talk stream canceled' : 'AI talk stream failed',
        details: {
          ...diagnostics,
          elapsedMs: Date.now() - startedAt,
          providerLatencyMs,
          chunkCount,
          partialReplyChars: partialReply.length,
          cancelReason,
          errorName: sanitizeDiagnosticText(error?.name || 'Error'),
          errorMessage: canceled
            ? ''
            : (error?.providerStatus ? 'AI provider returned an error response' : sanitizeDiagnosticText(error?.message)),
          providerStatus: error?.providerStatus || 0,
          providerCode: error?.providerCode || ''
        }
      })
      recordChatTrace({
        requestId: safeRequestId,
        type: 'ai-talk-chat',
        petPackId: traceContext.petPackId || diagnostics.petPackId || '',
        conversationId: traceContext.conversationPublicId || diagnostics.conversationId || '',
        personaHash: traceContext.personaHash || diagnostics.personaHash || '',
        provider: traceContext.provider || diagnostics.provider || '',
        baseUrl: traceContext.baseUrl || '',
        model: traceContext.model || diagnostics.model || '',
        entrypoint,
        historyCount: traceContext.historyCount || 0,
        messagesCount: traceContext.messagesCount || 0,
        messageChars: userContents.join('\n').length,
        memoryContextCount: traceContext.memoryContextCount || 0,
        memoryIdsInjected: traceContext.memoryIdsInjected || [],
        recentPetActivityCount: traceContext.recentPetActivityCount || 0,
        toolsCount: traceContext.toolsCount || 0,
        streaming: true,
        status: terminalStatus,
        chunkCount,
        partialReplyChars: partialReply.length,
        elapsedMs: Date.now() - startedAt,
        providerLatencyMs,
        finishReason,
        cancelReason,
        memoryExtractionScheduled: false,
        behaviorDecisionScheduled: false,
        replyChars: 0,
        bubbleSegmentCount: 0,
        hasBehaviorIntent: false,
        persistedMessageCount: traceContext.persistedMessageCount || 0,
        success: false,
        errorCode: canceled ? 'stream_canceled' : resolveTraceErrorCode(error),
        providerStatus: error?.providerStatus || 0
      })
      if (canceled) {
        return {
          canceled: true,
          conversationId: traceContext.conversationPublicId || diagnostics.conversationId || '',
          reply: '',
          partialReply,
          requestId: safeRequestId,
          providerLatencyMs
        }
      }
      throw error
    } finally {
      signal?.removeEventListener('abort', abort)
    }
  }

  const dispose = () => {
    disposed = true
    disposeStreams()
    abortPendingMemoryJobs()
  }

  const chat = async ({
    message,
    messageBatch = null,
    entrypoint = 'control-center',
    conversationId: requestedConversationId = 'main',
    requestId,
    signal = null
  } = {}) => {
    if (disposed) throw createDisposedError()
    throwIfAborted(signal)
    const startedAt = Date.now()
    const turnRequest = createTurnRequest({
      message,
      messageBatch,
      entrypoint,
      conversationId: requestedConversationId,
      requestId
    })
    const userContents = turnRequest.userContents
    let activePackDiagnostics = null
    const diagnostics = turnRequest.diagnostics
    try {
      throwIfAborted(signal)
      try {
        activePackDiagnostics = resolveActivePack()
        diagnostics.petPackId = activePackDiagnostics.petPackId
      } catch (_) {
        activePackDiagnostics = null
      }
      throwIfAborted(signal)
      const turnContext = resolveTurnContext({ request: turnRequest, activePack: activePackDiagnostics })
      if (disposed) throw createDisposedError()
      throwIfAborted(signal)
      return await enqueueConversation(turnContext.conversationPublicId, async () => {
        if (disposed) throw createDisposedError()
        throwIfAborted(signal)
        const turn = prepareTurn(turnContext)
        throwIfAborted(signal)
        const {
          config,
          conversationPublicId,
          history,
          memoryContext,
          memoryIdsInjected,
          messages,
          personaHash,
          petPackId,
          recentPetActivity,
          tools
        } = turn
        recordLog({
          level: 'info',
          event: 'ai-talk.chat.started',
          message: 'AI talk chat started',
          details: diagnostics
        })
        const result = await aiService.complete({ messages, tools, requestId: diagnostics.requestId, signal })
        throwIfAborted(signal)
        const reply = normalizeString(result.reply)
        const finalized = finalizeSuccessfulTurn({ turn, reply, behaviorIntent: result.behaviorIntent })
        const { bubble, bubbleSegments, messages: nextMessages } = finalized
        recordLog({
          level: 'info',
          event: 'ai-talk.chat.completed',
          message: 'AI talk chat completed',
          details: {
            ...diagnostics,
            elapsedMs: Date.now() - startedAt,
            replyChars: reply.length,
            persistedMessageCount: nextMessages.length,
            hasBehaviorIntent: Boolean(result.behaviorIntent)
          }
        })
        recordChatTrace({
          requestId: diagnostics.requestId,
          type: 'ai-talk-chat',
          petPackId,
          conversationId: conversationPublicId,
          personaHash,
          provider: normalizeString(config.provider),
          baseUrl: sanitizeProviderBaseUrl(config.baseUrl),
          model: normalizeString(config.model),
          entrypoint,
          historyCount: history.length,
          messagesCount: messages.length,
          messageChars: diagnostics.messageChars,
          memoryContextCount: memoryContext.length,
          memoryIdsInjected,
          recentPetActivityCount: recentPetActivity.length,
          toolsCount: tools.length,
          replyChars: reply.length,
          bubbleSegmentCount: bubbleSegments.length,
          ...buildSuccessBehaviorTraceFields(result.behaviorIntent),
          persistedMessageCount: nextMessages.length,
          displayMode: normalizeBubbleDisplayMode(bubble.displayMode || result.behaviorIntent?.displayMode),
          success: true,
          errorCode: ''
        })
        return {
          conversationId: conversationPublicId,
          reply: finalized.reply,
          bubble: finalized.bubble,
          bubbleSegments: finalized.bubbleSegments,
          behaviorIntent: finalized.behaviorIntent,
          messages: finalized.messages,
          requestId: diagnostics.requestId,
          providerLatencyMs: Number.isFinite(result.elapsedMs) ? result.elapsedMs : 0
        }
      })
    } catch (error) {
      recordLog({
        level: 'error',
        event: 'ai-talk.chat.failed',
        message: 'AI talk chat failed',
        details: {
          ...diagnostics,
          elapsedMs: Date.now() - startedAt,
          errorName: sanitizeDiagnosticText(error?.name || 'Error'),
          errorMessage: error?.providerStatus
            ? 'AI provider returned an error response'
            : sanitizeDiagnosticText(error?.message),
          providerStatus: error?.providerStatus || 0,
          providerCode: error?.providerCode || ''
        }
      })
      recordChatTrace({
        requestId: diagnostics.requestId,
        type: 'ai-talk-chat',
        petPackId: diagnostics.petPackId || '',
        conversationId: diagnostics.conversationId || '',
        personaHash: diagnostics.personaHash || '',
        provider: diagnostics.provider || '',
        model: diagnostics.model || '',
        messagesCount: diagnostics.messagesCount || 0,
        memoryContextCount: diagnostics.memoryContextCount || 0,
        memoryIdsInjected: [],
        recentPetActivityCount: diagnostics.recentPetActivityCount || 0,
        toolsCount: diagnostics.toolsCount || 0,
        replyChars: 0,
        bubbleSegmentCount: 0,
        hasBehaviorIntent: false,
        memoryJobId: '',
        success: false,
        errorCode: resolveTraceErrorCode(error),
        providerStatus: error?.providerStatus || 0
      })
      throw error
    }
  }

  const chatFromEntrypoint = (payload = {}) => {
    const normalizedConversationId = normalizeString(payload.conversationId)
    if (!normalizedConversationId) throw new Error('AI chat conversationId is required')
    return chat({
      ...payload,
      entrypoint: normalizeString(payload.entrypoint) || 'im-gateway',
      conversationId: normalizedConversationId
    })
  }

  return {
    cancelRequest,
    chat,
    chatFromEntrypoint,
    compilePersonaPrompt,
    compileMemoryContextPrompt,
    clearPetPackMemories,
    createMemory,
    deleteMemory,
    exportTraceDiagnostics,
    exportTrace,
    getLatestTraceSummary,
    flushMemoryJobs,
    interruptPendingMemoryJobs,
    getConversation,
    listConversations,
    deleteConversation,
    createBubbleSegments,
    getTraceExport,
    generatePersonaDraft,
    getMemoryProfile,
    getPersonaProfile,
    mergePersona,
    recordTraceBehaviorOutcome,
    savePersonaOverride,
    streamChat,
    dispose
  }
}

export {
  FALLBACK_PERSONA,
  compilePersonaPrompt,
  compileSystemPrompt,
  createAiTalkService,
  mergePersona
}
