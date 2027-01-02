const test = require('node:test')
const assert = require('node:assert/strict')

const {
  createLive2DCubismStage,
  resetCoreScriptCache
} = require('../../apps/desktop/src/stage/live2d-cubism-stage.js')

const createCanvas2DMock = () => {
  const ops = []
  const ctx = {
    clearRect: (...a) => ops.push(['clearRect', ...a]),
    save: () => ops.push(['save']),
    restore: () => ops.push(['restore']),
    beginPath: () => {},
    moveTo: () => {},
    lineTo: () => {},
    closePath: () => {},
    clip: () => ops.push(['clip']),
    transform: () => {},
    drawImage: () => ops.push(['drawImage']),
    globalAlpha: 1,
    globalCompositeOperation: 'source-over'
  }
  return {
    ops,
    width: 256,
    height: 256,
    style: {},
    getContext: (type) => (type === '2d' ? ctx : null),
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 256, height: 256 })
  }
}

const createWebGl2MockCanvas = () => {
  const glCalls = []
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
    ALWAYS: 0x0207,
    EQUAL: 0x0202,
    NOTEQUAL: 0x0205,
    KEEP: 0x1e00,
    REPLACE: 0x1e01,
    SRC_ALPHA: 0x0302,
    ONE_MINUS_SRC_ALPHA: 0x0303,
    ONE: 1,
    DST_COLOR: 0x0306,
    createShader: () => ({}),
    shaderSource: () => {},
    compileShader: () => {},
    getShaderParameter: () => true,
    deleteShader: () => {},
    createProgram: () => ({}),
    attachShader: () => {},
    linkProgram: () => {},
    getProgramParameter: () => true,
    deleteProgram: () => glCalls.push(['deleteProgram']),
    getAttribLocation: () => 0,
    getUniformLocation: () => ({}),
    createBuffer: () => ({}),
    deleteBuffer: () => glCalls.push(['deleteBuffer']),
    createTexture: () => ({}),
    deleteTexture: () => glCalls.push(['deleteTexture']),
    bindTexture: () => {},
    pixelStorei: () => {},
    texParameteri: () => {},
    texImage2D: () => {},
    viewport: () => {},
    clearColor: () => {},
    clearStencil: () => {},
    clear: (mask) => glCalls.push(['clear', mask]),
    enable: (cap) => {
      if (cap === 0x0b44) cullFaceEnabled = true
      glCalls.push(['enable', cap])
    },
    disable: (cap) => {
      if (cap === 0x0b44) cullFaceEnabled = false
      glCalls.push(['disable', cap])
    },
    colorMask: (...a) => glCalls.push(['colorMask', ...a]),
    stencilFunc: (...a) => glCalls.push(['stencilFunc', ...a]),
    stencilOp: (...a) => glCalls.push(['stencilOp', ...a]),
    blendFuncSeparate: (...a) => glCalls.push(['blendFuncSeparate', ...a]),
    useProgram: () => {},
    uniform1f: () => {},
    uniform4f: () => {},
    activeTexture: () => {},
    bindBuffer: () => {},
    bufferData: () => {},
    enableVertexAttribArray: () => {},
    vertexAttribPointer: () => {},
    drawElements: (mode, count) => glCalls.push(['drawElements', count])
  }
  return {
    glCalls,
    width: 256,
    height: 256,
    style: {},
    getContext: (type) => (type === 'webgl2' ? gl : null),
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 256, height: 256 })
  }
}

const createMockCubismCoreStub = () => {
  const lifecycle = {
    mocBuffers: [],
    mocReleased: 0,
    modelReleased: 0,
    updates: 0
  }

  const paramIds = [
    'ParamAngleX',
    'ParamAngleY',
    'ParamAngleZ',
    'ParamEyeLOpen',
    'ParamEyeROpen',
    'ParamEyeBallX',
    'ParamEyeBallY',
    'ParamMouthOpenY',
    'ParamMouthForm',
    'ParamBreath',
    'ParamHairFront'
  ]

  return {
    lifecycle,
    core: {
      Version: { csmGetVersion: () => 5 },
      Moc: {
        fromArrayBuffer(buf) {
          lifecycle.mocBuffers.push(buf)
          return {
            release() {
              lifecycle.mocReleased += 1
            }
          }
        }
      },
      Model: {
        fromMoc(_moc) {
          const defaultValues = new Float32Array(paramIds.length)
          defaultValues[3] = 1 // ParamEyeLOpen
          defaultValues[4] = 1 // ParamEyeROpen
          const values = new Float32Array(defaultValues)
          const minimumValues = new Float32Array(paramIds.map((id) => (id.includes('EyeLOpen') || id.includes('EyeROpen') || id.includes('MouthOpen') || id === 'ParamBreath' ? 0 : -30)))
          const maximumValues = new Float32Array(paramIds.map((id) => (id.includes('EyeLOpen') || id.includes('EyeROpen') || id.includes('MouthOpen') || id === 'ParamBreath' ? 1 : 30)))

          const model = {
            canvasinfo: {
              CanvasWidth: 256,
              CanvasHeight: 256,
              CentralPosX: 128,
              CentralPosY: 128,
              PixelsPerUnit: 128
            },
            parameters: {
              count: paramIds.length,
              ids: paramIds,
              values,
              defaultValues,
              minimumValues,
              maximumValues
            },
            parts: {
              count: 2,
              ids: ['PartHead', 'PartBody'],
              opacities: new Float32Array([1, 1])
            },
            drawables: {
              count: 3,
              ids: ['HitAreaBody', 'HitAreaHead', 'PupilMasked'],
              constantFlags: new Uint8Array([0, 0, 1]),
              dynamicFlags: new Uint8Array([1, 1, 1]),
              textureIndices: new Int32Array([0, 0, 0]),
              drawOrders: new Int32Array([0, 1, 2]),
              renderOrders: new Int32Array([10, 20, 30]),
              opacities: new Float32Array([1, 1, 0.9]),
              maskCounts: new Int32Array([0, 0, 1]),
              masks: [new Int32Array([]), new Int32Array([]), new Int32Array([1])],
              vertexCounts: new Int32Array([4, 4, 4]),
              vertexPositions: [
                // Body lower region: model y in [-0.9, -0.05], x in [-0.5, 0.5]
                new Float32Array([-0.5, -0.05, 0.5, -0.05, 0.5, -0.9, -0.5, -0.9]),
                // Head upper region: model y in [0.05, 0.85], x in [-0.45, 0.45]
                new Float32Array([-0.45, 0.85, 0.45, 0.85, 0.45, 0.05, -0.45, 0.05]),
                // Masked pupil inside head
                new Float32Array([-0.15, 0.5, 0.15, 0.5, 0.15, 0.3, -0.15, 0.3])
              ],
              vertexUvs: [
                new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]),
                new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]),
                new Float32Array([0, 0, 1, 0, 1, 1, 0, 1])
              ],
              indexCounts: new Int32Array([6, 6, 6]),
              indices: [
                new Uint16Array([0, 1, 2, 0, 2, 3]),
                new Uint16Array([0, 1, 2, 0, 2, 3]),
                new Uint16Array([0, 1, 2, 0, 2, 3])
              ]
            },
            update() {
              lifecycle.updates += 1
            },
            release() {
              lifecycle.modelReleased += 1
            }
          }
          lifecycle.lastModel = model
          return model
        }
      }
    }
  }
}

test('Live2DCubismStage dynamically loads cubismCoreUrl via script injection with single-load cache and falls back cleanly on missing/failed Core', async () => {
  resetCoreScriptCache()
  const prevDocument = global.document
  const prevWindow = global.window

  const appendedScripts = []
  global.document = {
    head: {
      appendChild(el) {
        appendedScripts.push(el)
        if (el.src.includes('good-core.js')) {
          global.window.Live2DCubismCore = { Version: 5 }
          queueMicrotask(() => el.onload?.())
        } else {
          queueMicrotask(() => el.onerror?.())
        }
      }
    },
    createElement(tag) {
      return { tag, src: '', async: false, onload: null, onerror: null }
    }
  }
  global.window = {}

  try {
    const diagnostics = []
    const canvas = createCanvas2DMock()

    // Failing URL -> non-fatal preview fallback with diagnostic
    const failingStage = createLive2DCubismStage({
      canvas,
      loadImage: async () => ({ width: 128, height: 128 }),
      onDiagnostic: (d) => diagnostics.push(d)
    })
    const failRes = await failingStage.load({
      defaultAction: 'idle',
      model: {
        cubismCoreUrl: 'file:///missing/bad-core.js',
        modelJsonUrl: 'file:///m/model3.json',
        previewUrl: 'file:///m/preview.png'
      }
    })
    assert.equal(failRes.mode, 'preview-fallback')
    assert.equal(failRes.coreAvailable, false)
    assert.ok(diagnostics.some((d) => d.event === 'live2d.cubism.core-load-failed'))
    assert.ok(diagnostics.some((d) => d.event === 'live2d.cubism.core-missing'))

    // Concurrent loads sharing single-load promise cache for good-core.js
    const stageA = createLive2DCubismStage({ canvas: createCanvas2DMock(), loadImage: async () => ({ width: 64, height: 64 }) })
    const stageB = createLive2DCubismStage({ canvas: createCanvas2DMock(), loadImage: async () => ({ width: 64, height: 64 }) })
    const [resA, resB] = await Promise.all([
      stageA.load({ model: { cubismCoreUrl: 'file:///sdk/good-core.js' } }),
      stageB.load({ model: { cubismCoreUrl: 'file:///sdk/good-core.js' } })
    ])
    assert.equal(resA.coreAvailable, true)
    assert.equal(resB.coreAvailable, true)
    const goodInjections = appendedScripts.filter((s) => s.src === 'file:///sdk/good-core.js')
    assert.equal(goodInjections.length, 1, 'concurrent loads must share cached script load promise')
  } finally {
    resetCoreScriptCache()
    global.document = prevDocument
    global.window = prevWindow
  }
})

test('Live2DCubismStage loads .model3.json + .moc3, drives motions/expressions/physics/lookAt/lipSync, renders WebGL2 stencils, hitTests HitAreas, and disposes cleanly', async () => {
  const canvas = createWebGl2MockCanvas()
  const { core, lifecycle } = createMockCubismCoreStub()
  const diagnostics = []
  const hitNotifications = []
  const canceledFrames = []

  const jsonFixtures = {
    'file:///hiyori/Hiyori.model3.json': {
      Version: 3,
      FileReferences: {
        Moc: 'Hiyori.moc3',
        Textures: ['textures/tex00.png'],
        Physics: 'Hiyori.physics3.json',
        Expressions: [{ Name: 'happy', File: 'expressions/happy.exp3.json' }],
        Motions: {
          Idle: [{ File: 'motions/idle.motion3.json' }],
          Wave: [{ File: 'motions/wave.motion3.json' }]
        }
      },
      HitAreas: [
        { Id: 'HitAreaHead', Name: 'Head' },
        { Id: 'HitAreaBody', Name: 'Body' }
      ]
    },
    'file:///hiyori/expressions/happy.exp3.json': {
      Type: 'Live2D Expression',
      Parameters: [
        { Id: 'ParamMouthForm', Value: 0.9, Blend: 'Overwrite' }
      ]
    },
    'file:///hiyori/motions/idle.motion3.json': {
      Version: 3,
      Meta: { Duration: 2.0, Loop: true },
      Curves: [
        { Target: 'Parameter', Id: 'ParamAngleZ', Segments: [0, -5, 0, 2.0, 5] }
      ]
    },
    'file:///hiyori/motions/wave.motion3.json': {
      Version: 3,
      Meta: { Duration: 1.0, Loop: false },
      Curves: [
        { Target: 'Parameter', Id: 'ParamAngleX', Segments: [0, 0, 1, 0.3, 10, 0.7, 15, 1.0, 12] }
      ]
    },
    'file:///hiyori/Hiyori.physics3.json': {
      Version: 3,
      PhysicsSettings: [
        {
          Id: 'HairFront',
          Input: [{ Source: { Target: 'Parameter', Id: 'ParamAngleX' }, Weight: 100, Type: 'X', Reflect: false }],
          Output: [{ Destination: { Target: 'Parameter', Id: 'ParamHairFront' }, VertexIndex: 1, Scale: 5, Weight: 100, Type: 'Angle', Reflect: false }],
          Vertices: [
            { Position: { X: 0, Y: 0 }, Mobility: 1, Delay: 1, Acceleration: 1 },
            { Position: { X: 0, Y: -10 }, Mobility: 1, Delay: 1, Acceleration: 1 }
          ]
        }
      ]
    }
  }

  const stage = createLive2DCubismStage({
    canvas,
    getCubismCore: () => core,
    fetchJson: async (url) => {
      if (!jsonFixtures[url]) throw new Error(`Missing mock JSON: ${url}`)
      return jsonFixtures[url]
    },
    fetchArrayBuffer: async () => new Uint8Array([1, 2, 3, 4]).buffer,
    loadImage: async () => ({ width: 512, height: 512 }),
    scheduleFrame: () => 99,
    cancelScheduledFrame: (id) => canceledFrames.push(id),
    onHitArea: (hit) => hitNotifications.push(hit),
    onDiagnostic: (d) => diagnostics.push(d)
  })

  const loadRes = await stage.load({
    defaultAction: 'idle',
    model: {
      modelJsonUrl: 'file:///hiyori/Hiyori.model3.json',
      baseUrl: 'file:///hiyori/',
      expressionUrls: [
        { name: 'happy', fileUrl: 'file:///hiyori/expressions/happy.exp3.json' }
      ]
    }
  })

  assert.equal(loadRes.ok, true)
  assert.equal(loadRes.mode, 'cubism-core')
  assert.equal(loadRes.coreAvailable, true)
  assert.equal(loadRes.drawableCount, 3)
  assert.equal(loadRes.renderer, 'webgl2')
  assert.equal(lifecycle.mocBuffers.length, 1)
  assert.ok(lifecycle.updates >= 1)
  assert.ok(diagnostics.some((d) => d.event === 'live2d.cubism.core-ready'))
  // WebGL2 stencil mask pass should have been invoked for PupilMasked (masks=[1])
  assert.ok(canvas.glCalls.some((c) => c[0] === 'enable' && c[1] === 0x0b90))
  assert.ok(canvas.glCalls.some((c) => c[0] === 'drawElements'))

  // Exercise lookAt, lipSync with vowel, expression, and physics impulse
  stage.setLookAt(0.5, -0.25)
  stage.setLipSync(0.9, 1500, 'i')
  stage.setExpression('happy')
  stage.setPhysicsImpulse(18, 0)
  stage.setAction('Wave')
  stage.renderNow(Date.now() + 250)

  const model = lifecycle.lastModel
  const idx = (id) => model.parameters.ids.indexOf(id)
  assert.ok(model.parameters.values[idx('ParamAngleX')] > 10, 'lookAt + Wave motion should raise ParamAngleX')
  assert.equal(model.parameters.values[idx('ParamEyeBallX')], 0.5)
  assert.ok(Math.abs(model.parameters.values[idx('ParamMouthForm')] - 0.9) < 1e-5, 'happy expression Overwrite sets ParamMouthForm')
  assert.ok(Number.isFinite(model.parameters.values[idx('ParamHairFront')]))

  // HitArea testing: head (upper canvas: ny=0.3 -> my=+0.4), body (lower canvas: ny=0.75 -> my=-0.5), outside corner (nx=0.05 -> mx=-0.9)
  const headHit = stage.hitTest(128, 76)
  assert.equal(headHit.hit, true)
  assert.equal(headHit.areaId, 'Head')
  assert.equal(headHit.partId, 'HitAreaHead')

  const bodyHit = stage.hitTest(128, 192)
  assert.equal(bodyHit.hit, true)
  assert.equal(bodyHit.areaId, 'Body')
  assert.equal(bodyHit.partId, 'HitAreaBody')

  const missHit = stage.hitTest(10, 10)
  assert.equal(missHit.hit, false)
  assert.equal(hitNotifications.length, 2)

  // Dispose releases RAF, WebGL resources, model, and moc
  stage.dispose()
  assert.deepEqual(canceledFrames, [99])
  assert.equal(lifecycle.modelReleased, 1)
  assert.equal(lifecycle.mocReleased, 1)
  assert.ok(canvas.glCalls.some((c) => c[0] === 'deleteProgram'))
  assert.equal(stage.getState().loaded, false)
})

test('Live2DCubismStage renders missing-core preview fallback on WebGL2 when 2d context is locked out', async () => {
  const webglOnlyCanvas = createWebGl2MockCanvas()
  const diagnostics = []
  const stage = createLive2DCubismStage({
    canvas: webglOnlyCanvas,
    getCubismCore: () => null,
    loadImage: async () => ({ width: 128, height: 256 }),
    onDiagnostic: (d) => diagnostics.push(d)
  })
  const res = await stage.load({
    defaultAction: 'idle',
    model: {
      modelJsonUrl: 'file:///m/Mascot.model3.json',
      previewUrl: 'file:///m/preview.png'
    }
  })
  assert.equal(res.ok, true)
  assert.equal(res.mode, 'preview-fallback')
  assert.ok(diagnostics.some((d) => d.event === 'live2d.cubism.core-missing'))
  assert.ok(webglOnlyCanvas.glCalls.some((c) => c[0] === 'drawElements'), 'preview fallback must draw textured quad via WebGL2')
  stage.dispose()
})

test('Live2DCubismStage parses .model3.json EyeBlink/LipSync Groups and drives .pose3.json mutual-exclusion Link transitions', async () => {
  const canvas = createWebGl2MockCanvas()
  const paramIds = [
    'ParamAngleX',
    'ParamAngleY',
    'ParamAngleZ',
    'ParamEyeLOpen',
    'ParamEyeROpen',
    'ParamEyeExtra',
    'ParamEyeBallX',
    'ParamEyeBallY',
    'ParamMouthOpenY',
    'ParamMouthCustom',
    'ParamMouthForm',
    'ParamBreath'
  ]
  const partIds = ['PartArmA', 'PartHandA', 'PartArmB', 'PartHandB']
  let lastModel = null

  const core = {
    Version: { csmGetVersion: () => 5 },
    Moc: { fromArrayBuffer: () => ({ release() {} }) },
    Model: {
      fromMoc: () => {
        const defaultValues = new Float32Array(paramIds.length)
        defaultValues[3] = 1
        defaultValues[4] = 1
        defaultValues[5] = 1
        const minimumValues = new Float32Array(paramIds.map((id) => (id.includes('Eye') && !id.includes('Ball') || id.includes('MouthOpen') || id === 'ParamBreath' ? 0 : -30)))
        const maximumValues = new Float32Array(paramIds.map((id) => (id.includes('Eye') && !id.includes('Ball') || id.includes('MouthOpen') || id === 'ParamBreath' ? 1 : 30)))
        lastModel = {
          canvasinfo: { CanvasWidth: 256, CanvasHeight: 256, CentralPosX: 128, CentralPosY: 128, PixelsPerUnit: 128 },
          parameters: {
            count: paramIds.length,
            ids: paramIds,
            values: new Float32Array(defaultValues),
            defaultValues,
            minimumValues,
            maximumValues
          },
          parts: {
            count: partIds.length,
            ids: partIds,
            opacities: new Float32Array([1, 1, 1, 1])
          },
          drawables: {
            count: 1,
            ids: ['Body'],
            constantFlags: new Uint8Array([0]),
            dynamicFlags: new Uint8Array([1]),
            textureIndices: new Int32Array([0]),
            renderOrders: new Int32Array([0]),
            opacities: new Float32Array([1]),
            maskCounts: new Int32Array([0]),
            masks: [new Int32Array([])],
            vertexPositions: [new Float32Array([-0.5, 0.5, 0.5, 0.5, 0.5, -0.5, -0.5, -0.5])],
            vertexUvs: [new Float32Array([0, 0, 1, 0, 1, 1, 0, 1])],
            indices: [new Uint16Array([0, 1, 2, 0, 2, 3])]
          },
          update() {},
          release() {}
        }
        return lastModel
      }
    }
  }

  const fixtures = {
    'file:///pose/Mascot.model3.json': {
      Version: 4,
      FileReferences: {
        Moc: 'Mascot.moc3',
        Textures: ['tex00.png'],
        Pose: 'Mascot.pose3.json',
        Motions: {
          Idle: [{ File: 'motions/idle.motion3.json' }],
          Wave: [{ File: 'motions/wave.motion3.json' }]
        }
      },
      Groups: [
        { Target: 'Parameter', Name: 'EyeBlink', Ids: ['ParamEyeLOpen', 'ParamEyeExtra'] },
        { Target: 'Parameter', Name: 'LipSync', Ids: ['ParamMouthOpenY', 'ParamMouthCustom'] }
      ]
    },
    'file:///pose/Mascot.pose3.json': {
      Type: 'Live2D Pose',
      FadeInTime: 0.4,
      Groups: [
        [
          { Id: 'PartArmA', Link: ['PartHandA'] },
          { Id: 'PartArmB', Link: ['PartHandB'] }
        ]
      ]
    },
    'file:///pose/motions/idle.motion3.json': {
      Version: 3,
      Meta: { Duration: 2.0, Loop: true, FadeInTime: 0 },
      Curves: [
        { Target: 'PartOpacity', Id: 'PartArmA', Segments: [0, 1, 0, 2.0, 1] }
      ]
    },
    'file:///pose/motions/wave.motion3.json': {
      Version: 3,
      Meta: { Duration: 2.0, Loop: true, FadeInTime: 0 },
      Curves: [
        { Target: 'PartOpacity', Id: 'PartArmA', Segments: [0, 0, 0, 2.0, 0] },
        { Target: 'PartOpacity', Id: 'PartArmB', Segments: [0, 1, 0, 2.0, 1] }
      ]
    }
  }

  const stage = createLive2DCubismStage({
    canvas,
    getCubismCore: () => core,
    fetchJson: async (url) => fixtures[url],
    fetchArrayBuffer: async () => new Uint8Array([1, 2, 3, 4]).buffer,
    loadImage: async () => ({ width: 128, height: 128 }),
    scheduleFrame: () => 1,
    cancelScheduledFrame: () => {}
  })

  await stage.load({
    defaultAction: 'idle',
    model: { modelJsonUrl: 'file:///pose/Mascot.model3.json', baseUrl: 'file:///pose/' }
  })

  // Pose initialization enforces mutual exclusion with Link parts
  assert.equal(lastModel.parts.opacities[0], 1)
  assert.equal(lastModel.parts.opacities[1], 1)
  assert.equal(lastModel.parts.opacities[2], 0)
  assert.equal(lastModel.parts.opacities[3], 0)

  // EyeBlink & LipSync custom Groups drive all listed parameters
  const baseTs = Date.now()
  const pIdx = (id) => paramIds.indexOf(id)
  let blinkCloseTs = baseTs
  for (let ts = baseTs; ts <= baseTs + 5500; ts += 20) {
    stage.renderNow(ts)
    if (lastModel.parameters.values[pIdx('ParamEyeLOpen')] < 0.25) {
      blinkCloseTs = ts
      break
    }
  }
  stage.setLipSync(0.85, 15000)
  let peakLipTs = blinkCloseTs
  for (let ts = blinkCloseTs; ts <= blinkCloseTs + 260; ts += 4) {
    if (Math.abs(Math.sin(ts * 0.024)) > 0.92) {
      peakLipTs = ts
      break
    }
  }
  stage.renderNow(blinkCloseTs)
  assert.ok(lastModel.parameters.values[pIdx('ParamEyeLOpen')] < 0.25, 'EyeBlink group drives ParamEyeLOpen')
  assert.ok(lastModel.parameters.values[pIdx('ParamEyeExtra')] < 0.25, 'EyeBlink group drives custom ParamEyeExtra')
  assert.equal(lastModel.parameters.values[pIdx('ParamEyeROpen')], 1, 'ParamEyeROpen omitted from EyeBlink group stays at default')

  stage.renderNow(peakLipTs)
  assert.ok(lastModel.parameters.values[pIdx('ParamMouthOpenY')] > 0.6, 'LipSync group drives ParamMouthOpenY')
  assert.ok(lastModel.parameters.values[pIdx('ParamMouthCustom')] > 0.6, 'LipSync group drives custom ParamMouthCustom')

  // Pose mutual-exclusion fade over FadeInTime=0.4s
  const tSwitch = peakLipTs
  stage.setAction('Wave', { fadeInMs: 0 })
  stage.renderNow(tSwitch + 200)
  assert.ok(lastModel.parts.opacities[0] > 0.35 && lastModel.parts.opacities[0] < 0.65, 'PartArmA fades out mid-transition')
  assert.ok(lastModel.parts.opacities[1] > 0.35 && lastModel.parts.opacities[1] < 0.65, 'Linked PartHandA follows PartArmA')
  assert.ok(lastModel.parts.opacities[2] > 0.35 && lastModel.parts.opacities[2] < 0.65, 'PartArmB fades in mid-transition')
  assert.ok(lastModel.parts.opacities[3] > 0.35 && lastModel.parts.opacities[3] < 0.65, 'Linked PartHandB follows PartArmB')

  stage.renderNow(tSwitch + 450)
  assert.equal(lastModel.parts.opacities[0], 0)
  assert.equal(lastModel.parts.opacities[1], 0)
  assert.equal(lastModel.parts.opacities[2], 1)
  assert.equal(lastModel.parts.opacities[3], 1)
  stage.dispose()
})

