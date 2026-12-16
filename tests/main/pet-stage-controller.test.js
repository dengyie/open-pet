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

test('RigEvaluator supports warpGrid 2D FFD, keyframe interpolation modes, multi-segment physics, lip-sync vowel modulation, and blendMode/clippingMask emission', () => {
  const { createRigEvaluator } = require('../../apps/desktop/src/stage/rig-evaluator.js')
  const rig = buildLive2DOpenRig({
    layers: [
      { id: 'eye_l', image: 'layers/eye_l.png', x: 80, y: 60, width: 40, height: 30 },
      { id: 'pupil_l', image: 'layers/pupil_l.png', x: 90, y: 65, width: 20, height: 20 },
      { id: 'front_hair', image: 'layers/hair.png', x: 60, y: 20, width: 120, height: 100 }
    ],
    canvas: { width: 256, height: 256 }
  })

  // Add warpGrid deformer on front_hair
  rig.parts[2].blendMode = 'multiply'
  rig.parts[1].clippingMask = ['eye_l']
  rig.parts[1].blendMode = 'screen'
  rig.parts[2].deformers = [{
    parameterId: 'ParamAngleX',
    points: [
      { value: 0 },
      {
        value: 30,
        warpGrid: {
          cols: 1,
          rows: 1,
          bounds: { x: 60, y: 20, width: 120, height: 100 },
          // 2x2 lattice deltas: top-left(0,0), top-right(0,0), bottom-left(20,0), bottom-right(20,10)
          deltas: [0, 0, 0, 0, 20, 0, 20, 10]
        }
      }
    ]
  }]

  // Add interpolation modes on animation tracks
  rig.animations.stepTest = {
    durationMs: 1000,
    loop: false,
    parameters: {
      ParamAngleZ: [
        { timeMs: 0, value: 0, interpolation: 'step' },
        { timeMs: 1000, value: 10 }
      ],
      ParamBodyAngleX: [
        { timeMs: 0, value: 0, interpolation: 'ease-in-out' },
        { timeMs: 1000, value: 10 }
      ]
    }
  }

  // Add multi-segment physics chain on front_hair
  rig.physics = [{
    id: 'hair_multi',
    partId: 'front_hair',
    segments: 3,
    inputParams: [{ id: 'ParamAngleX', weight: 1 }],
    stiffness: 24,
    damping: 0.35,
    maxAngleDeg: 25,
    gravity: 1,
    windScale: 0.5
  }]

  const evaluator = createRigEvaluator(rig)
  const stepMid = evaluator.step({
    timeMs: 250,
    actionId: 'stepTest',
    parameterOverrides: { ParamAngleX: 30 },
    lipSync: 0.8,
    vowel: 'i'
  })

  // Step interpolation holds 0 before 1000ms
  assert.equal(stepMid.parameters.ParamAngleZ, 0)
  // Cubic ease-in-out at t=0.25 is 4*(0.25^3)*10 = 0.625 (less than linear 2.5)
  assert.ok(Math.abs(stepMid.parameters.ParamBodyAngleX - 0.625) < 1e-4)

  // Vowel 'i' modulates both ParamMouthOpenY (0.8 * 0.55) and ParamMouthForm (> 0.5)
  assert.ok(Math.abs(stepMid.parameters.ParamMouthOpenY - 0.44) < 1e-4)
  assert.ok(stepMid.parameters.ParamMouthForm > 0.6)

  // Vowel 'u' rounds mouth negative ParamMouthForm
  const uStep = evaluator.step({ timeMs: 0, lipSync: 1.0, vowel: 'u' })
  assert.ok(uStep.parameters.ParamMouthForm < -0.5)

  // Multi-segment physics emits segments[]
  assert.equal(stepMid.physicsState.hair_multi.segments.length, 3)

  // drawList emits blendMode and clippingMask and warpGrid shifts bottom-right vertex
  const eyeItem = stepMid.drawList.find((d) => d.id === 'eye_l')
  const pupilItem = stepMid.drawList.find((d) => d.id === 'pupil_l')
  const hairItem = stepMid.drawList.find((d) => d.id === 'front_hair')
  assert.equal(eyeItem.blendMode, 'normal')
  assert.equal(pupilItem.blendMode, 'screen')
  assert.deepEqual(pupilItem.clippingMask, ['eye_l'])
  assert.equal(hairItem.blendMode, 'multiply')

  const origLastY = rig.parts[2].mesh.vertices[rig.parts[2].mesh.vertices.length - 1]
  const deformedLastY = hairItem.vertices[hairItem.vertices.length - 1]
  assert.ok(deformedLastY > origLastY + 5, 'warpGrid bottom-right delta should deform bottom-right Y vertex')
})

