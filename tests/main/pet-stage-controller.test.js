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

test('PetStageController forwards inspector overrides, runtime options, inspector state, and motionIndex safely across sprite and rig modes', async () => {
  const calls = {
    actions: [],
    setOverrides: [],
    clearOverrides: [],
    clearAllCount: 0,
    runtimeOptions: []
  }
  const inspectorSnapshot = {
    renderMode: 'live2d-cubism',
    parameters: [{ id: 'ParamAngleX', value: 12 }],
    overrides: { ParamAngleX: 12 }
  }

  const controller = createPetStageController({
    canvas: createMockCanvas(),
    catEl: { style: {} },
    openRigStageFactory: () => ({
      load: async () => ({ ok: true }),
      resize: () => {},
      getState: () => ({ loaded: true }),
      dispose: () => {}
    }),
    cubismStageFactory: () => ({
      load: async () => ({ ok: true }),
      resize: () => {},
      setAction: (id, opts) => { calls.actions.push({ id, opts }); return true },
      setParameterOverride: (...args) => { calls.setOverrides.push(args); return true },
      clearParameterOverride: (...args) => { calls.clearOverrides.push(args); return true },
      clearParameterOverrides: () => { calls.clearAllCount += 1 },
      setRuntimeOptions: (...args) => { calls.runtimeOptions.push(args); return true },
      getInspectorState: () => inspectorSnapshot,
      getState: () => ({ loaded: true }),
      dispose: () => {}
    })
  })

  // Guarded in default sprite-atlas mode
  assert.equal(controller.setParameterOverride('ParamAngleX', 15), false)
  assert.equal(controller.clearParameterOverride('ParamAngleX'), false)
  assert.equal(controller.clearParameterOverrides(), false)
  assert.equal(controller.setRuntimeOptions({ eyeBlink: false }), false)
  assert.equal(controller.getInspectorState(), null)

  // Guarded when adapter omits optional inspector methods
  await controller.configure({
    renderMode: 'live2d-open',
    defaultAction: 'idle',
    model: { entryUrl: 'file:///open/rig.json', baseUrl: 'file:///open/', canvasWidth: 256, canvasHeight: 256 }
  }, 0.5)
  assert.equal(controller.setParameterOverride('ParamAngleX', 10), false)
  assert.equal(controller.clearParameterOverride('ParamAngleX'), false)
  assert.equal(controller.clearParameterOverrides(), false)
  assert.equal(controller.setRuntimeOptions({ eyeBlink: true }), false)
  assert.equal(controller.getInspectorState(), null)

  // Full forwarding in rig/cubism mode, including motionIndex pass-through
  await controller.configure({
    renderMode: 'live2d-cubism',
    defaultAction: 'idle',
    model: { modelJsonUrl: 'file:///l2d/Hiyori.model3.json', canvasWidth: 256, canvasHeight: 256 }
  }, 0.5)
  assert.equal(controller.setAction('TapBody', { expression: 'happy', motionIndex: 2 }), true)
  assert.deepEqual(calls.actions.at(-1), { id: 'TapBody', opts: { expression: 'happy', motionIndex: 2 } })

  assert.equal(controller.setParameterOverride('ParamAngleX', 12), true)
  assert.deepEqual(calls.setOverrides, [['ParamAngleX', 12]])
  assert.equal(controller.clearParameterOverride('ParamAngleX'), true)
  assert.deepEqual(calls.clearOverrides, [['ParamAngleX']])
  assert.equal(controller.clearParameterOverrides(), true)
  assert.equal(calls.clearAllCount, 1)
  assert.equal(controller.setRuntimeOptions({ physicsEnabled: false }), true)
  assert.deepEqual(calls.runtimeOptions, [[{ physicsEnabled: false }]])
  assert.deepEqual(controller.getInspectorState(), inspectorSnapshot)

  // Re-guarded after returning to sprite-atlas
  await controller.configure({ renderMode: 'sprite-atlas', defaultAction: 'idle', actions: [] }, 0.5)
  assert.equal(controller.setParameterOverride('ParamAngleX', 5), false)
  assert.equal(controller.getInspectorState(), null)
  controller.dispose()
})

