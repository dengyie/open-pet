const { IPC } = require('../shared/ipc-channels')
const { computeGlobalDesktopGaze } = require('../shared/live2d-speech-visemes')

const sendToWindow = (win, channel, data) => {
  if (!win || win.isDestroyed?.() || win.webContents?.isDestroyed?.()) return
  win.webContents?.send?.(channel, data)
}

const DEFAULT_INTERVAL_MS = 80
const DEFAULT_DELTA_THRESHOLD = 0.025
const DEFAULT_IDLE_NEUTRAL_MS = 4000

const createDesktopGazeTracker = ({
  screen,
  getPetWindow,
  petService,
  petPackService = null,
  getActiveRenderMode = null,
  intervalMs = DEFAULT_INTERVAL_MS,
  deltaThreshold = DEFAULT_DELTA_THRESHOLD,
  idleNeutralMs = DEFAULT_IDLE_NEUTRAL_MS,
  now = () => Date.now(),
  setIntervalFn = setInterval,
  clearIntervalFn = clearInterval
} = {}) => {
  let timerId = null
  let lastCursorX = null
  let lastCursorY = null
  let lastMovedAt = 0
  let lastSentX = 0
  let lastSentY = 0
  let hasSentNonZero = false
  let sentIdleNeutral = true

  const resetTrackingState = () => {
    lastSentX = 0
    lastSentY = 0
    hasSentNonZero = false
    sentIdleNeutral = true
  }

  const isEligibleWindow = (win) => {
    if (!win || win.isDestroyed?.()) return false
    if (win.isVisible?.() === false) return false
    if (win.isMinimized?.() === true) return false
    return true
  }

  const isLive2dActive = () => {
    try {
      const settings = petService?.getSettings?.()
      if (settings?.live2d?.enabled === false) return false
      const activeMode = (
        (typeof getActiveRenderMode === 'function' ? getActiveRenderMode() : '') ||
        petPackService?.getActivePetPack?.()?.manifest?.renderMode ||
        settings?.activePackRenderMode ||
        settings?.petPack?.renderMode ||
        ''
      )
      if (activeMode === 'sprite-atlas') return false
      if (!activeMode && settings?.petPacks?.activePackId === 'legacy-cat') return false
      return Boolean(settings || activeMode)
    } catch (_) {
      return false
    }
  }

  const emitLookAt = (win, x, y) => {
    sendToWindow(win, IPC.PET_PLAY_ACTION, {
      actionId: '',
      lookAt: { x, y },
      source: 'desktop-gaze-tracker'
    })
    lastSentX = x
    lastSentY = y
    hasSentNonZero = Math.abs(x) > 1e-4 || Math.abs(y) > 1e-4
  }

  const tick = () => {
    if (!screen || typeof screen.getCursorScreenPoint !== 'function') return
    const win = getPetWindow?.()
    if (!isEligibleWindow(win)) {
      resetTrackingState()
      return
    }
    if (!isLive2dActive()) {
      resetTrackingState()
      return
    }

    let cursor
    let bounds
    try {
      cursor = screen.getCursorScreenPoint()
      bounds = win.getBounds?.()
    } catch (_) {
      return
    }
    if (!cursor || !Number.isFinite(cursor.x) || !Number.isFinite(cursor.y)) return
    if (!bounds || !Number.isFinite(bounds.x) || !Number.isFinite(bounds.y) || !(bounds.width > 0) || !(bounds.height > 0)) return

    const insideWindow = (
      cursor.x >= bounds.x &&
      cursor.x <= bounds.x + bounds.width &&
      cursor.y >= bounds.y &&
      cursor.y <= bounds.y + bounds.height
    )
    if (insideWindow) {
      // Renderer tracks local pointermove while hovering directly over the pet window;
      // reset lastSent so exiting near the pre-hover position still re-acquires global gaze.
      lastCursorX = cursor.x
      lastCursorY = cursor.y
      lastMovedAt = now()
      resetTrackingState()
      sentIdleNeutral = false
      return
    }

    const currentTime = now()
    if (lastCursorX === null || lastCursorY === null || Math.abs(cursor.x - lastCursorX) >= 1 || Math.abs(cursor.y - lastCursorY) >= 1) {
      lastCursorX = cursor.x
      lastCursorY = cursor.y
      lastMovedAt = currentTime
      sentIdleNeutral = false
    }

    if (idleNeutralMs > 0 && currentTime - lastMovedAt >= idleNeutralMs) {
      if (hasSentNonZero && !sentIdleNeutral) {
        emitLookAt(win, 0, 0)
        sentIdleNeutral = true
      }
      return
    }

    const gaze = computeGlobalDesktopGaze(cursor, bounds)
    if (
      Math.abs(gaze.x - lastSentX) >= deltaThreshold ||
      Math.abs(gaze.y - lastSentY) >= deltaThreshold
    ) {
      emitLookAt(win, gaze.x, gaze.y)
      sentIdleNeutral = !hasSentNonZero
    }
  }

  const start = () => {
    if (timerId != null) return
    resetTrackingState()
    lastMovedAt = now()
    timerId = setIntervalFn(tick, Math.max(16, Number(intervalMs) || DEFAULT_INTERVAL_MS))
    timerId?.unref?.()
  }

  const stop = () => {
    resetTrackingState()
    if (timerId == null) return
    clearIntervalFn(timerId)
    timerId = null
  }

  return {
    start,
    stop,
    tick,
    isRunning: () => timerId != null
  }
}

module.exports = {
  createDesktopGazeTracker
}
