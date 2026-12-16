const test = require('node:test')
const assert = require('node:assert/strict')

const {
  buildPetContextMenuItems,
  filterManualPetActions
} = require('../../apps/desktop/src/windows/pet-context-menu-model')

const createCallbacks = () => {
  const calls = []
  return {
    calls,
    callbacks: {
      onWalk: () => calls.push(['walk']),
      onAction: (actionId) => calls.push(['action', actionId]),
      onChat: () => calls.push(['chat']),
      onSettings: () => calls.push(['settings']),
      onQuit: () => calls.push(['quit'])
    }
  }
}

test('filterManualPetActions keeps triggerable actions in resource order', () => {
  const actions = filterManualPetActions([
    { id: 'idle', label: '待机', kind: 'idle' },
    { id: 'wave', label: '挥手', kind: 'greeting' },
    { id: 'run', label: '奔跑', kind: 'working' },
    { id: 'review', label: '评审', kind: 'thinking' },
    { id: 'jump', label: '跳跃', kind: 'custom' },
    { id: 'failed', label: '失败', kind: 'failure' }
  ])

  assert.deepEqual(actions.map((action) => action.id), ['wave', 'review', 'jump'])
})

test('buildPetContextMenuItems creates the accepted first-level and action submenu structure', () => {
  const { callbacks } = createCallbacks()
  const items = buildPetContextMenuItems({
    actions: [
      { id: 'idle', label: '待机', kind: 'idle' },
      { id: 'wave', label: '挥手', kind: 'greeting' }
    ],
    canChat: true,
    ...callbacks
  })

  assert.deepEqual(items.map((item) => item.label || item.type), [
    '动作',
    '和宠物聊天',
    'separator',
    '设置',
    'separator',
    '退出'
  ])
  assert.equal(items[0].id, 'actions')
  assert.equal(items[0].type, 'submenu')
  assert.deepEqual(items[0].submenu.map((item) => item.label), ['散步', '挥手'])
  assert.deepEqual(items[0].submenu.map((item) => item.id), ['walk', 'action:wave'])
})

test('buildPetContextMenuItems hides actions when no manual animation is available', () => {
  const { callbacks } = createCallbacks()
  const items = buildPetContextMenuItems({
    actions: [
      { id: 'idle', label: '待机', kind: 'idle' },
      { id: 'run', label: '奔跑', kind: 'working' }
    ],
    canChat: false,
    ...callbacks
  })

  assert.deepEqual(items.map((item) => item.label || item.type), ['设置', 'separator', '退出'])
})

test('buildPetContextMenuItems keeps a submenu for one manual animation and invokes callbacks', () => {
  const { callbacks, calls } = createCallbacks()
  const items = buildPetContextMenuItems({
    actions: [{ id: 'wave', label: '挥手', kind: 'greeting' }],
    canChat: true,
    ...callbacks
  })

  items[0].submenu[0].onSelect()
  items[0].submenu[1].onSelect()
  items[1].onSelect()
  items[3].onSelect()
  items[5].onSelect()

  assert.deepEqual(calls, [
    ['walk'],
    ['action', 'wave'],
    ['chat'],
    ['settings'],
    ['quit']
  ])
})

test('buildPetContextMenuItems inserts expressions submenu for non-empty expressions, caps at 16, and preserves sprite menus when empty', () => {
  const { callbacks, calls } = createCallbacks()
  const emptyExprItems = buildPetContextMenuItems({
    actions: [{ id: 'idle', label: '待机', kind: 'idle' }],
    expressions: [],
    canChat: false,
    ...callbacks
  })
  assert.deepEqual(emptyExprItems.map((item) => item.label || item.type), ['设置', 'separator', '退出'])

  const manyExpressions = Array.from({ length: 20 }, (_, i) => `expr_${i}`)
  const expressionCalls = []
  const items = buildPetContextMenuItems({
    actions: [{ id: 'idle', label: '待机', kind: 'idle' }],
    expressions: ['  ', 'happy', 'happy', ...manyExpressions],
    canChat: true,
    ...callbacks,
    onExpression: (expr) => expressionCalls.push(expr)
  })

  assert.deepEqual(items.map((item) => item.label || item.type), [
    '表情',
    '和宠物聊天',
    'separator',
    '设置',
    'separator',
    '退出'
  ])
  assert.equal(items[0].id, 'expressions')
  assert.equal(items[0].type, 'submenu')
  assert.equal(items[0].submenu.length, 16)
  assert.equal(items[0].submenu[0].id, 'expression:happy')
  assert.equal(items[0].submenu[0].label, 'happy')
  items[0].submenu[0].onSelect()
  items[0].submenu[1].onSelect()
  assert.deepEqual(expressionCalls, ['happy', 'expr_0'])
  assert.deepEqual(calls, [])
})

