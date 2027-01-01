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

  // 5) Extended motionState fields and runtimeOptions.debugOverlay clamp & round-trip cleanly
  const motionBridgeRes = await handler(null, {
    actionId: '',
    motionState: {
      dizzy: 2.5,
      moving: true,
      airborne: false,
      velocityX: 5000,
      velocityY: -4200
    },
    runtimeOptions: {
      debugOverlay: true,
      physicsEnabled: false
    }
  })
  assert.equal(motionBridgeRes.ok, true)
  assert.deepEqual(motionBridgeRes.motionState, {
    dizzy: 1,
    moving: true,
    airborne: false,
    velocityX: 3000,
    velocityY: -3000
  })
  assert.deepEqual(motionBridgeRes.runtimeOptions, {
    physicsEnabled: false,
    debugOverlay: true
  })
  assert.deepEqual(emittedActions.at(-1).motionState, {
    dizzy: 1,
    moving: true,
    airborne: false,
    velocityX: 3000,
    velocityY: -3000
  })
  assert.deepEqual(emittedActions.at(-1).runtimeOptions, {
    physicsEnabled: false,
    debugOverlay: true
  })

  // Sanitization rejects null/non-finite scalars and non-booleans while omitting unspecified keys
  const strictMotionSanitized = sanitizePetActionPreviewOptions({
    motionState: {
      dizzy: -0.4,
      moving: 'true',
      airborne: 1,
      velocityX: null,
      velocityY: Number.NaN
    },
    runtimeOptions: {
      debugOverlay: 'yes'
    }
  })
  assert.deepEqual(strictMotionSanitized.motionState, { dizzy: 0 })
  assert.equal(strictMotionSanitized.runtimeOptions, undefined)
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
    runtimeOptions: [],
    overlayActions: [],
    clearedOverlays: [],
    physicsTunings: [],
    resetPhysicsTuningCount: 0
  }
  let clock = 1000
  let nextTimerId = 1
  const timers = new Map()
  const intervals = []
  const moves = []
  const logs = []
  const windowListeners = {}
  let nextHitX = false
  let currentMovementState = movementState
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
    setOverlayAction: (actionId, opts) => { stageCalls.overlayActions.push({ actionId, opts }); return true },
    clearOverlayAction: (actionId) => { stageCalls.clearedOverlays.push(actionId ?? true); return true },
    setPhysicsTuning: (opts) => { stageCalls.physicsTunings.push(opts); return true },
    resetPhysicsTuning: () => { stageCalls.resetPhysicsTuningCount += 1; return true },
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
  const wrappedStageController = {
    ...stageController,
    setOverlayAction: (...args) => (
      typeof stageController.setOverlayAction === 'function'
        ? stageController.setOverlayAction(...args)
        : adapterStub.setOverlayAction(...args)
    ),
    clearOverlayAction: (...args) => (
      typeof stageController.clearOverlayAction === 'function'
        ? stageController.clearOverlayAction(...args)
        : adapterStub.clearOverlayAction(...args)
    ),
    setPhysicsTuning: (...args) => (
      typeof stageController.setPhysicsTuning === 'function'
        ? stageController.setPhysicsTuning(...args)
        : adapterStub.setPhysicsTuning(...args)
    ),
    resetPhysicsTuning: (...args) => (
      typeof stageController.resetPhysicsTuning === 'function'
        ? stageController.resetPhysicsTuning(...args)
        : adapterStub.resetPhysicsTuning(...args)
    )
  }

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
      addEventListener: (name, cb) => { (windowListeners[name] ||= []).push(cb) },
      OpenPetActionMotion: {
        createActionMotionController: (opts) => createActionMotionController({ ...opts, now: () => clock }),
        resolveMotion,
        jumpHeightAt,
        computeThrowGlideStep: require('../../apps/desktop/src/shared/pet-action-motion').computeThrowGlideStep
      },
      OpenPetPetStage: {
        createPetStageController: () => wrappedStageController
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
        getMovementState: async () => currentMovementState,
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
        recordAppLog: (entry) => logs.push(entry),
        onSettingsChanged() {},
        onPetSay: (cb) => { apiCallbacks.say = cb },
        onPetAction: (cb) => { apiCallbacks.action = cb },
        onAnimationsChanged: (cb) => { apiCallbacks.animationsChanged = cb },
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
    logs,
    windowListeners,
    position,
    setClock: (v) => { clock = v },
    setHit: (hit) => { currentHit = hit },
    setMovementState: (ms) => { currentMovementState = ms },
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
  assert.equal(h.stageCalls.motionStates.at(-1).velocityX, -22.5)
  assert.equal(h.moves.at(-1).x, -0.9)

  h.triggerHitX()
  await h.intervals.find((i) => !i.cleared).cb()
  assert.equal(h.stageCalls.facings.at(-1), 1)
  assert.equal(vm.runInNewContext('state.action', h.context), 'walking')
  assert.deepEqual(h.stageCalls.physicsImpulses.at(-1), [-12, -3])

  // Ramp continues across subsequent ticks up to full speed and resets on stop
  await h.intervals.find((i) => !i.cleared).cb()
  assert.ok(Math.abs(h.stageCalls.motionStates.at(-1).velocityX - 40.5) < 1e-9)
  assert.ok(Math.abs(h.moves.at(-1).x - 1.62) < 1e-9)
  await h.intervals.find((i) => !i.cleared).cb()
  await h.intervals.find((i) => !i.cleared).cb()
  assert.equal(h.stageCalls.motionStates.at(-1).velocityX, 50)
  assert.equal(h.moves.at(-1).x, 2)

  h.apiCallbacks.menuCommand({ command: 'walk' })
  assert.deepEqual(JSON.parse(JSON.stringify(h.stageCalls.motionStates.at(-1))), { moving: false, velocityX: 0, velocityY: 0 })
  assert.equal(vm.runInNewContext('state.walkRampTicks', h.context), 0)

  // Restarting walk ramps cleanly from tick 0 again
  h.apiCallbacks.menuCommand({ command: 'walk' })
  await new Promise((resolve) => setImmediate(resolve))
  await h.intervals.find((i) => !i.cleared).cb()
  assert.equal(h.stageCalls.motionStates.at(-1).velocityX, -22.5)
  h.apiCallbacks.menuCommand({ command: 'walk' })
})

test('renderer wires drag-dangle velocity, landing spring impact, head-petting reversals, and live preview dispatch', async () => {
  const h = await createRendererMotionHarness()

  // 1) Drag dangle velocity & release landing spring (slow drag < 420 lands immediately)
  await h.elements.pet.listeners.pointerdown[0]({ button: 0, pointerId: 11, clientX: 100, clientY: 100, screenX: 200, screenY: 200 })
  await new Promise((resolve) => setImmediate(resolve))
  h.setClock(1120)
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
    runtimeOptions: { autoBlink: false, debugOverlay: true },
    facing: -1,
    lookAt: { x: 0.4, y: -0.2 },
    physicsImpulse: { x: 6, y: -4 },
    motionState: { petting: 0.6, dizzy: 0.8, moving: true, airborne: false, velocityX: 120, velocityY: -40 },
    expression: 'shy'
  })
  assert.equal(h.stageCalls.actions.length, actionCountBefore)
  assert.equal(h.stageCalls.clearOverridesCount, 1)
  assert.deepEqual(h.stageCalls.parameterOverrides, [['ParamAngleX', 15], ['ParamCheek', 0.8]])
  assert.deepEqual(JSON.parse(JSON.stringify(h.stageCalls.runtimeOptions.at(-1))), { autoBlink: false, debugOverlay: true })
  assert.equal(h.stageCalls.facings.at(-1), -1)
  assert.deepEqual(h.stageCalls.lookAts.at(-1), [0.4, -0.2])
  assert.deepEqual(h.stageCalls.physicsImpulses.at(-1), [6, -4])
  assert.deepEqual(JSON.parse(JSON.stringify(h.stageCalls.motionStates.at(-1))), {
    petting: 0.6,
    dizzy: 0.8,
    moving: true,
    airborne: false,
    velocityX: 120,
    velocityY: -40
  })
  assert.equal(h.stageCalls.expressions.at(-1), 'shy')
})