test('renderer.js dispatches Cubism motionGroup/motionIndex and handles expression menu commands while clearing auto-reset timer', async () => {
  const fs = require('node:fs')
  const path = require('node:path')
  const vm = require('node:vm')

  const rendererSrc = fs.readFileSync(path.join(__dirname, '..', '..', 'apps', 'desktop', 'renderer.js'), 'utf8')
  const stageCalls = { actions: [], expressions: [] }
  const clearedTimerIds = []
  const timers = []
  const apiCallbacks = {}
  const elements = {}
  const style = () => ({ setProperty() {} })
  for (const id of ['pet', 'cat', 'pet-stage-canvas', 'bubble', 'custom-cursor-overlay']) {
    elements[id] = {
      style: style(),
      classList: { add() {}, remove() {}, contains() { return false } },
      addEventListener() {},
      setPointerCapture() {}
    }
  }

  let spriteMode = false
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
      clearTimeout: (id) => { if (id) clearedTimerIds.push(id) },
      setTimeout: (cb, delay) => {
        const id = timers.length + 1
        timers.push({ id, cb, delay })
        return id
      },
      setInterval: () => 1,
      addEventListener() {},
      OpenPetPetStage: {
        createPetStageController: () => ({
          isSpriteMode: () => spriteMode,
          getMode: () => (spriteMode ? 'sprite-atlas' : 'live2d-cubism'),
          configure: async () => ({ mode: 'live2d-cubism' }),
          setScale() {},
          setAction: (id, opts) => { stageCalls.actions.push({ id, opts }); return true },
          setExpression: (expr) => { stageCalls.expressions.push(expr) },
          setLookAt() {},
          setLipSync() {},
          setPhysicsImpulse() {},
          hitTest: () => ({ hit: true, areaId: 'Head', partId: 'head' }),
          dispose() {}
        })
      },
      petAPI: {
        getAnimations: async () => ({
          renderMode: 'live2d-cubism',
          defaultAction: 'idle',
          clickAction: 'tap_body',
          actions: [
            { id: 'idle', label: 'Idle', loop: true, motionGroup: 'Idle', motionIndex: 0 },
            { id: 'tap_body', label: 'Tap', loop: false, motionGroup: 'TapBody', motionIndex: 1, expression: 'happy' }
          ],
          model: {
            modelJsonUrl: 'file:///hiyori/Hiyori.model3.json',
            expressions: ['happy', 'shy'],
            canvasWidth: 256,
            canvasHeight: 256
          }
        }),
        getBounds: async () => ({ x: 0, y: 0, width: 256, height: 256 }),
        getMovementState: async () => ({}),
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

  assert.equal(vm.runInNewContext('state.renderMode', context), 'live2d-cubism')
  assert.deepEqual(JSON.parse(vm.runInNewContext('JSON.stringify(state.expressions)', context)), ['happy', 'shy'])

  // Trigger Cubism action with motionGroup + motionIndex + expression
  apiCallbacks.action({ actionId: 'tap_body' })
  assert.deepEqual(JSON.parse(JSON.stringify(stageCalls.actions.at(-1))), {
    id: 'TapBody',
    opts: { expression: 'happy', motionIndex: 1 }
  })

  // Start temporary expression auto-reset timer, then override via context menu expression command
  vm.runInNewContext('scheduleTemporaryExpression("happy", 1800)', context)
  const pendingTimerId = vm.runInNewContext('state.expressionResetTimer', context)
  assert.ok(pendingTimerId > 0)

  apiCallbacks.menuCommand({ command: 'expression', expression: 'shy' })
  assert.ok(clearedTimerIds.includes(pendingTimerId))
  assert.equal(vm.runInNewContext('state.expressionResetTimer', context), 0)
  assert.equal(stageCalls.expressions.at(-1), 'shy')

  // Guarded when in sprite mode
  const exprCountBeforeSprite = stageCalls.expressions.length
  spriteMode = true
  apiCallbacks.menuCommand({ command: 'expression', expression: 'happy' })
  assert.equal(stageCalls.expressions.length, exprCountBeforeSprite)
})

test('buildRigSummary and ActionService expose enriched inspector metadata across Live2D/Spine formats and handle missing fields gracefully', async () => {
  const fs = require('node:fs')
  const os = require('node:os')
  const path = require('node:path')
  const { pathToFileURL } = require('node:url')
  const { buildRigSummary } = require('../../apps/desktop/src/services/pet-pack/pack-validation')
  const { createActionService } = require('../../apps/desktop/src/services/action-service')

  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-rig-meta-'))
  try {
    // 1. live2d-open with >32 expressions, parameters, hitAreas, physics
    const openDir = path.join(root, 'open-rich')
    fs.mkdirSync(path.join(openDir, 'parts'), { recursive: true })
    fs.writeFileSync(path.join(openDir, 'parts', 'body.png'), 'png')
    const manyExpressions = Object.fromEntries(
      Array.from({ length: 40 }, (_, idx) => [`expr_${idx}`, { parameters: { ParamMouthForm: 0.5 } }])
    )
    fs.writeFileSync(path.join(openDir, 'rig.json'), JSON.stringify({
      schemaVersion: 1,
      format: 'openpet-rig-v1',
      rigType: 'live2d-open',
      canvas: { width: 256, height: 256 },
      parameters: [{ id: 'ParamAngleX', min: -30, default: 0, max: 30 }, { id: 'ParamMouthForm', min: -1, default: 0, max: 1 }],
      bones: [{ id: 'root', parentId: null, x: 128, y: 128 }],
      ikConstraints: [],
      parts: [{ id: 'body', image: 'parts/body.png', x: 64, y: 64, width: 128, height: 128 }],
      physics: [{ id: 'hair', boneId: 'root', inputParams: [], stiffness: 20, damping: 0.4, maxAngleDeg: 20, gravity: 1 }],
      expressions: manyExpressions,
      animations: { idle: { durationMs: 1000, loop: true } },
      hitAreas: [{ id: 'head', x: 0, y: 0, width: 128, height: 128 }]
    }))
    const openPack = {
      rootPath: openDir,
      manifest: {
        schemaVersion: 2,
        renderMode: 'live2d-open',
        id: 'open-rich',
        model: { format: 'openpet-rig-v1', entry: 'rig.json' },
        defaultAction: 'idle',
        clickAction: 'idle',
        actions: [{ id: 'idle', clipId: 'idle', loop: true }]
      }
    }
    const openSummary = buildRigSummary(openPack)
    assert.equal(openSummary.expressionCount, 40)
    assert.equal(openSummary.expressions.length, 32)
    assert.equal(openSummary.expressions[0], 'expr_0')
    assert.equal(openSummary.parameterCount, 2)
    assert.equal(openSummary.hitAreaCount, 1)
    assert.equal(openSummary.hasPhysics, true)

    const openActionConfig = createActionService({ projectRoot: openDir, loadPetPack: () => openPack }).getConfig()
    assert.equal(openActionConfig.model.expressions.length, 32)
    assert.equal(openActionConfig.model.expressions[0], 'expr_0')

    // 2. skeleton-spine (openpet-rig-v1) reads expressions cleanly & handles missing rig gracefully
    const spineOpenPack = {
      rootPath: openDir,
      manifest: {
        schemaVersion: 2,
        renderMode: 'skeleton-spine',
        id: 'spine-open',
        model: { format: 'openpet-rig-v1', entry: 'rig.json' },
        defaultAction: 'idle',
        clickAction: 'idle',
        actions: [{ id: 'idle', clipId: 'idle', loop: true }]
      }
    }
    const spineOpenConfig = createActionService({ projectRoot: openDir, loadPetPack: () => spineOpenPack }).getConfig()
    assert.equal(spineOpenConfig.model.expressions.length, 32)
    const missingRigPack = {
      rootPath: openDir,
      manifest: {
        schemaVersion: 2,
        renderMode: 'live2d-open',
        id: 'missing-rig',
        model: { entry: 'missing.json' },
        defaultAction: 'idle',
        clickAction: 'idle',
        actions: [{ id: 'idle' }]
      }
    }
    assert.equal(createActionService({ projectRoot: openDir, loadPetPack: () => missingRigPack }).getConfig().model.expressions, undefined)

    // 3. skeleton-spine (spine-json) populates open rig summary fields
    const spineDir = path.join(root, 'spine-pack')
    fs.mkdirSync(spineDir, { recursive: true })
    fs.writeFileSync(path.join(spineDir, 'hero.png'), 'png')
    fs.writeFileSync(path.join(spineDir, 'hero.atlas'), '\nhero.png\nsize: 64, 64\nbody\n  bounds: 0, 0, 64, 64\n')
    fs.writeFileSync(path.join(spineDir, 'hero.json'), JSON.stringify({
      skeleton: { spine: '4.2.0', width: 128, height: 128 },
      bones: [{ name: 'root' }],
      slots: [{ name: 'body', bone: 'root', attachment: 'body' }],
      skins: [{ name: 'default', attachments: { body: { body: { width: 64, height: 64 } } } }],
      animations: { idle: {} }
    }))
    const spineSummary = buildRigSummary({
      rootPath: spineDir,
      manifest: {
        schemaVersion: 2,
        renderMode: 'skeleton-spine',
        model: { format: 'spine-json', entry: 'hero.json', atlas: 'hero.atlas' },
        actions: [{ id: 'idle' }]
      }
    })
    assert.equal(spineSummary.parameterCount, 3)
    assert.equal(spineSummary.hitAreaCount, 1)
    assert.equal(spineSummary.expressionCount, 1)
    assert.deepEqual(spineSummary.expressions, ['normal'])

    // 4. live2d-cubism reads Expressions, Motions, Physics, Pose, DisplayInfo, HitAreas, Version
    const cubismDir = path.join(root, 'cubism-rich')
    fs.mkdirSync(path.join(cubismDir, 'model'), { recursive: true })
    fs.writeFileSync(path.join(cubismDir, 'model', 'hero.moc3'), 'moc3')
    fs.writeFileSync(path.join(cubismDir, 'model', 'hero.cdi3.json'), JSON.stringify({
      Version: 3,
      Parameters: [{ Id: 'ParamAngleX', Name: 'Angle X' }, { Id: 'ParamEyeLOpen', Name: 'Eye L' }, { Id: 'ParamMouthOpenY', Name: 'Mouth' }]
    }))
    fs.writeFileSync(path.join(cubismDir, 'model', 'hero.model3.json'), JSON.stringify({
      Version: 4,
      FileReferences: {
        Moc: 'hero.moc3',
        Textures: ['tex0.png'],
        Physics: 'hero.physics3.json',
        Pose: 'hero.pose3.json',
        DisplayInfo: 'hero.cdi3.json',
        Expressions: [
          { Name: 'Smile', File: 'exp/Smile.exp3.json' },
          { Name: 'Blush', File: 'exp/Blush.exp3.json' }
        ],
        Motions: {
          Idle: [{ File: 'motions/idle.motion3.json' }],
          TapBody: [{ File: 'motions/tap0.motion3.json' }, { File: 'motions/tap1.motion3.json' }]
        }
      },
      HitAreas: [{ Id: 'HitAreaHead', Name: 'Head' }, { Id: 'HitAreaBody', Name: 'Body' }]
    }))
    const cubismPack = {
      rootPath: cubismDir,
      manifest: {
        schemaVersion: 2,
        renderMode: 'live2d-cubism',
        id: 'cubism-rich',
        defaultAction: 'idle',
        clickAction: 'tap',
        model: { modelJson: 'model/hero.model3.json' },
        actions: [{ id: 'idle', motionGroup: 'Idle', motionIndex: 0 }]
      }
    }
    const cubismSummary = buildRigSummary(cubismPack, { coreAvailable: true })
    assert.equal(cubismSummary.cubismVersion, 4)
    assert.equal(cubismSummary.expressionCount, 2)
    assert.deepEqual(cubismSummary.expressions, ['Smile', 'Blush'])
    assert.deepEqual(cubismSummary.motionGroups, ['Idle', 'TapBody'])
    assert.equal(cubismSummary.parameterCount, 3)
    assert.equal(cubismSummary.hitAreaCount, 2)
    assert.equal(cubismSummary.hasPhysics, true)
    assert.equal(cubismSummary.hasPose, true)
    assert.equal(cubismSummary.hasDisplayInfo, true)

    const cubismActionConfig = createActionService({ projectRoot: cubismDir, loadPetPack: () => cubismPack }).getConfig()
    assert.equal(cubismActionConfig.model.displayInfoUrl, pathToFileURL(path.join(cubismDir, 'model', 'hero.cdi3.json')).href)
    assert.deepEqual(cubismActionConfig.model.expressions, ['Smile', 'Blush'])
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test('PetStageController forwards setFacing, setMotionState, setAction({ facing, motionState }), and configure({ runtimeOptions, facing, motionState }) safely', async () => {
  const calls = {
    facing: [],
    motionState: [],
    actions: [],
    runtimeOptions: []
  }

  const controller = createPetStageController({
    canvas: createMockCanvas(),
    catEl: { style: {} },
    openRigStageFactory: () => ({
      load: async () => ({ ok: true }),
      resize: () => {},
      getState: () => ({ loaded: true }),
      dispose: () => {}
    }),
    cubismStageFactory: () => ({
      load: async () => ({ ok: true }),
      resize: () => {},
      setAction: (id, opts) => { calls.actions.push({ id, opts }); return true },
      setFacing: (...args) => { calls.facing.push(args); return true },
      setMotionState: (...args) => { calls.motionState.push(args); return true },
      setRuntimeOptions: (...args) => { calls.runtimeOptions.push(args); return { autonomousMicroLife: false } },
      getState: () => ({ loaded: true, facing: -1 }),
      dispose: () => {}
    })
  })

  // Guarded in sprite-atlas mode
  assert.equal(controller.setFacing(-1), false)
  assert.equal(controller.setMotionState({ dragging: true }), false)

  // Guarded when adapter omits optional methods
  await controller.configure({
    renderMode: 'live2d-open',
    defaultAction: 'idle',
    model: { entryUrl: 'file:///open/rig.json', baseUrl: 'file:///open/', canvasWidth: 256, canvasHeight: 256 }
  }, 0.5)
  assert.equal(controller.setFacing(-1), false)
  assert.equal(controller.setMotionState({ moving: true }), false)

  // Full forwarding on configure, direct methods, and setAction
  await controller.configure({
    renderMode: 'live2d-cubism',
    defaultAction: 'idle',
    facing: -1,
    motionState: { moving: true, velocityX: -120 },
    runtimeOptions: { autonomousMicroLife: false },
    model: { modelJsonUrl: 'file:///l2d/Hiyori.model3.json', canvasWidth: 256, canvasHeight: 256 }
  }, 0.5)
  assert.deepEqual(calls.runtimeOptions, [[{ autonomousMicroLife: false }]])
  assert.deepEqual(calls.facing, [[-1]])
  assert.deepEqual(calls.motionState, [[{ moving: true, velocityX: -120 }]])

  assert.equal(controller.setFacing(1), true)
  assert.equal(controller.setMotionState({ petting: 0.9 }), true)
  assert.equal(controller.setAction('walking', { facing: -1, motionState: { moving: true, velocityX: -180 } }), true)
  assert.deepEqual(calls.facing.slice(1), [[1], [-1]])
  assert.deepEqual(calls.motionState.slice(1), [[{ petting: 0.9 }], [{ moving: true, velocityX: -180 }]])

  // Re-guarded when switching back to sprite-atlas
  await controller.configure({ renderMode: 'sprite-atlas', defaultAction: 'idle', actions: [] }, 0.5)
  assert.equal(controller.setFacing(1), false)
  assert.equal(controller.setMotionState({ petting: 1 }), false)
  controller.dispose()
})

test('RigEvaluator and OpenRigStage support smooth setFacing, mirrored hitTest, drag dangle, landing squash-stretch, velocity physics, petting, and autonomousMicroLife', async () => {
  const { createRigEvaluator } = require('../../apps/desktop/src/stage/rig-evaluator.js')

  const rig = buildLive2DOpenRig({
    layers: [
      { id: 'body', image: 'layers/body.png', x: 78, y: 140, width: 100, height: 100 },
      { id: 'face', image: 'layers/face.png', x: 78, y: 40, width: 100, height: 100 },
      { id: 'blush', image: 'layers/blush.png', x: 92, y: 96, width: 72, height: 22 },
      { id: 'eye_l', image: 'layers/eye_l.png', x: 96, y: 78, width: 22, height: 18 },
      { id: 'eye_r', image: 'layers/eye_r.png', x: 138, y: 78, width: 22, height: 18 },
      { id: 'ear_l', image: 'layers/ear_l.png', x: 70, y: 18, width: 26, height: 36 },
      { id: 'front_hair', image: 'layers/front_hair.png', x: 70, y: 26, width: 116, height: 54 },
      { id: 'tail', image: 'layers/tail.png', x: 24, y: 168, width: 56, height: 56 }
    ],
    canvas: { width: 256, height: 256 }
  })
  // Add an off-center right hitArea ahead of generic head to test hitArea rect mirroring rigorously
  rig.hitAreas.unshift({ id: 'cheek_right', x: 146, y: 92, width: 28, height: 24, partIds: ['face', 'blush'] })

  // 1. Direct RigEvaluator tests: mirroring, hitTest, landing squash-stretch, drag dangle, velocity physics, petting, autonomousMicroLife
  const evaluator = createRigEvaluator(rig)
  const rightFaceEval = evaluator.step({ timeMs: 0, actionId: 'idle', facing: 1 })
  const rightFaceHit = evaluator.hitTest(160, 102)
  assert.equal(rightFaceHit.hit, true)
  assert.equal(rightFaceHit.areaId, 'cheek_right')
  assert.equal(evaluator.hitTest(96, 102).areaId, 'head')

  evaluator.reset()
  const leftFaceEval = evaluator.step({ timeMs: 0, actionId: 'idle', facing: -1 })
  const rightFaceX = rightFaceEval.drawList.find((d) => d.id === 'face').vertices[0]
  const leftFaceX = leftFaceEval.drawList.find((d) => d.id === 'face').vertices[0]
  assert.ok(Math.abs((rightFaceX + leftFaceX) - 256) < 1e-4, 'facing -1 mirrors vertices around cw * 0.5')
  const rightTailX = rightFaceEval.drawList.find((d) => d.id === 'tail').vertices[0]
  const leftTailX = leftFaceEval.drawList.find((d) => d.id === 'tail').vertices[0]
  assert.ok(Math.abs((rightTailX + leftTailX) - 256) < 1e-4, 'facing -1 mirrors physics-driven parts around cw * 0.5')
  // Mirrored cheek_right [146, 174] around 128 becomes [82, 110]
  const mirroredHit = evaluator.hitTest(96, 102)
  assert.equal(mirroredHit.hit, true)
  assert.equal(mirroredHit.areaId, 'cheek_right')
  assert.notEqual(evaluator.hitTest(160, 102).areaId, 'cheek_right')

  // 2. OpenRigStage WebGL2 integration: smooth facing, CULL_FACE disabled, motionState dynamics & inspector exposure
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
      CULL_FACE: 0x0B44,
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
      isContextLost: () => false,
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
      pixelStorei: () => {},
      texParameteri: () => {},
      texImage2D: () => {},
      viewport: () => {},
      clearColor: () => {},
      clearStencil: () => {},
      clear: () => {},
      enable: (cap) => glCalls.push(['enable', cap]),
      disable: (cap) => glCalls.push(['disable', cap]),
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
      drawElements: () => {}
    } : null),
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 256, height: 256 })
  }

  const stage = createOpenRigStage({
    canvas: glCanvas,
    fetchJson: async () => rig,
    loadImage: async () => ({ width: 80, height: 80 }),
    scheduleFrame: () => 1,
    cancelScheduledFrame: () => {}
  })
  await stage.load({ defaultAction: 'idle', model: { entryUrl: 'file:///rig/rig.json', baseUrl: 'file:///rig/' } })
  assert.equal(stage.getState().facing, 1)
  assert.equal(stage.getState().facingScale, 1)
  assert.equal(stage.getState().runtimeOptions.autonomousMicroLife, true)
  assert.equal(stage.getInspectorState().runtimeOptions.autonomousMicroLife, true)
  assert.ok(glCalls.some((c) => c[0] === 'disable' && c[1] === 0x0B44))

  const t0 = Date.now()

  // Autonomous idle micro-life varies head tilt & toggles off cleanly
  const idle1 = stage.renderNow(t0 + 1200)
  const idle2 = stage.renderNow(t0 + 2600)
  assert.notEqual(idle1.parameters.ParamAngleZ, idle2.parameters.ParamAngleZ)
  stage.setRuntimeOptions({ autonomousMicroLife: false })
  assert.equal(stage.getInspectorState().runtimeOptions.autonomousMicroLife, false)
  const idleOff = stage.renderNow(t0 + 2800)
  assert.equal(idleOff.parameters.ParamAngleZ, 0)

  // Smooth facing interpolation never lands near zero and mirrors hitTest
  stage.setFacing(-1)
  for (let i = 1; i <= 30; i += 1) {
    stage.renderNow(t0 + 2800 + i * 16)
    assert.ok(Math.abs(stage.getState().facingScale) >= 0.08)
  }
  assert.equal(stage.getState().facingScale, -1)
  assert.equal(stage.hitTest(96, 102).areaId, 'cheek_right')
  stage.setFacing(1, { immediate: true })
  stage.renderNow(t0 + 3400)

  // Drag dangle: tilts opposite velocityX within ±18° & elongates vertically ~+4%
  const baseBounds = stage.renderNow(t0 + 3500).bounds
  const baseHeight = baseBounds.bottom - baseBounds.top
  stage.setMotionState({ dragging: true, velocityX: 250 })
  let dragStep = null
  for (let i = 1; i <= 15; i += 1) {
    dragStep = stage.renderNow(t0 + 3500 + i * 16)
  }
  assert.ok(dragStep.motionTransform.dragTiltDeg < -8 && dragStep.motionTransform.dragTiltDeg >= -18.01)
  assert.ok(dragStep.motionTransform.dragElongation > 0.8)
  assert.ok(Math.abs(dragStep.physicsState.hair_front.angle) > 1)
  stage.setMotionState({ dragging: false, velocityX: 0 })
  stage.renderNow(t0 + 5000)

  // Landing impact squash-stretch spring: height compresses ~-14%, width widens ~+10%, settles back
  stage.setMotionState({ landingImpact: 1 })
  let minHeightRatio = 1
  let maxScaleX = 1
  for (let i = 1; i <= 12; i += 1) {
    const s = stage.renderNow(t0 + 5000 + i * 16)
    minHeightRatio = Math.min(minHeightRatio, (s.bounds.bottom - s.bounds.top) / baseHeight)
    maxScaleX = Math.max(maxScaleX, s.motionTransform.squashScaleX)
  }
  assert.ok(minHeightRatio < 0.91 && minHeightRatio >= 0.84, `expected landing height squash ~0.86, got ${minHeightRatio}`)
  assert.ok(maxScaleX > 1.07 && maxScaleX <= 1.11, `expected landing width stretch ~1.10, got ${maxScaleX}`)
  const settled = stage.renderNow(t0 + 7000)
  assert.ok(Math.abs(settled.motionTransform.squashScaleY - 1) < 1e-3)
  assert.ok(Math.abs(settled.motionTransform.squashScaleX - 1) < 1e-3)

  // Velocity-coupled locomotion: hair/tail trails behind direction of travel (right AND mirrored left)
  stage.setMotionState({ moving: true, velocityX: 220 })
  let moveStep = null
  for (let i = 1; i <= 15; i += 1) {
    moveStep = stage.renderNow(t0 + 7000 + i * 16)
  }
  assert.ok(moveStep.physicsState.tail.swayX < -1, `moving right should trail tail negative X, got ${moveStep.physicsState.tail.swayX}`)
  stage.setFacing(-1, { immediate: true })
  stage.setMotionState({ moving: true, velocityX: -220 })
  let moveLeftStep = null
  for (let i = 1; i <= 25; i += 1) {
    moveLeftStep = stage.renderNow(t0 + 7300 + i * 16)
  }
  assert.ok(moveLeftStep.physicsState.tail.swayX < -1, `facing left + moving left keeps rig-space trail negative so mirrored screen trail sweeps right (+X), got ${moveLeftStep.physicsState.tail.swayX}`)
  stage.setFacing(1, { immediate: true })
  stage.setMotionState({ moving: false, velocityX: 0 })
  stage.renderNow(t0 + 8200)

  // Petting: elevates smile/cheek/blush opacity, respects parameterOverrides, decays when unrefreshed
  stage.setMotionState({ petting: 1 })
  stage.renderNow(t0 + 8250)
  const petStep = stage.renderNow(t0 + 8400)
  assert.ok(petStep.parameters.ParamEyeLSmile > 0.6 && petStep.parameters.ParamEyeRSmile > 0.6)
  assert.ok(petStep.parameters.ParamCheek > 0.6)
  assert.ok(petStep.drawList.find((d) => d.id === 'blush').opacity > 0.6)

  stage.setParameterOverride('ParamCheek', 0.05)
  const overriddenPet = stage.renderNow(t0 + 8450)
  assert.equal(overriddenPet.parameters.ParamCheek, 0.05)
  assert.equal(overriddenPet.drawList.find((d) => d.id === 'blush').opacity, 0.25)
  stage.clearParameterOverrides()

  const decayedPet = stage.renderNow(t0 + 10400)
  assert.ok(decayedPet.motionTransform.petting < 0.05)
  assert.ok(decayedPet.parameters.ParamEyeLSmile < 0.05)
  assert.ok(decayedPet.parameters.ParamCheek <= 0.16)
  assert.ok(decayedPet.drawList.find((d) => d.id === 'blush').opacity <= 0.26)

  stage.dispose()
})

