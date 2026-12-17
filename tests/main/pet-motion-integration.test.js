const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')

const { IPC } = require('../../apps/desktop/src/shared/ipc-channels')
const { createPetService, sanitizePetActionPreviewOptions } = require('../../apps/desktop/src/services/pet-service')
const { registerPetRuntimeIpc } = require('../../apps/desktop/src/ipc/register-pet-runtime-ipc')
const { createPetStageController } = require('../../apps/desktop/src/stage/pet-stage-controller')
const { createActionMotionController, resolveMotion, jumpHeightAt } = require('../../apps/desktop/src/shared/pet-action-motion')

const createIpcMainStub = () => {
  const handlers = new Map()
  const listeners = new Map()
  return {
    handlers,
    listeners,
    handle(channel, handler) { handlers.set(channel, handler) },
    on(channel, handler) { listeners.set(channel, handler) }
  }
}

test('registerPetRuntimeIpc and petService sanitize live preview payloads with zero unknown errors and clamping', async () => {
  const ipcMain = createIpcMainStub()
  const emittedActions = []
  const petService = createPetService({
    eventBus: {
      emit: (eventName, payload) => {
        if (eventName === 'pet:action') emittedActions.push(payload)
      }
    },
    settingsService: { get: () => ({ petBehavior: {} }) },
    actionService: {
      getConfig: () => ({ actions: [{ id: 'jumping' }] }),
      getAction: (id) => (id === 'jumping' ? { id: 'jumping' } : null)
    }
  })

  registerPetRuntimeIpc({
    ipcMainService: ipcMain,
    browserWindowService: { fromWebContents: () => null },
    petService,
    appService: {},
    screenService: { getDisplayMatching: () => ({ workArea: { x: 0, y: 0, width: 800, height: 600 } }) },
    getPetWindow: () => null,
    applyPetViewport: () => {},
    clampToWorkArea: (_w, x, y) => ({ x, y }),
    getMovementState: () => ({}),
    petMovementPolicy: null,
    persistCanonicalSettings: null,
    petChatWindowService: null,
    petBubbleChatWindowService: null,
    buildPetContextMenuItems: () => [],
    constrainPetContextMenuSize: (s) => s,
    layoutPetContextMenu: () => ({}),
    measurePetContextMenu: () => ({ width: 10, height: 10 }),
    showContextMenuWindow: () => {},
    createPetRendererSettings: (s) => s,
    recordAppLog: () => {},
    requestAppQuit: () => {},
    sanitizeDetails: (d) => d,
    sendToPetWindow: () => {}
  })

  const handler = ipcMain.handlers.get(IPC.PET_PLAY_ACTION)
  assert.equal(typeof handler, 'function')

  // 1) Preview-only payload with empty actionId and out-of-range fields (even without idle action)
  const manyOverrides = Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`Param_${i}`, i * 0.5]))
  manyOverrides.BadNan = Number.NaN
  manyOverrides.BadStr = 'nope'

  const previewRes = await handler(null, {
    actionId: '',
    expression: 'happy',
    lookAt: { x: 4.5, y: -9 },
    facing: -8,
    physicsImpulse: { x: -120, y: 75 },
    motionState: { landingImpact: 3, petting: -1, rogueField: 999 },
    parameterOverrides: manyOverrides,
    resetOverrides: true,
    runtimeOptions: { autoBlink: false, physicsEnabled: true, autonomousMicroLife: false, injected: 'bad' },
    unexpectedProp: 'should-be-stripped'
  })

  assert.equal(previewRes.ok, true)
  assert.equal(previewRes.actionId, '')
  assert.equal(previewRes.source, 'control-center:create-preview')
  assert.equal(previewRes.expression, 'happy')
  assert.deepEqual(previewRes.lookAt, { x: 1, y: -1 })
  assert.equal(previewRes.facing, -1)
  assert.deepEqual(previewRes.physicsImpulse, { x: -30, y: 30 })
  assert.deepEqual(previewRes.motionState, { landingImpact: 1, petting: 0 })
  assert.equal(previewRes.resetOverrides, true)
  assert.deepEqual(previewRes.runtimeOptions, { autoBlink: false, physicsEnabled: true, autonomousMicroLife: false })
  assert.equal(Object.keys(previewRes.parameterOverrides).length, 32)
  assert.equal(previewRes.unexpectedProp, undefined)

  // 2) Immediate second manual preview dispatches immediately without queue blockage
  const secondRes = await handler(null, {
    actionId: 'jumping',
    facing: 5,
    lookAt: { x: -0.25, y: 0.5 }
  })
  assert.equal(secondRes.ok, true)
  assert.equal(secondRes.actionId, 'jumping')
  assert.equal(secondRes.facing, 1)
  assert.deepEqual(secondRes.lookAt, { x: -0.25, y: 0.5 })
  assert.equal(emittedActions.length, 2)
  assert.equal(emittedActions[0].source, 'control-center:create-preview')
  assert.equal(emittedActions[1].actionId, 'jumping')

  // 3) Empty actionId with no valid preview fields preserves Unknown action error when idle is missing
  assert.throws(
    () => petService.playAction({ actionId: '', lookAt: { x: 'bad', y: 0 }, facing: 0, source: 'test' }),
    /Unknown action/
  )

  // 4) Pure sanitization helper handles prototype keys and non-finite inputs safely
  const sanitized = sanitizePetActionPreviewOptions({
    parameterOverrides: { __proto__: 1, constructor: 2, ParamAngleX: 12, Empty: '' },
    motionState: { landingImpact: null, petting: 0.45 }
  })
  assert.deepEqual(Object.keys(sanitized.parameterOverrides), ['ParamAngleX'])
  assert.deepEqual(sanitized.motionState, { petting: 0.45 })
})