test('OpenRigStage renders clippingMask and blendMode in Canvas2D and WebGL2, crossfades over fadeInMs, and invokes onHitArea hook', async () => {
  const rig = buildLive2DOpenRig({
    layers: [
      { id: 'eye_l', image: 'layers/eye_l.png', x: 60, y: 60, width: 80, height: 60 },
      { id: 'pupil_l', image: 'layers/pupil_l.png', x: 80, y: 70, width: 40, height: 40 }
    ],
    canvas: { width: 256, height: 256 }
  })
  rig.parts[1].clippingMask = ['eye_l']
  rig.parts[1].blendMode = 'multiply'
  rig.animations.waving.fadeInMs = 200

  // 1) Canvas2D clip + composite + onHitArea + crossfade
  const ops = []
  const compositeOps = []
  const canvas2d = {
    width: 256,
    height: 256,
    style: {},
    getContext: (type) => (type === '2d' ? {
      clearRect: () => {},
      save: () => ops.push('save'),
      restore: () => ops.push('restore'),
      beginPath: () => ops.push('beginPath'),
      moveTo: () => {},
      lineTo: () => {},
      closePath: () => {},
      clip: () => ops.push('clip'),
      transform: () => {},
      drawImage: () => ops.push('drawImage'),
      set globalAlpha(_v) {},
      set globalCompositeOperation(v) { compositeOps.push(v) }
    } : null),
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 256, height: 256 })
  }
  const hitResults = []
  const stage2d = createOpenRigStage({
    canvas: canvas2d,
    fetchJson: async () => rig,
    loadImage: async () => ({ width: 80, height: 60 }),
    scheduleFrame: () => 1,
    cancelScheduledFrame: () => {},
    onHitArea: (hit) => hitResults.push(hit)
  })
  await stage2d.load({ defaultAction: 'idle', model: { entryUrl: 'file:///pack/rig.json', baseUrl: 'file:///pack/' } })
  assert.ok(compositeOps.includes('multiply'))
  assert.ok(ops.filter((op) => op === 'clip').length > 2)

  // Trigger hitTest with notify (default true) and without notify (hover mode)
  stage2d.hitTest(100, 90, { notify: false })
  assert.equal(hitResults.length, 0)
  const hit = stage2d.hitTest(100, 90)
  assert.equal(hit.hit, true)
  assert.equal(hitResults.length, 1)

  // Switch action with fadeInMs crossfade and render mid-fade
  stage2d.setAction('waving', { fadeInMs: 400 })
  const midEval = stage2d.renderNow(Date.now() + 100)
  assert.ok(midEval.drawList.length === 2)
  stage2d.dispose()

  // 2) WebGL2 stencil clipping + blendMode
  const glCalls = []
  const webglCanvas = {
    width: 256,
    height: 256,
    style: {},
    getContext: (type) => (type === 'webgl2' ? {
      VERTEX_SHADER: 1,
      FRAGMENT_SHADER: 2,
      COMPILE_STATUS: 3,
      LINK_STATUS: 4,
      TEXTURE_2D: 5,
      TEXTURE0: 6,
      TEXTURE_WRAP_S: 7,
      TEXTURE_WRAP_T: 8,
      TEXTURE_MIN_FILTER: 9,
      TEXTURE_MAG_FILTER: 10,
      CLAMP_TO_EDGE: 11,
      LINEAR: 12,
      RGBA: 13,
      UNSIGNED_BYTE: 14,
      UNPACK_FLIP_Y_WEBGL: 0x9240,
      ARRAY_BUFFER: 15,
      ELEMENT_ARRAY_BUFFER: 16,
      DYNAMIC_DRAW: 17,
      FLOAT: 18,
      UNSIGNED_SHORT: 19,
      TRIANGLES: 20,
      COLOR_BUFFER_BIT: 21,
      STENCIL_BUFFER_BIT: 22,
      BLEND: 23,
      STENCIL_TEST: 24,
      ALWAYS: 25,
      EQUAL: 26,
      KEEP: 27,
      REPLACE: 28,
      FUNC_ADD: 29,
      SRC_ALPHA: 30,
      ONE_MINUS_SRC_ALPHA: 31,
      ONE: 32,
      DST_COLOR: 33,
      ONE_MINUS_SRC_COLOR: 34,
      createShader: () => ({}),
      shaderSource: () => {},
      compileShader: () => {},
      getShaderParameter: () => true,
      deleteShader: () => {},
      createProgram: () => ({}),
      attachShader: () => {},
      linkProgram: () => {},
      getProgramParameter: () => true,
      deleteProgram: () => {},
      getAttribLocation: () => 0,
      getUniformLocation: () => ({}),
      createBuffer: () => ({}),
      deleteBuffer: () => {},
      createTexture: () => ({}),
      deleteTexture: () => {},
      bindTexture: () => {},
      pixelStorei: (...a) => glCalls.push(['pixelStorei', ...a]),
      texParameteri: () => {},
      texImage2D: () => {},
      viewport: () => {},
      clearColor: () => {},
      clearStencil: () => {},
      clear: () => {},
      enable: (cap) => glCalls.push(['enable', cap]),
      disable: (cap) => glCalls.push(['disable', cap]),
      colorMask: (...a) => glCalls.push(['colorMask', ...a]),
      stencilFunc: (...a) => glCalls.push(['stencilFunc', ...a]),
      stencilOp: (...a) => glCalls.push(['stencilOp', ...a]),
      blendEquation: () => {},
      blendFuncSeparate: (...a) => glCalls.push(['blendFuncSeparate', ...a]),
      useProgram: () => {},
      uniform1f: () => {},
      uniform2f: () => {},
      activeTexture: () => {},
      bindBuffer: () => {},
      bufferData: () => {},
      enableVertexAttribArray: () => {},
      vertexAttribPointer: () => {},
      drawElements: () => glCalls.push(['drawElements'])
    } : null),
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 256, height: 256 })
  }
  const stageGl = createOpenRigStage({
    canvas: webglCanvas,
    fetchJson: async () => rig,
    loadImage: async () => ({ width: 80, height: 60 }),
    scheduleFrame: () => 1,
    cancelScheduledFrame: () => {}
  })
  await stageGl.load({ defaultAction: 'idle', model: { entryUrl: 'file:///pack/rig.json', baseUrl: 'file:///pack/' } })
  assert.equal(stageGl.getState().rendererKind, 'webgl2')
  assert.ok(glCalls.some((c) => c[0] === 'enable' && c[1] === 24), 'WebGL2 STENCIL_TEST must be enabled for clippingMask')
  assert.ok(glCalls.some((c) => c[0] === 'blendFuncSeparate' && c[1] === 33), 'WebGL2 multiply blend mode uses DST_COLOR')
  stageGl.dispose()
})

