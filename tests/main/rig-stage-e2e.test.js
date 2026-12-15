const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { fileURLToPath } = require('node:url')

const { loadPetPackFromDirectory } = require('../../packages/shared/runtime/pet-pack-loader.cjs')
const { validateRigDocument } = require('../../packages/shared/runtime/rig/rig-schema.cjs')
const { buildRigSummary, validatePackModelAssets } = require('../../apps/desktop/src/services/pet-pack/pack-validation')
const { createActionService } = require('../../apps/desktop/src/services/action-service')
const { resolveChromiumExecutablePath, runRigStageSmoke } = require('../../scripts/smoke-rig-stage')

const FIXTURE_ROOT = path.resolve(__dirname, '..', 'fixtures', 'rig-packs')

const assertFileUrlExists = (fileUrl, label) => {
  assert.match(fileUrl, /^file:\/\//, `${label} must be a file:// URL`)
  const resolved = fileURLToPath(fileUrl)
  assert.equal(fs.existsSync(resolved), true, `${label} must exist on disk: ${resolved}`)
}

test('all 4 multi-mode rig fixture packs pass loadPetPackFromDirectory, validatePackModelAssets, buildRigSummary, and ActionService URL projection', () => {
  const openDir = path.join(FIXTURE_ROOT, 'live2d-open-mascot')
  const openPack = loadPetPackFromDirectory(openDir)
  assert.equal(openPack.manifest.schemaVersion, 2)
  assert.equal(openPack.manifest.renderMode, 'live2d-open')
  validatePackModelAssets(openPack)
  const openRig = JSON.parse(fs.readFileSync(path.join(openDir, 'rig.json'), 'utf8'))
  assert.equal(validateRigDocument(openRig).ok, true)
  assert.ok(openRig.parts.some((p) => Array.isArray(p.clippingMask) && p.clippingMask.length > 0))
  assert.ok(openRig.parts.some((p) => (p.deformers || []).some((d) => d.points.some((pt) => Boolean(pt.warpGrid)))))
  assert.ok(openRig.physics.some((c) => c.segments >= 2))
  const openSummary = buildRigSummary(openPack)
  assert.ok(openSummary.partCount >= 9)
  assert.equal(openSummary.requiresCubismCore, false)
  const openConfig = createActionService({ loadPetPack: () => openPack }).getConfig()
  assert.equal(openConfig.renderMode, 'live2d-open')
  assertFileUrlExists(openConfig.model.entryUrl, 'live2d-open entryUrl')
  assertFileUrlExists(openConfig.model.previewUrl, 'live2d-open previewUrl')

  const spineDir = path.join(FIXTURE_ROOT, 'skeleton-spine-runner')
  const spinePack = loadPetPackFromDirectory(spineDir)
  assert.equal(spinePack.manifest.schemaVersion, 2)
  assert.equal(spinePack.manifest.renderMode, 'skeleton-spine')
  assert.equal(spinePack.manifest.model.format, 'openpet-rig-v1')
  validatePackModelAssets(spinePack)
  const spineSummary = buildRigSummary(spinePack)
  assert.ok(spineSummary.boneCount >= 10)
  assert.ok(spineSummary.ikCount >= 2)
  assert.equal(spineSummary.requiresCubismCore, false)
  const spineConfig = createActionService({ loadPetPack: () => spinePack }).getConfig()
  assert.equal(spineConfig.renderMode, 'skeleton-spine')
  assertFileUrlExists(spineConfig.model.entryUrl, 'skeleton-spine entryUrl')
  assertFileUrlExists(spineConfig.model.previewUrl, 'skeleton-spine previewUrl')

  const communitySpineDir = path.join(FIXTURE_ROOT, 'community-spine-42')
  assert.equal(fs.existsSync(path.join(communitySpineDir, 'pet.json')), false)
  const communitySpinePack = loadPetPackFromDirectory(communitySpineDir, { allowCommunityAutoDetect: true })
  assert.equal(communitySpinePack.synthesizedManifest, true)
  assert.equal(communitySpinePack.source.type, 'spine-community')
  assert.equal(communitySpinePack.manifest.renderMode, 'skeleton-spine')
  assert.equal(communitySpinePack.manifest.model.format, 'spine-json')
  validatePackModelAssets(communitySpinePack)
  const communitySpineSummary = buildRigSummary(communitySpinePack)
  assert.ok(communitySpineSummary.interopReport)
  assert.ok(communitySpineSummary.interopReport.importedWeightedMeshes >= 1)
  assert.ok(communitySpineSummary.interopReport.rotatedRegions >= 1)
  assert.ok(communitySpineSummary.interopReport.importedIk >= 1)
  assert.deepEqual(communitySpineSummary.interopReport.importedAnimations, ['idle', 'walking', 'jumping'])
  const communitySpineConfig = createActionService({ loadPetPack: () => communitySpinePack }).getConfig()
  assert.equal(communitySpineConfig.renderMode, 'skeleton-spine')
  assertFileUrlExists(communitySpineConfig.model.entryUrl, 'community-spine entryUrl')
  assertFileUrlExists(communitySpineConfig.model.atlasUrl, 'community-spine atlasUrl')
  assert.equal(communitySpineConfig.model.rigData?.format, 'openpet-rig-v1')
  assert.ok(communitySpineConfig.model.rigData?.canvas?.width > 0)
  assert.ok(Array.isArray(communitySpineConfig.model.rigData?.parts) && communitySpineConfig.model.rigData.parts.length >= 4)
  assert.ok(communitySpineConfig.model.rigData?.animations?.idle)

  const cubismDir = path.join(FIXTURE_ROOT, 'community-live2d-cubism')
  assert.equal(fs.existsSync(path.join(cubismDir, 'pet.json')), false)
  const cubismPack = loadPetPackFromDirectory(cubismDir, { allowCommunityAutoDetect: true })
  assert.equal(cubismPack.synthesizedManifest, true)
  assert.equal(cubismPack.source.type, 'live2d-cubism-community')
  assert.equal(cubismPack.manifest.renderMode, 'live2d-cubism')
  validatePackModelAssets(cubismPack)
  const cubismSummary = buildRigSummary(cubismPack, { coreAvailable: false })
  assert.equal(cubismSummary.requiresCubismCore, true)
  assert.equal(cubismSummary.coreAvailable, false)

  // Verify ActionService projects all Cubism asset file:// URLs and optional BYO cubismCoreUrl
  const tempCoreDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-cubism-core-check-'))
  try {
    const fakeCorePath = path.join(tempCoreDir, 'live2dcubismcore.min.js')
    fs.writeFileSync(fakeCorePath, 'window.Live2DCubismCore={Version:{csmGetVersion:()=>5}};', 'utf8')
    const cubismConfig = createActionService({
      loadPetPack: () => cubismPack,
      getCubismCorePath: () => fakeCorePath
    }).getConfig()
    assert.equal(cubismConfig.renderMode, 'live2d-cubism')
    assertFileUrlExists(cubismConfig.model.modelJsonUrl, 'cubism modelJsonUrl')
    assertFileUrlExists(cubismConfig.model.moc3Url, 'cubism moc3Url')
    assertFileUrlExists(cubismConfig.model.physicsUrl, 'cubism physicsUrl')
    assertFileUrlExists(cubismConfig.model.previewUrl, 'cubism previewUrl')
    assert.equal(cubismConfig.model.textureUrls.length, 1)
    assertFileUrlExists(cubismConfig.model.textureUrls[0], 'cubism textureUrls[0]')
    assert.equal(cubismConfig.model.expressionUrls.length, 1)
    assertFileUrlExists(cubismConfig.model.expressionUrls[0].fileUrl, 'cubism expressionUrls[0]')
    assert.ok(cubismConfig.model.motionUrls.Idle?.length >= 1)
    assertFileUrlExists(cubismConfig.model.motionUrls.Idle[0], 'cubism motionUrls.Idle[0]')
    assertFileUrlExists(cubismConfig.cubismCoreUrl, 'cubismCoreUrl')
    assertFileUrlExists(cubismConfig.model.cubismCoreUrl, 'model.cubismCoreUrl')
  } finally {
    fs.rmSync(tempCoreDir, { recursive: true, force: true })
  }
})

test('live Chromium PetStageController renders and hot-switches across live2d-open, skeleton-spine, live2d-cubism, and sprite-atlas with zero errors', async (t) => {
  let chromium = null
  try {
    chromium = require('playwright-core').chromium
  } catch {
    chromium = require('@playwright/test').chromium
  }

  const exe = resolveChromiumExecutablePath(chromium)
  if (!exe) {
    t.skip('Playwright Chromium binary is genuinely absent in this environment')
    return
  }

  const report = await runRigStageSmoke({ chromium, headless: true })
  assert.equal(report.ok, true)
  assert.deepEqual(report.pageErrors, [])
  assert.deepEqual(report.consoleErrors, [])

  assert.ok(report.live2dOpen.idlePixels > 100)
  assert.ok(report.live2dOpen.lookDiffPixels > 20)
  assert.ok(report.live2dOpen.wavingDiffPixels > 20)
  assert.ok(report.live2dOpen.happyDiffPixels > 20)
  assert.ok(report.live2dOpen.speakingDiffPixels > 20)
  assert.equal(report.live2dOpen.headHit.hit, true)
  assert.equal(report.live2dOpen.headHit.areaId, 'head')
  assert.equal(report.live2dOpen.missHit.hit, false)

  assert.ok(report.skeletonSpine.idlePixels > 100)
  assert.ok(report.skeletonSpine.walkDiffPixels > 20)
  assert.ok(report.skeletonSpine.jumpDiffPixels > 20)
  assert.ok(report.skeletonSpine.communityIdlePixels > 100)
  assert.ok(report.skeletonSpine.communityWalkDiffPixels > 20)

  assert.equal(report.cubismMissing.hasCoreMissingDiagnostic, true)
  assert.equal(report.cubismMissing.fallbackMode, 'preview-fallback')
  assert.ok(report.cubismMissing.fallbackPreviewPixels > 100)

  assert.equal(report.cubismCore.globalCoreLoaded, true)
  assert.equal(report.cubismCore.coreAvailable, true)
  assert.equal(report.cubismCore.modelLoaded, true)
  assert.ok(report.cubismCore.idlePixels > 100)
  assert.ok(report.cubismCore.motionDiffPixels > 20)
  assert.equal(report.cubismCore.headHit.hit, true)
  assert.equal(report.cubismCore.headHit.areaId, 'Head')
  assert.equal(report.cubismCore.missHit.hit, false)

  assert.equal(report.roundTrip.spriteCanvasDisplay, 'none')
  assert.notEqual(report.roundTrip.spriteCatDisplay, 'none')
  assert.ok(report.roundTrip.cubismStatsAfterDispose.modelReleased >= 1)
  assert.ok(report.roundTrip.cubismStatsAfterDispose.mocReleased >= 1)
  assert.equal(report.roundTrip.restoredCanvasDisplay, 'block')
  assert.equal(report.roundTrip.restoredCatDisplay, 'none')
  assert.ok(report.roundTrip.restoredPixels > 100)
})