test('Live2DCubismStage supports expression crossfade, motion crossfade, exponential lookAt damping, and idle micro-saccade', async () => {
  const canvas = createWebGl2MockCanvas()
  const { core, lifecycle } = createMockCubismCoreStub()

  const fixtures = {
    'file:///xfade/Mascot.model3.json': {
      Version: 4,
      FileReferences: {
        Moc: 'Mascot.moc3',
        Textures: ['tex00.png'],
        Expressions: [
          { Name: 'happy', File: 'expressions/happy.exp3.json' },
          { Name: 'sad', File: 'expressions/sad.exp3.json' }
        ],
        Motions: {
          Idle: [{ File: 'motions/idle.motion3.json' }],
          Wave: [{ File: 'motions/wave.motion3.json' }]
        }
      }
    },
    'file:///xfade/expressions/happy.exp3.json': {
      Type: 'Live2D Expression',
      FadeInTime: 0.4,
      FadeOutTime: 0.4,
      Parameters: [
        { Id: 'ParamMouthForm', Value: 0.8, Blend: 'Overwrite' },
        { Id: 'ParamEyeLOpen', Value: 0.2, Blend: 'Multiply' }
      ]
    },
    'file:///xfade/expressions/sad.exp3.json': {
      Type: 'Live2D Expression',
      FadeInTime: 0.4,
      FadeOutTime: 0.4,
      Parameters: [
        { Id: 'ParamMouthForm', Value: -0.6, Blend: 'Overwrite' }
      ]
    },
    'file:///xfade/motions/idle.motion3.json': {
      Version: 3,
      Meta: { Duration: 2.0, Loop: true, FadeInTime: 0.4, FadeOutTime: 0.4 },
      Curves: [
        { Target: 'Parameter', Id: 'ParamAngleZ', Segments: [0, -10, 0, 2.0, -10] }
      ]
    },
    'file:///xfade/motions/wave.motion3.json': {
      Version: 3,
      Meta: { Duration: 2.0, Loop: true, FadeInTime: 0.4, FadeOutTime: 0.4 },
      Curves: [
        { Target: 'Parameter', Id: 'ParamAngleX', Segments: [0, 20, 0, 2.0, 20] }
      ]
    }
  }

  const stage = createLive2DCubismStage({
    canvas,
    getCubismCore: () => core,
    fetchJson: async (url) => fixtures[url],
    fetchArrayBuffer: async () => new Uint8Array([1, 2, 3, 4]).buffer,
    loadImage: async () => ({ width: 128, height: 128 }),
    scheduleFrame: () => 1,
    cancelScheduledFrame: () => {}
  })

  await stage.load({
    defaultAction: 'idle',
    model: { modelJsonUrl: 'file:///xfade/Mascot.model3.json', baseUrl: 'file:///xfade/' }
  })
  const model = lifecycle.lastModel
  const idx = (id) => model.parameters.ids.indexOf(id)

  // 1. Subtle idle micro-saccade when idle and targetLookAt == (0, 0)
  const t0 = Date.now()
  stage.renderNow(t0 + 400)
  const sacc1X = model.parameters.values[idx('ParamEyeBallX')]
  const sacc1Y = model.parameters.values[idx('ParamEyeBallY')]
  assert.ok(Math.abs(sacc1X) <= 0.06 && Math.abs(sacc1Y) <= 0.06, 'micro-saccade amplitude must stay <= 0.06')
  stage.renderNow(t0 + 1100)
  const sacc2X = model.parameters.values[idx('ParamEyeBallX')]
  assert.ok(Math.abs(sacc2X) <= 0.06)
  assert.notEqual(sacc1X, sacc2X, 'idle micro-saccade gently shifts over time')

  // 2. Exponential lookAt damping
  stage.setLookAt(1, -0.5)
  stage.renderNow(t0 + 1125)
  const earlyLookX = model.parameters.values[idx('ParamEyeBallX')]
  assert.ok(earlyLookX > 0.25 && earlyLookX < 0.7, `expected exponential damping mid-step in (0.25, 0.7), got ${earlyLookX}`)
  stage.renderNow(t0 + 1245)
  const lateLookX = model.parameters.values[idx('ParamEyeBallX')]
  assert.ok(lateLookX > 0.85 && lateLookX <= 1, `expected >85% convergence after ~145ms, got ${lateLookX}`)
  stage.renderNow(t0 + 1600)
  assert.equal(model.parameters.values[idx('ParamEyeBallX')], 1)
  assert.equal(model.parameters.values[idx('ParamEyeBallY')], -0.5)

  // 3. Expression crossfade (normal -> happy -> sad)
  const tExpr = Date.now()
  stage.setExpression('happy')
  stage.renderNow(tExpr + 200)
  const midHappyForm = model.parameters.values[idx('ParamMouthForm')]
  assert.ok(midHappyForm > 0.25 && midHappyForm < 0.55, `happy fade-in mid-point should be ~0.4, got ${midHappyForm}`)
  stage.renderNow(tExpr + 450)
  assert.ok(Math.abs(model.parameters.values[idx('ParamMouthForm')] - 0.8) < 1e-4)

  const tExpr2 = Date.now()
  stage.setExpression('sad')
  stage.renderNow(tExpr2 + 200)
  const midSadForm = model.parameters.values[idx('ParamMouthForm')]
  assert.ok(midSadForm > -0.1 && midSadForm < 0.3, `happy->sad crossfade mid-point should be ~0.1, got ${midSadForm}`)
  stage.renderNow(tExpr2 + 450)
  assert.ok(Math.abs(model.parameters.values[idx('ParamMouthForm')] - (-0.6)) < 1e-4)

  // 4. Motion crossfade (Idle -> Wave)
  stage.setLookAt(0, 0)
  stage.renderNow(tExpr2 + 950)
  const tMot = Date.now()
  stage.setAction('Wave')
  stage.renderNow(tMot + 200)
  const midAngleX = model.parameters.values[idx('ParamAngleX')]
  const midAngleZ = model.parameters.values[idx('ParamAngleZ')]
  assert.ok(midAngleX > 6 && midAngleX < 14, `Wave fade-in mid-point ParamAngleX should be ~10, got ${midAngleX}`)
  assert.ok(midAngleZ > -7 && midAngleZ < -3, `Idle fade-out mid-point ParamAngleZ should be ~-5, got ${midAngleZ}`)

  stage.renderNow(tMot + 450)
  assert.ok(Math.abs(model.parameters.values[idx('ParamAngleX')] - 20) < 1e-4)
  assert.ok(Math.abs(model.parameters.values[idx('ParamAngleZ')]) < 1e-4)
  stage.dispose()
})

test('Live2DCubismStage solves non-uniform/uniform Cubic Bezier, Stepped/InverseStepped, Model curves, UserData timeline, and multi-motion indexing', async () => {
  const canvas = createCanvas2DMock()
  const { core, lifecycle } = createMockCubismCoreStub()
  const userDataEvents = []

  const fixtures = {
    'file:///motion/Mascot.model3.json': {
      Version: 4,
      FileReferences: {
        Moc: 'Mascot.moc3',
        Textures: ['tex00.png'],
        Motions: {
          Idle: [
            { File: 'motions/idle0.motion3.json' },
            { File: 'motions/idle1.motion3.json' },
            { File: 'motions/idle2.motion3.json' }
          ],
          EasingTest: [{ File: 'motions/easing.motion3.json' }],
          ModelTest: [{ File: 'motions/model_curves.motion3.json' }],
          PlainTest: [{ File: 'motions/plain.motion3.json' }]
        }
      }
    },
    'file:///motion/motions/idle0.motion3.json': {
      Version: 3,
      Meta: { Duration: 1.0, Loop: true, FadeInTime: 0 },
      Curves: [{ Target: 'Parameter', Id: 'ParamAngleZ', Segments: [0, -10, 0, 1.0, -10] }]
    },
    'file:///motion/motions/idle1.motion3.json': {
      Version: 3,
      Meta: { Duration: 1.0, Loop: true, FadeInTime: 0 },
      Curves: [{ Target: 'Parameter', Id: 'ParamAngleZ', Segments: [0, 0, 0, 1.0, 0] }]
    },
    'file:///motion/motions/idle2.motion3.json': {
      Version: 3,
      Meta: { Duration: 1.0, Loop: true, FadeInTime: 0 },
      Curves: [{ Target: 'Parameter', Id: 'ParamAngleZ', Segments: [0, 15, 0, 1.0, 15] }]
    },
    'file:///motion/motions/easing.motion3.json': {
      Version: 3,
      Meta: { Duration: 4.0, Loop: false, FadeInTime: 0 },
      Curves: [
        // Non-uniform Bezier: (0,0) -> c1(0,0), c2(0.2, 20), (1.0, 20)
        // At s=0.5: t(0.5) = 3*0.5*0.25*0.2 + 0.125 = 0.20, v(0.5) = 3*0.5*0.25*20 + 0.125*20 = 10.0
        { Target: 'Parameter', Id: 'ParamAngleX', Segments: [0, 0, 1, 0, 0, 0.2, 20, 1.0, 20] },
        // Uniform Bezier fast path: c1t = 1/3, c2t = 2/3, with c1v = 0, c2v = 24, v1 = 24 -> at t=0.5 (s=0.5), v = 12
        { Target: 'Parameter', Id: 'ParamAngleY', Segments: [0, 0, 1, 1 / 3, 0, 2 / 3, 24, 1.0, 24] },
        // Stepped (2) then InverseStepped (3) + malformed trailing segment guard
        { Target: 'Parameter', Id: 'ParamAngleZ', Segments: [0, 2, 2, 1.0, 8, 3, 2.0, 18, 99, 1.0] },
        // Malformed empty/NaN segment should never produce NaN
        { Target: 'Parameter', Id: 'ParamHairFront', Segments: [0, 3, 1, NaN, 5] }
      ]
    },
    'file:///motion/motions/model_curves.motion3.json': {
      Version: 3,
      Meta: { Duration: 1.0, Loop: true, FadeInTime: 0.4, FadeOutTime: 0.4 },
      Curves: [
        { Target: 'Model', Id: 'Opacity', Segments: [0, 0.4, 0, 1.0, 0.4] },
        { Target: 'Model', Id: 'EyeBlink', Segments: [0, 0.5, 0, 1.0, 0.5] },
        { Target: 'Model', Id: 'LipSync', Segments: [0, 0.6, 0, 1.0, 0.6] }
      ],
      UserData: [
        { Time: 0.8, Value: 'late_event' },
        { Time: 0.2, Value: 'early_event' }
      ]
    },
    'file:///motion/motions/plain.motion3.json': {
      Version: 3,
      Meta: { Duration: 1.0, Loop: true, FadeInTime: 0.4, FadeOutTime: 0.4 },
      Curves: [{ Target: 'Parameter', Id: 'ParamAngleZ', Segments: [0, 5, 0, 1.0, 5] }]
    }
  }

  const stage = createLive2DCubismStage({
    canvas,
    getCubismCore: () => core,
    fetchJson: async (url) => fixtures[url],
    fetchArrayBuffer: async () => new Uint8Array([1, 2, 3, 4]).buffer,
    loadImage: async () => ({ width: 128, height: 128 }),
    scheduleFrame: () => 1,
    cancelScheduledFrame: () => {},
    onUserData: (ev) => userDataEvents.push(ev)
  })

  await stage.load({
    defaultAction: 'Idle',
    model: { modelJsonUrl: 'file:///motion/Mascot.model3.json', baseUrl: 'file:///motion/' }
  })

  const model = lifecycle.lastModel
  const idx = (id) => model.parameters.ids.indexOf(id)
  stage.setRuntimeOptions({ lookAtEnabled: false, autoBlink: false })

  // 1. Multi-motion cycling and explicit motionIndex
  stage.renderNow(Date.now())
  assert.equal(model.parameters.values[idx('ParamAngleZ')], -10, 'initial load plays Idle #0')

  stage.setAction('Idle', { fadeInMs: 0 })
  stage.renderNow(Date.now())
  assert.equal(model.parameters.values[idx('ParamAngleZ')], 0, 'deterministic cycle advances to Idle #1')

  stage.setAction('Idle', { fadeInMs: 0 })
  stage.renderNow(Date.now())
  assert.equal(model.parameters.values[idx('ParamAngleZ')], 15, 'deterministic cycle advances to Idle #2')

  stage.setAction('Idle', { motionIndex: 0, fadeInMs: 0 })
  stage.renderNow(Date.now())
  assert.equal(model.parameters.values[idx('ParamAngleZ')], -10, 'explicit motionIndex selects Idle #0')

  // 2. Bezier (non-uniform + uniform fast path), Stepped, InverseStepped, malformed guard
  const tEase = Date.now()
  stage.setAction('EasingTest', { fadeInMs: 0 })
  stage.renderNow(tEase + 200) // t = 0.2s
  assert.ok(Math.abs(model.parameters.values[idx('ParamAngleX')] - 10) < 0.05, `expected parametric Bezier v(t=0.2)=10, got ${model.parameters.values[idx('ParamAngleX')]}`)
  assert.equal(model.parameters.values[idx('ParamAngleZ')], 2, 'Stepped holds v0=2 before t1=1.0')
  assert.equal(model.parameters.values[idx('ParamHairFront')], 3, 'malformed trailing segment cleanly yields last valid v0')

  stage.renderNow(tEase + 500) // t = 0.5s
  assert.ok(Math.abs(model.parameters.values[idx('ParamAngleY')] - 12) < 1e-4, 'uniform Bezier fast path evaluates exact cubic at t=0.5')

  stage.renderNow(tEase + 1000) // t = 1.0s (Stepped boundary -> jumps to 8)
  assert.equal(model.parameters.values[idx('ParamAngleZ')], 8, 'Stepped jumps to v1=8 at t === t1')

  stage.renderNow(tEase + 1100) // t = 1.1s (InverseStepped from t0=1.0 -> jumps immediately to 18)
  assert.equal(model.parameters.values[idx('ParamAngleZ')], 18, 'InverseStepped jumps immediately to v1=18 for t > t0')

  // 3. Target === 'Model' curves + UserData timeline events (chronological, once per cycle, loop reset, setAction reset)
  const tModel = Date.now()
  stage.setAction('ModelTest', { fadeInMs: 0 })
  canvas.ops.length = 0
  stage.renderNow(tModel + 250)
  assert.equal(userDataEvents.length, 1)
  assert.equal(userDataEvents[0].value, 'early_event')
  assert.equal(userDataEvents[0].cycle, 0)
  const alphaOps = canvas.ops.filter((op) => op[0] === 'save')
  assert.ok(alphaOps.length > 0)
  assert.ok(Math.abs(model.parameters.values[idx('ParamEyeLOpen')] - 0.5) < 1e-5, 'Model/EyeBlink=0.5 scales eye openness')
  assert.ok(Math.abs(model.parameters.values[idx('ParamMouthOpenY')] - 0.6) < 1e-5, 'Model/LipSync=0.6 drives mouth open channel')

  // Same cycle -> early_event must NOT re-fire
  stage.renderNow(tModel + 450)
  assert.equal(userDataEvents.length, 1)

  // Cross 0.8s -> late_event fires once
  stage.renderNow(tModel + 850)
  assert.equal(userDataEvents.length, 2)
  assert.equal(userDataEvents[1].value, 'late_event')

  // Loop wrap past 1.0s into cycle 1 -> early_event fires once for cycle 1
  stage.renderNow(tModel + 1250)
  assert.equal(userDataEvents.length, 3)
  assert.equal(userDataEvents[2].value, 'early_event')
  assert.equal(userDataEvents[2].cycle, 1)

  // Calling setAction resets timeline cleanly
  const tRestart = Date.now()
  stage.setAction('ModelTest', { fadeInMs: 0 })
  stage.renderNow(tRestart + 250)
  assert.equal(userDataEvents.length, 4)
  assert.equal(userDataEvents[3].value, 'early_event')
  assert.equal(userDataEvents[3].cycle, 0)

  // Crossfading from ModelTest (Opacity=0.4, EyeBlink=0.5, LipSync=0.6) to PlainTest (1, 1, 0)
  const tXfade = Date.now()
  stage.setAction('PlainTest', { fadeInMs: 400 })
  stage.renderNow(tXfade + 200)
  assert.ok(Math.abs(model.parameters.values[idx('ParamEyeLOpen')] - 0.75) < 0.08, 'Model/EyeBlink crossfades smoothly toward 1.0')
  assert.ok(Math.abs(model.parameters.values[idx('ParamMouthOpenY')] - 0.3) < 0.08, 'Model/LipSync crossfades smoothly toward 0.0')

  stage.dispose()
})

test('Live2DCubismStage runs 2D linked-pendulum .physics3.json with EffectiveForces, Normalization, X/Y/Angle outputs, Reflect, and NaN guards', async () => {
  const canvas = createCanvas2DMock()
  const paramIds = ['ParamAngleX', 'ParamAngleZ', 'ParamHairAngle', 'ParamHairTipAngle', 'ParamHairX', 'ParamHairY', 'ParamHairReflect']
  let lastModel = null
  const core = {
    Version: { csmGetVersion: () => 5 },
    Moc: { fromArrayBuffer: () => ({ release() {} }) },
    Model: {
      fromMoc: () => {
        const defaultValues = new Float32Array(paramIds.length)
        const minimumValues = new Float32Array(paramIds.length).fill(-30)
        const maximumValues = new Float32Array(paramIds.length).fill(30)
        lastModel = {
          canvasinfo: { CanvasWidth: 256, CanvasHeight: 256, CentralPosX: 128, CentralPosY: 128, PixelsPerUnit: 128 },
          parameters: {
            count: paramIds.length,
            ids: paramIds,
            values: new Float32Array(defaultValues),
            defaultValues,
            minimumValues,
            maximumValues
          },
          drawables: {
            count: 1,
            ids: ['Body'],
            dynamicFlags: new Uint8Array([1]),
            constantFlags: new Uint8Array([0]),
            textureIndices: new Int32Array([0]),
            renderOrders: new Int32Array([0]),
            opacities: new Float32Array([1]),
            vertexPositions: [new Float32Array([-0.5, 0.5, 0.5, 0.5, 0.5, -0.5, -0.5, -0.5])],
            vertexUvs: [new Float32Array([0, 0, 1, 0, 1, 1, 0, 1])],
            indices: [new Uint16Array([0, 1, 2, 0, 2, 3])]
          },
          update() {},
          release() {}
        }
        return lastModel
      }
    }
  }

  const fixtures = {
    'file:///phys/Mascot.model3.json': {
      Version: 4,
      FileReferences: {
        Moc: 'Mascot.moc3',
        Textures: ['tex00.png'],
        Physics: 'Mascot.physics3.json'
      }
    },
    'file:///phys/Mascot.physics3.json': {
      Version: 3,
      Meta: {
        Fps: 60,
        EffectiveForces: {
          Gravity: { X: 0, Y: -1 },
          Wind: { X: 1, Y: 0 }
        }
      },
      PhysicsSettings: [
        {
          Id: 'TwinTail',
          Normalization: {
            Position: { Minimum: -10, Default: 0, Maximum: 10 },
            Angle: { Minimum: -10, Default: 0, Maximum: 10 }
          },
          Input: [
            { Source: { Target: 'Parameter', Id: 'ParamAngleX' }, Weight: 100, Type: 'X', Reflect: false },
            { Source: { Target: 'Parameter', Id: 'ParamAngleZ' }, Weight: 50, Type: 'Angle', Reflect: true }
          ],
          Output: [
            { Destination: { Target: 'Parameter', Id: 'ParamHairAngle' }, VertexIndex: 1, Scale: 8, Weight: 100, Type: 'Angle', Reflect: false },
            { Destination: { Target: 'Parameter', Id: 'ParamHairTipAngle' }, VertexIndex: 2, Scale: 8, Weight: 100, Type: 'Angle', Reflect: false },
            { Destination: { Target: 'Parameter', Id: 'ParamHairX' }, VertexIndex: 1, Scale: 2, Weight: 100, Type: 'X', Reflect: false },
            { Destination: { Target: 'Parameter', Id: 'ParamHairY' }, VertexIndex: 1, Scale: 2, Weight: 100, Type: 'Y', Reflect: false },
            { Destination: { Target: 'Parameter', Id: 'ParamHairReflect' }, VertexIndex: 1, Scale: 8, Weight: 100, Type: 'Angle', Reflect: true }
          ],
          Vertices: [
            { Position: { X: 0, Y: 0 }, Mobility: 1, Delay: 1, Acceleration: 1, Radius: 0 },
            { Position: { X: 0, Y: -10 }, Mobility: 1, Delay: 0.8, Acceleration: 1.5, Radius: 10 },
            { Position: { X: 0, Y: -20 }, Mobility: 1, Delay: 0.8, Acceleration: 1.5, Radius: 10 }
          ]
        }
      ]
    }
  }

  const stage = createLive2DCubismStage({
    canvas,
    getCubismCore: () => core,
    fetchJson: async (url) => fixtures[url],
    fetchArrayBuffer: async () => new Uint8Array([1, 2, 3, 4]).buffer,
    loadImage: async () => ({ width: 128, height: 128 }),
    scheduleFrame: () => 1,
    cancelScheduledFrame: () => {}
  })

  await stage.load({ model: { modelJsonUrl: 'file:///phys/Mascot.model3.json', baseUrl: 'file:///phys/' } })
  const idx = (id) => paramIds.indexOf(id)

  // Step 30 frames under steady Wind={X:1, Y:0}
  const baseTs = Date.now()
  for (let f = 1; f <= 30; f += 1) {
    stage.renderNow(baseTs + f * 16)
  }
  const hairAngle = lastModel.parameters.values[idx('ParamHairAngle')]
  const hairTipAngle = lastModel.parameters.values[idx('ParamHairTipAngle')]
  const hairX = lastModel.parameters.values[idx('ParamHairX')]
  const hairY = lastModel.parameters.values[idx('ParamHairY')]
  const hairReflect = lastModel.parameters.values[idx('ParamHairReflect')]

  assert.ok(hairAngle > 1.0, `positive Wind.X should swing segment 1 positively, got ${hairAngle}`)
  assert.ok(Math.abs(hairTipAngle) > 0.05 && Number.isFinite(hairTipAngle), '2-segment linked pendulum propagates whip motion to VertexIndex 2')
  assert.ok(hairX > 0.5, `Output Type=X should displace positively under +X wind, got ${hairX}`)
  assert.ok(hairY > 0.01, `Output Type=Y should reflect pendulum upward lift on arc, got ${hairY}`)
  assert.ok(Math.abs(hairReflect + hairAngle) < 1e-4, 'Reflect=true should negate output delta cleanly')

  // NaN / Infinity guard check
  stage.setPhysicsImpulse(NaN, Infinity)
  stage.renderNow(baseTs + 31 * 16)
  for (const val of lastModel.parameters.values) {
    assert.ok(Number.isFinite(val), 'all parameters must remain finite after invalid impulse')
  }
  stage.dispose()
})