test('RigEvaluator supports cubic Bezier (4-float, 8-float, Spine 4 absolute), bone shear, partOpacity, drawOrder, deform, events, dizzy decay, airborne stretch, and skeleton metadata', () => {
  const {
    createRigEvaluator,
    solveUnitCubicBezier,
    applyInterpolation,
    composeLocalMatrix
  } = require('../../apps/desktop/src/stage/rig-evaluator.js')

  // 1. Direct Bezier solver & easing modes
  const sEase = solveUnitCubicBezier(0.25, 0.1, 0.25, 1.0, 0.5)
  const bxCheck = 3 * (1 - sEase) ** 2 * sEase * 0.25 + 3 * (1 - sEase) * sEase ** 2 * 0.25 + sEase ** 3
  assert.ok(Math.abs(bxCheck - 0.5) < 1e-5, `solveUnitCubicBezier must invert Bx(s)=x, got ${bxCheck}`)
  assert.equal(solveUnitCubicBezier(0.2, 0, 0.8, 1, 0), 0)
  assert.equal(solveUnitCubicBezier(0.2, 0, 0.8, 1, 1), 1)
  assert.ok(Math.abs(applyInterpolation(0.5, 'ease-in') - 0.125) < 1e-6)
  assert.ok(Math.abs(applyInterpolation(0.5, 'ease-out') - 0.875) < 1e-6)
  assert.equal(applyInterpolation(0.9, 'step'), 0)
  assert.equal(applyInterpolation(1.0, 'step'), 1)

  // Normalized 4-float handles vs Spine 4.x absolute handles
  const unitY = applyInterpolation(0.5, 'bezier', [0.25, 0.1, 0.25, 1.0])
  const expectedUnitY = 3 * (1 - sEase) ** 2 * sEase * 0.1 + 3 * (1 - sEase) * sEase ** 2 * 1.0 + sEase ** 3
  assert.ok(Math.abs(unitY - expectedUnitY) < 1e-5)

  // Spine 4 absolute handles over [1.0s, 3.0s] (spanSec=2.0), y0=10 -> y1=30
  // Handles at t=1.5 (norm 0.25), y=10 (norm 0) and t=2.5 (norm 0.75), y=30 (norm 1)
  const absU = applyInterpolation(0.5, 'bezier', [1.5, 10, 2.5, 30], 2.0, 1.0, 10, 30)
  assert.ok(Math.abs(absU - 0.5) < 1e-5, `symmetric Spine 4 absolute curve at t=0.5 yields u=0.5, got ${absU}`)

  // 2. Bone shear matrix composition bit-identity & asymmetry
  const mNoShear = composeLocalMatrix(10, 20, 30, 1, 1, 0, 0)
  const mDefault = composeLocalMatrix(10, 20, 30, 1, 1)
  assert.deepEqual(mNoShear, mDefault)
  const mSheared = composeLocalMatrix(0, 0, 0, 1, 1, 30, 0)
  assert.ok(Math.abs(mSheared[1] - 0.5) < 1e-6 && Math.abs(mSheared[2]) < 1e-6, 'shearX=30 tilts X axis by +30deg while Y axis stays vertical')

  // 3. Comprehensive rig for Spine timelines: 8-float Bezier, shear, partOpacity, drawOrder, deform, events, skeleton metadata
  const rig = {
    schemaVersion: 1,
    format: 'openpet-rig-v1',
    rigType: 'skeleton-spine',
    skin: 'default',
    canvas: { width: 200, height: 200 },
    parameters: [
      { id: 'ParamAngleX', min: -30, default: 0, max: 30 },
      { id: 'ParamAngleY', min: -25, default: 0, max: 25 },
      { id: 'ParamAngleZ', min: -15, default: 0, max: 15 },
      { id: 'ParamEyeBallX', min: -1, default: 0, max: 1 },
      { id: 'ParamEyeBallY', min: -1, default: 0, max: 1 },
      { id: 'ParamBreath', min: 0, default: 0.5, max: 1 }
    ],
    bones: [
      { id: 'root', parentId: null, x: 100, y: 100, rotation: 0, scaleX: 1, scaleY: 1, shearX: 0, shearY: 0, length: 40 },
      { id: 'arm', parentId: 'root', x: 40, y: 0, rotation: 0, scaleX: 1, scaleY: 1, shearX: 0, shearY: 0, length: 30 }
    ],
    ikConstraints: [],
    physics: [{
      id: 'hair',
      boneId: 'arm',
      inputParams: [{ id: 'ParamAngleX', weight: 1 }],
      stiffness: 24,
      damping: 0.35,
      maxAngleDeg: 25,
      gravity: 1
    }],
    parts: [
      {
        id: 'back',
        slot: 'back',
        image: 'back.png',
        x: 100,
        y: 100,
        width: 40,
        height: 40,
        pivotX: 0.5,
        pivotY: 0.5,
        zIndex: 0,
        opacity: 1,
        visible: true
      },
      {
        id: 'mid',
        slot: 'mid',
        attachment: 'mid_mesh',
        image: 'mid.png',
        x: 100,
        y: 100,
        width: 20,
        height: 20,
        pivotX: 0.5,
        pivotY: 0.5,
        zIndex: 10,
        opacity: 1,
        visible: true,
        mesh: {
          vertices: [90, 90, 110, 90, 110, 110, 90, 110],
          uvs: [0, 0, 1, 0, 1, 1, 0, 1],
          triangles: [0, 1, 2, 0, 2, 3],
          boneWeights: [
            [{ boneId: 'root', weight: 1 }],
            [{ boneId: 'root', weight: 1 }],
            [{ boneId: 'root', weight: 1 }],
            [{ boneId: 'root', weight: 1 }]
          ]
        }
      },
      {
        id: 'front',
        slot: 'front',
        image: 'front.png',
        x: 100,
        y: 100,
        width: 40,
        height: 40,
        pivotX: 0.5,
        pivotY: 0.5,
        zIndex: 20,
        opacity: 1,
        visible: true
      }
    ],
    animations: {
      idle: { durationMs: 1000, loop: true },
      prevPose: {
        durationMs: 1000,
        loop: false,
        partOpacity: { back: 1.0 },
        bones: {
          arm: { shear: [{ timeMs: 0, x: 0, y: 0 }, { timeMs: 1000, x: 0, y: 0 }] }
        },
        deform: {
          default: {
            mid: {
              mid_mesh: [{ timeMs: 0, offset: 0, vertices: [0, 0] }]
            }
          }
        }
      },
      spineTest: {
        durationMs: 1000,
        loop: true,
        partOpacity: {
          back: [
            { timeMs: 0, value: 0.2 },
            { timeMs: 1000, value: 0.8 }
          ],
          front: 0.5
        },
        drawOrder: [
          { timeMs: 200, offsets: [{ slot: 'back', offset: 2 }] },
          { timeMs: 700, offsets: [] }
        ],
        deform: {
          default: {
            mid: {
              mid_mesh: [
                { timeMs: 0, offset: 2, vertices: [0, 0] },
                { timeMs: 1000, offset: 2, vertices: [20, 10] }
              ]
            }
          }
        },
        events: [
          { timeMs: 0, name: 'start' },
          { timeMs: 300, name: 'step_a', int: 1 },
          { timeMs: 850, name: 'step_b', string: 'go' }
        ],
        bones: {
          root: {
            rotate: [{ timeMs: 0, angle: 90 }, { timeMs: 1000, angle: 90 }],
            translate: [{
              timeMs: 0,
              x: 0,
              y: 0,
              curveHandles: [0, 1, 0, 1, 1, 0, 1, 0] // X fast ease-out, Y slow ease-in
            }, {
              timeMs: 1000,
              x: 100,
              y: 100
            }]
          },
          arm: {
            shear: [{ timeMs: 0, x: 20, y: 0 }, { timeMs: 1000, x: 20, y: 0 }]
          }
        }
      }
    }
  }

  const ev = createRigEvaluator(rig)

  // Tick 0: fires event at 0ms, tests 8-float Bezier & drawOrder before 200ms
  const s0 = ev.step({ actionId: 'spineTest', timeMs: 0, dtMs: 16, physicsEnabled: false })
  assert.deepEqual(s0.firedEvents.map((e) => e.name), ['start'])
  assert.deepEqual(s0.drawList.map((d) => d.id), ['back', 'mid', 'front'])
  assert.ok(Math.abs(s0.drawList.find((d) => d.id === 'back').opacity - 0.2) < 1e-5)
  assert.equal(s0.drawList.find((d) => d.id === 'front').opacity, 0.5)

  // Identical static tick timeMs === 0 must NOT re-fire event!
  const s0Repeat = ev.step({ actionId: 'spineTest', timeMs: 0, dtMs: 16, physicsEnabled: false })
  assert.deepEqual(s0Repeat.firedEvents, [])

  // Tick 500ms: fires step_a, reorders drawOrder ('back' moved +2 -> end), 8-float Bezier X > Y, bone shear & deform + LBS
  const s500 = ev.step({ actionId: 'spineTest', timeMs: 500, dtMs: 16, physicsEnabled: false })
  assert.deepEqual(s500.firedEvents.map((e) => e.name), ['step_a'])
  assert.deepEqual(s500.drawList.map((d) => d.id), ['mid', 'front', 'back'])
  assert.ok(Math.abs(s500.drawList.find((d) => d.id === 'back').opacity - 0.5) < 1e-5)

  // 8-float Bezier: X (fast ease-out) should be > 75 while Y (slow ease-in) should be < 25
  assert.ok(s500.bonesWorld.root.x > 175 && s500.bonesWorld.root.y < 125, `expected 8-float Bezier X>175, Y<125, got (${s500.bonesWorld.root.x}, ${s500.bonesWorld.root.y})`)
  assert.equal(s500.bonesWorld.arm.parentId, 'root')
  assert.equal(s500.bonesWorld.arm.length, 30)
  // Shear on arm (+20deg) tilts arm matrix X column even without rotation
  assert.ok(Math.abs(s500.bonesWorld.arm.matrix[0]) > 0.1)

  // Deform vertex 1 (+10x, +5y at t=500ms) followed by 90deg root rotation:
  // Original vertex 1 is (110, 90) = (+10, -10) from root (100, 100); with deform (+10, +5) -> (+20, -5) local -> rotated 90deg -> (-(-5), +20) = (+5, +20) relative to root.x, root.y
  const midVerts = s500.drawList.find((d) => d.id === 'mid').vertices
  const expectedV1x = s500.bonesWorld.root.x + 5
  const expectedV1y = s500.bonesWorld.root.y + 20
  assert.ok(Math.abs(midVerts[2] - expectedV1x) < 1e-3 && Math.abs(midVerts[3] - expectedV1y) < 1e-3, 'deform delta is added before LBS bone rotation')

  // Tick 750ms: drawOrder resets back to base order via { timeMs: 700, offsets: [] }
  const s750 = ev.step({ actionId: 'spineTest', timeMs: 750, dtMs: 16, physicsEnabled: false })
  assert.deepEqual(s750.drawList.map((d) => d.id), ['back', 'mid', 'front'])

  // Loop wrap 750ms -> 1100ms (clipTime=100ms): fires step_b (850ms <= 1000ms) AND start (0ms <= 100ms)
  const sWrap = ev.step({ actionId: 'spineTest', timeMs: 1100, dtMs: 16, physicsEnabled: false })
  assert.deepEqual(sWrap.firedEvents.map((e) => e.name), ['step_b', 'start'])

  // Crossfade prevPose -> spineTest at 50% blends partOpacity and deform
  const sXfade = ev.step({
    actionId: 'spineTest',
    timeMs: 500,
    previousActionId: 'prevPose',
    previousTimeMs: 0,
    crossfadeAlpha: 0.5,
    physicsEnabled: false
  })
  assert.ok(Math.abs(sXfade.drawList.find((d) => d.id === 'back').opacity - 0.75) < 1e-5, 'crossfades partOpacity (1.0 -> 0.5 at alpha=0.5 => 0.75)')
  // At t=500ms, deform vertex 1 is (10, 5) vs prevPose (0, 0) -> crossfaded (5, 2.5); local (+15, -7.5) rotated lerp(0,90,0.5)=45deg -> +(15+7.5)*cos(45)
  const xfadeV1x = sXfade.drawList.find((d) => d.id === 'mid').vertices[2]
  assert.ok(Math.abs(xfadeV1x - (sXfade.bonesWorld.root.x + 22.5 * Math.SQRT1_2)) < 1e-3)

  // Skeleton metadata aligns 100% with facing: -1 and airborne squash/stretch
  ev.reset()
  const sFlipPure = ev.step({ actionId: 'idle', timeMs: 0, facing: -1 })
  assert.ok(Math.abs((sFlipPure.bonesWorld.root.stageX + 100) - 200) < 1e-4)
  assert.ok(Math.abs((sFlipPure.bonesWorld.root.stageEndX + 140) - 200) < 1e-4, 'stageEndX mirrors bone tip around cw*0.5')

  const sFlip = ev.step({ actionId: 'idle', timeMs: 0, facing: -1, motionState: { airborne: true, velocityY: -1800 } })
  assert.ok(Math.abs(sFlip.motionTransform.squashScaleY - 1.08) < 1e-4)
  assert.ok(Math.abs(sFlip.motionTransform.squashScaleX * sFlip.motionTransform.squashScaleY - 1) < 1e-4)
  assert.ok(Math.abs(sFlip.bonesWorld.root.stageEndX - (100 - 40 * sFlip.motionTransform.squashScaleX)) < 1e-4, 'stageEndX honors both facing -1 and airborne squashScaleX')

  // Organic idle sigh boost at ~6.4s vs autonomousMicroLife=false
  const sighEval = ev.step({ actionId: 'idle', timeMs: 6400, dtMs: 16 })
  const baseBreathAtSigh = 0.5 + 0.5 * Math.sin(6.4 * 1.9)
  assert.ok(sighEval.parameters.ParamBreath > baseBreathAtSigh + 0.1, 'organic idle sigh boosts ParamBreath around 6.4s')
  const microOffEval = ev.step({ actionId: 'idle', timeMs: 6400, dtMs: 16, autonomousMicroLife: false })
  assert.ok(Math.abs(microOffEval.parameters.ParamBreath - baseBreathAtSigh) < 1e-5)

  // Dizzy spiral & exponential decay + override protection
  const d1 = ev.step({ actionId: 'idle', timeMs: 200, dtMs: 16, motionState: { dizzy: 1 }, autonomousMicroLife: false })
  assert.ok(Math.abs(d1.parameters.ParamAngleX) > 2 && Math.hypot(d1.parameters.ParamEyeBallX, d1.parameters.ParamEyeBallY) > 0.5)
  const dOverride = ev.step({ actionId: 'idle', timeMs: 216, dtMs: 16, motionState: { dizzy: 1 }, parameterOverrides: { ParamAngleX: 3.25 }, autonomousMicroLife: false })
  assert.equal(dOverride.parameters.ParamAngleX, 3.25)
  const dDecay = ev.step({ actionId: 'idle', timeMs: 2216, dtMs: 16, rawDtMs: 2000, motionState: { dizzy: 0 }, autonomousMicroLife: false })
  assert.ok(dDecay.motionTransform.dizzy < 0.15, `expected exponential decay exp(-2*1.1)≈0.11, got ${dDecay.motionTransform.dizzy}`)
})