test('PetStageController forwards cubismCoreUrl and vowel lip-sync, and renderer routes HitArea clicks and RMS lip-sync', async () => {
  const fs = require('node:fs')
  const path = require('node:path')
  const vm = require('node:vm')

  const receivedConfigs = []
  const lipSyncCalls = []
  const controller = createPetStageController({
    canvas: createMockCanvas(),
    catEl: { style: {} },
    cubismStageFactory: () => ({
      load: async (cfg) => { receivedConfigs.push(cfg); return { ok: true } },
      setLipSync: (lvl, dur, vowel) => lipSyncCalls.push({ lvl, dur, vowel }),
      resize: () => {},
      getState: () => ({ loaded: true }),
      dispose: () => {}
    })
  })

  await controller.configure({
    renderMode: 'live2d-cubism',
    defaultAction: 'idle',
    cubismCoreUrl: 'file:///user/live2dcubismcore.min.js',
    model: { modelJsonUrl: 'file:///pack/model3.json', canvasWidth: 256, canvasHeight: 256 }
  }, 0.5)
  assert.equal(receivedConfigs[0].model.cubismCoreUrl, 'file:///user/live2dcubismcore.min.js')
  controller.setLipSync(0.7, 900, 'o')
  assert.deepEqual(lipSyncCalls[0], { lvl: 0.7, dur: 900, vowel: 'o' })
  controller.dispose()

  // Verify renderer.js HitArea click routing + RMS/vowel lipSync forwarding
  const rendererSrc = fs.readFileSync(path.join(__dirname, '..', '..', 'apps', 'desktop', 'renderer.js'), 'utf8')
  const stageCalls = { expressions: [], actions: [], lipSyncs: [], hitTests: [] }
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

  let currentHit = { hit: true, areaId: 'Head', partId: 'head' }
  const timers = []
  const apiCallbacks = {}
  const context = {
    console,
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
      clearTimeout() {},
      setTimeout: (cb, delay) => { timers.push({ cb, delay }); return timers.length },
      setInterval() { return 1 },
      addEventListener() {},
      OpenPetPetStage: {
        createPetStageController: () => ({
          isSpriteMode: () => false,
          getMode: () => 'live2d-open',
          configure: async () => ({ mode: 'live2d-open' }),
          setScale() {},
          setAction: (id, opts) => { stageCalls.actions.push({ id, opts }); return true },
          setExpression: (expr) => stageCalls.expressions.push(expr),
          setLookAt() {},
          setLipSync: (level, durationMs, vowel) => stageCalls.lipSyncs.push({ level, durationMs, vowel }),
          setPhysicsImpulse() {},
          hitTest: (x, y, opts) => { stageCalls.hitTests.push({ x, y, opts }); return currentHit },
          dispose() {}
        })
      },
      petAPI: {
        getAnimations: async () => ({
          renderMode: 'live2d-open',
          defaultAction: 'idle',
          clickAction: 'waving',
          actions: [
            { id: 'idle', label: 'Idle', loop: true },
            { id: 'waving', label: 'Wave', loop: false }
          ],
          model: { entryUrl: 'file:///rig.json', canvasWidth: 256, canvasHeight: 256 }
        }),
        getBounds: async () => ({ x: 0, y: 0, width: 256, height: 256 }),
        getMovementState: async () => ({}),
        setViewport() {},
        setMousePassthrough() {},
        recordAppLog() {},
        onSettingsChanged() {},
        onPetSay: (cb) => { apiCallbacks.say = cb },
        onPetAction() {},
        onAnimationsChanged() {},
        onPetMenuCommand() {}
      }
    }
  }
  context.window.document = context.document
  context.globalThis = context
  vm.runInNewContext(rendererSrc, context, { filename: 'renderer.js' })
  await new Promise((resolve) => setImmediate(resolve))

  // Head click -> happy expression
  vm.runInNewContext('handlePetClick({ clientX: 120, clientY: 70 })', context)
  const headTimer = timers.filter((t) => t.delay === 220).at(-1)
  headTimer.cb()
  assert.ok(stageCalls.expressions.includes('happy'))

  // Body click -> surprised expression + clickAction
  currentHit = { hit: true, areaId: 'Body', partId: 'body' }
  vm.runInNewContext('handlePetClick({ clientX: 120, clientY: 180 })', context)
  const bodyTimer = timers.filter((t) => t.delay === 220).at(-1)
  bodyTimer.cb()
  assert.ok(stageCalls.expressions.includes('surprised'))
  assert.ok(stageCalls.actions.some((a) => a.id === 'waving'))

  // Companion RMS + vowel speech forwarding
  apiCallbacks.say({ rms: 0.64, durationMs: 420, vowel: 'e', text: 'Hello' })
  const lastLip = stageCalls.lipSyncs.at(-1)
  assert.equal(lastLip.level, 0.64)
  assert.equal(lastLip.durationMs, 420)
  assert.equal(lastLip.vowel, 'e')
})