test('Live2DCubismStage WebGL2 enforces premultiplied shader/blending, culling flag (0x04), model Layout framing, Model/Opacity, and context loss/recovery', async () => {
  const glCalls = []
  const listeners = new Map()
  let shaderSources = []
  let contextLostFlag = false
  let cullFaceEnabled = false
  let programSeq = 0
  let textureSeq = 0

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
    UNPACK_FLIP_Y_WEBGL: 0x9240,
    UNPACK_PREMULTIPLY_ALPHA_WEBGL: 0x9241,
    ARRAY_BUFFER: 0x8892,
    ELEMENT_ARRAY_BUFFER: 0x8893,
    DYNAMIC_DRAW: 0x88e8,
    FLOAT: 0x1406,
    UNSIGNED_SHORT: 0x1403,
    TRIANGLES: 0x0004,
    COLOR_BUFFER_BIT: 0x4000,
    STENCIL_BUFFER_BIT: 0x0400,
    BLEND: 0x0be2,
    CULL_FACE: 0x0b44,
    CCW: 0x0901,
    BACK: 0x0405,
    STENCIL_TEST: 0x0b90,
    ALWAYS: 0x0207,
    EQUAL: 0x0202,
    NOTEQUAL: 0x0205,
    KEEP: 0x1e00,
    REPLACE: 0x1e01,
    SRC_ALPHA: 0x0302,
    ONE_MINUS_SRC_ALPHA: 0x0303,
    ONE: 1,
    DST_COLOR: 0x0306,
    isContextLost: () => contextLostFlag,
    createShader: () => ({}),
    shaderSource: (_sh, src) => shaderSources.push(src),
    compileShader: () => {},
    getShaderParameter: () => true,
    deleteShader: () => {},
    createProgram: () => ({ id: ++programSeq }),
    attachShader: () => {},
    linkProgram: () => {},
    getProgramParameter: () => true,
    deleteProgram: () => glCalls.push(['deleteProgram']),
    getAttribLocation: () => 0,
    getUniformLocation: (_p, name) => ({ name }),
    createBuffer: () => ({}),
    deleteBuffer: () => {},
    createTexture: () => {
      const t = { texId: ++textureSeq }
      glCalls.push(['createTexture', t.texId])
      return t
    },
    deleteTexture: () => {},
    bindTexture: () => {},
    pixelStorei: (pname, val) => glCalls.push(['pixelStorei', pname, val]),
    texParameteri: () => {},
    texImage2D: () => {},
    viewport: () => {},
    clearColor: () => {},
    clearStencil: () => {},
    clear: (mask) => glCalls.push(['clear', mask]),
    enable: (cap) => {
      if (cap === 0x0b44) cullFaceEnabled = true
      glCalls.push(['enable', cap])
    },
    disable: (cap) => {
      if (cap === 0x0b44) cullFaceEnabled = false
      glCalls.push(['disable', cap])
    },
    frontFace: (mode) => glCalls.push(['frontFace', mode]),
    cullFace: (mode) => glCalls.push(['cullFace', mode]),
    colorMask: () => {},
    stencilFunc: () => {},
    stencilOp: () => {},
    blendFuncSeparate: (...a) => glCalls.push(['blendFuncSeparate', ...a]),
    useProgram: () => {},
    uniform1f: (loc, v) => glCalls.push(['uniform1f', loc?.name, v]),
    uniform4f: (loc, x, y, z, w) => glCalls.push(['uniform4f', loc?.name, x, y, z, w]),
    activeTexture: () => {},
    bindBuffer: () => {},
    bufferData: () => {},
    enableVertexAttribArray: () => {},
    vertexAttribPointer: () => {},
    drawElements: (_m, count) => glCalls.push(['drawElements', count])
  }

  const canvas = {
    width: 256,
    height: 256,
    style: {},
    getContext: (type) => (type === 'webgl2' ? gl : null),
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 256, height: 256 }),
    addEventListener: (name, cb) => {
      if (!listeners.has(name)) listeners.set(name, new Set())
      listeners.get(name).add(cb)
    },
    removeEventListener: (name, cb) => {
      listeners.get(name)?.delete(cb)
    }
  }

  const core = {
    Version: { csmGetVersion: () => 5 },
    Moc: { fromArrayBuffer: () => ({ release() {} }) },
    Model: {
      fromMoc: () => ({
        canvasinfo: { CanvasWidth: 256, CanvasHeight: 256, CentralPosX: 128, CentralPosY: 128, PixelsPerUnit: 128 },
        parameters: {
          count: 1,
          ids: ['ParamAngleX'],
          values: new Float32Array([0]),
          defaultValues: new Float32Array([0]),
          minimumValues: new Float32Array([-30]),
          maximumValues: new Float32Array([30])
        },
        drawables: {
          count: 3,
          ids: ['SingleNormal', 'DoubleAdditive', 'SingleMultiply'],
          // 0=normal+single-sided, 0x01|0x04=additive+double-sided, 0x02=multiplicative+single-sided
          constantFlags: new Uint8Array([0, 0x01 | 0x04, 0x02]),
          dynamicFlags: new Uint8Array([1, 1, 1]),
          textureIndices: new Int32Array([0, 0, 0]),
          renderOrders: new Int32Array([0, 1, 2]),
          opacities: new Float32Array([1, 1, 1]),
          maskCounts: new Int32Array([0, 0, 0]),
          masks: [new Int32Array([]), new Int32Array([]), new Int32Array([])],
          vertexPositions: [
            new Float32Array([-0.5, -0.5, 0.5, -0.5, 0.5, 0.5, -0.5, 0.5]),
            new Float32Array([-0.5, -0.5, 0.5, -0.5, 0.5, 0.5, -0.5, 0.5]),
            new Float32Array([-0.5, -0.5, 0.5, -0.5, 0.5, 0.5, -0.5, 0.5])
          ],
          vertexUvs: [
            new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]),
            new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]),
            new Float32Array([0, 0, 1, 0, 1, 1, 0, 1])
          ],
          indices: [
            new Uint16Array([0, 1, 2, 0, 2, 3]),
            new Uint16Array([0, 1, 2, 0, 2, 3]),
            new Uint16Array([0, 1, 2, 0, 2, 3])
          ]
        },
        update() {},
        release() {}
      })
    }
  }

  const fixtures = {
    'file:///gl/Mascot.model3.json': {
      Version: 4,
      Layout: { Width: 1.0, CenterX: 0.5, CenterY: -0.25 },
      FileReferences: {
        Moc: 'Mascot.moc3',
        Textures: ['tex00.png'],
        Motions: { Idle: [{ File: 'motions/fade.motion3.json' }] }
      },
      HitAreas: [{ Id: 'SingleNormal', Name: 'Body' }]
    },
    'file:///gl/motions/fade.motion3.json': {
      Version: 3,
      Meta: { Duration: 1.0, Loop: true, FadeInTime: 0 },
      Curves: [{ Target: 'Model', Id: 'Opacity', Segments: [0, 0.5, 0, 1.0, 0.5] }]
    }
  }

  const stage = createLive2DCubismStage({
    canvas,
    getCubismCore: () => core,
    fetchJson: async (url) => fixtures[url],
    fetchArrayBuffer: async () => new Uint8Array([1, 2, 3, 4]).buffer,
    loadImage: async () => ({ width: 128, height: 128 }),
    scheduleFrame: () => 1,
    cancelScheduledFrame: () => {}
  })

  await stage.load({
    defaultAction: 'Idle',
    model: { modelJsonUrl: 'file:///gl/Mascot.model3.json', baseUrl: 'file:///gl/' }
  })

  // 1. Premultiplied alpha shader + blend modes + texture premultiply upload
  const fragShader = shaderSources.find((s) => s.includes('outColor'))
  assert.ok(fragShader.includes('vec4(rgb * alpha, alpha)') || fragShader.includes('u_premultipliedTex'))
  assert.ok(glCalls.some((c) => c[0] === 'pixelStorei' && c[1] === gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL && c[2] === true))
  assert.ok(glCalls.some((c) => c[0] === 'blendFuncSeparate' && c[1] === gl.ONE && c[2] === gl.ONE_MINUS_SRC_ALPHA), 'Normal uses ONE, ONE_MINUS_SRC_ALPHA')
  assert.ok(glCalls.some((c) => c[0] === 'blendFuncSeparate' && c[1] === gl.ONE && c[2] === gl.ONE), 'Additive uses ONE, ONE')
  assert.ok(glCalls.some((c) => c[0] === 'blendFuncSeparate' && c[1] === gl.DST_COLOR && c[2] === gl.ONE_MINUS_SRC_ALPHA), 'Multiplicative uses DST_COLOR, ONE_MINUS_SRC_ALPHA')

  // 2. Culling flags: 0x04=0 enables CULL_FACE + CCW + BACK; 0x04!=0 disables CULL_FACE; end-of-frame resets CULL_FACE
  assert.ok(glCalls.some((c) => c[0] === 'enable' && c[1] === gl.CULL_FACE))
  assert.ok(glCalls.some((c) => c[0] === 'frontFace' && c[1] === gl.CCW))
  assert.ok(glCalls.some((c) => c[0] === 'cullFace' && c[1] === gl.BACK))
  assert.ok(glCalls.some((c) => c[0] === 'disable' && c[1] === gl.CULL_FACE))
  assert.equal(cullFaceEnabled, false, 'gl.CULL_FACE must be disabled at end of render() even when last drawable is single-sided')

  // 3. Model/Opacity=0.5 modulates rendered u_opacity
  assert.ok(glCalls.some((c) => c[0] === 'uniform1f' && c[1] === 'u_opacity' && Math.abs(c[2] - 0.5) < 1e-5))

  // 4. Layout { Width: 1.0, CenterX: 0.5, CenterY: -0.25 } shifts cx=192, cy=160 and aligns hitTest
  const canvasInfoCall = glCalls.find((c) => c[0] === 'uniform4f' && c[1] === 'u_canvasInfo')
  assert.deepEqual(canvasInfoCall.slice(2), [256, 256, 192, 160])
  assert.equal(stage.hitTest(192, 160).hit, true, 'hitTest honors Layout CenterX/CenterY framing')
  assert.equal(stage.hitTest(32, 32).hit, false)

  // 5. WebGL context loss / restoration and listener cleanup
  let prevented = false
  contextLostFlag = true
  for (const cb of listeners.get('webglcontextlost') || []) {
    cb({ preventDefault: () => { prevented = true } })
  }
  assert.equal(prevented, true)
  const drawsBeforeLost = glCalls.filter((c) => c[0] === 'drawElements').length
  stage.renderNow(Date.now())
  assert.equal(glCalls.filter((c) => c[0] === 'drawElements').length, drawsBeforeLost, 'lost context skips draws')

  const programsBeforeRestore = programSeq
  const texturesBeforeRestore = textureSeq
  contextLostFlag = false
  for (const cb of listeners.get('webglcontextrestored') || []) {
    cb()
  }
  assert.equal(programSeq, programsBeforeRestore + 1, 'webglcontextrestored rebuilds shader program')
  stage.renderNow(Date.now())
  assert.equal(textureSeq, texturesBeforeRestore + 1, 'next render re-uploads textures after context restore')
  assert.ok(glCalls.filter((c) => c[0] === 'drawElements').length > drawsBeforeLost, 'drawing resumes after restore')

  stage.dispose()
  assert.equal(cullFaceEnabled, false, 'gl.CULL_FACE remains disabled after dispose()')
  assert.equal(listeners.get('webglcontextlost').size, 0, 'dispose removes webglcontextlost listener')
  assert.equal(listeners.get('webglcontextrestored').size, 0, 'dispose removes webglcontextrestored listener')
})

test('Live2DCubismStage supports Cubism 2.1 aliases, parameterMap/expressionMap, .cdi3.json DisplayInfo, natural blink, overrides, runtimeOptions, and getInspectorState', async () => {
  const canvas = createCanvas2DMock()
  const paramIds = [
    'PARAM_ANGLE_X',
    'PARAM_EYE_L_OPEN',
    'PARAM_EYE_R_OPEN',
    'PARAM_MOUTH_OPEN_Y',
    'PARAM_BREATH',
    'PARAM_CUSTOM_SMILE',
    'ParamAngleY' // Exact Cubism 4 ID present alongside Cubism 2.1 IDs
  ]
  let lastModel = null
  const core = {
    Version: { csmGetVersion: () => 5 },
    Moc: { fromArrayBuffer: () => ({ release() {} }) },
    Model: {
      fromMoc: () => {
        const defaultValues = new Float32Array([0, 1, 1, 0, 0, 0, 0])
        const minimumValues = new Float32Array([-30, 0, 0, 0, 0, -1, -30])
        const maximumValues = new Float32Array([30, 1, 1, 1, 1, 1, 30])
        lastModel = {
          canvasinfo: { CanvasWidth: 256, CanvasHeight: 256, CentralPosX: 128, CentralPosY: 128, PixelsPerUnit: 128 },
          parameters: {
            count: paramIds.length,
            ids: paramIds,
            values: new Float32Array(defaultValues),
            defaultValues,
            minimumValues,
            maximumValues
          },
          parts: { count: 1, ids: ['PartFace'], opacities: new Float32Array([1]) },
          drawables: {
            count: 1,
            ids: ['Face'],
            dynamicFlags: new Uint8Array([1]),
            constantFlags: new Uint8Array([0]),
            textureIndices: new Int32Array([0]),
            renderOrders: new Int32Array([0]),
            opacities: new Float32Array([1]),
            vertexPositions: [new Float32Array([-0.5, 0.5, 0.5, 0.5, 0.5, -0.5, -0.5, -0.5])],
            vertexUvs: [new Float32Array([0, 0, 1, 0, 1, 1, 0, 1])],
            indices: [new Uint16Array([0, 1, 2, 0, 2, 3])]
          },
          update() {},
          release() {}
        }
        return lastModel
      }
    }
  }

  const fixtures = {
    'file:///c2/Model.model3.json': {
      Version: 3,
      FileReferences: {
        Moc: 'Model.moc3',
        Textures: ['tex00.png'],
        DisplayInfo: 'Model.cdi3.json',
        Expressions: [{ Name: 'Smile_01', File: 'exp/smile.exp3.json' }],
        Motions: {
          Idle: [{ File: 'motions/idle.motion3.json' }, { File: 'motions/idle2.motion3.json' }]
        }
      },
      HitAreas: [{ Id: 'Face', Name: 'Head' }]
    },
    'file:///c2/Model.cdi3.json': {
      Version: 3,
      Parameters: [{ Id: 'PARAM_ANGLE_X', GroupId: 'GroupHead', Name: 'Head Yaw' }],
      ParameterGroups: [{ Id: 'GroupHead', GroupId: '', Name: 'Head Group' }],
      Parts: [{ Id: 'PartFace', Name: 'Face Part' }]
    },
    'file:///c2/exp/smile.exp3.json': {
      Type: 'Live2D Expression',
      FadeInTime: 0,
      FadeOutTime: 0,
      Parameters: [{ Id: 'ParamMouthForm', Value: 0.75, Blend: 'Overwrite' }]
    },
    'file:///c2/motions/idle.motion3.json': {
      Version: 3,
      Meta: { Duration: 1.0, Loop: true },
      Curves: []
    },
    'file:///c2/motions/idle2.motion3.json': {
      Version: 3,
      Meta: { Duration: 1.0, Loop: true },
      Curves: []
    }
  }

  const stage = createLive2DCubismStage({
    canvas,
    getCubismCore: () => core,
    fetchJson: async (url) => {
      if (!fixtures[url]) throw new Error(`404: ${url}`)
      return fixtures[url]
    },
    fetchArrayBuffer: async () => new Uint8Array([1, 2, 3, 4]).buffer,
    loadImage: async () => ({ width: 128, height: 128 }),
    scheduleFrame: () => 1,
    cancelScheduledFrame: () => {}
  })

  await stage.load({
    defaultAction: 'Idle',
    model: {
      modelJsonUrl: 'file:///c2/Model.model3.json',
      baseUrl: 'file:///c2/',
      parameterMap: { mouthForm: 'PARAM_CUSTOM_SMILE', ParamAngleY: 'PARAM_ANGLE_X' },
      expressionMap: { happy: 'Smile_01' }
    }
  })

  const pIdx = (id) => paramIds.indexOf(id)
  const baseTs = Date.now()

  // 1. Natural auto-blink: scan 32s to confirm varied intervals in ~2.8-5.2s AND occasional double-blink
  const blinkCenters = []
  let inBlink = false
  for (let ts = baseTs; ts < baseTs + 32000; ts += 20) {
    stage.renderNow(ts)
    const eyeVal = lastModel.parameters.values[pIdx('PARAM_EYE_L_OPEN')]
    if (eyeVal < 0.25 && !inBlink) {
      inBlink = true
      blinkCenters.push(ts)
    } else if (eyeVal > 0.85 && inBlink) {
      inBlink = false
    }
  }
  assert.ok(blinkCenters.length >= 7, `expected at least 7 blinks in 32s, got ${blinkCenters.length}`)
  const gaps = []
  for (let i = 1; i < blinkCenters.length; i += 1) gaps.push(blinkCenters[i] - blinkCenters[i - 1])
  assert.ok(gaps.some((g) => g >= 2600 && g <= 5300), 'blinks include natural 2.8s-5.2s intervals')
  assert.ok(gaps.some((g) => g < 600), 'blinks include occasional double-blink')

  // 2. Cubism 2.1 aliases + exact match priority + parameterMap + expressionMap
  stage.setLookAt(0.5, 0.5)
  stage.setExpression('happy', { fadeMs: 0 })
  stage.renderNow(baseTs + 32400)
  assert.ok(Math.abs(lastModel.parameters.values[pIdx('PARAM_ANGLE_X')] - 15) < 1e-4, 'ParamAngleX falls back to PARAM_ANGLE_X')
  assert.ok(Math.abs(lastModel.parameters.values[pIdx('ParamAngleY')] - 11) < 1e-4, 'exact ParamAngleY stays exact (not overridden by parameterMap)')
  assert.ok(Math.abs(lastModel.parameters.values[pIdx('PARAM_CUSTOM_SMILE')] - 0.75) < 1e-4, 'parameterMap + expressionMap drive PARAM_CUSTOM_SMILE')

  // 3. Studio runtimeOptions + parameterOverrides + getInspectorState
  stage.setRuntimeOptions({ autoBlink: false, lookAtEnabled: false, physicsEnabled: false, lipSyncEnabled: false })
  stage.setParameterOverride('PARAM_EYE_L_OPEN', 0.35)
  stage.setParameterOverride('ParamAngleY', 9)
  stage.renderNow(baseTs + 32500)
  assert.ok(Math.abs(lastModel.parameters.values[pIdx('PARAM_EYE_L_OPEN')] - 0.35) < 1e-5)
  assert.equal(lastModel.parameters.values[pIdx('PARAM_ANGLE_X')], 0, 'lookAtEnabled=false stops lookAt gaze')
  assert.equal(lastModel.parameters.values[pIdx('ParamAngleY')], 9)

  const inspector = stage.getInspectorState()
  assert.equal(inspector.currentAction, 'Idle')
  assert.equal(inspector.currentExpression, 'happy')
  assert.deepEqual(inspector.parameterOverrides, { PARAM_EYE_L_OPEN: 0.35, ParamAngleY: 9 })
  assert.deepEqual(inspector.runtimeOptions, { autoBlink: false, physicsEnabled: false, lookAtEnabled: false, lipSyncEnabled: false })
  assert.deepEqual(inspector.motionGroups, { Idle: 2 })
  assert.ok(inspector.expressionNames.includes('Smile_01') && inspector.expressionNames.includes('happy'))
  assert.deepEqual(inspector.hitAreaIds, ['Face'])
  assert.deepEqual(inspector.displayInfoLabels, {
    parameters: { PARAM_ANGLE_X: 'Head Yaw' },
    parameterGroups: { GroupHead: 'Head Group' },
    parameterGroupByParamId: { PARAM_ANGLE_X: 'GroupHead' },
    parts: { PartFace: 'Face Part' }
  })

  stage.clearParameterOverride('PARAM_EYE_L_OPEN')
  assert.deepEqual(stage.getInspectorState().parameterOverrides, { ParamAngleY: 9 })
  stage.clearParameterOverrides()
  assert.deepEqual(stage.getInspectorState().parameterOverrides, {})

  // 4. Non-fatal 404 DisplayInfo check
  fixtures['file:///c2/Model.model3.json'].FileReferences.DisplayInfo = 'missing.cdi3.json'
  const resMissingCdi = await stage.load({ model: { modelJsonUrl: 'file:///c2/Model.model3.json', baseUrl: 'file:///c2/' } })
  assert.equal(resMissingCdi.ok, true)
  assert.deepEqual(stage.getInspectorState().displayInfoLabels, { parameters: {}, parameterGroups: {}, parameterGroupByParamId: {}, parts: {} })

  stage.dispose()
})

test('Live2DCubismStage rAF loop normalizes DOMHighResTimeStamp to Date.now() so motion3, pose3, and expression fades advance', async () => {
  const canvas = createCanvas2DMock()
  const paramIds = ['ParamAngleX', 'ParamMouthForm']
  const partIds = ['PartArmA', 'PartArmB']
  let lastModel = null
  let scheduledLoopCb = null

  const core = {
    Version: { csmGetVersion: () => 5 },
    Moc: { fromArrayBuffer: () => ({ release() {} }) },
    Model: {
      fromMoc: () => {
        const defaultValues = new Float32Array([0, 0])
        lastModel = {
          canvasinfo: { CanvasWidth: 256, CanvasHeight: 256, CentralPosX: 128, CentralPosY: 128, PixelsPerUnit: 128 },
          parameters: {
            count: 2,
            ids: paramIds,
            values: new Float32Array(defaultValues),
            defaultValues,
            minimumValues: new Float32Array([-30, -1]),
            maximumValues: new Float32Array([30, 1])
          },
          parts: {
            count: 2,
            ids: partIds,
            opacities: new Float32Array([1, 0])
          },
          drawables: {
            count: 1,
            ids: ['Body'],
            dynamicFlags: new Uint8Array([1]),
            constantFlags: new Uint8Array([0]),
            textureIndices: new Int32Array([0]),
            renderOrders: new Int32Array([0]),
            opacities: new Float32Array([1]),
            vertexPositions: [new Float32Array([-0.5, 0.5, 0.5, 0.5, 0.5, -0.5, -0.5, -0.5])],
            vertexUvs: [new Float32Array([0, 0, 1, 0, 1, 1, 0, 1])],
            indices: [new Uint16Array([0, 1, 2, 0, 2, 3])]
          },
          update() {},
          release() {}
        }
        return lastModel
      }
    }
  }

  const fixtures = {
    'file:///raf/Model.model3.json': {
      Version: 4,
      FileReferences: {
        Moc: 'Model.moc3',
        Textures: ['tex00.png'],
        Pose: 'Model.pose3.json',
        Expressions: [{ Name: 'happy', File: 'exp/happy.exp3.json' }],
        Motions: {
          Idle: [{ File: 'motions/idle.motion3.json' }],
          Wave: [{ File: 'motions/wave.motion3.json' }]
        }
      }
    },
    'file:///raf/Model.pose3.json': {
      Type: 'Live2D Pose',
      FadeInTime: 0.4,
      Groups: [[{ Id: 'PartArmA' }, { Id: 'PartArmB' }]]
    },
    'file:///raf/exp/happy.exp3.json': {
      Type: 'Live2D Expression',
      FadeInTime: 0.4,
      FadeOutTime: 0.4,
      Parameters: [{ Id: 'ParamMouthForm', Value: 1.0, Blend: 'Overwrite' }]
    },
    'file:///raf/motions/idle.motion3.json': {
      Version: 3,
      Meta: { Duration: 1.0, Loop: true, FadeInTime: 0 },
      Curves: [
        { Target: 'Parameter', Id: 'ParamAngleX', Segments: [0, 0, 0, 1.0, 0] },
        { Target: 'PartOpacity', Id: 'PartArmA', Segments: [0, 1, 0, 1.0, 1] }
      ]
    },
    'file:///raf/motions/wave.motion3.json': {
      Version: 3,
      Meta: { Duration: 1.0, Loop: false, FadeInTime: 0 },
      Curves: [
        { Target: 'Parameter', Id: 'ParamAngleX', Segments: [0, 0, 0, 1.0, 20] },
        { Target: 'PartOpacity', Id: 'PartArmA', Segments: [0, 0, 0, 1.0, 0] },
        { Target: 'PartOpacity', Id: 'PartArmB', Segments: [0, 1, 0, 1.0, 1] }
      ]
    }
  }

  const origDateNow = Date.now
  let fakeEpochMs = 1_790_000_000_000
  Date.now = () => fakeEpochMs

  try {
    const stage = createLive2DCubismStage({
      canvas,
      getCubismCore: () => core,
      fetchJson: async (url) => fixtures[url],
      fetchArrayBuffer: async () => new Uint8Array([1, 2, 3, 4]).buffer,
      loadImage: async () => ({ width: 128, height: 128 }),
      scheduleFrame: (cb) => {
        scheduledLoopCb = cb
        return 7
      },
      cancelScheduledFrame: () => {}
    })

    await stage.load({
      defaultAction: 'Idle',
      model: { modelJsonUrl: 'file:///raf/Model.model3.json', baseUrl: 'file:///raf/' }
    })
    stage.setRuntimeOptions({ lookAtEnabled: false })

    // Trigger action + expression at fakeEpochMs, then advance Date.now() by 250ms and invoke rAF with small DOMHighResTimeStamp (250)
    stage.setAction('Wave', { expression: 'happy' })
    fakeEpochMs += 250
    scheduledLoopCb(250)

    assert.ok(Math.abs(lastModel.parameters.values[0] - 5) < 1e-4, `motion3 curve should advance to t=0.25s (5), got ${lastModel.parameters.values[0]}`)
    assert.ok(lastModel.parameters.values[1] > 0.5 && lastModel.parameters.values[1] < 0.75, `expression fade should advance at 250ms, got ${lastModel.parameters.values[1]}`)
    assert.ok(lastModel.parts.opacities[0] > 0.25 && lastModel.parts.opacities[0] < 0.5, `pose3 PartArmA should fade at 250ms, got ${lastModel.parts.opacities[0]}`)
    assert.ok(lastModel.parts.opacities[1] > 0.5 && lastModel.parts.opacities[1] < 0.75, `pose3 PartArmB should fade in at 250ms, got ${lastModel.parts.opacities[1]}`)

    stage.dispose()
  } finally {
    Date.now = origDateNow
  }
})

