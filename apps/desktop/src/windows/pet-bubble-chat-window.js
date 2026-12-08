const path = require('path')
const electron = require('electron')
const { IPC } = require('../shared/ipc-channels')
const { PET_VIEWPORT, applyNavigationLock, suppressWindowsSystemMenu } = require('./window')
const {
  BUBBLE_ANCHOR_MODE,
  BUBBLE_ANCHOR_PROFILE,
  clampBubbleWindowPosition,
  resolveBubbleBounds
} = require('./pet-bubble-chat/layout-geometry')
const {
  MAX_DIALOGUE_ITEMS,
  MAX_NOTICE_ITEMS,
  normalizeBubbleChatSettings,
  calculateBubbleTtlMs,
  normalizeMessagePayload,
  classifyBubbleChatKind,
  createBubbleRequestId,
  normalizeBubbleChatItem,
  createDialogueItemsFromMessages,
  sortBubbleItems,
  getLatestBubbleItem,
  normalizePendingUserMessage,
  createPendingBubbleItem,
  normalizeNoticeItems,
  appendNoticeItem,
  normalizeTransientDialogueItems,
  upsertTransientDialogueItem,
  buildBubbleChatItems,
  createManualOpenMessage,
  getDialogueVisibilityKey,
  normalizeVoiceUtterancePayload
} = require('./pet-bubble-chat/message-state')
const { createBubbleDisplayTimers } = require('./pet-bubble-chat/display-timers')
const { createBubbleWindowLifecycle } = require('./pet-bubble-chat/window-lifecycle')
const { createBubbleRequestCoordinator } = require('./pet-bubble-chat/request-coordinator')

const projectRoot = path.resolve(__dirname, '../../../..')
const PET_BUBBLE_CHAT_ENTRY_PATH = path.join(projectRoot, 'apps', 'desktop', 'src', 'windows', 'pet-bubble-chat', 'index.html')
const PET_BUBBLE_CHAT_PRELOAD_PATH = path.join(projectRoot, 'apps', 'desktop', 'src', 'windows', 'pet-bubble-chat-preload.js')
const BUBBLE_ALWAYS_ON_TOP_LEVEL = 'pop-up-menu'

