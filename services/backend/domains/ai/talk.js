import { createRequire } from "node:module"
import {
  FALLBACK_PERSONA,
  buildMemoryExtractionMessages,
  buildPersonaGenerationMessages,
  compileMemoryContextPrompt,
  compilePersonaPrompt,
  compileRecentPetActivityPrompt,
  compileSystemPrompt,
  mergePersona,
  normalizeActionCandidates,
  normalizePersonaOverride,
  normalizeString,
  parseMemoryOperations,
  parsePersonaDraft,
  readImageAsDataUrl,
  resolveContainedExistingPath
} from "./talk/prompt-compiler.js"
import {
  createBubbleSegments,
  createReplyBubble,
  normalizeBubbleDisplayMode,
  normalizeProviderText,
  sanitizeDiagnosticText,
  sanitizeProviderBaseUrl,
  summarizeBehavior
} from "./talk/bubble-formatter.js"
import {
  MAX_MEMORY_CONTEXT_ITEMS,
  getRecentMessages,
  selectRelevantMemories
} from "./talk/memory-relevance.js"

const require = createRequire(import.meta.url)

const crypto = require('crypto')
const { getBehaviorToolDefinition } = require('./provider.js')

const MAX_USER_MESSAGE_CHARS = 4000
const MAX_RECENT_PET_ACTIVITY_ITEMS = 6
const MAX_RECENT_PET_ACTIVITY_CHARS = 1200

