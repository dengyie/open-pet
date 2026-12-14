const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const sharp = require('sharp')

const { normalizePetPackManifest } = require('../../packages/shared/runtime/pet-pack-schema.cjs')
const { loadPetPackFromDirectory } = require('../../packages/shared/runtime/pet-pack-loader.cjs')
const { detectCommunityPetPack } = require('../../packages/shared/runtime/rig/pet-pack-importers.cjs')
const { buildLive2DOpenRig } = require('../../packages/shared/runtime/rig/auto-rigger.cjs')
const { createPetPackService } = require('../../apps/desktop/src/services/pet-pack-service')
const { createActionService } = require('../../apps/desktop/src/services/action-service')
const { validatePackModelAssets } = require('../../apps/desktop/src/services/pet-pack/pack-validation')

const withTempDir = async (fn) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-v2-schema-'))
  try {
    return await fn(dir)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

const makeSolidPng = (width = 64, height = 64, color = { r: 220, g: 120, b: 140, alpha: 1 }) =>
  sharp({ create: { width, height, channels: 4, background: color } }).png().toBuffer()

test('v1 sprite-atlas manifest normalization omits v2-only fields for full backward compatibility', () => {
  const manifest = normalizePetPackManifest({
    id: 'classic-cat',
    displayName: 'Classic Cat',
    defaultAction: 'idle',
    actions: [{ id: 'idle', sprite: 'sprites/idle.png', frameCount: 2, frameMs: 120, frameWidth: 64, frameHeight: 64, loop: true }]
  })
  assert.equal(manifest.schemaVersion, 1)
  assert.equal(Object.hasOwn(manifest, 'renderMode'), false)
  assert.equal(Object.hasOwn(manifest, 'model'), false)
})

test('normalizes live2d-open, skeleton-spine, and live2d-cubism v2 manifests and rejects unsafe inputs', () => {
  const live2dOpen = normalizePetPackManifest({
    schemaVersion: 2,
    renderMode: 'live2d-open',
    id: 'haru-open',
    model: { entry: 'rig.json', preview: 'preview.png', canvasWidth: 512, canvasHeight: 512 },
    actions: [{ id: 'idle', loop: true, clipId: 'idle' }]
  })
  assert.equal(live2dOpen.renderMode, 'live2d-open')
  assert.equal(live2dOpen.model.entry, 'rig.json')
  assert.equal(live2dOpen.actions[0].sprite, undefined)

  const spine = normalizePetPackManifest({
    schemaVersion: 2,
    renderMode: 'skeleton-spine',
    id: 'spine-chibi',
    model: { format: 'spine-json', entry: 'hero.json', atlas: 'hero.atlas', canvasWidth: 400, canvasHeight: 400 },
    actions: [{ id: 'idle', loop: true, clipId: 'idle' }, { id: 'walking', loop: true, clipId: 'walk' }]
  })
  assert.equal(spine.model.format, 'spine-json')
  assert.equal(spine.model.atlas, 'hero.atlas')

  const cubism = normalizePetPackManifest({
    schemaVersion: 2,
    renderMode: 'live2d-cubism',
    id: 'hiyori-cubism',
    model: { modelJson: 'Hiyori.model3.json', cubismVersion: 5, parameterMap: { mouth: 'ParamMouthOpenY' } },
    actions: [{ id: 'idle', loop: true, motionGroup: 'Idle', motionIndex: 0 }]
  })
  assert.equal(cubism.model.cubismVersion, 5)
  assert.deepEqual(cubism.model.parameterMap, { mouth: 'ParamMouthOpenY' })

  assert.throws(() => normalizePetPackManifest({
    schemaVersion: 1,
    renderMode: 'live2d-open',
    id: 'bad-ver',
    model: { entry: 'rig.json' },
    actions: [{ id: 'idle' }]
  }), /schemaVersion >= 2/)

  assert.throws(() => normalizePetPackManifest({
    schemaVersion: 2,
    renderMode: 'skeleton-spine',
    id: 'missing-atlas',
    model: { format: 'spine-json', entry: 'hero.json' },
    actions: [{ id: 'idle' }]
  }), /model\.atlas is required/)

  assert.throws(() => normalizePetPackManifest({
    schemaVersion: 2,
    renderMode: 'live2d-cubism',
    id: 'bad-traversal',
    model: { modelJson: '../secret.model3.json' },
    actions: [{ id: 'idle' }]
  }), /safe relative path/)
})

test('detectCommunityPetPack auto-detects Live2D .model3.json and Spine .json+.atlas folders and imports via petPackService', async () => {
  await withTempDir(async (root) => {
    const texPng = await makeSolidPng(64, 64)

    // 1. Live2D community folder (no pet.json)
    const l2dDir = path.join(root, 'Hiyori')
    fs.mkdirSync(path.join(l2dDir, 'textures'), { recursive: true })
    fs.writeFileSync(path.join(l2dDir, 'Hiyori.moc3'), Buffer.from('MOC3FAKE'))
    fs.writeFileSync(path.join(l2dDir, 'textures/tex00.png'), texPng)
    fs.writeFileSync(path.join(l2dDir, 'Hiyori.model3.json'), JSON.stringify({
      Version: 4,
      FileReferences: {
        Moc: 'Hiyori.moc3',
        Textures: ['textures/tex00.png'],
        Motions: { Idle: [{ File: 'idle.motion3.json' }] }
      }
    }))

    const detectedL2d = detectCommunityPetPack(l2dDir)
    assert.equal(detectedL2d.detectedFormat, 'live2d-cubism-community')
    const loadedL2d = loadPetPackFromDirectory(l2dDir, { allowCommunityAutoDetect: true })
    assert.equal(loadedL2d.manifest.renderMode, 'live2d-cubism')
    assert.equal(loadedL2d.synthesizedManifest, true)
    validatePackModelAssets(loadedL2d)

    // Missing texture should reject
    const brokenL2d = path.join(root, 'BrokenHiyori')
    fs.cpSync(l2dDir, brokenL2d, { recursive: true })
    fs.rmSync(path.join(brokenL2d, 'textures/tex00.png'))
    assert.throws(() => validatePackModelAssets(loadPetPackFromDirectory(brokenL2d, { allowCommunityAutoDetect: true })), /does not exist/)

    // 2. Spine community folder (no pet.json)
    const spineDir = path.join(root, 'SpineChibi')
    fs.mkdirSync(spineDir, { recursive: true })
    fs.writeFileSync(path.join(spineDir, 'chibi.png'), texPng)
    fs.writeFileSync(path.join(spineDir, 'chibi.atlas'), '\nchibi.png\nsize: 64, 64\nformat: RGBA8888\nbody\n  bounds: 0, 0, 64, 64\n')
    fs.writeFileSync(path.join(spineDir, 'chibi.json'), JSON.stringify({
      skeleton: { spine: '4.2.0', width: 128, height: 128 },
      bones: [{ name: 'root' }, { name: 'torso', parent: 'root', length: 40 }],
      slots: [{ name: 'body', bone: 'torso', attachment: 'body' }],
      skins: [{ name: 'default', attachments: { body: { body: { width: 64, height: 64 } } } }],
      animations: { idle: {}, walk: {} }
    }))

    // Test PetPackService + ActionService end-to-end activation
    let settings = { petPacks: { activePackId: 'legacy-cat', installed: {} } }
    const settingsService = {
      get: () => settings,
      save: (next) => { settings = next; return settings }
    }
    const userPacksDir = path.join(root, 'user-packs')
    const service = createPetPackService({ settingsService, userPacksDir })

    const inspection = await service.inspectPackDirectory(spineDir)
    assert.equal(inspection.valid, true)
    assert.equal(inspection.pack.renderMode, 'skeleton-spine')

    const imported = await service.importPack(inspection.selectionId)
    assert.equal(imported.pack.id, 'chibi')
    assert.equal(fs.existsSync(path.join(userPacksDir, 'chibi', 'pet.json')), true)

    await service.setActivePack('chibi')
    const actionService = createActionService({ petPackService: service })
    const runtimeConfig = actionService.getConfig()
    assert.equal(runtimeConfig.renderMode, 'skeleton-spine')
    assert.match(runtimeConfig.model.entryUrl, /^file:\/\/.*chibi\.json$/)
    assert.match(runtimeConfig.model.atlasUrl, /^file:\/\/.*chibi\.atlas$/)

    // 3. live2d-open manifest validation + missing layer rejection
    const openDir = path.join(root, 'OpenRigPack')
    fs.mkdirSync(path.join(openDir, 'layers'), { recursive: true })
    fs.writeFileSync(path.join(openDir, 'layers/face.png'), texPng)
    fs.writeFileSync(path.join(openDir, 'preview.png'), texPng)
    const openRig = buildLive2DOpenRig({
      layers: [{ id: 'face', image: 'layers/face.png', x: 100, y: 100, width: 120, height: 120 }],
      canvas: { width: 256, height: 256 }
    })
    fs.writeFileSync(path.join(openDir, 'rig.json'), JSON.stringify(openRig))
    fs.writeFileSync(path.join(openDir, 'pet.json'), JSON.stringify({
      schemaVersion: 2,
      renderMode: 'live2d-open',
      id: 'open-rig-pack',
      model: { entry: 'rig.json', preview: 'preview.png', canvasWidth: 256, canvasHeight: 256 },
      defaultAction: 'idle',
      actions: [{ id: 'idle', loop: true, clipId: 'idle' }]
    }))
    validatePackModelAssets(loadPetPackFromDirectory(openDir))

    // 4. live2d-open with Wave 14 warpGrid, clippingMask, blendMode, multi-segment physics
    const richOpenDir = path.join(root, 'RichOpenRigPack')
    fs.mkdirSync(path.join(richOpenDir, 'layers'), { recursive: true })
    fs.writeFileSync(path.join(richOpenDir, 'layers/face.png'), texPng)
    fs.writeFileSync(path.join(richOpenDir, 'layers/eye_l.png'), texPng)
    fs.writeFileSync(path.join(richOpenDir, 'layers/pupil_l.png'), texPng)
    fs.writeFileSync(path.join(richOpenDir, 'layers/front_hair.png'), texPng)
    fs.writeFileSync(path.join(richOpenDir, 'preview.png'), texPng)
    const richRig = buildLive2DOpenRig({
      layers: [
        { id: 'face', image: 'layers/face.png', x: 64, y: 48, width: 128, height: 128 },
        { id: 'eye_l', image: 'layers/eye_l.png', x: 92, y: 92, width: 28, height: 20 },
        { id: 'pupil_l', image: 'layers/pupil_l.png', x: 98, y: 95, width: 14, height: 14 },
        { id: 'front_hair', image: 'layers/front_hair.png', x: 56, y: 32, width: 144, height: 64 }
      ],
      canvas: { width: 256, height: 256 }
    })
    richRig.parts[0].blendMode = 'multiply'
    fs.writeFileSync(path.join(richOpenDir, 'rig.json'), JSON.stringify(richRig))
    fs.writeFileSync(path.join(richOpenDir, 'pet.json'), JSON.stringify({
      schemaVersion: 2,
      renderMode: 'live2d-open',
      id: 'rich-open-rig-pack',
      model: { entry: 'rig.json', preview: 'preview.png', canvasWidth: 256, canvasHeight: 256 },
      defaultAction: 'idle',
      actions: [
        { id: 'idle', loop: true, clipId: 'idle' },
        { id: 'speaking', loop: true, clipId: 'speaking' }
      ]
    }))
    validatePackModelAssets(loadPetPackFromDirectory(richOpenDir))
  })
})
