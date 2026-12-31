const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const http = require('node:http')
const os = require('node:os')
const path = require('node:path')
const { spawnSync, spawn } = require('node:child_process')
const sharp = require('sharp')

const { parseMinimalPsd, writeMinimalPsd } = require('../../examples/plugins/creator-studio/lib/rig-pipeline/psd-layer-reader.cjs')
const { buildFixtureMascotLayers, computeAlphaOccupancyGrid, decomposeCharacterToLayers, normalizeWorkerLayers } = require('../../examples/plugins/creator-studio/lib/rig-pipeline/decompose-backends.cjs')
const { runRigCreationPipeline } = require('../../examples/plugins/creator-studio/lib/rig-pipeline/rig-creator-orchestrator.cjs')
const { buildLive2DOpenRig } = require('../../packages/shared/runtime/rig/auto-rigger.cjs')
const { validateRigDocument } = require('../../packages/shared/runtime/rig/rig-schema.cjs')
const { loadPetPackFromDirectory } = require('../../packages/shared/runtime/pet-pack-loader.cjs')
const { validatePackModelAssets } = require('../../apps/desktop/src/services/pet-pack/pack-validation')

const pluginRoot = path.resolve(__dirname, '../../examples/plugins/creator-studio')

const runPluginCommand = (commandFile, payload, { dataDir, env = {} }) => {
  const res = spawnSync(process.execPath, [path.join(pluginRoot, 'commands', commandFile)], {
    cwd: pluginRoot,
    input: JSON.stringify({ payload }),
    encoding: 'utf-8',
    env: { ...process.env, OPENPET_DATA_DIR: dataDir, ...env }
  })
  assert.equal(res.status, 0, `${commandFile} failed: ${res.stdout}\n${res.stderr}`)
  return JSON.parse(res.stdout)
}

const runPluginCommandAsync = (commandFile, payload, { dataDir, env = {} }) => new Promise((resolve, reject) => {
  const child = spawn(process.execPath, [path.join(pluginRoot, 'commands', commandFile)], {
    cwd: pluginRoot,
    env: { ...process.env, OPENPET_DATA_DIR: dataDir, ...env }
  })
  let stdout = ''
  let stderr = ''
  child.stdout.on('data', (d) => { stdout += d })
  child.stderr.on('data', (d) => { stderr += d })
  child.on('error', reject)
  child.on('close', (code) => {
    if (code !== 0) return reject(new Error(`${commandFile} exited ${code}: ${stdout}\n${stderr}`))
    resolve(JSON.parse(stdout))
  })
  child.stdin.end(JSON.stringify({ payload }))
})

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

