const path = require('path')
const electron = require('electron')
const { IPC } = require('../shared/ipc-channels')
const { PET_VIEWPORT, applyNavigationLock, suppressWindowsSystemMenu } = require('./window')
const {
  DEFAULT_BUBBLE_WIDTH,
  BUBBLE_ANCHOR_MODE,
  BUBBLE_ANCHOR_PROFILE,
  clamp,
  normalizePetBounds,
  getWorkAreaForPetBounds,
  getPetVisibleBounds,
  getPetAnchorDetails,
  clampBubbleWindowPosition,
  resolveBubbleBounds,
  resolveDraggedBubbleBounds,
  resolveSyncedBubbleLayout,
  estimateBubbleHeight
} = require('./pet-bubble-chat/layout-geometry')
const {
  MAX_DIALOGUE_ITEMS,
  MAX_NOTICE_ITEMS,
  DEFAULT_HISTORY_TTL_MS,
  MIN_HISTORY_TTL_MS,
  MAX_HISTORY_TTL_MS,
  MAX_DIALOGUE_VISIBILITY_ENTRIES,
  escapeHtml,
  normalizeBubbleChatSettings,
  calculateBubbleTtlMs,
  normalizeMessagePayload,
  classifyBubbleChatKind,
  createBubbleRequestId,
  normalizeBubbleChatItem,
  createDialogueItemsFromMessages,
  sortBubbleItems,
  getLatestBubbleItem,
  getCurrentDialogueItems,
  normalizePendingUserMessage,
  normalizeStreamState,
  isActiveStreamState,
  createPendingBubbleItem,
  normalizeNoticeItems,
  appendNoticeItem,
  normalizeTransientDialogueItems,
  upsertTransientDialogueItem,
  buildBubbleChatItems,
  createManualOpenMessage,
  getDialogueVisibilityKey,
  normalizeLastUserMessage,
  normalizeVoiceUtterancePayload
} = require('./pet-bubble-chat/message-state')

