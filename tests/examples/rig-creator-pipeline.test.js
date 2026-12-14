const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const http = require('node:http')
const os = require('node:os')
const path = require('node:path')
const { spawnSync, spawn } = require('node:child_process')
const sharp = require('sharp')

const { parseMinimalPsd, writeMinimalPsd } = require('../../examples/plugins/creator-studio/lib/rig-pipeline/psd-layer-reader.cjs')
const { decomposeCharacterToLayers } = require('../../examples/plugins/creator-studio/lib/rig-pipeline/decompose-backends.cjs')
const { runRigCreationPipeline } = require('../../examples/plugins/creator-studio/lib/rig-pipeline/rig-creator-orchestrator.cjs')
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
    assert.equal(stepped.run.rigQa.gates.length, 7)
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