test('control-center-preload playPetAction forwards actionId and options on existing IPC.PET_PLAY_ACTION', () => {
  const preloadSrc = fs.readFileSync(path.join(__dirname, '../../apps/desktop/control-center-preload.js'), 'utf8')
  const invoked = []
  let exposed = null
  const context = {
    require: (id) => {
      assert.equal(id, 'electron')
      return {
        contextBridge: { exposeInMainWorld: (name, api) => { if (name === 'controlCenterAPI') exposed = api } },
        ipcRenderer: {
          invoke: (channel, payload) => { invoked.push({ channel, payload }); return Promise.resolve({ ok: true }) },
          send() {},
          on() {}
        }
      }
    }
  }
  vm.runInNewContext(preloadSrc, context, { filename: 'control-center-preload.js' })
  exposed.playPetAction('', { lookAt: { x: 0.5, y: -0.3 }, facing: -1 })
  assert.deepEqual(JSON.parse(JSON.stringify(invoked[0])), {
    channel: IPC.PET_PLAY_ACTION,
    payload: { lookAt: { x: 0.5, y: -0.3 }, facing: -1, actionId: '' }
  })
})

const createRendererMotionHarness = async ({
  actions,
  hitResult = { hit: true, areaId: 'Head', partId: 'head' },
  movementState = { atRight: true }
} = {}) => {
  const rendererSrc = fs.readFileSync(path.join(__dirname, '../../apps/desktop/renderer.js'), 'utf8')
  const stageCalls = {
    actions: [],
    expressions: [],
    facings: [],
    motionStates: [],
    lookAts: [],
    physicsImpulses: [],
    parameterOverrides: [],
    clearOverridesCount: 0,
    runtimeOptions: []
  }
  let clock = 1000
  let nextTimerId = 1
  const timers = new Map()
  const intervals = []
  const moves = []
  let nextHitX = false
  const position = { x: 200, y: 300 }
  const elements = {}
  const style = () => ({ setProperty() {} })
  for (const id of ['pet', 'cat', 'pet-stage-canvas', 'bubble', 'custom-cursor-overlay']) {
    elements[id] = {
      style: style(),
      classList: { add() {}, remove() {}, contains() { return false } },
      listeners: {},
      addEventListener(name, cb) { (this.listeners[name] ||= []).push(cb) },
      setPointerCapture() {},
      releasePointerCapture() {},
      hasPointerCapture() { return false }
    }
  }

  let currentHit = hitResult
  const apiCallbacks = {}
  const adapterStub = {
    load: async () => ({ ok: true }),
    resize() {},
    setAction: (id, opts) => { stageCalls.actions.push({ id, opts }); return true },
    setExpression: (expr) => stageCalls.expressions.push(expr),
    setFacing: (dir) => stageCalls.facings.push(dir),
    setMotionState: (ms) => stageCalls.motionStates.push(ms),
    setLookAt: (x, y) => stageCalls.lookAts.push([x, y]),
    setLipSync() {},
    setPhysicsImpulse: (vx, vy) => stageCalls.physicsImpulses.push([vx, vy]),
    setParameterOverride: (k, v) => { stageCalls.parameterOverrides.push([k, v]); return true },
    clearParameterOverrides: () => { stageCalls.clearOverridesCount += 1; return true },
    setRuntimeOptions: (opts) => { stageCalls.runtimeOptions.push(opts); return opts },
    hitTest: () => currentHit,
    getState: () => ({ loaded: true }),
    dispose() {}
  }

  const stageController = createPetStageController({
    canvas: { width: 256, height: 256, style: {}, getContext: () => null },
    catEl: elements.cat,
    openRigStageFactory: () => adapterStub,
    cubismStageFactory: () => adapterStub
  })

  const DateProxy = class extends Date {
    static now() { return clock }
  }

  const context = {
    console,
    Date: DateProxy,
    Math: Object.create(Math, { random: { value: () => 0.9, writable: true, configurable: true } }),
    document: {
      documentElement: { style: style() },
      body: { style: style() },
      hasFocus: () => true,
      getElementById: (id) => elements[id] || null
    },
    window: {
      Image: class { set src(_v) {} },
      innerWidth: 256,
      innerHeight: 256,
      clearTimeout: (id) => { timers.delete(id) },
      setTimeout: (cb, delay) => {
        const id = nextTimerId++
        timers.set(id, { id, cb, delay })
        return id
      },
      clearInterval: (id) => { const item = intervals[id - 1]; if (item) item.cleared = true },
      setInterval: (cb, delay) => { intervals.push({ cb, delay, cleared: false }); return intervals.length },
      addEventListener() {},
      OpenPetActionMotion: {
        createActionMotionController: (opts) => createActionMotionController({ ...opts, now: () => clock }),
        resolveMotion,
        jumpHeightAt
      },
      OpenPetPetStage: {
        createPetStageController: () => stageController
      },
      petAPI: {
        getAnimations: async () => ({
          renderMode: 'skeleton-spine',
          defaultAction: 'idle',
          clickAction: 'waving',
          actions: actions || [
            { id: 'idle', label: 'Idle', loop: true, clipId: 'idle' },
            { id: 'walking', label: 'Walking', loop: true, clipId: 'walking', motion: { type: 'walk', speed: 85 } },
            { id: 'jumping', label: 'Jumping', loop: false, clipId: 'jumping', durationMs: 1000, motion: { type: 'jump', height: 60 } },
            { id: 'petted', label: 'Petted', loop: false, clipId: 'petted' }
          ],
          model: { entryUrl: 'file:///rig.json', canvasWidth: 256, canvasHeight: 256 }
        }),
        getBounds: async () => ({ ...position, width: 256, height: 256 }),
        getMovementState: async () => movementState,
        moveBy: async (delta) => {
          moves.push(delta)
          position.x += delta.x
          position.y += delta.y
          const hitX = nextHitX
          nextHitX = false
          return { ...position, hitX }
        },
        setPosition(pt) { position.x = pt.x; position.y = pt.y },
        dragEnded() {},
        setViewport() {},
        setMousePassthrough() {},
        recordAppLog() {},
        onSettingsChanged() {},
        onPetSay() {},
        onPetAction: (cb) => { apiCallbacks.action = cb },
        onAnimationsChanged() {},
        onPetMenuCommand: (cb) => { apiCallbacks.menuCommand = cb }
      }
    }
  }
  context.window.document = context.document
  context.globalThis = context
  vm.runInNewContext(rendererSrc, context, { filename: 'renderer.js' })
  await new Promise((resolve) => setImmediate(resolve))

  const runTimersByDelay = async (delay, targetClock) => {
    if (targetClock !== undefined) clock = targetClock
    const matching = [...timers.values()].filter((t) => t.delay === delay)
    for (const t of matching) {
      timers.delete(t.id)
      await t.cb()
    }
  }

  return {
    context,
    elements,
    stageCalls,
    apiCallbacks,
    timers,
    intervals,
    moves,
    position,
    setClock: (v) => { clock = v },
    setHit: (hit) => { currentHit = hit },
    triggerHitX: () => { nextHitX = true },
    runTimersByDelay
  }
}

