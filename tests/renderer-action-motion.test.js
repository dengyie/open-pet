const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const path = require('node:path')

const harness = async ({ stopMotion = async () => {}, random = () => 0.9 } = {}) => {
  const elements = {}, callbacks = {}, timers = [], motionStarts = [], moves = []
  const style = () => ({ setProperty() {} })
  for (const id of ['pet', 'cat', 'bubble', 'menu', 'custom-cursor-overlay']) elements[id] = {
    style: style(), classList: { add() {}, remove() {}, contains() { return false } },
    addEventListener() {}, setPointerCapture() {}, appendChild() {}
  }
  const actions = [{ id: 'idle', sprite: 'idle.webp', loop: true, frameCount: 1, frameMs: 100, frameWidth: 192, frameHeight: 208 },
    { id: 'jumping', sprite: 'jump.webp', loop: false, frameCount: 120, frameMs: 50, frameWidth: 300, frameHeight: 208, atlas: { columns: 8, rows: 15 }, motion: { type: 'jump' } },
    ...['running-right', 'running-left'].map(id => ({ id, sprite: 'run.webp', loop: true, frameCount: 48, frameMs: 42, frameWidth: 192, frameHeight: 208, atlas: { columns: 8, rows: 6 } }))]
  // Keep Math.random deterministic inside the isolated VM realm (tickWalk / toggleWalk).
  const context = { console, Math: Object.create(Math, { random: { value: random, writable: true, configurable: true } }), document: { getElementById: id => elements[id], documentElement: { style: style() }, body: { style: style() } }, window: {
    Image: class { set src(value) { this.onload?.() } },
    innerWidth: 104, innerHeight: 176, clearTimeout() {}, setTimeout: cb => { timers.push(cb); return timers.length }, setInterval() {}, addEventListener() {},
    OpenPetActionMotion: { createActionMotionController: options => {
      callbacks.turn = options.onTurn
      callbacks.complete = options.onComplete
      return { start: async action => { motionStarts.push(action.id) }, stop: stopMotion }
    } },
    petAPI: { getAnimations: async () => ({ actions, defaultAction: 'idle', clickAction: 'idle' }), getMovementState: async () => ({ atLeft: true }),
      setViewport() {}, setMousePassthrough() {}, recordAppLog() {}, onSettingsChanged() {}, onPetSay() {}, onAnimationsChanged() {},
      onPetAction: cb => { callbacks.action = cb }, onPetMenuCommand() {}, getBounds: async () => ({ x: 0, y: 0 }), moveBy: async delta => { moves.push(delta); return { x: 0, y: 0 } } }
  } }
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../apps/desktop/renderer.js'), 'utf8'), context)
  await Promise.resolve(); await Promise.resolve()
  return { context, elements, callbacks, motionStarts, moves }
}

test('native video atlases advance onto the next row instead of sampling outside the image', async () => {
  const h = await harness()
  h.callbacks.action({ actionId: 'running-right' })
  vm.runInNewContext('state.frameIndex = 8; renderCurrentFrame()', h.context)
  assert.equal(h.elements.cat.style.backgroundPositionX, '0px')
  assert.equal(h.elements.cat.style.backgroundPositionY, '-104px')
  vm.runInNewContext('state.frameIndex = 47; renderCurrentFrame()', h.context)
  assert.equal(h.elements.cat.style.backgroundPositionX, '-672px')
  assert.equal(h.elements.cat.style.backgroundPositionY, '-520px')
})

test('walking uses directional video frames with a single movement driver', async () => {
  const h = await harness()
  await vm.runInNewContext('toggleWalk()', h.context)
  assert.equal(vm.runInNewContext('state.action', h.context), 'running-right')
  assert.equal(h.motionStarts.includes('running-right'), false)
  await vm.runInNewContext('tickWalk()', h.context)
  assert.equal(h.moves.length, 1)
  assert.equal(h.moves[0].x, 2)
  await vm.runInNewContext('tickWalk()', h.context)
  assert.equal(h.moves[1].x, 2, 'sprite-atlas walk keeps constant speed without ramp')
  vm.runInNewContext('turnWalk()', h.context)
  assert.equal(vm.runInNewContext('state.action', h.context), 'running-left')
  await vm.runInNewContext('toggleWalk()', h.context)
  assert.equal(vm.runInNewContext('state.action', h.context), 'idle')
})