const hashText = (value) => crypto.createHash('sha256').update(value).digest('hex')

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

  const resolvePersonaDraftReferenceImage = () => {
    const { pack, manifest } = resolveActivePack()
    const rootPath = normalizeString(pack?.rootPath)
    const spritePath = normalizeString(manifest?.spritesheetPath)
    const containedPath = resolveContainedExistingPath(rootPath, spritePath)
    if (!containedPath) return null
    const image = readImageAsDataUrl(containedPath)
    if (!image) return null
    return {
      ...image,
      source: 'spritesheet',
      relativePath: spritePath
    }
  }

  const buildPersonaGenerationRequest = ({ instruction, profile, referenceImage }) => {
    const messages = buildPersonaGenerationMessages({ instruction, profile })
    if (!referenceImage) {
      return {
        messages,
        usesVisionConfig: false,
        referenceImageSummary: null
      }
    }
    return {
      messages: [
        messages[0],
        {
          role: 'user',
          content: [
            {
              type: 'text',
              text: messages[1].content
            },
            {
              type: 'image_url',
              image_url: {
                url: referenceImage.dataUrl
              }
            }
          ]
        }
      ],
      usesVisionConfig: true,
      referenceImageSummary: {
        source: referenceImage.source,
        fileName: referenceImage.fileName,
        relativePath: referenceImage.relativePath,
        mimeType: referenceImage.mimeType,
        byteLength: referenceImage.byteLength
      }
    }
  }

  const getCurrentActionCandidates = (manifest = {}) => normalizeActionCandidates(manifest.actions)

  const pendingMemoryJobs = new Set()
  const pendingMemoryControllers = new Set()
  const conversationQueues = new Map()
  const streamingRequests = new Map()
  const streamCoalescers = new Map()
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

  const emitStreamState = (state = {}, callback = null) => {
    const status = normalizeString(state.status) || 'streaming'
    const partialReply = normalizeProviderText(state.partialReply)
    const view = {
      requestId: normalizeString(state.requestId).slice(0, 120),
      conversationId: normalizeString(state.conversationId),
      petPackId: normalizeString(state.petPackId),
      entrypoint: normalizeString(state.entrypoint) || 'control-center',
      status,
      partialReply,
      partialReplyChars: partialReply.length,
      chunkCount: Math.max(0, Number(state.chunkCount) || 0),
      canCancel: status === 'started' || status === 'streaming',
      errorMessage: sanitizeDiagnosticText(state.errorMessage)
    }
    if (typeof callback === 'function') {
      try {
        callback(view)
      } catch (error) {
        recordLog({
          level: 'warn',
          event: 'ai-talk.stream.state-callback.failed',
          message: 'AI talk stream state callback failed',
          details: {
            requestId: view.requestId,
            conversationId: view.conversationId,
            petPackId: view.petPackId,
            status: view.status,
            partialReplyChars: view.partialReplyChars,
            errorName: sanitizeDiagnosticText(error?.name || 'Error'),
            errorMessage: sanitizeDiagnosticText(error?.message)
          }
        })
      }
    }
    return view
  }

  const createStreamCoalescer = ({ requestId, onState }) => {
    let timer = null
    let pendingState = null

    const clearTimer = () => {
      if (timer == null) return
      clearTimeoutFn(timer)
      timer = null
    }

    const flush = () => {
      clearTimer()
      if (!pendingState) return null
      const state = pendingState
      pendingState = null
      const view = emitStreamState(state, onState)
      recordLog({
        level: 'debug',
        event: 'ai-talk.stream.progress',
        message: 'AI talk stream progress updated',
        details: {
          requestId: view.requestId,
          conversationId: view.conversationId,
          petPackId: view.petPackId,
          chunkCount: view.chunkCount,
          partialReplyChars: view.partialReplyChars
        }
      })
      return view
    }

    const schedule = (state) => {
      pendingState = state
      if (timer != null) return
      timer = setTimeoutFn(() => {
        timer = null
        flush()
      }, Math.max(30, Math.min(60, Number(streamUpdateIntervalMs) || 40)))
    }

    const dispose = () => {
      clearTimer()
      pendingState = null
      streamCoalescers.delete(requestId)
    }

    return { schedule, flush, dispose }
  }

  const cancelRequest = ({ requestId, reason = 'user-cancel' } = {}) => {
    const key = normalizeString(requestId).slice(0, 120)
    const request = streamingRequests.get(key)
    if (!request) return { canceled: false, requestId: key, reason: 'not-found' }
    if (['completed', 'canceled', 'failed'].includes(request.status)) {
      return { canceled: false, requestId: key, reason: 'already-terminal', status: request.status }
    }
    request.status = 'canceling'
    request.cancelReason = normalizeString(reason) || 'user-cancel'
    request.controller.abort()
    recordLog({
      level: 'info',
      event: 'ai-talk.stream.cancel-requested',
      message: 'AI talk stream cancel requested',
      details: {
        requestId: key,
        conversationId: request.conversationId,
        petPackId: request.petPackId,
        cancelReason: request.cancelReason
      }
    })
    return { canceled: true, requestId: key, reason: request.cancelReason }
  }

  const createDisposedError = () => {
    const error = new Error('AI talk service is disposed')
    error.code = 'ai_talk_disposed'
    return error
  }

  const throwIfAborted = (signal) => {
    if (!signal?.aborted) return
    if (signal.reason instanceof Error) throw signal.reason
    const error = new Error('AI chat request was aborted')
    error.name = 'AbortError'
    throw error
  }

  const createCanceledStreamResult = ({ requestId, conversationId = '', partialReply = '', providerLatencyMs = 0 } = {}) => ({
    canceled: true,
    conversationId,
    reply: '',
    partialReply,
    requestId,
    providerLatencyMs
  })

  const resolvePersona = (manifest, petPackId) => {
    const override = typeof aiTalkStore.getPersonaOverride === 'function'
      ? aiTalkStore.getPersonaOverride(petPackId)
      : {}
    const persona = mergePersona(manifest.persona, override)
    const systemPrompt = compilePersonaPrompt(persona)
    return { persona, systemPrompt, personaHash: hashText(systemPrompt) }
  }

  const summarizePersonaFields = (persona = {}) => {
    const normalized = normalizePersonaOverride(persona)
    const fields = Object.keys(normalized).sort()
    return {
      fieldCount: fields.length,
      fields: fields.join(',')
    }
  }

  const buildPersonaLogDetails = ({ petPackId, manifest, packPersona, overridePersona, effectivePersona, personaHash, extras = {} }) => {
    const packSummary = summarizePersonaFields(packPersona)
    const overrideSummary = summarizePersonaFields(overridePersona)
    const effectiveSummary = summarizePersonaFields(effectivePersona)
    return {
      petPackId,
      petPackDisplayName: normalizeString(manifest?.displayName) || petPackId,
      packPersonaName: normalizeString(packPersona?.name) || FALLBACK_PERSONA.name,
      effectivePersonaName: normalizeString(effectivePersona?.name) || normalizeString(packPersona?.name) || FALLBACK_PERSONA.name,
      personaHash: normalizeString(personaHash),
      packPersonaFieldCount: packSummary.fieldCount,
      overrideFieldCount: overrideSummary.fieldCount,
      overrideFields: overrideSummary.fields,
      effectivePersonaFieldCount: effectiveSummary.fieldCount,
      ...extras
    }
  }

  const getPersonaProfile = () => {
    const config = typeof aiService.getConfig === 'function' ? aiService.getConfig() : {}
    const { manifest, petPackId } = resolveActivePack()
    const packPersona = mergePersona(manifest.persona, {})
    const overridePersona = typeof aiTalkStore.getPersonaOverride === 'function'
      ? aiTalkStore.getPersonaOverride(petPackId)
      : {}
    const { persona, systemPrompt, personaHash } = resolvePersona(manifest, petPackId)
    const profile = {
      petPackId,
      petPackDisplayName: normalizeString(manifest.displayName) || petPackId,
      packPersona,
      overridePersona,
      effectivePersona: persona,
      compiledPersonaPrompt: compilePersonaPrompt(persona),
      compiledSystemPrompt: compileSystemPrompt({ personaPrompt: systemPrompt, globalPrompt: config.systemPrompt })
    }
    recordLog({
      level: 'info',
      event: 'ai-talk.persona.profile.loaded',
      message: 'AI talk persona profile loaded',
      details: buildPersonaLogDetails({
        petPackId,
        manifest,
        packPersona,
        overridePersona,
        effectivePersona: persona,
        personaHash,
        extras: {
          hasGlobalSystemPrompt: Boolean(normalizeString(config.systemPrompt))
        }
      })
    })
    return profile
  }

  const savePersonaOverride = (override = {}) => {
    const { manifest, petPackId } = resolveActivePack()
    if (typeof aiTalkStore.savePersonaOverride !== 'function') {
      throw new Error('AI talk persona overrides are not available')
    }
    const savedOverride = aiTalkStore.savePersonaOverride(petPackId, override)
    const packPersona = mergePersona(manifest.persona, {})
    const effectivePersona = mergePersona(packPersona, savedOverride)
    const personaHash = hashText(compilePersonaPrompt(effectivePersona))
    const event = Object.keys(savedOverride).length
      ? 'ai-talk.persona.override.saved'
      : 'ai-talk.persona.override.cleared'
    recordLog({
      level: 'info',
      event,
      message: Object.keys(savedOverride).length
        ? 'AI talk persona override saved'
        : 'AI talk persona override cleared',
      details: buildPersonaLogDetails({
        petPackId,
        manifest,
        packPersona,
        overridePersona: savedOverride,
        effectivePersona,
        personaHash
      })
    })
    return getPersonaProfile()
  }

  const generatePersonaDraft = async ({ instruction = '' } = {}) => {
    const profile = getPersonaProfile()
    const instructionText = normalizeString(instruction).slice(0, 2000)
    const referenceImage = resolvePersonaDraftReferenceImage()
    const generationRequest = buildPersonaGenerationRequest({
      instruction: instructionText,
      profile,
      referenceImage
    })
    recordLog({
      level: 'info',
      event: 'ai-talk.persona.draft.started',
      message: 'AI talk persona draft generation started',
      details: buildPersonaLogDetails({
        petPackId: profile.petPackId,
        manifest: { displayName: profile.petPackDisplayName },
        packPersona: profile.packPersona,
        overridePersona: profile.overridePersona,
        effectivePersona: profile.effectivePersona,
        personaHash: hashText(profile.compiledPersonaPrompt),
        extras: {
          instructionChars: instructionText.length,
          usesVisionConfig: generationRequest.usesVisionConfig,
          referenceImageSource: normalizeString(generationRequest.referenceImageSummary?.source),
          referenceImageMimeType: normalizeString(generationRequest.referenceImageSummary?.mimeType),
          referenceImageBytes: Number(generationRequest.referenceImageSummary?.byteLength) || 0
        }
      })
    })
    try {
      const completionMethod = generationRequest.usesVisionConfig
        ? aiService.completeVision
        : aiService.complete
      if (typeof completionMethod !== 'function') {
        throw new Error(generationRequest.usesVisionConfig
          ? 'Vision completion is not available'
          : 'AI completion is not available')
      }
      const result = await completionMethod({
        messages: generationRequest.messages,
        tools: [],
        requestId: `persona-${Date.now().toString(36)}`
      })
      const draftPersona = parsePersonaDraft(result.reply)
      if (!Object.keys(draftPersona).length) {
        throw new Error('AI provider did not return a valid persona draft')
      }
      const effectivePersona = mergePersona(profile.packPersona, draftPersona)
      const compiledPersonaPrompt = compilePersonaPrompt(effectivePersona)
      recordLog({
        level: 'info',
        event: 'ai-talk.persona.draft.completed',
        message: 'AI talk persona draft generation completed',
        details: buildPersonaLogDetails({
          petPackId: profile.petPackId,
          manifest: { displayName: profile.petPackDisplayName },
          packPersona: profile.packPersona,
          overridePersona: draftPersona,
          effectivePersona,
          personaHash: hashText(compiledPersonaPrompt),
          extras: {
            instructionChars: instructionText.length,
            usesVisionConfig: generationRequest.usesVisionConfig,
            referenceImageSource: normalizeString(generationRequest.referenceImageSummary?.source),
            referenceImageMimeType: normalizeString(generationRequest.referenceImageSummary?.mimeType),
            referenceImageBytes: Number(generationRequest.referenceImageSummary?.byteLength) || 0
          }
        })
      })
      return {
        petPackId: profile.petPackId,
        petPackDisplayName: profile.petPackDisplayName,
        draftPersona,
        compiledPersonaPrompt
      }
    } catch (error) {
      recordLog({
        level: 'warn',
        event: 'ai-talk.persona.draft.failed',
        message: 'AI talk persona draft generation failed',
        details: buildPersonaLogDetails({
          petPackId: profile.petPackId,
          manifest: { displayName: profile.petPackDisplayName },
          packPersona: profile.packPersona,
          overridePersona: profile.overridePersona,
          effectivePersona: profile.effectivePersona,
          personaHash: hashText(profile.compiledPersonaPrompt),
          extras: {
            instructionChars: instructionText.length,
            usesVisionConfig: generationRequest.usesVisionConfig,
            referenceImageSource: normalizeString(generationRequest.referenceImageSummary?.source),
            referenceImageMimeType: normalizeString(generationRequest.referenceImageSummary?.mimeType),
            referenceImageBytes: Number(generationRequest.referenceImageSummary?.byteLength) || 0,
            errorName: sanitizeDiagnosticText(error?.name || 'Error'),
            errorMessage: sanitizeDiagnosticText(error?.message)
          }
        })
      })
      throw error
    }
  }

  const getMemoryContext = ({ petPackId, userMessage = '', history = [] }) => {
    if (typeof aiTalkStore.listMemories !== 'function') return []
    const memories = aiTalkStore.listMemories({ petPackId, limit: 0 })
    return selectRelevantMemories({
      memories,
      userMessage,
      history,
      limit: MAX_MEMORY_CONTEXT_ITEMS
    })
  }

  const markMemoryContextUsed = ({ petPackId, conversationId, memories }) => {
    if (!Array.isArray(memories) || !memories.length || typeof aiTalkStore.markMemoriesUsed !== 'function') return
    try {
      const result = aiTalkStore.markMemoriesUsed(memories.map((memory) => memory.id))
      if (result.updatedCount > 0) {
        recordLog({
          level: 'info',
          event: 'ai-talk.memory.context-used',
          message: 'AI talk injected memories marked as used',
          details: {
            petPackId,
            conversationId,
            memoryCount: result.updatedCount
          }
        })
      }
    } catch (error) {
      recordLog({
        level: 'warn',
        event: 'ai-talk.memory.context-used.failed',
        message: 'AI talk failed to mark injected memories as used',
        details: {
          petPackId,
          conversationId,
          errorName: sanitizeDiagnosticText(error?.name || 'Error'),
          errorMessage: sanitizeDiagnosticText(error?.message)
        }
      })
    }
  }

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

  const listRecentMemoryJobs = (petPackId) => {
    if (typeof aiTalkStore.getState !== 'function') return []
    const state = aiTalkStore.getState()
    return Object.values(state.memoryJobs || {})
      .filter((job) => !petPackId || job?.petPackId === petPackId)
      .sort((a, b) => String(b?.updatedAt || b?.createdAt || '').localeCompare(String(a?.updatedAt || a?.createdAt || '')))
      .slice(0, 5)
      .map((job) => ({
        id: normalizeString(job?.id),
        petPackId: normalizeString(job?.petPackId),
        conversationId: normalizeString(job?.conversationId),
        status: normalizeString(job?.status) || 'unknown',
        createdAt: normalizeString(job?.createdAt),
        updatedAt: normalizeString(job?.updatedAt),
        errorCode: normalizeString(job?.errorCode),
        appliedCount: Number.isFinite(Number(job?.appliedCount)) ? Number(job.appliedCount) : 0,
        filteredCount: Number.isFinite(Number(job?.filteredCount)) ? Number(job.filteredCount) : 0
      }))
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

  const getMemoryProfile = () => {
    const { manifest, petPackId } = resolveActivePack()
    if (typeof aiTalkStore.listMemories !== 'function') throw new Error('AI talk memories are not available')
    const profile = {
      petPackId,
      petPackDisplayName: normalizeString(manifest.displayName) || petPackId,
      globalMemories: aiTalkStore.listMemories({ petPackId, scope: 'global', limit: 0 }),
      petPackMemories: aiTalkStore.listMemories({ petPackId, scope: 'petPack', limit: 0 }),
      recentJobs: listRecentMemoryJobs(petPackId)
    }
    recordLog({
      level: 'info',
      event: 'ai-talk.memory.profile.loaded',
      message: 'AI talk memory profile loaded',
      details: {
        petPackId,
        petPackDisplayName: profile.petPackDisplayName,
        globalMemoryCount: profile.globalMemories.length,
        petPackMemoryCount: profile.petPackMemories.length,
        recentJobCount: profile.recentJobs.length
      }
    })
    return profile
  }

  const createMemory = (memory = {}) => {
    const { petPackId } = resolveActivePack()
    if (!petPackId || typeof aiTalkStore.applyMemoryOperations !== 'function') {
      throw new Error('AI talk memory creation is not available')
    }
    if (!memory || typeof memory !== 'object' || Array.isArray(memory)) throw new Error('Memory must be an object')
    const result = aiTalkStore.applyMemoryOperations({
      petPackId,
      operations: [{ ...memory, operation: memory.operation || 'create' }]
    })
    if (result.filtered?.length) {
      const error = new Error('Memory was rejected by privacy filters')
      error.code = 'VALIDATION_FAILED'
      throw error
    }
    return getMemoryProfile()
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

  const deleteMemory = (memoryId) => {
    if (typeof aiTalkStore.deleteMemory !== 'function') throw new Error('AI talk memory deletion is not available')
    const deleted = aiTalkStore.deleteMemory(memoryId)
    recordLog({
      level: deleted ? 'info' : 'warn',
      event: deleted ? 'ai-talk.memory.deleted' : 'ai-talk.memory.delete-missed',
      message: deleted ? 'AI talk memory deleted' : 'AI talk memory delete target was not found',
      details: {
        memoryId: normalizeString(memoryId).slice(0, 160),
        scope: deleted?.scope || '',
        petPackId: deleted?.petPackId || ''
      }
    })
    return getMemoryProfile()
  }

  const clearPetPackMemories = () => {
    const { petPackId } = resolveActivePack()
    if (typeof aiTalkStore.clearPetPackMemories !== 'function') throw new Error('AI talk memory clearing is not available')
    const result = aiTalkStore.clearPetPackMemories(petPackId)
    recordLog({
      level: 'info',
      event: 'ai-talk.memory.pet-pack-cleared',
      message: 'AI talk pet-pack memories cleared',
      details: {
        petPackId,
        deletedCount: result.deletedCount
      }
    })
    return getMemoryProfile()
  }

  const scheduleMemoryExtraction = ({ config, petPackId, conversationPublicId, sourceMessages, userMessage, assistantReply, persona }) => {
    if (disposed || config.memory?.enabled !== true || typeof aiTalkStore.applyMemoryOperations !== 'function') return
    const controller = new AbortController()
    pendingMemoryControllers.add(controller)
    const job = typeof aiTalkStore.createMemoryJob === 'function'
      ? aiTalkStore.createMemoryJob({ petPackId, conversationId: conversationPublicId })
      : null
    recordLog({
      level: 'info',
      event: 'ai-talk.memory.extraction.scheduled',
      message: 'AI talk memory extraction scheduled',
      details: {
        petPackId,
        conversationId: conversationPublicId,
        jobId: job?.id || '',
        sourceMessageCount: sourceMessages.length
      }
    })
    const task = (async () => {
      const startedAt = Date.now()
      try {
        const extraction = await aiService.complete({
          messages: buildMemoryExtractionMessages({ userMessage, assistantReply, petPackId, persona }),
          tools: [],
          requestId: job?.id ? `memory-${job.id}` : '',
          signal: controller.signal
        })
        if (controller.signal.aborted || disposed) {
          if (job?.id && typeof aiTalkStore.finishMemoryJob === 'function') {
            aiTalkStore.finishMemoryJob(job.id, { status: 'interrupted', errorCode: 'shutdown_interrupted' })
          }
          return
        }
        const result = aiTalkStore.applyMemoryOperations({
          petPackId,
          conversationId: conversationPublicId,
          messageIds: sourceMessages.map((message) => message.id).filter(Boolean),
          operations: parseMemoryOperations(extraction.reply)
        })
        if (job?.id && typeof aiTalkStore.finishMemoryJob === 'function') {
          aiTalkStore.finishMemoryJob(job.id, {
            status: 'completed',
            appliedCount: result.applied.length,
            filteredCount: result.filtered.length
          })
        }
        recordLog({
          level: 'info',
          event: 'ai-talk.memory.extraction.completed',
          message: 'AI talk memory extraction completed',
          details: {
            petPackId,
            conversationId: conversationPublicId,
            jobId: job?.id || '',
            elapsedMs: Date.now() - startedAt,
            appliedCount: result.applied.length,
            filteredCount: result.filtered.length
          }
        })
      } catch (error) {
        const interrupted = controller.signal.aborted || disposed || error?.name === 'AbortError'
        if (job?.id && typeof aiTalkStore.finishMemoryJob === 'function') {
          aiTalkStore.finishMemoryJob(
            job.id,
            interrupted
              ? { status: 'interrupted', errorCode: 'shutdown_interrupted' }
              : { status: 'failed', errorCode: 'memory_extraction_failed' }
          )
        }
        recordLog({
          level: interrupted ? 'info' : 'error',
          event: interrupted ? 'ai-talk.memory.extraction.interrupted' : 'ai-talk.memory.extraction.failed',
          message: interrupted ? 'AI talk memory extraction interrupted' : 'AI talk memory extraction failed',
          details: {
            petPackId,
            conversationId: conversationPublicId,
            jobId: job?.id || '',
            elapsedMs: Date.now() - startedAt,
            errorName: sanitizeDiagnosticText(error?.name || 'Error'),
            errorMessage: error?.providerStatus
              ? 'AI provider returned an error response'
              : sanitizeDiagnosticText(error?.message)
          }
        })
      } finally {
        pendingMemoryControllers.delete(controller)
      }
    })()
    pendingMemoryJobs.add(task)
    task.finally(() => pendingMemoryJobs.delete(task))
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

  const resolveTurnContext = ({ request, requireStreaming = false, activePack = null }) => {
    const { diagnostics, entrypoint, requestedConversationId, userContents } = request
    if (!userContents.length) throw new Error('AI chat message is empty')
    if (userContents.some((item) => item.length > MAX_USER_MESSAGE_CHARS)) throw new Error('AI chat message is too long')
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
    const actionCandidates = getCurrentActionCandidates(manifest)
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
          hasBehaviorIntent: Boolean(result.behaviorIntent),
          behaviorIntentIntent: normalizeString(result.behaviorIntent?.intent),
          behaviorIntentDisplayMode: normalizeBubbleDisplayMode(result.behaviorIntent?.displayMode),
          behavior: {
            providerIntent: result.behaviorIntent ? summarizeBehavior(result.behaviorIntent) : null,
            finalDecision: null
          },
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
    for (const coalescer of streamCoalescers.values()) coalescer.dispose()
    streamCoalescers.clear()
    for (const request of streamingRequests.values()) {
      request.status = 'canceling'
      request.cancelReason = 'service-disposed'
      request.controller.abort()
    }
    streamingRequests.clear()
    for (const controller of pendingMemoryControllers) controller.abort()
    pendingMemoryControllers.clear()
  }

  const interruptPendingMemoryJobs = (errorCode = 'shutdown_interrupted') => (
    typeof aiTalkStore.interruptPendingMemoryJobs === 'function'
      ? aiTalkStore.interruptPendingMemoryJobs(errorCode)
      : { interruptedCount: 0 }
  )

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
          hasBehaviorIntent: Boolean(result.behaviorIntent),
          behaviorIntentIntent: normalizeString(result.behaviorIntent?.intent),
          behaviorIntentDisplayMode: normalizeBubbleDisplayMode(result.behaviorIntent?.displayMode),
          behavior: {
            providerIntent: result.behaviorIntent ? summarizeBehavior(result.behaviorIntent) : null,
            finalDecision: null
          },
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
    flushMemoryJobs: () => Promise.allSettled(Array.from(pendingMemoryJobs)),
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