test('renderer wires ActionMotionController walk/jump onTick and non-sprite toggleWalk into PetStageController', async () => {
  const h = await createRendererMotionHarness()

  // 1) Action-driven walk with wall bounce & stop settling
  h.apiCallbacks.action({ actionId: 'walking' })
  await new Promise((resolve) => setImmediate(resolve))
  await h.runTimersByDelay(33, 1100)
  assert.equal(h.stageCalls.facings.at(-1), 1)
  assert.equal(h.stageCalls.motionStates.at(-1).moving, true)
  assert.equal(h.stageCalls.motionStates.at(-1).velocityX, 85 * 0.5)

  h.triggerHitX()
  await h.runTimersByDelay(33, 1200)
  assert.equal(h.stageCalls.facings.at(-1), -1)
  assert.equal(vm.runInNewContext('state.action', h.context), 'walking')

  // 2) Jump durationMs + landed spring & impulse
  h.apiCallbacks.action({ actionId: 'jumping' })
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(h.stageCalls.motionStates.at(-1).airborne, true)
  await h.runTimersByDelay(33, 1500)
  assert.ok(h.position.y < 300)
  await h.runTimersByDelay(33, 2200)
  assert.equal(h.position.y, 300)
  assert.equal(h.stageCalls.motionStates.at(-1).airborne, false)
  assert.equal(h.stageCalls.motionStates.at(-1).landingImpact, 0.75)
  assert.deepEqual(h.stageCalls.physicsImpulses.at(-1), [0, 22])

  // 3) Menu toggleWalk in non-sprite mode without .sprite and starting at walkDirection=-1
  h.apiCallbacks.menuCommand({ command: 'walk' })
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(h.stageCalls.facings.at(-1), -1)
  assert.equal(vm.runInNewContext('state.action', h.context), 'walking')
  await h.intervals.find((i) => !i.cleared).cb()
  assert.equal(h.stageCalls.motionStates.at(-1).moving, true)
  assert.equal(h.stageCalls.motionStates.at(-1).velocityX, -50)

  h.triggerHitX()
  await h.intervals.find((i) => !i.cleared).cb()
  assert.equal(h.stageCalls.facings.at(-1), 1)
  assert.equal(vm.runInNewContext('state.action', h.context), 'walking')

  h.apiCallbacks.menuCommand({ command: 'walk' })
  assert.deepEqual(JSON.parse(JSON.stringify(h.stageCalls.motionStates.at(-1))), { moving: false, velocityX: 0, velocityY: 0 })
})

