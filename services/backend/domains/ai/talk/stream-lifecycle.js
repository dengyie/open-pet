import { normalizeString } from './prompt-compiler.js'
import {
  normalizeProviderText,
  sanitizeDiagnosticText
} from './bubble-formatter.js'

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

const createCanceledStreamResult = ({
  requestId,
  conversationId = '',
  partialReply = '',
  providerLatencyMs = 0
} = {}) => ({
  canceled: true,
  conversationId,
  reply: '',
  partialReply,
  requestId,
  providerLatencyMs
})

const emitStreamState = (state = {}, callback = null, recordLog = null) => {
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
      recordLog?.({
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

const createStreamLifecycle = ({
  recordLog,
  setTimeoutFn = setTimeout,
  clearTimeoutFn = clearTimeout,
  streamUpdateIntervalMs = 40
}) => {
  const streamingRequests = new Map()
  const streamCoalescers = new Map()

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
      const view = emitStreamState(state, onState, recordLog)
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

  const disposeStreams = () => {
    for (const coalescer of streamCoalescers.values()) coalescer.dispose()
    streamCoalescers.clear()
    for (const request of streamingRequests.values()) {
      request.status = 'canceling'
      request.cancelReason = 'service-disposed'
      request.controller.abort()
    }
    streamingRequests.clear()
  }

  return {
    streamingRequests,
    streamCoalescers,
    emitStreamState: (state, callback) => emitStreamState(state, callback, recordLog),
    createStreamCoalescer,
    cancelRequest,
    disposeStreams
  }
}

export {
  createCanceledStreamResult,
  createDisposedError,
  createStreamLifecycle,
  emitStreamState,
  throwIfAborted
}