test('OpenRigStage handles onMotionEvent, dizzy hold, WebGL2/Canvas2D debugOverlay + context loss, and PetStageController forwards onMotionEvent', async () => {
  const rig = buildLive2DOpenRig({
    layers: [
      { id: 'body', image: 'layers/body.png', x: 70, y: 120, width: 100, height: 100 },
      { id: 'face', image: 'layers/face.png', x: 70, y: 40, width: 100, height: 80 }
    ],
    canvas: { width: 256, height: 256 }
  })
  rig.bones[0].length = 32
  rig.animations.waving.events = [{ timeMs: 100, name: 'wave_peak' }]

  // 1. WebGL2 debugOverlay + graceful secondary-compile failure + context loss/restore + dispose
  const glCalls = []
  const listeners = new Map()
  let programSeq = 0
  let bufferSeq = 0
  let deletedPrograms = 0
  let deletedBuffers = 0
  let failLineShader = false

  const makeGl = () => ({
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
    LINES: 0x0001,
    TRIANGLES: 20,
    COLOR_BUFFER_BIT: 21,
    STENCIL_BUFFER_BIT: 22,
    BLEND: 23,
    STENCIL_TEST: 24,
    CULL_FACE: 0x0B44,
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
    getError: () => 0,
    isContextLost: () => false,
    createShader: (type) => ({ type, src: '' }),
    shaderSource: (sh, src) => { sh.src = src },
    compileShader: () => {},
    getShaderParameter: (sh) => !(failLineShader && sh.src.includes('u_color')),
    deleteShader: () => {},
    createProgram: () => ({ id: ++programSeq }),
    attachShader: () => {},
    linkProgram: () => {},
    getProgramParameter: () => true,
    deleteProgram: (p) => { deletedPrograms += 1; glCalls.push(['deleteProgram', p?.id]) },
    getAttribLocation: () => 0,
    getUniformLocation: (_p, name) => ({ name }),
    createBuffer: () => ({ id: ++bufferSeq }),
    deleteBuffer: (b) => { deletedBuffers += 1; glCalls.push(['deleteBuffer', b?.id]) },
    createTexture: () => ({}),
    deleteTexture: () => {},
    bindTexture: () => {},
    pixelStorei: () => {},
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
    useProgram: (p) => glCalls.push(['useProgram', p?.id]),
    uniform1f: () => {},
    uniform2f: () => {},
    uniform4f: (loc, r, g, b, a) => glCalls.push(['uniform4f', loc?.name, r, g, b, a]),
    activeTexture: () => {},
    bindBuffer: () => {},
    bufferData: () => {},
    enableVertexAttribArray: () => {},
    disableVertexAttribArray: () => {},
    vertexAttribPointer: () => {},
    drawElements: () => glCalls.push(['drawElements']),
    drawArrays: (mode, first, count) => glCalls.push(['drawArrays', mode, first, count])
  })

  const glCanvas = {
    width: 256,
    height: 256,
    style: {},
    getContext: (type) => (type === 'webgl2' ? makeGl() : null),
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 256, height: 256 }),
    addEventListener: (name, cb) => {
      if (!listeners.has(name)) listeners.set(name, new Set())
      listeners.get(name).add(cb)
    },
    removeEventListener: (name, cb) => listeners.get(name)?.delete(cb)
  }

  const firedEvents = []
  const stage = createOpenRigStage({
    canvas: glCanvas,
    fetchJson: async () => rig,
    loadImage: async () => ({ width: 100, height: 100 }),
    scheduleFrame: () => 1,
    cancelScheduledFrame: () => {},
    onMotionEvent: (ev) => firedEvents.push(ev)
  })
  await stage.load({ defaultAction: 'idle', model: { entryUrl: 'file:///rig/rig.json', baseUrl: 'file:///rig/' } })

  // debugOverlay defaults to false & non-enumerable until explicitly set; secondary debugProgram is lazily compiled
  assert.equal(programSeq, 1, 'initial load with debugOverlay=false creates only 1 WebGL program')
  assert.equal(stage.getState().runtimeOptions.debugOverlay, false)
  assert.equal(Object.keys(stage.getState().runtimeOptions).includes('debugOverlay'), false)
  assert.equal(glCalls.some((c) => c[0] === 'drawArrays'), false)

  // Enable debugOverlay & check inspector exposure + gl.LINES drawing
  const updatedOpts = stage.setRuntimeOptions({ debugOverlay: true })
  assert.equal(updatedOpts.debugOverlay, true)
  assert.equal(Object.keys(updatedOpts).includes('debugOverlay'), true)
  glCalls.length = 0
  const t0 = Date.now()
  stage.renderNow(t0 + 16)
  assert.ok(glCalls.some((c) => c[0] === 'drawArrays' && c[1] === 0x0001), 'debugOverlay emits gl.LINES drawArrays')
  const inspector = stage.getInspectorState()
  assert.ok(inspector.bonesWorld.root && Number.isFinite(inspector.bonesWorld.root.stageEndX))
  assert.ok(Array.isArray(inspector.hitAreasWorld) && inspector.hitAreasWorld.length > 0)

  // Trigger waving event via onMotionEvent
  stage.setAction('waving', { fadeInMs: 0 })
  stage.renderNow(Date.now() + 150)
  assert.ok(firedEvents.some((ev) => ev.name === 'wave_peak'), 'OpenRigStage invokes onMotionEvent for firedEvents')

  // Dizzy hold ~1800ms
  stage.setAction('idle', { fadeInMs: 0 })
  stage.setMotionState({ dizzy: 1 })
  const dStart = Date.now()
  const dizzyHeld = stage.renderNow(dStart + 900)
  assert.ok(dizzyHeld.motionTransform.dizzy > 0.8, 'motionState.dizzy holds during 1800ms window')
  stage.renderNow(dStart + 2000)
  const dizzyDecayed = stage.renderNow(dStart + 4500)
  assert.ok(dizzyDecayed.motionTransform.dizzy < 0.2, 'dizzy decays after 1800ms hold expires')

  // Context loss deletes debugProgram/debugBuf and restore rebuilds them
  const delProgBeforeLost = deletedPrograms
  const delBufBeforeLost = deletedBuffers
  for (const cb of listeners.get('webglcontextlost') || []) cb({ preventDefault: () => {} })
  assert.equal(deletedPrograms, delProgBeforeLost + 1)
  assert.equal(deletedBuffers, delBufBeforeLost + 1)
  const progBeforeRestore = programSeq
  for (const cb of listeners.get('webglcontextrestored') || []) cb()
  assert.equal(programSeq, progBeforeRestore + 2, 'context restore rebuilds primary and debug shader programs')
  stage.dispose()

  // Headless mock where secondary line shader compile fails still loads & renders primary stage
  failLineShader = true
  const fallbackStage = createOpenRigStage({
    canvas: glCanvas,
    fetchJson: async () => rig,
    loadImage: async () => ({ width: 100, height: 100 }),
    scheduleFrame: () => 1,
    cancelScheduledFrame: () => {}
  })
  const fbRes = await fallbackStage.load({ defaultAction: 'idle', model: { entryUrl: 'file:///rig/rig.json', baseUrl: 'file:///rig/' } })
  assert.equal(fbRes.ok, true)
  fallbackStage.setRuntimeOptions({ debugOverlay: true })
  fallbackStage.renderNow(Date.now() + 16)
  fallbackStage.dispose()
  failLineShader = false

  // 2. Canvas2D debugOverlay check
  const c2dOps = []
  const canvas2d = {
    width: 256,
    height: 256,
    style: {},
    getContext: (type) => (type === '2d' ? {
      clearRect: () => {},
      save: () => {},
      restore: () => {},
      beginPath: () => {},
      moveTo: () => {},
      lineTo: () => {},
      closePath: () => {},
      clip: () => {},
      transform: () => {},
      drawImage: () => {},
      arc: (...a) => c2dOps.push(['arc', ...a]),
      stroke: () => c2dOps.push(['stroke']),
      strokeRect: (...a) => c2dOps.push(['strokeRect', ...a]),
      setLineDash: (d) => c2dOps.push(['setLineDash', d]),
      globalAlpha: 1,
      globalCompositeOperation: 'source-over'
    } : null),
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 256, height: 256 })
  }
  const stage2d = createOpenRigStage({
    canvas: canvas2d,
    fetchJson: async () => rig,
    loadImage: async () => ({ width: 100, height: 100 }),
    scheduleFrame: () => 1,
    cancelScheduledFrame: () => {}
  })
  await stage2d.load({ defaultAction: 'idle', model: { entryUrl: 'file:///rig/rig.json', baseUrl: 'file:///rig/' } })
  stage2d.setRuntimeOptions({ debugOverlay: true })
  stage2d.renderNow(Date.now())
  assert.ok(c2dOps.some((op) => op[0] === 'arc'), 'Canvas2D debugOverlay draws joint circles')
  assert.ok(c2dOps.some((op) => op[0] === 'strokeRect'), 'Canvas2D debugOverlay draws HitArea boxes')
  assert.ok(c2dOps.some((op) => op[0] === 'setLineDash' && Array.isArray(op[1]) && op[1].length > 0))
  stage2d.dispose()

  // 3. PetStageController forwards onMotionEvent to both openRigStageFactory and cubismStageFactory
  const forwardedMotionEvents = []
  const factoryCallbacks = []
  const controller = createPetStageController({
    canvas: createMockCanvas(),
    catEl: { style: {} },
    onMotionEvent: (ev) => forwardedMotionEvents.push(ev),
    openRigStageFactory: (opts) => {
      factoryCallbacks.push({ kind: 'open', hasOnMotionEvent: typeof opts.onMotionEvent === 'function' })
      return createOpenRigStage({
        ...opts,
        fetchJson: async () => rig,
        loadImage: async () => ({ width: 100, height: 100 }),
        scheduleFrame: () => 1,
        cancelScheduledFrame: () => {}
      })
    },
    cubismStageFactory: (opts) => {
      factoryCallbacks.push({ kind: 'cubism', hasOnMotionEvent: typeof opts.onMotionEvent === 'function' })
      return {
        load: async () => { opts.onMotionEvent?.({ value: 'cubism_user_event' }); return { ok: true } },
        resize: () => {},
        getState: () => ({ loaded: true }),
        dispose: () => {}
      }
    }
  })

  await controller.configure({
    renderMode: 'skeleton-spine',
    defaultAction: 'waving',
    model: { entryUrl: 'file:///rig/rig.json', baseUrl: 'file:///rig/', canvasWidth: 256, canvasHeight: 256 }
  }, 0.5)
  assert.equal(factoryCallbacks[0].hasOnMotionEvent, true)

  await controller.configure({
    renderMode: 'live2d-cubism',
    defaultAction: 'idle',
    model: { modelJsonUrl: 'file:///c/M.model3.json', canvasWidth: 256, canvasHeight: 256 }
  }, 0.5)
  assert.equal(factoryCallbacks[1].hasOnMotionEvent, true)
  assert.deepEqual(forwardedMotionEvents, [{ value: 'cubism_user_event' }])
  controller.dispose()
})

test('RigEvaluator supports multi-track overlayTracks (override, additive, boneMask, paramMask, overrides precedence), physicsTuning, hierarchical gaze, and posture/edgeSide/moodEnergy', () => {
  const { createRigEvaluator } = require('../../apps/desktop/src/stage/rig-evaluator.js')
  const spineRig = buildSkeletonSpineRig({
    layers: [
      { id: 'body', image: 'layers/body.png', x: 80, y: 120, width: 96, height: 80 },
      { id: 'face', image: 'layers/face.png', x: 88, y: 40, width: 80, height: 76 },
      { id: 'arm_l', image: 'layers/arm_l.png', x: 52, y: 122, width: 28, height: 64 },
      { id: 'arm_r', image: 'layers/arm_r.png', x: 176, y: 122, width: 28, height: 64 },
      { id: 'leg_l', image: 'layers/leg_l.png', x: 88, y: 196, width: 28, height: 52 },
      { id: 'leg_r', image: 'layers/leg_r.png', x: 140, y: 196, width: 28, height: 52 },
      { id: 'ear_l', image: 'layers/ear_l.png', x: 76, y: 16, width: 24, height: 32 },
      { id: 'tail', image: 'layers/tail.png', x: 28, y: 164, width: 48, height: 48 }
    ],
    canvas: { width: 256, height: 256 }
  })

  // Custom overlay clip testing boneMask, paramMask, translate, scale, shear, and parameter blending
  spineRig.animations.waveUpper = {
    durationMs: 1000,
    loop: false,
    boneMask: ['arm_r', 'head'],
    paramMask: ['ParamMouthForm', 'ParamAngleZ'],
    bones: {
      arm_r: {
        rotate: [{ timeMs: 0, angle: -90 }, { timeMs: 1000, angle: -90 }]
      },
      head: {
        rotate: [{ timeMs: 0, angle: 10 }, { timeMs: 1000, angle: 10 }],
        translate: [{ timeMs: 0, x: 4, y: -2 }, { timeMs: 1000, x: 4, y: -2 }],
        scale: [{ timeMs: 0, x: 1.1, y: 0.9 }, { timeMs: 1000, x: 1.1, y: 0.9 }],
        shear: [{ timeMs: 0, x: 5, y: 0 }, { timeMs: 1000, x: 5, y: 0 }]
      },
      thigh_l: {
        rotate: [{ timeMs: 0, angle: 99 }, { timeMs: 1000, angle: 99 }]
      }
    },
    parameters: {
      ParamMouthForm: [{ timeMs: 0, value: 0.7 }, { timeMs: 1000, value: 0.7 }],
      ParamAngleZ: [{ timeMs: 0, value: 12 }, { timeMs: 1000, value: 12 }],
      ParamBrowLY: [{ timeMs: 0, value: -0.9 }, { timeMs: 1000, value: -0.9 }]
    }
  }

  const ev = createRigEvaluator(spineRig)

  // 1. Omitting/empty overlayTracks matches Wave 20 deterministically
  const baseWalk = ev.step({ timeMs: 240, actionId: 'walking', physicsEnabled: false, autoBlink: false })
  const emptyOverlayWalk = ev.step({ timeMs: 240, actionId: 'walking', overlayTracks: [], physicsEnabled: false, autoBlink: false })
  assert.deepEqual(baseWalk.parameters, emptyOverlayWalk.parameters)
  assert.deepEqual(baseWalk.bonesWorld.arm_r.matrix, emptyOverlayWalk.bonesWorld.arm_r.matrix)
  assert.deepEqual(baseWalk.bonesWorld.thigh_l.matrix, emptyOverlayWalk.bonesWorld.thigh_l.matrix)

  // 2. Simultaneous walking + waveUpper (override + anim.boneMask/paramMask) + expression + lipSync
  const walkAndWave = ev.step({
    timeMs: 240,
    actionId: 'walking',
    expression: 'shy',
    lipSync: 0.6,
    vowel: 'a',
    overlayTracks: [{ actionId: 'waveUpper', timeMs: 240, weight: 1, blendMode: 'override' }],
    physicsEnabled: false,
    autoBlink: false
  })
  // Lower body thigh_l/shin_l is NOT in boneMask -> unaffected by waveUpper's 99deg leg track!
  assert.deepEqual(walkAndWave.bonesWorld.thigh_l.matrix, baseWalk.bonesWorld.thigh_l.matrix)
  // Upper body arm_r IS in boneMask -> rotated -90deg instead of walking's 0deg!
  assert.notDeepEqual(walkAndWave.bonesWorld.arm_r.matrix, baseWalk.bonesWorld.arm_r.matrix)
  // ParamAngleZ IS in paramMask -> 12 (overrides shy's 6); ParamBrowLY is NOT in paramMask -> retains 0 (not -0.9); ParamCheek keeps shy's 0.95
  assert.equal(walkAndWave.parameters.ParamAngleZ, 12)
  assert.equal(walkAndWave.parameters.ParamBrowLY, 0)
  assert.equal(walkAndWave.parameters.ParamCheek, 0.95)
  // LipSync remains active
  assert.ok(walkAndWave.parameters.ParamMouthOpenY > 0.4)

  // 3. Additive overlay + track-level mask override + parameterOverrides precedence
  const addWalk = ev.step({
    timeMs: 240,
    actionId: 'walking',
    overlayTracks: [{
      actionId: 'waveUpper',
      timeMs: 240,
      weight: 0.5,
      blendMode: 'additive',
      boneMask: ['head'],
      paramMask: ['ParamMouthForm', 'ParamAngleZ']
    }],
    parameterOverrides: { ParamAngleZ: -7.5 },
    physicsEnabled: false,
    autoBlink: false
  })
  // arm_r excluded by track.boneMask=['head'] -> matches baseWalk
  assert.deepEqual(addWalk.bonesWorld.arm_r.matrix, baseWalk.bonesWorld.arm_r.matrix)
  // head included -> differs from baseWalk
  assert.notDeepEqual(addWalk.bonesWorld.head.matrix, baseWalk.bonesWorld.head.matrix)
  // explicit parameterOverrides win over overlayTracks
  assert.equal(addWalk.parameters.ParamAngleZ, -7.5)
  // ParamMouthForm additive: default(0) + (0.7 - 0) * 0.5 = 0.35
  assert.ok(Math.abs(addWalk.parameters.ParamMouthForm - 0.35) < 1e-5)

  // 4. Direct deterministic lookAt (single-step timeMs=0, lookAtX/Y omitted head/body) & explicit headLookAt/bodyLookAt
  const directGaze = ev.step({ timeMs: 0, actionId: 'idle', lookAtX: 0.8, lookAtY: -0.5, physicsEnabled: false })
  assert.equal(directGaze.parameters.ParamEyeBallX, 0.8)
  assert.equal(directGaze.parameters.ParamEyeBallY, -0.5)
  assert.ok(Math.abs(directGaze.parameters.ParamAngleX - 0.8 * 24) < 1e-4)

  const splitGaze = ev.step({
    timeMs: 0,
    actionId: 'idle',
    lookAtX: 0.9,
    lookAtY: 0,
    headLookAtX: 0.4,
    headLookAtY: 0,
    bodyLookAtX: 0.15,
    physicsEnabled: false,
    autonomousMicroLife: false
  })
  assert.equal(splitGaze.parameters.ParamEyeBallX, 0.9)
  assert.ok(Math.abs(splitGaze.parameters.ParamAngleX - 0.4 * 24) < 1e-4)
  assert.ok(Math.abs(splitGaze.parameters.ParamBodyAngleX - 0.15 * 6) < 1e-4)

  // 5. PhysicsTuning stability (gravityScale=0, high stiffness, windStrength +/-)
  ev.reset()
  for (let i = 0; i < 20; i += 1) {
    const posWind = ev.step({
      timeMs: i * 16.67,
      dtMs: 16.67,
      actionId: 'idle',
      physicsTuning: { stiffnessScale: 2.5, dampingScale: 0.35, gravityScale: 0, windStrength: 1.8 }
    })
    assert.ok(Number.isFinite(posWind.physicsState.tail_spring.angle))
    assert.ok(Number.isFinite(posWind.physicsState.tail_spring.swayX))
  }
  const posWindRes = ev.step({
    timeMs: 350,
    dtMs: 16.67,
    actionId: 'idle',
    physicsTuning: { stiffnessScale: 1, dampingScale: 0.6, gravityScale: 0, windStrength: 1.8 }
  })
  assert.ok(posWindRes.physicsState.tail_spring.angle > 1, `positive wind should deflect tail positively even at gravityScale=0, got ${posWindRes.physicsState.tail_spring.angle}`)

  ev.reset()
  for (let i = 0; i < 20; i += 1) {
    ev.step({
      timeMs: i * 16.67,
      dtMs: 16.67,
      actionId: 'idle',
      physicsTuning: { stiffnessScale: 1, dampingScale: 0.6, gravityScale: 1.5, windStrength: -1.8 }
    })
  }
  const negWindRes = ev.step({
    timeMs: 350,
    dtMs: 16.67,
    actionId: 'idle',
    physicsTuning: { stiffnessScale: 1, dampingScale: 0.6, gravityScale: 1.5, windStrength: -1.8 }
  })
  assert.ok(negWindRes.physicsState.tail_spring.angle < -2, `negative wind should deflect tail negatively, got ${negWindRes.physicsState.tail_spring.angle}`)

  // 6. Postures (sitting, sleeping, peeking), edgeSide, and moodEnergy
  const standEval = ev.step({ timeMs: 0, actionId: 'idle', physicsEnabled: false, autonomousMicroLife: false })
  const sitEval = ev.step({ timeMs: 0, actionId: 'idle', motionState: { posture: 'sitting' }, physicsEnabled: false, autonomousMicroLife: false })
  assert.ok(sitEval.bonesWorld.pelvis.y > standEval.bonesWorld.pelvis.y + 8, 'sitting lowers pelvis Y (~+12)')
  assert.notDeepEqual(sitEval.bonesWorld.thigh_l.matrix, standEval.bonesWorld.thigh_l.matrix, 'sitting folds untracked thigh_l')
  assert.equal(sitEval.motionTransform.posture, 'sitting')

  const sleepEval = ev.step({
    timeMs: 1000,
    actionId: 'idle',
    motionState: { posture: 'sleeping' },
    physicsEnabled: false
  })
  assert.equal(sleepEval.parameters.ParamEyeLOpen, 0.08)
  assert.equal(sleepEval.parameters.ParamEyeROpen, 0.08)
  assert.ok(sleepEval.parameters.ParamAngleY < -5, 'sleeping lowers head pitch ParamAngleY')
  assert.equal(sleepEval.motionTransform.posture, 'sleeping')
  const sleepOverride = ev.step({
    timeMs: 1000,
    actionId: 'idle',
    motionState: { posture: 'sleeping' },
    parameterOverrides: { ParamEyeLOpen: 0.95 },
    physicsEnabled: false
  })
  assert.equal(sleepOverride.parameters.ParamEyeLOpen, 0.95, 'parameterOverrides win over sleeping eye closure')

  const peekLeft = ev.step({
    timeMs: 0,
    actionId: 'idle',
    motionState: { posture: 'peeking', edgeSide: 'left' },
    physicsEnabled: false,
    autonomousMicroLife: false
  })
  const peekRight = ev.step({
    timeMs: 0,
    actionId: 'idle',
    motionState: { posture: 'peeking', edgeSide: 'right' },
    physicsEnabled: false,
    autonomousMicroLife: false
  })
  assert.ok(peekLeft.parameters.ParamAngleZ > 3 && peekLeft.bonesWorld.torso.stageX > standEval.bonesWorld.torso.stageX)
  assert.ok(peekRight.parameters.ParamAngleZ < -3 && peekRight.bonesWorld.torso.stageX < standEval.bonesWorld.torso.stageX)
  assert.equal(peekLeft.motionTransform.edgeSide, 'left')

  const warmMood = ev.step({
    timeMs: 400,
    actionId: 'idle',
    motionState: { moodEnergy: 1 },
    physicsEnabled: false,
    autonomousMicroLife: false
  })
  assert.ok(warmMood.parameters.ParamMouthForm > 0.2)
  assert.ok(warmMood.parameters.ParamCheek > 0.3)
  assert.equal(warmMood.motionTransform.moodEnergy, 1)

  const warmOverride = ev.step({
    timeMs: 400,
    actionId: 'idle',
    motionState: { moodEnergy: 1 },
    parameterOverrides: { ParamMouthForm: -0.5, ParamCheek: 0 },
    physicsEnabled: false
  })
  assert.equal(warmOverride.parameters.ParamMouthForm, -0.5)
  assert.equal(warmOverride.parameters.ParamCheek, 0)

  // Negative moodEnergy dampens sway/velocity vs neutral moodEnergy=0
  ev.reset()
  let neutralPeak = 0
  for (let i = 0; i < 10; i += 1) {
    const s = ev.step({ timeMs: i * 16.67, dtMs: 16.67, actionId: 'idle', impulseX: i === 0 ? 25 : 0, motionState: { moodEnergy: 0 } })
    neutralPeak = Math.max(neutralPeak, Math.abs(s.physicsState.tail_spring.angle))
  }
  ev.reset()
  let lowMoodPeak = 0
  for (let i = 0; i < 10; i += 1) {
    const s = ev.step({ timeMs: i * 16.67, dtMs: 16.67, actionId: 'idle', impulseX: i === 0 ? 25 : 0, motionState: { moodEnergy: -1 } })
    lowMoodPeak = Math.max(lowMoodPeak, Math.abs(s.physicsState.tail_spring.angle))
  }
  assert.ok(lowMoodPeak < neutralPeak, `negative moodEnergy should dampen peak sway (${lowMoodPeak} < ${neutralPeak})`)
})