test('renderer wires drag-dangle velocity, landing spring impact, head-petting reversals, and live preview dispatch', async () => {
  const h = await createRendererMotionHarness()

  // 1) Drag dangle velocity & release landing spring
  await h.elements.pet.listeners.pointerdown[0]({ button: 0, pointerId: 11, clientX: 100, clientY: 100, screenX: 200, screenY: 200 })
  await new Promise((resolve) => setImmediate(resolve))
  h.setClock(1050)
  h.elements.pet.listeners.pointermove[1]({ pointerId: 11, clientX: 130, clientY: 140, screenX: 230, screenY: 240 })
  const dragState = h.stageCalls.motionStates.at(-1)
  assert.equal(dragState.dragging, true)
  assert.equal(dragState.airborne, true)
  assert.ok(dragState.velocityX > 0 && dragState.velocityY > 0)

  h.elements.pet.listeners.pointerup[0]({ pointerId: 11, clientX: 130, clientY: 140, screenX: 230, screenY: 240 })
  const releaseState = h.stageCalls.motionStates.at(-1)
  assert.equal(releaseState.dragging, false)
  assert.equal(releaseState.airborne, false)
  assert.ok(releaseState.landingImpact > 0.35 && releaseState.landingImpact <= 1)
  assert.deepEqual(h.stageCalls.physicsImpulses.at(-1), [0, 18])

  // Cancel drag without release drop -> gentle landingImpact 0.25
  await h.elements.pet.listeners.pointerdown[0]({ button: 0, pointerId: 12, clientX: 100, clientY: 100, screenX: 200, screenY: 200 })
  await new Promise((resolve) => setImmediate(resolve))
  h.elements.pet.listeners.pointermove[1]({ pointerId: 12, clientX: 110, clientY: 110, screenX: 210, screenY: 210 })
  h.elements.pet.listeners.pointercancel[0]({ pointerId: 12, clientX: 110, clientY: 110, screenX: 210, screenY: 210 })
  assert.deepEqual(JSON.parse(JSON.stringify(h.stageCalls.motionStates.at(-1))), {
    dragging: false,
    airborne: false,
    velocityX: 0,
    velocityY: 0,
    landingImpact: 0.25
  })

  // 2) Head-petting gesture: jitter < 6px ignored, >= 3 reversals triggers petting + happy + decay
  h.setHit({ hit: true, areaId: 'Head', partId: 'head' })
  for (const x of [100, 103, 101, 104, 102]) {
    h.elements.pet.listeners.pointermove[0]({ clientX: x, clientY: 40, screenX: x, screenY: 40 })
  }
  assert.equal(h.stageCalls.motionStates.some((s) => s.petting === 1), false)

  for (const x of [100, 118, 102, 120, 104]) {
    h.setClock(1100 + x)
    h.elements.pet.listeners.pointermove[0]({ clientX: x, clientY: 40, screenX: x, screenY: 40 })
  }
  assert.equal(h.stageCalls.motionStates.at(-1).petting, 1)
  assert.ok(h.stageCalls.expressions.includes('happy'))
  assert.equal(h.stageCalls.actions.at(-1).id, 'petted')

  await h.runTimersByDelay(700)
  assert.equal(h.stageCalls.motionStates.at(-1).petting, 0)

  // Re-trigger petting and verify pointerleave immediately clears petting: 0
  for (const x of [100, 118, 102, 120, 104]) {
    h.setClock(2100 + x)
    h.elements.pet.listeners.pointermove[0]({ clientX: x, clientY: 40, screenX: x, screenY: 40 })
  }
  assert.equal(h.stageCalls.motionStates.at(-1).petting, 1)
  h.elements.pet.listeners.pointerleave[0]({ clientX: 280, clientY: 40, screenX: 280, screenY: 40 })
  assert.equal(h.stageCalls.motionStates.at(-1).petting, 0)

  // 3) Live preview dispatch without actionId updates stage state without calling setAction
  const actionCountBefore = h.stageCalls.actions.length
  h.apiCallbacks.action({
    actionId: '',
    resetOverrides: true,
    parameterOverrides: { ParamAngleX: 15, ParamCheek: 0.8 },
    runtimeOptions: { autoBlink: false },
    facing: -1,
    lookAt: { x: 0.4, y: -0.2 },
    physicsImpulse: { x: 6, y: -4 },
    motionState: { petting: 0.6 },
    expression: 'shy'
  })
  assert.equal(h.stageCalls.actions.length, actionCountBefore)
  assert.equal(h.stageCalls.clearOverridesCount, 1)
  assert.deepEqual(h.stageCalls.parameterOverrides, [['ParamAngleX', 15], ['ParamCheek', 0.8]])
  assert.deepEqual(JSON.parse(JSON.stringify(h.stageCalls.runtimeOptions.at(-1))), { autoBlink: false })
  assert.equal(h.stageCalls.facings.at(-1), -1)
  assert.deepEqual(h.stageCalls.lookAts.at(-1), [0.4, -0.2])
  assert.deepEqual(h.stageCalls.physicsImpulses.at(-1), [6, -4])
  assert.deepEqual(JSON.parse(JSON.stringify(h.stageCalls.motionStates.at(-1))), { petting: 0.6 })
  assert.equal(h.stageCalls.expressions.at(-1), 'shy')
})