test('boundary sprite switch preserves the existing run controller', async () => {
  const h = await harness()
  h.callbacks.action({ actionId: 'running-right' })
  const starts = h.motionStarts.length
  h.callbacks.turn(-1)
  assert.equal(vm.runInNewContext('state.action', h.context), 'running-left')
  assert.equal(h.motionStarts.length, starts)
})

test('extra horizontal jump canvas does not reduce the displayed body scale', async () => {
  const h = await harness()
  const dims = vm.runInNewContext('getDisplayDimensions({ frameWidth: 336, frameHeight: 208, motion: { type: "jump" } })', h.context)
  assert.equal(dims.fitScale, 1)
  assert.equal(dims.height, 208)
  assert.equal(dims.width, 336)
  assert.ok(vm.runInNewContext('getDisplayDimensions({ frameWidth: 336, frameHeight: 208 }).fitScale', h.context) < 1, 'ordinary large sprites retain the existing display cap')
})

test('movement completion cannot skip the final jumping pose before its frame duration elapses', async () => {
  const h = await harness()
  h.callbacks.action({ actionId: 'jumping' })
  vm.runInNewContext('state.frameIndex = 118; renderCurrentFrame()', h.context)
  h.callbacks.complete('jumping')
  assert.equal(vm.runInNewContext('state.action', h.context), 'jumping', 'motion timer must not preempt the frame player')
  vm.runInNewContext('tickFrame()', h.context)
  assert.equal(vm.runInNewContext('state.frameIndex', h.context), 119)
  assert.equal(vm.runInNewContext('state.action', h.context), 'jumping', 'canonical landing frame must be displayed')
  vm.runInNewContext('tickFrame()', h.context)
  assert.equal(vm.runInNewContext('state.action', h.context), 'idle')
  h.callbacks.action({ actionId: 'running-right' })
  h.callbacks.complete('running-right')
  assert.equal(vm.runInNewContext('state.action', h.context), 'idle', 'looping running still ends when motion completes')
})

test('pointer release during native motion cancellation cannot resurrect a drag', async () => {
  const stopped = Promise.withResolvers()
  const h = await harness({ stopMotion: () => stopped.promise })
  const down = vm.runInNewContext('onPointerDown({ button: 0, pointerId: 7, clientX: 10, clientY: 10, screenX: 50, screenY: 50 })', h.context)
  assert.equal(vm.runInNewContext('state.drag.pointerId', h.context), 7)
  vm.runInNewContext('onPointerUp({ pointerId: 7, clientX: 10, clientY: 10, screenX: 50, screenY: 50 })', h.context)
  stopped.resolve()
  await down
  assert.equal(vm.runInNewContext('state.drag', h.context), null)
})

const createMotionControllerHarness = () => {
  const { createActionMotionController } = require('../apps/desktop/src/shared/pet-action-motion')
  let clock = 0
  let scheduled = null
  const position = { x: 100, y: 200 }
  const moves = []
  const ticks = []
  const turns = []
  const completes = []
  let nextHitX = false

  const controller = createActionMotionController({
    now: () => clock,
    schedule: cb => { scheduled = cb; return 1 },
    cancel: () => { scheduled = null },
    runDurationMs: () => 1000,
    getBounds: async () => ({ ...position }),
    moveBy: async delta => {
      moves.push(delta)
      position.x += delta.x
      position.y += delta.y
      const hitX = nextHitX
      nextHitX = false
      return { ...position, hitX }
    },
    onTurn: direction => turns.push(direction),
    onTick: tick => ticks.push(tick),
    onComplete: actionId => completes.push(actionId)
  })

  const stepAt = async at => {
    clock = at
    const cb = scheduled
    scheduled = null
    await cb?.()
  }

  return {
    controller,
    position,
    moves,
    ticks,
    turns,
    completes,
    stepAt,
    setClock: v => { clock = v },
    triggerHitX: () => { nextHitX = true }
  }
}