test('OpenRigStage & PetStageController support overlayActions fade/expiry, physicsTuning, hierarchical gaze, posture/edgeSide/moodEnergy, and upgraded debugOverlay', async () => {
  const rig = buildSkeletonSpineRig({
    layers: [
      { id: 'body', image: 'layers/body.png', x: 80, y: 120, width: 96, height: 80 },
      { id: 'face', image: 'layers/face.png', x: 88, y: 40, width: 80, height: 76 },
      { id: 'arm_r', image: 'layers/arm_r.png', x: 176, y: 122, width: 28, height: 64 },
      { id: 'tail', image: 'layers/tail.png', x: 28, y: 164, width: 48, height: 48 }
    ],
    canvas: { width: 256, height: 256 }
  })

  const glCalls = []
  let programCount = 0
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
      LINES: 0x0001,
      TRIANGLES: 20,
      COLOR_BUFFER_BIT: 21,
      STENCIL_BUFFER_BIT: 22,
      BLEND: 23,
      STENCIL_TEST: 24,
      CULL_FACE: 0x0B44,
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
      getError: () => 0,
      isContextLost: () => false,
      createShader: () => ({}),
      shaderSource: () => {},
      compileShader: () => {},
      getShaderParameter: () => true,
      deleteShader: () => {},
      createProgram: () => ({ id: ++programCount }),
      attachShader: () => {},
      linkProgram: () => {},
      getProgramParameter: () => true,
      deleteProgram: () => {},
      getAttribLocation: () => 0,
      getUniformLocation: (_p, name) => ({ name }),
      createBuffer: () => ({}),
      deleteBuffer: () => {},
      createTexture: () => ({}),
      deleteTexture: () => {},
      bindTexture: () => {},
      pixelStorei: () => {},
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
      uniform4f: (loc, r, g, b, a) => glCalls.push(['uniform4f', loc?.name, r, g, b, a]),
      activeTexture: () => {},
      bindBuffer: () => {},
      bufferData: () => {},
      enableVertexAttribArray: () => {},
      disableVertexAttribArray: () => {},
      vertexAttribPointer: () => {},
      drawElements: () => {},
      drawArrays: (mode, first, count) => glCalls.push(['drawArrays', mode, first, count])
    } : null),
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 256, height: 256 })
  }

  const stage = createOpenRigStage({
    canvas: glCanvas,
    fetchJson: async () => rig,
    loadImage: async () => ({ width: 96, height: 96 }),
    scheduleFrame: () => 1,
    cancelScheduledFrame: () => {}
  })

  await stage.load({ defaultAction: 'idle', model: { entryUrl: 'file:///rig/rig.json', baseUrl: 'file:///rig/' } })
  // Lazy program invariant: only 1 shader program compiled when debugOverlay === false
  assert.equal(programCount, 1)

  // Default state exposures
  assert.deepEqual(stage.getState().overlayActions, [])
  assert.deepEqual(stage.getInspectorState().physicsTuning, { stiffnessScale: 1, dampingScale: 1, gravityScale: 1, windStrength: 0 })
  assert.equal(stage.getState().motionState.posture, 'standing')
  assert.equal(stage.getState().motionState.edgeSide, '')
  assert.equal(stage.getState().motionState.moodEnergy, 0)

  // Hierarchical gaze follow (eye > head > body on rawDtMs > 0)
  const t0 = Date.now()
  stage.renderNow(t0)
  stage.setLookAt(1, 0)
  const g1 = stage.renderNow(t0 + 25)
  const eyeNorm = g1.parameters.ParamEyeBallX
  const headNorm = g1.parameters.ParamAngleX / 24
  const bodyNorm = g1.parameters.ParamBodyAngleX / 6
  assert.ok(eyeNorm > headNorm && headNorm > bodyNorm && bodyNorm > 0, `expected eye(${eyeNorm}) > head(${headNorm}) > body(${bodyNorm}) > 0`)

  // Overlay action fade-in, fade-out & one-shot auto-expiry
  stage.setLookAt(0, 0)
  stage.renderNow(t0 + 1000)
  const tOv = Date.now()
  assert.equal(stage.setOverlayAction('nod', { weight: 0.8, blendMode: 'additive', fadeInMs: 200, fadeOutMs: 200, durationMs: 800, boneMask: ['head'] }), true)
  stage.renderNow(tOv + 100)
  const midIn = stage.getInspectorState().overlayActions
  assert.equal(midIn.length, 1)
  assert.ok(Math.abs(midIn[0].weight - 0.4) < 0.05, `expected fadeIn mid-weight ~0.4, got ${midIn[0].weight}`)
  stage.renderNow(tOv + 700)
  const midOut = stage.getState().overlayActions
  assert.equal(midOut.length, 1)
  assert.ok(Math.abs(midOut[0].weight - 0.4) < 0.05, `expected fadeOut mid-weight ~0.4, got ${midOut[0].weight}`)
  stage.renderNow(tOv + 900)
  assert.equal(stage.getInspectorState().overlayActions.length, 0, 'one-shot overlay auto-expires past durationMs')

  // Manual clearOverlayAction
  assert.equal(stage.setOverlayAction('waving', { weight: 1, durationMs: 2000 }), true)
  assert.equal(stage.getState().overlayActions.length, 1)
  assert.equal(stage.clearOverlayAction('waving'), true)
  assert.equal(stage.getState().overlayActions.length, 0)

  // Physics tuning clamping & reset + wind deflection
  const tuned = stage.setPhysicsTuning({ stiffnessScale: 9, dampingScale: 0.1, gravityScale: 0, windStrength: 1.5 })
  assert.deepEqual(tuned, { stiffnessScale: 3, dampingScale: 0.25, gravityScale: 0, windStrength: 1.5 })
  let windStep = null
  for (let i = 1; i <= 15; i += 1) {
    windStep = stage.renderNow(tOv + 1000 + i * 16)
  }
  assert.ok(Math.abs(windStep.physicsState.tail_spring.angle) > 1, 'windStrength deflects tail physics')

  // Upgraded WebGL2 debugOverlay draws bounds, bones, joints, magenta physics vectors, and hitAreas cleanly
  stage.setRuntimeOptions({ debugOverlay: true })
  glCalls.length = 0
  stage.renderNow(tOv + 1300)
  assert.equal(programCount, 2, 'enabling debugOverlay lazily compiles 2nd shader program')
  const lineDraws = glCalls.filter((c) => c[0] === 'drawArrays' && c[1] === 0x0001)
  assert.ok(lineDraws.length >= 4, `expected >= 4 gl.LINES batches (bounds, bones, joints, physics, hitAreas), got ${lineDraws.length}`)
  // Magenta physics vector color (0.88, 0.3, 0.95) emitted
  assert.ok(glCalls.some((c) => c[0] === 'uniform4f' && c[1] === 'u_color' && Math.abs(c[2] - 0.88) < 1e-3 && Math.abs(c[4] - 0.95) < 1e-3))

  // Reset physics tuning & motionState
  stage.resetPhysicsTuning()
  assert.deepEqual(stage.getState().physicsTuning, { stiffnessScale: 1, dampingScale: 1, gravityScale: 1, windStrength: 0 })
  stage.setMotionState({ posture: 'peeking', edgeSide: 'left', moodEnergy: 0.75 })
  assert.equal(stage.getInspectorState().motionState.posture, 'peeking')
  assert.equal(stage.getInspectorState().motionState.edgeSide, 'left')
  assert.equal(stage.getInspectorState().motionState.moodEnergy, 0.75)

  // Dispose clears overlays, physicsTuning, and motionState
  stage.dispose()
  assert.deepEqual(stage.getState().overlayActions, [])
  assert.deepEqual(stage.getState().physicsTuning, { stiffnessScale: 1, dampingScale: 1, gravityScale: 1, windStrength: 0 })
  assert.equal(stage.getState().motionState.posture, 'standing')

  // Canvas2D upgraded debugOverlay draws boundsBox + magenta physicsLines alongside bones/joints/hitAreas
  const { buildDebugOverlayLines } = require('../../apps/desktop/src/stage/open-rig-stage.js')
  const debugLines = buildDebugOverlayLines(windStep)
  assert.ok(debugLines.boundsBox && debugLines.boundsBoxLines.length === 16)
  assert.ok(debugLines.physicsLines.length >= 4)

  const c2dStrokes = []
  let currentStrokeStyle = ''
  const canvas2dDebug = {
    width: 256,
    height: 256,
    style: {},
    getContext: (type) => (type === '2d' ? {
      clearRect: () => {},
      save: () => {},
      restore: () => {},
      beginPath: () => {},
      moveTo: () => {},
      lineTo: () => {},
      closePath: () => {},
      clip: () => {},
      transform: () => {},
      drawImage: () => {},
      arc: () => {},
      stroke: () => c2dStrokes.push(['stroke', currentStrokeStyle]),
      strokeRect: () => c2dStrokes.push(['strokeRect', currentStrokeStyle]),
      setLineDash: () => {},
      set strokeStyle(v) { currentStrokeStyle = v },
      get strokeStyle() { return currentStrokeStyle },
      globalAlpha: 1,
      globalCompositeOperation: 'source-over'
    } : null),
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 256, height: 256 })
  }
  const stage2d = createOpenRigStage({
    canvas: canvas2dDebug,
    fetchJson: async () => rig,
    loadImage: async () => ({ width: 96, height: 96 }),
    scheduleFrame: () => 1,
    cancelScheduledFrame: () => {}
  })
  await stage2d.load({ defaultAction: 'idle', model: { entryUrl: 'file:///rig/rig.json', baseUrl: 'file:///rig/' } })
  stage2d.setRuntimeOptions({ debugOverlay: true })
  stage2d.setPhysicsTuning({ windStrength: 1.5 })
  stage2d.renderNow(Date.now() + 20)
  assert.ok(c2dStrokes.some((s) => s[0] === 'strokeRect' && s[1].includes('90, 184, 255')), 'Canvas2D debugOverlay strokes character boundsBox')
  assert.ok(c2dStrokes.some((s) => s[0] === 'stroke' && s[1].includes('225, 76, 242')), 'Canvas2D debugOverlay strokes magenta physics vectors')
  stage2d.dispose()

  // PetStageController forwarding for setOverlayAction, clearOverlayAction, setPhysicsTuning, resetPhysicsTuning
  const fwdCalls = { setOverlay: [], clearOverlay: [], setPhys: [], resetPhys: 0 }
  const controller = createPetStageController({
    canvas: createMockCanvas(),
    catEl: { style: {} },
    openRigStageFactory: () => ({
      load: async () => ({ ok: true }),
      resize: () => {},
      setOverlayAction: (...a) => { fwdCalls.setOverlay.push(a); return true },
      clearOverlayAction: (...a) => { fwdCalls.clearOverlay.push(a); return true },
      setPhysicsTuning: (...a) => { fwdCalls.setPhys.push(a); return a[0] },
      resetPhysicsTuning: () => { fwdCalls.resetPhys += 1; return { stiffnessScale: 1, dampingScale: 1, gravityScale: 1, windStrength: 0 } },
      getState: () => ({ loaded: true }),
      dispose: () => {}
    })
  })
  assert.equal(controller.setOverlayAction('nod'), false)
  assert.equal(controller.setPhysicsTuning({ windStrength: 1 }), false)
  await controller.configure({
    renderMode: 'live2d-open',
    defaultAction: 'idle',
    physicsTuning: { windStrength: 0.8 },
    model: { entryUrl: 'file:///rig.json', baseUrl: 'file:///', canvasWidth: 256, canvasHeight: 256 }
  }, 0.5)
  assert.deepEqual(fwdCalls.setPhys[0], [{ windStrength: 0.8 }])
  assert.equal(controller.setOverlayAction('waving', { weight: 0.6 }), true)
  assert.equal(controller.clearOverlayAction('waving'), true)
  assert.deepEqual(controller.setPhysicsTuning({ stiffnessScale: 2 }), { stiffnessScale: 2 })
  assert.deepEqual(controller.resetPhysicsTuning(), { stiffnessScale: 1, dampingScale: 1, gravityScale: 1, windStrength: 0 })
  assert.equal(fwdCalls.setOverlay.length, 1)
  assert.equal(fwdCalls.clearOverlay.length, 1)
  assert.equal(fwdCalls.resetPhys, 1)
  controller.dispose()
})

