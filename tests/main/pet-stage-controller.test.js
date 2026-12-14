const test = require('node:test')
const assert = require('node:assert/strict')

const { buildLive2DOpenRig, buildSkeletonSpineRig } = require('../../packages/shared/runtime/rig/auto-rigger.cjs')
const { createOpenRigStage } = require('../../apps/desktop/src/stage/open-rig-stage.js')
const { createLive2DCubismStage } = require('../../apps/desktop/src/stage/live2d-cubism-stage.js')
const { createPetStageController } = require('../../apps/desktop/src/stage/pet-stage-controller.js')

const createMockCanvas = () => {
  const ops = []
  const ctx = {
    clearRect: (...a) => ops.push(['clearRect', ...a]),
    save: () => ops.push(['save']),
    restore: () => ops.push(['restore']),
    beginPath: () => {},
    moveTo: () => {},
    lineTo: () => {},
    closePath: () => {},
    clip: () => {},
    transform: () => {},
    drawImage: () => ops.push(['drawImage']),
    set globalAlpha(_v) {}
  }
  return {
    ops,
    width: 256,
    height: 256,
    style: {},
    getContext: (type) => (type === '2d' ? ctx : null),
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 128, height: 128 })
  }
}

test('OpenRigStage loads rig, renders frames with Canvas2D fallback, responds to lookAt/lipSync/impulse, and hitTests accurately', async () => {
  const canvas = createMockCanvas()
  const rig = buildLive2DOpenRig({
    layers: [
      { id: 'body', image: 'layers/body.png', x: 80, y: 120, width: 100, height: 120 },
      { id: 'face', image: 'layers/face.png', x: 80, y: 40, width: 100, height: 100 }
    ],
    canvas: { width: 256, height: 256 }
  })
  const completed = []
  const stage = createOpenRigStage({
    canvas,
    fetchJson: async () => rig,
    loadImage: async () => ({ width: 100, height: 100 }),
    scheduleFrame: () => 42,
    cancelScheduledFrame: () => {},
    onActionComplete: (clip) => completed.push(clip)
  })

  const loaded = await stage.load({
    defaultAction: 'idle',
    model: { entryUrl: 'file:///pack/rig.json', baseUrl: 'file:///pack/' }
  })
  assert.equal(loaded.ok, true)
  assert.equal(stage.getState().rendererKind, 'canvas2d')
  assert.ok(canvas.ops.some((op) => op[0] === 'drawImage'))

  stage.setLookAt(0.5, -0.4)
  stage.setLipSync(0.8, 1200)
  stage.setPhysicsImpulse(12, -5)
  stage.setExpression('happy')
  stage.setAction('waving')
  const state = stage.getState()
  assert.equal(state.currentAction, 'waving')
  assert.equal(state.currentExpression, 'happy')
  assert.equal(state.lookAtX, 0.5)

  assert.equal(stage.hitTest(64, 50).hit, true)
  assert.equal(stage.hitTest(-10, -10).hit, false)

  stage.dispose()
  assert.equal(stage.getState().loaded, false)
})

test('Live2DCubismStage falls back cleanly with core-missing diagnostic when proprietary Core is absent and detects Core when installed', async () => {
  const canvas = createMockCanvas()
  const diagnostics = []
  const missingCoreStage = createLive2DCubismStage({
    canvas,
    getCubismCore: () => null,
    loadImage: async () => ({ width: 128, height: 128 }),
    onDiagnostic: (d) => diagnostics.push(d)
  })
  const fallbackRes = await missingCoreStage.load({
    defaultAction: 'idle',
    model: { modelJsonUrl: 'file:///hiyori/Hiyori.model3.json', previewUrl: 'file:///hiyori/preview.png' }
  })
  assert.equal(fallbackRes.mode, 'preview-fallback')
  assert.equal(fallbackRes.coreAvailable, false)
  assert.ok(diagnostics.some((d) => d.event === 'live2d.cubism.core-missing'))

  const withCoreStage = createLive2DCubismStage({
    canvas,
    getCubismCore: () => ({ Version: 5 }),
    loadImage: async () => ({ width: 128, height: 128 }),
    onDiagnostic: (d) => diagnostics.push(d)
  })
  const readyRes = await withCoreStage.load({
    defaultAction: 'idle',
    model: { modelJsonUrl: 'file:///hiyori/Hiyori.model3.json' }
  })
  assert.equal(readyRes.mode, 'cubism-core')
  assert.equal(readyRes.coreAvailable, true)
})

test('PetStageController dispatches cleanly across sprite-atlas, live2d-open, skeleton-spine, and live2d-cubism', async () => {
  const canvas = createMockCanvas()
  const catEl = { style: {} }
  const viewports = []
  const spineRig = buildSkeletonSpineRig({
    layers: [{ id: 'body', image: 'layers/body.png', x: 60, y: 60, width: 120, height: 120 }],
    canvas: { width: 256, height: 256 }
  })

  const controller = createPetStageController({
    canvas,
    catEl,
    onViewport: (v) => viewports.push(v),
    openRigStageFactory: (opts) => createOpenRigStage({
      ...opts,
      fetchJson: async () => spineRig,
      loadImage: async () => ({ width: 120, height: 120 }),
      scheduleFrame: () => 1,
      cancelScheduledFrame: () => {}
    }),
    cubismStageFactory: (opts) => createLive2DCubismStage({
      ...opts,
      getCubismCore: () => null,
      loadImage: async () => ({ width: 120, height: 120 })
    })
  })

  // Start in sprite-atlas (legacy DOM visible, canvas hidden)
  await controller.configure({ renderMode: 'sprite-atlas', defaultAction: 'idle', actions: [] }, 0.5)
  assert.equal(controller.isSpriteMode(), true)
  assert.equal(canvas.style.display, 'none')
  assert.equal(catEl.style.display, '')

  // Switch to skeleton-spine
  await controller.configure({
    renderMode: 'skeleton-spine',
    defaultAction: 'idle',
    model: { entryUrl: 'file:///spine/rig.json', baseUrl: 'file:///spine/', canvasWidth: 256, canvasHeight: 256 }
  }, 0.5)
  assert.equal(controller.isSpriteMode(), false)
  assert.equal(canvas.style.display, 'block')
  assert.equal(catEl.style.display, 'none')
  assert.ok(viewports.length >= 1)
  assert.equal(controller.setAction('walking', { expression: 'focused' }), true)

  // Switch to live2d-cubism fallback
  await controller.configure({
    renderMode: 'live2d-cubism',
    defaultAction: 'idle',
    model: { modelJsonUrl: 'file:///l2d/Hiyori.model3.json', previewUrl: 'file:///l2d/preview.png', canvasWidth: 256, canvasHeight: 256 }
  }, 0.5)
  assert.equal(controller.getMode(), 'live2d-cubism')

  // Switch back to sprite-atlas cleanly
  await controller.configure({ renderMode: 'sprite-atlas', defaultAction: 'idle', actions: [] }, 0.5)
  assert.equal(controller.isSpriteMode(), true)
  assert.equal(canvas.style.display, 'none')
  assert.equal(catEl.style.display, '')
  controller.dispose()
})