test('OpenRigStage loads inline model.rigData without fetchJson, rejects malformed non-rig JSON, and resets UNPACK_FLIP_Y_WEBGL', async () => {
  const rig = buildLive2DOpenRig({
    layers: [{ id: 'body', image: 'layers/body.png', x: 40, y: 40, width: 120, height: 120 }],
    canvas: { width: 256, height: 256 }
  })
  const glCalls = []
  const glCanvas = {
    width: 256,
    height: 256,
    style: {},
    getContext: (type) => (type === 'webgl2' ? {
      VERTEX_SHADER: 1,
      FRAGMENT_SHADER: 2,
      COMPILE_STATUS: 3,
      LINK_STATUS: 4,
      TEXTURE_2D: 5,
      TEXTURE0: 6,
      TEXTURE_WRAP_S: 7,
      TEXTURE_WRAP_T: 8,
      TEXTURE_MIN_FILTER: 9,
      TEXTURE_MAG_FILTER: 10,
      CLAMP_TO_EDGE: 11,
      LINEAR: 12,
      RGBA: 13,
      UNSIGNED_BYTE: 14,
      UNPACK_FLIP_Y_WEBGL: 0x9240,
      ARRAY_BUFFER: 15,
      ELEMENT_ARRAY_BUFFER: 16,
      DYNAMIC_DRAW: 17,
      FLOAT: 18,
      UNSIGNED_SHORT: 19,
      TRIANGLES: 20,
      COLOR_BUFFER_BIT: 21,
      STENCIL_BUFFER_BIT: 22,
      BLEND: 23,
      STENCIL_TEST: 24,
      ALWAYS: 25,
      EQUAL: 26,
      KEEP: 27,
      REPLACE: 28,
      FUNC_ADD: 29,
      SRC_ALPHA: 30,
      ONE_MINUS_SRC_ALPHA: 31,
      ONE: 32,
      DST_COLOR: 33,
      ONE_MINUS_SRC_COLOR: 34,
      createShader: () => ({}),
      shaderSource: () => {},
      compileShader: () => {},
      getShaderParameter: () => true,
      deleteShader: () => {},
      createProgram: () => ({}),
      attachShader: () => {},
      linkProgram: () => {},
      getProgramParameter: () => true,
      deleteProgram: () => {},
      getAttribLocation: () => 0,
      getUniformLocation: () => ({}),
      createBuffer: () => ({}),
      deleteBuffer: () => {},
      createTexture: () => ({}),
      deleteTexture: () => {},
      bindTexture: () => {},
      pixelStorei: (...a) => glCalls.push(['pixelStorei', ...a]),
      texParameteri: () => {},
      texImage2D: () => {},
      viewport: () => {},
      clearColor: () => {},
      clearStencil: () => {},
      clear: () => {},
      enable: () => {},
      disable: () => {},
      colorMask: () => {},
      stencilFunc: () => {},
      stencilOp: () => {},
      blendEquation: () => {},
      blendFuncSeparate: () => {},
      useProgram: () => {},
      uniform1f: () => {},
      uniform2f: () => {},
      activeTexture: () => {},
      bindBuffer: () => {},
      bufferData: () => {},
      enableVertexAttribArray: () => {},
      vertexAttribPointer: () => {},
      drawElements: () => glCalls.push(['drawElements'])
    } : null),
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 256, height: 256 })
  }

  let fetchCalls = 0
  const stage = createOpenRigStage({
    canvas: glCanvas,
    fetchJson: async () => {
      fetchCalls += 1
      return { skeleton: { spine: '4.2.10' } }
    },
    loadImage: async () => ({ width: 120, height: 120 }),
    scheduleFrame: () => 1,
    cancelScheduledFrame: () => {}
  })

  const res = await stage.load({
    defaultAction: 'idle',
    model: { baseUrl: 'file:///spine-pack/', rigData: rig }
  })
  assert.equal(res.ok, true)
  assert.equal(fetchCalls, 0)
  assert.ok(glCalls.some((c) => c[0] === 'pixelStorei' && c[1] === 0x9240 && c[2] === false))
  assert.ok(glCalls.some((c) => c[0] === 'drawElements'))
  stage.dispose()

  const badStage = createOpenRigStage({
    canvas: glCanvas,
    fetchJson: async () => ({ skeleton: { spine: '4.2.10' } }),
    loadImage: async () => ({ width: 64, height: 64 }),
    scheduleFrame: () => 1,
    cancelScheduledFrame: () => {}
  })
  await assert.rejects(
    () => badStage.load({ defaultAction: 'idle', model: { entryUrl: 'file:///bad/chibi.json', baseUrl: 'file:///bad/' } }),
    /Invalid openpet-rig-v1 document/
  )
  badStage.dispose()
})