test('runRigCreationPipeline builds valid live2d-open and skeleton-spine Pet Pack v2 packages with passing 12-gate QA', async () => {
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

test('Creator Studio full lifecycle create-run -> run-step -> approve-run -> import-approved-pet works for fixture & psd-import rig runs', async () => {
  await withTempDir(async (root) => {
    const dataDir = path.join(root, 'data')
    fs.mkdirSync(dataDir, { recursive: true })
    const humanApproval = {
      approved: true,
      source: 'creator-studio-dashboard',
      approvedAt: '2026-12-15T00:00:00.000Z',
      evidenceVersion: 1
    }

    // 1. live2d-rig + fixture full lifecycle including import-approved-pet
    const created = runPluginCommand('create-run.js', {
      petName: 'Mochi Live2D',
      petId: 'mochi-live2d',
      creationMode: 'live2d-rig',
      decomposeBackend: 'fixture',
      workerConfig: {
        endpointUrl: 'http://127.0.0.1:18080/v1/decompose',
        bearerToken: 'super-secret-token-value'
      }
    }, { dataDir })
    const runId = created.run.runId
    assert.equal(created.run.input.creationMode, 'live2d-rig')
    assert.equal(created.run.input.decomposeBackend, 'fixture')
    // Secret bearerToken must NEVER be persisted in run.json or inputs/config.json
    const runJsonRaw = fs.readFileSync(path.join(dataDir, 'runs', runId, 'run.json'), 'utf-8')
    const configJsonRaw = fs.readFileSync(path.join(dataDir, 'runs', runId, 'inputs', 'config.json'), 'utf-8')
    assert.equal(runJsonRaw.includes('super-secret-token-value'), false)
    assert.equal(configJsonRaw.includes('super-secret-token-value'), false)

    const stepped = runPluginCommand('run-step.js', { runId }, { dataDir })
    assert.equal(stepped.run.status, 'ready_for_review')
    assert.equal(stepped.run.reviewStatus, 'pending')
    assert.equal(stepped.run.rigQa.ok, true)
    assert.equal(stepped.run.rigQa.gates.length, 16)
    assert.equal(fs.existsSync(stepped.run.artifacts.petJson), true)
    assert.equal(fs.existsSync(stepped.run.artifacts.rigJson), true)
    assert.equal(fs.existsSync(stepped.run.artifacts.previewPng), true)
    assert.equal(fs.existsSync(stepped.run.artifacts.qaReport), true)
    assert.equal(fs.existsSync(stepped.run.artifacts.qaContactSheet), true)
    assert.equal(fs.existsSync(path.join(dataDir, 'runs', runId, 'qa', 'report.json')), true)
    assert.equal(fs.existsSync(path.join(dataDir, 'runs', runId, 'qa', 'contact-sheet.png')), true)

    const approved = runPluginCommand('approve-run.js', { runId, humanApproval }, { dataDir })
    assert.equal(approved.run.status, 'approved')

    // Mock bridge for import-approved-pet (bypasses prepareVideoPlayback for renderMode !== sprite-atlas)
    const bridgeCalls = []
    const bridgeServer = http.createServer((req, res) => {
      let body = ''
      req.on('data', (chunk) => { body += chunk })
      req.on('end', () => {
        const parsed = body ? JSON.parse(body) : {}
        bridgeCalls.push({ url: req.url, body: parsed })
        res.setHeader('content-type', 'application/json')
        if (req.url === '/creator/pet-pack/inspect-output') {
          const packDir = path.resolve(dataDir, parsed.dataRelativePath)
          const loaded = loadPetPackFromDirectory(packDir)
          validatePackModelAssets(loaded)
          res.end(JSON.stringify({
            ok: true,
            inspection: {
              valid: true,
              selectionId: 'sel-mochi',
              pack: { id: loaded.manifest.id, displayName: loaded.manifest.displayName, conflict: { installed: false } }
            }
          }))
          return
        }
        if (req.url === '/creator/pet-pack/import-output') {
          res.end(JSON.stringify({
            ok: true,
            imported: { pack: { id: 'mochi-live2d', packageHash: 'hash-mochi' } },
            activated: { activePackId: 'mochi-live2d' }
          }))
          return
        }
        res.statusCode = 404
        res.end(JSON.stringify({ ok: false, error: 'not found' }))
      })
    })
    await new Promise((resolve) => bridgeServer.listen(0, '127.0.0.1', resolve))
    try {
      const port = bridgeServer.address().port
      const imported = await runPluginCommandAsync('import-approved-pet.js', { runId, activate: true }, {
        dataDir,
        env: {
          OPENPET_BRIDGE_URL: `http://127.0.0.1:${port}`,
          OPENPET_BRIDGE_TOKEN: 'test-bridge-token'
        }
      })
      assert.equal(imported.run.status, 'imported')
      assert.equal(imported.run.importedPackId, 'mochi-live2d')
      assert.equal(bridgeCalls[0].body.dataRelativePath, `runs/${runId}/output`)
    } finally {
      bridgeServer.closeAllConnections?.()
      bridgeServer.close()
    }

    // 2. skeleton-spine + psd-import lifecycle + tampered QA rejection
    const rawPart = await sharp({ create: { width: 80, height: 80, channels: 4, background: { r: 180, g: 120, b: 220, alpha: 1 } } }).raw().toBuffer()
    const psdPath = path.join(root, 'spine-chibi.psd')
    fs.writeFileSync(psdPath, writeMinimalPsd({
      width: 256,
      height: 256,
      layers: [
        { name: 'body', left: 88, top: 120, width: 80, height: 80, rgbaBuffer: rawPart },
        { name: 'face', left: 88, top: 40, width: 80, height: 80, rgbaBuffer: rawPart }
      ]
    }))
    const psdCreated = runPluginCommand('create-run.js', {
      petName: 'PSD Spine',
      petId: 'psd-spine',
      creationMode: 'skeleton-spine',
      decomposeBackend: 'psd-import',
      psdPath
    }, { dataDir })
    const psdStepped = runPluginCommand('run-step.js', { runId: psdCreated.run.runId }, { dataDir })
    assert.equal(psdStepped.run.status, 'ready_for_review')
    assert.equal(psdStepped.run.rigQa.renderMode, 'skeleton-spine')

    const psdApproved = runPluginCommand('approve-run.js', { runId: psdCreated.run.runId, humanApproval }, { dataDir })
    assert.equal(psdApproved.run.status, 'approved')

    // Tampered qa/report.json with ok: false must fail approval
    const badCreated = runPluginCommand('create-run.js', {
      petName: 'Bad QA Rig',
      creationMode: 'live2d-rig',
      decomposeBackend: 'fixture'
    }, { dataDir })
    const badStepped = runPluginCommand('run-step.js', { runId: badCreated.run.runId }, { dataDir })
    fs.writeFileSync(badStepped.run.artifacts.qaReport, JSON.stringify({ ok: false, gates: [{ id: 'schema-valid', ok: false }] }))
    const badApprove = spawnSync(process.execPath, [path.join(pluginRoot, 'commands', 'approve-run.js')], {
      cwd: pluginRoot,
      input: JSON.stringify({ payload: { runId: badCreated.run.runId, humanApproval } }),
      encoding: 'utf-8',
      env: { ...process.env, OPENPET_DATA_DIR: dataDir }
    })
    assert.notEqual(badApprove.status, 0)
    assert.match(badApprove.stdout, /Rig QA must pass before approval/)

    // 3. OPENPET_SEETHROUGH_URL + bearerToken failure never leaks secret into run.json or logs
    const srcImg = path.join(root, 'source.png')
    fs.writeFileSync(srcImg, await sharp({ create: { width: 64, height: 64, channels: 4, background: { r: 200, g: 140, b: 100, alpha: 1 } } }).png().toBuffer())
    const secretToken = 'secret-seethrough-bearer-xyz'
    const failServer = http.createServer((_req, res) => {
      res.statusCode = 502
      res.end('upstream error Bearer secret-seethrough-bearer-xyz')
    })
    await new Promise((resolve) => failServer.listen(0, '127.0.0.1', resolve))
    try {
      const failPort = failServer.address().port
      const stCreated = runPluginCommand('create-run.js', {
        petName: 'HTTP Fail',
        creationMode: 'live2d-rig',
        decomposeBackend: 'see-through-http',
        sourceImagePath: srcImg
      }, { dataDir })
      const stRunId = stCreated.run.runId
      await assert.rejects(
        runPluginCommandAsync('run-step.js', { runId: stRunId }, {
          dataDir,
          env: {
            OPENPET_SEETHROUGH_URL: `http://127.0.0.1:${failPort}/v1/decompose`,
            OPENPET_SEETHROUGH_TOKEN: secretToken
          }
        }),
        /See-through worker HTTP 502/
      )
      const persistedRun = fs.readFileSync(path.join(dataDir, 'runs', stRunId, 'run.json'), 'utf-8')
      const persistedLogs = fs.readFileSync(path.join(dataDir, 'runs', stRunId, 'logs', 'events.jsonl'), 'utf-8')
      assert.equal(persistedRun.includes(secretToken), false)
      assert.equal(persistedLogs.includes(secretToken), false)
    } finally {
      failServer.closeAllConnections?.()
      failServer.close()
    }
  })
})

test('parseMinimalPsd decodes ZIP (2) & ZIP-with-prediction (3), lsct folder visibility, blend modes, and clipping chains into openpet-rig-v1', async () => {
  const makePatternRgba = (w, h, seed) => {
    const buf = Buffer.alloc(w * h * 4)
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const idx = (y * w + x) * 4
        buf[idx] = (x * 19 + y * 7 + seed) & 0xff
        buf[idx + 1] = (x * 11 + y * 23 + seed * 3) & 0xff
        buf[idx + 2] = (x * 5 + y * 29 + seed * 7) & 0xff
        buf[idx + 3] = 220
      }
    }
    return buf
  }

  const bodyRgba = makePatternRgba(96, 110, 17)
  const faceRgba = makePatternRgba(96, 96, 41)
  const shadowRgba = makePatternRgba(72, 64, 73)
  const highlightRgba = makePatternRgba(48, 28, 109)
  const eyeLRgba = makePatternRgba(28, 22, 131)
  const pupilLRgba = makePatternRgba(16, 16, 167)
  const hairRgba = makePatternRgba(110, 64, 211)
  const hiddenGuideRgba = makePatternRgba(40, 40, 5)

  // Bottom-to-top Photoshop PSD record order with nested/closed lsct folders, ZIP(2) & ZIP+pred(3), blend modes, and clipping chain
  const psdBuffer = writeMinimalPsd({
    width: 256,
    height: 256,
    layers: [
      { name: '身体', left: 80, top: 120, width: 96, height: 110, compression: 2, rgbaBuffer: bodyRgba },
      // Visible closed folder "HeadGroup" (type=2, visible=true) with Photoshop-style hidden </Layer group> divider (type=3, visible=false)
      { name: '</Layer group>', sectionDividerType: 3, visible: false, width: 0, height: 0 },
      { name: '脸部', left: 80, top: 40, width: 96, height: 96, compression: 3, rgbaBuffer: faceRgba },
      { name: 'face_shadow', left: 88, top: 64, width: 72, height: 64, compression: 3, blendMode: 'mul ', clipping: true, rgbaBuffer: shadowRgba },
      { name: 'face_glow', left: 96, top: 52, width: 48, height: 28, compression: 2, blendMode: 'scrn', clipping: true, rgbaBuffer: highlightRgba },
      { name: '左眼', left: 86, top: 76, width: 28, height: 22, compression: 2, rgbaBuffer: eyeLRgba },
      { name: '左瞳', left: 92, top: 79, width: 16, height: 16, compression: 3, blendMode: 'lddg', clipping: true, rgbaBuffer: pupilLRgba },
      { name: 'HeadGroup', sectionDividerType: 2, visible: true, width: 0, height: 0 },
      // Hidden folder "DraftGuides" (type=1, visible=false) containing visible=true child -> must inherit visible=false
      { name: '</Layer group>', sectionDividerType: 3, visible: true, width: 0, height: 0 },
      { name: 'guide_sketch', left: 20, top: 20, width: 40, height: 40, compression: 2, visible: true, rgbaBuffer: hiddenGuideRgba },
      { name: 'DraftGuides', sectionDividerType: 1, visible: false, width: 0, height: 0 },
      { name: '前髪', left: 72, top: 24, width: 110, height: 64, compression: 3, blendMode: 'mul ', rgbaBuffer: hairRgba }
    ]
  })

  const parsed = parseMinimalPsd(psdBuffer)
  // 4 lsct divider pseudo-layers skipped; 8 drawable layers remain
  assert.equal(parsed.layers.length, 8)
  assert.deepEqual(
    parsed.layers.map((l) => l.name),
    ['身体', '脸部', 'face_shadow', 'face_glow', '左眼', '左瞳', 'guide_sketch', '前髪']
  )

  // Verify exact pixel round-trip for compression 2 (ZIP) and compression 3 (ZIP with horizontal prediction)
  assert.equal(Buffer.compare(parsed.layers[0].rgbaBuffer, bodyRgba), 0)
  assert.equal(Buffer.compare(parsed.layers[1].rgbaBuffer, faceRgba), 0)
  assert.equal(Buffer.compare(parsed.layers[2].rgbaBuffer, shadowRgba), 0)

  // Folder visibility inheritance
  assert.equal(parsed.layers[1].visible, true)
  assert.equal(parsed.layers[1].effectiveVisible, true)
  assert.deepEqual(parsed.layers[1].folderPath, ['HeadGroup'])
  const guideLayer = parsed.layers.find((l) => l.name === 'guide_sketch')
  assert.equal(guideLayer.selfVisible, true)
  assert.equal(guideLayer.visible, false)
  assert.equal(guideLayer.effectiveVisible, false)

  // Blend modes and clipping chain
  assert.equal(parsed.layers[2].blendMode, 'multiply')
  assert.equal(parsed.layers[2].rawBlendMode, 'mul ')
  assert.equal(parsed.layers[2].clippingBaseName, '脸部')
  assert.equal(parsed.layers[3].blendMode, 'screen')
  assert.equal(parsed.layers[3].clippingBaseName, '脸部')
  assert.equal(parsed.layers[5].blendMode, 'add')
  assert.equal(parsed.layers[5].clippingBaseName, '左眼')

  await withTempDir(async (root) => {
    const psdPath = path.join(root, 'artist-cjk.psd')
    fs.writeFileSync(psdPath, psdBuffer)

    // 1) decomposeCharacterToLayers excludes hidden folder layer & preserves blendMode + clippingBaseName
    const decomposed = await decomposeCharacterToLayers({ backend: 'psd-import', psdPath })
    assert.equal(decomposed.layers.some((l) => l.name === 'guide_sketch'), false)
    assert.equal(decomposed.layers.length, 7)

    const rigFromDecomposed = buildLive2DOpenRig({
      layers: decomposed.layers.map((l, idx) => ({ ...l, image: `layers/part_${idx}.png` })),
      canvas: decomposed.canvas
    })
    assert.equal(validateRigDocument(rigFromDecomposed).ok, true)
    const faceId = rigFromDecomposed.parts.find((p) => p.role === 'face' || p.id === 'face').id
    const eyeLId = rigFromDecomposed.parts.find((p) => p.id === 'eye_l').id
    const shadowPart = rigFromDecomposed.parts.find((p) => p.id === 'face_shadow')
    const glowPart = rigFromDecomposed.parts.find((p) => p.id === 'face_glow')
    const pupilPart = rigFromDecomposed.parts.find((p) => p.id === 'pupil_l')
    const hairPart = rigFromDecomposed.parts.find((p) => p.id === 'front_hair')
    assert.equal(shadowPart.blendMode, 'multiply')
    assert.deepEqual(shadowPart.clippingMask, [faceId])
    assert.equal(glowPart.blendMode, 'screen')
    assert.deepEqual(glowPart.clippingMask, [faceId])
    assert.equal(pupilPart.blendMode, 'add')
    assert.deepEqual(pupilPart.clippingMask, [eyeLId])
    assert.equal(hairPart.blendMode, 'multiply')

    // 2) Full runRigCreationPipeline propagates everything end-to-end into output/rig.json and passes 7-gate QA
    const outDir = path.join(root, 'artist-pack')
    const pipeResult = await runRigCreationPipeline({
      creationMode: 'live2d-rig',
      decomposeBackend: 'psd-import',
      psdPath,
      outputDir: outDir,
      petId: 'artist-cjk-pet',
      displayName: 'Artist CJK Pet'
    })
    assert.equal(pipeResult.ok, true)
    assert.equal(pipeResult.qa.gates.every((g) => g.ok), true)

    const emittedRig = JSON.parse(fs.readFileSync(path.join(outDir, 'rig.json'), 'utf-8'))
    assert.equal(validateRigDocument(emittedRig).ok, true)
    assert.equal(emittedRig.parts.length, 7)
    assert.equal(emittedRig.parts.find((p) => p.id === 'face_shadow').blendMode, 'multiply')
    assert.deepEqual(emittedRig.parts.find((p) => p.id === 'face_shadow').clippingMask, [faceId])
    assert.equal(emittedRig.parts.find((p) => p.id === 'face_glow').blendMode, 'screen')
    assert.deepEqual(emittedRig.parts.find((p) => p.id === 'face_glow').clippingMask, [faceId])
    assert.equal(emittedRig.parts.find((p) => p.id === 'pupil_l').blendMode, 'add')
    assert.deepEqual(emittedRig.parts.find((p) => p.id === 'pupil_l').clippingMask, [eyeLId])
  })
})

