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

  let petVisible = false
  let petHidden = 0
  let positionReset = 0
  const visibilityChanges = []

  const petWindow = {
    isDestroyed: () => false,
    isMinimized: () => true,
    restore: () => { petShown += 1 },
    isVisible: () => petVisible,
    show: () => { petShown += 1; petVisible = true },
    hide: () => { petHidden += 1; petVisible = false },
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
    openPetChat: async () => { chatOpened += 1 },
    resetPetPosition: () => { positionReset += 1 },
    onPetVisibilityChanged: (visible) => { visibilityChanges.push(visible) }
  })

  assert.equal(tray.supported, true)
  assert.equal(tray.active, true)
  assert.equal(createdTray.tooltip, 'OpenPet')
  assert.ok(String(createdTray.icon.iconPath).endsWith(path.join('build', 'icon.ico')))
  assert.equal(Array.isArray(menuTemplate), true)

  createdTray.emit('click')
  assert.equal(petShown, 2)
  assert.equal(petFocused, 1)
  assert.equal(petVisible, true)
  assert.deepEqual(visibilityChanges, [true])

  createdTray.emit('double-click')
  assert.equal(controlCenterOpened, 1)

  const findItem = (label) => menuTemplate.find((entry) => entry.label === label)
  findItem('隐藏 / 恢复桌面宠物').click()
  assert.equal(petHidden, 1)
  assert.equal(petVisible, false)
  assert.equal(visibilityChanges.at(-1), false)

  findItem('隐藏 / 恢复桌面宠物').click()
  assert.equal(petVisible, true)
  assert.equal(visibilityChanges.at(-1), true)

  findItem('重置宠物位置').click()
  assert.equal(positionReset, 1)

  await findItem('打开对话窗口').click()
  findItem('打开控制中心').click()
  findItem('退出 OpenPet').click()
  assert.equal(chatOpened, 1)
  assert.equal(controlCenterOpened, 2)
  assert.equal(quitCalled, 1)

  tray.dispose()
  tray.dispose()
  assert.equal(tray.active, false)
  assert.equal(createdTray.destroyed, true)
})
