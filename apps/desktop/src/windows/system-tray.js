const path = require('path')
const electron = require('electron')

const bringPetWindowToFront = (petWindow, app) => {
  if (!petWindow || petWindow.isDestroyed?.()) return false
  if (petWindow.isMinimized?.()) petWindow.restore?.()
  if (petWindow.isVisible?.() === false) petWindow.show?.()
  petWindow.moveTop?.()
  petWindow.focus?.()
  app?.focus?.({ steal: true })
  return true
}

const resolveTrayIconPath = (projectRoot) => {
  const root = String(projectRoot || path.resolve(__dirname, '../../../..'))
  const unpackedRoot = root.includes('app.asar') ? root.replace('app.asar', 'app.asar.unpacked') : root
  const candidates = [
    path.join(unpackedRoot, 'build', 'icon.ico'),
    path.join(root, 'build', 'icon.ico'),
    path.join(unpackedRoot, 'build', 'icon.png'),
    path.join(root, 'build', 'icon.png')
  ]
  const fs = require('fs')
  return candidates.find((candidate) => fs.existsSync(candidate)) || candidates[0]
}

const createSystemTray = ({
  platform = process.platform,
  Tray = electron.Tray,
  Menu = electron.Menu,
  nativeImage = electron.nativeImage,
  app = electron.app,
  projectRoot = path.resolve(__dirname, '../../../..'),
  getPetWindow = () => null,
  openControlCenter = () => {},
  openPetChat = () => {},
  resetPetPosition = null,
  onPetVisibilityChanged = null,
  appLogService = null
} = {}) => {
  if (platform !== 'win32' || typeof Tray !== 'function' || typeof Menu?.buildFromTemplate !== 'function') {
    return {
      supported: false,
      active: false,
      dispose: () => {}
    }
  }

  let tray = null
  let disposed = false

  const recordLog = (level, event, message, details = {}) => {
    try {
      appLogService?.record?.({
        scope: 'system-tray',
        level,
        actor: 'system',
        event,
        message,
        details
      })
    } catch (_) {}
  }

  try {
    const iconPath = resolveTrayIconPath(projectRoot)
    const icon = typeof nativeImage?.createFromPath === 'function'
      ? nativeImage.createFromPath(iconPath)
      : iconPath
    tray = new Tray(icon)
    tray.setToolTip?.('OpenPet')
    const contextMenu = Menu.buildFromTemplate([
      {
        label: '显示 / 定位宠物',
        click: () => {
          if (bringPetWindowToFront(getPetWindow(), app)) {
            onPetVisibilityChanged?.(true)
          }
        }
      },
      {
        label: '隐藏 / 恢复桌面宠物',
        click: () => {
          const petWindow = getPetWindow()
          if (!petWindow || petWindow.isDestroyed?.()) return
          if (petWindow.isVisible?.()) {
            petWindow.hide?.()
            onPetVisibilityChanged?.(false)
          } else if (bringPetWindowToFront(petWindow, app)) {
            onPetVisibilityChanged?.(true)
          }
        }
      },
      {
        label: '重置宠物位置',
        click: () => {
          resetPetPosition?.()
          if (bringPetWindowToFront(getPetWindow(), app)) {
            onPetVisibilityChanged?.(true)
          }
        }
      },
      { type: 'separator' },
      {
        label: '打开对话窗口',
        click: () => {
          Promise.resolve(openPetChat({ source: 'system-tray', focus: true })).catch(() => {})
        }
      },
      {
        label: '打开控制中心',
        click: () => {
          openControlCenter()
        }
      },
      { type: 'separator' },
      {
        label: '退出 OpenPet',
        click: () => {
          app?.quit?.()
        }
      }
    ])
    tray.setContextMenu?.(contextMenu)
    tray.on?.('click', () => {
      if (bringPetWindowToFront(getPetWindow(), app)) {
        onPetVisibilityChanged?.(true)
      }
    })
    tray.on?.('double-click', () => {
      openControlCenter()
    })
    recordLog('info', 'system-tray.activated', 'Windows system tray activated', { iconPath })
  } catch (error) {
    recordLog('warn', 'system-tray.failed', error?.message || 'Failed to initialize Windows system tray')
    tray = null
  }

  const dispose = () => {
    if (disposed) return
    disposed = true
    if (!tray) return
    try {
      if (!tray.isDestroyed?.()) tray.destroy?.()
    } catch (_) {}
    tray = null
  }

  return {
    supported: true,
    get active() {
      return Boolean(tray && !disposed && !tray.isDestroyed?.())
    },
    dispose
  }
}

module.exports = {
  createSystemTray,
  resolveTrayIconPath
}