test('registerPetRuntimeIpc includes Live2D expression switcher only for non-sprite packs and sends IPC.PET_MENU_COMMAND', async () => {
  const { IPC } = require('../../apps/desktop/src/shared/ipc-channels')
  const { registerPetRuntimeIpc } = require('../../apps/desktop/src/ipc/register-pet-runtime-ipc')
  const { buildPetContextMenuItems: realBuildMenu } = require('../../apps/desktop/src/windows/pet-context-menu-model')
  const {
    constrainPetContextMenuSize,
    layoutPetContextMenu,
    measurePetContextMenu
  } = require('../../apps/desktop/src/windows/pet-context-menu-layout')

  const createHarness = (animations) => {
    const handlers = new Map()
    const sent = []
    let capturedMenuRequest = null
    const petWindow = {
      isDestroyed: () => false,
      getBounds: () => ({ x: 500, y: 240, width: 150, height: 150 }),
      webContents: { send: (channel, payload) => sent.push({ channel, payload }) }
    }
    registerPetRuntimeIpc({
      ipcMainService: {
        handle: (channel, fn) => handlers.set(channel, fn),
        on: () => {}
      },
      browserWindowService: { fromWebContents: () => petWindow },
      petService: {
        getAnimations: () => animations,
        getSettings: () => ({ menuPosition: 'above' })
      },
      appService: {},
      screenService: {
        getDisplayMatching: () => ({ workArea: { x: 0, y: 0, width: 1200, height: 800 } })
      },
      getPetWindow: () => petWindow,
      applyPetViewport: () => {},
      clampToWorkArea: (_w, x, y) => ({ x, y }),
      getMovementState: () => null,
      createSettingsWindow: () => {},
      petMovementPolicy: null,
      persistCanonicalSettings: null,
      petChatWindowService: null,
      petBubbleChatWindowService: null,
      buildPetContextMenuItems: realBuildMenu,
      constrainPetContextMenuSize,
      layoutPetContextMenu,
      measurePetContextMenu,
      showContextMenuWindow: (req) => { capturedMenuRequest = req },
      createPetRendererSettings: (s) => s,
      recordAppLog: () => {},
      requestAppQuit: () => {},
      sanitizeDetails: (d) => d,
      sendToPetWindow: (getWin, channel, payload) => getWin()?.webContents?.send(channel, payload)
    })
    return {
      sent,
      openMenu: () => handlers.get(IPC.PET_SHOW_CONTEXT_MENU)({ sender: petWindow.webContents }, { x: 50, y: 50 }),
      getMenuRequest: () => capturedMenuRequest
    }
  }

  // Non-sprite Live2D pack with model.expressions + action.expression
  const live2dHarness = createHarness({
    renderMode: 'live2d-cubism',
    model: { expressions: ['Smile', 'Blush'] },
    actions: [
      { id: 'idle', label: 'Idle', kind: 'idle' },
      { id: 'wave', label: 'Wave', kind: 'greeting', expression: 'Happy' }
    ]
  })
  await live2dHarness.openMenu()
  const req = live2dHarness.getMenuRequest()
  const exprMenu = req.items.find((item) => item.id === 'expressions')
  assert.ok(exprMenu)
  assert.equal(exprMenu.label, '表情')
  assert.deepEqual(exprMenu.submenu.map((item) => item.label), ['Smile', 'Blush', 'Happy'])
  exprMenu.submenu[1].onSelect()
  assert.deepEqual(live2dHarness.sent, [{
    channel: IPC.PET_MENU_COMMAND,
    payload: { command: 'expression', expression: 'Blush' }
  }])

  // Sprite pack ignores expressions even if present on actions/model
  const spriteHarness = createHarness({
    renderMode: 'sprite-atlas',
    model: { expressions: ['Smile'] },
    actions: [{ id: 'wave', label: 'Wave', kind: 'greeting', expression: 'Happy' }]
  })
  await spriteHarness.openMenu()
  assert.equal(spriteHarness.getMenuRequest().items.some((item) => item.id === 'expressions'), false)
})