test('renderer triggers drag-shake dizzy gesture with cooldown and action/expression fallback', async () => {
  const h = await createRendererMotionHarness()

  await h.elements.pet.listeners.pointerdown[0]({ button: 0, pointerId: 21, clientX: 120, clientY: 120, screenX: 200, screenY: 200 })
  await new Promise((resolve) => setImmediate(resolve))

  // Sub-threshold horizontal jitter (< 28px) must not trigger dizzy
  let t = 1040
  for (const sx of [200, 220, 202, 222, 204, 224]) {
    t += 40
    h.setClock(t)
    h.elements.pet.listeners.pointermove[1]({ pointerId: 21, clientX: 120, clientY: 120, screenX: sx, screenY: 200 })
  }
  assert.equal(h.stageCalls.motionStates.some((s) => s.dizzy === 1), false)

  // Slow reversals spaced > 900ms apart are pruned and must not accumulate to dizzy
  for (const sx of [200, 250, 200, 250, 200, 250]) {
    t += 1000
    h.setClock(t)
    h.elements.pet.listeners.pointermove[1]({ pointerId: 21, clientX: 120, clientY: 120, screenX: sx, screenY: 200 })
  }
  assert.equal(h.stageCalls.motionStates.some((s) => s.dizzy === 1), false)

  // >= 4 reversals at >= 28px within 900ms triggers dizzy, impulse, surprised fallback, and log
  const shakeSeq = [200, 250, 200, 250, 200, 250]
  t += 1000
  for (const sx of shakeSeq) {
    t += 40
    h.setClock(t)
    h.elements.pet.listeners.pointermove[1]({ pointerId: 21, clientX: 120, clientY: 120, screenX: sx, screenY: 200 })
  }
  assert.equal(h.stageCalls.motionStates.at(-1).dizzy, 1)
  assert.deepEqual(h.stageCalls.physicsImpulses.at(-1), [24, -6])
  assert.equal(h.stageCalls.expressions.at(-1), 'surprised')
  const dizzyLog = h.logs.find((l) => l.event === 'pet.gesture.drag-shake-dizzy')
  assert.ok(dizzyLog)
  assert.ok(dizzyLog.details.reversals >= 4)

  // Fallback surprised expression decays back to normal after 1800ms
  await h.runTimersByDelay(1800, t + 200)
  assert.equal(h.stageCalls.expressions.at(-1), 'normal')

  // Cooldown (< 2000ms) blocks immediate re-trigger even with >= 4 reversals
  const dizzyCountBeforeCooldown = h.stageCalls.motionStates.filter((s) => s.dizzy === 1).length
  for (const sx of [240, 190, 240, 190, 240, 190]) {
    t += 40
    h.setClock(t)
    h.elements.pet.listeners.pointermove[1]({ pointerId: 21, clientX: 120, clientY: 120, screenX: sx, screenY: 200 })
  }
  assert.equal(h.stageCalls.motionStates.filter((s) => s.dizzy === 1).length, dizzyCountBeforeCooldown)

  // After >= 2000ms cooldown expires, another vigorous shake triggers dizzy again
  t += 2100
  for (const sx of [240, 190, 240, 190, 240, 190]) {
    t += 40
    h.setClock(t)
    h.elements.pet.listeners.pointermove[1]({ pointerId: 21, clientX: 120, clientY: 120, screenX: sx, screenY: 200 })
  }
  assert.equal(h.stageCalls.motionStates.filter((s) => s.dizzy === 1).length, dizzyCountBeforeCooldown + 1)
  assert.deepEqual(h.stageCalls.physicsImpulses.at(-1), [-24, -6])
  h.elements.pet.listeners.pointerup[0]({ pointerId: 21, clientX: 120, clientY: 120, screenX: 190, screenY: 200 })

  // With a configured dizzy action, drag-shake plays setAction('dizzy', { announce: false, expression: 'dizzy' })
  const hWithDizzy = await createRendererMotionHarness({
    actions: [
      { id: 'idle', label: 'Idle', loop: true, clipId: 'idle' },
      { id: 'dizzy', label: 'Dizzy', loop: false, clipId: 'dizzy' }
    ]
  })
  await hWithDizzy.elements.pet.listeners.pointerdown[0]({ button: 0, pointerId: 22, clientX: 120, clientY: 120, screenX: 200, screenY: 200 })
  await new Promise((resolve) => setImmediate(resolve))
  let t2 = 1040
  for (const sx of [200, 250, 200, 250, 200, 250]) {
    t2 += 40
    hWithDizzy.setClock(t2)
    hWithDizzy.elements.pet.listeners.pointermove[1]({ pointerId: 22, clientX: 120, clientY: 120, screenX: sx, screenY: 200 })
  }
  assert.equal(hWithDizzy.stageCalls.motionStates.at(-1).dizzy, 1)
  assert.equal(hWithDizzy.stageCalls.actions.at(-1).id, 'dizzy')
  assert.equal(hWithDizzy.stageCalls.actions.at(-1).opts.expression, 'dizzy')
})

test('renderer emits directional click poke recoil impulse on non-sprite hit area clicks', async () => {
  const h = await createRendererMotionHarness({
    hitResult: { hit: true, areaId: 'Body', partId: 'body' }
  })

  // Left-side click (clientX = 0 on 256px window -> dxNorm = -1 -> impulseX = +16)
  await h.elements.pet.listeners.pointerdown[0]({ button: 0, pointerId: 31, clientX: 0, clientY: 128, screenX: 100, screenY: 228 })
  await new Promise((resolve) => setImmediate(resolve))
  h.elements.pet.listeners.pointerup[0]({ pointerId: 31, clientX: 0, clientY: 128, screenX: 100, screenY: 228 })
  await h.runTimersByDelay(220)
  assert.deepStrictEqual(h.stageCalls.physicsImpulses.at(-1), [16, -6])

  // Right-side click (clientX = 256 on 256px window -> dxNorm = +1 -> impulseX = -16)
  await h.elements.pet.listeners.pointerdown[0]({ button: 0, pointerId: 32, clientX: 256, clientY: 128, screenX: 356, screenY: 228 })
  await new Promise((resolve) => setImmediate(resolve))
  h.elements.pet.listeners.pointerup[0]({ pointerId: 32, clientX: 256, clientY: 128, screenX: 356, screenY: 228 })
  await h.runTimersByDelay(220)
  assert.deepStrictEqual(h.stageCalls.physicsImpulses.at(-1), [-16, -6])

  // Center click (clientX = 128 on 256px window -> dxNorm = 0 -> impulseX = +0)
  await h.elements.pet.listeners.pointerdown[0]({ button: 0, pointerId: 33, clientX: 128, clientY: 128, screenX: 228, screenY: 228 })
  await new Promise((resolve) => setImmediate(resolve))
  h.elements.pet.listeners.pointerup[0]({ pointerId: 33, clientX: 128, clientY: 128, screenX: 228, screenY: 228 })
  await h.runTimersByDelay(220)
  assert.deepStrictEqual(h.stageCalls.physicsImpulses.at(-1), [0, -6])
})

test('sanitizePetActionPreviewOptions and onPetAction sanitize and forward Wave 21 posture/edge/mood/overlay/physics fields', async () => {
  const sanitized = sanitizePetActionPreviewOptions({
    motionState: {
      posture: 'peeking',
      edgeSide: 'left',
      moodEnergy: 4.5
    },
    overlayAction: {
      actionId: '  nod  ',
      weight: 2,
      blendMode: 'additive',
      durationMs: 10,
      boneMask: ['__proto__', 'head', ...Array.from({ length: 40 }, (_, i) => `b_${i}`)],
      paramMask: ['constructor', 'ParamAngleY', 'prototype']
    },
    clearOverlayAction: '  nod  ',
    physicsTuning: {
      stiffnessScale: 10,
      dampingScale: 0.05,
      gravityScale: -1,
      windStrength: 5,
      reset: true
    }
  })

  assert.deepEqual(sanitized.motionState, {
    posture: 'peeking',
    edgeSide: 'left',
    moodEnergy: 1
  })
  assert.equal(sanitized.overlayAction.actionId, 'nod')
  assert.equal(sanitized.overlayAction.weight, 1)
  assert.equal(sanitized.overlayAction.blendMode, 'additive')
  assert.equal(sanitized.overlayAction.durationMs, 50)
  assert.equal(sanitized.overlayAction.boneMask.length, 32)
  assert.equal(sanitized.overlayAction.boneMask.includes('__proto__'), false)
  assert.deepEqual(sanitized.overlayAction.paramMask, ['ParamAngleY'])
  assert.equal(sanitized.clearOverlayAction, 'nod')
  assert.deepEqual(sanitized.physicsTuning, {
    reset: true,
    stiffnessScale: 3,
    dampingScale: 0.25,
    gravityScale: 0,
    windStrength: 2
  })

  const clearedNull = sanitizePetActionPreviewOptions({
    overlayAction: null,
    clearOverlayAction: true,
    motionState: { posture: 'invalid', edgeSide: '', moodEnergy: Number.NaN }
  })
  assert.equal(clearedNull.overlayAction, null)
  assert.equal(clearedNull.clearOverlayAction, true)
  assert.deepEqual(clearedNull.motionState, { edgeSide: '' })

  const h = await createRendererMotionHarness()
  h.apiCallbacks.action({
    actionId: '',
    clearOverlayAction: 'nod',
    overlayAction: { actionId: 'nod', weight: 0.7, blendMode: 'additive', durationMs: 900 },
    physicsTuning: { stiffnessScale: 1.5, dampingScale: 0.8, gravityScale: 1.1, windStrength: -0.5 },
    motionState: { posture: 'sitting', edgeSide: 'right', moodEnergy: 0.5 }
  })
  assert.deepEqual(h.stageCalls.clearedOverlays, ['nod'])
  assert.deepEqual(h.stageCalls.overlayActions.at(-1), {
    actionId: 'nod',
    opts: { actionId: 'nod', weight: 0.7, blendMode: 'additive', durationMs: 900 }
  })
  assert.deepEqual(h.stageCalls.physicsTunings.at(-1), {
    stiffnessScale: 1.5,
    dampingScale: 0.8,
    gravityScale: 1.1,
    windStrength: -0.5
  })
  assert.deepEqual(JSON.parse(JSON.stringify(h.stageCalls.motionStates.at(-1))), {
    posture: 'sitting',
    edgeSide: 'right',
    moodEnergy: 0.5
  })

  h.apiCallbacks.action({
    actionId: '',
    clearOverlayAction: true,
    overlayAction: null,
    physicsTuning: { reset: true }
  })
  assert.equal(h.stageCalls.clearedOverlays.length, 3)
  assert.equal(h.stageCalls.resetPhysicsTuningCount, 1)
})