test('Live2DCubismStage setFacing(-1/+1) flips WebGL2 frontFace(CW), restores CCW & disables CULL_FACE, mirrors hitTest, and avoids zero width', async () => {
  const glCalls = []
  let cullFaceEnabled = false
  let lastFrontFace = 0x0901
  const stageTransforms = []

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
    UNPACK_FLIP_Y_WEBGL: 0x9240,
    UNPACK_PREMULTIPLY_ALPHA_WEBGL: 0x9241,
    ARRAY_BUFFER: 0x8892,
    ELEMENT_ARRAY_BUFFER: 0x8893,
    DYNAMIC_DRAW: 0x88e8,
    FLOAT: 0x1406,
    UNSIGNED_SHORT: 0x1403,
    TRIANGLES: 0x0004,
    COLOR_BUFFER_BIT: 0x4000,
    STENCIL_BUFFER_BIT: 0x0400,
    BLEND: 0x0be2,
    CULL_FACE: 0x0b44,
    CW: 0x0900,
    CCW: 0x0901,
    BACK: 0x0405,
    STENCIL_TEST: 0x0b90,
    ALWAYS: 0x0207,
    EQUAL: 0x0202,
    NOTEQUAL: 0x0205,
    KEEP: 0x1e00,
    REPLACE: 0x1e01,
    SRC_ALPHA: 0x0302,
    ONE_MINUS_SRC_ALPHA: 0x0303,
    ONE: 1,
    DST_COLOR: 0x0306,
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
    deleteProgram: () => glCalls.push(['deleteProgram']),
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
    enable: (cap) => {
      if (cap === 0x0b44) cullFaceEnabled = true
      glCalls.push(['enable', cap])
    },
    disable: (cap) => {
      if (cap === 0x0b44) cullFaceEnabled = false
      glCalls.push(['disable', cap])
    },
    frontFace: (mode) => {
      lastFrontFace = mode
      glCalls.push(['frontFace', mode])
    },
    cullFace: (mode) => glCalls.push(['cullFace', mode]),
    colorMask: () => {},
    stencilFunc: () => {},
    stencilOp: () => {},
    blendFuncSeparate: () => {},
    useProgram: () => {},
    uniform1f: () => {},
    uniform4f: (loc, x, y, z, w) => {
      glCalls.push(['uniform4f', loc?.name, x, y, z, w])
      if (loc?.name === 'u_stageTransform') stageTransforms.push([x, y, z, w])
    },
    activeTexture: () => {},
    bindBuffer: () => {},
    bufferData: () => {},
    enableVertexAttribArray: () => {},
    vertexAttribPointer: () => {},
    drawElements: (_m, count) => glCalls.push(['drawElements', count])
  }

  const canvas = {
    width: 256,
    height: 256,
    style: {},
    getContext: (type) => (type === 'webgl2' ? gl : null),
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 256, height: 256 })
  }

  const core = {
    Version: { csmGetVersion: () => 5 },
    Moc: { fromArrayBuffer: () => ({ release() {} }) },
    Model: {
      fromMoc: () => ({
        canvasinfo: { CanvasWidth: 256, CanvasHeight: 256, CentralPosX: 128, CentralPosY: 128, PixelsPerUnit: 128 },
        parameters: {
          count: 1,
          ids: ['ParamAngleX'],
          values: new Float32Array([0]),
          defaultValues: new Float32Array([0]),
          minimumValues: new Float32Array([-30]),
          maximumValues: new Float32Array([30])
        },
        drawables: {
          count: 2,
          ids: ['HitAreaHeadRight', 'HitAreaBodyDouble'],
          constantFlags: new Uint8Array([0, 0x04]),
          dynamicFlags: new Uint8Array([1, 1]),
          textureIndices: new Int32Array([0, 0]),
          renderOrders: new Int32Array([10, 0]),
          opacities: new Float32Array([1, 1]),
          maskCounts: new Int32Array([0, 0]),
          masks: [new Int32Array([]), new Int32Array([])],
          vertexPositions: [
            // Off-center right quad: model x in [0.1, 0.7], y in [0.1, 0.7]
            new Float32Array([0.1, 0.7, 0.7, 0.7, 0.7, 0.1, 0.1, 0.1]),
            // Centered body quad: model x in [-0.4, 0.4], y in [-0.85, -0.05]
            new Float32Array([-0.4, -0.05, 0.4, -0.05, 0.4, -0.85, -0.4, -0.85])
          ],
          vertexUvs: [
            new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]),
            new Float32Array([0, 0, 1, 0, 1, 1, 0, 1])
          ],
          indices: [
            new Uint16Array([0, 1, 2, 0, 2, 3]),
            new Uint16Array([0, 1, 2, 0, 2, 3])
          ]
        },
        update() {},
        release() {}
      })
    }
  }

  const stage = createLive2DCubismStage({
    canvas,
    getCubismCore: () => core,
    fetchJson: async () => ({
      Version: 4,
      FileReferences: { Moc: 'M.moc3', Textures: ['t0.png'] },
      HitAreas: [{ Id: 'HitAreaHeadRight', Name: 'Head' }, { Id: 'HitAreaBodyDouble', Name: 'Body' }]
    }),
    fetchArrayBuffer: async () => new Uint8Array([1, 2, 3, 4]).buffer,
    loadImage: async () => ({ width: 128, height: 128 }),
    scheduleFrame: () => 1,
    cancelScheduledFrame: () => {}
  })

  await stage.load({ model: { modelJsonUrl: 'file:///flip/M.model3.json', baseUrl: 'file:///flip/' } })
  assert.equal(stage.getState().facing, 1)
  assert.equal(stage.getState().facingScale, 1)
  assert.equal(stage.hitTest(180, 76).areaId, 'Head')
  assert.equal(stage.hitTest(76, 76).hit, false)

  // Turn left smoothly across ticks without ever collapsing inside (-0.08, 0.08)
  const t0 = Date.now()
  stage.setFacing(-1)
  assert.equal(stage.getInspectorState().facing, -1)
  for (let i = 1; i <= 30; i += 1) {
    glCalls.length = 0
    stage.renderNow(t0 + i * 16)
    const fs = stage.getState().facingScale
    assert.ok(Math.abs(fs) >= 0.08, `facingScale must never enter degenerate deadzone, got ${fs}`)
    assert.equal(cullFaceEnabled, false, 'CULL_FACE must be disabled at end of every frame')
    assert.equal(lastFrontFace, gl.CCW, 'frontFace must be restored to CCW at end of every frame')
  }

  assert.equal(stage.getState().facingScale, -1)
  assert.equal(stageTransforms.at(-1)[0], -1)

  // Render one more left-facing frame and verify CW was set for single-sided drawable during draw
  glCalls.length = 0
  stage.renderNow(t0 + 600)
  const drawIndices = glCalls.map((c, idx) => (c[0] === 'drawElements' ? idx : -1)).filter((idx) => idx >= 0)
  assert.equal(drawIndices.length, 2)
  const singleSidedDrawIdx = drawIndices[1]
  const cwBeforeSingleSidedDraw = glCalls.slice(0, singleSidedDrawIdx + 1).some((c) => c[0] === 'frontFace' && c[1] === gl.CW)
  assert.equal(cwBeforeSingleSidedDraw, true, 'single-sided drawable must use gl.frontFace(gl.CW) when facingScale < 0')
  assert.equal(lastFrontFace, gl.CCW, 'render() restores gl.CCW before returning')
  assert.equal(cullFaceEnabled, false, 'render() disables gl.CULL_FACE before returning')

  // HitTest is mirrored cleanly around canvas center X (128)
  assert.equal(stage.hitTest(76, 76).areaId, 'Head', 'mirrored left click hits HitAreaHeadRight')
  assert.equal(stage.hitTest(180, 76).hit, false, 'old unmirrored right side misses when facing left')

  // Turn back right and verify CCW restoration
  stage.setFacing(1, { immediate: true })
  glCalls.length = 0
  stage.renderNow(t0 + 700)
  assert.equal(stage.getState().facingScale, 1)
  assert.ok(!glCalls.some((c) => c[0] === 'frontFace' && c[1] === gl.CW))
  assert.equal(stage.hitTest(180, 76).areaId, 'Head')

  stage.dispose()
  assert.equal(cullFaceEnabled, false)
  assert.equal(lastFrontFace, gl.CCW)
})

test('Live2DCubismStage setMotionState drives drag dangle, landing squash-stretch, locomotion physics, petting params, and autonomousMicroLife', async () => {
  const glCalls = []
  const stageTransforms = []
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
    CULL_FACE: 0x0b44,
    CW: 0x0900,
    CCW: 0x0901,
    BACK: 0x0405,
    STENCIL_TEST: 0x0b90,
    SRC_ALPHA: 0x0302,
    ONE_MINUS_SRC_ALPHA: 0x0303,
    ONE: 1,
    DST_COLOR: 0x0306,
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
    pixelStorei: () => {},
    texParameteri: () => {},
    texImage2D: () => {},
    viewport: () => {},
    clearColor: () => {},
    clearStencil: () => {},
    clear: () => {},
    enable: () => {},
    disable: () => {},
    frontFace: () => {},
    cullFace: () => {},
    colorMask: () => {},
    stencilFunc: () => {},
    stencilOp: () => {},
    blendFuncSeparate: () => {},
    useProgram: () => {},
    uniform1f: () => {},
    uniform4f: (loc, x, y, z, w) => {
      glCalls.push([loc?.name, x, y, z, w])
      if (loc?.name === 'u_stageTransform') stageTransforms.push([x, y, z, w])
    },
    activeTexture: () => {},
    bindBuffer: () => {},
    bufferData: () => {},
    enableVertexAttribArray: () => {},
    vertexAttribPointer: () => {},
    drawElements: () => {}
  }

  const canvas = {
    width: 256,
    height: 256,
    style: {},
    getContext: (type) => (type === 'webgl2' ? gl : null),
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 256, height: 256 })
  }

  const paramIds = [
    'ParamAngleX',
    'ParamAngleY',
    'ParamAngleZ',
    'ParamEyeLOpen',
    'ParamEyeROpen',
    'ParamEyeLSmile',
    'ParamEyeRSmile',
    'ParamEyeBallX',
    'ParamEyeBallY',
    'ParamCheek',
    'ParamBodyAngleX',
    'ParamBodyAngleZ',
    'ParamHairFront',
    'ParamBreath'
  ]
  let lastModel = null
  const core = {
    Version: { csmGetVersion: () => 5 },
    Moc: { fromArrayBuffer: () => ({ release() {} }) },
    Model: {
      fromMoc: () => {
        const defaultValues = new Float32Array(paramIds.length)
        defaultValues[3] = 1
        defaultValues[4] = 1
        const minimumValues = new Float32Array(paramIds.map((id) => (
          id.includes('Eye') && !id.includes('Ball') || id === 'ParamCheek' || id === 'ParamBreath' ? 0 : -30
        )))
        const maximumValues = new Float32Array(paramIds.map((id) => (
          id.includes('Eye') && !id.includes('Ball') || id === 'ParamCheek' || id === 'ParamBreath' ? 1 : 30
        )))
        lastModel = {
          canvasinfo: { CanvasWidth: 256, CanvasHeight: 256, CentralPosX: 128, CentralPosY: 128, PixelsPerUnit: 128 },
          parameters: {
            count: paramIds.length,
            ids: paramIds,
            values: new Float32Array(defaultValues),
            defaultValues,
            minimumValues,
            maximumValues
          },
          drawables: {
            count: 1,
            ids: ['Body'],
            constantFlags: new Uint8Array([0]),
            dynamicFlags: new Uint8Array([1]),
            textureIndices: new Int32Array([0]),
            renderOrders: new Int32Array([0]),
            opacities: new Float32Array([1]),
            maskCounts: new Int32Array([0]),
            masks: [new Int32Array([])],
            vertexPositions: [new Float32Array([-0.5, 0.8, 0.5, 0.8, 0.5, -0.9, -0.5, -0.9])],
            vertexUvs: [new Float32Array([0, 0, 1, 0, 1, 1, 0, 1])],
            indices: [new Uint16Array([0, 1, 2, 0, 2, 3])]
          },
          update() {},
          release() {}
        }
        return lastModel
      }
    }
  }

  const fixtures = {
    'file:///dyn/M.model3.json': {
      Version: 4,
      FileReferences: { Moc: 'M.moc3', Textures: ['t0.png'], Physics: 'M.physics3.json' }
    },
    'file:///dyn/M.physics3.json': {
      Version: 3,
      Meta: { Fps: 60, EffectiveForces: { Gravity: { X: 0, Y: -1 }, Wind: { X: 0, Y: 0 } } },
      PhysicsSettings: [{
        Id: 'Hair',
        Input: [{ Source: { Target: 'Parameter', Id: 'ParamAngleX' }, Weight: 100, Type: 'X', Reflect: false }],
        Output: [{ Destination: { Target: 'Parameter', Id: 'ParamHairFront' }, VertexIndex: 1, Scale: 6, Weight: 100, Type: 'Angle', Reflect: false }],
        Vertices: [
          { Position: { X: 0, Y: 0 }, Mobility: 1, Delay: 0.7, Acceleration: 1.4 },
          { Position: { X: 0, Y: -10 }, Mobility: 1, Delay: 0.7, Acceleration: 1.4 }
        ]
      }]
    }
  }

  const stage = createLive2DCubismStage({
    canvas,
    getCubismCore: () => core,
    fetchJson: async (url) => fixtures[url],
    fetchArrayBuffer: async () => new Uint8Array([1, 2, 3, 4]).buffer,
    loadImage: async () => ({ width: 128, height: 128 }),
    scheduleFrame: () => 1,
    cancelScheduledFrame: () => {}
  })

  await stage.load({ defaultAction: 'idle', model: { modelJsonUrl: 'file:///dyn/M.model3.json', baseUrl: 'file:///dyn/' } })
  const p = (id) => lastModel.parameters.values[paramIds.indexOf(id)]
  assert.equal(stage.getState().runtimeOptions.autonomousMicroLife, true)
  assert.equal(stage.getInspectorState().runtimeOptions.autonomousMicroLife, true)

  const t0 = Date.now()

  // 1. Autonomous idle micro-life produces smooth head tilt variation and toggles cleanly off
  stage.renderNow(t0 + 1200)
  const microA = p('ParamAngleZ')
  stage.renderNow(t0 + 2600)
  const microB = p('ParamAngleZ')
  assert.notEqual(microA, microB, 'autonomousMicroLife should vary idle ParamAngleZ smoothly')
  assert.ok(Math.abs(microA) > 0.1 || Math.abs(microB) > 0.1)

  const updatedOpts = stage.setRuntimeOptions({ autonomousMicroLife: false })
  assert.equal(updatedOpts.autonomousMicroLife, false)
  assert.equal(stage.getInspectorState().runtimeOptions.autonomousMicroLife, false)
  stage.renderNow(t0 + 2800)
  assert.equal(p('ParamAngleZ'), 0, 'disabling autonomousMicroLife stops idle micro-tilt')
  assert.equal(p('ParamEyeBallX'), 0, 'disabling autonomousMicroLife stops idle micro-saccades')

  // 2. Drag dangle: tilt opposite velocityX (clamped ±18 deg) + ~4% vertical elongation + hair deflection
  stage.setMotionState({ dragging: true, velocityX: 240 })
  for (let i = 1; i <= 15; i += 1) stage.renderNow(t0 + 2800 + i * 16)
  const dragTf = stageTransforms.at(-1)
  const dragDeg = (dragTf[3] * 180) / Math.PI
  assert.ok(dragDeg < -8 && dragDeg >= -18.01, `dragging right tilts negative within ±18°, got ${dragDeg}`)
  assert.ok(dragTf[1] > 1.02 && dragTf[1] <= 1.045, `dragging elongates Y ~+4%, got ${dragTf[1]}`)
  assert.ok(Math.abs(p('ParamHairFront')) > 0.2, 'dragging injects velocity into hair physics')
  stage.setMotionState({ dragging: false, velocityX: 0 })
  stage.renderNow(t0 + 4200)

  // 3. Landing squash-stretch spring: height compresses ~-14% and width widens ~+10%, then settles to 1.0
  stage.setMotionState({ landingImpact: 1 })
  let minSy = 1
  let maxSx = 1
  for (let i = 1; i <= 12; i += 1) {
    stage.renderNow(t0 + 4200 + i * 16)
    const tf = stageTransforms.at(-1)
    minSy = Math.min(minSy, tf[1])
    maxSx = Math.max(maxSx, tf[0])
    assert.ok(Math.abs(tf[2] - (-0.9 * 128)) < 1e-3, 'squash-stretch anchors near bottom of model bounds')
  }
  assert.ok(minSy < 0.90 && minSy >= 0.85, `expected landing compression near 0.86, got ${minSy}`)
  assert.ok(maxSx > 1.07 && maxSx <= 1.11, `expected landing width expansion near 1.10, got ${maxSx}`)
  stage.renderNow(t0 + 6200)
  const settledTf = stageTransforms.at(-1)
  assert.ok(Math.abs(settledTf[0] - 1) < 1e-3 && Math.abs(settledTf[1] - 1) < 1e-3, 'spring settles back to (1, 1)')

  // 4. Locomotion velocity physics
  stage.setMotionState({ moving: true, velocityX: 200 })
  for (let i = 1; i <= 15; i += 1) stage.renderNow(t0 + 6200 + i * 16)
  const moveHair = p('ParamHairFront')
  assert.ok(Math.abs(moveHair) > 0.2, `moving velocity must drive hair physics, got ${moveHair}`)
  assert.ok(p('ParamBodyAngleX') > 1, 'moving right leans ParamBodyAngleX forward')
  stage.setMotionState({ moving: false, velocityX: 0 })

  // 5. Petting elevates ParamEyeLSmile/ParamEyeRSmile/ParamCheek, decays when unrefreshed, respects overrides
  stage.setMotionState({ petting: 1 })
  stage.renderNow(t0 + 6500)
  stage.renderNow(t0 + 6600)
  assert.ok(p('ParamEyeLSmile') > 0.5 && p('ParamEyeRSmile') > 0.5, 'petting raises eye smile parameters')
  assert.ok(p('ParamCheek') > 0.5, 'petting raises ParamCheek')

  stage.setParameterOverride('ParamCheek', 0.12)
  stage.renderNow(t0 + 6650)
  assert.ok(Math.abs(p('ParamCheek') - 0.12) < 1e-5, 'parameterOverride stays authoritative over petting')
  stage.clearParameterOverrides()

  stage.renderNow(t0 + 8600)
  assert.ok(p('ParamEyeLSmile') < 0.05 && p('ParamCheek') < 0.05, 'petting smoothly decays when not refreshed')

  stage.dispose()
})