test('RigEvaluator and OpenRigStage smoothly crossfade expressions, apply exponential lookAt damping, and emit idle micro-saccade', async () => {
  const { createRigEvaluator } = require('../../apps/desktop/src/stage/rig-evaluator.js')
  const rig = buildLive2DOpenRig({
    layers: [
      { id: 'mouth_normal', image: 'layers/mouth_n.png', x: 96, y: 120, width: 64, height: 32 },
      { id: 'mouth_happy', image: 'layers/mouth_h.png', x: 96, y: 120, width: 64, height: 32 }
    ],
    canvas: { width: 256, height: 256 }
  })
  rig.parts[1].opacity = 0
  rig.expressions = {
    normal: {
      parameters: { ParamMouthForm: 0, ParamBrowLY: 0 },
      partOpacity: { mouth_normal: 1, mouth_happy: 0 }
    },
    happy: {
      parameters: { ParamMouthForm: 0.8, ParamBrowLY: 0.6 },
      partOpacity: { mouth_normal: 0, mouth_happy: 1 }
    },
    shy: {
      parameters: { ParamMouthForm: 0.2, ParamBrowLY: -0.4 },
      partOpacity: { mouth_normal: 0.2, mouth_happy: 0.8 }
    }
  }

  // 1. Direct synchronous RigEvaluator.step({ expression }) without previousExpression stays instant
  const evaluator = createRigEvaluator(rig)
  const directHappy = evaluator.step({ expression: 'happy' })
  assert.equal(directHappy.parameters.ParamMouthForm, 0.8)
  assert.equal(directHappy.drawList.find((d) => d.id === 'mouth_happy')?.opacity, 1)
  assert.equal(directHappy.drawList.find((d) => d.id === 'mouth_normal'), undefined)

  // 2. RigEvaluator expression crossfade blends both parameters and partOpacity
  const midCrossfade = evaluator.step({
    expression: 'happy',
    previousExpression: 'normal',
    expressionBlendAlpha: 0.5
  })
  assert.ok(Math.abs(midCrossfade.parameters.ParamMouthForm - 0.4) < 1e-5)
  assert.ok(Math.abs(midCrossfade.parameters.ParamBrowLY - 0.3) < 1e-5)
  assert.ok(Math.abs(midCrossfade.drawList.find((d) => d.id === 'mouth_normal').opacity - 0.5) < 1e-5)
  assert.ok(Math.abs(midCrossfade.drawList.find((d) => d.id === 'mouth_happy').opacity - 0.5) < 1e-5)

  const happyToShy = evaluator.step({
    expression: 'shy',
    previousExpression: 'happy',
    expressionBlendAlpha: 0.5
  })
  assert.ok(Math.abs(happyToShy.parameters.ParamMouthForm - 0.5) < 1e-5)
  assert.ok(Math.abs(happyToShy.parameters.ParamBrowLY - 0.1) < 1e-5)
  assert.ok(Math.abs(happyToShy.drawList.find((d) => d.id === 'mouth_normal').opacity - 0.1) < 1e-5)
  assert.ok(Math.abs(happyToShy.drawList.find((d) => d.id === 'mouth_happy').opacity - 0.9) < 1e-5)

  // 3. OpenRigStage expression crossfade + exponential lookAt damping + subtle idle micro-saccade
  const stage = createOpenRigStage({
    canvas: createMockCanvas(),
    fetchJson: async () => rig,
    loadImage: async () => ({ width: 64, height: 32 }),
    scheduleFrame: () => 1,
    cancelScheduledFrame: () => {}
  })
  await stage.load({ defaultAction: 'idle', model: { entryUrl: 'file:///rig/rig.json', baseUrl: 'file:///rig/' } })

  const t0 = Date.now()
  const sacc1 = stage.renderNow(t0 + 400)
  const sacc2 = stage.renderNow(t0 + 1100)
  assert.ok(Math.abs(sacc1.parameters.ParamEyeBallX) <= 0.05 && Math.abs(sacc1.parameters.ParamEyeBallY) <= 0.05)
  assert.ok(Math.abs(sacc2.parameters.ParamEyeBallX) <= 0.05)
  assert.notEqual(sacc1.parameters.ParamEyeBallX, sacc2.parameters.ParamEyeBallX)

  stage.setLookAt(1, -0.5)
  const earlyLook = stage.renderNow(t0 + 1125)
  assert.ok(earlyLook.parameters.ParamEyeBallX > 0.25 && earlyLook.parameters.ParamEyeBallX < 0.65, `expected damped lookAtX, got ${earlyLook.parameters.ParamEyeBallX}`)
  const lateLook = stage.renderNow(t0 + 1245)
  assert.ok(lateLook.parameters.ParamEyeBallX > 0.85 && lateLook.parameters.ParamEyeBallX <= 1)
  const settledLook = stage.renderNow(t0 + 1600)
  assert.equal(settledLook.parameters.ParamEyeBallX, 1)
  assert.equal(settledLook.parameters.ParamEyeBallY, -0.5)

  const tExpr = Date.now()
  stage.setExpression('happy', { fadeMs: 300 })
  const midExpr = stage.renderNow(tExpr + 150)
  assert.ok(midExpr.parameters.ParamMouthForm > 0.25 && midExpr.parameters.ParamMouthForm < 0.55, `expected mid expression fade ~0.4, got ${midExpr.parameters.ParamMouthForm}`)
  const doneExpr = stage.renderNow(tExpr + 350)
  assert.equal(doneExpr.parameters.ParamMouthForm, 0.8)
  stage.dispose()
})