test('buildRigSummary and actions-pet-packs-adapters project qaSummary cleanly and redact local filesystem paths', () => {
  const os = require('node:os')
  const { buildRigSummary } = require('../../apps/desktop/src/services/pet-pack/pack-validation')
  const { createPetPackMutationResult } = require('../../packages/shared/runtime/adapters/actions-pet-packs-adapters.cjs')

  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-qa-proj-'))
  try {
    fs.writeFileSync(path.join(tempRoot, 'rig.json'), JSON.stringify({
      parts: [{ id: 'head' }],
      bones: [{ id: 'root' }],
      ikConstraints: [],
      animations: { idle: {} }
    }))
    const basePack = {
      rootPath: tempRoot,
      manifest: {
        schemaVersion: 2,
        renderMode: 'live2d-open',
        model: { format: 'openpet-rig-v1', entry: 'rig.json' },
        actions: [{ id: 'idle' }]
      }
    }

    // Without qa/report.json -> qaSummary omitted
    const withoutQa = buildRigSummary(basePack)
    assert.equal(Object.hasOwn(withoutQa, 'qaSummary'), false)
    const adapterWithoutQa = createPetPackMutationResult({
      pack: { id: 'p', displayName: 'P', version: '1.0.0', source: 'user-installed', rootPath: tempRoot, rigSummary: withoutQa }
    }, { activePackId: 'p', packs: [] })
    assert.equal(Object.hasOwn(adapterWithoutQa.pack.rigSummary, 'qaSummary'), false)

    // With malformed qa/report.json -> qaSummary omitted
    fs.mkdirSync(path.join(tempRoot, 'qa'), { recursive: true })
    fs.writeFileSync(path.join(tempRoot, 'qa', 'report.json'), '{not-valid-json')
    const malformedQa = buildRigSummary(basePack)
    assert.equal(Object.hasOwn(malformedQa, 'qaSummary'), false)

    // With qa/report.json -> up to 24 gates projected & local paths redacted
    const gates = Array.from({ length: 28 }, (_, idx) => ({
      id: `gate_${idx}`,
      ok: idx % 2 === 0,
      detail: idx === 0
        ? 'Failed at C:\\Users\\alice\\secret\\rig.json and /opt/openpet/runner'
        : `Gate ${idx} ok`
    }))
    fs.writeFileSync(path.join(tempRoot, 'qa', 'report.json'), JSON.stringify({ ok: false, gates }))

    const withQa = buildRigSummary(basePack)
    assert.equal(withQa.qaSummary.ok, false)
    assert.equal(withQa.qaSummary.totalCount, 24)
    assert.equal(withQa.qaSummary.passedCount, 12)
    assert.equal(withQa.qaSummary.gates.length, 24)
    assert.equal(withQa.qaSummary.gates[0].detail.includes('C:\\'), false)
    assert.equal(withQa.qaSummary.gates[0].detail.includes('/opt/'), false)

    const adapterWithQa = createPetPackMutationResult({
      pack: {
        id: 'p',
        displayName: 'P',
        version: '1.0.0',
        source: 'user-installed',
        rootPath: tempRoot,
        rigSummary: {
          ...withQa,
          qaSummary: {
            ok: false,
            gates: [{ id: 'check', ok: false, detail: 'Leak D:\\private\\model.json and /Users/dev/x' }]
          }
        }
      }
    }, { activePackId: 'p', packs: [] })
    assert.equal(adapterWithQa.pack.rigSummary.qaSummary.totalCount, 1)
    assert.equal(adapterWithQa.pack.rigSummary.qaSummary.gates[0].detail.includes('D:\\'), false)
    assert.equal(adapterWithQa.pack.rigSummary.qaSummary.gates[0].detail.includes('/Users/'), false)
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true })
  }
})