test('decompose-backends computes alphaBbox & alphaGrid and orchestrator emits motion speeds, sit/peek clips, and 12-gate QA metrics', async () => {
  // 1) alphaBbox & alphaGrid for opaque sub-region and transparent fallback
  const subOpaquePng = await sharp({
    create: { width: 64, height: 64, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } }
  }).composite([{
    input: await sharp({ create: { width: 20, height: 24, channels: 4, background: { r: 255, g: 120, b: 90, alpha: 1 } } }).png().toBuffer(),
    left: 12,
    top: 8
  }]).png().toBuffer()
  const emptyPng = await sharp({
    create: { width: 48, height: 48, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } }
  }).png().toBuffer()

  const normalized = await normalizeWorkerLayers({
    layers: [
      { id: 'face', x: 50, y: 40, pngBuffer: subOpaquePng },
      { id: 'accessory', x: 10, y: 10, pngBuffer: emptyPng }
    ]
  }, 256, 256)
  assert.deepEqual(normalized[0].alphaBbox, { x: 12, y: 8, width: 20, height: 24 })
  assert.equal(normalized[0].alphaGrid.cols, 8)
  assert.equal(normalized[0].alphaGrid.rows, 8)
  assert.equal(normalized[0].alphaGrid.cells.length, 64)
  assert.ok(normalized[0].alphaGrid.cells.some((c) => c === 0), 'sub-region alphaGrid should contain empty cells')
  assert.ok(normalized[0].alphaGrid.cells.some((c) => c === 1), 'sub-region alphaGrid should contain occupied cells')
  assert.deepEqual(normalized[1].alphaBbox, { x: 0, y: 0, width: 48, height: 48 })
  assert.equal(normalized[1].alphaGrid.cells.every((c) => c === 1), true, 'transparent fallback grid must be all 1s')

  const undersizedGrid = computeAlphaOccupancyGrid(Buffer.alloc(4), 16, 16, 6, 6)
  assert.equal(undersizedGrid.cells.length, 36)
  assert.equal(undersizedGrid.cells.every((c) => c === 1), true)

  const fixture = await buildFixtureMascotLayers()
  for (const layer of fixture.layers) {
    assert.ok(layer.alphaBbox && layer.alphaBbox.width > 0 && layer.alphaBbox.height > 0, `fixture ${layer.id} missing alphaBbox`)
    assert.ok(layer.alphaGrid && layer.alphaGrid.cells.length === 64, `fixture ${layer.id} missing alphaGrid`)
  }

  await withTempDir(async (root) => {
    // 2) layersDir backend also computes alphaBbox and alphaGrid
    const layersDir = path.join(root, 'layered-pngs')
    fs.mkdirSync(layersDir, { recursive: true })
    fs.writeFileSync(path.join(layersDir, 'body.png'), await sharp({ create: { width: 96, height: 110, channels: 4, background: { r: 70, g: 120, b: 190, alpha: 1 } } }).png().toBuffer())
    fs.writeFileSync(path.join(layersDir, 'face.png'), subOpaquePng)
    fs.writeFileSync(path.join(layersDir, 'layers.json'), JSON.stringify({
      canvas: { width: 256, height: 256 },
      layers: [
        { id: 'body', name: 'body', file: 'body.png', x: 80, y: 110, zIndex: 0 },
        { id: 'face', name: 'face', file: 'face.png', x: 96, y: 40, zIndex: 1 }
      ]
    }))
    const dirDecomposed = await decomposeCharacterToLayers({ backend: 'psd-import', layersDir })
    assert.deepEqual(dirDecomposed.layers[1].alphaBbox, { x: 12, y: 8, width: 20, height: 24 })
    assert.equal(dirDecomposed.layers[1].alphaGrid.cells.length, 64)
    assert.ok(dirDecomposed.layers[1].alphaGrid.cells.some((c) => c === 0))

    // 3) Orchestrator emits realistic motion speeds, interaction clips, and QA metrics without leaking proportionClass into rig.json
    const spineOut = path.join(root, 'spine-wave19')
    const res = await runRigCreationPipeline({
      creationMode: 'skeleton-spine',
      decomposeBackend: 'fixture',
      outputDir: spineOut,
      petId: 'wave19-spine',
      displayName: 'Wave 19 Spine'
    })
    assert.equal(res.ok, true)

    const actionById = new Map(res.manifest.actions.map((a) => [a.id, a]))
    assert.deepEqual(actionById.get('walking')?.motion, { type: 'run', speed: 85 })
    assert.deepEqual(actionById.get('running-right')?.motion, { type: 'run', direction: 1, speed: 175 })
    assert.deepEqual(actionById.get('running-left')?.motion, { type: 'run', direction: -1, speed: 175 })
    assert.deepEqual(actionById.get('jumping')?.motion, { type: 'jump', height: 76 })
    for (const interactionId of ['sit', 'peek', 'petted', 'dragged', 'sleepy']) {
      assert.ok(actionById.has(interactionId), `missing manifest action ${interactionId}`)
    }

    const rigJson = JSON.parse(fs.readFileSync(path.join(spineOut, 'rig.json'), 'utf-8'))
    assert.equal(validateRigDocument(rigJson).ok, true)
    assert.equal(Object.hasOwn(rigJson, 'proportionClass'), false)
    assert.ok(rigJson.parts.some((p) => Math.abs(p.pivotY - 0.5) > 1e-4))
    for (const clipId of ['dizzy', 'curious', 'stretch', 'nod', 'sit', 'peek']) {
      assert.ok(rigJson.animations[clipId], `missing animation ${clipId}`)
    }
    assert.ok(Array.isArray(rigJson.hitAreas.find((h) => h.id === 'head')?.partIds))

    const qaReport = JSON.parse(fs.readFileSync(path.join(spineOut, 'qa', 'report.json'), 'utf-8'))
    assert.equal(qaReport.ok, true)
    assert.equal(qaReport.gates.length, 16)
    assert.ok(['chibi', 'standard', 'tall'].includes(qaReport.metrics.proportionClass))
    assert.ok(qaReport.metrics.pivotsConfigured > 0)
    assert.ok(Number.isFinite(qaReport.metrics.locomotionDiff) && qaReport.metrics.locomotionDiff > 0)
    assert.equal(qaReport.metrics.facingMirrorOk, true)
    assert.ok(Number.isFinite(qaReport.metrics.transitionMaxCentroidJump))
    assert.ok(Number.isFinite(qaReport.metrics.impulsePeakAngle) && qaReport.metrics.impulsePeakAngle > 0.05)
    assert.ok(Number.isFinite(qaReport.metrics.impulseSettleRatio))
    assert.ok(Number.isFinite(qaReport.metrics.contourUtilization) && qaReport.metrics.contourUtilization > 0 && qaReport.metrics.contourUtilization < 1)
    assert.equal(qaReport.metrics.layeredBlendFinite, true)
    assert.ok(Number.isFinite(qaReport.metrics.layeredDiff) && qaReport.metrics.layeredDiff > 0)

    const loaded = loadPetPackFromDirectory(spineOut)
    validatePackModelAssets(loaded)
  })
})