test('Wave 22: OpenRigStage supports invertedMask, multiply/screen color uniforms, 2D keyforms, playVisemeTimeline, inspector parameters, and controller forwarding', async () => {
  const glCalls = []
  const makeGl = () => ({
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
    NOTEQUAL: 27,
    KEEP: 28,
    REPLACE: 29,
    FUNC_ADD: 30,
    SRC_ALPHA: 31,
    ONE_MINUS_SRC_ALPHA: 32,
    DST_COLOR: 33,
    ONE: 34,
    ONE_MINUS_SRC_COLOR: 35,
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
    getUniformLocation: (_p, name) => ({ name }),
    createBuffer: () => ({}),
    deleteBuffer: () => {},
    createTexture: () => ({}),
    deleteTexture: () => {},
    bindTexture: () => {},
    texParameteri: () => {},
    texImage2D: () => {},
    viewport: () => {},
    clearColor: () => {},
    clearStencil: () => {},
    clear: () => {},
    enable: () => {},
    disable: () => {},
    colorMask: () => {},
    stencilFunc: (...a) => glCalls.push(['stencilFunc', ...a]),
    stencilOp: () => {},
    blendEquation: () => {},
    blendFuncSeparate: () => {},
    useProgram: () => {},
    uniform1f: () => {},
    uniform2f: () => {},
    uniform4f: (loc, r, g, b, a) => glCalls.push(['uniform4f', loc?.name, r, g, b, a]),
    activeTexture: () => {},
    bindBuffer: () => {},
    bufferData: () => {},
    enableVertexAttribArray: () => {},
    vertexAttribPointer: () => {},
    drawElements: () => {}
  })

  const rig = buildLive2DOpenRig({
    layers: [
      { id: 'eye_l', image: 'layers/eye_l.png', x: 80, y: 80, width: 40, height: 30 },
      { id: 'face', image: 'layers/face.png', x: 60, y: 40, width: 120, height: 120 }
    ],
    canvas: { width: 256, height: 256 }
  })
  const face = rig.parts.find((p) => p.id === 'face')
  face.clippingMask = ['eye_l']
  face.invertedMask = true
  face.multiplyColor = [0.9, 0.85, 0.95, 1]
  face.screenColor = [0.1, 0.05, 0.08, 1]

  const glCanvas = {
    width: 256,
    height: 256,
    style: {},
    getContext: (type) => (type === 'webgl2' ? makeGl() : null),
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 256, height: 256 })
  }
  const stage = createOpenRigStage({
    canvas: glCanvas,
    fetchJson: async () => rig,
    loadImage: async () => ({ width: 64, height: 64 }),
    scheduleFrame: () => 1,
    cancelScheduledFrame: () => {}
  })
  await stage.load({ defaultAction: 'idle', model: { entryUrl: 'file:///rig.json', baseUrl: 'file:///' } })
  assert.ok(glCalls.some((c) => c[0] === 'stencilFunc' && c[1] === 27), 'invertedMask uses stencil NOTEQUAL')
  assert.ok(glCalls.some((c) => c[0] === 'uniform4f' && c[1] === 'u_multiplyColor' && Math.abs(c[2] - 0.9) < 1e-4))
  assert.ok(glCalls.some((c) => c[0] === 'uniform4f' && c[1] === 'u_screenColor' && Math.abs(c[2] - 0.1) < 1e-4))

  assert.equal(stage.playVisemeTimeline([{ startMs: 0, endMs: 500, level: 0.85, vowel: 'a' }]), true)
  stage.renderNow(Date.now() + 80)
  assert.ok(stage.getState().lipSync > 0)
  assert.ok(Array.isArray(stage.getInspectorState().parameters) && stage.getInspectorState().parameters.length > 0)
  assert.equal(stage.clearVisemeTimeline(), true)
  assert.equal(stage.getState().lipSync, 0)
  stage.dispose()

  // Canvas2D invertedMask evenodd clip check
  const clipModes = []
  const c2dCanvas = {
    width: 256,
    height: 256,
    style: {},
    getContext: (type) => (type === '2d' ? {
      clearRect: () => {},
      save: () => {},
      restore: () => {},
      beginPath: () => {},
      moveTo: () => {},
      lineTo: () => {},
      closePath: () => {},
      clip: (mode) => clipModes.push(mode || 'nonzero'),
      transform: () => {},
      drawImage: () => {},
      globalAlpha: 1,
      globalCompositeOperation: 'source-over'
    } : null),
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 256, height: 256 })
  }
  const stage2d = createOpenRigStage({
    canvas: c2dCanvas,
    fetchJson: async () => rig,
    loadImage: async () => ({ width: 64, height: 64 }),
    scheduleFrame: () => 1,
    cancelScheduledFrame: () => {}
  })
  await stage2d.load({ defaultAction: 'idle', model: { entryUrl: 'file:///rig.json', baseUrl: 'file:///' } })
  assert.ok(clipModes.includes('evenodd'), 'Canvas2D invertedMask uses evenodd clipping')
  stage2d.dispose()

  // PetStageController forwarding for playVisemeTimeline / clearVisemeTimeline
  const visemeCalls = []
  const controller = createPetStageController({
    canvas: createMockCanvas(),
    catEl: { style: {} },
    openRigStageFactory: () => ({
      load: async () => ({ ok: true }),
      resize: () => {},
      playVisemeTimeline: (...a) => { visemeCalls.push(['play', ...a]); return true },
      clearVisemeTimeline: () => { visemeCalls.push(['clear']); return true },
      getState: () => ({ loaded: true }),
      dispose: () => {}
    })
  })
  await controller.configure({
    renderMode: 'live2d-open',
    defaultAction: 'idle',
    model: { entryUrl: 'file:///rig.json', baseUrl: 'file:///', canvasWidth: 256, canvasHeight: 256 }
  }, 0.5)
  assert.equal(controller.playVisemeTimeline([{ startMs: 0, endMs: 100, level: 0.7, vowel: 'e' }]), true)
  assert.equal(controller.clearVisemeTimeline(), true)
  assert.equal(visemeCalls.length, 2)
  controller.dispose()
})

test('Wave 23: OpenRigStage camera transform/hitTest alignment, pose switching, partOpacity, expressionIntensity, triggerHitArea, and PetStageController forwarding', async () => {
  const rig = buildLive2DOpenRig({
    layers: [
      { id: 'body', image: 'layers/body.png', x: 88, y: 120, width: 80, height: 80 },
      { id: 'face', image: 'layers/face.png', x: 88, y: 40, width: 80, height: 80 },
      { id: 'outfit_a', image: 'layers/outfit_a.png', x: 88, y: 120, width: 80, height: 80, poseGroup: 'Outfit' },
      { id: 'outfit_b', image: 'layers/outfit_b.png', x: 88, y: 120, width: 80, height: 80, poseGroup: 'Outfit' }
    ],
    canvas: { width: 256, height: 256 }
  })
  rig.expressions.smile = { parameters: { ParamMouthForm: 1 } }

  const transforms = []
  const c2dCanvas = {
    width: 256,
    height: 256,
    style: {},
    getContext: (type) => (type === '2d' ? {
      clearRect: () => {},
      save: () => {},
      restore: () => {},
      translate: (...a) => transforms.push(['translate', ...a]),
      scale: (...a) => transforms.push(['scale', ...a]),
      beginPath: () => {},
      moveTo: () => {},
      lineTo: () => {},
      closePath: () => {},
      clip: () => {},
      transform: () => {},
      drawImage: () => {},
      globalAlpha: 1,
      globalCompositeOperation: 'source-over'
    } : null),
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 256, height: 256 })
  }
  const hitEvents = []
  const stage = createOpenRigStage({
    canvas: c2dCanvas,
    fetchJson: async () => rig,
    loadImage: async () => ({ width: 80, height: 80 }),
    scheduleFrame: () => 1,
    cancelScheduledFrame: () => {},
    onHitArea: (ev) => hitEvents.push(ev)
  })
  await stage.load({ defaultAction: 'idle', model: { entryUrl: 'file:///rig.json', baseUrl: 'file:///' } })

  // Camera framing shifts center & hitTest inverse matches
  assert.deepEqual(stage.setCamera({ zoom: 1.5, offsetX: 0.4, offsetY: 0.2 }), { zoom: 1.5, offsetX: 0.4, offsetY: 0.2 })
  stage.renderNow(Date.now() + 20)
  assert.ok(transforms.some((t) => t[0] === 'scale' && Math.abs(t[1] - 1.5) < 1e-6))
  // Center (128, 128) shifted by offsetX=+0.4 (+51.2px) and offsetY=+0.2 (-25.6px) => (179.2, 102.4)
  assert.equal(stage.hitTest(179, 102, { notify: false }).hit, true)
  assert.equal(stage.hitTest(20, 230, { notify: false }).hit, false)
  assert.deepEqual(stage.resetCamera(), { zoom: 1, offsetX: 0, offsetY: 0 })

  // Pose group switching & partOpacity
  assert.equal(stage.setPosePart('outfit_b'), true)
  assert.equal(stage.setPosePart('__proto__'), false)
  const t0 = Date.now() + 100
  for (let i = 0; i < 20; i += 1) stage.renderNow(t0 + i * 20)
  const inspPose = stage.getInspectorState()
  assert.equal(inspPose.poseGroups[0].activePartId, 'outfit_b')

  assert.equal(stage.setPartOpacity('face', 0), true)
  assert.equal(stage.setPartOpacity('constructor', 0), false)
  stage.renderNow(t0 + 450)
  assert.equal(stage.getInspectorState().parts.find((p) => p.id === 'face')?.opacity, 0)
  stage.clearPartOpacityOverrides()
  stage.renderNow(t0 + 480)
  assert.equal(stage.getInspectorState().parts.find((p) => p.id === 'face')?.opacity, 1)

  // expressionIntensity
  stage.setExpression('smile', { fadeMs: 0, intensity: 0.5 })
  stage.renderNow(t0 + 500)
  const mouthParam = stage.getInspectorState().parameters.find((p) => p.id === 'ParamMouthForm')
  assert.ok(Math.abs(mouthParam.value - 0.5) < 1e-3)

  // triggerHitArea
  const headHit = stage.triggerHitArea('head', { notify: true })
  assert.equal(headHit.hit, true)
  assert.equal(hitEvents.length, 1)
  stage.dispose()

  // PetStageController forwarding
  const fwdCalls = []
  const controller = createPetStageController({
    canvas: createMockCanvas(),
    catEl: { style: {} },
    openRigStageFactory: () => ({
      load: async () => ({ ok: true }),
      resize: () => {},
      setCamera: (...a) => { fwdCalls.push(['setCamera', ...a]); return a[0] },
      resetCamera: () => { fwdCalls.push(['resetCamera']); return { zoom: 1, offsetX: 0, offsetY: 0 } },
      setPosePart: (...a) => { fwdCalls.push(['setPosePart', ...a]); return true },
      setPartOpacity: (...a) => { fwdCalls.push(['setPartOpacity', ...a]); return true },
      clearPartOpacityOverrides: () => { fwdCalls.push(['clearPartOpacityOverrides']); return true },
      setExpressionIntensity: (...a) => { fwdCalls.push(['setExpressionIntensity', ...a]); return a[0] },
      triggerHitArea: (...a) => { fwdCalls.push(['triggerHitArea', ...a]); return { hit: true, areaId: a[0] } },
      getState: () => ({ loaded: true }),
      dispose: () => {}
    })
  })
  await controller.configure({
    renderMode: 'live2d-open',
    defaultAction: 'idle',
    model: { entryUrl: 'file:///rig.json', baseUrl: 'file:///', canvasWidth: 256, canvasHeight: 256 }
  }, 0.5)
  controller.setCamera({ zoom: 1.2 })
  controller.resetCamera()
  controller.setPosePart({ groupId: 'outfit', partId: 'outfit_b' })
  controller.setPartOpacity('face', 0.4)
  controller.clearPartOpacityOverrides()
  controller.setExpressionIntensity(0.6)
  controller.triggerHitArea('head')
  assert.equal(fwdCalls.length, 7)
  controller.dispose()
})

test('Wave 24: OpenRigStage autoFrameCamera, PetStageController autoFrameCamera forwarding, and stagePreset hydration precedence', async () => {
  const rig = buildLive2DOpenRig({
    layers: [
      { id: 'body', image: 'layers/body.png', x: 98, y: 120, width: 60, height: 100 },
      { id: 'face', image: 'layers/face.png', x: 98, y: 30, width: 60, height: 60 }
    ],
    canvas: { width: 256, height: 256 }
  })
  const stage = createOpenRigStage({
    canvas: createMockCanvas(),
    fetchJson: async () => rig,
    loadImage: async () => ({ width: 60, height: 60 }),
    scheduleFrame: () => 1,
    cancelScheduledFrame: () => {}
  })
  await stage.load({ defaultAction: 'idle', model: { entryUrl: 'file:///rig.json', baseUrl: 'file:///' } })
  const fullCam = stage.autoFrameCamera('full')
  const portraitCam = stage.autoFrameCamera('portrait')
  assert.ok(fullCam.zoom >= 0.5 && fullCam.zoom <= 2.5)
  assert.ok(portraitCam.zoom >= fullCam.zoom)
  assert.ok(portraitCam.offsetY < 0, `expected head-centered portrait offsetY < 0, got ${portraitCam.offsetY}`)
  assert.deepEqual(stage.setCamera({ autoFrame: 'full' }), fullCam)
  stage.dispose()

  const calls = []
  const controller = createPetStageController({
    canvas: createMockCanvas(),
    catEl: { style: {} },
    openRigStageFactory: () => ({
      load: async () => ({ ok: true }),
      resize: () => {},
      setRuntimeOptions: (v) => calls.push(['runtimeOptions', v]),
      setFacing: (v) => calls.push(['facing', v]),
      setMotionState: (v) => calls.push(['motionState', v]),
      setPhysicsTuning: (v) => calls.push(['physicsTuning', v]),
      setCamera: (v) => calls.push(['camera', v]),
      autoFrameCamera: (m) => { calls.push(['autoFrameCamera', m]); return { zoom: 1.5, offsetX: 0, offsetY: -0.2 } },
      setExpressionIntensity: (v) => calls.push(['expressionIntensity', v]),
      setExpression: (e, opts) => calls.push(['expression', e, opts]),
      setPosePart: (p, g) => calls.push(['posePart', p, g]),
      setPartOpacity: (k, v) => calls.push(['partOpacity', k, v]),
      setParameterOverride: (k, v) => calls.push(['parameterOverride', k, v]),
      getState: () => ({ loaded: true }),
      dispose: () => {}
    })
  })
  await controller.configure({
    renderMode: 'live2d-open',
    defaultAction: 'idle',
    model: { entryUrl: 'file:///rig.json', baseUrl: 'file:///', canvasWidth: 256, canvasHeight: 256 },
    stagePreset: {
      camera: { zoom: 1.3, offsetX: 0.1, offsetY: -0.1 },
      expression: 'happy',
      expressionIntensity: 0.7,
      facing: -1,
      posture: 'sitting',
      poseParts: { outfit: 'outfit_b' },
      partOpacityOverrides: { face: 0.8 },
      physicsTuning: { stiffnessScale: 1.4 },
      parameterOverrides: { ParamAngleZ: 8 },
      runtimeOptions: { autoBlink: false }
    },
    // Explicit top-level camera overrides preset camera
    camera: { zoom: 1.9, offsetX: 0, offsetY: 0 }
  }, 0.5)
  assert.ok(calls.some((c) => c[0] === 'posePart' && c[1] === 'outfit_b' && c[2] === 'outfit'))
  assert.ok(calls.some((c) => c[0] === 'partOpacity' && c[1] === 'face' && c[2] === 0.8))
  assert.ok(calls.some((c) => c[0] === 'parameterOverride' && c[1] === 'ParamAngleZ' && c[2] === 8))
  assert.ok(calls.some((c) => c[0] === 'expression' && c[1] === 'happy'))
  assert.deepEqual(calls.filter((c) => c[0] === 'camera').at(-1), ['camera', { zoom: 1.9, offsetX: 0, offsetY: 0 }])
  controller.autoFrameCamera('portrait')
  assert.deepEqual(calls.at(-1), ['autoFrameCamera', 'portrait'])
  controller.dispose()
})

test('Wave 25: OpenRigStage MOTION_PRIORITY queue drain, once-per-clip onActionComplete, and soundEnabled enumerability', async () => {
  const { MOTION_PRIORITY } = require('../../apps/desktop/src/stage/open-rig-stage')
  const rig = buildLive2DOpenRig({
    layers: [{ id: 'body', image: 'layers/body.png', x: 98, y: 120, width: 60, height: 100 }],
    canvas: { width: 256, height: 256 }
  })
  rig.animations.wave = { durationMs: 300, loop: false, bones: {} }
  rig.animations.nod = { durationMs: 300, loop: false, bones: {} }
  const completions = []
  const stage = createOpenRigStage({
    canvas: createMockCanvas(),
    fetchJson: async () => rig,
    loadImage: async () => ({ width: 60, height: 60 }),
    scheduleFrame: () => 1,
    cancelScheduledFrame: () => {},
    onActionComplete: (a) => completions.push(a)
  })
  await stage.load({ defaultAction: 'idle', model: { entryUrl: 'file:///rig.json', baseUrl: 'file:///' } })

  assert.equal(Object.prototype.propertyIsEnumerable.call(stage.getState().runtimeOptions, 'soundEnabled'), false)
  stage.setRuntimeOptions({ soundEnabled: false })
  assert.equal(stage.getState().runtimeOptions.soundEnabled, false)
  assert.equal(Object.prototype.propertyIsEnumerable.call(stage.getState().runtimeOptions, 'soundEnabled'), true)

  assert.equal(stage.setAction('wave', { priority: MOTION_PRIORITY.FORCE }), true)
  assert.equal(stage.setAction('idle', { priority: MOTION_PRIORITY.IDLE }), false)
  assert.equal(stage.setAction('nod', { priority: MOTION_PRIORITY.NORMAL, queueIfBusy: true }), false)
  assert.equal(stage.getState().hasPendingMotion, true)

  const t0 = Date.now()
  stage.renderNow(t0 + 350) // pops queued nod
  assert.equal(stage.getState().currentAction, 'nod')
  assert.equal(stage.getState().hasPendingMotion, false)
  assert.equal(completions.length, 0)

  const t1 = Date.now()
  stage.renderNow(t1 + 350)
  stage.renderNow(t1 + 500)
  assert.equal(completions.length, 1)
  assert.equal(completions[0], 'nod')
  assert.equal(stage.getState().motionFinished, true)
  assert.equal(stage.getState().currentMotionPriority, MOTION_PRIORITY.NONE)
  stage.dispose()
})