test('renderer wires fast throw-glide, moodEnergy, edge peeking, walking nod overlay, and clean idle timer lifecycle', async () => {
  const h = await createRendererMotionHarness({
    movementState: { atRight: true },
    actions: [
      { id: 'idle', label: 'Idle', loop: true, clipId: 'idle' },
      { id: 'walking', label: 'Walking', loop: true, clipId: 'walking', motion: { type: 'walk', speed: 85 } },
      { id: 'nod', label: 'Nod', loop: false, clipId: 'nod' },
      { id: 'curious', label: 'Curious', loop: false, clipId: 'curious' },
      { id: 'stretch', label: 'Stretch', loop: false, clipId: 'stretch' },
      { id: 'petted', label: 'Petted', loop: false, clipId: 'petted' }
    ]
  })

  // Startup synced edge peeking posture
  assert.deepEqual(JSON.parse(JSON.stringify(h.stageCalls.motionStates.find((m) => m.edgeSide === 'right'))), {
    edgeSide: 'right',
    posture: 'peeking'
  })

  // Fast throw (>= 420 px/s) -> starts glide, bounces on hitX, lands & syncs edge posture
  await h.elements.pet.listeners.pointerdown[0]({ button: 0, pointerId: 41, clientX: 100, clientY: 100, screenX: 200, screenY: 200 })
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(h.timers.size, 0, 'pointerdown clears idle timers')
  h.setClock(1030)
  h.elements.pet.listeners.pointermove[1]({ pointerId: 41, clientX: 140, clientY: 90, screenX: 260, screenY: 185 })
  h.elements.pet.listeners.pointerup[0]({ pointerId: 41, clientX: 140, clientY: 90, screenX: 260, screenY: 185 })
  const throwStart = h.stageCalls.motionStates.at(-1)
  assert.equal(throwStart.dragging, false)
  assert.equal(throwStart.airborne, true)
  await new Promise((resolve) => setImmediate(resolve))

  h.triggerHitX()
  await h.runTimersByDelay(33, 1063)
  assert.deepEqual(h.stageCalls.physicsImpulses.at(-1), [14, -4])

  h.setMovementState({ atLeft: true })
  await h.runTimersByDelay(33, 1800)
  assert.deepEqual(h.stageCalls.physicsImpulses.at(-1), [0, 18])
  await new Promise((resolve) => setImmediate(resolve))
  assert.deepEqual(JSON.parse(JSON.stringify(h.stageCalls.motionStates.at(-1))), {
    edgeSide: 'left',
    posture: 'peeking'
  })

  // Mood energy: petting (+0.15), click (+0.12), dizzy (-0.35)
  h.setHit({ hit: true, areaId: 'Head', partId: 'head' })
  for (const x of [100, 118, 102, 120, 104]) {
    h.setClock(2000 + x)
    h.elements.pet.listeners.pointermove[0]({ clientX: x, clientY: 40, screenX: x, screenY: 40 })
  }
  assert.equal(h.stageCalls.motionStates.at(-1).moodEnergy, 0.15)

  await h.elements.pet.listeners.pointerdown[0]({ button: 0, pointerId: 42, clientX: 120, clientY: 120, screenX: 200, screenY: 200 })
  await new Promise((resolve) => setImmediate(resolve))
  h.elements.pet.listeners.pointerup[0]({ pointerId: 42, clientX: 120, clientY: 120, screenX: 200, screenY: 200 })
  await h.runTimersByDelay(220, 2300)
  assert.equal(vm.runInNewContext('state.moodEnergy', h.context), 0.27)

  await h.elements.pet.listeners.pointerdown[0]({ button: 0, pointerId: 43, clientX: 120, clientY: 120, screenX: 200, screenY: 200 })
  await new Promise((resolve) => setImmediate(resolve))
  let shakeClock = 2400
  for (const sx of [200, 250, 200, 250, 200, 250]) {
    shakeClock += 40
    h.setClock(shakeClock)
    h.elements.pet.listeners.pointermove[1]({ pointerId: 43, clientX: 120, clientY: 120, screenX: sx, screenY: 200 })
  }
  assert.equal(h.stageCalls.motionStates.at(-1).dizzy, 1)
  assert.equal(h.stageCalls.motionStates.at(-1).moodEnergy, -0.08)
  h.elements.pet.listeners.pointerup[0]({ pointerId: 43, clientX: 120, clientY: 120, screenX: 250, screenY: 200 })
  await new Promise((resolve) => setImmediate(resolve))
  // Drain throw glide triggered by shake release if fast
  await h.runTimersByDelay(33, shakeClock + 700)

  // Walking resets edge/posture and layers nod overlay on speech without interrupting walk
  h.apiCallbacks.menuCommand({ command: 'walk' })
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(vm.runInNewContext('state.walking', h.context), true)
  assert.ok(h.stageCalls.motionStates.some((m) => m.edgeSide === '' && m.posture === 'standing'))
  h.apiCallbacks.say({ text: 'Walking chat!', durationMs: 800 })
  assert.deepEqual(JSON.parse(JSON.stringify(h.stageCalls.overlayActions.at(-1))), {
    actionId: 'nod',
    opts: { weight: 0.7, blendMode: 'additive', durationMs: 900 }
  })
  assert.equal(vm.runInNewContext('state.walking', h.context), true)
  h.apiCallbacks.menuCommand({ command: 'walk' })
  await new Promise((resolve) => setImmediate(resolve))

  // Autonomous idle timers fire at 45s and 120s, and clear cleanly on blur/unload
  h.apiCallbacks.action({ actionId: 'idle' })
  await h.runTimersByDelay(45000)
  assert.equal(h.stageCalls.actions.at(-1).id, 'curious')
  assert.equal(h.stageCalls.motionStates.at(-1).posture, 'sitting')

  await h.runTimersByDelay(120000)
  assert.equal(h.stageCalls.actions.at(-1).id, 'stretch')
  assert.equal(h.stageCalls.motionStates.at(-1).posture, 'sleeping')

  h.apiCallbacks.action({ actionId: 'idle' })
  assert.ok([...h.timers.values()].some((t) => t.delay === 45000))
  assert.ok([...h.timers.values()].some((t) => t.delay === 120000))
  for (const cb of h.windowListeners.blur || []) cb()
  assert.equal([...h.timers.values()].some((t) => t.delay === 45000 || t.delay === 120000), false)

  h.apiCallbacks.action({ actionId: 'idle' })
  assert.ok([...h.timers.values()].some((t) => t.delay === 45000))
  for (const cb of h.windowListeners.beforeunload || []) cb()
  assert.equal([...h.timers.values()].some((t) => t.delay === 45000 || t.delay === 120000), false)

  h.apiCallbacks.action({ actionId: 'idle' })
  assert.ok([...h.timers.values()].some((t) => t.delay === 45000))
  h.apiCallbacks.animationsChanged({ renderMode: 'sprite-atlas', defaultAction: 'idle', actions: [] })
  assert.equal([...h.timers.values()].some((t) => t.delay === 45000 || t.delay === 120000), false)
})