test('non-sprite jump uses durationMs when frameCount/frameDurations are absent and emits full onTick phases', async () => {
  const h = createMotionControllerHarness()
  await h.controller.start({ id: 'jumping', durationMs: 1000, motion: { type: 'jump', height: 80 } }, 1)

  assert.equal(h.ticks[0].phase, 'anticipation')
  assert.equal(h.ticks[0].progress, 0)
  assert.equal(h.ticks[0].airborne, true)

  await h.stepAt(100)
  assert.equal(h.ticks.at(-1).phase, 'anticipation')
  assert.equal(h.ticks.at(-1).airborne, true)

  await h.stepAt(300)
  assert.equal(h.ticks.at(-1).phase, 'ascent')
  assert.ok(h.ticks.at(-1).vy < 0)
  assert.ok(h.position.y < 200)

  await h.stepAt(450)
  assert.equal(h.ticks.at(-1).phase, 'ascent')

  await h.stepAt(600)
  assert.equal(h.ticks.at(-1).phase, 'descent')
  assert.ok(h.ticks.at(-1).vy > 0)

  await h.stepAt(900)
  assert.equal(h.ticks.at(-1).phase, 'land')
  assert.equal(h.ticks.at(-1).airborne, true)

  await h.stepAt(1000)
  assert.equal(h.position.y, 200)
  assert.equal(h.ticks.at(-1).phase, 'landed')
  assert.equal(h.ticks.at(-1).landed, true)
  assert.equal(h.ticks.at(-1).airborne, false)
  assert.equal(h.ticks.at(-1).landingImpact, 0.75)
  assert.deepEqual(h.completes, ['jumping'])
})

test('motion.type walk uses default speed 85, emits move/stop ticks, and bounces on hitX', async () => {
  const h = createMotionControllerHarness()
  await h.controller.start({ id: 'walking', motion: { type: 'walk' } }, 1)

  await h.stepAt(100)
  assert.equal(h.moves.at(-1).x, 8.5)
  assert.deepEqual(h.ticks.at(-1), {
    actionId: 'walking',
    type: 'walk',
    phase: 'move',
    progress: 0.1,
    direction: 1,
    vx: 85,
    vy: 0,
    airborne: false,
    landed: false,
    landingImpact: 0
  })

  h.triggerHitX()
  await h.stepAt(200)
  assert.deepEqual(h.turns, [-1])
  assert.equal(h.ticks.at(-1).direction, -1)
  assert.equal(h.ticks.at(-1).vx, -85)

  await h.stepAt(1000)
  assert.equal(h.ticks.at(-1).phase, 'stop')
  assert.equal(h.ticks.at(-1).vx, 0)
  assert.equal(h.ticks.at(-1).type, 'walk')
  assert.deepEqual(h.completes, ['walking'])
})

test('stop({ restore: false }) during jump does not restore height or emit landed impact', async () => {
  const h = createMotionControllerHarness()
  await h.controller.start({ id: 'jumping', durationMs: 1000, motion: { type: 'jump', height: 60 } }, 1)
  await h.stepAt(400)
  const midY = h.position.y
  assert.ok(midY < 200)

  await h.controller.stop({ restore: false })
  assert.equal(h.position.y, midY)
  assert.equal(h.ticks.some(t => t.landed), false)
})

test('jumpHeightAt uses grounded anticipation crouch, parabolic arc peaking at 1.0, and landing squash', () => {
  const { jumpHeightAt } = require('../apps/desktop/src/shared/pet-action-motion')
  const action = { id: 'jumping', durationMs: 1000 }
  const motion = { type: 'jump', height: 80 }

  assert.equal(jumpHeightAt(action, motion, 0), 0)
  assert.equal(jumpHeightAt(action, motion, 100), 0)
  assert.equal(jumpHeightAt(action, motion, 140), 0)

  const ascent = jumpHeightAt(action, motion, 320)
  assert.ok(Math.abs(ascent - 0.75) < 1e-9, `expected 0.75 at t=320, got ${ascent}`)
  const peak = jumpHeightAt(action, motion, 500)
  assert.ok(Math.abs(peak - 1.0) < 1e-9, `expected 1.0 peak at t=500, got ${peak}`)
  const descent = jumpHeightAt(action, motion, 680)
  assert.ok(Math.abs(descent - 0.75) < 1e-9, `expected 0.75 at t=680, got ${descent}`)

  assert.equal(jumpHeightAt(action, motion, 860), 0)
  assert.equal(jumpHeightAt(action, motion, 950), 0)
  assert.equal(jumpHeightAt(action, motion, 1000), 0)
  assert.equal(jumpHeightAt(action, motion, 1200), 0)

  const trajAction = { id: 'jumping', frameCount: 3, frameMs: 100 }
  const trajMotion = { type: 'jump', trajectory: [0.2, 0.8, 0.1] }
  assert.ok(Math.abs(jumpHeightAt(trajAction, trajMotion, 50) - 0.5) < 1e-9)
})