test('Live2DCubismStage supports motionState.dizzy spiral hold/decay, airborne stretch, organic sigh/tilt cadence, and debugOverlay WebGL2/Canvas2D lifecycle', async () => {
  const glCalls = []
  const listeners = new Map()
  const stageTransforms = []
  let programSeq = 0
  let bufferSeq = 0
  let deletedPrograms = 0
  let deletedBuffers = 0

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
    UNPACK_FLIP_Y_WEBGL: 0x9240,
    ARRAY_BUFFER: 0x8892,
    ELEMENT_ARRAY_BUFFER: 0x8893,
    DYNAMIC_DRAW: 0x88e8,
    FLOAT: 0x1406,
    UNSIGNED_SHORT: 0x1403,
    LINES: 0x0001,
    TRIANGLES: 0x0004,
    COLOR_BUFFER_BIT: 0x4000,
    STENCIL_BUFFER_BIT: 0x0400,
    BLEND: 0x0be2,
    CULL_FACE: 0x0b44,
    CW: 0x0900,
    CCW: 0x0901,
    BACK: 0x0405,
    STENCIL_TEST: 0x0b90,
    SRC_ALPHA: 0x0302,
    ONE_MINUS_SRC_ALPHA: 0x0303,
    ONE: 1,
    DST_COLOR: 0x0306,
    getError: () => 0,
    isContextLost: () => false,
    createShader: () => ({}),
    shaderSource: () => {},
    compileShader: () => {},
    getShaderParameter: () => true,
    deleteShader: () => {},
    createProgram: () => ({ id: ++programSeq }),
    attachShader: () => {},
    linkProgram: () => {},
    getProgramParameter: () => true,
    deleteProgram: (p) => {
      deletedPrograms += 1
      glCalls.push(['deleteProgram', p?.id])
    },
    getAttribLocation: () => 0,
    getUniformLocation: (_p, name) => ({ name }),
    createBuffer: () => ({ id: ++bufferSeq }),
    deleteBuffer: (b) => {
      deletedBuffers += 1
      glCalls.push(['deleteBuffer', b?.id])
    },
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
    frontFace: () => {},
    cullFace: () => {},
    colorMask: () => {},
    stencilFunc: () => {},
    stencilOp: () => {},
    blendFuncSeparate: () => {},
    useProgram: (p) => glCalls.push(['useProgram', p?.id]),
    uniform1f: () => {},
    uniform2f: (loc, x, y) => glCalls.push(['uniform2f', loc?.name, x, y]),
    uniform4f: (loc, x, y, z, w) => {
      glCalls.push(['uniform4f', loc?.name, x, y, z, w])
      if (loc?.name === 'u_stageTransform') stageTransforms.push([x, y, z, w])
    },
    activeTexture: () => {},
    bindBuffer: () => {},
    bufferData: () => {},
    enableVertexAttribArray: () => {},
    disableVertexAttribArray: () => {},
    vertexAttribPointer: () => {},
    drawElements: () => glCalls.push(['drawElements']),
    drawArrays: (mode, first, count) => glCalls.push(['drawArrays', mode, first, count])
  }

  const canvasGl = {
    width: 256,
    height: 256,
    style: {},
    getContext: (type) => (type === 'webgl2' ? gl : null),
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 256, height: 256 }),
    addEventListener: (name, cb) => {
      if (!listeners.has(name)) listeners.set(name, new Set())
      listeners.get(name).add(cb)
    },
    removeEventListener: (name, cb) => {
      listeners.get(name)?.delete(cb)
    }
  }

  const paramIds = [
    'ParamAngleX',
    'ParamAngleY',
    'ParamAngleZ',
    'ParamEyeLOpen',
    'ParamEyeROpen',
    'ParamEyeBallX',
    'ParamEyeBallY',
    'ParamBodyAngleX',
    'ParamBodyAngleY',
    'ParamBodyAngleZ',
    'ParamHairFront',
    'ParamBreath'
  ]
  let lastModel = null
  const core = {
    Version: { csmGetVersion: () => 5 },
    Moc: { fromArrayBuffer: () => ({ release() {} }) },
    Model: {
      fromMoc: () => {
        const defaultValues = new Float32Array(paramIds.length)
        defaultValues[3] = 1
        defaultValues[4] = 1
        const minimumValues = new Float32Array(paramIds.map((id) => (
          id.includes('Eye') && !id.includes('Ball') || id === 'ParamBreath' ? 0 : -30
        )))
        const maximumValues = new Float32Array(paramIds.map((id) => (
          id.includes('Eye') && !id.includes('Ball') || id === 'ParamBreath' ? 1 : 30
        )))
        lastModel = {
          canvasinfo: { CanvasWidth: 256, CanvasHeight: 256, CentralPosX: 128, CentralPosY: 128, PixelsPerUnit: 128 },
          parameters: {
            count: paramIds.length,
            ids: paramIds,
            values: new Float32Array(defaultValues),
            defaultValues,
            minimumValues,
            maximumValues
          },
          drawables: {
            count: 1,
            ids: ['HitAreaHead'],
            constantFlags: new Uint8Array([0]),
            dynamicFlags: new Uint8Array([1]),
            textureIndices: new Int32Array([0]),
            renderOrders: new Int32Array([0]),
            opacities: new Float32Array([1]),
            maskCounts: new Int32Array([0]),
            masks: [new Int32Array([])],
            vertexPositions: [new Float32Array([-0.4, 0.8, 0.4, 0.8, 0.4, -0.8, -0.4, -0.8])],
            vertexUvs: [new Float32Array([0, 0, 1, 0, 1, 1, 0, 1])],
            indices: [new Uint16Array([0, 1, 2, 0, 2, 3])]
          },
          update() {},
          release() {}
        }
        return lastModel
      }
    }
  }

  const fixtures = {
    'file:///w20/M.model3.json': {
      Version: 4,
      FileReferences: { Moc: 'M.moc3', Textures: ['t0.png'], Physics: 'M.physics3.json' },
      HitAreas: [{ Id: 'HitAreaHead', Name: 'Head' }]
    },
    'file:///w20/M.physics3.json': {
      Version: 3,
      Meta: { Fps: 60, EffectiveForces: { Gravity: { X: 0, Y: -1 }, Wind: { X: 0, Y: 0 } } },
      PhysicsSettings: [{
        Id: 'Hair',
        Input: [{ Source: { Target: 'Parameter', Id: 'ParamAngleX' }, Weight: 100, Type: 'X', Reflect: false }],
        Output: [{ Destination: { Target: 'Parameter', Id: 'ParamHairFront' }, VertexIndex: 1, Scale: 6, Weight: 100, Type: 'Angle', Reflect: false }],
        Vertices: [
          { Position: { X: 0, Y: 0 }, Mobility: 1, Delay: 0.7, Acceleration: 1.4 },
          { Position: { X: 0, Y: -10 }, Mobility: 1, Delay: 0.7, Acceleration: 1.4 }
        ]
      }]
    }
  }

  const stage = createLive2DCubismStage({
    canvas: canvasGl,
    getCubismCore: () => core,
    fetchJson: async (url) => fixtures[url],
    fetchArrayBuffer: async () => new Uint8Array([1, 2, 3, 4]).buffer,
    loadImage: async () => ({ width: 128, height: 128 }),
    scheduleFrame: () => 1,
    cancelScheduledFrame: () => {}
  })

  await stage.load({ defaultAction: 'idle', model: { modelJsonUrl: 'file:///w20/M.model3.json', baseUrl: 'file:///w20/' } })
  const p = (id) => lastModel.parameters.values[paramIds.indexOf(id)]

  // debugOverlay defaults to false and stays non-enumerable until explicitly set
  assert.equal(stage.getState().runtimeOptions.debugOverlay, false)
  assert.equal(Object.keys(stage.getState().runtimeOptions).includes('debugOverlay'), false)
  assert.equal(glCalls.some((c) => c[0] === 'drawArrays'), false)

  // Enable debugOverlay -> renders bounds, crosshair, and HitArea boxes via gl.LINES
  const optsAfterDebug = stage.setRuntimeOptions({ debugOverlay: true })
  assert.equal(optsAfterDebug.debugOverlay, true)
  assert.equal(Object.keys(optsAfterDebug).includes('debugOverlay'), true)
  glCalls.length = 0
  const baseTs = Date.now()
  stage.renderNow(baseTs + 16)
  const lineDraws = glCalls.filter((c) => c[0] === 'drawArrays' && c[1] === gl.LINES)
  assert.equal(lineDraws.length, 3, 'debugOverlay draws bounds, anchor crosshair, and HitArea boxes')
  assert.equal(gl.getError(), 0)

  // Context lost deletes debugProgram/debugBuf; restore rebuilds them cleanly
  for (const cb of listeners.get('webglcontextlost') || []) cb({ preventDefault: () => {} })
  assert.ok(deletedPrograms >= 1 && deletedBuffers >= 1)
  const programsBeforeRestore = programSeq
  for (const cb of listeners.get('webglcontextrestored') || []) cb()
  assert.equal(programSeq, programsBeforeRestore + 2, 'restores both primary and debug shader programs when debugOverlay active')
  glCalls.length = 0
  stage.renderNow(baseTs + 32)
  assert.ok(glCalls.some((c) => c[0] === 'drawArrays' && c[1] === gl.LINES))

  // Organic deep-sigh breath boost around ~6.4s (re-anchor idle clock with zero async delay, scan [5700..6950] closest to 6400 where base sin <= 0.4)
  stage.setAction('idle', { fadeInMs: 0 })
  const sighBaseTs = Date.now()
  let sighOffsetMs = 6400
  let bestDist = Infinity
  for (let ms = 5700; ms <= 6950; ms += 25) {
    if (Math.sin(((sighBaseTs + ms) / 1000) * 1.9) <= 0.4) {
      const dist = Math.abs(ms - 6400)
      if (dist < bestDist) {
        bestDist = dist
        sighOffsetMs = ms
      }
    }
  }
  const sighCheckTs = sighBaseTs + sighOffsetMs
  stage.renderNow(sighCheckTs)
  const sighBreath = p('ParamBreath')
  const baseBreath = 0.5 + 0.5 * Math.sin((sighCheckTs / 1000) * 1.9)
  assert.ok(sighBreath > baseBreath + 0.1, `organic idle sigh should boost ParamBreath (${sighBreath} > ${baseBreath})`)

  // Airborne velocity stretch & physics drag
  const postSighTs = Math.max(sighCheckTs + 50, sighBaseTs + 7000)
  stage.setMotionState({ airborne: true, velocityY: -1800 })
  stage.renderNow(postSighTs)
  const airTf = stageTransforms.at(-1)
  assert.ok(Math.abs(airTf[1] - 1.08) < 1e-4, `airborne upward velY=-1800 stretches Y to 1.08, got ${airTf[1]}`)
  assert.ok(Math.abs(airTf[0] * airTf[1] - 1) < 1e-4, 'airborne stretch preserves area (scaleX * scaleY = 1)')
  stage.setMotionState({ airborne: false, velocityY: 0 })

  // Dizzy spiral: holds ~1800ms, modulates head + eyeball + physics, respects overrides, then decays exponentially
  stage.setRuntimeOptions({ debugOverlay: false, autonomousMicroLife: false, lookAtEnabled: false })
  stage.setMotionState({ dizzy: 1 })
  stage.renderNow(postSighTs + 150)
  stage.renderNow(postSighTs + 950) // still within 1800ms hold
  const dizzyAngleMag = Math.abs(p('ParamAngleX')) + Math.abs(p('ParamAngleY')) + Math.abs(p('ParamAngleZ'))
  const dizzyEyeMag = Math.hypot(p('ParamEyeBallX'), p('ParamEyeBallY'))
  assert.ok(dizzyAngleMag > 5, `dizzy hold drives spiral head angles, got ${dizzyAngleMag}`)
  assert.ok(dizzyEyeMag > 0.5, `dizzy hold orbits eyeballs, got ${dizzyEyeMag}`)
  assert.ok(Math.abs(p('ParamHairFront')) > 0.1, 'dizzy injects physics whip')

  stage.setParameterOverride('ParamAngleX', 4.5)
  stage.renderNow(postSighTs + 1050)
  assert.equal(p('ParamAngleX'), 4.5, 'parameterOverrides take precedence over dizzy spiral')
  stage.clearParameterOverrides()

  // Advance past 1800ms hold and verify exponential decay ~exp(-dtSec * 1.1)
  stage.renderNow(postSighTs + 2150)
  stage.renderNow(postSighTs + 5050)
  const decayedMag = Math.hypot(p('ParamEyeBallX'), p('ParamEyeBallY'))
  assert.ok(decayedMag < 0.08, `dizzy eyeball orbit decays exponentially after hold, got ${decayedMag}`)

  const deletedProgramsBeforeDispose = deletedPrograms
  stage.dispose()
  assert.equal(deletedPrograms, deletedProgramsBeforeDispose + 2, 'dispose deletes both primary and debug shader programs')

  // Canvas2D debugOverlay fallback check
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
  const stage2d = createLive2DCubismStage({
    canvas: canvas2d,
    getCubismCore: () => core,
    fetchJson: async (url) => fixtures[url],
    fetchArrayBuffer: async () => new Uint8Array([1, 2, 3, 4]).buffer,
    loadImage: async () => ({ width: 128, height: 128 }),
    scheduleFrame: () => 1,
    cancelScheduledFrame: () => {}
  })
  await stage2d.load({ defaultAction: 'idle', model: { modelJsonUrl: 'file:///w20/M.model3.json', baseUrl: 'file:///w20/' } })
  stage2d.setRuntimeOptions({ debugOverlay: true })
  stage2d.renderNow(Date.now())
  assert.ok(c2dOps.some((op) => op[0] === 'strokeRect'), 'Canvas2D debugOverlay draws stage bounds and HitArea boxes')
  assert.ok(c2dOps.some((op) => op[0] === 'setLineDash' && Array.isArray(op[1]) && op[1].length > 0), 'Canvas2D debugOverlay uses dashed lines for HitAreas')
  stage2d.dispose()
})

test('Live2DCubismStage supports overlayActions, physicsTuning, hierarchical gaze, posture/edgeSide/moodEnergy, and physics debugOverlay vectors', async () => {
  const glCalls = []
  let programCount = 0
  const stageTransforms = []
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
    UNPACK_FLIP_Y_WEBGL: 0x9240,
    ARRAY_BUFFER: 0x8892,
    ELEMENT_ARRAY_BUFFER: 0x8893,
    DYNAMIC_DRAW: 0x88e8,
    FLOAT: 0x1406,
    UNSIGNED_SHORT: 0x1403,
    LINES: 0x0001,
    TRIANGLES: 0x0004,
    COLOR_BUFFER_BIT: 0x4000,
    STENCIL_BUFFER_BIT: 0x0400,
    BLEND: 0x0be2,
    CULL_FACE: 0x0b44,
    CW: 0x0900,
    CCW: 0x0901,
    BACK: 0x0405,
    STENCIL_TEST: 0x0b90,
    SRC_ALPHA: 0x0302,
    ONE_MINUS_SRC_ALPHA: 0x0303,
    ONE: 1,
    DST_COLOR: 0x0306,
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
    frontFace: () => {},
    cullFace: () => {},
    colorMask: () => {},
    stencilFunc: () => {},
    stencilOp: () => {},
    blendFuncSeparate: () => {},
    useProgram: () => {},
    uniform1f: () => {},
    uniform2f: () => {},
    uniform4f: (loc, x, y, z, w) => {
      glCalls.push(['uniform4f', loc?.name, x, y, z, w])
      if (loc?.name === 'u_stageTransform') stageTransforms.push([x, y, z, w])
    },
    activeTexture: () => {},
    bindBuffer: () => {},
    bufferData: () => {},
    enableVertexAttribArray: () => {},
    disableVertexAttribArray: () => {},
    vertexAttribPointer: () => {},
    drawElements: () => {},
    drawArrays: (mode, first, count) => glCalls.push(['drawArrays', mode, first, count])
  }

  const canvasGl = {
    width: 256,
    height: 256,
    style: {},
    getContext: (type) => (type === 'webgl2' ? gl : null),
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 256, height: 256 })
  }

  const paramIds = [
    'ParamAngleX',
    'ParamAngleY',
    'ParamAngleZ',
    'ParamEyeLOpen',
    'ParamEyeROpen',
    'ParamEyeBallX',
    'ParamEyeBallY',
    'ParamMouthOpenY',
    'ParamMouthForm',
    'ParamCheek',
    'ParamBodyAngleX',
    'ParamBodyAngleY',
    'ParamBodyAngleZ',
    'ParamHairFront',
    'ParamBreath'
  ]
  let lastModel = null
  const core = {
    Version: { csmGetVersion: () => 5 },
    Moc: { fromArrayBuffer: () => ({ release() {} }) },
    Model: {
      fromMoc: () => {
        const defaultValues = new Float32Array(paramIds.length)
        defaultValues[3] = 1
        defaultValues[4] = 1
        const minimumValues = new Float32Array(paramIds.map((id) => (
          id.includes('Eye') && !id.includes('Ball') || id.includes('MouthOpen') || id === 'ParamCheek' || id === 'ParamBreath' ? 0 : -30
        )))
        const maximumValues = new Float32Array(paramIds.map((id) => (
          id.includes('Eye') && !id.includes('Ball') || id.includes('MouthOpen') || id === 'ParamCheek' || id === 'ParamBreath' ? 1 : 30
        )))
        lastModel = {
          canvasinfo: { CanvasWidth: 256, CanvasHeight: 256, CentralPosX: 128, CentralPosY: 128, PixelsPerUnit: 128 },
          parameters: {
            count: paramIds.length,
            ids: paramIds,
            values: new Float32Array(defaultValues),
            defaultValues,
            minimumValues,
            maximumValues
          },
          drawables: {
            count: 1,
            ids: ['HitAreaHead'],
            constantFlags: new Uint8Array([0]),
            dynamicFlags: new Uint8Array([1]),
            textureIndices: new Int32Array([0]),
            renderOrders: new Int32Array([0]),
            opacities: new Float32Array([1]),
            maskCounts: new Int32Array([0]),
            masks: [new Int32Array([])],
            vertexPositions: [new Float32Array([-0.4, 0.8, 0.4, 0.8, 0.4, -0.8, -0.4, -0.8])],
            vertexUvs: [new Float32Array([0, 0, 1, 0, 1, 1, 0, 1])],
            indices: [new Uint16Array([0, 1, 2, 0, 2, 3])]
          },
          update() {},
          release() {}
        }
        return lastModel
      }
    }
  }

  const fixtures = {
    'file:///w21/M.model3.json': {
      Version: 4,
      FileReferences: {
        Moc: 'M.moc3',
        Textures: ['t0.png'],
        Physics: 'M.physics3.json',
        Motions: {
          Idle: [{ File: 'motions/idle.motion3.json' }],
          Wave: [{ File: 'motions/wave.motion3.json' }]
        }
      },
      HitAreas: [{ Id: 'HitAreaHead', Name: 'Head' }]
    },
    'file:///w21/motions/idle.motion3.json': {
      Version: 3,
      Meta: { Duration: 2.0, Loop: true, FadeInTime: 0 },
      Curves: [{ Target: 'Parameter', Id: 'ParamBodyAngleX', Segments: [0, 0, 0, 2.0, 0] }]
    },
    'file:///w21/motions/wave.motion3.json': {
      Version: 3,
      Meta: { Duration: 0.6, Loop: false, FadeInTime: 0 },
      Curves: [
        { Target: 'Parameter', Id: 'ParamAngleZ', Segments: [0, 10, 0, 0.6, 10] },
        { Target: 'Parameter', Id: 'ParamMouthForm', Segments: [0, 0.8, 0, 0.6, 0.8] }
      ]
    },
    'file:///w21/M.physics3.json': {
      Version: 3,
      Meta: { Fps: 60, EffectiveForces: { Gravity: { X: 0, Y: -1 }, Wind: { X: 0, Y: 0 } } },
      PhysicsSettings: [{
        Id: 'Hair',
        Input: [{ Source: { Target: 'Parameter', Id: 'ParamAngleX' }, Weight: 100, Type: 'X', Reflect: false }],
        Output: [{ Destination: { Target: 'Parameter', Id: 'ParamHairFront' }, VertexIndex: 1, Scale: 8, Weight: 100, Type: 'Angle', Reflect: false }],
        Vertices: [
          { Position: { X: 0, Y: 0 }, Mobility: 1, Delay: 0.8, Acceleration: 1.4 },
          { Position: { X: 0, Y: -10 }, Mobility: 1, Delay: 0.8, Acceleration: 1.4 }
        ]
      }]
    }
  }

  const stage = createLive2DCubismStage({
    canvas: canvasGl,
    getCubismCore: () => core,
    fetchJson: async (url) => fixtures[url],
    fetchArrayBuffer: async () => new Uint8Array([1, 2, 3, 4]).buffer,
    loadImage: async () => ({ width: 128, height: 128 }),
    scheduleFrame: () => 1,
    cancelScheduledFrame: () => {}
  })

  await stage.load({ defaultAction: 'Idle', model: { modelJsonUrl: 'file:///w21/M.model3.json', baseUrl: 'file:///w21/' } })
  const p = (id) => lastModel.parameters.values[paramIds.indexOf(id)]
  assert.equal(programCount, 1, 'lazy debugOverlay leaves program count at 1')

  // 1. Hierarchical gaze (eye > head > body when advancing rawDtMs > 0)
  // Note: Idle in fixture drives ParamBodyAngleX=0 so test on non-driven action 'None' or check ParamAngleX vs ParamEyeBallX
  stage.setAction('None', { fadeInMs: 0 })
  stage.setRuntimeOptions({ autonomousMicroLife: false, autoBlink: false })
  const t0 = Date.now()
  stage.renderNow(t0)
  stage.setLookAt(1, 0)
  stage.renderNow(t0 + 25)
  const eyeNorm = p('ParamEyeBallX')
  const headNorm = p('ParamAngleX') / 30
  const bodyNorm = p('ParamBodyAngleX') / 7.5
  assert.ok(eyeNorm > headNorm && headNorm > bodyNorm && bodyNorm > 0, `expected Cubism hierarchical gaze eye(${eyeNorm}) > head(${headNorm}) > body(${bodyNorm}) > 0`)

  // 2. Symmetrical setOverlayAction (Wave .motion3 + paramMask + fade + auto-expire + clearOverlayAction)
  stage.setLookAt(0, 0)
  stage.renderNow(t0 + 800)
  const tOv = Date.now()
  assert.equal(stage.setOverlayAction('Wave', { weight: 1, blendMode: 'additive', fadeInMs: 100, fadeOutMs: 100, paramMask: ['ParamAngleZ'] }), true)
  stage.renderNow(tOv + 50)
  assert.equal(stage.getInspectorState().overlayActions.length, 1)
  assert.ok(Math.abs(p('ParamAngleZ') - 5) < 0.5, `Wave additive paramMask mid-fadeIn expected ~5, got ${p('ParamAngleZ')}`)
  assert.equal(p('ParamMouthForm'), 0, 'ParamMouthForm excluded by paramMask stays 0')

  stage.setParameterOverride('ParamAngleZ', -3)
  stage.renderNow(tOv + 200)
  assert.equal(p('ParamAngleZ'), -3, 'explicit parameterOverrides win over overlay action')
  stage.clearParameterOverrides()

  stage.renderNow(tOv + 700)
  assert.equal(stage.getState().overlayActions.length, 0, 'non-looping Wave overlay expires past 0.6s duration')

  // Procedural fallback overlay ('nod') + clearOverlayAction
  assert.equal(stage.setOverlayAction('nod', { weight: 0.8, fadeInMs: 0 }), true)
  stage.renderNow(tOv + 900)
  assert.equal(stage.getState().overlayActions.length, 1)
  assert.equal(stage.clearOverlayAction('nod'), true)
  assert.equal(stage.getState().overlayActions.length, 0)

  // 3. PhysicsTuning clamping, finite zero-gravity stability, wind deflection & debugOverlay physics vectors
  const clampedTuning = stage.setPhysicsTuning({ stiffnessScale: 10, dampingScale: 0.01, gravityScale: 0, windStrength: 1.8 })
  assert.deepEqual(clampedTuning, { stiffnessScale: 3, dampingScale: 0.25, gravityScale: 0, windStrength: 1.8 })
  for (let i = 1; i <= 20; i += 1) {
    stage.renderNow(tOv + 1000 + i * 16)
  }
  assert.ok(p('ParamHairFront') > 0.5 && Number.isFinite(p('ParamHairFront')), `windStrength=1.8 should deflect ParamHairFront positively, got ${p('ParamHairFront')}`)

  stage.setRuntimeOptions({ debugOverlay: true })
  glCalls.length = 0
  stage.renderNow(tOv + 1350)
  assert.equal(programCount, 2)
  assert.ok(glCalls.some((c) => c[0] === 'uniform4f' && c[1] === 'u_color' && Math.abs(c[2] - 0.88) < 1e-3 && Math.abs(c[4] - 0.95) < 1e-3), 'debugOverlay draws magenta physics sway vector when hair physics deflects')

  stage.resetPhysicsTuning()
  assert.deepEqual(stage.getInspectorState().physicsTuning, { stiffnessScale: 1, dampingScale: 1, gravityScale: 1, windStrength: 0 })

  // 4. Posture (sitting, sleeping, peeking), edgeSide, moodEnergy + parameterOverrides precedence
  stage.setRuntimeOptions({ debugOverlay: false })
  stage.setMotionState({ posture: 'sitting' })
  stage.renderNow(tOv + 1400)
  assert.ok(Math.abs(stageTransforms.at(-1)[1] - 0.96) < 1e-4, 'sitting applies 0.96 vertical settle')

  stage.setMotionState({ posture: 'sleeping' })
  stage.renderNow(tOv + 1450)
  assert.ok(Math.abs(p('ParamEyeLOpen') - 0.08) < 1e-5)
  assert.ok(Math.abs(p('ParamEyeROpen') - 0.08) < 1e-5)
  assert.ok(p('ParamAngleY') < -5)
  stage.setParameterOverride('ParamEyeLOpen', 0.85)
  stage.renderNow(tOv + 1500)
  assert.ok(Math.abs(p('ParamEyeLOpen') - 0.85) < 1e-5, 'parameterOverrides win over sleeping eye closure')
  stage.clearParameterOverrides()

  stage.setMotionState({ posture: 'peeking', edgeSide: 'left', moodEnergy: 1 })
  stage.renderNow(tOv + 1550)
  assert.ok(p('ParamAngleZ') > 3 && p('ParamMouthForm') > 0.2 && p('ParamCheek') > 0.3)
  assert.equal(stage.getInspectorState().motionState.posture, 'peeking')
  assert.equal(stage.getInspectorState().motionState.edgeSide, 'left')
  assert.equal(stage.getInspectorState().motionState.moodEnergy, 1)

  // Dispose clears overlays, physicsTuning, and extended motionState
  stage.dispose()
  assert.deepEqual(stage.getState().overlayActions, [])
  assert.deepEqual(stage.getState().physicsTuning, { stiffnessScale: 1, dampingScale: 1, gravityScale: 1, windStrength: 0 })
  assert.equal(stage.getState().motionState.posture, 'standing')
  assert.equal(stage.getState().motionState.edgeSide, '')
  assert.equal(stage.getState().motionState.moodEnergy, 0)
})

