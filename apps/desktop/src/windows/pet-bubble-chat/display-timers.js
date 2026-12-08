'use strict'

const { clamp } = require('./layout-geometry')
const {
  DEFAULT_HISTORY_TTL_MS,
  MIN_HISTORY_TTL_MS,
  MAX_HISTORY_TTL_MS,
  MAX_DIALOGUE_VISIBILITY_ENTRIES,
  calculateBubbleTtlMs,
  getDialogueVisibilityKey,
  isActiveStreamState
} = require('./message-state')

/**
 * Manages auto-hide timers, history expiration timers, hold-visible rules,
 * and per-dialogue visibility TTL state for the pet bubble chat window.
 */
const createBubbleDisplayTimers = ({
  getRawState,
  getSettings,
  isPinned,
  recordLog,
  getStateLogDetails,
  onHistoryExpired = () => {},
  onAutoHideExpired = () => {}
}) => {
  let hideTimer = null
  let hideTimerDetails = null
  let historyTimer = null
  const dialogueVisibility = new Map()

  const clearHideTimer = (reason = 'clear') => {
    if (hideTimer) {
      clearTimeout(hideTimer)
      recordLog({
        level: 'debug',
        event: 'pet-bubble-chat.auto-hide.canceled',
        message: 'Pet bubble chat auto-hide canceled',
        details: getStateLogDetails({
          ...(hideTimerDetails || {}),
          reason
        })
      })
    }
    hideTimer = null
    hideTimerDetails = null
  }

  const clearHistoryTimer = () => {
    if (historyTimer) clearTimeout(historyTimer)
    historyTimer = null
  }

  const shouldHoldForStreaming = () => {
    const state = getRawState()
    return state.mode === 'chat' && isActiveStreamState(state.streaming)
  }

  const shouldHoldVisible = () => {
    const state = getRawState()
    const settings = getSettings()
    const waitingInChat = state.mode === 'chat' && (state.awaitingReply || isActiveStreamState(state.streaming))
    return isPinned() || state.interacting || waitingInChat || settings.autoHide === false
  }

  const getHoldVisibleReason = () => {
    const state = getRawState()
    const settings = getSettings()
    if (settings.autoHide === false) return 'auto-hide-disabled'
    if (isPinned()) return state.autoPinned && !state.pinned ? 'auto-pinned' : 'pinned'
    if (state.interacting) return 'interacting'
    if (state.mode === 'chat' && state.awaitingReply) return 'awaiting-reply'
    if (shouldHoldForStreaming()) return 'streaming'
    return ''
  }

  const markDialogueVisibility = (items = []) => {
    const now = Date.now()
    for (const item of items) {
      if (item.kind !== 'dialogue' || !item.text) continue
      const key = getDialogueVisibilityKey(item)
      const existing = dialogueVisibility.get(key)
      if (existing) continue
      const ttlMs = clamp(
        Number(item.ttlMs) || calculateBubbleTtlMs({ text: item.text, source: item.source }),
        MIN_HISTORY_TTL_MS,
        MAX_HISTORY_TTL_MS
      )
      dialogueVisibility.set(key, {
        visibleUntil: now + ttlMs,
        hidden: false
      })
    }
  }

  const refreshDialogueVisibility = (items = [], { minimumVisibleMs = DEFAULT_HISTORY_TTL_MS } = {}) => {
    const now = Date.now()
    for (const item of items) {
      if (item?.kind !== 'dialogue' || !item.text) continue
      const key = getDialogueVisibilityKey(item)
      const existing = dialogueVisibility.get(key)
      if (!existing || existing.hidden) continue
      const ttlMs = clamp(
        Number(item.ttlMs) || calculateBubbleTtlMs({ text: item.text, source: item.source }),
        MIN_HISTORY_TTL_MS,
        MAX_HISTORY_TTL_MS
      )
      dialogueVisibility.set(key, {
        ...existing,
        hidden: false,
        visibleUntil: now + Math.max(ttlMs, minimumVisibleMs)
      })
    }
  }

  const pruneDialogueVisibility = (items = []) => {
    const now = Date.now()
    if (getRawState().mode === 'chat' || shouldHoldVisible()) return
    for (const item of items) {
      if (item.kind !== 'dialogue' || !item.text) continue
      const key = getDialogueVisibilityKey(item)
      const existing = dialogueVisibility.get(key)
      if (!existing || existing.hidden) continue
      if (existing.visibleUntil <= now) {
        dialogueVisibility.set(key, { ...existing, hidden: true })
      }
    }
  }

  // Entries are keyed by message text and were only ever flipped to hidden —
  // never deleted — so the Map grew without bound across a long-lived session.
  // Drop keys that no longer map to any current item (FIFO cap as backstop).
  const evictStaleDialogueVisibility = (items = []) => {
    const liveKeys = new Set()
    for (const item of items) {
      if (item.kind !== 'dialogue' || !item.text) continue
      liveKeys.add(getDialogueVisibilityKey(item))
    }
    for (const key of dialogueVisibility.keys()) {
      if (!liveKeys.has(key)) dialogueVisibility.delete(key)
    }
    while (dialogueVisibility.size > MAX_DIALOGUE_VISIBILITY_ENTRIES) {
      const oldest = dialogueVisibility.keys().next().value
      if (oldest === undefined) break
      dialogueVisibility.delete(oldest)
    }
  }

  const isDialogueHidden = (item) => Boolean(dialogueVisibility.get(getDialogueVisibilityKey(item))?.hidden)

  const scheduleHistoryPrune = () => {
    clearHistoryTimer()
    if (getRawState().mode === 'chat' || shouldHoldVisible()) return
    const candidates = Array.from(dialogueVisibility.values())
      .filter((entry) => entry && !entry.hidden && Number.isFinite(entry.visibleUntil))
      .map((entry) => entry.visibleUntil)
      .sort((a, b) => a - b)
    if (!candidates.length) return
    const delay = Math.max(100, candidates[0] - Date.now())
    historyTimer = setTimeout(() => {
      onHistoryExpired()
    }, delay)
    historyTimer?.unref?.()
  }

  const scheduleAutoHide = (reason = 'schedule') => {
    clearHideTimer('reschedule')
    const settings = getSettings()
    if (!settings.autoHide) {
      recordLog({
        level: 'debug',
        event: 'pet-bubble-chat.auto-hide.skipped',
        message: 'Pet bubble chat auto-hide skipped',
        details: getStateLogDetails({ reason: 'settings-disabled' })
      })
      return
    }
    const holdReason = getHoldVisibleReason()
    if (holdReason) {
      recordLog({
        level: 'debug',
        event: 'pet-bubble-chat.auto-hide.frozen',
        message: 'Pet bubble chat auto-hide frozen',
        details: getStateLogDetails({ reason: holdReason })
      })
      return
    }
    // Manual prompts and messages hydrated from history have no explicit ttl.
    // They still need an idle deadline after the user leaves the bubble.
    const state = getRawState()
    const ttlMs = calculateBubbleTtlMs({
      text: state.error || state.message?.text || '',
      source: state.message?.source || '',
      ttlMs: state.message?.ttlMs
    })
    hideTimerDetails = getStateLogDetails({ reason, ttlMs })
    recordLog({
      level: 'debug',
      event: 'pet-bubble-chat.auto-hide.scheduled',
      message: 'Pet bubble chat auto-hide scheduled',
      details: hideTimerDetails
    })
    hideTimer = setTimeout(() => {
      hideTimer = null
      const expiredDetails = hideTimerDetails || getStateLogDetails({ reason: 'auto-hide-expired' })
      hideTimerDetails = null
      if (!shouldHoldVisible()) {
        recordLog({
          level: 'debug',
          event: 'pet-bubble-chat.auto-hide.expired',
          message: 'Pet bubble chat auto-hide expired',
          details: expiredDetails
        })
        onAutoHideExpired()
      } else {
        recordLog({
          level: 'debug',
          event: 'pet-bubble-chat.auto-hide.frozen',
          message: 'Pet bubble chat auto-hide frozen',
          details: getStateLogDetails({ reason: getHoldVisibleReason() || 'timer-expired-held' })
        })
      }
    }, ttlMs)
  }

  return {
    clearHideTimer,
    clearHistoryTimer,
    shouldHoldVisible,
    shouldHoldForStreaming,
    getHoldVisibleReason,
    markDialogueVisibility,
    refreshDialogueVisibility,
    pruneDialogueVisibility,
    evictStaleDialogueVisibility,
    isDialogueHidden,
    scheduleHistoryPrune,
    scheduleAutoHide
  }
}

module.exports = {
  createBubbleDisplayTimers
}