const createPetBubbleChatWindowManager = ({
  getPetWindow = () => null,
  settingsService,
  BrowserWindow = electron.BrowserWindow,
  screen = electron.screen,
  app = electron.app,
  appLogService,
  companionAudioLeaseService = null,
  canShow = () => true,
  onShow = () => {}
} = {}) => {
  if (!settingsService) throw new Error('settingsService is required')
  let lastConversationMessages = []
  let activeVoiceLease = null
  let state = {
    mode: 'speech',
    visible: false,
    hasWindow: false,
    pinned: false,
    autoPinned: false,
    interacting: false,
    message: null,
    voiceUtterance: null,
    items: [],
    noticeItems: [],
    transientDialogueItems: [],
    pendingUserMessages: [],
    streaming: null,
    unseenCount: 0,
    hitTestInteractive: false,
    lastUserMessage: null,
    sending: false,
    awaitingReply: false,
    error: '',
    placement: '',
    bounds: null,
    anchorMode: BUBBLE_ANCHOR_MODE.ANCHORED
  }

  const recordLog = (entry) => {
    try {
      appLogService?.record?.({
        scope: 'pet-bubble-chat',
        actor: 'system',
        ...entry
      })
    } catch (_) {
      // Popup diagnostics should never break the pet runtime.
    }
  }

  const isPinned = () => Boolean(state.pinned || state.autoPinned)
  const sanitizeLogText = (value, maxLength = 120) => String(value || '').slice(0, maxLength)

  const getStateLogDetails = (extra = {}) => {
    const message = state.message || {}
    const ttlMs = Number.isFinite(extra.ttlMs)
      ? extra.ttlMs
      : (Number.isFinite(message.ttlMs) ? message.ttlMs : 0)
    return {
      ...extra,
      requestId: sanitizeLogText(extra.requestId || message.requestId || ''),
      source: sanitizeLogText(extra.source || message.source || ''),
      sourceSurface: sanitizeLogText(extra.sourceSurface || message.sourceSurface || extra.source || message.source || ''),
      interactive: Boolean(state.hitTestInteractive),
      pinned: isPinned(),
      autoPinned: Boolean(state.autoPinned),
      interacting: Boolean(state.interacting),
      visible: Boolean(state.visible),
      awaitingReply: Boolean(state.awaitingReply),
      sending: Boolean(state.sending),
      anchorMode: state.anchorMode,
      ttlMs,
      reason: sanitizeLogText(extra.reason || ''),
      itemCount: Array.isArray(state.items) ? state.items.length : 0,
      noticeCount: Array.isArray(state.noticeItems) ? state.noticeItems.length : 0,
      pendingCount: Array.isArray(state.pendingUserMessages) ? state.pendingUserMessages.length : 0
    }
  }

  const getSettings = () => normalizeBubbleChatSettings(settingsService.get?.().petBubbleChat)

  const notifyShown = (mode, source) => {
    try {
      onShow({ mode, source })
    } catch (_) {
      // A peer window failing to hide must not prevent this window from opening.
    }
  }

  let windowLifecycle
  let displayTimers

  const getState = () => ({
    ...state,
    pinned: isPinned(),
    hasWindow: windowLifecycle.hasWindow(),
    visible: Boolean(windowLifecycle.isWindowVisible() && state.visible)
  })

  const patchState = (patch = {}) => {
    state = {
      ...state,
      ...patch,
      hasWindow: windowLifecycle.hasWindow()
    }
    windowLifecycle.sendStateChanged()
    return getState()
  }

  const releaseActiveVoiceLease = () => {
    if (!activeVoiceLease) return
    const current = activeVoiceLease
    activeVoiceLease = null
    try {
      companionAudioLeaseService?.release?.(current)
    } catch (_) {}
  }

  const releaseVoiceLease = ({ signalId = '' } = {}) => {
    if (!activeVoiceLease) return { released: false, reason: 'no-lease' }
    if (signalId && activeVoiceLease.signalId !== signalId) {
      return { released: false, reason: 'owner-mismatch' }
    }
    const current = activeVoiceLease
    activeVoiceLease = null
    let result = { released: true, reason: 'released' }
    try {
      result = companionAudioLeaseService?.release?.(current) || result
    } catch (_) {}
    if (state.voiceUtterance?.id === current.signalId) {
      patchState({ voiceUtterance: null })
    }
    return result
  }

  const resolveVoiceUtterance = (message, rawRequestId = '') => {
    const resolved = normalizeVoiceUtterancePayload({
      message,
      rawRequestId,
      companionSettings: settingsService.get?.()?.companion
    })
    if (!resolved) return null
    if (typeof companionAudioLeaseService?.request === 'function') {
      releaseActiveVoiceLease()
      try {
        const decision = companionAudioLeaseService.request(resolved.leaseRequest)
        if (!decision?.granted) return null
        activeVoiceLease = {
          ownerId: resolved.leaseRequest.ownerId,
          signalId: resolved.leaseRequest.signalId
        }
      } catch (_) {
        return null
      }
    }
    return resolved.utterance
  }

  const hide = ({ source = 'pet-bubble-chat' } = {}) => {
    displayTimers.clearHideTimer('hide')
    displayTimers.clearHistoryTimer()
    releaseActiveVoiceLease()
    const win = windowLifecycle.getWindow()
    if (win) win.hide?.()
    patchState({ visible: false, interacting: false, pinned: false, autoPinned: false, hitTestInteractive: false, voiceUtterance: null })
    windowLifecycle.applyHitTestMode(false)
    recordLog({
      level: 'info',
      event: 'pet-bubble-chat.window.hidden',
      message: 'Pet bubble chat window hidden',
      details: getStateLogDetails({ source, reason: 'window-hidden' })
    })
    return getState()
  }

  const rebuildItems = ({
    conversationMessages = [],
    noticeItems = state.noticeItems,
    transientDialogueItems = state.transientDialogueItems,
    reason = 'manual'
  } = {}) => {
    lastConversationMessages = Array.isArray(conversationMessages) ? [...conversationMessages] : []
    const normalizedNotices = normalizeNoticeItems(noticeItems)
    const normalizedTransientDialogues = normalizeTransientDialogueItems(transientDialogueItems)
    const dialogueItems = sortBubbleItems([
      ...createDialogueItemsFromMessages(lastConversationMessages),
      ...normalizedTransientDialogues
    ])
    displayTimers.markDialogueVisibility(dialogueItems)
    displayTimers.pruneDialogueVisibility(dialogueItems)
    displayTimers.evictStaleDialogueVisibility(dialogueItems)
    const visibleDialogueItems = dialogueItems
      .filter((item) => state.mode === 'chat' || !displayTimers.isDialogueHidden(item))
      .slice(-MAX_DIALOGUE_ITEMS)
    const nextTransientDialogues = normalizedTransientDialogues
      .filter((item) => state.mode === 'chat' || !displayTimers.isDialogueHidden(item))
      .slice(-MAX_DIALOGUE_ITEMS)
    const pendingItems = state.pendingUserMessages
      .map((item) => normalizePendingUserMessage(item))
      .filter(Boolean)
      .map((item) => createPendingBubbleItem(item))
    const displayNotices = normalizedNotices.slice(-MAX_NOTICE_ITEMS)
    const items = sortBubbleItems([
      ...visibleDialogueItems,
      ...pendingItems,
      ...displayNotices
    ])
    patchState({
      items,
      noticeItems: normalizedNotices,
      transientDialogueItems: nextTransientDialogues,
      message: state.mode === 'speech' ? state.message : getLatestBubbleItem(items, state.message)
    })
    windowLifecycle.syncToPetWindow()
    displayTimers.scheduleHistoryPrune()
    recordLog({
      level: 'debug',
      event: 'pet-bubble-chat.items.updated',
      message: 'Pet bubble chat items updated',
      details: getStateLogDetails({
        reason,
        itemCount: items.length,
        noticeCount: normalizedNotices.length,
        conversationMessageCount: Array.isArray(conversationMessages) ? conversationMessages.length : 0,
        requestId: typeof state.message?.requestId === 'string' ? state.message.requestId : ''
      })
    })
    return getState()
  }

  windowLifecycle = createBubbleWindowLifecycle({
    BrowserWindow,
    screen,
    getPetWindow,
    petViewport: PET_VIEWPORT,
    entryPath: PET_BUBBLE_CHAT_ENTRY_PATH,
    preloadPath: PET_BUBBLE_CHAT_PRELOAD_PATH,
    alwaysOnTopLevel: BUBBLE_ALWAYS_ON_TOP_LEVEL,
    applyNavigationLock,
    suppressWindowsSystemMenu,
    ipcChannel: IPC.PET_BUBBLE_CHAT_STATE_CHANGED,
    getRawState: () => state,
    getPublicState: getState,
    patchState,
    setRawState: (nextState) => { state = nextState },
    recordLog,
    getStateLogDetails,
    onBeforeWindowClose: () => hide({ source: 'window-close' }),
    onWindowClosed: () => {
      displayTimers.clearHideTimer('window-closed')
      patchState({ visible: false, hasWindow: false })
    }
  })

  displayTimers = createBubbleDisplayTimers({
    getRawState: () => state,
    getSettings,
    isPinned,
    recordLog,
    getStateLogDetails,
    onHistoryExpired: () => {
      rebuildItems({
        conversationMessages: lastConversationMessages,
        noticeItems: state.noticeItems,
        reason: 'history-expired'
      })
      if (!state.items.length && !state.pendingUserMessages.length && !state.error && !state.awaitingReply && !state.interacting && !state.pinned) {
        hide({ source: 'history-expired' })
      }
    },
    onAutoHideExpired: () => hide({ source: 'auto-hide' })
  })

  const requestCoordinator = createBubbleRequestCoordinator({
    getRawState: () => state,
    getPublicState: getState,
    patchState,
    rebuildItems,
    syncToPetWindow: windowLifecycle.syncToPetWindow,
    getWindow: windowLifecycle.getWindow,
    refreshDialogueVisibility: displayTimers.refreshDialogueVisibility,
    scheduleAutoHide: displayTimers.scheduleAutoHide,
    scheduleHistoryPrune: displayTimers.scheduleHistoryPrune,
    getLastConversationMessages: () => lastConversationMessages,
    recordLog,
    getStateLogDetails
  })

  const setHitTestMode = ({ interactive = false, source = 'pet-bubble-chat-renderer' } = {}) => {
    const shouldInteract = state.visible && Boolean(interactive)
    patchState({ hitTestInteractive: shouldInteract })
    windowLifecycle.applyHitTestMode(shouldInteract)
    recordLog({
      level: 'debug',
      event: 'pet-bubble-chat.hit-test.changed',
      message: 'Pet bubble chat hit-test mode changed',
      details: getStateLogDetails({ source, interactive: shouldInteract, reason: shouldInteract ? 'hit-test-interactive' : 'hit-test-passthrough' })
    })
    return getState()
  }

  const open = ({ source = 'pet-bubble-chat', focus = false } = {}) => {
    const settings = getSettings()
    if (!settings.enabled) {
      recordLog({
        level: 'info',
        event: 'pet-bubble-chat.window.open-skipped',
        message: 'Pet bubble chat window open skipped by settings',
        details: getStateLogDetails({ enabled: false, source, reason: 'settings-disabled' })
      })
      if (state.visible) hide({ source: 'settings-disabled' })
      return getState()
    }
    const win = windowLifecycle.ensureWindow()
    const conversationMessages = lastConversationMessages
    patchState({
      mode: 'chat',
      anchorMode: BUBBLE_ANCHOR_MODE.ANCHORED,
      placement: ''
    })
    rebuildItems({ conversationMessages, reason: 'manual-open' })
    displayTimers.clearHideTimer('manual-open')
    patchState({
      message: state.message || createManualOpenMessage(),
      visible: true,
      error: ''
    })
    notifyShown('chat', source)
    if (focus && typeof win.show === 'function') win.show()
    else if (typeof win.showInactive === 'function') win.showInactive()
    else win.show?.()
    win.moveTop?.()
    if (focus) {
      win.focus?.()
      setHitTestMode({ interactive: true, source: 'manual-open-focus' })
    } else {
      setHitTestMode({ interactive: false, source: 'auto-open-idle' })
    }
    recordLog({
      level: 'info',
      event: 'pet-bubble-chat.window.open-requested',
      message: 'Pet bubble chat window open requested',
      details: getStateLogDetails({
        source,
        focus: Boolean(focus),
        anchorProfile: BUBBLE_ANCHOR_PROFILE,
        reason: focus ? 'manual-focus' : 'manual-open',
        ...windowLifecycle.getPetLogDetails()
      })
    })
    displayTimers.scheduleAutoHide('manual-open')
    return getState()
  }

  const refreshItems = ({ conversationMessages = [], reason = 'refresh' } = {}) => (
    rebuildItems({ conversationMessages, noticeItems: state.noticeItems, reason })
  )

  const appendNoticeOrDialogue = (payload = {}) => {
    const item = normalizeBubbleChatItem(payload)
    if (!item) return getState()
    if (item.kind === 'notice') {
      const noticeItems = appendNoticeItem(state.noticeItems, item)
      patchState({ message: { ...item, ttlMs: item.ttlMs }, noticeItems })
      const nextState = rebuildItems({
        conversationMessages: lastConversationMessages,
        noticeItems,
        transientDialogueItems: state.transientDialogueItems,
        reason: 'notice-buffered'
      })
      recordLog({
        level: 'debug',
        event: 'pet-bubble-chat.notice.buffered',
        message: 'Pet bubble chat notice buffered',
        details: getStateLogDetails({
          source: item.source,
          sourceSurface: item.sourceSurface || item.source,
          textChars: item.text.length,
          noticeCount: noticeItems.length,
          requestId: item.requestId || ''
        })
      })
      return nextState
    }
    if (item.source !== 'ai') {
      const transientDialogueItems = upsertTransientDialogueItem(state.transientDialogueItems, item)
      patchState({
        transientDialogueItems,
        message: { ...item, ttlMs: item.ttlMs }
      })
      return rebuildItems({
        conversationMessages: lastConversationMessages,
        noticeItems: state.noticeItems,
        transientDialogueItems,
        reason: 'transient-dialogue'
      })
    }
    const items = sortBubbleItems([...state.items.filter((existing) => existing.kind !== 'dialogue' || existing.id !== item.id), item]).slice(-MAX_DIALOGUE_ITEMS - MAX_NOTICE_ITEMS)
    patchState({ message: { ...item, ttlMs: item.ttlMs }, items })
    windowLifecycle.syncToPetWindow()
    return getState()
  }

  const showMessage = (payload = {}) => {
    const settings = getSettings()
    const openChat = state.visible && state.mode === 'chat'
    if (!settings.enabled || (!settings.autoPopup && !openChat)) {
      recordLog({
        level: 'info',
        event: 'pet-bubble-chat.message.skipped',
        message: 'Pet bubble chat message skipped by settings',
        details: {
          enabled: Boolean(settings.enabled),
          autoPopup: Boolean(settings.autoPopup),
          source: String(payload?.source || '').slice(0, 120),
          sourceSurface: String(payload?.sourceSurface || payload?.source || '').slice(0, 120),
          textChars: String(payload?.text || '').length,
          requestId: typeof payload?.requestId === 'string' ? payload.requestId.slice(0, 120) : ''
        }
      })
      if (state.visible) hide({ source: 'settings-disabled' })
      return getState()
    }
    const message = normalizeMessagePayload(payload)
    if (!message) return getState()
    const mode = state.visible && state.mode === 'chat' ? 'chat' : 'speech'
    if (!canShow({ mode, source: message.source })) {
      recordLog({
        level: 'debug',
        event: 'pet-bubble-chat.message.suppressed',
        message: 'Pet bubble chat message suppressed while another chat surface is active',
        details: getStateLogDetails({ source: message.source, reason: 'peer-chat-visible', textChars: message.text.length })
      })
      return getState()
    }
    appendNoticeOrDialogue({ ...payload, ...message })
    patchState({
      mode,
      interacting: mode === 'chat' ? state.interacting : false,
      autoPinned: mode === 'chat' ? state.autoPinned : false
    })
    const win = windowLifecycle.ensureWindow()
    if (!state.visible) patchState({ anchorMode: BUBBLE_ANCHOR_MODE.ANCHORED, placement: '' })
    windowLifecycle.syncToPetWindow()
    const voiceUtterance = resolveVoiceUtterance(message, payload?.requestId)
    patchState({
      message: {
        ...(state.message || {}),
        ...message,
        requestId: typeof payload?.requestId === 'string' ? payload.requestId.slice(0, 120) : (state.message?.requestId || '')
      },
      voiceUtterance,
      visible: true
    })
    notifyShown(mode, message.source || 'pet-speech')
    win.showInactive?.()
    win.moveTop?.()
    windowLifecycle.syncToPetWindow()
    recordLog({
      level: 'info',
      event: 'pet-bubble-chat.message.displayed',
      message: 'Pet bubble chat message displayed',
      details: getStateLogDetails({
        source: message.source,
        sourceSurface: message.sourceSurface || message.source,
        textChars: message.text.length,
        ttlMs: message.ttlMs,
        requestId: typeof payload?.requestId === 'string' ? payload.requestId.slice(0, 120) : ''
      })
    })
    displayTimers.scheduleAutoHide('message-displayed')
    return getState()
  }

  const setPinned = (pinned, { source = 'pet-bubble-chat-renderer' } = {}) => {
    const nextPinned = state.visible && Boolean(pinned)
    patchState({ pinned: nextPinned, autoPinned: false })
    windowLifecycle.syncToPetWindow()
    recordLog({
      level: 'info',
      event: nextPinned ? 'pet-bubble-chat.interaction.pinned' : 'pet-bubble-chat.interaction.unpinned',
      message: nextPinned ? 'Pet bubble chat pinned' : 'Pet bubble chat unpinned',
      details: getStateLogDetails({ source, reason: nextPinned ? 'pinned' : 'unpinned' })
    })
    displayTimers.scheduleAutoHide('pin-changed')
    displayTimers.scheduleHistoryPrune()
    return getState()
  }

  const setInteracting = (interacting, { source = 'pet-bubble-chat-renderer' } = {}) => {
    const nextInteracting = state.visible && Boolean(interacting)
    const settings = getSettings()
    const shouldAutoPin = settings.pinOnInteraction !== false && nextInteracting && !state.pinned
    const shouldReleaseAutoPin = !nextInteracting && state.autoPinned
    patchState({
      interacting: nextInteracting,
      autoPinned: shouldAutoPin ? true : (shouldReleaseAutoPin ? false : state.autoPinned)
    })
    windowLifecycle.syncToPetWindow()
    recordLog({
      level: 'debug',
      event: 'pet-bubble-chat.interaction.changed',
      message: 'Pet bubble chat interaction state changed',
      details: getStateLogDetails({
        source,
        interacting: nextInteracting,
        reason: nextInteracting ? (shouldAutoPin ? 'interaction-started-auto-pinned' : 'interaction-started') : (shouldReleaseAutoPin ? 'interaction-ended-auto-unpinned' : 'interaction-ended')
      })
    })
    displayTimers.scheduleAutoHide('interaction-changed')
    displayTimers.scheduleHistoryPrune()
    return getState()
  }

  app?.on?.('before-quit', () => {
    windowLifecycle.setAllowClose(true)
    displayTimers.clearHideTimer('before-quit')
    displayTimers.clearHistoryTimer()
    releaseActiveVoiceLease()
  })

  return {
    getState,
    hide,
    open,
    releaseVoiceLease,
    setInteracting,
    setHitTestMode,
    setPinned,
    setSendingState: requestCoordinator.setSendingState,
    applyStreamState: requestCoordinator.applyStreamState,
    queueOutgoingMessage: requestCoordinator.queueOutgoingMessage,
    completeRequest: requestCoordinator.completeRequest,
    failRequest: requestCoordinator.failRequest,
    startQueuedRequest: requestCoordinator.startQueuedRequest,
    appendNoticeOrDialogue,
    refreshItems,
    rebuildItems,
    showMessage,
    dragWindowTo: windowLifecycle.dragWindowTo,
    syncToPetWindow: windowLifecycle.syncToPetWindow,
    getWindow: windowLifecycle.getWindow
  }
}

module.exports = {
  calculateBubbleTtlMs,
  buildBubbleChatItems,
  clampBubbleWindowPosition,
  classifyBubbleChatKind,
  createBubbleRequestId,
  createPetBubbleChatWindowManager,
  createDialogueItemsFromMessages,
  normalizeBubbleChatSettings,
  normalizeBubbleChatItem,
  resolveBubbleBounds
}