test('Wave 22: desktop-gaze-tracker skips ineligible windows, preserves renderer timers, and speechTest sanitizes via pet-service', async () => {
  const { createDesktopGazeTracker } = require('../../apps/desktop/src/services/desktop-gaze-tracker')
  const { createPetService } = require('../../apps/desktop/src/services/pet-service')
  const { createEventBus } = require('../../apps/desktop/src/services/event-bus')

  const sent = []
  let nowMs = 1000
  let cursor = { x: 800, y: 100 }
  let visible = true
  let renderMode = 'live2d-open'
  const fakeWin = {
    isDestroyed: () => false,
    isVisible: () => visible,
    isMinimized: () => false,
    getBounds: () => ({ x: 100, y: 200, width: 200, height: 200 }),
    webContents: {
      isDestroyed: () => false,
      send: (channel, payload) => sent.push({ channel, payload })
    }
  }
  const tracker = createDesktopGazeTracker({
    screen: { getCursorScreenPoint: () => cursor },
    getPetWindow: () => fakeWin,
    petService: { getSettings: () => ({ live2d: { enabled: true }, activePackRenderMode: renderMode }) },
    now: () => nowMs
  })

  tracker.tick()
  assert.equal(sent.length, 1)
  assert.equal(sent[0].payload.source, 'desktop-gaze-tracker')
  assert.ok(sent[0].payload.lookAt.x > 0 && sent[0].payload.lookAt.y > 0)

  // Cursor inside pet window -> skipped
  cursor = { x: 150, y: 250 }
  tracker.tick()
  assert.equal(sent.length, 1)

  // Sprite mode / hidden -> skipped
  cursor = { x: 900, y: 900 }
  renderMode = 'sprite-atlas'
  tracker.tick()
  assert.equal(sent.length, 1)
  renderMode = 'live2d-open'
  visible = false
  tracker.tick()
  assert.equal(sent.length, 1)

  // Idle neutral sent once after idleNeutralMs
  visible = true
  cursor = { x: 800, y: 100 }
  nowMs = 2000
  tracker.tick()
  nowMs = 6500
  tracker.tick()
  assert.deepEqual(sent.at(-1).payload.lookAt, { x: 0, y: 0 })
  const countAfterNeutral = sent.length
  nowMs = 9000
  tracker.tick()
  assert.equal(sent.length, countAfterNeutral, 'neutral gaze emitted only once')

  // petService sanitizes speechTest
  const eventBus = createEventBus()
  const actions = []
  eventBus.on('pet:action', (p) => actions.push(p))
  const petService = createPetService({
    eventBus,
    settingsService: { getSettings: () => ({}) },
    actionService: { listActions: () => [] }
  })
  petService.playAction({
    actionId: '',
    speechTest: {
      text: 'x'.repeat(240),
      vowel: 'invalid',
      level: 5,
      durationMs: 99999
    }
  })
  assert.equal(actions[0].speechTest.text.length, 160)
  assert.equal(actions[0].speechTest.vowel, undefined)
  assert.equal(actions[0].speechTest.level, 1)
  assert.equal(actions[0].speechTest.durationMs, 6000)

  // petPackService returning sprite-atlas skips gaze even without settings.activePackRenderMode
  const packSkipped = []
  const packAwareTracker = createDesktopGazeTracker({
    screen: { getCursorScreenPoint: () => ({ x: 900, y: 900 }) },
    getPetWindow: () => fakeWin,
    petService: { getSettings: () => ({ live2d: { enabled: true } }) },
    petPackService: { getActivePetPack: () => ({ manifest: { renderMode: 'sprite-atlas' } }) },
    now: () => 3000
  })
  packAwareTracker.tick()
  assert.equal(packSkipped.length, 0)
  assert.equal(sent.length, countAfterNeutral)

  // ipc/index.js forwards petService.onSay to sendToPetWindow(getPetWindow, IPC.PET_SAY, payload)
  const ipcIndexSource = fs.readFileSync(path.join(__dirname, '../../apps/desktop/src/ipc/index.js'), 'utf8')
  assert.match(
    ipcIndexSource,
    /petService\.onSay\?\.\(\(payload\)\s*=>\s*\{[\s\S]*?sendToPetWindow\(getPetWindow,\s*IPC\.PET_SAY,\s*payload\)/,
    'ipc/index.js must forward petService.onSay to IPC.PET_SAY'
  )

  // Renderer ignores desktop-gaze-tracker while hovering or sleeping, and does not reset idle timers
  const h = await createRendererMotionHarness({
    actions: [{ id: 'idle', label: 'Idle', loop: true, durationMs: 1000 }]
  })
  h.apiCallbacks.animationsChanged({
    renderMode: 'live2d-open',
    defaultAction: 'idle',
    clickAction: 'idle',
    actions: [{ id: 'idle', label: 'Idle', loop: true, durationMs: 1000 }]
  })
  await new Promise((resolve) => setImmediate(resolve))
  h.apiCallbacks.action({ actionId: 'idle' })
  const timerCountBefore = h.timers.size
  h.apiCallbacks.action({ actionId: '', lookAt: { x: 0.5, y: 0.4 }, source: 'desktop-gaze-tracker' })
  assert.deepEqual(h.stageCalls.lookAts.at(-1), [0.5, 0.4])
  assert.equal(h.timers.size, timerCountBefore)

  h.stageCalls.lookAts.length = 0
  vm.runInNewContext('state.autonomousPosture = "sleeping"', h.context)
  h.apiCallbacks.action({ actionId: '', lookAt: { x: -0.5, y: -0.4 }, source: 'desktop-gaze-tracker' })
  assert.equal(h.stageCalls.lookAts.length, 0)
})

test('Wave 22 hardening: gaze tracker re-acquires after window hover, lifecycle restarts on macOS activate, and renderer routes text+level to playVisemeTimeline', async () => {
  const { createDesktopGazeTracker } = require('../../apps/desktop/src/services/desktop-gaze-tracker')
  const { registerPetWindowLifecycle } = require('../../apps/desktop/src/services/bootstrap/runtime-lifecycle')

  // 1. Exiting pet window near pre-hover coordinates still re-emits global gaze
  const sent = []
  let cursor = { x: 800, y: 100 }
  const fakeWin = {
    isDestroyed: () => false,
    isVisible: () => true,
    isMinimized: () => false,
    getBounds: () => ({ x: 100, y: 200, width: 200, height: 200 }),
    webContents: {
      isDestroyed: () => false,
      send: (channel, payload) => sent.push({ channel, payload })
    }
  }
  const tracker = createDesktopGazeTracker({
    screen: { getCursorScreenPoint: () => cursor },
    getPetWindow: () => fakeWin,
    petService: { getSettings: () => ({ live2d: { enabled: true }, activePackRenderMode: 'live2d-open' }) },
    now: () => 5000
  })
  tracker.tick()
  assert.equal(sent.length, 1)
  cursor = { x: 150, y: 250 } // enter window
  tracker.tick()
  cursor = { x: 800, y: 100 } // exit to identical pre-hover coordinate
  tracker.tick()
  assert.equal(sent.length, 2, 'global gaze must re-emit after exiting pet window')

  // 2. registerPetWindowLifecycle starts/stops desktopGazeTracker across closed -> activate
  const appListeners = {}
  const makeWin = () => {
    const listeners = {}
    return {
      listeners,
      on: (ev, cb) => { (listeners[ev] ||= []).push(cb) },
      webContents: { on: () => {}, send: () => {} }
    }
  }
  const win1 = makeWin()
  const win2 = makeWin()
  let createdCount = 0
  let gazeStarts = 0
  let gazeStops = 0
  registerPetWindowLifecycle({
    app: { on: (ev, cb) => { (appListeners[ev] ||= []).push(cb) } },
    BrowserWindow: { getAllWindows: () => [] },
    petWindow: win1,
    getPetWindow: () => (createdCount > 0 ? win2 : win1),
    setPetWindow: () => {},
    createWindow: () => { createdCount += 1; return win2 },
    loadPetWindow: () => {},
    createSettingsWindow: () => {},
    petService: { getSettings: () => ({ scale: 1 }) },
    petPackService: {},
    petBubbleChatWindowService: {},
    pluginInstallService: {},
    pluginService: {},
    systemCursorService: {},
    desktopGazeTracker: { start: () => { gazeStarts += 1 }, stop: () => { gazeStops += 1 } },
    applyWindowScale: () => {},
    createPetRendererSettings: () => ({})
  })
  assert.equal(gazeStarts, 1)
  win1.listeners.closed[0]()
  assert.equal(gazeStops, 1)
  appListeners.activate[0]()
  assert.equal(gazeStarts, 2)
  win2.listeners.closed[0]()
  assert.equal(gazeStops, 2)

  // 3. Renderer routes speechTest { text, level, durationMs } to playVisemeTimeline (not sine setLipSync) and clears on null
  const h = await createRendererMotionHarness({
    actions: [{ id: 'idle', label: 'Idle', loop: true, durationMs: 1000 }]
  })
  const visemeCalls = []
  const lipCalls = []
  h.context.__testVisemeCalls = visemeCalls
  h.context.__testLipCalls = lipCalls
  vm.runInNewContext(`
    window.OpenPetLive2dSpeechVisemes = {
      buildTextVisemeTimeline: (text, opts) => [{ startMs: 0, endMs: opts.totalDurationMs || 1000, level: opts.baseLevel, vowel: 'a' }],
      inferCompanionSpeechExpression: () => null
    };
    petStage.playVisemeTimeline = (tl, opts) => { __testVisemeCalls.push({ tl, opts }); return true };
    petStage.clearVisemeTimeline = () => { __testVisemeCalls.push({ cleared: true }); return true };
    petStage.setLipSync = (...args) => { __testLipCalls.push(args) };
  `, h.context)
  h.apiCallbacks.animationsChanged({
    renderMode: 'live2d-open',
    defaultAction: 'idle',
    clickAction: 'idle',
    actions: [{ id: 'idle', label: 'Idle', loop: true, durationMs: 1000 }]
  })
  await new Promise((resolve) => setImmediate(resolve))
  h.apiCallbacks.action({ actionId: '', speechTest: { text: '你好', level: 0.5, durationMs: 1200 } })
  assert.equal(visemeCalls.length, 1)
  assert.equal(visemeCalls[0].tl[0].level, 0.5)
  assert.equal(lipCalls.length, 0, 'text + level must use viseme timeline instead of sine setLipSync')

  h.apiCallbacks.action({ actionId: '', speechTest: null })
  assert.deepEqual(JSON.parse(JSON.stringify(visemeCalls.at(-1))), { cleared: true })
  assert.deepEqual(JSON.parse(JSON.stringify(lipCalls.at(-1))), [0, 0])
})

test('Wave 23: createPetPackMutationResult preserves full rigSummary metadata with path redaction, pet-service sanitizes new fields, and renderer routes them', async () => {
  const { createPetPackMutationResult } = require('../../packages/shared/runtime/adapters/actions-pet-packs-adapters.cjs')
  const { sanitizePetActionPreviewOptions } = require('../../apps/desktop/src/services/pet-service')

  // 1. Previously dropped fields + new poseGroups/hitAreas/parameters preserved and path-redacted
  const packInput = {
    id: 'hero',
    displayName: 'Hero',
    version: '1.0.0',
    renderMode: 'live2d-cubism',
    rigSummary: {
      partCount: 4,
      boneCount: 0,
      ikCount: 0,
      animationCount: 3,
      requiresCubismCore: true,
      coreAvailable: true,
      expressionCount: 2,
      expressions: ['smile', 'shy'],
      motionGroups: ['Idle', 'TapHead'],
      parameterCount: 6,
      hitAreaCount: 2,
      hasPhysics: true,
      hasPose: true,
      hasDisplayInfo: true,
      cubismVersion: 4,
      poseGroups: [
        {
          id: 'pose-group-0',
          label: 'C:\\Users\\demo\\secret.json Arms',
          partIds: ['PartArmA', 'PartArmB'],
          partLabels: { PartArmA: 'Arm A', PartArmB: 'Arm B', __proto__: 'bad' }
        },
        { id: 'invalid-short', partIds: ['onlyOne'] }
      ],
      hitAreas: [{ id: 'Head', label: 'Head' }, { id: '__proto__', label: 'Bad' }],
      parameters: [{ id: 'ParamAngleX', label: 'Head Yaw', min: -30, default: 0, max: 30 }]
    }
  }
  const summary = createPetPackMutationResult({ pack: packInput }, { activePackId: 'hero', packs: [packInput] }).pack.rigSummary
  assert.equal(summary.expressionCount, 2)
  assert.deepEqual(summary.expressions, ['smile', 'shy'])
  assert.deepEqual(summary.motionGroups, ['Idle', 'TapHead'])
  assert.equal(summary.parameterCount, 6)
  assert.equal(summary.hitAreaCount, 2)
  assert.equal(summary.hasPhysics, true)
  assert.equal(summary.hasPose, true)
  assert.equal(summary.hasDisplayInfo, true)
  assert.equal(summary.cubismVersion, 4)
  assert.equal(summary.poseGroups.length, 1)
  assert.equal(summary.poseGroups[0].label.includes('C:\\'), false)
  assert.equal(summary.poseGroups[0].partLabels.PartArmA, 'Arm A')
  assert.deepEqual(summary.hitAreas, [{ id: 'Head', label: 'Head' }])
  assert.equal(summary.parameters[0].id, 'ParamAngleX')

  // 2. Sanitizer clamps values and rejects forbidden keys
  const sanitized = sanitizePetActionPreviewOptions({
    camera: { zoom: 9, offsetX: -5, offsetY: 0.4, reset: true },
    posePart: { groupId: 'outfit', partId: 'outfit_b' },
    partOpacityOverrides: JSON.parse('{"face":1.8,"body":-0.2,"__proto__":0.5}'),
    resetPartOpacities: true,
    expressionIntensity: 2.5,
    hitAreaTest: '  Head  '
  })
  assert.deepEqual(sanitized.camera, { reset: true, zoom: 2.5, offsetX: -1, offsetY: 0.4 })
  assert.deepEqual(sanitized.posePart, { groupId: 'outfit', partId: 'outfit_b' })
  assert.deepEqual(sanitized.partOpacityOverrides, { face: 1, body: 0 })
  assert.equal(sanitized.resetPartOpacities, true)
  assert.equal(sanitized.expressionIntensity, 1)
  assert.equal(sanitized.hitAreaTest, 'Head')
  assert.equal(sanitizePetActionPreviewOptions({ posePart: '__proto__', hitAreaTest: 'constructor' }).posePart, undefined)

  // 3. Renderer routes all Wave 23 fields through petStage and handleStageHitAreaClick
  const h = await createRendererMotionHarness({
    actions: [{ id: 'idle', label: 'Idle', loop: true, durationMs: 1000 }]
  })
  const calls = []
  h.context.__w23Calls = calls
  vm.runInNewContext(`
    petStage.setCamera = (c) => __w23Calls.push(['setCamera', c]);
    petStage.resetCamera = () => __w23Calls.push(['resetCamera']);
    petStage.setPosePart = (p) => __w23Calls.push(['setPosePart', p]);
    petStage.setPartOpacity = (k, v) => __w23Calls.push(['setPartOpacity', k, v]);
    petStage.clearPartOpacityOverrides = () => __w23Calls.push(['clearPartOpacityOverrides']);
    petStage.setExpressionIntensity = (v) => __w23Calls.push(['setExpressionIntensity', v]);
    petStage.triggerHitArea = (id, opts) => {
      __w23Calls.push(['triggerHitArea', id, opts]);
      return { hit: true, areaId: id, partId: 'face' };
    };
  `, h.context)
  h.apiCallbacks.animationsChanged({
    renderMode: 'live2d-open',
    defaultAction: 'idle',
    clickAction: 'idle',
    actions: [{ id: 'idle', label: 'Idle', loop: true, durationMs: 1000 }]
  })
  await new Promise((resolve) => setImmediate(resolve))
  h.apiCallbacks.action({
    actionId: '',
    camera: { zoom: 1.4, offsetX: 0.1, offsetY: -0.1 },
    posePart: { groupId: 'outfit', partId: 'outfit_b' },
    partOpacityOverrides: { face: 0.5 },
    resetPartOpacities: true,
    expressionIntensity: 0.6,
    hitAreaTest: 'head'
  })
  const snapshot = JSON.parse(JSON.stringify(calls))
  assert.deepEqual(snapshot.map((c) => c[0]), [
    'setCamera',
    'setPosePart',
    'clearPartOpacityOverrides',
    'setPartOpacity',
    'setExpressionIntensity',
    'triggerHitArea'
  ])
  h.apiCallbacks.action({ actionId: '', camera: { reset: true } })
  assert.equal(JSON.parse(JSON.stringify(calls)).at(-1)[0], 'resetCamera')
})

test('Wave 24: userData summary parity, camera.autoFrame sanitize/route, action-service Cubism userData/Sound/stagePreset, and spectral audioBins lip-sync routing', async () => {
  const fs = require('node:fs')
  const os = require('node:os')
  const { createPetPackMutationResult } = require('../../packages/shared/runtime/adapters/actions-pet-packs-adapters.cjs')
  const { sanitizePetActionPreviewOptions } = require('../../apps/desktop/src/services/pet-service')
  const { createActionService } = require('../../apps/desktop/src/services/action-service')

  // 1. Adapter preserves hasUserData / userDataCount
  const packInput = {
    id: 'ud-hero',
    displayName: 'UD Hero',
    version: '1.0.0',
    renderMode: 'live2d-cubism',
    rigSummary: { partCount: 1, boneCount: 0, ikCount: 0, animationCount: 1, requiresCubismCore: true, hasUserData: true, userDataCount: 3 }
  }
  const summary = createPetPackMutationResult({ pack: packInput }, { activePackId: 'ud-hero', packs: [packInput] }).pack.rigSummary
  assert.equal(summary.hasUserData, true)
  assert.equal(summary.userDataCount, 3)

  // 2. camera.autoFrame sanitizer allows full/portrait and drops invalid values
  assert.deepEqual(sanitizePetActionPreviewOptions({ camera: { autoFrame: 'portrait' } }).camera, { autoFrame: 'portrait' })
  assert.deepEqual(sanitizePetActionPreviewOptions({ camera: { autoFrame: 'full' } }).camera, { autoFrame: 'full' })
  assert.equal(sanitizePetActionPreviewOptions({ camera: { autoFrame: 'zoom-invalid' } }).camera, undefined)

  // 3. action-service extracts userDataUrl, motionSoundUrls, and sanitized stagePreset
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-w24-as-'))
  try {
    fs.writeFileSync(path.join(tmpDir, 'hero.model3.json'), JSON.stringify({
      Version: 4,
      FileReferences: {
        Moc: 'hero.moc3',
        Textures: ['tex0.png'],
        UserData: 'hero.userdata3.json',
        Motions: { Wave: [{ File: 'wave.motion3.json', Sound: 'sounds/wave.wav' }] }
      }
    }))
    const actionService = createActionService({
      loadPetPack: () => ({
        rootPath: tmpDir,
        manifest: {
          id: 'ud-hero',
          renderMode: 'live2d-cubism',
          defaultAction: 'idle',
          model: { modelJson: 'hero.model3.json' },
          actions: [{ id: 'idle', label: 'Idle', loop: true }]
        }
      }),
      settingsService: {
        get: () => ({
          live2d: {
            packPresets: {
              'ud-hero': { camera: { zoom: 1.4, offsetX: 0.1, offsetY: -0.1 }, facing: -1 }
            }
          }
        })
      }
    })
    const cfg = actionService.getConfig()
    assert.ok(cfg.model.userDataUrl.endsWith('/hero.userdata3.json'))
    assert.ok(cfg.model.motionSoundUrls.Wave[0].endsWith('/sounds/wave.wav'))
    assert.deepEqual(cfg.stagePreset, { camera: { zoom: 1.4, offsetX: 0.1, offsetY: -0.1 }, facing: -1 })
    assert.deepEqual(cfg.camera, { zoom: 1.4, offsetX: 0.1, offsetY: -0.1 })
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true })
  }

  // 4. Renderer routes audioBins to createAudioLipSyncAnalyzer and camera.autoFrame to petStage.autoFrameCamera
  const h = await createRendererMotionHarness({
    actions: [{ id: 'idle', label: 'Idle', loop: true, durationMs: 1000 }]
  })
  const calls = []
  h.context.__w24Calls = calls
  vm.runInNewContext(`
    window.OpenPetLive2dSpeechVisemes = {
      createAudioLipSyncAnalyzer: () => ({
        analyze: (inp) => ({ level: 0.77, vowel: inp.audioBins ? 'i' : 'u', rawRms: 0.3, bandRatios: { low: 0, mid: 0, high: 1 } }),
        reset: () => {}
      })
    };
    petStage.setLipSync = (lvl, dur, vowel) => __w24Calls.push(['setLipSync', lvl, dur, vowel]);
    petStage.autoFrameCamera = (mode) => __w24Calls.push(['autoFrameCamera', mode]);
  `, h.context)
  h.apiCallbacks.animationsChanged({
    renderMode: 'live2d-open',
    defaultAction: 'idle',
    clickAction: 'idle',
    actions: [{ id: 'idle', label: 'Idle', loop: true, durationMs: 1000 }]
  })
  await new Promise((resolve) => setImmediate(resolve))
  h.apiCallbacks.say({ audioBins: new Uint8Array([0, 0, 200, 180]), sampleRate: 48000, fftSize: 128 })
  h.apiCallbacks.action({ actionId: '', camera: { autoFrame: 'portrait' } })
  assert.deepEqual(JSON.parse(JSON.stringify(calls)), [
    ['setLipSync', 0.77, 240, 'i'],
    ['autoFrameCamera', 'portrait']
  ])
})

