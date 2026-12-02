const test = require('node:test')
const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const path = require('node:path')

const { createSystemTray } = require('../../apps/desktop/src/windows/system-tray')

test('system tray skips non-Windows platforms cleanly', () => {
  const tray = createSystemTray({ platform: 'darwin' })
  assert.equal(tray.supported, false)
  assert.equal(tray.active, false)
  assert.doesNotThrow(() => tray.dispose())
})

test('system tray registers Windows notification icon, menu actions, and idempotent disposal', async () => {
  let menuTemplate = null
  let createdTray = null
  let controlCenterOpened = 0
  let chatOpened = 0
  let quitCalled = 0
  let petShown = 0
  let petFocused = 0

  class FakeTray extends EventEmitter {
    constructor(icon) {
      super()
      this.icon = icon
      this.tooltip = ''
      this.menu = null
      this.destroyed = false
      createdTray = this
    }
    setToolTip(value) { this.tooltip = value }
    setContextMenu(menu) { this.menu = menu }
    isDestroyed() { return this.destroyed }
    destroy() { this.destroyed = true }
  }

  const petWindow = {
    isDestroyed: () => false,
    isMinimized: () => true,
    restore: () => { petShown += 1 },
    isVisible: () => false,
    show: () => { petShown += 1 },
    moveTop: () => {},
    focus: () => { petFocused += 1 }
  }

  const tray = createSystemTray({
    platform: 'win32',
    Tray: FakeTray,
    Menu: {
      buildFromTemplate: (template) => {
        menuTemplate = template
        return { items: template }
      }
    },
    nativeImage: {
      createFromPath: (iconPath) => ({ iconPath })
    },
    app: {
      focus: () => {},
      quit: () => { quitCalled += 1 }
    },
    projectRoot: path.resolve(__dirname, '../..'),
    getPetWindow: () => petWindow,
    openControlCenter: () => { controlCenterOpened += 1 },
    openPetChat: async () => { chatOpened += 1 }
  })

  assert.equal(tray.supported, true)
  assert.equal(tray.active, true)
  assert.equal(createdTray.tooltip, 'OpenPet')
  assert.ok(String(createdTray.icon.iconPath).endsWith(path.join('build', 'icon.ico')))
  assert.equal(Array.isArray(menuTemplate), true)

  createdTray.emit('click')
  assert.equal(petShown, 2)
  assert.equal(petFocused, 1)

  createdTray.emit('double-click')
  assert.equal(controlCenterOpened, 1)

  await menuTemplate[1].click()
  menuTemplate[2].click()
  menuTemplate[4].click()
  assert.equal(chatOpened, 1)
  assert.equal(controlCenterOpened, 2)
  assert.equal(quitCalled, 1)

  tray.dispose()
  tray.dispose()
  assert.equal(tray.active, false)
  assert.equal(createdTray.destroyed, true)
})
