/**
 * 窗口管理模块 —— 宠物窗口和设置窗口的创建与缩放。
 */
const path = require('path')
const electron = require('electron')
const { fileURLToPath } = require('url')

const projectRoot = path.resolve(__dirname, '../../../..')
const PET_ENTRY_PATH = path.join(projectRoot, 'apps', 'desktop', 'index.html')
const CONTROL_CENTER_ENTRY_PATH = path.join(projectRoot, 'dist', 'control-center', 'index.html')
const BASE_WIDTH = 300
const BASE_HEIGHT = 300
const PET_BASE_SCALE = 0.5
const CONTROL_CENTER_WIDTH = 900
const CONTROL_CENTER_HEIGHT = 640
const RESIZE_ANCHOR = Symbol('openpet.resizeAnchor')
const PET_VIEWPORT = Symbol('openpet.viewport')
const PET_SCREEN = Symbol('openpet.screen')

const toFiniteNumber = (value, fallback) => (
  Number.isFinite(Number(value)) ? Number(value) : fallback
)

const escapeHtml = (value) => String(value ?? '')
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')
  .replace(/'/g, '&#39;')

const isValidWindowSize = (bounds) => (
  Number.isFinite(bounds?.width) && Number.isFinite(bounds?.height) && bounds.width > 0 && bounds.height > 0
)

const normalizeViewportSize = (viewport = {}) => {
  const scale = Math.max(toFiniteNumber(viewport.scale, 1), Number.EPSILON)
  const padding = Math.max(0, Math.round(toFiniteNumber(viewport.padding, 0)))
  const topInset = Math.max(0, Math.round(toFiniteNumber(viewport.topInset, 0)))
  const sourceWidth = toFiniteNumber(viewport.width, BASE_WIDTH)
  const sourceHeight = toFiniteNumber(viewport.height, BASE_HEIGHT)
  return {
    width: Math.max(1, Math.round((sourceWidth + padding * 2) * scale)),
    height: Math.max(1, Math.round((sourceHeight + padding * 2) * scale) + topInset)
  }
}

const boundsEqual = (left, right) => (
  left?.x === right?.x &&
  left?.y === right?.y &&
  left?.width === right?.width &&
  left?.height === right?.height
)

const getResizeAnchor = (petWindow, bounds) => {
  const existing = petWindow[RESIZE_ANCHOR]
  if (existing && boundsEqual(bounds, existing.lastAppliedBounds)) return existing
  return {
    centerX: bounds.x + bounds.width / 2,
    bottomY: bounds.y + bounds.height,
    lastAppliedBounds: bounds
  }
}

const clampWindowBounds = ({ x, y, width, height }, workArea) => {
  width = Math.min(width, workArea.width)
  height = Math.min(height, workArea.height)
  return {
    x: Math.min(Math.max(Math.round(x), workArea.x), workArea.x + workArea.width - width),
    y: Math.min(Math.max(Math.round(y), workArea.y), workArea.y + workArea.height - height),
    width,
    height
  }
}

const getHomePlacement = (screen, homeAnchor, width, height) => {
  const anchor = { centerX: homeAnchor.x, bottomY: homeAnchor.y }
  const display = screen.getAllDisplays().find(({ id }) => String(id) === String(homeAnchor.displayId))
    || screen.getDisplayNearestPoint({ x: homeAnchor.x, y: homeAnchor.y })
    || screen.getPrimaryDisplay()
  const bounds = clampWindowBounds({
    x: anchor.centerX - width / 2,
    y: anchor.bottomY - height,
    width,
    height
  }, display.workArea)
  return { bounds, anchor: { ...anchor, lastAppliedBounds: bounds } }
}

const getPetPlacement = (screen, homeAnchor, width = BASE_WIDTH, height = BASE_HEIGHT) => {
  if (homeAnchor) return getHomePlacement(screen, homeAnchor, width, height)
  const { workArea } = screen.getPrimaryDisplay()
  const bounds = clampWindowBounds({
    x: workArea.x + workArea.width - width - 40,
    y: workArea.y + workArea.height - height - 40,
    width,
    height
  }, workArea)
  return { bounds }
}

const restorePetPlacement = (petWindow, homeAnchor) => {
  if (!petWindow || petWindow.isDestroyed()) return
  const { width, height } = petWindow.getBounds()
  const { bounds, anchor } = getPetPlacement(petWindow[PET_SCREEN], homeAnchor, width, height)
  petWindow[RESIZE_ANCHOR] = anchor
  petWindow.setBounds(bounds)
}

const resizeWindowAroundBottomCenter = (petWindow, targetWidth, targetHeight) => {
  const bounds = petWindow.getBounds()
  const validSize = isValidWindowSize(bounds)
  let currentBounds = bounds
  if (!validSize) {
    const [fallbackX, fallbackY] = typeof petWindow.getPosition === 'function' ? petWindow.getPosition() : [0, 0]
    currentBounds = {
      x: toFiniteNumber(bounds?.x, fallbackX),
      y: toFiniteNumber(bounds?.y, fallbackY),
      width: targetWidth,
      height: targetHeight
    }
  }
  const screen = petWindow[PET_SCREEN] || electron.screen
  const { workArea } = screen.getDisplayMatching(currentBounds)
  const anchor = getResizeAnchor(petWindow, currentBounds)
  const nextBounds = clampWindowBounds({
    x: anchor.centerX - targetWidth / 2,
    y: anchor.bottomY - targetHeight,
    width: targetWidth,
    height: targetHeight
  }, workArea)
  if (boundsEqual(bounds, nextBounds)) return
  petWindow[RESIZE_ANCHOR] = { ...anchor, lastAppliedBounds: nextBounds }
  if (validSize && typeof petWindow.setContentBounds === 'function') {
    petWindow.setContentBounds(nextBounds)
  } else {
    petWindow.setBounds(nextBounds)
  }
}

const applyWindowScale = (petWindow, scale) => {
  if (!petWindow || petWindow.isDestroyed()) return
  const safeScale = Math.max(toFiniteNumber(scale, 1) * PET_BASE_SCALE, Number.EPSILON)
  if (petWindow[PET_VIEWPORT]) {
    applyPetViewport(petWindow, { ...petWindow[PET_VIEWPORT], scale: safeScale })
    return
  }
  const targetWidth = Math.max(1, Math.round(BASE_WIDTH * safeScale))
  const targetHeight = Math.max(1, Math.round(BASE_HEIGHT * safeScale))
  resizeWindowAroundBottomCenter(petWindow, targetWidth, targetHeight)
}

const applyPetViewport = (petWindow, viewport) => {
  if (!petWindow || petWindow.isDestroyed()) return
  const { width, height } = normalizeViewportSize(viewport)
  petWindow[PET_VIEWPORT] = {
    ...viewport,
    topInset: Math.max(0, Math.round(toFiniteNumber(viewport?.topInset, 0)))
  }
  resizeWindowAroundBottomCenter(petWindow, width, height)
}

const loadPetWindow = (petWindow) => petWindow.loadFile(PET_ENTRY_PATH)

const bringWindowToFront = (win, app = electron.app) => {
  if (!win || win.isDestroyed?.()) return
  if (win.isMinimized?.()) win.restore?.()
  if (win.isVisible?.() === false) win.show?.()
  win.moveTop?.()
  win.focus?.()
  app?.focus?.({ steal: true })
}

// Lock a window to its bundled local content. Renderer XSS or a stray link must
// not be able to navigate the window to remote content — that would hand the
// attacker the preload bridge (plugin management, local HTTP token, secrets UI).
// Only the window's configured entry document is allowed; trusting the whole
// file: scheme would let attacker-controlled local HTML inherit the preload
// bridge. Query and hash changes on the same document remain allowed.
//
// data: is deliberately NOT allowed. The build-missing fallbacks do load
// data:text/html, but always via main-process loadURL, which never emits
// will-navigate — so blocking the scheme here costs nothing and stops a
// renderer from navigating itself into an attacker-authored document that
// would still carry this window's preload bridge.
const normalizeNavigationFilePath = (value, { url = false } = {}) => {
  if (!value) return ''
  try {
    const filePath = url ? fileURLToPath(new URL(value)) : path.resolve(String(value || ''))
    const normalized = path.normalize(filePath)
    return process.platform === 'win32' ? normalized.toLowerCase() : normalized
  } catch (_) {
    return ''
  }
}

const applyNavigationLock = (win, allowedEntryPath) => {
  const contents = win?.webContents
  if (!contents || typeof contents.on !== 'function') return win
  const allowedFilePath = normalizeNavigationFilePath(allowedEntryPath)
  const isAllowedTarget = (rawUrl) => {
    try {
      const target = new URL(rawUrl)
      return target.protocol === 'file:' &&
        Boolean(allowedFilePath) &&
        normalizeNavigationFilePath(target, { url: true }) === allowedFilePath
    } catch (_) {
      return false
    }
  }
  contents.on('will-navigate', (event, url) => {
    if (!isAllowedTarget(url)) event.preventDefault()
  })
  if (typeof contents.setWindowOpenHandler === 'function') {
    contents.setWindowOpenHandler(() => ({ action: 'deny' }))
  }
  contents.on('will-attach-webview', (event) => event.preventDefault())
  return win
}

const WM_INITMENU = 0x0116

const suppressWindowsSystemMenu = (win, platform = process.platform) => {
  if (platform !== 'win32' || typeof win?.hookWindowMessage !== 'function') return win
  win.hookWindowMessage(WM_INITMENU, () => {
    win.setEnabled?.(false)
    win.setEnabled?.(true)
  })
  return win
}

const createWindow = ({ load = true, BrowserWindow = electron.BrowserWindow, screen = electron.screen, homeAnchor } = {}) => {
  const placement = getPetPlacement(screen, homeAnchor)
  const petWindow = new BrowserWindow({
    ...placement.bounds,
    frame: false,
    transparent: true,
    resizable: false,
    maximizable: false,
    minimizable: false,
    fullscreenable: false,
    hasShadow: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    backgroundColor: '#00000000',
    webPreferences: {
      preload: path.join(projectRoot, 'apps', 'desktop', 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  })

  petWindow[PET_SCREEN] = screen
  petWindow[RESIZE_ANCHOR] = placement.anchor
  petWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
  suppressWindowsSystemMenu(petWindow)
  applyNavigationLock(petWindow, PET_ENTRY_PATH)
  if (load) loadPetWindow(petWindow)

  return petWindow
}

const createSettingsWindow = (petWindow, { BrowserWindow = electron.BrowserWindow, screen = electron.screen, app = electron.app } = {}) => {
  if (petWindow?.settingsWindow && !petWindow.settingsWindow.isDestroyed?.()) {
    bringWindowToFront(petWindow.settingsWindow, app)
    return petWindow.settingsWindow
  }

  const settingsWindow = new BrowserWindow({
    width: CONTROL_CENTER_WIDTH,
    height: CONTROL_CENTER_HEIGHT,
    minWidth: 760,
    minHeight: 560,
    resizable: true,
    frame: true,
    transparent: false,
    alwaysOnTop: false,
    backgroundColor: '#f5f5f5',
    hasShadow: true,
    ...(process.platform === 'win32' ? {
      icon: path.join(projectRoot, 'build', 'icon.ico'),
      autoHideMenuBar: true
    } : {}),
    title: 'OpenPet Control Center',
    webPreferences: {
      preload: path.join(projectRoot, 'apps', 'desktop', 'control-center-preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  })
  if (process.platform === 'win32') {
    settingsWindow.setMenuBarVisibility?.(false)
    settingsWindow.removeMenu?.()
  }

  const hasPetWindow = Boolean(petWindow && !petWindow.isDestroyed?.())
  const petBounds = hasPetWindow && typeof petWindow.getBounds === 'function' ? petWindow.getBounds() : null
  const [petX, petY] = hasPetWindow && typeof petWindow.getPosition === 'function'
    ? petWindow.getPosition()
    : [petBounds?.x ?? 0, petBounds?.y ?? 0]
  const display = petBounds && typeof screen?.getDisplayMatching === 'function'
    ? screen.getDisplayMatching(petBounds)
    : screen?.getPrimaryDisplay?.()
  const workArea = display?.workArea || { x: 0, y: 0, width: 1440, height: 900 }
  let settingsX = petBounds
    ? petX + petBounds.width + 12
    : workArea.x + Math.round((workArea.width - CONTROL_CENTER_WIDTH) / 2)
  if (petBounds && settingsX + CONTROL_CENTER_WIDTH > workArea.x + workArea.width) {
    settingsX = petX - CONTROL_CENTER_WIDTH - 12
  }
  const maxSettingsX = Math.max(workArea.x, workArea.x + workArea.width - CONTROL_CENTER_WIDTH)
  settingsX = Math.min(Math.max(settingsX, workArea.x), maxSettingsX)
  const maxSettingsY = Math.max(workArea.y, workArea.y + workArea.height - CONTROL_CENTER_HEIGHT)
  const settingsY = Math.min(
    Math.max(petBounds ? petY : workArea.y + Math.round((workArea.height - CONTROL_CENTER_HEIGHT) / 2), workArea.y),
    maxSettingsY
  )
  settingsWindow.setPosition(Math.round(settingsX), Math.round(settingsY))
  applyNavigationLock(settingsWindow, CONTROL_CENTER_ENTRY_PATH)
  settingsWindow.once?.('ready-to-show', () => {
    if (!settingsWindow.isDestroyed?.()) bringWindowToFront(settingsWindow, app)
  })
  settingsWindow.loadFile(CONTROL_CENTER_ENTRY_PATH).catch((error) => {
    settingsWindow.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(`<!doctype html><title>OpenPet Control Center</title><body style="font-family: system-ui; padding: 24px;"><h1>Control Center build missing</h1><p>${escapeHtml(error?.message || 'Unknown error')}</p></body>`)}`)
  })

  if (petWindow && !petWindow.isDestroyed?.()) petWindow.settingsWindow = settingsWindow
  return settingsWindow
}

module.exports = { BASE_WIDTH, BASE_HEIGHT, PET_BASE_SCALE, PET_VIEWPORT, applyPetViewport, applyWindowScale, applyNavigationLock, createWindow, createSettingsWindow, loadPetWindow, restorePetPlacement, suppressWindowsSystemMenu }