test('Wave 25: priority/queueIfBusy sanitization, rejected action preserves state.action, soundEnabled mute, motion-sound bridge routing, and Ctrl+Wheel zoom', async () => {
  const { sanitizePetActionPreviewOptions } = require('../../apps/desktop/src/services/pet-service')
  assert.equal(sanitizePetActionPreviewOptions({ priority: 'idle' }).priority, 1)
  assert.equal(sanitizePetActionPreviewOptions({ priority: 'normal' }).priority, 2)
  assert.equal(sanitizePetActionPreviewOptions({ priority: 'force' }).priority, 3)
  assert.equal(sanitizePetActionPreviewOptions({ priority: 99 }).priority, 3)
  assert.equal(sanitizePetActionPreviewOptions({ queueIfBusy: true }).queueIfBusy, true)
  assert.equal(sanitizePetActionPreviewOptions({ runtimeOptions: { soundEnabled: false } }).runtimeOptions.soundEnabled, false)

  const h = await createRendererMotionHarness({
    actions: [
      { id: 'idle', label: 'Idle', loop: true },
      { id: 'wave', label: 'Wave', loop: false, durationMs: 500 }
    ]
  })
  const calls = []
  h.context.__w25Calls = calls
  vm.runInNewContext(`
    const origSetAction = petStage.setAction;
    petStage.setAction = (id, opts) => {
      __w25Calls.push(['setAction', id, opts?.priority, opts?.queueIfBusy]);
      if (opts && opts.priority === 1) return false;
      return origSetAction(id, opts);
    };
    let camZoom = 1;
    petStage.getInspectorState = () => ({ camera: { zoom: camZoom } });
    petStage.setCamera = (c) => { camZoom = c.zoom; __w25Calls.push(['setCamera', c.zoom]); return { zoom: camZoom }; };
  `, h.context)

  h.apiCallbacks.animationsChanged({
    renderMode: 'live2d-open',
    defaultAction: 'idle',
    clickAction: 'wave',
    actions: [
      { id: 'idle', label: 'Idle', loop: true },
      { id: 'wave', label: 'Wave', loop: false, durationMs: 500 }
    ]
  })
  await new Promise((resolve) => setImmediate(resolve))

  h.apiCallbacks.action({ actionId: 'wave', priority: 3 })
  assert.equal(vm.runInNewContext('state.action', h.context), 'wave')

  // Lower-priority rejection leaves state.action unchanged
  h.apiCallbacks.action({ actionId: 'idle', priority: 1, queueIfBusy: true })
  assert.equal(vm.runInNewContext('state.action', h.context), 'wave')

  // soundEnabled sync
  h.apiCallbacks.action({ actionId: '', runtimeOptions: { soundEnabled: false } })
  assert.equal(vm.runInNewContext('state.soundEnabled', h.context), false)

  // Ctrl+Wheel zoom on #pet
  const wheelListeners = h.elements.pet.listeners.wheel || []
  assert.equal(wheelListeners.length, 1)
  let prevented = false
  wheelListeners[0]({ ctrlKey: true, altKey: false, deltaY: -120, preventDefault: () => { prevented = true } })
  assert.equal(prevented, true)
  assert.ok(calls.some((c) => c[0] === 'setCamera' && c[1] > 1))
})