test('Wave 22: backend-runner supplies default rig-provider-bridge for api-multiscale and hybrid-quality without external injection', async () => {
  const { runGenerationStep } = require('../../examples/plugins/creator-studio/lib/backend-runner')
  await withTempDir(async (root) => {
    const dataDir = path.join(root, 'data')
    fs.mkdirSync(dataDir, { recursive: true })
    const portraitPng = await sharp({
      create: { width: 256, height: 256, channels: 4, background: { r: 140, g: 165, b: 210, alpha: 1 } }
    }).png().toBuffer()
    const sourceImagePath = path.join(root, 'portrait.png')
    fs.writeFileSync(sourceImagePath, portraitPng)

    // 1. api-multiscale via runGenerationStep with NO injected providerBridge
    const created = runPluginCommand('create-run.js', {
      petName: 'Auto Bridge Pet',
      petId: 'auto-bridge-pet',
      creationMode: 'live2d-rig',
      decomposeBackend: 'api-multiscale',
      sourceImagePath
    }, { dataDir })
    const result = await runGenerationStep({
      dataDir,
      runId: created.run.runId
    })
    assert.equal(result.run.status, 'ready_for_review')
    assert.equal(result.run.decomposeBackend, 'api-multiscale')
    assert.equal(result.run.rigQa.ok, true, JSON.stringify(result.run.rigQa.gates))
    assert.equal(result.run.rigQa.gates.length, 16)

    // 2. hybrid-quality via runGenerationStep with mocked worker HTTP & NO injected providerBridge
    const partBuf = await sharp({
      create: { width: 64, height: 64, channels: 4, background: { r: 220, g: 180, b: 165, alpha: 1 } }
    }).png().toBuffer()
    const workerServer = http.createServer((req, res) => {
      let body = ''
      req.on('data', (c) => { body += c })
      req.on('end', () => {
        res.setHeader('content-type', 'application/json')
        res.end(JSON.stringify({
          canvas: { width: 256, height: 256 },
          landmarks: { headCenter: { x: 128, y: 80 } },
          layers: [
            { id: 'body', role: 'body', x: 80, y: 110, width: 96, height: 110, zIndex: 1, pngBase64: partBuf.toString('base64') },
            { id: 'face', role: 'face', x: 84, y: 40, width: 88, height: 84, zIndex: 5, pngBase64: partBuf.toString('base64') }
          ]
        }))
      })
    })
    await new Promise((resolve) => workerServer.listen(0, '127.0.0.1', resolve))
    try {
      const port = workerServer.address().port
      const createdHybrid = runPluginCommand('create-run.js', {
        petName: 'Hybrid Bridge Pet',
        petId: 'hybrid-bridge-pet',
        creationMode: 'live2d-rig',
        decomposeBackend: 'hybrid-quality',
        sourceImagePath
      }, { dataDir })
      const hybridRes = await runGenerationStep({
        dataDir,
        runId: createdHybrid.run.runId,
        workerConfig: { endpointUrl: `http://127.0.0.1:${port}/decompose` }
      })
      assert.equal(hybridRes.run.status, 'ready_for_review')
      assert.equal(hybridRes.run.decomposeBackend, 'hybrid-quality')
      assert.equal(hybridRes.run.rigQa.ok, true, JSON.stringify(hybridRes.run.rigQa.gates))
      assert.equal(hybridRes.run.rigQa.gates.length, 16)
    } finally {
      workerServer.closeAllConnections?.()
      workerServer.close()
    }
  })
})
