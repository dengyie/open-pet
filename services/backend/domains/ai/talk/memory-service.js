import {
  buildMemoryExtractionMessages,
  normalizeString,
  parseMemoryOperations
} from './prompt-compiler.js'
import { sanitizeDiagnosticText } from './bubble-formatter.js'
import {
  MAX_MEMORY_CONTEXT_ITEMS,
  selectRelevantMemories
} from './memory-relevance.js'

const createMemoryService = ({
  aiService,
  aiTalkStore,
  resolveActivePack,
  recordLog,
  isDisposed
}) => {
  const pendingMemoryJobs = new Set()
  const pendingMemoryControllers = new Set()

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
    if (isDisposed() || config.memory?.enabled !== true || typeof aiTalkStore.applyMemoryOperations !== 'function') return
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
        if (controller.signal.aborted || isDisposed()) {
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
        const interrupted = controller.signal.aborted || isDisposed() || error?.name === 'AbortError'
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

  const flushMemoryJobs = () => Promise.allSettled(Array.from(pendingMemoryJobs))

  const abortPendingMemoryJobs = () => {
    for (const controller of pendingMemoryControllers) controller.abort()
    pendingMemoryControllers.clear()
  }

  const interruptPendingMemoryJobs = (errorCode = 'shutdown_interrupted') => (
    typeof aiTalkStore.interruptPendingMemoryJobs === 'function'
      ? aiTalkStore.interruptPendingMemoryJobs(errorCode)
      : { interruptedCount: 0 }
  )

  return {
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
  }
}

export {
  createMemoryService
}