test('horizontal walk/run supports optional motion.accelMs ramp and preserves constant speed when unset or <= 0', async () => {
  const h = createMotionControllerHarness()
  await h.controller.start({ id: 'running-right', motion: { type: 'run', speed: 200, accelMs: 400 } }, 1)

  await h.stepAt(50)
  assert.ok(Math.abs(h.moves.at(-1).x - 2.5) < 1e-9)
  assert.ok(Math.abs(h.ticks.at(-1).vx - 50) < 1e-9)

  await h.stepAt(200)
  assert.ok(Math.abs(h.moves.at(-1).x - 10) < 1e-9)
  assert.ok(Math.abs(h.ticks.at(-1).vx - 100) < 1e-9)

  await h.stepAt(400)
  assert.ok(Math.abs(h.moves.at(-1).x - 20) < 1e-9)
  assert.ok(Math.abs(h.ticks.at(-1).vx - 200) < 1e-9)

  await h.stepAt(600)
  assert.ok(Math.abs(h.ticks.at(-1).vx - 200) < 1e-9)
  await h.controller.stop()

  const hNoAccel = createMotionControllerHarness()
  await hNoAccel.controller.start({ id: 'running-right', motion: { type: 'run', speed: 200, accelMs: 0 } }, 1)
  await hNoAccel.stepAt(50)
  assert.equal(hNoAccel.moves.at(-1).x, 10)
  assert.equal(hNoAccel.ticks.at(-1).vx, 200)
})

test('computeThrowGlideStep applies gravity, drag, speed clamping, and finite fallbacks', () => {
  const { computeThrowGlideStep } = require('../apps/desktop/src/shared/pet-action-motion')

  const step = computeThrowGlideStep({ vx: 600, vy: -200, dtMs: 33 })
  assert.ok(Number.isFinite(step.dx) && step.dx > 0)
  assert.ok(Number.isFinite(step.dy) && step.dy < 0)
  assert.ok(step.nextVx > 0 && step.nextVx < 600)
  assert.ok(step.nextVy > -200 && step.nextVy < 0)

  const clamped = computeThrowGlideStep({ vx: 5000, vy: -5000, dtMs: 50, maxSpeed: 1000 })
  assert.ok(Math.hypot(clamped.nextVx, clamped.nextVy) <= 1000.001)
  assert.ok(Math.abs(clamped.dx) <= 100 && Math.abs(clamped.dy) <= 100)

  const zero = computeThrowGlideStep({ vx: Number.NaN, vy: Number.POSITIVE_INFINITY, dtMs: -20 })
  assert.deepEqual(zero, { dx: 0, dy: 0, nextVx: 0, nextVy: 0 })
})

test('startThrowGlide moves along throw arc, bounces on hitX, settles on duration/low speed, and cancels cleanly', async () => {
  const h = createMotionControllerHarness()
  await h.controller.startThrowGlide({ vx: 800, vy: -150, scale: 0.5, maxDurationMs: 200 })

  assert.equal(h.controller.isActive(), true)
  assert.deepEqual(h.controller.snapshot(), { actionId: 'throw', type: 'throw' })
  assert.equal(h.ticks[0].type, 'throw')
  assert.equal(h.ticks[0].phase, 'glide')
  assert.equal(h.ticks[0].airborne, true)
  assert.equal(h.ticks[0].direction, 1)

  await h.stepAt(33)
  assert.ok(h.moves.at(-1).x > 0)
  assert.ok(h.moves.at(-1).y < 0)
  assert.equal(h.ticks.at(-1).phase, 'glide')

  h.triggerHitX()
  await h.stepAt(66)
  assert.deepEqual(h.turns, [-1])
  assert.equal(h.ticks.at(-1).phase, 'bounce')
  assert.equal(h.ticks.at(-1).direction, -1)
  assert.equal(h.ticks.at(-1).landingImpact, 0.4)
  assert.ok(h.ticks.at(-1).vx < 0)

  await h.stepAt(210)
  assert.equal(h.controller.isActive(), false)
  assert.equal(h.controller.snapshot(), null)
  assert.equal(h.ticks.at(-1).phase, 'landed')
  assert.equal(h.ticks.at(-1).airborne, false)
  assert.equal(h.ticks.at(-1).progress, 1)
  assert.equal(h.ticks.at(-1).vx, 0)
  assert.equal(h.ticks.at(-1).vy, 0)
  assert.deepEqual(h.completes, ['throw'])

  // Stopping mid-glide cancels cleanly without throwing
  await h.controller.startThrowGlide({ vx: 500, vy: 0, scale: 1, maxDurationMs: 650 })
  await h.stepAt(243)
  assert.equal(h.controller.isActive(), true)
  await h.controller.stop()
  assert.equal(h.controller.isActive(), false)
  assert.equal(h.ticks.at(-1).phase, 'stop')
  await h.controller.stop()
})
