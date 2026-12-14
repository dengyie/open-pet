const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const sharp = require('sharp')

const { parseMinimalPsd, writeMinimalPsd } = require('../../examples/plugins/creator-studio/lib/rig-pipeline/psd-layer-reader.cjs')
const { decomposeCharacterToLayers } = require('../../examples/plugins/creator-studio/lib/rig-pipeline/decompose-backends.cjs')
const { runRigCreationPipeline } = require('../../examples/plugins/creator-studio/lib/rig-pipeline/rig-creator-orchestrator.cjs')
const { loadPetPackFromDirectory } = require('../../packages/shared/runtime/pet-pack-loader.cjs')
const { validatePackModelAssets } = require('../../apps/desktop/src/services/pet-pack/pack-validation')

const withTempDir = async (fn) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-rig-creator-'))
  try {
    return await fn(dir)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

test('writeMinimalPsd and parseMinimalPsd round-trip layered RGBA PSDs cleanly', async () => {
  const faceBuf = await sharp({ create: { width: 64, height: 64, channels: 4, background: { r: 240, g: 200, b: 180, alpha: 1 } } }).raw().toBuffer()
  const hairBuf = await sharp({ create: { width: 72, height: 48, channels: 4, background: { r: 80, g: 70, b: 140, alpha: 1 } } }).raw().toBuffer()
  const psd = writeMinimalPsd({
    width: 256,
    height: 256,
    layers: [
      { name: 'face', left: 96, top: 64, width: 64, height: 64, opacity: 1, visible: true, rgbaBuffer: faceBuf },
      { name: 'front_hair', left: 92, top: 48, width: 72, height: 48, opacity: 0.9, visible: true, rgbaBuffer: hairBuf }
    ]
  })
  const parsed = parseMinimalPsd(psd)
  assert.equal(parsed.width, 256)
  assert.equal(parsed.height, 256)
  assert.equal(parsed.layers.length, 2)
  assert.equal(parsed.layers[0].name, 'face')
  assert.equal(parsed.layers[1].name, 'front_hair')
  assert.equal(parsed.layers[0].rgbaBuffer[0], 240)
})

test('runRigCreationPipeline builds valid live2d-open and skeleton-spine Pet Pack v2 packages with passing 7-gate QA', async () => {
  await withTempDir(async (root) => {
    const l2dOut = path.join(root, 'live2d-pet')
    const l2dRes = await runRigCreationPipeline({
      creationMode: 'live2d-rig',
      decomposeBackend: 'fixture',
      outputDir: l2dOut,
      petId: 'fixture-live2d-pet',
      displayName: 'Fixture Live2D Pet'
    })
    assert.equal(l2dRes.ok, true)
    assert.equal(l2dRes.renderMode, 'live2d-open')
    assert.equal(l2dRes.qa.gates.every((g) => g.ok), true)
    assert.equal(fs.existsSync(path.join(l2dOut, 'qa/contact-sheet.png')), true)
    assert.equal(fs.existsSync(path.join(l2dOut, 'preview.png')), true)

    const loadedL2d = loadPetPackFromDirectory(l2dOut)
    assert.equal(loadedL2d.manifest.renderMode, 'live2d-open')
    validatePackModelAssets(loadedL2d)

    const spineOut = path.join(root, 'spine-pet')
    const spineRes = await runRigCreationPipeline({
      creationMode: 'skeleton-spine',
      decomposeBackend: 'fixture',
      outputDir: spineOut,
      petId: 'fixture-spine-pet',
      displayName: 'Fixture Spine Pet'
    })
    assert.equal(spineRes.ok, true)
    assert.equal(spineRes.renderMode, 'skeleton-spine')
    assert.ok(spineRes.manifest.actions.some((a) => a.id === 'walking'))
    assert.ok(spineRes.manifest.actions.some((a) => a.id === 'jumping' && a.motion?.type === 'jump'))
    validatePackModelAssets(loadPetPackFromDirectory(spineOut))
  })
})

test('decomposeCharacterToLayers supports psd-import, mocked see-through-http, api-multiscale, hybrid-quality, and clean AbortSignal cancellation', async () => {
  await withTempDir(async (root) => {
    const pngPart = await sharp({ create: { width: 80, height: 80, channels: 4, background: { r: 120, g: 180, b: 220, alpha: 1 } } }).png().toBuffer()
    const rawPart = await sharp({ create: { width: 80, height: 80, channels: 4, background: { r: 220, g: 160, b: 140, alpha: 1 } } }).raw().toBuffer()
    const psdPath = path.join(root, 'sample.psd')
    const srcPng = path.join(root, 'portrait.png')
    fs.writeFileSync(srcPng, pngPart)
    fs.writeFileSync(psdPath, writeMinimalPsd({
      width: 256,
      height: 256,
      layers: [
        { name: 'body', left: 88, top: 120, width: 80, height: 80, rgbaBuffer: rawPart },
        { name: 'face', left: 88, top: 40, width: 80, height: 80, rgbaBuffer: rawPart }
      ]
    }))

    const psdOut = path.join(root, 'psd-rig-out')
    const psdResult = await runRigCreationPipeline({
      creationMode: 'live2d-rig',
      decomposeBackend: 'psd-import',
      psdPath,
      outputDir: psdOut,
      petId: 'psd-imported-pet'
    })
    assert.equal(psdResult.ok, true)
    assert.equal(psdResult.decomposeBackend, 'psd-import')

    const httpDecomposed = await decomposeCharacterToLayers({
      backend: 'see-through-http',
      sourceImagePath: srcPng,
      workerConfig: {
        endpointUrl: 'http://127.0.0.1:18999/decompose',
        fetchImpl: async () => ({
          ok: true,
          json: async () => ({
            canvas: { width: 256, height: 256 },
            landmarks: { headCenter: { x: 128, y: 90 } },
            layers: [{ id: 'face', x: 64, y: 32, pngBase64: pngPart.toString('base64') }]
          })
        })
      }
    })
    assert.equal(httpDecomposed.backend, 'see-through-http')
    assert.equal(httpDecomposed.layers[0].id, 'face')

    const hybridDecomposed = await decomposeCharacterToLayers({
      backend: 'hybrid-quality',
      sourceImagePath: srcPng,
      workerConfig: {
        endpointUrl: 'http://127.0.0.1:18999/decompose',
        fetchImpl: async () => ({
          ok: true,
          json: async () => ({
            canvas: { width: 256, height: 256 },
            layers: [{ id: 'face', x: 64, y: 32, pngBase64: pngPart.toString('base64') }]
          })
        })
      },
      providerBridge: {
        refineFacialLayers: async () => ({
          layers: [{ id: 'pupil_l', x: 96, y: 72, pngBase64: pngPart.toString('base64') }]
        })
      }
    })
    assert.equal(hybridDecomposed.backend, 'hybrid-quality')
    assert.equal(hybridDecomposed.layers.length, 2)

    const apiDecomposed = await decomposeCharacterToLayers({
      backend: 'api-multiscale',
      sourceImagePath: srcPng,
      providerBridge: {
        detectLandmarks: async () => ({ headCenter: { x: 128, y: 90 } }),
        decomposeSingleHopLayers: async () => ({
          layers: [{ id: 'head', x: 40, y: 30, pngBase64: pngPart.toString('base64') }]
        })
      }
    })
    assert.equal(apiDecomposed.backend, 'api-multiscale')
    assert.equal(apiDecomposed.landmarks.headCenter.x, 128)

    // Cancellation leaves zero partial output
    const controller = new AbortController()
    controller.abort()
    const canceledDir = path.join(root, 'canceled-pack')
    await assert.rejects(
      runRigCreationPipeline({
        creationMode: 'live2d-rig',
        decomposeBackend: 'fixture',
        outputDir: canceledDir,
        signal: controller.signal
      }),
      /canceled/i
    )
    assert.equal(fs.existsSync(canceledDir), false)
  })
})