test('renderer.js resets lookAt on pointerleave and applies landing physics impulse after drag pointerup', async () => {
  const fs = require('node:fs')
  const path = require('node:path')
  const vm = require('node:vm')

  const rendererSrc = fs.readFileSync(path.join(__dirname, '..', '..', 'apps', 'desktop', 'renderer.js'), 'utf8')
  const stageCalls = { lookAts: [], physicsImpulses: [], dragEnded: 0 }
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

  const context = {
    console,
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
      clearTimeout() {},
      setTimeout: () => 1,
      setInterval() { return 1 },
      addEventListener() {},
      OpenPetPetStage: {
        createPetStageController: () => ({
          isSpriteMode: () => false,
          getMode: () => 'live2d-open',
          configure: async () => ({ mode: 'live2d-open' }),
          setScale() {},
          setAction: () => true,
          setExpression() {},
          setLookAt: (nx, ny) => stageCalls.lookAts.push([nx, ny]),
          setLipSync() {},
          setPhysicsImpulse: (vx, vy) => stageCalls.physicsImpulses.push([vx, vy]),
          hitTest: () => ({ hit: true, areaId: 'Head', partId: 'head' }),
          dispose() {}
        })
      },
      petAPI: {
        getAnimations: async () => ({
          renderMode: 'live2d-open',
          defaultAction: 'idle',
          clickAction: 'waving',
          actions: [{ id: 'idle', label: 'Idle', loop: true }],
          model: { entryUrl: 'file:///rig.json', canvasWidth: 256, canvasHeight: 256 }
        }),
        getBounds: async () => ({ x: 100, y: 100, width: 256, height: 256 }),
        getMovementState: async () => ({}),
        setPosition() {},
        dragEnded: () => { stageCalls.dragEnded += 1 },
        setViewport() {},
        setMousePassthrough() {},
        recordAppLog() {},
        onSettingsChanged() {},
        onPetSay() {},
        onPetAction() {},
        onAnimationsChanged() {},
        onPetMenuCommand() {}
      }
    }
  }
  context.window.document = context.document
  context.globalThis = context
  vm.runInNewContext(rendererSrc, context, { filename: 'renderer.js' })
  await new Promise((resolve) => setImmediate(resolve))

  // Pointer move near right edge steers gaze, pointerleave resets lookAt to center (0, 0)
  elements.pet.listeners.pointermove[0]({ clientX: 256, clientY: 128, screenX: 356, screenY: 228 })
  assert.ok(stageCalls.lookAts.at(-1)[0] > 0.9)
  elements.pet.listeners.pointerleave[0]({ clientX: 260, clientY: 128, screenX: 360, screenY: 228 })
  assert.deepEqual(stageCalls.lookAts.at(-1), [0, 0])

  // Dragging and releasing injects landing physics bounce (0, 18)
  await elements.pet.listeners.pointerdown[0]({ button: 0, pointerId: 7, clientX: 120, clientY: 120, screenX: 220, screenY: 220 })
  await new Promise((resolve) => setImmediate(resolve))
  elements.pet.listeners.pointermove[1]({ pointerId: 7, clientX: 145, clientY: 135, screenX: 245, screenY: 235 })
  elements.pet.listeners.pointerup[0]({ pointerId: 7, clientX: 145, clientY: 135, screenX: 245, screenY: 235 })
  assert.equal(stageCalls.dragEnded, 1)
  assert.deepEqual(stageCalls.physicsImpulses.at(-1), [0, 18])

  // Simple click without movement does NOT inject landing bounce
  const impulseCountAfterDrag = stageCalls.physicsImpulses.length
  await elements.pet.listeners.pointerdown[0]({ button: 0, pointerId: 8, clientX: 120, clientY: 120, screenX: 220, screenY: 220 })
  await new Promise((resolve) => setImmediate(resolve))
  elements.pet.listeners.pointerup[0]({ pointerId: 8, clientX: 120, clientY: 120, screenX: 220, screenY: 220 })
  assert.equal(stageCalls.physicsImpulses.length, impulseCountAfterDrag)
})
