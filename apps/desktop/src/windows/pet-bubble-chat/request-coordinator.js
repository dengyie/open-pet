'use strict'

const {
  getCurrentDialogueItems,
  isActiveStreamState,
  normalizeLastUserMessage,
  normalizePendingUserMessage,
  normalizeStreamState
} = require('./message-state')

/**
 * Coordinates outgoing bubble chat requests, retry/pending-merge queueing,
 * sending indicators, and transient streaming state updates.
 */
const createBubbleRequestCoordinator = ({
  getRawState,
  getPublicState,
  patchState,
  rebuildItems,
  syncToPetWindow,
  getWindow,
  refreshDialogueVisibility,
  scheduleAutoHide,
  scheduleHistoryPrune,
  getLastConversationMessages,
  recordLog,
  getStateLogDetails
}) => {
  const setSendingState = ({ sending = false, lastUserMessage = null, error = '' } = {}) => {
    const state = getRawState()
    const normalizedUserMessage = normalizeLastUserMessage(lastUserMessage, state.lastUserMessage)
    patchState({
      sending: Boolean(sending),
      awaitingReply: Boolean(sending) || state.pendingUserMessages.some((item) => item.status === 'queued' || item.status === 'sending'),
      lastUserMessage: normalizedUserMessage?.text ? normalizedUserMessage : null,
      error: String(error || '').slice(0, 240),
      interacting: state.interacting
    })
    syncToPetWindow()
    scheduleAutoHide('sending-state-changed')
    scheduleHistoryPrune()
    return getPublicState()
  }

  const applyStreamState = (payload = {}) => {
    const streaming = normalizeStreamState(payload)
    const active = isActiveStreamState(streaming)
    const current = getRawState()
    patchState({
      streaming,
      sending: active,
      awaitingReply: active || current.pendingUserMessages.some((item) => item.status === 'queued' || item.status === 'sending'),
      error: streaming.status === 'failed' ? streaming.errorMessage : ''
    })
    const nextState = getRawState()
    if (active && nextState.mode === 'chat' && nextState.visible) {
      const win = getWindow()
      if (win) {
        syncToPetWindow()
        win.showInactive?.()
        win.moveTop?.()
      }
    }
    recordLog({
      level: streaming.status === 'failed' ? 'warn' : 'debug',
      event: 'pet-bubble-chat.stream-state.applied',
      message: 'Pet bubble chat stream state applied',
      details: getStateLogDetails({
        requestId: streaming.requestId,
        reason: streaming.status,
        partialReplyChars: streaming.partialReplyChars,
        chunkCount: streaming.chunkCount
      })
    })
    scheduleAutoHide('stream-state-changed')
    return getPublicState()
  }

  const queueOutgoingMessage = ({ text, requestId = '' } = {}) => {
    const initial = getRawState()
    const pending = normalizePendingUserMessage({
      text,
      requestId,
      status: initial.sending ? 'queued' : 'sending'
    })
    if (!pending) return { state: getPublicState(), shouldStartRequest: false, batchMessages: [] }
    const pendingUserMessages = [...initial.pendingUserMessages, pending]
    patchState({
      pendingUserMessages,
      awaitingReply: true,
      error: '',
      lastUserMessage: { text: pending.text, createdAt: pending.createdAt }
    })
    refreshDialogueVisibility(getCurrentDialogueItems(getRawState().items))
    const currentlySending = Boolean(getRawState().sending)
    recordLog({
      level: 'info',
      event: currentlySending ? 'pet-bubble-chat.request.queued' : 'pet-bubble-chat.request.started',
      message: currentlySending ? 'Pet bubble chat request queued' : 'Pet bubble chat request started',
      details: getStateLogDetails({
        requestId: pending.requestId,
        reason: currentlySending ? 'active-request-in-flight' : 'mini-input-submit',
        messageChars: pending.text.length,
        queued: currentlySending
      })
    })
    rebuildItems({
      conversationMessages: getLastConversationMessages(),
      noticeItems: getRawState().noticeItems,
      reason: currentlySending ? 'queue-outgoing-while-sending' : 'queue-outgoing'
    })
    if (getRawState().sending) {
      return { state: getPublicState(), shouldStartRequest: false, batchMessages: [] }
    }
    const nextPendingUserMessages = pendingUserMessages.map((item) => (
      item.status === 'pending-merge' || item.id === pending.id
        ? { ...item, status: 'sending', requestId }
        : item
    ))
    patchState({
      pendingUserMessages: nextPendingUserMessages,
      sending: true,
      awaitingReply: true
    })
    rebuildItems({
      conversationMessages: getLastConversationMessages(),
      noticeItems: getRawState().noticeItems,
      reason: 'request-started'
    })
    return {
      state: getPublicState(),
      shouldStartRequest: true,
      batchMessages: nextPendingUserMessages
        .filter((item) => item.requestId === requestId && item.status === 'sending')
        .map((item) => item.text)
    }
  }

  const completeRequest = ({ requestId = '', conversationMessages = [] } = {}) => {
    const state = getRawState()
    const remainingPending = state.pendingUserMessages.filter((item) => item.requestId !== requestId)
    patchState({
      pendingUserMessages: remainingPending,
      streaming: state.streaming?.requestId === requestId ? null : state.streaming,
      sending: false,
      awaitingReply: remainingPending.length > 0,
      error: ''
    })
    refreshDialogueVisibility(getCurrentDialogueItems(getRawState().items))
    const nextState = rebuildItems({
      conversationMessages,
      noticeItems: getRawState().noticeItems,
      reason: 'request-completed'
    })
    recordLog({
      level: 'info',
      event: 'pet-bubble-chat.request.completed',
      message: 'Pet bubble chat request completed',
      details: getStateLogDetails({
        requestId,
        reason: 'request-completed',
        conversationMessageCount: Array.isArray(conversationMessages) ? conversationMessages.length : 0
      })
    })
    return nextState
  }

  const failRequest = ({ requestId = '', error = '' } = {}) => {
    const state = getRawState()
    const nextPending = state.pendingUserMessages.map((item) => ({
      ...item,
      status: item.requestId === requestId || item.status === 'queued' || item.status === 'sending'
        ? 'pending-merge'
        : item.status,
      requestId: item.requestId === requestId ? '' : item.requestId
    }))
    patchState({
      pendingUserMessages: nextPending,
      streaming: state.streaming?.requestId === requestId ? null : state.streaming,
      sending: false,
      awaitingReply: nextPending.some((item) => item.status === 'queued' || item.status === 'sending'),
      error: String(error || '').slice(0, 240)
    })
    const nextState = rebuildItems({
      conversationMessages: getLastConversationMessages(),
      noticeItems: getRawState().noticeItems,
      reason: 'request-failed'
    })
    scheduleAutoHide('request-failed')
    recordLog({
      level: 'warn',
      event: 'pet-bubble-chat.request.failed',
      message: 'Pet bubble chat request failed',
      details: getStateLogDetails({
        requestId,
        reason: 'request-failed',
        errorChars: String(error || '').length,
        retryablePendingCount: nextPending.filter((item) => item.status === 'pending-merge').length
      })
    })
    return nextState
  }

  const startQueuedRequest = (requestId = '') => {
    const state = getRawState()
    if (state.sending) return []
    const queued = state.pendingUserMessages.filter((item) => item.status === 'queued' || item.status === 'pending-merge')
    if (!queued.length) return []
    const nextPendingUserMessages = state.pendingUserMessages.map((item) => (
      item.status === 'queued' || item.status === 'pending-merge'
        ? { ...item, status: 'sending', requestId }
        : item
    ))
    patchState({
      pendingUserMessages: nextPendingUserMessages,
      sending: true,
      awaitingReply: true,
      error: ''
    })
    refreshDialogueVisibility(getCurrentDialogueItems(getRawState().items))
    recordLog({
      level: 'info',
      event: 'pet-bubble-chat.request.started',
      message: 'Pet bubble chat queued request started',
      details: getStateLogDetails({
        requestId,
        reason: 'queued-request-started',
        batchCount: queued.length,
        messageChars: queued.reduce((total, item) => total + String(item.text || '').length, 0)
      })
    })
    rebuildItems({
      conversationMessages: getLastConversationMessages(),
      noticeItems: getRawState().noticeItems,
      reason: 'queued-request-started'
    })
    return nextPendingUserMessages
      .filter((item) => item.requestId === requestId && item.status === 'sending')
      .map((item) => item.text)
  }

  return {
    setSendingState,
    applyStreamState,
    queueOutgoingMessage,
    completeRequest,
    failRequest,
    startQueuedRequest
  }
}

module.exports = {
  createBubbleRequestCoordinator
}
