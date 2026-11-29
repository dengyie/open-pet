const test = require('node:test')
const assert = require('node:assert/strict')
const { createActionMotionController } = require('../../apps/desktop/src/shared/pet-action-motion')

const harness = () => {
  let clock = 0, next = null
  const position = { x: 200, y: 300 }, moves = []
  const controller = createActionMotionController({
    now: () => clock,
    schedule: callback => { next = callback; return 1 },
    cancel: () => { next = null },
    getBounds: async () => ({ ...position }),
    moveBy: async delta => {
      moves.push(delta)
      position.x += delta.x
      position.y += delta.y
      return { ...position }
    }
  })
  const tick = async at => { clock = at; const callback = next; next = null; await callback?.() }
  return { controller, position, moves, tick }
}

test('directional running moves the actual window; stationary working does not', async () => {
  const h = harness()
  await h.controller.start({ id: 'running-right', motion: { type: 'run', speed: 100 } }, 1)
  await h.tick(100)
  assert.equal(h.position.x, 210)
  await h.controller.start({ id: 'running-left', motion: { type: 'run', speed: 100 } }, 1)
  await h.tick(200)
  assert.equal(h.position.x, 200)
  await h.controller.start({ id: 'running', kind: 'working' }, 1)
  await h.tick(300)
  assert.equal(h.position.x, 200)
})

test('jump moves upward and lands exactly at its starting position', async () => {
  const h = harness()
  await h.controller.start({ id: 'jumping', frameCount: 10, frameMs: 100, motion: { type: 'jump', height: 60 } }, 1)
  await h.tick(500)
  assert.equal(h.position.y, 240)
  assert.equal(h.moves.at(-1).motion, 'jump')
  await h.tick(1000)
  assert.equal(h.position.y, 300)
})

test('switching actions restores an interrupted jump before running', async () => {
  const h = harness()
  await h.controller.start({ id: 'jumping', frameCount: 10, frameMs: 100 }, 1)
  await h.tick(500)
  assert.ok(h.position.y < 300)
  await h.controller.start({ id: 'running-right' }, 1)
  assert.equal(h.position.y, 300)
  await h.tick(600)
  assert.ok(h.position.x > 200)
})

test('source jump timing is interpolated without changing stationary poses', async () => {
  const h = harness()
  await h.controller.start({ id: 'jumping', frameCount: 4, frameMs: 100,
    motion: { type: 'jump', height: 40, trajectory: [0, 0, 1, 0] } }, 1)
  await h.tick(50)
  assert.equal(h.position.y, 300)
  await h.tick(200)
  assert.equal(h.position.y, 260)
  await h.controller.stop()
  assert.equal(h.position.y, 300)
})

test('a rapid action switch waits for the interrupted jump landing', async () => {
  let clock = 0, next, releaseBounds
  const position = { x: 200, y: 300 }
  let delayBounds = false
  const controller = createActionMotionController({ now: () => clock,
    schedule: cb => { next = cb; return 1 }, cancel: () => { next = null },
    getBounds: async () => {
      if (delayBounds) await new Promise(resolve => { releaseBounds = resolve })
      return { ...position }
    },
    moveBy: async delta => { position.x += delta.x; position.y += delta.y; return { ...position } }
  })
  await controller.start({ id: 'jumping', frameCount: 10, frameMs: 100 })
  clock = 500; await next()
  delayBounds = true
  const firstSwitch = controller.start({ id: 'idle' })
  await Promise.resolve(); await Promise.resolve()
  const secondSwitch = controller.start({ id: 'running-right' })
  await Promise.resolve(); await Promise.resolve(); await Promise.resolve()
  assert.equal(controller.isActive(), false, 'new action must await the pending landing')
  delayBounds = false; releaseBounds()
  await Promise.all([firstSwitch, secondSwitch])
  assert.equal(position.y, 300)
  assert.equal(controller.snapshot().actionId, 'running-right')
})

test('running turns at a boundary without extending its duration', async () => {
  let clock = 0, next, direction
  const moves = [], position = { x: 200, y: 300 }
  const controller = createActionMotionController({ now: () => clock,
    schedule: cb => { next = cb; return 1 }, cancel: () => { next = null },
    runDurationMs: () => 1000, getBounds: async () => position,
    onTurn: d => { direction = d },
    moveBy: async delta => { moves.push(delta); return { ...position, hitX: moves.length === 1 } }
  })
  await controller.start({ id: 'running-right' })
  clock = 100; await next()
  assert.equal(direction, -1)
  clock = 200; await next()
  assert.ok(moves.at(-1).x < 0, 'subsequent ticks must move away from the boundary')
  clock = 1000; await next()
  assert.equal(controller.isActive(), false)
})