test('Live2DCubismStage Wave 22: motionFadeMap FadeInTime, hitAreaMotionMap, playVisemeTimeline, inspector parameters, and scratchVerts reuse', async () => {
  const { core, lifecycle } = createMockCubismCoreStub()
  const canvas = createWebGl2MockCanvas()
  const stage = createLive2DCubismStage({
    canvas,
    getCubismCore: () => core,
    loadImage: async () => ({ width: 64, height: 64 }),
    fetchArrayBuffer: async () => new ArrayBuffer(16),
    fetchJson: async (url) => {
      if (url.endsWith('.model3.json')) {
        return {
          Version: 4,
          FileReferences: {
            Moc: 'model.moc3',
            Textures: ['tex0.png'],
            DisplayInfo: 'model.cdi3.json',
            Motions: {
              Idle: [{ File: 'idle.motion3.json', FadeInTime: 0.5, FadeOutTime: 0.4 }],
              TapHead: [{ File: 'tap_head.motion3.json', FadeInTime: 0.25, FadeOutTime: 0.25 }]
            }
          },
          HitAreas: [
            { Id: 'HitAreaHead', Name: 'Head' },
            { Id: 'HitAreaBody', Name: 'Body' }
          ]
        }
      }
      if (url.endsWith('.cdi3.json')) {
        return { Parameters: [{ Id: 'ParamAngleX', Name: 'Head X' }] }
      }
      if (url.endsWith('idle.motion3.json')) {
        return { Meta: { Duration: 2.0, Loop: true }, Curves: [{ Target: 'Parameter', Id: 'ParamAngleX', Segments: [0, 0, 0, 2, 0] }] }
      }
      if (url.endsWith('tap_head.motion3.json')) {
        return { Meta: { Duration: 1.0, Loop: false }, Curves: [{ Target: 'Parameter', Id: 'ParamAngleX', Segments: [0, 20, 0, 1, 20] }] }
      }
      return {}
    },
    scheduleFrame: () => 1,
    cancelScheduledFrame: () => {}
  })

  await stage.load({
    defaultAction: 'Idle',
    model: {
      modelJsonUrl: 'file:///pack/model.model3.json',
      baseUrl: 'file:///pack/',
      hitAreaMotionMap: { Head: 'TapHead' }
    }
  })

  const headHit = stage.hitTest(128, 76, { notify: false })
  assert.equal(headHit.hit, true)
  assert.equal(headHit.areaId, 'Head')
  assert.equal(headHit.matchedMotionGroup, 'TapHead')

  const inspector = stage.getInspectorState()
  assert.ok(Array.isArray(inspector.parameters) && inspector.parameters.length > 0)
  const angleXParam = inspector.parameters.find((p) => p.id === 'ParamAngleX')
  assert.equal(angleXParam.label, 'Head X')

  // TapHead FadeInTime=0.25s crossfade keeps mid-fade angle strictly between 0 and 20
  stage.setAction('TapHead')
  const tStart = Date.now()
  stage.renderNow(tStart + 125)
  const midAngle = lifecycle.lastModel.parameters.values[0]
  assert.ok(midAngle > 0 && midAngle < 20, `expected crossfade angle between 0 and 20, got ${midAngle}`)

  // playVisemeTimeline drives mouth open & vowel form smoothly and setLipSync cancels timeline
  assert.equal(stage.playVisemeTimeline([
    { startMs: 0, endMs: 400, level: 0.9, vowel: 'i' },
    { startMs: 400, endMs: 800, level: 0.7, vowel: 'o' }
  ]), true)
  stage.renderNow(Date.now() + 80)
  const mouthOpenIdx = lifecycle.lastModel.parameters.ids.indexOf('ParamMouthOpenY')
  const mouthFormIdx = lifecycle.lastModel.parameters.ids.indexOf('ParamMouthForm')
  assert.ok(lifecycle.lastModel.parameters.values[mouthOpenIdx] > 0.1)
  assert.ok(lifecycle.lastModel.parameters.values[mouthFormIdx] > 0.1)
  assert.equal(stage.clearVisemeTimeline(), true)
  assert.equal(stage.getState().lipSync, 0)

  // Multiple renders do not leak/throw with scratchVerts reuse
  for (let i = 0; i < 6; i += 1) {
    assert.equal(stage.renderNow(tStart + 1000 + i * 20), true)
  }

  stage.dispose()
  assert.equal(lifecycle.mocReleased, 1)
})

test('Live2DCubismStage Wave 22 hardening: merges .model3.json FadeInTime into pre-populated motionUrls and decays viseme timeline smoothly', async () => {
  const { core, lifecycle } = createMockCubismCoreStub()
  const canvas = createWebGl2MockCanvas()
  const stage = createLive2DCubismStage({
    canvas,
    getCubismCore: () => core,
    loadImage: async () => ({ width: 64, height: 64 }),
    fetchArrayBuffer: async () => new ArrayBuffer(16),
    fetchJson: async (url) => {
      if (url.endsWith('.model3.json')) {
        return {
          Version: 4,
          FileReferences: {
            Moc: 'model.moc3',
            Textures: ['tex0.png'],
            Motions: {
              Idle: [{ File: 'idle.motion3.json', FadeInTime: 0.6, FadeOutTime: 0.6 }],
              TapHead: [{ File: 'tap_head.motion3.json', FadeInTime: 0.5, FadeOutTime: 0.4 }]
            }
          }
        }
      }
      if (url.endsWith('idle.motion3.json')) {
        return { Meta: { Duration: 2.0, Loop: true }, Curves: [{ Target: 'Parameter', Id: 'ParamAngleX', Segments: [0, 0, 0, 2, 0] }] }
      }
      if (url.endsWith('tap_head.motion3.json')) {
        return { Meta: { Duration: 1.0, Loop: false }, Curves: [{ Target: 'Parameter', Id: 'ParamAngleX', Segments: [0, 20, 0, 1, 20] }] }
      }
      return {}
    },
    scheduleFrame: () => 1,
    cancelScheduledFrame: () => {}
  })

  await stage.load({
    defaultAction: 'Idle',
    model: {
      modelJsonUrl: 'file:///pack/model.model3.json',
      baseUrl: 'file:///pack/',
      motionUrls: {
        Idle: ['file:///pack/idle.motion3.json'],
        TapHead: ['file:///pack/tap_head.motion3.json']
      }
    }
  })

  // Without merging fileRefs.Motions FadeInTime into motionUrls, TapHead would fall back to 200ms and be 100% done at +250ms.
  stage.setAction('TapHead')
  const tStart = Date.now()
  stage.renderNow(tStart + 250)
  const midAngle = lifecycle.lastModel.parameters.values[0]
  assert.ok(midAngle > 0 && midAngle < 20, `expected merged FadeInTime=500ms mid-fade angle between 0 and 20, got ${midAngle}`)

  // Viseme timeline uses O(1) cursor and decays smoothly past durationMs rather than hard-snapping to 0
  const baseTs = tStart + 1000
  assert.equal(stage.playVisemeTimeline([
    { startMs: 0, endMs: 200, level: 0.9, vowel: 'a' },
    { startMs: 200, endMs: 400, level: 0.85, vowel: 'o' }
  ], { startedTs: baseTs }), true)
  stage.renderNow(baseTs + 100)
  stage.renderNow(baseTs + 260)
  stage.renderNow(baseTs + 380)
  const activeLip = stage.getState().lipSync
  assert.ok(activeLip > 0.3, `expected active lipSync > 0.3, got ${activeLip}`)
  stage.renderNow(baseTs + 410) // 30ms frame crossing end of timeline
  const decayedLip = stage.getState().lipSync
  assert.ok(decayedLip > 0 && decayedLip < activeLip, `expected smooth end-of-speech decay, got ${decayedLip} vs ${activeLip}`)
  stage.renderNow(baseTs + 800)
  assert.equal(stage.getState().lipSync, 0)

  // Explicit clearVisemeTimeline zeroes immediately
  stage.playVisemeTimeline([{ startMs: 0, endMs: 500, level: 0.9, vowel: 'i' }], { startedTs: baseTs + 900 })
  stage.renderNow(baseTs + 980)
  assert.ok(stage.getState().lipSync > 0)
  stage.clearVisemeTimeline()
  assert.equal(stage.getState().lipSync, 0)

  stage.dispose()
  assert.equal(lifecycle.mocReleased, 1)
})

test('Wave 23: Cubism camera framing + hitTest inverse alignment, manual poseGroup fade, partOpacityOverrides, expressionIntensity, and triggerHitArea', async () => {
  const lifecycle = { mocReleased: 0 }
  const model = {
    canvasinfo: { CanvasWidth: 200, CanvasHeight: 200, CentralPosX: 100, CentralPosY: 100, PixelsPerUnit: 100 },
    parameters: {
      count: 2,
      ids: ['ParamAngleX', 'ParamMouthForm'],
      values: new Float32Array([0, 0]),
      defaultValues: new Float32Array([0, 0]),
      minimumValues: new Float32Array([-30, -1]),
      maximumValues: new Float32Array([30, 1])
    },
    parts: {
      count: 2,
      ids: ['PartArmA', 'PartArmB'],
      opacities: new Float32Array([1, 0])
    },
    drawables: {
      count: 1,
      ids: ['HitAreaHead'],
      textureIndices: [0],
      dynamicFlags: new Uint8Array([1]),
      constantFlags: new Uint8Array([0]),
      opacities: new Float32Array([1]),
      renderOrders: new Int32Array([0]),
      maskCounts: new Int32Array([0]),
      masks: [[]],
      vertexPositions: [new Float32Array([-0.4, -0.4, 0.4, -0.4, 0.4, 0.4, -0.4, 0.4])],
      vertexUvs: [new Float32Array([0, 0, 1, 0, 1, 1, 0, 1])],
      indices: [new Uint16Array([0, 1, 2, 0, 2, 3])],
      multiplyColors: new Float32Array([1, 1, 1, 1]),
      screenColors: new Float32Array([0, 0, 0, 0])
    },
    update: () => {},
    release: () => {}
  }
  const core = {
    Moc: { fromArrayBuffer: () => ({ release: () => { lifecycle.mocReleased += 1 } }) },
    Model: { fromMoc: () => model }
  }
  const model3 = {
    Version: 4,
    FileReferences: {
      Moc: 'hero.moc3',
      Textures: ['tex.png'],
      Pose: 'hero.pose3.json',
      Expressions: [{ Name: 'smile', File: 'smile.exp3.json' }],
      Motions: { TapHead: [{ File: 'tap.motion3.json' }] }
    },
    HitAreas: [{ Id: 'HitAreaHead', Name: 'Head' }]
  }
  const poseJson = { FadeInTime: 0.2, Groups: [[{ Id: 'PartArmA' }, { Id: 'PartArmB' }]] }
  const exprJson = { Parameters: [{ Id: 'ParamMouthForm', Value: 1, Blend: 'Overwrite' }] }
  const motionJson = { Meta: { Duration: 1 }, Curves: [] }
  const hitEvents = []
  const canvas = {
    width: 200,
    height: 200,
    style: {},
    getContext: () => null,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 200, height: 200 })
  }
  const stage = createLive2DCubismStage({
    canvas,
    getCubismCore: () => core,
    fetchJson: async (url) => {
      if (url.endsWith('.model3.json')) return model3
      if (url.endsWith('.pose3.json')) return poseJson
      if (url.endsWith('.exp3.json')) return exprJson
      return motionJson
    },
    fetchArrayBuffer: async () => new ArrayBuffer(8),
    loadImage: async () => ({ width: 32, height: 32 }),
    scheduleFrame: () => 1,
    cancelScheduledFrame: () => {},
    onHitArea: (ev) => hitEvents.push(ev)
  })

  await stage.load({
    defaultAction: 'idle',
    model: {
      modelJsonUrl: 'file:///hero.model3.json',
      moc3Url: 'file:///hero.moc3',
      poseUrl: 'file:///hero.pose3.json',
      textureUrls: ['file:///tex.png'],
      expressionUrls: { smile: 'file:///smile.exp3.json' },
      motionUrls: { TapHead: ['file:///tap.motion3.json'] },
      hitAreaMotionMap: { Head: 'TapHead' }
    }
  })

  // 1. Camera framing & hitTest inverse alignment
  assert.deepEqual(stage.setCamera({ zoom: 1.5, offsetX: 0.4, offsetY: 0.2 }), { zoom: 1.5, offsetX: 0.4, offsetY: 0.2 })
  assert.equal(stage.hitTest(140, 80, { notify: false }).hit, true)
  assert.equal(stage.hitTest(20, 180, { notify: false }).hit, false)
  assert.deepEqual(stage.resetCamera(), { zoom: 1, offsetX: 0, offsetY: 0 })

  // 2. Manual poseGroup switch smoothly fades without fighting evaluate
  const baseTs = 10000
  stage.renderNow(baseTs)
  assert.equal(stage.setPosePart('PartArmB'), true)
  stage.renderNow(baseTs + 100)
  const midArmB = model.parts.opacities[1]
  assert.ok(midArmB > 0 && midArmB < 1, `expected smooth mid-fade PartArmB opacity, got ${midArmB}`)
  stage.renderNow(baseTs + 260)
  assert.equal(model.parts.opacities[1], 1)
  assert.equal(model.parts.opacities[0], 0)
  assert.equal(stage.getInspectorState().poseGroups[0].activePartId, 'PartArmB')

  // 3. partOpacityOverrides & clearPartOpacityOverrides
  assert.equal(stage.setPartOpacity('PartArmB', 0.25), true)
  assert.equal(stage.setPartOpacity('__proto__', 0), false)
  stage.renderNow(baseTs + 280)
  assert.ok(Math.abs(model.parts.opacities[1] - 0.25) < 1e-5)
  stage.clearPartOpacityOverrides()
  stage.renderNow(baseTs + 300)
  assert.equal(model.parts.opacities[1], 1)

  // 4. expressionIntensity scaling
  stage.setExpression('smile', { fadeMs: 0, intensity: 0.5 })
  stage.renderNow(baseTs + 320)
  assert.ok(Math.abs(model.parameters.values[1] - 0.5) < 1e-5)
  stage.setExpressionIntensity(0)
  stage.renderNow(baseTs + 340)
  assert.ok(Math.abs(model.parameters.values[1]) < 1e-5)

  // 5. triggerHitArea emits matchedMotionGroup
  const trig = stage.triggerHitArea('head', { notify: true })
  assert.equal(trig.hit, true)
  assert.equal(trig.areaId, 'Head')
  assert.equal(trig.matchedMotionGroup, 'TapHead')
  assert.equal(hitEvents.length, 1)

  stage.dispose()
  assert.equal(lifecycle.mocReleased, 1)
})

test('Wave 24: Cubism autoFrameCamera (full/portrait), .userdata3.json loading & cleanup, and motion-sound event emission', async () => {
  const lifecycle = { mocReleased: 0 }
  const model = {
    canvasinfo: { CanvasWidth: 200, CanvasHeight: 200, CentralPosX: 100, CentralPosY: 100, PixelsPerUnit: 100 },
    parameters: {
      count: 1,
      ids: ['ParamAngleX'],
      values: new Float32Array([0]),
      defaultValues: new Float32Array([0]),
      minimumValues: new Float32Array([-30]),
      maximumValues: new Float32Array([30])
    },
    parts: { count: 1, ids: ['PartHead'], opacities: new Float32Array([1]) },
    drawables: {
      count: 2,
      ids: ['HitAreaBody', 'HitAreaHead'],
      textureIndices: [0, 0],
      dynamicFlags: new Uint8Array([1, 1]),
      constantFlags: new Uint8Array([0, 0]),
      opacities: new Float32Array([1, 1]),
      renderOrders: new Int32Array([0, 1]),
      maskCounts: new Int32Array([0, 0]),
      masks: [[], []],
      vertexPositions: [
        new Float32Array([-0.5, 0.0, 0.5, 0.0, 0.5, -0.8, -0.5, -0.8]),
        new Float32Array([-0.3, 0.85, 0.3, 0.85, 0.3, 0.25, -0.3, 0.25])
      ],
      vertexUvs: [new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]), new Float32Array([0, 0, 1, 0, 1, 1, 0, 1])],
      indices: [new Uint16Array([0, 1, 2, 0, 2, 3]), new Uint16Array([0, 1, 2, 0, 2, 3])],
      multiplyColors: new Float32Array([1, 1, 1, 1, 1, 1, 1, 1]),
      screenColors: new Float32Array([0, 0, 0, 0, 0, 0, 0, 0])
    },
    update: () => {},
    release: () => {}
  }
  const core = {
    Moc: { fromArrayBuffer: () => ({ release: () => { lifecycle.mocReleased += 1 } }) },
    Model: { fromMoc: () => model }
  }
  const motionEvents = []
  const canvas = {
    width: 200,
    height: 200,
    style: {},
    getContext: () => null,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 200, height: 200 })
  }
  const stage = createLive2DCubismStage({
    canvas,
    getCubismCore: () => core,
    fetchJson: async (url) => {
      if (url.endsWith('.model3.json')) {
        return {
          Version: 4,
          FileReferences: {
            Moc: 'hero.moc3',
            Textures: ['tex.png'],
            UserData: 'hero.userdata3.json',
            Motions: {
              Wave: [{ File: 'wave.motion3.json', Sound: 'sounds/wave.wav' }]
            }
          },
          HitAreas: [{ Id: 'HitAreaHead', Name: 'Head' }]
        }
      }
      if (url.endsWith('.userdata3.json')) {
        return { Version: 3, UserData: [{ Target: 'ArtMesh', Id: 'HitAreaHead', Value: 'head-tag' }] }
      }
      return { Meta: { Duration: 1 }, Curves: [] }
    },
    fetchArrayBuffer: async () => new ArrayBuffer(8),
    loadImage: async () => ({ width: 32, height: 32 }),
    scheduleFrame: () => 1,
    cancelScheduledFrame: () => {},
    onMotionEvent: (ev) => motionEvents.push(ev)
  })
  await stage.load({
    defaultAction: 'idle',
    model: {
      modelJsonUrl: 'file:///pack/hero.model3.json',
      baseUrl: 'file:///pack/'
    }
  })

  // 1. UserData loaded into inspector
  const insp = stage.getInspectorState()
  assert.deepEqual(insp.drawableUserData, [{ target: 'ArtMesh', id: 'HitAreaHead', value: 'head-tag' }])

  // 2. autoFrameCamera full vs portrait zoom strictly higher for head portrait
  const fullCam = stage.autoFrameCamera('full')
  const portraitCam = stage.autoFrameCamera('portrait')
  assert.ok(fullCam.zoom >= 0.5 && fullCam.zoom <= 2.5)
  assert.ok(portraitCam.zoom > fullCam.zoom, `expected portrait zoom (${portraitCam.zoom}) > full zoom (${fullCam.zoom})`)
  assert.ok(portraitCam.offsetY < 0, `expected head near top -> negative offsetY, got ${portraitCam.offsetY}`)

  // 3. setAction emits motion-sound event
  stage.setAction('Wave')
  assert.deepEqual(motionEvents, [{
    type: 'motion-sound',
    group: 'Wave',
    index: 0,
    sound: 'file:///pack/sounds/wave.wav'
  }])

  // 4. dispose clears drawableUserData
  stage.dispose()
  assert.deepEqual(stage.getInspectorState().drawableUserData, [])
  assert.equal(lifecycle.mocReleased, 1)
})

test('Wave 25: Cubism MOTION_PRIORITY rejection, 1-slot queue drain on clip completion, once-per-clip onActionComplete, and soundEnabled enumerability', async () => {
  const { MOTION_PRIORITY, resolveMotionPriority } = require('../../apps/desktop/src/stage/live2d-cubism-stage')
  assert.equal(MOTION_PRIORITY.FORCE, 3)
  assert.equal(resolveMotionPriority(undefined), 3)
  assert.equal(resolveMotionPriority('idle'), 1)
  assert.equal(resolveMotionPriority('normal'), 2)

  const lifecycle = { mocReleased: 0 }
  const model = {
    canvasinfo: { CanvasWidth: 200, CanvasHeight: 200, CentralPosX: 100, CentralPosY: 100, PixelsPerUnit: 100 },
    parameters: {
      count: 1,
      ids: ['ParamAngleX'],
      values: new Float32Array([0]),
      defaultValues: new Float32Array([0]),
      minimumValues: new Float32Array([-30]),
      maximumValues: new Float32Array([30])
    },
    parts: { count: 1, ids: ['PartHead'], opacities: new Float32Array([1]) },
    drawables: {
      count: 1,
      ids: ['Head'],
      textureIndices: [0],
      dynamicFlags: new Uint8Array([1]),
      constantFlags: new Uint8Array([0]),
      opacities: new Float32Array([1]),
      renderOrders: new Int32Array([0]),
      maskCounts: new Int32Array([0]),
      masks: [[]],
      vertexPositions: [new Float32Array([-0.3, -0.3, 0.3, -0.3, 0.3, 0.3, -0.3, 0.3])],
      vertexUvs: [new Float32Array([0, 0, 1, 0, 1, 1, 0, 1])],
      indices: [new Uint16Array([0, 1, 2, 0, 2, 3])],
      multiplyColors: new Float32Array([1, 1, 1, 1]),
      screenColors: new Float32Array([0, 0, 0, 0])
    },
    update: () => {},
    release: () => {}
  }
  const core = {
    Moc: { fromArrayBuffer: () => ({ release: () => { lifecycle.mocReleased += 1 } }) },
    Model: { fromMoc: () => model }
  }
  const completions = []
  const stage = createLive2DCubismStage({
    canvas: { width: 200, height: 200, style: {}, getContext: () => null, getBoundingClientRect: () => ({ left: 0, top: 0, width: 200, height: 200 }) },
    getCubismCore: () => core,
    fetchJson: async (url) => {
      if (url.endsWith('.model3.json')) {
        return {
          Version: 4,
          FileReferences: {
            Moc: 'm.moc3',
            Textures: ['t.png'],
            Motions: {
              Idle: [{ File: 'idle.motion3.json' }],
              Wave: [{ File: 'wave.motion3.json' }, { File: 'wave2.motion3.json' }]
            }
          }
        }
      }
      if (url.endsWith('idle.motion3.json')) return { Meta: { Duration: 2, Loop: true }, Curves: [] }
      return { Meta: { Duration: 0.4, Loop: false }, Curves: [] }
    },
    fetchArrayBuffer: async () => new ArrayBuffer(8),
    loadImage: async () => ({ width: 32, height: 32 }),
    scheduleFrame: () => 1,
    cancelScheduledFrame: () => {},
    onActionComplete: (a) => completions.push(a)
  })
  await stage.load({ defaultAction: 'Idle', model: { modelJsonUrl: 'file:///p/m.model3.json', baseUrl: 'file:///p/' } })

  // soundEnabled stays non-enumerable until explicitly set
  assert.equal(Object.prototype.propertyIsEnumerable.call(stage.getState().runtimeOptions, 'soundEnabled'), false)
  stage.setRuntimeOptions({ soundEnabled: false })
  assert.equal(Object.prototype.propertyIsEnumerable.call(stage.getState().runtimeOptions, 'soundEnabled'), true)
  assert.equal(stage.getState().runtimeOptions.soundEnabled, false)

  // Priority rejection & 1-slot queue drain
  assert.equal(stage.setAction('Wave', { motionIndex: 0, priority: MOTION_PRIORITY.FORCE }), true)
  assert.equal(stage.setAction('Idle', { priority: MOTION_PRIORITY.IDLE }), false)
  assert.equal(stage.setAction('Wave', { motionIndex: 1, priority: MOTION_PRIORITY.NORMAL, queueIfBusy: true }), false)
  assert.equal(stage.getState().hasPendingMotion, true)

  const t0 = Date.now()
  stage.renderNow(t0 + 450) // pops queued Wave#1 without calling onActionComplete
  assert.equal(stage.getState().hasPendingMotion, false)
  assert.equal(stage.getInspectorState().currentMotionIndex, 1)
  assert.equal(completions.length, 0)

  // Completing queued Wave#1 triggers onActionComplete strictly once
  const t1 = Date.now()
  stage.renderNow(t1 + 450)
  stage.renderNow(t1 + 600)
  assert.equal(completions.length, 1)
  assert.equal(stage.getState().motionFinished, true)
  assert.equal(stage.getState().currentMotionPriority, MOTION_PRIORITY.NONE)

  // FORCE clears pendingMotion
  assert.equal(stage.setAction('Wave', { motionIndex: 0, priority: 3 }), true)
  assert.equal(stage.setAction('Wave', { motionIndex: 1, priority: 2, queueIfBusy: true }), false)
  assert.equal(stage.getState().hasPendingMotion, true)
  assert.equal(stage.setAction('Idle', { priority: 3 }), true)
  assert.equal(stage.getState().hasPendingMotion, false)

  stage.dispose()
  assert.equal(lifecycle.mocReleased, 1)
})