test('Wave 26: pet-service sanitization, adapter parts/skins parity, and renderer motionGroup/skin/soundVolume/menu command wiring', async () => {
  const { sanitizePetActionPreviewOptions } = require('../../apps/desktop/src/services/pet-service')
  const { createPetPackMutationResult } = require('../../packages/shared/runtime/adapters/actions-pet-packs-adapters.cjs')

  const sanitized = sanitizePetActionPreviewOptions({
    motionGroup: ' Wave ',
    motionIndex: 2.7,
    skin: ' royal ',
    soundVolume: 1.8
  })
  assert.deepEqual(sanitized, { motionGroup: 'Wave', motionIndex: 3, skin: 'royal', soundVolume: 1 })
  assert.equal(sanitizePetActionPreviewOptions({ motionGroup: '__proto__', skin: 'constructor' }).motionGroup, undefined)
  assert.equal(sanitizePetActionPreviewOptions({ soundVolume: -1 }).soundVolume, 0)

  const summary = createPetPackMutationResult({
    pack: {
      id: 'w26',
      displayName: 'W26',
      version: '1.0.0',
      source: 'local',
      rootPath: '/tmp/w26',
      rigSummary: {
        partCount: 2,
        boneCount: 1,
        ikCount: 0,
        animationCount: 1,
        requiresCubismCore: false,
        parts: [{ id: 'head', label: '头部' }, { id: '__proto__', label: 'bad' }],
        skins: ['default', 'royal', '__proto__']
      }
    }
  }, { activePackId: 'w26', packs: [] }).pack.rigSummary
  assert.deepEqual(summary.parts, [{ id: 'head', label: '头部' }])
  assert.deepEqual(summary.skins, ['default', 'royal'])

  const h = await createRendererMotionHarness({
    actions: [{ id: 'idle', label: 'Idle', loop: true }]
  })
  const calls = []
  h.context.__w26Calls = calls
  vm.runInNewContext(`
    petStage.setAction = (id, opts) => { __w26Calls.push(['setAction', id, opts]); return true; };
    petStage.setSkin = (s) => { __w26Calls.push(['setSkin', s]); return true; };
    petStage.setSoundVolume = (v) => { __w26Calls.push(['setSoundVolume', v]); return v; };
    petStage.setPosePart = (p) => { __w26Calls.push(['setPosePart', p]); return true; };
    petStage.autoFrameCamera = (m) => { __w26Calls.push(['autoFrameCamera', m]); return {}; };
    petStage.resetCamera = () => { __w26Calls.push(['resetCamera']); return {}; };
  `, h.context)

  h.apiCallbacks.animationsChanged({
    renderMode: 'live2d-open',
    defaultAction: 'idle',
    clickAction: 'idle',
    stagePreset: { soundVolume: 0.35 },
    actions: [{ id: 'idle', label: 'Idle', loop: true }]
  })
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(vm.runInNewContext('state.soundVolume', h.context), 0.35)

  h.apiCallbacks.action({ actionId: '', motionGroup: 'TapBody', motionIndex: 1, skin: 'royal', soundVolume: 0.5 })
  assert.equal(vm.runInNewContext('state.soundVolume', h.context), 0.5)
  assert.ok(calls.some((c) => c[0] === 'setSkin' && c[1] === 'royal'))
  assert.ok(calls.some((c) => c[0] === 'setSoundVolume' && c[1] === 0.5))
  assert.ok(calls.some((c) => c[0] === 'setAction' && c[1] === 'TapBody' && c[2]?.motionIndex === 1))

  h.apiCallbacks.menuCommand({ command: 'pose', groupId: 'outfit', partId: 'b' })
  h.apiCallbacks.menuCommand({ command: 'skin', skin: 'winter' })
  h.apiCallbacks.menuCommand({ command: 'camera', mode: 'portrait' })
  h.apiCallbacks.menuCommand({ command: 'camera', mode: 'reset' })
  assert.ok(calls.some((c) => c[0] === 'setPosePart' && c[1]?.groupId === 'outfit' && c[1]?.partId === 'b'))
  assert.ok(calls.some((c) => c[0] === 'setSkin' && c[1] === 'winter'))
  assert.ok(calls.some((c) => c[0] === 'autoFrameCamera' && c[1] === 'portrait'))
  assert.ok(calls.some((c) => c[0] === 'resetCamera'))
})