test('Wave 26: OpenRigStage setSkin preloads skin textures, setSoundVolume clamps, and PetStageController forwards & hydrates stagePreset skin/soundVolume', async () => {
  const rig = buildLive2DOpenRig({
    layers: [{ id: 'hat', image: 'layers/hat_default.png', x: 98, y: 20, width: 60, height: 40 }],
    canvas: { width: 256, height: 256 }
  })
  rig.skins = {
    default: { hat: { image: 'layers/hat_default.png', width: 60, height: 40 } },
    royal: { hat: { image: 'layers/hat_royal.png', width: 72, height: 48 } }
  }
  rig.activeSkin = 'default'
  const loadedUrls = []
  const stage = createOpenRigStage({
    canvas: createMockCanvas(),
    fetchJson: async () => rig,
    loadImage: async (url) => { loadedUrls.push(url); return { width: 60, height: 40 } },
    scheduleFrame: () => 1,
    cancelScheduledFrame: () => {}
  })
  await stage.load({ defaultAction: 'idle', model: { entryUrl: 'file:///rig.json', baseUrl: 'file:///pack/' } })
  assert.ok(loadedUrls.some((u) => u.endsWith('layers/hat_royal.png')), 'skin images must be preloaded on load()')
  assert.equal(stage.getState().currentSkin, 'default')
  assert.deepEqual(stage.getState().availableSkins, ['default', 'royal'])
  assert.equal(stage.setSkin('royal'), true)
  assert.equal(stage.setSkin('__proto__'), false)
  assert.equal(stage.setSkin('missing'), false)
  assert.equal(stage.getState().currentSkin, 'royal')
  assert.equal(stage.setSoundVolume(0.35), 0.35)
  assert.equal(stage.setSoundVolume(2.5), 1)
  assert.equal(stage.getState().soundVolume, 1)
  stage.dispose()

  const forwarded = []
  const controller = createPetStageController({
    canvas: createMockCanvas(),
    catEl: { style: {} },
    openRigStageFactory: () => ({
      load: async () => ({ ok: true }),
      resize: () => {},
      setSkin: (s) => { forwarded.push(['skin', s]); return true },
      setSoundVolume: (v) => { forwarded.push(['vol', v]); return v },
      getState: () => ({}),
      dispose: () => {}
    })
  })
  await controller.configure({
    renderMode: 'live2d-open',
    defaultAction: 'idle',
    model: { entryUrl: 'file:///rig.json', baseUrl: 'file:///' },
    stagePreset: { skin: 'royal', soundVolume: 0.42 }
  }, 0.5)
  assert.deepEqual(forwarded, [['skin', 'royal'], ['vol', 0.42]])
  assert.equal(controller.setSkin('default'), true)
  assert.equal(controller.setSoundVolume(0.6), 0.6)
  controller.dispose()
})

test('Wave 27: OpenRigStage setTimeScale/setPaused/seekMotion (zero jump on resume) and PetStageController forwarding + stagePreset.timeScale hydration', async () => {
  const rig = buildLive2DOpenRig({
    layers: [{ id: 'body', image: 'layers/body.png', x: 98, y: 120, width: 60, height: 100 }],
    canvas: { width: 256, height: 256 }
  })
  rig.animations.wave = { durationMs: 1000, loop: false, bones: {} }
  const stage = createOpenRigStage({
    canvas: createMockCanvas(),
    fetchJson: async () => rig,
    loadImage: async () => ({ width: 60, height: 60 }),
    scheduleFrame: () => 1,
    cancelScheduledFrame: () => {}
  })
  await stage.load({ defaultAction: 'wave', model: { entryUrl: 'file:///rig.json', baseUrl: 'file:///' } })
  assert.equal(stage.setTimeScale(2), 2)
  assert.equal(stage.setTimeScale(99), 4)
  assert.equal(stage.setTimeScale(0.01), 0.1)
  assert.equal(stage.setTimeScale(2), 2)
  const t0 = Date.now()
  stage.renderNow(t0 + 100)
  assert.ok(Math.abs(stage.getState().motionElapsedMs - 200) < 5)
  assert.equal(stage.setPaused(true), true)
  stage.renderNow(t0 + 500)
  assert.ok(Math.abs(stage.getState().motionElapsedMs - 200) < 5, 'paused clock must not advance')
  assert.equal(stage.seekMotion(650), 650)
  assert.equal(stage.getState().motionElapsedMs, 650)
  assert.equal(stage.setPaused(false), false)
  assert.equal(stage.getInspectorState().motionDurationMs, 1000)
  stage.dispose()

  const calls = []
  const controller = createPetStageController({
    canvas: createMockCanvas(),
    catEl: { style: {} },
    openRigStageFactory: () => ({
      load: async () => ({ ok: true }),
      resize: () => {},
      setTimeScale: (v) => { calls.push(['timeScale', v]); return v },
      setPaused: (v) => { calls.push(['paused', v]); return v },
      seekMotion: (v) => { calls.push(['seek', v]); return v },
      getState: () => ({}),
      dispose: () => {}
    })
  })
  await controller.configure({
    renderMode: 'live2d-open',
    defaultAction: 'wave',
    model: { entryUrl: 'file:///rig.json', baseUrl: 'file:///' },
    stagePreset: { timeScale: 1.5 }
  }, 0.5)
  assert.deepEqual(calls, [['timeScale', 1.5]])
  assert.equal(controller.setPaused(true), true)
  assert.equal(controller.seekMotion(300), 300)
  controller.dispose()
})

test('Wave 28: OpenRigStage maskOnly solid stencil/Canvas2D clip, setStageTint/resetStageTint & PetStageController forwarding/hydration', async () => {
  const uniform4f = []
  const uniform1f = []
  const drawnCounts = []
  const gl = {
    VERTEX_SHADER: 0x8b31,
    FRAGMENT_SHADER: 0x8b30,
    COMPILE_STATUS: 0x8b81,
    LINK_STATUS: 0x8b82,
    TEXTURE_2D: 0x0de1,
    TEXTURE0: 0x84c0,
    TEXTURE_WRAP_S: 0x2802,
    TEXTURE_WRAP_T: 0x2803,
    TEXTURE_MIN_FILTER: 0x2801,
    TEXTURE_MAG_FILTER: 0x2800,
    CLAMP_TO_EDGE: 0x812f,
    LINEAR: 0x2601,
    RGBA: 0x1908,
    UNSIGNED_BYTE: 0x1401,
    ARRAY_BUFFER: 0x8892,
    ELEMENT_ARRAY_BUFFER: 0x8893,
    DYNAMIC_DRAW: 0x88e8,
    FLOAT: 0x1406,
    UNSIGNED_SHORT: 0x1403,
    TRIANGLES: 0x0004,
    COLOR_BUFFER_BIT: 0x4000,
    STENCIL_BUFFER_BIT: 0x0400,
    BLEND: 0x0be2,
    STENCIL_TEST: 0x0b90,
    FUNC_ADD: 0x8006,
    SRC_ALPHA: 0x0302,
    ONE_MINUS_SRC_ALPHA: 0x0303,
    ONE: 1,
    ALWAYS: 0x0207,
    EQUAL: 0x0202,
    NOTEQUAL: 0x0205,
    KEEP: 0x1e00,
    REPLACE: 0x1e01,
    isContextLost: () => false,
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
    getUniformLocation: (_p, name) => ({ name }),
    createBuffer: () => ({}),
    deleteBuffer: () => {},
    createTexture: () => ({}),
    deleteTexture: () => {},
    bindTexture: () => {},
    texParameteri: () => {},
    texImage2D: () => {},
    activeTexture: () => {},
    bindBuffer: () => {},
    bufferData: () => {},
    enableVertexAttribArray: () => {},
    vertexAttribPointer: () => {},
    useProgram: () => {},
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
    uniform1f: (loc, v) => uniform1f.push([loc?.name, v]),
    uniform2f: () => {},
    uniform3f: () => {},
    uniform4f: (loc, a, b, c, d) => uniform4f.push([loc?.name, a, b, c, d]),
    drawElements: (_m, count) => drawnCounts.push(count)
  }
  const canvasGl = {
    width: 256,
    height: 256,
    style: {},
    getContext: (type) => (type === 'webgl2' ? gl : null),
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 256, height: 256 }),
    addEventListener: () => {},
    removeEventListener: () => {}
  }

  const rig = {
    schemaVersion: 1,
    format: 'openpet-rig-v1',
    rigType: 'skeleton-spine',
    canvas: { width: 256, height: 256 },
    parameters: [{ id: 'ParamBreath', min: 0, default: 0, max: 1 }],
    bones: [{ id: 'root', parentId: null, x: 128, y: 128, rotation: 0, scaleX: 1, scaleY: 1 }],
    ikConstraints: [],
    parts: [
      {
        id: '__clip_mask',
        slot: 'mask',
        image: 'missing-mask-fallback.png',
        zIndex: 0,
        opacity: 1,
        visible: true,
        blendMode: 'normal',
        maskOnly: true,
        parentBoneId: 'root',
        x: 128,
        y: 128,
        width: 80,
        height: 80
      },
      {
        id: 'body',
        slot: 'body',
        image: 'layers/body.png',
        zIndex: 1,
        opacity: 0.8,
        visible: true,
        blendMode: 'normal',
        clippingMask: ['__clip_mask'],
        multiplyColor: [0.5, 1, 1, 1],
        screenColor: [0.2, 0, 0, 1],
        parentBoneId: 'root',
        x: 128,
        y: 128,
        width: 60,
        height: 60
      }
    ],
    physics: [],
    expressions: { normal: { parameters: {} } },
    animations: { idle: { durationMs: 1000, loop: true } },
    hitAreas: [{ id: 'body', x: 98, y: 98, width: 60, height: 60 }]
  }

  const stage = createOpenRigStage({
    canvas: canvasGl,
    fetchJson: async () => rig,
    loadImage: async () => ({ width: 64, height: 64 }),
    scheduleFrame: () => 1,
    cancelScheduledFrame: () => {}
  })
  await stage.load({ defaultAction: 'idle', model: { entryUrl: 'file:///rig.json', baseUrl: 'file:///' } })
  const applied = stage.setStageTint({ opacity: 0.5, multiplyColor: [0.8, 0.5, 1], screenColor: [0.5, 0.25, 0] })
  assert.deepEqual(applied, { opacity: 0.5, multiplyColor: [0.8, 0.5, 1], screenColor: [0.5, 0.25, 0] })
  uniform1f.length = 0
  uniform4f.length = 0
  drawnCounts.length = 0
  stage.renderNow(Date.now() + 16)
  // Stencil mask draw (alphaCutoff=0) + 1 colored draw (maskOnly is NOT drawn as color pass)
  assert.equal(drawnCounts.length, 2)
  assert.ok(uniform1f.some(([n, v]) => n === 'u_alphaCutoff' && v === 0))
  assert.ok(uniform1f.some(([n, v]) => n === 'u_opacity' && Math.abs(v - 0.4) < 1e-4))
  const mulCall = uniform4f.filter(([n]) => n === 'u_multiplyColor').at(-1)
  const scrCall = uniform4f.filter(([n]) => n === 'u_screenColor').at(-1)
  assert.ok(Math.abs(mulCall[1] - 0.4) < 1e-4 && Math.abs(mulCall[2] - 0.5) < 1e-4)
  assert.ok(Math.abs(scrCall[1] - 0.6) < 1e-4 && Math.abs(scrCall[2] - 0.25) < 1e-4)

  // Reset stageTint
  assert.deepEqual(stage.resetStageTint(), { opacity: 1, multiplyColor: [1, 1, 1], screenColor: [0, 0, 0] })
  assert.equal(stage.setStageTint({ opacity: 0.01 }).opacity, 0.1)
  assert.equal(stage.setStageTint({ multiplyColor: '#ff8000' }).multiplyColor[0], 1)
  assert.equal(stage.getInspectorState().stageTint.opacity, 0.1)
  stage.dispose()
  assert.equal(stage.getState().stageTint.opacity, 1)

  // Canvas2D maskOnly skip + globalAlpha scaling
  let clips = 0
  let draws = 0
  let lastAlpha = 0
  const ctx2d = {
    clearRect: () => {},
    save: () => {},
    restore: () => {},
    translate: () => {},
    scale: () => {},
    beginPath: () => {},
    moveTo: () => {},
    lineTo: () => {},
    closePath: () => {},
    clip: () => { clips += 1 },
    transform: () => {},
    drawImage: () => { draws += 1; lastAlpha = ctx2d.globalAlpha },
    globalAlpha: 1,
    globalCompositeOperation: 'source-over'
  }
  const stage2d = createOpenRigStage({
    canvas: {
      width: 256,
      height: 256,
      style: {},
      getContext: (t) => (t === '2d' ? ctx2d : null),
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 256, height: 256 })
    },
    fetchJson: async () => rig,
    loadImage: async () => ({ width: 64, height: 64 }),
    scheduleFrame: () => 1,
    cancelScheduledFrame: () => {}
  })
  await stage2d.load({ defaultAction: 'idle', model: { entryUrl: 'file:///rig.json', baseUrl: 'file:///' } })
  stage2d.setStageTint({ opacity: 0.5 })
  clips = 0
  draws = 0
  stage2d.renderNow(Date.now() + 16)
  assert.ok(clips >= 1 && draws > 0)
  assert.ok(Math.abs(lastAlpha - 0.4) < 1e-4)
  stage2d.dispose()

  // PetStageController forwarding & stagePreset.stageTint hydration
  const forwarded = []
  const controller = createPetStageController({
    canvas: createMockCanvas(),
    catEl: { style: {} },
    openRigStageFactory: () => ({
      load: async () => ({ ok: true }),
      resize: () => {},
      setStageTint: (v) => { forwarded.push(['set', v]); return v },
      resetStageTint: () => { forwarded.push(['reset']); return { opacity: 1 } },
      getState: () => ({}),
      dispose: () => {}
    })
  })
  await controller.configure({
    renderMode: 'live2d-open',
    defaultAction: 'idle',
    model: { entryUrl: 'file:///rig.json', baseUrl: 'file:///' },
    stagePreset: { stageTint: { opacity: 0.8, multiplyColor: [1, 0.9, 0.85] } }
  }, 0.5)
  assert.deepEqual(forwarded, [['set', { opacity: 0.8, multiplyColor: [1, 0.9, 0.85] }]])
  assert.deepEqual(controller.resetStageTint(), { opacity: 1 })
  controller.dispose()
})

test('Wave 30: PetStageController resyncs Cubism portrait viewport from getCanvasMetrics() and forwards setSkins / stagePreset.skins', async () => {
  const resizeCalls = []
  const cubismController = createPetStageController({
    canvas: createMockCanvas(),
    catEl: { style: {} },
    cubismStageFactory: () => ({
      load: async () => ({ ok: true }),
      resize: (w, h) => resizeCalls.push([w, h]),
      getCanvasMetrics: () => ({ canvasWidth: 580, canvasHeight: 840, aspect: 580 / 840 }),
      getState: () => ({}),
      dispose: () => {}
    })
  })
  await cubismController.configure({
    renderMode: 'live2d-cubism',
    defaultAction: 'idle',
    model: { modelJsonUrl: 'file:///Mao.model3.json', baseUrl: 'file:///' }
  }, 0.5)
  assert.equal(resizeCalls.length, 2, 'expected initial square resize + post-load portrait resize')
  assert.ok(resizeCalls[1][1] > resizeCalls[1][0], `expected portrait viewport height > width, got ${JSON.stringify(resizeCalls[1])}`)
  cubismController.dispose()

  const skinCalls = []
  const rigController = createPetStageController({
    canvas: createMockCanvas(),
    catEl: { style: {} },
    openRigStageFactory: () => ({
      load: async () => ({ ok: true }),
      resize: () => {},
      setSkins: (list) => { skinCalls.push(list); return true },
      getState: () => ({}),
      dispose: () => {}
    })
  })
  await rigController.configure({
    renderMode: 'skeleton-spine',
    defaultAction: 'idle',
    model: { entryUrl: 'file:///rig.json', baseUrl: 'file:///' },
    stagePreset: { skins: ['skin-base', 'eyes/violet'] }
  }, 0.5)
  assert.deepEqual(skinCalls, [['skin-base', 'eyes/violet']])
  assert.equal(rigController.setSkins(['skin-base', 'hair/pink']), true)
  assert.deepEqual(skinCalls[1], ['skin-base', 'hair/pink'])
  rigController.dispose()
})