test('Wave 26: Live2DCubismStage setSoundVolume clamps and hitTest/triggerHitArea attach drawable userData', async () => {
  const model = {
    canvasinfo: { CanvasWidth: 200, CanvasHeight: 200, CentralPosX: 100, CentralPosY: 100, PixelsPerUnit: 100 },
    parameters: {
      count: 1,
      ids: ['ParamAngleX'],
      values: new Float32Array([0]),
      defaultValues: new Float32Array([0]),
      minimumValues: new Float32Array([-30]),
      maximumValues: new Float32Array([30])
    },
    parts: { count: 1, ids: ['PartHead'], opacities: new Float32Array([1]) },
    drawables: {
      count: 1,
      ids: ['HitAreaHead'],
      textureIndices: [0],
      dynamicFlags: new Uint8Array([1]),
      constantFlags: new Uint8Array([0]),
      opacities: new Float32Array([1]),
      renderOrders: new Int32Array([0]),
      maskCounts: new Int32Array([0]),
      masks: [[]],
      vertexPositions: [new Float32Array([-0.3, -0.3, 0.3, -0.3, 0.3, 0.3, -0.3, 0.3])],
      vertexUvs: [new Float32Array([0, 0, 1, 0, 1, 1, 0, 1])],
      indices: [new Uint16Array([0, 1, 2, 0, 2, 3])],
      multiplyColors: new Float32Array([1, 1, 1, 1]),
      screenColors: new Float32Array([0, 0, 0, 0])
    },
    update: () => {},
    release: () => {}
  }
  const core = {
    Moc: { fromArrayBuffer: () => ({ release: () => {} }) },
    Model: { fromMoc: () => model }
  }
  const stage = createLive2DCubismStage({
    canvas: { width: 200, height: 200, style: {}, getContext: () => null, getBoundingClientRect: () => ({ left: 0, top: 0, width: 200, height: 200 }) },
    getCubismCore: () => core,
    fetchJson: async (url) => {
      if (url.endsWith('.model3.json')) {
        return {
          Version: 4,
          FileReferences: {
            Moc: 'm.moc3',
            Textures: ['t.png'],
            UserData: 'm.userdata3.json'
          },
          HitAreas: [{ Id: 'HitAreaHead', Name: 'Head' }]
        }
      }
      if (url.endsWith('.userdata3.json')) {
        return {
          Version: 3,
          UserData: [{ Target: 'ArtMesh', Id: 'HitAreaHead', Value: 'head-meta' }]
        }
      }
      return {}
    },
    fetchArrayBuffer: async () => new ArrayBuffer(8),
    loadImage: async () => ({ width: 32, height: 32 }),
    scheduleFrame: () => 1,
    cancelScheduledFrame: () => {}
  })
  await stage.load({ defaultAction: 'idle', model: { modelJsonUrl: 'file:///p/m.model3.json', baseUrl: 'file:///p/' } })
  assert.equal(stage.getState().soundVolume, 0.85)
  assert.equal(stage.setSoundVolume(0.3), 0.3)
  assert.equal(stage.setSoundVolume(-2), 0)
  assert.equal(stage.setSoundVolume(9), 1)
  assert.equal(stage.getInspectorState().soundVolume, 1)
  const hit = stage.triggerHitArea('Head', { notify: false })
  assert.equal(hit.hit, true)
  assert.equal(hit.userData, 'head-meta')
  stage.dispose()
})

test('Wave 27: Live2DCubismStage setTimeScale, setPaused, and seekMotion freeze curves and reset UserData cleanly', async () => {
  const model = {
    canvasinfo: { CanvasWidth: 200, CanvasHeight: 200, CentralPosX: 100, CentralPosY: 100, PixelsPerUnit: 100 },
    parameters: {
      count: 1,
      ids: ['ParamAngleX'],
      values: new Float32Array([0]),
      defaultValues: new Float32Array([0]),
      minimumValues: new Float32Array([-30]),
      maximumValues: new Float32Array([30])
    },
    parts: { count: 1, ids: ['PartHead'], opacities: new Float32Array([1]) },
    drawables: {
      count: 1,
      ids: ['Head'],
      textureIndices: [0],
      dynamicFlags: new Uint8Array([1]),
      constantFlags: new Uint8Array([0]),
      opacities: new Float32Array([1]),
      renderOrders: new Int32Array([0]),
      maskCounts: new Int32Array([0]),
      masks: [[]],
      vertexPositions: [new Float32Array([-0.3, -0.3, 0.3, -0.3, 0.3, 0.3, -0.3, 0.3])],
      vertexUvs: [new Float32Array([0, 0, 1, 0, 1, 1, 0, 1])],
      indices: [new Uint16Array([0, 1, 2, 0, 2, 3])],
      multiplyColors: new Float32Array([1, 1, 1, 1]),
      screenColors: new Float32Array([0, 0, 0, 0])
    },
    update: () => {},
    release: () => {}
  }
  const core = {
    Moc: { fromArrayBuffer: () => ({ release: () => {} }) },
    Model: { fromMoc: () => model }
  }
  const userDataEvents = []
  const stage = createLive2DCubismStage({
    canvas: { width: 200, height: 200, style: {}, getContext: () => null, getBoundingClientRect: () => ({ left: 0, top: 0, width: 200, height: 200 }) },
    getCubismCore: () => core,
    fetchJson: async (url) => {
      if (url.endsWith('.model3.json')) {
        return {
          Version: 4,
          FileReferences: { Moc: 'm.moc3', Textures: ['t.png'], Motions: { Wave: [{ File: 'wave.motion3.json' }] } }
        }
      }
      return {
        Meta: { Duration: 1.0, Loop: false },
        Curves: [{ Target: 'Parameter', Id: 'ParamAngleX', Segments: [0, 0, 0, 1.0, 20] }],
        UserData: [{ Time: 0.2, Value: 'expr:happy' }]
      }
    },
    fetchArrayBuffer: async () => new ArrayBuffer(8),
    loadImage: async () => ({ width: 32, height: 32 }),
    scheduleFrame: () => 1,
    cancelScheduledFrame: () => {},
    onUserData: (ev) => userDataEvents.push(ev)
  })
  await stage.load({ defaultAction: 'Wave', model: { modelJsonUrl: 'file:///p/m.model3.json', baseUrl: 'file:///p/' } })
  assert.equal(stage.setTimeScale(0.5), 0.5)
  assert.equal(stage.getState().motionDurationMs, 1000)
  const t0 = Date.now()
  stage.renderNow(t0 + 200)
  assert.ok(Math.abs(stage.getState().motionElapsedMs - 100) < 5)
  assert.equal(stage.setPaused(true), true)
  stage.renderNow(t0 + 800)
  assert.ok(Math.abs(stage.getState().motionElapsedMs - 100) < 5)
  assert.equal(stage.seekMotion(500), 500)
  assert.ok(Math.abs(model.parameters.values[0] - 10) < 0.5, 'seekMotion updates ParamAngleX to midpoint value 10')
  assert.ok(userDataEvents.some((ev) => ev.value === 'expr:happy'))
  assert.equal(stage.setPaused(false), false)
  stage.dispose()
})

test('Wave 28: Live2DCubismStage setStageTint/resetStageTint WebGL2 composition, Canvas2D alpha & reload reset', async () => {
  const uniform1f = []
  const uniform4f = []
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
    SRC_ALPHA: 0x0302,
    ONE_MINUS_SRC_ALPHA: 0x0303,
    ONE: 1,
    DST_COLOR: 0x0306,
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
    pixelStorei: () => {},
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
    blendFuncSeparate: () => {},
    uniform1f: (loc, v) => uniform1f.push([loc?.name, v]),
    uniform4f: (loc, a, b, c, d) => uniform4f.push([loc?.name, a, b, c, d]),
    drawElements: () => {}
  }
  const makeModel = () => ({
    canvasinfo: { CanvasWidth: 200, CanvasHeight: 200, CentralPosX: 100, CentralPosY: 100, PixelsPerUnit: 100 },
    parameters: {
      count: 1,
      ids: ['ParamAngleX'],
      values: new Float32Array([0]),
      defaultValues: new Float32Array([0]),
      minimumValues: new Float32Array([-30]),
      maximumValues: new Float32Array([30])
    },
    parts: { count: 1, ids: ['PartHead'], opacities: new Float32Array([1]) },
    drawables: {
      count: 1,
      ids: ['Head'],
      textureIndices: [0],
      dynamicFlags: new Uint8Array([1]),
      constantFlags: new Uint8Array([0]),
      opacities: new Float32Array([0.8]),
      renderOrders: new Int32Array([0]),
      maskCounts: new Int32Array([0]),
      masks: [[]],
      vertexPositions: [new Float32Array([-0.3, -0.3, 0.3, -0.3, 0.3, 0.3, -0.3, 0.3])],
      vertexUvs: [new Float32Array([0, 0, 1, 0, 1, 1, 0, 1])],
      indices: [new Uint16Array([0, 1, 2, 0, 2, 3])],
      multiplyColors: new Float32Array([0.5, 1, 1, 1]),
      screenColors: new Float32Array([0.2, 0, 0, 1])
    },
    update: () => {},
    release: () => {}
  })
  const core = {
    Moc: { fromArrayBuffer: () => ({ release: () => {} }) },
    Model: { fromMoc: makeModel }
  }
  const stage = createLive2DCubismStage({
    canvas: {
      width: 200,
      height: 200,
      style: {},
      getContext: (t) => (t === 'webgl2' ? gl : null),
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 200, height: 200 }),
      addEventListener: () => {},
      removeEventListener: () => {}
    },
    getCubismCore: () => core,
    fetchJson: async () => ({ Version: 4, FileReferences: { Moc: 'm.moc3', Textures: ['t.png'] } }),
    fetchArrayBuffer: async () => new ArrayBuffer(8),
    loadImage: async () => ({ width: 32, height: 32 }),
    scheduleFrame: () => 1,
    cancelScheduledFrame: () => {}
  })
  await stage.load({ defaultAction: 'idle', model: { modelJsonUrl: 'file:///p/m.model3.json', baseUrl: 'file:///p/' } })
  assert.deepEqual(stage.getState().stageTint, { opacity: 1, multiplyColor: [1, 1, 1], screenColor: [0, 0, 0] })
  stage.setStageTint({ opacity: 0.5, multiplyColor: [0.8, 0.5, 1], screenColor: [0.5, 0.25, 0] })
  uniform1f.length = 0
  uniform4f.length = 0
  stage.renderNow(Date.now() + 16)
  assert.ok(uniform1f.some(([n, v]) => n === 'u_opacity' && Math.abs(v - 0.4) < 1e-4))
  const mulCall = uniform4f.filter(([n]) => n === 'u_multiplyColor').at(-1)
  const scrCall = uniform4f.filter(([n]) => n === 'u_screenColor').at(-1)
  assert.ok(Math.abs(mulCall[1] - 0.4) < 1e-4 && Math.abs(mulCall[2] - 0.5) < 1e-4)
  assert.ok(Math.abs(scrCall[1] - 0.6) < 1e-4 && Math.abs(scrCall[2] - 0.25) < 1e-4)

  // Reset on reload
  await stage.load({ defaultAction: 'idle', model: { modelJsonUrl: 'file:///p/m.model3.json', baseUrl: 'file:///p/' } })
  assert.deepEqual(stage.getState().stageTint, { opacity: 1, multiplyColor: [1, 1, 1], screenColor: [0, 0, 0] })
  stage.dispose()

  // Canvas2D opacity scaling
  let lastAlpha = 0
  const ctx2d = {
    clearRect: () => {},
    save: () => {},
    restore: () => {},
    beginPath: () => {},
    moveTo: () => {},
    lineTo: () => {},
    closePath: () => {},
    clip: () => {},
    transform: () => {},
    drawImage: () => { lastAlpha = ctx2d.globalAlpha },
    globalAlpha: 1,
    globalCompositeOperation: 'source-over'
  }
  const stage2d = createLive2DCubismStage({
    canvas: {
      width: 200,
      height: 200,
      style: {},
      getContext: (t) => (t === '2d' ? ctx2d : null),
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 200, height: 200 })
    },
    getCubismCore: () => core,
    fetchJson: async () => ({ Version: 4, FileReferences: { Moc: 'm.moc3', Textures: ['t.png'] } }),
    fetchArrayBuffer: async () => new ArrayBuffer(8),
    loadImage: async () => ({ width: 32, height: 32 }),
    scheduleFrame: () => 1,
    cancelScheduledFrame: () => {}
  })
  await stage2d.load({ defaultAction: 'idle', model: { modelJsonUrl: 'file:///p/m.model3.json', baseUrl: 'file:///p/' } })
  stage2d.setStageTint({ opacity: 0.5 })
  stage2d.renderNow(Date.now() + 16)
  assert.ok(Math.abs(lastAlpha - 0.4) < 1e-4)
  assert.deepEqual(stage2d.resetStageTint(), { opacity: 1, multiplyColor: [1, 1, 1], screenColor: [0, 0, 0] })
  stage2d.dispose()
})

test('Wave 29: Cubism Core 5.1.0 moc._release fallback, CanvasOriginX/Y isotropic aspect framing, and native 5-vowel lip-sync (ParamA/I/U/E/O)', async () => {
  const uniform4f = []
  let mocFreed = 0
  let modelFreed = 0
  const paramIds = ['ParamAngleX', 'ParamA', 'ParamI', 'ParamU', 'ParamE', 'ParamO', 'ParamEyeLOpen', 'ParamEyeROpen']
  const values = new Float32Array(paramIds.length)
  const defaults = new Float32Array([0, 0, 0, 0, 0, 0, 1, 1])
  const minVals = new Float32Array([-30, 0, 0, 0, 0, 0, 0, 0])
  const maxVals = new Float32Array([30, 1, 1, 1, 1, 1, 1, 1])

  const core5 = {
    Version: { csmGetVersion: () => 5 },
    Moc: {
      fromArrayBuffer: () => ({
        _release: () => { mocFreed += 1 }
      })
    },
    Model: {
      fromMoc: () => ({
        canvasinfo: {
          CanvasWidth: 5800,
          CanvasHeight: 8400,
          CanvasOriginX: 2900,
          CanvasOriginY: 4200,
          PixelsPerUnit: 5800
        },
        parameters: { count: paramIds.length, ids: paramIds, values, defaultValues: defaults, minimumValues: minVals, maximumValues: maxVals },
        parts: { count: 1, ids: ['PartHead'], opacities: new Float32Array([1]) },
        drawables: {
          count: 1,
          ids: ['HitHead'],
          constantFlags: new Uint8Array([0x04]),
          dynamicFlags: new Uint8Array([1]),
          textureIndices: new Int32Array([0]),
          renderOrders: new Int32Array([0]),
          opacities: new Float32Array([1]),
          maskCounts: new Int32Array([0]),
          masks: [new Int32Array([])],
          vertexPositions: [new Float32Array([-0.4, 0.5, 0.4, 0.5, 0.4, -0.5, -0.4, -0.5])],
          vertexUvs: [new Float32Array([0, 0, 1, 0, 1, 1, 0, 1])],
          indices: [new Uint16Array([0, 1, 2, 0, 2, 3])]
        },
        update: () => {},
        release: () => { modelFreed += 1 }
      })
    }
  }

  const gl = {
    VERTEX_SHADER: 0x8b31, FRAGMENT_SHADER: 0x8b30, COMPILE_STATUS: 0x8b81, LINK_STATUS: 0x8b82,
    TEXTURE_2D: 0x0de1, TEXTURE0: 0x84c0, TEXTURE_WRAP_S: 0x2802, TEXTURE_WRAP_T: 0x2803,
    TEXTURE_MIN_FILTER: 0x2801, TEXTURE_MAG_FILTER: 0x2800, CLAMP_TO_EDGE: 0x812f, LINEAR: 0x2601,
    RGBA: 0x1908, UNSIGNED_BYTE: 0x1401, UNPACK_FLIP_Y_WEBGL: 0x9240,
    ARRAY_BUFFER: 0x8892, ELEMENT_ARRAY_BUFFER: 0x8893, DYNAMIC_DRAW: 0x88e8,
    FLOAT: 0x1406, UNSIGNED_SHORT: 0x1403, TRIANGLES: 0x0004,
    COLOR_BUFFER_BIT: 0x4000, STENCIL_BUFFER_BIT: 0x0400, BLEND: 0x0be2, STENCIL_TEST: 0x0b90,
    SRC_ALPHA: 0x0302, ONE_MINUS_SRC_ALPHA: 0x0303, ONE: 1, DST_COLOR: 0x0306,
    createShader: () => ({}), shaderSource: () => {}, compileShader: () => {}, getShaderParameter: () => true, deleteShader: () => {},
    createProgram: () => ({}), attachShader: () => {}, linkProgram: () => {}, getProgramParameter: () => true, deleteProgram: () => {},
    getAttribLocation: () => 0, getUniformLocation: (_p, name) => ({ name }),
    createBuffer: () => ({}), deleteBuffer: () => {}, createTexture: () => ({}), deleteTexture: () => {},
    bindTexture: () => {}, pixelStorei: () => {}, texParameteri: () => {}, texImage2D: () => {},
    viewport: () => {}, clearColor: () => {}, clearStencil: () => {}, clear: () => {},
    enable: () => {}, disable: () => {}, blendFuncSeparate: () => {}, useProgram: () => {},
    uniform1f: () => {},
    uniform4f: (loc, a, b, c, d) => uniform4f.push([loc?.name, a, b, c, d]),
    activeTexture: () => {}, bindBuffer: () => {}, bufferData: () => {}, enableVertexAttribArray: () => {},
    vertexAttribPointer: () => {}, drawElements: () => {}
  }

  const stage = createLive2DCubismStage({
    canvas: {
      width: 256,
      height: 256,
      style: {},
      getContext: (t) => (t === 'webgl2' ? gl : null),
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 256, height: 256 })
    },
    getCubismCore: () => core5,
    fetchJson: async () => ({
      Version: 3,
      FileReferences: { Moc: 'Mao.moc3', Textures: ['t.png'] },
      Groups: [
        { Target: 'Parameter', Name: 'LipSync', Ids: ['ParamA'] },
        { Target: 'Parameter', Name: 'EyeBlink', Ids: ['ParamEyeLOpen', 'ParamEyeROpen'] }
      ],
      HitAreas: [{ Id: 'HitHead', Name: 'Head' }]
    }),
    fetchArrayBuffer: async () => new ArrayBuffer(8),
    loadImage: async () => ({ width: 32, height: 32 }),
    scheduleFrame: () => 1,
    cancelScheduledFrame: () => {}
  })

  await stage.load({ defaultAction: 'idle', model: { modelJsonUrl: 'file:///p/Mao.model3.json', baseUrl: 'file:///p/' } })

  // Portrait 5800x8400 on square 256x256 canvas expands cw to 8400 and shifts CanvasOriginX to 4200 (zero stretch!)
  const ci = uniform4f.filter(([n]) => n === 'u_canvasInfo').at(-1)
  assert.ok(ci, 'expected u_canvasInfo uniform')
  assert.equal(Math.round(ci[1]), 8400)
  assert.equal(Math.round(ci[2]), 8400)
  assert.equal(Math.round(ci[3]), 4200)
  assert.equal(Math.round(ci[4]), 4200)
  assert.equal(stage.hitTest(128, 128, { notify: false }).hit, true)
  assert.equal(stage.hitTest(5, 128, { notify: false }).hit, false)

  // Native 5-vowel lip-sync drives ParamI WITHOUT simultaneously forcing ParamA!
  stage.playVisemeTimeline([{ vowel: 'i', startMs: 0, endMs: 500, level: 1 }], { baseLevel: 1 })
  stage.renderNow(Date.now() + 80)
  assert.ok(values[2] > 0.2, `expected ParamI driven by native vowel lip-sync, got ${values[2]}`)
  assert.equal(values[1], 0, `expected ParamA NOT forced while ParamI is active, got ${values[1]}`)

  // Disposal frees both model.release() and Cubism Core 5.1.0 moc._release()
  stage.dispose()
  assert.equal(modelFreed, 1)
  assert.equal(mocFreed, 1)
})