test('Wave 27: pet-service transport sanitization, renderer timeScale/paused/seekMotionMs routing, and motion/UserData directive security', async () => {
  const { sanitizePetActionPreviewOptions } = require('../../apps/desktop/src/services/pet-service')
  assert.deepEqual(
    sanitizePetActionPreviewOptions({ timeScale: 1.5, paused: true, seekMotionMs: 250 }),
    { timeScale: 1.5, paused: true, seekMotionMs: 250 }
  )
  assert.equal(sanitizePetActionPreviewOptions({ timeScale: 99 }).timeScale, 4)
  assert.equal(sanitizePetActionPreviewOptions({ timeScale: 0.01 }).timeScale, 0.1)
  assert.equal(sanitizePetActionPreviewOptions({ seekMotionMs: -50 }).seekMotionMs, 0)

  const h = await createRendererMotionHarness({
    actions: [{ id: 'idle', label: 'Idle', loop: true }]
  })
  const calls = []
  h.context.__w27Calls = calls
  vm.runInNewContext(`
    petStage.setTimeScale = (v) => { __w27Calls.push(['timeScale', v]); return v; };
    petStage.setPaused = (v) => { __w27Calls.push(['paused', v]); return v; };
    petStage.seekMotion = (v) => { __w27Calls.push(['seek', v]); return v; };
    petStage.setExpression = (e) => { __w27Calls.push(['expr', e]); };
    petStage.setPhysicsImpulse = (x, y) => { __w27Calls.push(['impulse', x, y]); };
  `, h.context)

  h.apiCallbacks.animationsChanged({
    renderMode: 'live2d-open',
    defaultAction: 'idle',
    clickAction: 'idle',
    stagePreset: { timeScale: 1.25 },
    actions: [{ id: 'idle', label: 'Idle', loop: true }]
  })
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(vm.runInNewContext('state.timeScale', h.context), 1.25)

  h.apiCallbacks.action({ actionId: '', timeScale: 0.5, paused: true, seekMotionMs: 400 })
  assert.equal(vm.runInNewContext('state.timeScale', h.context), 0.5)
  assert.equal(vm.runInNewContext('state.paused', h.context), true)
  assert.ok(calls.some((c) => c[0] === 'timeScale' && c[1] === 0.5))
  assert.ok(calls.some((c) => c[0] === 'paused' && c[1] === true))
  assert.ok(calls.some((c) => c[0] === 'seek' && c[1] === 400))

  // Directive parsing: valid expr / impulse / say, rejects __proto__ and plain metadata
  assert.deepEqual({ ...vm.runInNewContext('applyStageDirective("expr:happy")', h.context) }, { matched: true, kind: 'expression' })
  assert.deepEqual({ ...vm.runInNewContext('applyStageDirective("expr:__proto__")', h.context) }, { matched: false })
  assert.deepEqual({ ...vm.runInNewContext('applyStageDirective("impulse:12,-5")', h.context) }, { matched: true, kind: 'impulse' })
  assert.deepEqual({ ...vm.runInNewContext('applyStageDirective("say:hi")', h.context) }, { matched: true, kind: 'say' })
  assert.deepEqual({ ...vm.runInNewContext('applyStageDirective("head-meta")', h.context) }, { matched: false })
  assert.ok(calls.some((c) => c[0] === 'expr' && c[1] === 'happy'))
  assert.ok(calls.some((c) => c[0] === 'impulse' && c[1] === 12 && c[2] === -5))
})

test('Wave 28: pet-service stageTint sanitization, renderer stageTint dispatch & extended directives (skin/pose/tint/camera)', async () => {
  const { sanitizePetActionPreviewOptions } = require('../../apps/desktop/src/services/pet-service')
  assert.deepEqual(
    sanitizePetActionPreviewOptions({ stageTint: { opacity: 0.01, multiplyColor: '#ff8040', screenColor: [0.1, 2, -0.5] } }),
    { stageTint: { opacity: 0.1, multiplyColor: [1, 0.502, 0.251], screenColor: [0.1, 1, 0] } }
  )
  assert.deepEqual(sanitizePetActionPreviewOptions({ stageTint: { reset: true } }), { stageTint: { reset: true } })
  assert.deepEqual(sanitizePetActionPreviewOptions({ stageTint: { multiplyColor: 'invalid' } }), {})

  const h = await createRendererMotionHarness({
    actions: [{ id: 'idle', label: 'Idle', loop: true }]
  })
  const calls = []
  h.context.__w28Calls = calls
  vm.runInNewContext(`
    petStage.setStageTint = (v) => { __w28Calls.push(['setStageTint', v]); return v; };
    petStage.resetStageTint = () => { __w28Calls.push(['resetStageTint']); };
    petStage.setSkin = (s) => { __w28Calls.push(['setSkin', s]); };
    petStage.setPosePart = (p) => { __w28Calls.push(['setPosePart', p]); };
    petStage.autoFrameCamera = (m) => { __w28Calls.push(['autoFrameCamera', m]); };
    petStage.resetCamera = () => { __w28Calls.push(['resetCamera']); };
  `, h.context)

  h.apiCallbacks.animationsChanged({
    renderMode: 'live2d-open',
    defaultAction: 'idle',
    clickAction: 'idle',
    actions: [{ id: 'idle', label: 'Idle', loop: true }]
  })
  await new Promise((resolve) => setImmediate(resolve))

  h.apiCallbacks.action({ actionId: '', stageTint: { opacity: 0.72, multiplyColor: [0.8, 0.9, 1] } })
  h.apiCallbacks.action({ actionId: '', stageTint: { reset: true } })
  assert.ok(calls.some((c) => c[0] === 'setStageTint' && c[1]?.opacity === 0.72))
  assert.ok(calls.some((c) => c[0] === 'resetStageTint'))

  // Extended directives & prototype guards
  assert.deepEqual({ ...vm.runInNewContext('applyStageDirective("skin:winter")', h.context) }, { matched: true, kind: 'skin' })
  assert.deepEqual({ ...vm.runInNewContext('applyStageDirective("skin:__proto__")', h.context) }, { matched: false })
  assert.deepEqual({ ...vm.runInNewContext('applyStageDirective("pose:hat")', h.context) }, { matched: true, kind: 'pose' })
  assert.deepEqual({ ...vm.runInNewContext('applyStageDirective("pose:outfit:b")', h.context) }, { matched: true, kind: 'pose' })
  assert.deepEqual({ ...vm.runInNewContext('applyStageDirective("pose:__proto__:b")', h.context) }, { matched: false })
  assert.deepEqual({ ...vm.runInNewContext('applyStageDirective("tint:#ff8844")', h.context) }, { matched: true, kind: 'tint' })
  assert.deepEqual({ ...vm.runInNewContext('applyStageDirective("tint:reset")', h.context) }, { matched: true, kind: 'tint' })
  assert.deepEqual({ ...vm.runInNewContext('applyStageDirective("tint:not-hex")', h.context) }, { matched: false })
  assert.deepEqual({ ...vm.runInNewContext('applyStageDirective("camera:portrait")', h.context) }, { matched: true, kind: 'camera' })
  assert.deepEqual({ ...vm.runInNewContext('applyStageDirective("camera:full")', h.context) }, { matched: true, kind: 'camera' })
  assert.deepEqual({ ...vm.runInNewContext('applyStageDirective("camera:reset")', h.context) }, { matched: true, kind: 'camera' })
  assert.deepEqual({ ...vm.runInNewContext('applyStageDirective("camera:bad")', h.context) }, { matched: false })
  assert.ok(calls.some((c) => c[0] === 'setSkin' && c[1] === 'winter'))
  assert.ok(calls.some((c) => c[0] === 'setPosePart' && c[1] === 'hat'))
  assert.ok(calls.some((c) => c[0] === 'setPosePart' && c[1]?.groupId === 'outfit' && c[1]?.partId === 'b'))
  assert.ok(calls.some((c) => c[0] === 'setStageTint' && c[1]?.multiplyColor === '#ff8844'))
  assert.ok(calls.some((c) => c[0] === 'autoFrameCamera' && c[1] === 'portrait'))
  assert.ok(calls.some((c) => c[0] === 'autoFrameCamera' && c[1] === 'full'))
  assert.ok(calls.some((c) => c[0] === 'resetCamera'))
})

test('Wave 31: pet-service overlayExpressions sanitization & renderer expr+ directive routing', async () => {
  const { sanitizePetActionPreviewOptions } = require('../../apps/desktop/src/services/pet-service')
  assert.deepEqual(
    sanitizePetActionPreviewOptions({ overlayExpressions: ['blush', '__proto__', 'wink', 'blush', 'constructor'] }),
    { overlayExpressions: ['blush', 'wink'] }
  )
  assert.deepEqual(sanitizePetActionPreviewOptions({ overlayExpressions: [] }), { overlayExpressions: [] })

  const h = await createRendererMotionHarness({
    actions: [{ id: 'idle', label: 'Idle', loop: true }]
  })
  const calls = []
  h.context.__w31Calls = calls
  vm.runInNewContext(`
    petStage.setOverlayExpressions = (list) => { __w31Calls.push(list); return list; };
  `, h.context)

  h.apiCallbacks.animationsChanged({
    renderMode: 'live2d-open',
    defaultAction: 'idle',
    clickAction: 'idle',
    actions: [{ id: 'idle', label: 'Idle', loop: true }]
  })
  await new Promise((resolve) => setImmediate(resolve))

  h.apiCallbacks.action({ actionId: '', overlayExpressions: ['blush', 'wink'] })
  assert.deepEqual(JSON.parse(JSON.stringify(calls.at(-1))), ['blush', 'wink'])

  assert.deepEqual({ ...vm.runInNewContext('applyStageDirective("expr+:blush+happy+__proto__")', h.context) }, { matched: true, kind: 'overlay-expr' })
  assert.deepEqual(JSON.parse(JSON.stringify(calls.at(-1))), ['blush', 'happy'])
  assert.deepEqual({ ...vm.runInNewContext('applyStageDirective("expr+:none")', h.context) }, { matched: true, kind: 'overlay-expr' })
  assert.deepEqual(JSON.parse(JSON.stringify(calls.at(-1))), [])
})