const projectRoot = path.resolve(__dirname, '../../../..')
const PET_BUBBLE_CHAT_ENTRY_PATH = path.join(projectRoot, 'apps', 'desktop', 'src', 'windows', 'pet-bubble-chat', 'index.html')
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
  let bubbleWindow = null
  let hideTimer = null
  let hideTimerDetails = null
  let historyTimer = null
  let allowClose = false
  let appliedHitTestInteractive = null
  let lastConversationMessages = []
  let lastPetBoundsSnapshot = null
  let syncingWindowBounds = false
  let activeVoiceLease = null
  const dialogueVisibility = new Map()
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

  const applyHitTestMode = (interactive = state.hitTestInteractive) => {
    if (!bubbleWindow || bubbleWindow.isDestroyed?.() || typeof bubbleWindow.setIgnoreMouseEvents !== 'function') return
    const shouldInteract = Boolean(interactive)
    if (appliedHitTestInteractive === shouldInteract) return
    if (shouldInteract) bubbleWindow.setIgnoreMouseEvents(false)
    else bubbleWindow.setIgnoreMouseEvents(true, { forward: true })
    appliedHitTestInteractive = shouldInteract
  }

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

  const sendStateChanged = () => {
    if (!bubbleWindow || bubbleWindow.isDestroyed?.()) return
    bubbleWindow.webContents?.send?.(IPC.PET_BUBBLE_CHAT_STATE_CHANGED, getState())
  }

  const patchState = (patch = {}) => {
    state = {
      ...state,
      ...patch,
      hasWindow: Boolean(bubbleWindow && !bubbleWindow.isDestroyed?.())
    }
    sendStateChanged()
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
    clearHideTimer('hide')
    clearHistoryTimer()
    releaseActiveVoiceLease()
    if (bubbleWindow && !bubbleWindow.isDestroyed?.()) bubbleWindow.hide?.()
    patchState({ visible: false, interacting: false, pinned: false, autoPinned: false, hitTestInteractive: false, voiceUtterance: null })
    applyHitTestMode(false)
    recordLog({
      level: 'info',
      event: 'pet-bubble-chat.window.hidden',
      message: 'Pet bubble chat window hidden',
      details: getStateLogDetails({ source, reason: 'window-hidden' })
    })
    return getState()
  }

  const shouldHoldVisible = () => {
    const settings = getSettings()
    const waitingInChat = state.mode === 'chat' && (state.awaitingReply || isActiveStreamState(state.streaming))
    return isPinned() || state.interacting || waitingInChat || settings.autoHide === false
  }

  const shouldHoldForStreaming = () => state.mode === 'chat' && isActiveStreamState(state.streaming)

  const getHoldVisibleReason = () => {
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
    if (state.mode === 'chat' || shouldHoldVisible()) return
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

  const scheduleHistoryPrune = () => {
    clearHistoryTimer()
    if (state.mode === 'chat' || shouldHoldVisible()) return
    const candidates = Array.from(dialogueVisibility.values())
      .filter((entry) => entry && !entry.hidden && Number.isFinite(entry.visibleUntil))
      .map((entry) => entry.visibleUntil)
      .sort((a, b) => a - b)
    if (!candidates.length) return
    const delay = Math.max(100, candidates[0] - Date.now())
    historyTimer = setTimeout(() => {
      rebuildItems({
        conversationMessages: lastConversationMessages,
        noticeItems: state.noticeItems,
        reason: 'history-expired'
      })
      if (!state.items.length && !state.pendingUserMessages.length && !state.error && !state.awaitingReply && !state.interacting && !state.pinned) {
        hide({ source: 'history-expired' })
      }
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
        hide({ source: 'auto-hide' })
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

  const getPetBounds = () => {
    const petWindow = getPetWindow()
    return getPetVisibleBounds(petWindow, PET_VIEWPORT)
  }

  const getPetLogDetails = () => getPetAnchorDetails(getPetWindow(), PET_VIEWPORT)

  const applyWindowBounds = (bounds) => {
    if (!bubbleWindow || bubbleWindow.isDestroyed?.() || !bounds) return
    syncingWindowBounds = true
    bubbleWindow.setBounds?.({
      x: bounds.x,
      y: bounds.y,
      width: bounds.width,
      height: bounds.height
    })
    syncingWindowBounds = false
  }

  const calculateBounds = () => {
    const petBounds = getPetBounds()
    const height = estimateBubbleHeight(state)
    return resolveBubbleBounds({
      petBounds,
      workArea: getWorkAreaForPetBounds(screen, petBounds),
      width: DEFAULT_BUBBLE_WIDTH,
      height
    })
  }

  const syncToPetWindow = () => {
    if (!bubbleWindow || bubbleWindow.isDestroyed?.()) return getState()
    const petBounds = getPetBounds()
    const height = estimateBubbleHeight(state)
    const {
      bounds: nextBounds,
      placement: nextPlacement,
      anchorMode: nextAnchorMode,
      petMoved,
      reanchored
    } = resolveSyncedBubbleLayout({
      petBounds,
      workArea: getWorkAreaForPetBounds(screen, petBounds),
      anchorMode: state.anchorMode,
      currentWindowBounds: bubbleWindow.getBounds?.(),
      lastPetBoundsSnapshot,
      width: DEFAULT_BUBBLE_WIDTH,
      height
    })

    if (reanchored) {
      recordLog({
        level: 'debug',
        event: 'pet-bubble-chat.window.reanchored',
        message: 'Pet bubble chat window re-anchored to pet',
        details: getStateLogDetails({
          reason: petMoved ? 'pet-moved' : 'manual-reanchor',
          x: nextBounds.x,
          y: nextBounds.y,
          width: nextBounds.width,
          height: nextBounds.height,
          placement: nextBounds.placement,
          anchorProfile: BUBBLE_ANCHOR_PROFILE,
          ...getPetLogDetails()
        })
      })
    }

    applyWindowBounds(nextBounds)
    lastPetBoundsSnapshot = petBounds
    patchState({ bounds: nextBounds, placement: nextPlacement, anchorMode: nextAnchorMode })
    return getState()
  }

  const dragWindowTo = ({ x, y, source = 'pet-bubble-chat-renderer' } = {}) => {
    if (!state.visible || !bubbleWindow || bubbleWindow.isDestroyed?.()) return getState()
    if (!Number.isFinite(x) || !Number.isFinite(y)) return getState()
    const currentBounds = normalizePetBounds(bubbleWindow.getBounds?.()) || state.bounds || calculateBounds()
    const petBounds = getPetBounds()
    const nextBounds = resolveDraggedBubbleBounds({
      currentBounds,
      x,
      y,
      screenService: screen,
      petBounds
    })
    applyWindowBounds(nextBounds)
    lastPetBoundsSnapshot = petBounds
    const alreadyDetached = state.anchorMode === BUBBLE_ANCHOR_MODE.DETACHED_TEMPORARY
    patchState({
      bounds: nextBounds,
      placement: 'detached-temporary',
      anchorMode: BUBBLE_ANCHOR_MODE.DETACHED_TEMPORARY,
      visible: true,
      hitTestInteractive: true
    })
    if (!alreadyDetached) {
      recordLog({
        level: 'debug',
        event: 'pet-bubble-chat.window.detached',
        message: 'Pet bubble chat window detached from pet anchor',
        details: getStateLogDetails({
          source,
          reason: 'renderer-drag',
          x: nextBounds.x,
          y: nextBounds.y,
          width: nextBounds.width,
          height: nextBounds.height,
          placement: 'detached-temporary',
          ...getPetLogDetails()
        })
      })
    }
    return getState()
  }

  const ensureWindow = () => {
    if (bubbleWindow && !bubbleWindow.isDestroyed?.()) return bubbleWindow
    const bounds = calculateBounds()
    bubbleWindow = new BrowserWindow({
      x: bounds.x,
      y: bounds.y,
      width: bounds.width,
      height: bounds.height,
      frame: false,
      transparent: true,
      resizable: false,
      maximizable: false,
      minimizable: false,
      fullscreenable: false,
      movable: true,
      show: false,
      alwaysOnTop: true,
      skipTaskbar: true,
      focusable: true,
      hasShadow: false,
      title: 'OpenPet Bubble Chat',
      backgroundColor: '#00000000',
      webPreferences: {
        preload: path.join(projectRoot, 'apps', 'desktop', 'src', 'windows', 'pet-bubble-chat-preload.js'),
        contextIsolation: true,
        nodeIntegration: false
      }
    })
    // 气泡窗同样挂着 preload 桥：不锁导航，一次渲染进程注入就能把窗口导到远端页面并接管桥。
    suppressWindowsSystemMenu(bubbleWindow)
    applyNavigationLock(bubbleWindow, PET_BUBBLE_CHAT_ENTRY_PATH)
    bubbleWindow.setVisibleOnAllWorkspaces?.(true, { visibleOnFullScreen: true })
    bubbleWindow.setAlwaysOnTop?.(true, BUBBLE_ALWAYS_ON_TOP_LEVEL)
    applyHitTestMode(false)
    bubbleWindow.on?.('move', () => {
      if (syncingWindowBounds || !bubbleWindow || bubbleWindow.isDestroyed?.()) return
      const movedBounds = normalizePetBounds(bubbleWindow.getBounds?.())
      if (!movedBounds) return
      const alreadyDetached = state.anchorMode === BUBBLE_ANCHOR_MODE.DETACHED_TEMPORARY
      if (alreadyDetached) {
        state = {
          ...state,
          bounds: movedBounds,
          placement: 'detached-temporary',
          hasWindow: Boolean(bubbleWindow && !bubbleWindow.isDestroyed?.())
        }
        return
      }
      patchState({
        bounds: movedBounds,
        placement: 'detached-temporary',
        anchorMode: BUBBLE_ANCHOR_MODE.DETACHED_TEMPORARY
      })
      recordLog({
        level: 'debug',
        event: 'pet-bubble-chat.window.detached',
        message: 'Pet bubble chat window detached from pet anchor',
        details: getStateLogDetails({
          reason: 'window-moved',
          x: movedBounds.x,
          y: movedBounds.y,
          width: movedBounds.width,
          height: movedBounds.height,
          placement: 'detached-temporary',
          ...getPetLogDetails()
        })
      })
    })
    bubbleWindow.on?.('close', (event) => {
      if (allowClose) return
      event?.preventDefault?.()
      hide({ source: 'window-close' })
    })
    bubbleWindow.once?.('closed', () => {
      bubbleWindow = null
      appliedHitTestInteractive = null
      clearHideTimer('window-closed')
      patchState({ visible: false, hasWindow: false })
    })
    bubbleWindow.once?.('ready-to-show', () => sendStateChanged())
    Promise.resolve(bubbleWindow.loadFile?.(PET_BUBBLE_CHAT_ENTRY_PATH)).catch((error) => {
      if (bubbleWindow && !bubbleWindow.isDestroyed?.()) {
        bubbleWindow.loadURL?.(`data:text/html;charset=utf-8,${encodeURIComponent(`<!doctype html><title>OpenPet Bubble Chat</title><body>${escapeHtml(error?.message || 'Unknown error')}</body>`)}`)
      }
    })
    patchState({ bounds, placement: bounds.placement })
    recordLog({
      level: 'info',
      event: 'pet-bubble-chat.window.opened',
      message: 'Pet bubble chat window opened',
      details: getStateLogDetails({
        x: bounds.x,
        y: bounds.y,
        width: bounds.width,
        height: bounds.height,
        placement: bounds.placement,
        anchorProfile: BUBBLE_ANCHOR_PROFILE,
        reason: 'window-created',
        ...getPetLogDetails()
      })
    })
    return bubbleWindow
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
    const win = ensureWindow()
    const conversationMessages = lastConversationMessages
    patchState({
      mode: 'chat',
      anchorMode: BUBBLE_ANCHOR_MODE.ANCHORED,
      placement: ''
    })
    rebuildItems({ conversationMessages, reason: 'manual-open' })
    clearHideTimer('manual-open')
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
        ...getPetLogDetails()
      })
    })
    scheduleAutoHide('manual-open')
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
    markDialogueVisibility(dialogueItems)
    pruneDialogueVisibility(dialogueItems)
    evictStaleDialogueVisibility(dialogueItems)
    const visibleDialogueItems = dialogueItems
      .filter((item) => {
        const visibility = dialogueVisibility.get(getDialogueVisibilityKey(item))
        return state.mode === 'chat' || !visibility?.hidden
      })
      .slice(-MAX_DIALOGUE_ITEMS)
    const nextTransientDialogues = normalizedTransientDialogues
      .filter((item) => {
        const visibility = dialogueVisibility.get(getDialogueVisibilityKey(item))
        return state.mode === 'chat' || !visibility?.hidden
      })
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
    syncToPetWindow()
    scheduleHistoryPrune()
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
    syncToPetWindow()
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
    const win = ensureWindow()
    if (!state.visible) patchState({ anchorMode: BUBBLE_ANCHOR_MODE.ANCHORED, placement: '' })
    syncToPetWindow()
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
    syncToPetWindow()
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
    scheduleAutoHide('message-displayed')
    return getState()
  }

  const setPinned = (pinned, { source = 'pet-bubble-chat-renderer' } = {}) => {
    const nextPinned = state.visible && Boolean(pinned)
    patchState({ pinned: nextPinned, autoPinned: false })
    syncToPetWindow()
    recordLog({
      level: 'info',
      event: nextPinned ? 'pet-bubble-chat.interaction.pinned' : 'pet-bubble-chat.interaction.unpinned',
      message: nextPinned ? 'Pet bubble chat pinned' : 'Pet bubble chat unpinned',
      details: getStateLogDetails({ source, reason: nextPinned ? 'pinned' : 'unpinned' })
    })
    scheduleAutoHide('pin-changed')
    scheduleHistoryPrune()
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
    syncToPetWindow()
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
    scheduleAutoHide('interaction-changed')
    scheduleHistoryPrune()
    return getState()
  }

  const setHitTestMode = ({ interactive = false, source = 'pet-bubble-chat-renderer' } = {}) => {
    const shouldInteract = state.visible && Boolean(interactive)
    patchState({ hitTestInteractive: shouldInteract })
    applyHitTestMode(shouldInteract)
    recordLog({
      level: 'debug',
      event: 'pet-bubble-chat.hit-test.changed',
      message: 'Pet bubble chat hit-test mode changed',
      details: getStateLogDetails({ source, interactive: shouldInteract, reason: shouldInteract ? 'hit-test-interactive' : 'hit-test-passthrough' })
    })
    return getState()
  }

  const setSendingState = ({ sending = false, lastUserMessage = null, error = '' } = {}) => {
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
    return getState()
  }

  const applyStreamState = (payload = {}) => {
    const streaming = normalizeStreamState(payload)
    const active = isActiveStreamState(streaming)
    patchState({
      streaming,
      sending: active,
      awaitingReply: active || state.pendingUserMessages.some((item) => item.status === 'queued' || item.status === 'sending'),
      error: streaming.status === 'failed' ? streaming.errorMessage : ''
    })
    if (active && state.mode === 'chat' && state.visible) {
      if (bubbleWindow && !bubbleWindow.isDestroyed?.()) {
        syncToPetWindow()
        bubbleWindow.showInactive?.()
        bubbleWindow.moveTop?.()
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
    return getState()
  }

  const queueOutgoingMessage = ({ text, requestId = '' } = {}) => {
    const pending = normalizePendingUserMessage({
      text,
      requestId,
      status: state.sending ? 'queued' : 'sending'
    })
    if (!pending) return { state: getState(), shouldStartRequest: false, batchMessages: [] }
    const pendingUserMessages = [...state.pendingUserMessages, pending]
    patchState({
      pendingUserMessages,
      awaitingReply: true,
      error: '',
      lastUserMessage: { text: pending.text, createdAt: pending.createdAt }
    })
    refreshDialogueVisibility(getCurrentDialogueItems(state.items))
    recordLog({
      level: 'info',
      event: state.sending ? 'pet-bubble-chat.request.queued' : 'pet-bubble-chat.request.started',
      message: state.sending ? 'Pet bubble chat request queued' : 'Pet bubble chat request started',
      details: getStateLogDetails({
        requestId: pending.requestId,
        reason: state.sending ? 'active-request-in-flight' : 'mini-input-submit',
        messageChars: pending.text.length,
        queued: Boolean(state.sending)
      })
    })
    rebuildItems({
      conversationMessages: lastConversationMessages,
      noticeItems: state.noticeItems,
      reason: state.sending ? 'queue-outgoing-while-sending' : 'queue-outgoing'
    })
    if (state.sending) {
      return { state: getState(), shouldStartRequest: false, batchMessages: [] }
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
      conversationMessages: lastConversationMessages,
      noticeItems: state.noticeItems,
      reason: 'request-started'
    })
    return {
      state: getState(),
      shouldStartRequest: true,
      batchMessages: nextPendingUserMessages
        .filter((item) => item.requestId === requestId && item.status === 'sending')
        .map((item) => item.text)
    }
  }

  const completeRequest = ({ requestId = '', conversationMessages = [] } = {}) => {
    const remainingPending = state.pendingUserMessages.filter((item) => item.requestId !== requestId)
    patchState({
      pendingUserMessages: remainingPending,
      streaming: state.streaming?.requestId === requestId ? null : state.streaming,
      sending: false,
      awaitingReply: remainingPending.length > 0,
      error: ''
    })
    refreshDialogueVisibility(getCurrentDialogueItems(state.items))
    const nextState = rebuildItems({
      conversationMessages,
      noticeItems: state.noticeItems,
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
      conversationMessages: lastConversationMessages,
      noticeItems: state.noticeItems,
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
    refreshDialogueVisibility(getCurrentDialogueItems(state.items))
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
      conversationMessages: lastConversationMessages,
      noticeItems: state.noticeItems,
      reason: 'queued-request-started'
    })
    return nextPendingUserMessages
      .filter((item) => item.requestId === requestId && item.status === 'sending')
      .map((item) => item.text)
  }

  const getState = () => ({
    ...state,
    pinned: isPinned(),
    hasWindow: Boolean(bubbleWindow && !bubbleWindow.isDestroyed?.()),
    visible: Boolean(bubbleWindow && !bubbleWindow.isDestroyed?.() && bubbleWindow.isVisible?.() !== false && state.visible)
  })

  app?.on?.('before-quit', () => {
    allowClose = true
    clearHideTimer('before-quit')
    clearHistoryTimer()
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
    setSendingState,
    applyStreamState,
    queueOutgoingMessage,
    completeRequest,
    failRequest,
    startQueuedRequest,
    appendNoticeOrDialogue,
    refreshItems,
    rebuildItems,
    showMessage,
    dragWindowTo,
    syncToPetWindow,
    getWindow: () => (bubbleWindow && !bubbleWindow.isDestroyed?.() ? bubbleWindow : null)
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
