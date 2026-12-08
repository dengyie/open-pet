'use strict'

const {
  DEFAULT_BUBBLE_WIDTH,
  BUBBLE_ANCHOR_MODE,
  BUBBLE_ANCHOR_PROFILE,
  normalizePetBounds,
  getWorkAreaForPetBounds,
  getPetVisibleBounds,
  getPetAnchorDetails,
  resolveBubbleBounds,
  resolveDraggedBubbleBounds,
  resolveSyncedBubbleLayout,
  estimateBubbleHeight
} = require('./layout-geometry')
const { escapeHtml } = require('./message-state')

/**
 * Manages the native bubble BrowserWindow lifecycle, pet-anchor layout sync,
 * renderer-driven dragging, hit-test passthrough, and IPC state pushes.
 * Pure helper: receives native window/screen primitives via dependency injection.
 */
const createBubbleWindowLifecycle = ({
  BrowserWindow,
  screen,
  getPetWindow,
  petViewport,
  entryPath,
  preloadPath,
  alwaysOnTopLevel,
  applyNavigationLock,
  suppressWindowsSystemMenu,
  ipcChannel,
  getRawState,
  getPublicState,
  patchState,
  setRawState,
  recordLog,
  getStateLogDetails,
  onBeforeWindowClose = () => {},
  onWindowClosed = () => {}
}) => {
  let bubbleWindow = null
  let allowClose = false
  let appliedHitTestInteractive = null
  let lastPetBoundsSnapshot = null
  let syncingWindowBounds = false

  const getWindow = () => (bubbleWindow && !bubbleWindow.isDestroyed?.() ? bubbleWindow : null)
  const hasWindow = () => Boolean(bubbleWindow && !bubbleWindow.isDestroyed?.())
  const isWindowVisible = () => Boolean(bubbleWindow && !bubbleWindow.isDestroyed?.() && bubbleWindow.isVisible?.() !== false)
  const setAllowClose = (flag) => {
    allowClose = Boolean(flag)
  }

  const applyHitTestMode = (interactive = getRawState().hitTestInteractive) => {
    if (!bubbleWindow || bubbleWindow.isDestroyed?.() || typeof bubbleWindow.setIgnoreMouseEvents !== 'function') return
    const shouldInteract = Boolean(interactive)
    if (appliedHitTestInteractive === shouldInteract) return
    if (shouldInteract) bubbleWindow.setIgnoreMouseEvents(false)
    else bubbleWindow.setIgnoreMouseEvents(true, { forward: true })
    appliedHitTestInteractive = shouldInteract
  }

  const sendStateChanged = () => {
    if (!bubbleWindow || bubbleWindow.isDestroyed?.()) return
    bubbleWindow.webContents?.send?.(ipcChannel, getPublicState())
  }

  const getPetBounds = () => getPetVisibleBounds(getPetWindow(), petViewport)
  const getPetLogDetails = () => getPetAnchorDetails(getPetWindow(), petViewport)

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
    const height = estimateBubbleHeight(getRawState())
    return resolveBubbleBounds({
      petBounds,
      workArea: getWorkAreaForPetBounds(screen, petBounds),
      width: DEFAULT_BUBBLE_WIDTH,
      height
    })
  }

  const syncToPetWindow = () => {
    if (!bubbleWindow || bubbleWindow.isDestroyed?.()) return getPublicState()
    const state = getRawState()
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
    return getPublicState()
  }

  const dragWindowTo = ({ x, y, source = 'pet-bubble-chat-renderer' } = {}) => {
    const state = getRawState()
    if (!state.visible || !bubbleWindow || bubbleWindow.isDestroyed?.()) return getPublicState()
    if (!Number.isFinite(x) || !Number.isFinite(y)) return getPublicState()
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
    return getPublicState()
  }

  const handleWindowMove = () => {
    if (syncingWindowBounds || !bubbleWindow || bubbleWindow.isDestroyed?.()) return
    const movedBounds = normalizePetBounds(bubbleWindow.getBounds?.())
    if (!movedBounds) return
    const state = getRawState()
    const alreadyDetached = state.anchorMode === BUBBLE_ANCHOR_MODE.DETACHED_TEMPORARY
    if (alreadyDetached) {
      setRawState({
        ...state,
        bounds: movedBounds,
        placement: 'detached-temporary',
        hasWindow: hasWindow()
      })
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
        preload: preloadPath,
        contextIsolation: true,
        nodeIntegration: false
      }
    })
    // 气泡窗同样挂着 preload 桥：不锁导航，一次渲染进程注入就能把窗口导到远端页面并接管桥。
    suppressWindowsSystemMenu(bubbleWindow)
    applyNavigationLock(bubbleWindow, entryPath)
    bubbleWindow.setVisibleOnAllWorkspaces?.(true, { visibleOnFullScreen: true })
    bubbleWindow.setAlwaysOnTop?.(true, alwaysOnTopLevel)
    applyHitTestMode(false)
    bubbleWindow.on?.('move', handleWindowMove)
    bubbleWindow.on?.('close', (event) => {
      if (allowClose) return
      event?.preventDefault?.()
      onBeforeWindowClose()
    })
    bubbleWindow.once?.('closed', () => {
      bubbleWindow = null
      appliedHitTestInteractive = null
      onWindowClosed()
    })
    bubbleWindow.once?.('ready-to-show', () => sendStateChanged())
    Promise.resolve(bubbleWindow.loadFile?.(entryPath)).catch((error) => {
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

  return {
    getWindow,
    hasWindow,
    isWindowVisible,
    setAllowClose,
    applyHitTestMode,
    sendStateChanged,
    getPetLogDetails,
    syncToPetWindow,
    dragWindowTo,
    ensureWindow
  }
}

module.exports = {
  createBubbleWindowLifecycle
}