test('Wave 30: Soft-Alpha Mask FBO, hidden/zero-opacity mask skip, per-curve FadeInTime/FadeOutTime, and getCanvasMetrics()', async () => {
  const fboCalls = []
  const uniform1fLog = []
  let drawCount = 0
  let fboComplete = true
  const uniformLocMap = {}
  const gl = {
    VERTEX_SHADER: 1, FRAGMENT_SHADER: 2, COMPILE_STATUS: 3, LINK_STATUS: 4,
    TEXTURE_2D: 5, TEXTURE0: 0x84c0, TEXTURE1: 0x84c1,
    TEXTURE_WRAP_S: 7, TEXTURE_WRAP_T: 8, TEXTURE_MIN_FILTER: 9, TEXTURE_MAG_FILTER: 10,
    CLAMP_TO_EDGE: 11, LINEAR: 12, RGBA: 13, UNSIGNED_BYTE: 14, UNPACK_FLIP_Y_WEBGL: 0x9240, UNPACK_PREMULTIPLY_ALPHA_WEBGL: 0x9241,
    ARRAY_BUFFER: 15, ELEMENT_ARRAY_BUFFER: 16, DYNAMIC_DRAW: 17, FLOAT: 18, UNSIGNED_SHORT: 19, TRIANGLES: 4,
    COLOR_BUFFER_BIT: 0x4000, STENCIL_BUFFER_BIT: 0x0400, BLEND: 0x0be2, STENCIL_TEST: 0x0b90,
    SRC_ALPHA: 0x0302, ONE_MINUS_SRC_ALPHA: 0x0303, ONE: 1, DST_COLOR: 0x0306,
    FRAMEBUFFER: 0x8d40, COLOR_ATTACHMENT0: 0x8ce0, FRAMEBUFFER_COMPLETE: 0x8cd5,
    ALWAYS: 0x0207, EQUAL: 0x0202, NOTEQUAL: 0x0205, KEEP: 0x1e00, REPLACE: 0x1e01,
    createShader: () => ({}), shaderSource: () => {}, compileShader: () => {}, getShaderParameter: () => true, deleteShader: () => {},
    createProgram: () => ({}), attachShader: () => {}, linkProgram: () => {}, getProgramParameter: () => true, deleteProgram: () => {},
    getAttribLocation: () => 0,
    getUniformLocation: (_p, name) => { uniformLocMap[name] = { name }; return uniformLocMap[name] },
    createBuffer: () => ({}), deleteBuffer: () => {},
    createTexture: () => ({ id: 'tex' }), deleteTexture: () => fboCalls.push(['deleteTexture']),
    createFramebuffer: () => { fboCalls.push(['createFramebuffer']); return { id: 'fbo' } },
    bindFramebuffer: (_t, fb) => fboCalls.push(['bindFramebuffer', Boolean(fb)]),
    framebufferTexture2D: () => fboCalls.push(['framebufferTexture2D']),
    checkFramebufferStatus: () => (fboComplete ? 0x8cd5 : 0),
    deleteFramebuffer: () => fboCalls.push(['deleteFramebuffer']),
    bindTexture: () => {}, pixelStorei: () => {}, texParameteri: () => {}, texImage2D: () => {},
    viewport: () => {}, clearColor: () => {}, clearStencil: () => {}, clear: () => {},
    enable: (c) => fboCalls.push(['enable', c]), disable: (c) => fboCalls.push(['disable', c]),
    colorMask: () => {}, stencilFunc: () => {}, stencilOp: () => {},
    blendFuncSeparate: () => {}, useProgram: () => {},
    uniform1f: (loc, val) => { if (loc?.name) uniform1fLog.push([loc.name, val]) },
    uniform1i: () => {}, uniform2f: () => {}, uniform4f: () => {},
    activeTexture: (u) => fboCalls.push(['activeTexture', u]),
    bindBuffer: () => {}, bufferData: () => {}, enableVertexAttribArray: () => {}, vertexAttribPointer: () => {},
    drawElements: () => { drawCount += 1 }
  }
  const canvas = { width: 256, height: 256, style: {}, getContext: (t) => (t === 'webgl2' ? gl : null), getBoundingClientRect: () => ({ left: 0, top: 0, width: 256, height: 256 }) }
  const paramIds = ['ParamAngleX', 'ParamEyeLOpen', 'ParamEyeROpen']
  const values = new Float32Array([0, 1, 1])
  const defaults = new Float32Array([0, 1, 1])
  const opacities = new Float32Array([1, 1, 1])
  const dynamicFlags = new Uint8Array([1, 1, 1])
  const constantFlags = new Uint8Array([0x04, 0x04, 0x04 | 0x08]) // drawable 2 is invertedMask
  const fakeModel = {
    canvasinfo: { CanvasWidth: 5800, CanvasHeight: 8400, CanvasOriginX: 2900, CanvasOriginY: 4200, PixelsPerUnit: 1000 },
    parameters: { count: 3, ids: paramIds, values, defaultValues: defaults, minimumValues: new Float32Array([-30, 0, 0]), maximumValues: new Float32Array([30, 1, 1]) },
    drawables: {
      count: 3,
      ids: ['Mask', 'ClippedNormal', 'ClippedInverted'],
      textureIndices: new Int32Array([0, 0, 0]),
      renderOrders: new Int32Array([0, 1, 2]),
      dynamicFlags,
      constantFlags,
      opacities,
      maskCounts: new Int32Array([0, 1, 1]),
      masks: [new Int32Array([]), new Int32Array([0]), new Int32Array([0])],
      vertexPositions: [
        new Float32Array([-1, 1, 1, 1, 1, -1, -1, -1]),
        new Float32Array([-0.5, 0.5, 0.5, 0.5, 0.5, -0.5, -0.5, -0.5]),
        new Float32Array([-0.5, 0.5, 0.5, 0.5, 0.5, -0.5, -0.5, -0.5])
      ],
      vertexUvs: [
        new Float32Array([0, 1, 1, 1, 1, 0, 0, 0]),
        new Float32Array([0, 1, 1, 1, 1, 0, 0, 0]),
        new Float32Array([0, 1, 1, 1, 1, 0, 0, 0])
      ],
      indices: [new Uint16Array([0, 1, 2, 0, 2, 3]), new Uint16Array([0, 1, 2, 0, 2, 3]), new Uint16Array([0, 1, 2, 0, 2, 3])]
    },
    update() {}
  }
  const core = {
    Moc: { fromArrayBuffer: () => ({ _release: () => {} }) },
    Model: { fromMoc: () => fakeModel }
  }
  const motion = {
    Version: 3,
    Meta: { Duration: 2.0, Loop: false },
    Curves: [
      { Target: 'Parameter', Id: 'ParamAngleX', FadeInTime: 0.5, FadeOutTime: 0.5, Segments: [0, 20, 0, 2.0, 20] }
    ]
  }
  const stage = createLive2DCubismStage({
    canvas,
    getCubismCore: () => core,
    fetchJson: async (u) => (u.endsWith('motion3.json') ? motion : { Version: 4, FileReferences: { Moc: 'M.moc3', Textures: ['t.png'], Motions: { Wave: [{ File: 'w.motion3.json' }] } } }),
    fetchArrayBuffer: async () => new ArrayBuffer(8),
    loadImage: async () => ({ width: 32, height: 32 }),
    scheduleFrame: () => 1,
    cancelScheduledFrame: () => {}
  })
  await stage.load({ defaultAction: 'Wave', model: { modelJsonUrl: 'file:///p/M.model3.json', baseUrl: 'file:///p/' } })

  // 1. Soft-alpha FBO used for both normal (1.0) and inverted (2.0) masked drawables
  assert.ok(fboCalls.some((c) => c[0] === 'createFramebuffer'))
  assert.ok(fboCalls.some((c) => c[0] === 'activeTexture' && c[1] === 0x84c1))
  assert.ok(uniform1fLog.some(([n, v]) => n === 'u_useMaskTex' && v === 1))
  assert.ok(uniform1fLog.some(([n, v]) => n === 'u_useMaskTex' && v === 2))

  // 2. getCanvasMetrics() returns portrait dimensions & aspect ratio
  const metrics = stage.getCanvasMetrics()
  assert.deepEqual(metrics, { canvasWidth: 5800, canvasHeight: 8400, aspect: 5800 / 8400 })

  // 3. Invisible/zero-opacity mask drawable STILL renders into maskFbo with opacity 1.0 (matches official CubismClippingManager for Haru)
  opacities[0] = 0
  dynamicFlags[0] = 0
  drawCount = 0
  uniform1fLog.length = 0
  stage.renderNow(Date.now() + 10)
  assert.equal(drawCount, 3, 'cached mask pass + normal & inverted clipped drawables should render when mask opacity is 0')
  const fboStats = stage.getInspectorState().renderStats
  assert.equal(fboStats.maskFboDraws, 1)
  assert.equal(fboStats.maskFboSkips, 1)
  assert.equal(fboStats.drawableCount, 3)
  assert.equal(fboStats.visibleDrawables, 2)
  assert.equal(fboStats.maskedDrawables, 2)
  assert.ok(fboStats.anisotropy >= 1)
  assert.ok(uniform1fLog.some(([n, v]) => n === 'u_useMaskTex' && v === 1))
  assert.ok(uniform1fLog.some(([n, v]) => n === 'u_useMaskTex' && v === 2))
  opacities[0] = 1
  dynamicFlags[0] = 1

  // 4. Per-curve FadeInTime=0.5 blends ParamAngleX smoothly from default (0) toward 20 at t=0.25s -> ~10
  stage.seekMotion(250)
  assert.ok(Math.abs(values[0] - 10) < 1.5, `expected per-curve fade midpoint ~10, got ${values[0]}`)

  // 5. Dispose deletes FBO and texture
  stage.dispose()
  assert.ok(fboCalls.some((c) => c[0] === 'deleteFramebuffer'))

  // 6. Incomplete FBO falls back cleanly to stencil clipping
  fboComplete = false
  fboCalls.length = 0
  await stage.load({ defaultAction: 'Wave', model: { modelJsonUrl: 'file:///p/M.model3.json', baseUrl: 'file:///p/' } })
  assert.ok(fboCalls.some((c) => c[0] === 'enable' && c[1] === 0x0b90), 'expected stencil fallback when FBO incomplete')
  stage.dispose()
})

test('Wave 31: Cubism 5 parameters.repeats wrapping, multi-clip Idle playlist auto-cycling, stacked overlayExpressions, and mipmap anti-aliasing', async () => {
  const mipmapCalls = []
  const texFilterCalls = []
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
    SRC_ALPHA: 0x0302,
    ONE_MINUS_SRC_ALPHA: 0x0303,
    ONE: 1,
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
    bindTexture: () => {},
    pixelStorei: () => {},
    texParameteri: (_t, pname, val) => texFilterCalls.push([pname, val]),
    texImage2D: () => {},
    generateMipmap: (t) => mipmapCalls.push(t),
    viewport: () => {},
    clearColor: () => {},
    clearStencil: () => {},
    clear: () => {},
    enable: () => {},
    disable: () => {},
    colorMask: () => {},
    stencilFunc: () => {},
    stencilOp: () => {},
    blendFuncSeparate: () => {},
    useProgram: () => {},
    uniform1f: () => {},
    uniform1i: () => {},
    uniform2f: () => {},
    uniform4f: () => {},
    activeTexture: () => {},
    bindBuffer: () => {},
    bufferData: () => {},
    enableVertexAttribArray: () => {},
    vertexAttribPointer: () => {},
    drawElements: () => {}
  }
  const canvas = { width: 256, height: 256, style: {}, getContext: (t) => (t === 'webgl2' ? gl : null) }
  const values = new Float32Array([0, 0, 0])
  const model = {
    canvasinfo: { CanvasWidth: 256, CanvasHeight: 256, CentralPosX: 128, CentralPosY: 128, PixelsPerUnit: 128 },
    parameters: {
      count: 3,
      ids: ['ParamSpin', 'ParamCheek', 'ParamMouthForm'],
      values,
      defaultValues: new Float32Array([0, 0, 0]),
      minimumValues: new Float32Array([0, 0, -1]),
      maximumValues: new Float32Array([10, 1, 1]),
      repeats: new Uint8Array([1, 0, 0])
    },
    drawables: {
      count: 1,
      ids: ['Body'],
      constantFlags: new Uint8Array([0]),
      dynamicFlags: new Uint8Array([1]),
      textureIndices: new Int32Array([0]),
      renderOrders: new Int32Array([0]),
      opacities: new Float32Array([1]),
      maskCounts: new Int32Array([0]),
      masks: [new Int32Array([])],
      vertexPositions: [new Float32Array([-0.5, 0.5, 0.5, 0.5, 0.5, -0.5, -0.5, -0.5])],
      vertexUvs: [new Float32Array([0, 1, 1, 1, 1, 0, 0, 0])],
      indices: [new Uint16Array([0, 1, 2, 0, 2, 3])]
    },
    update() {}
  }
  const core = { Moc: { fromArrayBuffer: () => ({ _release: () => {} }) }, Model: { fromMoc: () => model } }
  const fixtures = {
    'file:///w31/M.model3.json': {
      Version: 4,
      FileReferences: {
        Moc: 'M.moc3',
        Textures: ['t.png'],
        Expressions: [
          { Name: 'happy', File: 'happy.exp3.json' },
          { Name: 'blush', File: 'blush.exp3.json' }
        ],
        Motions: {
          Idle: [{ File: 'idle0.motion3.json' }, { File: 'idle1.motion3.json' }]
        }
      }
    },
    'file:///w31/happy.exp3.json': { Type: 'Live2D Expression', Parameters: [{ Id: 'ParamMouthForm', Value: 0.9, Blend: 'Overwrite' }] },
    'file:///w31/blush.exp3.json': { Type: 'Live2D Expression', Parameters: [{ Id: 'ParamCheek', Value: 0.8, Blend: 'Overwrite' }] },
    'file:///w31/idle0.motion3.json': {
      Version: 3,
      Meta: { Duration: 0.5, Loop: true },
      Curves: [{ Target: 'Parameter', Id: 'ParamSpin', Segments: [0, 13, 0, 0.5, 13] }]
    },
    'file:///w31/idle1.motion3.json': {
      Version: 3,
      Meta: { Duration: 0.5, Loop: true },
      Curves: [{ Target: 'Parameter', Id: 'ParamSpin', Segments: [0, -2, 0, 0.5, -2] }]
    }
  }
  const stage = createLive2DCubismStage({
    canvas,
    getCubismCore: () => core,
    fetchJson: async (u) => fixtures[u],
    fetchArrayBuffer: async () => new ArrayBuffer(8),
    loadImage: async () => ({ width: 128, height: 128 }),
    scheduleFrame: () => 1,
    cancelScheduledFrame: () => {}
  })
  await stage.load({ defaultAction: 'idle', model: { modelJsonUrl: 'file:///w31/M.model3.json', baseUrl: 'file:///w31/' } })

  // 1. Mipmap generation invoked for textures with valid dimensions
  assert.ok(mipmapCalls.length >= 1)
  assert.ok(texFilterCalls.some(([p, v]) => p === 0x2801 && v === 0x2703))

  // 2. parameters.repeats wraps 13 in [0, 10] -> 3 (rather than clamping to 10)
  assert.ok(Math.abs(values[0] - 3) < 0.01, `expected repeat wrap 13 -> 3, got ${values[0]}`)

  // 3. Stacked overlayExpressions apply alongside base expression without clobbering
  stage.setExpression('happy', { fadeMs: 0 })
  assert.deepEqual(stage.setOverlayExpressions(['blush', 'happy', '__proto__']), ['blush', 'happy'])
  assert.deepEqual(stage.getState().overlayExpressions, ['blush', 'happy'])
  stage.renderNow(Date.now() + 10)
  assert.ok(Math.abs(values[2] - 0.9) < 0.01, `expected happy ParamMouthForm=0.9, got ${values[2]}`)
  assert.ok(Math.abs(values[1] - 0.8) < 0.01, `expected blush ParamCheek=0.8, got ${values[1]}`)

  // 4. Multi-clip Idle playlist auto-advances across cycle boundary when unpinned (load started at index 0)
  const startNow = Date.now()
  stage.seekMotion(0)
  assert.equal(stage.getInspectorState().currentMotionIndex, 0)
  stage.renderNow(startNow)
  stage.renderNow(startNow + 600)
  assert.equal(stage.getInspectorState().currentMotionIndex, 1)

  // Pinned motionIndex does NOT auto-cycle
  const pinNow = Date.now()
  stage.setAction('idle', { motionGroup: 'Idle', motionIndex: 0, priority: 1 })
  stage.renderNow(pinNow)
  stage.renderNow(pinNow + 600)
  assert.equal(stage.getInspectorState().currentMotionIndex, 0)

  // 5. Dispose clears overlayExpressions
  stage.dispose()
  assert.deepEqual(stage.getState().overlayExpressions, [])
})

test('Wave 32: Live2DCubismStage deduplicates consecutive mask FBO draws, enables anisotropic filtering, and caps DPR at 2', async () => {
  const fboBinds = []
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
    ONE: 1, ONE_MINUS_SRC_ALPHA: 0x0303, ONE_MINUS_SRC_COLOR: 0x0301, DST_COLOR: 0x0306,
    FLOAT: 0x1406, TRIANGLES: 0x0004, UNSIGNED_SHORT: 0x1403,
    UNPACK_FLIP_Y_WEBGL: 0x9240, UNPACK_PREMULTIPLY_ALPHA_WEBGL: 0x9241,
    getExtension: (n) => (n === 'EXT_texture_filter_anisotropic' ? anisoExt : null),
    getParameter: (p) => (p === anisoExt.MAX_TEXTURE_MAX_ANISOTROPY_EXT ? 16 : 0),
    createShader: () => ({}), shaderSource: () => {}, compileShader: () => {},
    getShaderParameter: () => true, deleteShader: () => {},
    createProgram: () => ({}), attachShader: () => {}, linkProgram: () => {},
    getProgramParameter: () => true, deleteProgram: () => {},
    getAttribLocation: () => 0, getUniformLocation: (_p, name) => ({ name }),
    createBuffer: () => ({}), deleteBuffer: () => {},
    createTexture: () => ({}), deleteTexture: () => {},
    createFramebuffer: () => ({}), deleteFramebuffer: () => {},
    bindFramebuffer: (_t, fb) => fboBinds.push(Boolean(fb)),
    framebufferTexture2D: () => {},
    checkFramebufferStatus: () => 0x8cd5,
    bindTexture: () => {}, pixelStorei: () => {},
    texParameteri: () => {},
    texParameterf: (_t, p, v) => anisoCalls.push([p, v]),
    texImage2D: () => {}, generateMipmap: () => {},
    viewport: () => {}, clearColor: () => {}, clearStencil: () => {}, clear: () => {},
    enable: () => {}, disable: () => {}, colorMask: () => {},
    stencilFunc: () => {}, stencilOp: () => {}, blendFuncSeparate: () => {},
    useProgram: () => {}, uniform1f: () => {}, uniform1i: () => {}, uniform2f: () => {}, uniform4f: () => {},
    activeTexture: () => {}, bindBuffer: () => {}, bufferData: () => {},
    enableVertexAttribArray: () => {}, vertexAttribPointer: () => {}, drawElements: () => {}
  }
  const canvas = { width: 128, height: 128, style: {}, getContext: (t) => (t === 'webgl2' ? gl : null) }
  const model = {
    canvasinfo: { CanvasWidth: 128, CanvasHeight: 128, CentralPosX: 64, CentralPosY: 64, PixelsPerUnit: 64 },
    parameters: { count: 0, ids: [], values: new Float32Array([]), defaultValues: new Float32Array([]), minimumValues: new Float32Array([]), maximumValues: new Float32Array([]) },
    drawables: {
      count: 3,
      ids: ['Mask', 'ClipA', 'ClipB'],
      constantFlags: new Uint8Array([0, 0, 0x08]),
      dynamicFlags: new Uint8Array([1, 1, 1]),
      textureIndices: new Int32Array([0, 0, 0]),
      renderOrders: new Int32Array([0, 1, 2]),
      opacities: new Float32Array([1, 1, 1]),
      maskCounts: new Int32Array([0, 1, 1]),
      masks: [new Int32Array([]), new Int32Array([0]), new Int32Array([0])],
      vertexPositions: Array.from({ length: 3 }, () => new Float32Array([-0.5, 0.5, 0.5, 0.5, 0.5, -0.5, -0.5, -0.5])),
      vertexUvs: Array.from({ length: 3 }, () => new Float32Array([0, 1, 1, 1, 1, 0, 0, 0])),
      indices: Array.from({ length: 3 }, () => new Uint16Array([0, 1, 2, 0, 2, 3]))
    },
    update() {}
  }
  const stage = createLive2DCubismStage({
    canvas,
    getCubismCore: () => ({ Moc: { fromArrayBuffer: () => ({ _release: () => {} }) }, Model: { fromMoc: () => model } }),
    fetchJson: async () => ({ Version: 4, FileReferences: { Moc: 'M.moc3', Textures: ['t.png'] } }),
    fetchArrayBuffer: async () => new ArrayBuffer(8),
    loadImage: async () => ({ width: 128, height: 128 }),
    scheduleFrame: () => 1,
    cancelScheduledFrame: () => {}
  })
  await stage.load({ defaultAction: 'idle', model: { modelJsonUrl: 'file:///w32/M.model3.json', baseUrl: 'file:///w32/' } })
  assert.ok(anisoCalls.some(([p, v]) => p === anisoExt.TEXTURE_MAX_ANISOTROPY_EXT && v === 4), 'expected anisotropic filtering capped at 4x')
  const stats = stage.getInspectorState().renderStats
  assert.equal(stats.maskFboDraws, 1, 'two consecutive drawables sharing mask 0 should draw mask FBO once')
  assert.equal(stats.maskFboSkips, 1, 'second drawable should reuse cached mask FBO texture')
  stage.resize(100, 120, 4)
  assert.equal(canvas.width, 200, 'DPR should be capped at 2')
  assert.equal(canvas.height, 240, 'DPR should be capped at 2')
  stage.dispose()
})

test('Wave 33: Canvas2D fallback avoids global leaks with renderStats, CDI3 ParameterGroups map to inspector parameters, and non-looping motion FadeOutTime blends tail smoothly', async () => {
  const ctx2d = {
    clearRect() {},
    save() {},
    restore() {},
    beginPath() {},
    moveTo() {},
    lineTo() {},
    closePath() {},
    clip() {},
    transform() {},
    drawImage() {},
    set globalAlpha(_v) {},
    set globalCompositeOperation(_v) {}
  }
  const values = new Float32Array([0, 0])
  const model = {
    canvasinfo: { CanvasWidth: 200, CanvasHeight: 200, CanvasOriginX: 100, CanvasOriginY: 100, PixelsPerUnit: 100 },
    parameters: {
      count: 2,
      ids: ['ParamAngleX', 'ParamCustomA'],
      minimumValues: new Float32Array([-30, 0]),
      defaultValues: new Float32Array([0, 0]),
      maximumValues: new Float32Array([30, 1]),
      values
    },
    parts: { ids: [], opacities: new Float32Array(0) },
    drawables: {
      count: 2,
      ids: ['mask_d', 'body_d'],
      textureIndices: new Int32Array([0, 0]),
      renderOrders: new Int32Array([0, 1]),
      dynamicFlags: new Uint8Array([1, 1]),
      constantFlags: new Uint8Array([0, 0]),
      opacities: new Float32Array([1, 1]),
      maskCounts: new Int32Array([0, 1]),
      masks: [new Int32Array([]), new Int32Array([0])],
      vertexPositions: [
        new Float32Array([-0.5, -0.5, 0.5, -0.5, 0.5, 0.5, -0.5, 0.5]),
        new Float32Array([-0.5, -0.5, 0.5, -0.5, 0.5, 0.5, -0.5, 0.5])
      ],
      vertexUvs: [
        new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]),
        new Float32Array([0, 0, 1, 0, 1, 1, 0, 1])
      ],
      indices: [new Uint16Array([0, 1, 2, 0, 2, 3]), new Uint16Array([0, 1, 2, 0, 2, 3])]
    }
  }
  const canvas = {
    width: 128,
    height: 128,
    style: {},
    getContext: (t) => (t === '2d' ? ctx2d : null)
  }
  const stage = createLive2DCubismStage({
    canvas,
    getCubismCore: () => ({ Moc: { fromArrayBuffer: () => ({ _release: () => {} }) }, Model: { fromMoc: () => model } }),
    fetchJson: async (url) => {
      if (url.endsWith('.model3.json')) {
        return {
          Version: 3,
          FileReferences: {
            Moc: 'M.moc3',
            Textures: ['t.png'],
            DisplayInfo: 'M.cdi3.json',
            Motions: { Tap: [{ File: 'tap.motion3.json', FadeInTime: 0, FadeOutTime: 0.4 }] }
          }
        }
      }
      if (url.endsWith('.cdi3.json')) {
        return {
          ParameterGroups: [
            { Id: 'ParamGroupFace', GroupId: '', Name: 'Face' },
            { Id: 'ParamGroupFx', GroupId: '', Name: 'FX' }
          ],
          Parameters: [
            { Id: 'ParamAngleX', GroupId: 'ParamGroupFace', Name: 'Angle X' },
            { Id: 'ParamCustomA', GroupId: 'ParamGroupFx', Name: 'Aura' }
          ]
        }
      }
      return {
        Meta: { Duration: 1.0, Loop: false },
        Curves: [{ Target: 'Parameter', Id: 'ParamAngleX', Segments: [0, 20, 0, 1.0, 20] }]
      }
    },
    fetchArrayBuffer: async () => new ArrayBuffer(8),
    loadImage: async () => ({ width: 64, height: 64 }),
    scheduleFrame: () => 1,
    cancelScheduledFrame: () => {}
  })
  await stage.load({ defaultAction: 'Tap', model: { modelJsonUrl: 'file:///w33/M.model3.json', baseUrl: 'file:///w33/' } })
  const insp = stage.getInspectorState()
  assert.equal(insp.rendererKind, 'canvas2d')
  assert.deepEqual(insp.renderStats, {
    maskFboDraws: 0,
    maskFboSkips: 0,
    drawableCount: 2,
    visibleDrawables: 2,
    maskedDrawables: 1,
    anisotropy: 1
  })
  const pFace = insp.parameters.find((p) => p.id === 'ParamAngleX')
  const pFx = insp.parameters.find((p) => p.id === 'ParamCustomA')
  assert.equal(pFace.groupId, 'ParamGroupFace')
  assert.equal(pFace.groupLabel, 'Face')
  assert.equal(pFx.groupId, 'ParamGroupFx')
  assert.equal(pFx.groupLabel, 'FX')
  assert.equal(insp.displayInfoLabels.parameterGroupByParamId.ParamCustomA, 'ParamGroupFx')

  // At t=0.8s of 1.0s non-looping clip with FadeOutTime=0.4s, tail fade weight = (1.0 - 0.8) / 0.4 = 0.5 -> ParamAngleX ~= 10
  stage.seekMotion(800)
  assert.ok(Math.abs(values[0] - 10) < 1.0, `expected non-looping FadeOutTime tail midpoint ~10, got ${values[0]}`)
  stage.dispose()
})
