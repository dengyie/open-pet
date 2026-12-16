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
    enable: (cap) => glCalls.push(['enable', cap]),
    disable: (cap) => glCalls.push(['disable', cap]),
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
  const offsetToBlink = ((4075 - (baseTs % 4200)) + 4200) % 4200
  const blinkCloseTs = baseTs + offsetToBlink
  stage.setLipSync(0.85, 15000)
  let peakLipTs = blinkCloseTs
  for (let ts = blinkCloseTs; ts <= blinkCloseTs + 260; ts += 4) {
    if (Math.abs(Math.sin(ts * 0.024)) > 0.92) {
      peakLipTs = ts
      break
    }
  }
  stage.renderNow(blinkCloseTs)
  const pIdx = (id) => paramIds.indexOf(id)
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