test('Wave 31: OpenRigStage WebGL2 soft-alpha mask FBO (solid maskOnly + inverted + feedback-free TEXTURE1 unbind), mipmaps, and controller overlayExpressions', async () => {
  const fboCalls = []
  const uniform1fLog = []
  const mipmapCalls = []
  let fboComplete = true
  let currentTexUnit = 0x84c0
  const gl = {
    VERTEX_SHADER: 0x8b31,
    FRAGMENT_SHADER: 0x8b30,
    COMPILE_STATUS: 0x8b81,
    LINK_STATUS: 0x8b82,
    TEXTURE_2D: 0x0de1,
    TEXTURE0: 0x84c0,
    TEXTURE1: 0x84c1,
    TEXTURE_WRAP_S: 0x2802,
    TEXTURE_WRAP_T: 0x2803,
    TEXTURE_MIN_FILTER: 0x2801,
    TEXTURE_MAG_FILTER: 0x2800,
    CLAMP_TO_EDGE: 0x812f,
    LINEAR: 0x2601,
    LINEAR_MIPMAP_LINEAR: 0x2703,
    RGBA: 0x1908,
    UNSIGNED_BYTE: 0x1401,
    UNPACK_FLIP_Y_WEBGL: 0x9240,
    ARRAY_BUFFER: 0x8892,
    ELEMENT_ARRAY_BUFFER: 0x8893,
    DYNAMIC_DRAW: 0x88e8,
    FLOAT: 0x1406,
    UNSIGNED_SHORT: 0x1403,
    TRIANGLES: 0x0004,
    COLOR_BUFFER_BIT: 0x4000,
    STENCIL_BUFFER_BIT: 0x0400,
    BLEND: 0x0be2,
    STENCIL_TEST: 0x0b90,
    CULL_FACE: 0x0b44,
    ALWAYS: 0x0207,
    EQUAL: 0x0202,
    NOTEQUAL: 0x0205,
    KEEP: 0x1e00,
    REPLACE: 0x1e01,
    FUNC_ADD: 0x8006,
    SRC_ALPHA: 0x0302,
    ONE_MINUS_SRC_ALPHA: 0x0303,
    ONE: 1,
    ONE_MINUS_SRC_COLOR: 0x0301,
    DST_COLOR: 0x0306,
    FRAMEBUFFER: 0x8d40,
    COLOR_ATTACHMENT0: 0x8ce0,
    FRAMEBUFFER_COMPLETE: 0x8cd5,
    getError: () => 0,
    isContextLost: () => false,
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
    getUniformLocation: (_p, name) => ({ name }),
    createBuffer: () => ({}),
    deleteBuffer: () => {},
    createTexture: () => ({}),
    deleteTexture: () => {},
    createFramebuffer: () => { fboCalls.push(['createFramebuffer']); return {} },
    deleteFramebuffer: () => fboCalls.push(['deleteFramebuffer']),
    bindFramebuffer: (_t, fb) => fboCalls.push(['bindFramebuffer', Boolean(fb)]),
    framebufferTexture2D: () => fboCalls.push(['framebufferTexture2D']),
    checkFramebufferStatus: () => (fboComplete ? 0x8cd5 : 0),
    bindTexture: (_t, tex) => fboCalls.push(['bindTexture', currentTexUnit, Boolean(tex)]),
    activeTexture: (u) => { currentTexUnit = u; fboCalls.push(['activeTexture', u]) },
    pixelStorei: () => {},
    texParameteri: () => {},
    texImage2D: () => {},
    generateMipmap: (t) => mipmapCalls.push(t),
    viewport: () => {},
    clearColor: () => {},
    clearStencil: () => {},
    clear: () => {},
    enable: (cap) => fboCalls.push(['enable', cap]),
    disable: () => {},
    colorMask: () => {},
    stencilFunc: () => {},
    stencilOp: () => {},
    blendEquation: () => {},
    blendFuncSeparate: () => {},
    useProgram: () => {},
    uniform1f: (loc, v) => uniform1fLog.push([loc?.name, v]),
    uniform1i: () => {},
    uniform2f: () => {},
    uniform3f: () => {},
    uniform4f: () => {},
    bindBuffer: () => {},
    bufferData: () => {},
    enableVertexAttribArray: () => {},
    vertexAttribPointer: () => {},
    drawElements: () => {}
  }
  const rig = {
    schemaVersion: 1,
    format: 'openpet-rig-v1',
    rigType: 'live2d-open',
    canvas: { width: 128, height: 128 },
    parameters: [{ id: 'ParamCheek', min: 0, default: 0, max: 1 }, { id: 'ParamMouthForm', min: -1, default: 0, max: 1 }],
    bones: [{ id: 'root', parentId: null, x: 64, y: 64, rotation: 0, scaleX: 1, scaleY: 1, length: 0 }],
    ikConstraints: [],
    physics: [],
    parts: [
      { id: 'mask_poly', image: 't.png', zIndex: 0, opacity: 1, visible: true, maskOnly: true, x: 64, y: 64, width: 64, height: 64 },
      { id: 'clipped_a', image: 't.png', zIndex: 1, opacity: 1, visible: true, clippingMask: ['mask_poly'], x: 64, y: 64, width: 64, height: 64 },
      { id: 'clipped_inv', image: 't.png', zIndex: 2, opacity: 1, visible: true, clippingMask: ['mask_poly'], invertedMask: true, x: 64, y: 64, width: 64, height: 64 }
    ],
    expressions: {
      normal: { parameters: {} },
      happy: { parameters: { ParamMouthForm: 0.7 } },
      blush: { parameters: { ParamCheek: 0.85 } }
    },
    animations: { idle: { durationMs: 1000, loop: true } },
    hitAreas: []
  }
  const stage = createOpenRigStage({
    canvas: { width: 128, height: 128, style: {}, getContext: (t) => (t === 'webgl2' ? gl : null) },
    fetchJson: async () => rig,
    loadImage: async () => ({ width: 64, height: 64 }),
    scheduleFrame: () => 1,
    cancelScheduledFrame: () => {}
  })
  await stage.load({ defaultAction: 'idle', model: { rigData: rig, baseUrl: 'file:///' } })
  assert.ok(mipmapCalls.length >= 1)
  assert.ok(fboCalls.some((c) => c[0] === 'createFramebuffer'))
  assert.ok(uniform1fLog.some(([n, v]) => n === 'u_solidMask' && v === 1))
  assert.ok(uniform1fLog.some(([n, v]) => n === 'u_useMaskTex' && v === 1))
  assert.ok(uniform1fLog.some(([n, v]) => n === 'u_useMaskTex' && v === 2))
  assert.ok(fboCalls.some((c) => c[0] === 'bindTexture' && c[1] === 0x84c1 && c[2] === false), 'expected TEXTURE1 unbound after masked draw')

  assert.deepEqual(stage.setOverlayExpressions(['blush', '__proto__']), ['blush'])
  assert.deepEqual(stage.getState().overlayExpressions, ['blush'])
  stage.dispose()
  assert.ok(fboCalls.some((c) => c[0] === 'deleteFramebuffer'))
  assert.deepEqual(stage.getState().overlayExpressions, [])

  // Stencil fallback when FBO incomplete
  fboComplete = false
  fboCalls.length = 0
  const fallbackStage = createOpenRigStage({
    canvas: { width: 128, height: 128, style: {}, getContext: (t) => (t === 'webgl2' ? gl : null) },
    fetchJson: async () => rig,
    loadImage: async () => ({ width: 64, height: 64 }),
    scheduleFrame: () => 1,
    cancelScheduledFrame: () => {}
  })
  await fallbackStage.load({ defaultAction: 'idle', model: { rigData: rig, baseUrl: 'file:///' } })
  assert.ok(fboCalls.some((c) => c[0] === 'enable' && c[1] === 0x0b90), 'expected stencil fallback when OpenRig FBO incomplete')
  fallbackStage.dispose()

  // PetStageController forwarding & stagePreset.overlayExpressions hydration
  const ovCalls = []
  const controller = createPetStageController({
    canvas: createMockCanvas(),
    catEl: { style: {} },
    openRigStageFactory: () => ({
      load: async () => ({ ok: true }),
      resize: () => {},
      setOverlayExpressions: (list) => { ovCalls.push(list); return list },
      getState: () => ({}),
      dispose: () => {}
    })
  })
  await controller.configure({
    renderMode: 'live2d-open',
    defaultAction: 'idle',
    model: { entryUrl: 'file:///rig.json', baseUrl: 'file:///' },
    stagePreset: { overlayExpressions: ['blush', 'wink'] }
  }, 0.5)
  assert.deepEqual(ovCalls, [['blush', 'wink']])
  assert.deepEqual(controller.setOverlayExpressions(['shy']), ['shy'])
  controller.dispose()
})

test('Wave 32: OpenRigStage caches consecutive mask FBO draws, enables anisotropic filtering, and caps DPR at 2', async () => {
  const { createOpenRigStage } = require('../../apps/desktop/src/stage/open-rig-stage.js')
  const anisoCalls = []
  const anisoExt = { TEXTURE_MAX_ANISOTROPY_EXT: 0x84fe, MAX_TEXTURE_MAX_ANISOTROPY_EXT: 0x84ff }
  const gl = {
    ARRAY_BUFFER: 0x8892, ELEMENT_ARRAY_BUFFER: 0x8893, STATIC_DRAW: 0x88e4, DYNAMIC_DRAW: 0x88e8,
    VERTEX_SHADER: 0x8b31, FRAGMENT_SHADER: 0x8b30, COMPILE_STATUS: 0x8b81, LINK_STATUS: 0x8b82,
    TEXTURE_2D: 0x0de1, TEXTURE0: 0x84c0, TEXTURE1: 0x84c1, TEXTURE_WRAP_S: 0x2802, TEXTURE_WRAP_T: 0x2803,
    TEXTURE_MIN_FILTER: 0x2801, TEXTURE_MAG_FILTER: 0x2800, CLAMP_TO_EDGE: 0x812f,
    LINEAR: 0x2601, LINEAR_MIPMAP_LINEAR: 0x2703, RGBA: 0x1908, UNSIGNED_BYTE: 0x1401,
    COLOR_BUFFER_BIT: 0x4000, STENCIL_BUFFER_BIT: 0x0400, BLEND: 0x0be2, STENCIL_TEST: 0x0b90,
    FRAMEBUFFER: 0x8d40, COLOR_ATTACHMENT0: 0x8ce0, FRAMEBUFFER_COMPLETE: 0x8cd5,
    FUNC_ADD: 0x8006, ONE: 1, ONE_MINUS_SRC_ALPHA: 0x0303, SRC_ALPHA: 0x0302,
    FLOAT: 0x1406, TRIANGLES: 0x0004, UNSIGNED_SHORT: 0x1403,
    UNPACK_FLIP_Y_WEBGL: 0x9240,
    getExtension: (n) => (n === 'EXT_texture_filter_anisotropic' ? anisoExt : null),
    getParameter: (p) => (p === anisoExt.MAX_TEXTURE_MAX_ANISOTROPY_EXT ? 8 : 0),
    createShader: () => ({}), shaderSource: () => {}, compileShader: () => {},
    getShaderParameter: () => true, deleteShader: () => {},
    createProgram: () => ({}), attachShader: () => {}, linkProgram: () => {},
    getProgramParameter: () => true, deleteProgram: () => {},
    getAttribLocation: () => 0, getUniformLocation: (_p, name) => ({ name }),
    createBuffer: () => ({}), deleteBuffer: () => {},
    createTexture: () => ({}), deleteTexture: () => {},
    createFramebuffer: () => ({}), deleteFramebuffer: () => {},
    bindFramebuffer: () => {}, framebufferTexture2D: () => {},
    checkFramebufferStatus: () => 0x8cd5,
    bindTexture: () => {}, activeTexture: () => {}, pixelStorei: () => {},
    texParameteri: () => {},
    texParameterf: (_t, p, v) => anisoCalls.push([p, v]),
    texImage2D: () => {}, generateMipmap: () => {},
    viewport: () => {}, clearColor: () => {}, clearStencil: () => {}, clear: () => {},
    enable: () => {}, disable: () => {}, colorMask: () => {},
    stencilFunc: () => {}, stencilOp: () => {}, blendEquation: () => {}, blendFuncSeparate: () => {},
    useProgram: () => {}, uniform1f: () => {}, uniform1i: () => {}, uniform2f: () => {}, uniform3f: () => {}, uniform4f: () => {},
    bindBuffer: () => {}, bufferData: () => {}, enableVertexAttribArray: () => {}, vertexAttribPointer: () => {}, drawElements: () => {}
  }
  const rig = {
    schemaVersion: 1,
    format: 'openpet-rig-v1',
    rigType: 'live2d-open',
    canvas: { width: 128, height: 128 },
    parameters: [],
    bones: [{ id: 'root', parentId: null, x: 64, y: 64, rotation: 0, scaleX: 1, scaleY: 1, length: 0 }],
    ikConstraints: [],
    physics: [],
    parts: [
      { id: 'mask_poly', image: 't.png', zIndex: 0, opacity: 1, visible: true, maskOnly: true, x: 64, y: 64, width: 64, height: 64 },
      { id: 'clipped_a', image: 't.png', zIndex: 1, opacity: 1, visible: true, clippingMask: ['mask_poly'], x: 64, y: 64, width: 64, height: 64 },
      { id: 'clipped_inv', image: 't.png', zIndex: 2, opacity: 1, visible: true, clippingMask: ['mask_poly'], invertedMask: true, x: 64, y: 64, width: 64, height: 64 }
    ],
    expressions: { normal: { parameters: {} } },
    animations: { idle: { durationMs: 1000, loop: true } },
    hitAreas: []
  }
  const canvas = { width: 128, height: 128, style: {}, getContext: (t) => (t === 'webgl2' ? gl : null) }
  const stage = createOpenRigStage({
    canvas,
    fetchJson: async () => rig,
    loadImage: async () => ({ width: 64, height: 64 }),
    scheduleFrame: () => 1,
    cancelScheduledFrame: () => {}
  })
  await stage.load({ defaultAction: 'idle', model: { rigData: rig, baseUrl: 'file:///' } })
  assert.ok(anisoCalls.some(([p, v]) => p === anisoExt.TEXTURE_MAX_ANISOTROPY_EXT && v === 4), 'expected anisotropic filtering capped at 4x')
  const stats = stage.getInspectorState().renderStats
  assert.equal(stats.maskFboDraws, 1, 'two consecutive drawables sharing mask_poly should draw mask FBO once')
  assert.equal(stats.maskFboSkips, 1, 'second drawable should reuse cached mask FBO texture')
  stage.resize(100, 110, 3)
  assert.equal(canvas.width, 200, 'DPR should be capped at 2')
  assert.equal(canvas.height, 220, 'DPR should be capped at 2')
  stage.dispose()
})

test('Wave 33: OpenRigStage preloads part.attachments textures, swaps attachments during slot timeline, and reports enriched renderStats', async () => {
  const loadedUrls = []
  const rig = {
    schemaVersion: 1,
    format: 'openpet-rig-v1',
    rigType: 'skeleton-spine',
    canvas: { width: 128, height: 128 },
    parameters: [],
    bones: [{ id: 'root', parentId: null, x: 64, y: 64, rotation: 0, scaleX: 1, scaleY: 1, length: 0 }],
    ikConstraints: [],
    physics: [],
    parts: [
      {
        id: 'orb_slot',
        slot: 'orb_slot',
        attachment: 'orb_a',
        image: 'a.png',
        zIndex: 0,
        opacity: 1,
        visible: true,
        x: 64,
        y: 64,
        width: 32,
        height: 32,
        attachments: {
          orb_a: { image: 'a.png', width: 32, height: 32 },
          orb_b: { image: 'b.png', width: 48, height: 48 }
        }
      }
    ],
    expressions: { normal: { parameters: {} } },
    animations: {
      swap: {
        durationMs: 1000,
        loop: true,
        slots: {
          orb_slot: {
            attachment: [
              { timeMs: 0, name: 'orb_a', interpolation: 'step' },
              { timeMs: 500, name: 'orb_b', interpolation: 'step' }
            ]
          }
        }
      }
    },
    hitAreas: []
  }
  const drawnImages = []
  const ctx2d = {
    clearRect() {},
    save() {},
    restore() {},
    translate() {},
    scale() {},
    beginPath() {},
    moveTo() {},
    lineTo() {},
    closePath() {},
    clip() {},
    transform() {},
    drawImage(img) { drawnImages.push(img.url) },
    set globalAlpha(_v) {},
    set globalCompositeOperation(_v) {}
  }
  const canvas = { width: 128, height: 128, style: {}, getContext: (t) => (t === '2d' ? ctx2d : null) }
  const stage = createOpenRigStage({
    canvas,
    fetchJson: async () => rig,
    loadImage: async (url) => {
      loadedUrls.push(url)
      return { width: 64, height: 64, url }
    },
    scheduleFrame: () => 1,
    cancelScheduledFrame: () => {}
  })
  await stage.load({ defaultAction: 'swap', model: { rigData: rig, baseUrl: 'file:///w33/' } })
  assert.ok(loadedUrls.includes('file:///w33/a.png'), 'should preload default attachment texture')
  assert.ok(loadedUrls.includes('file:///w33/b.png'), 'should preload alternate attachment texture')
  stage.seekMotion(600)
  assert.ok(drawnImages.some((u) => u === 'file:///w33/b.png'), 'should draw swapped attachment texture b.png at t=600ms')
  assert.deepEqual(stage.getInspectorState().renderStats, {
    maskFboDraws: 0,
    maskFboSkips: 0,
    drawableCount: 1,
    visibleDrawables: 1,
    maskedDrawables: 0,
    anisotropy: 1
  })
  stage.dispose()
})
