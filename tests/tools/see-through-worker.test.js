'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const fs = require('node:fs')
const http = require('node:http')
const os = require('node:os')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const sharp = require('sharp')

const { buildFixtureMascotLayers, decomposeCharacterToLayers } = require('../../examples/plugins/creator-studio/lib/rig-pipeline/decompose-backends.cjs')
const { runRigCreationPipeline } = require('../../examples/plugins/creator-studio/lib/rig-pipeline/rig-creator-orchestrator.cjs')
const { loadPetPackFromDirectory } = require('../../packages/shared/runtime/pet-pack-loader.cjs')
const { validatePackModelAssets } = require('../../apps/desktop/src/services/pet-pack/pack-validation')

const REPO_ROOT = path.resolve(__dirname, '../..')
const WORKER_DIR = path.join(REPO_ROOT, 'tools', 'see-through-worker')

const EXPECTED_QA_GATES = [
  'schema-valid',
  'mesh-integrity',
  'alpha-coverage',
  'motion-distinctness',
  'physics-stability',
  'ik-validity',
  'hit-areas-valid',
  'facing-mirror-symmetry',
  'curve-transition-smoothness',
  'secondary-motion-response',
  'mesh-contour-efficiency',
  'layered-blend-stability',
  'keyform-2d-continuity',
  'viseme-lip-sync-articulation',
  'part-opacity-and-pose-switching',
  'camera-framing-bounds-integrity'
]

const withTempDir = async (fn) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-seethrough-worker-'))
  try {
    return await fn(dir)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

const verifyBearerAuth = (headerValue, expectedToken) => {
  if (!expectedToken) return true
  if (typeof headerValue !== 'string') return false
  const parts = headerValue.split(' ')
  if (parts.length !== 2 || parts[0].toLowerCase() !== 'bearer') return false
  const provided = Buffer.from(parts[1].trim(), 'utf8')
  const expected = Buffer.from(expectedToken, 'utf8')
  if (provided.length !== expected.length) return false
  return crypto.timingSafeEqual(provided, expected)
}

const startMockSeeThroughWorker = async ({
  apiToken = '',
  mode = 'low-vram-rtx-8gb',
  device = 'cuda',
  vramMb = 8192,
  delayMs = 0
} = {}) => {
  const fixture = await buildFixtureMascotLayers()
  const requests = []

  const server = http.createServer((req, res) => {
    const chunks = []
    req.on('data', (c) => chunks.push(c))
    req.on('end', async () => {
      try {
        if (delayMs > 0) {
          await new Promise((resolve) => setTimeout(resolve, delayMs))
        }
        if (res.writableEnded || req.destroyed) return

        requests.push({
          method: req.method,
          url: req.url,
          authorization: req.headers.authorization || ''
        })

        if (!verifyBearerAuth(req.headers.authorization, apiToken)) {
          res.writeHead(401, { 'content-type': 'application/json' })
          res.end(JSON.stringify({ ok: false, detail: 'Invalid bearer token' }))
          return
        }

        if (req.method === 'GET' && req.url === '/health') {
          res.writeHead(200, { 'content-type': 'application/json' })
          res.end(JSON.stringify({
            ok: true,
            engine: 'see-through',
            device,
            vramMb,
            freeVramMb: Math.max(0, vramMb - 768),
            mode,
            modelStatus: mode === 'mock' ? 'mock' : 'loaded'
          }))
          return
        }

        if (req.method === 'POST' && req.url === '/v1/decompose') {
          const rawBody = Buffer.concat(chunks).toString('utf8')
          const body = rawBody ? JSON.parse(rawBody) : {}
          if (typeof body.imageBase64 !== 'string' || !body.imageBase64) {
            res.writeHead(400, { 'content-type': 'application/json' })
            res.end(JSON.stringify({ detail: 'imageBase64 is required' }))
            return
          }
          if (body.imageBase64.length > 16_000_000) {
            res.writeHead(413, { 'content-type': 'application/json' })
            res.end(JSON.stringify({ detail: 'imageBase64 exceeds 16MB limit' }))
            return
          }
          const maxLayers = Math.max(1, Math.min(32, Number(body.maxLayers || 23)))
          res.writeHead(200, { 'content-type': 'application/json' })
          res.end(JSON.stringify({
            canvas: fixture.canvas,
            landmarks: fixture.landmarks,
            layers: fixture.layers.slice(0, maxLayers).map((layer) => ({
              id: layer.id,
              name: layer.name,
              role: layer.role,
              x: layer.x,
              y: layer.y,
              width: layer.width,
              height: layer.height,
              zIndex: layer.zIndex,
              opacity: 1,
              visible: true,
              pngBase64: layer.pngBuffer.toString('base64')
            }))
          }))
          return
        }

        res.writeHead(404, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ detail: 'Not found' }))
      } catch (err) {
        if (!res.writableEnded) {
          res.writeHead(500, { 'content-type': 'application/json' })
          res.end(JSON.stringify({ detail: err.message }))
        }
      }
    })
  })

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = server.address().port
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    decomposeUrl: `http://127.0.0.1:${port}/v1/decompose`,
    requests,
    close: async () => {
      server.closeAllConnections?.()
      await new Promise((resolve) => server.close(resolve))
    }
  }
}

test('tools/see-through-worker files satisfy structural contract, zero-secret hygiene, and Python syntax', () => {
  const serverPyPath = path.join(WORKER_DIR, 'server.py')
  const colabWorkerPath = path.join(WORKER_DIR, 'colab_worker.py')
  const notebookPath = path.join(WORKER_DIR, 'colab_quickstart.ipynb')
  const requirementsPath = path.join(WORKER_DIR, 'requirements.txt')
  const readmePath = path.join(WORKER_DIR, 'README.md')

  for (const filePath of [serverPyPath, colabWorkerPath, notebookPath, requirementsPath, readmePath]) {
    assert.equal(fs.existsSync(filePath), true, `Missing deliverable: ${filePath}`)
  }

  const serverSrc = fs.readFileSync(serverPyPath, 'utf8')
  assert.match(serverSrc, /hmac\.compare_digest/)
  assert.match(serverSrc, /MAX_IMAGE_BASE64_BYTES\s*=\s*16_000_000/)
  assert.match(serverSrc, /enable_sequential_cpu_offload/)
  assert.match(serverSrc, /@app\.get\(["']\/health["']/)
  assert.match(serverSrc, /@app\.post\(["']\/v1\/decompose["']/)
  assert.match(serverSrc, /SEETHROUGH_API_TOKEN/)
  assert.match(serverSrc, /SEETHROUGH_MODE/)
  assert.match(serverSrc, /low-vram-rtx-8gb/)

  const colabSrc = fs.readFileSync(colabWorkerPath, 'utf8')
  assert.match(colabSrc, /SEETHROUGH_RELAY_URL/)
  assert.match(colabSrc, /SEETHROUGH_RELAY_TOKEN/)
  assert.match(colabSrc, /\/worker\/next/)
  assert.match(colabSrc, /\/worker\/result\//)
  assert.match(colabSrc, /127\.0\.0\.1/)

  const notebook = JSON.parse(fs.readFileSync(notebookPath, 'utf8'))
  assert.equal(notebook.nbformat, 4)
  assert.ok(Array.isArray(notebook.cells) && notebook.cells.length >= 4)

  const readmeSrc = fs.readFileSync(readmePath, 'utf8')
  assert.match(readmeSrc, /Apache-2\.0/)
  assert.match(readmeSrc, /low-vram-rtx-8gb/)
  assert.match(readmeSrc, /Live2D & Rig Worker/)

  // Verify no hardcoded non-loopback IP addresses, emails, or credential literals
  for (const content of [serverSrc, colabSrc, JSON.stringify(notebook), readmeSrc]) {
    assert.equal(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/.test(content), false, 'Found email address in worker kit')
    assert.equal(/\bsk-[A-Za-z0-9]{16,}\b/.test(content), false, 'Found secret token pattern in worker kit')
    const ips = content.match(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g) || []
    for (const ip of ips) {
      assert.equal(ip, '127.0.0.1', `Unexpected non-loopback IP in worker kit: ${ip}`)
    }
  }

  // Optional Python compile check when Python 3 is installed on PATH
  for (const pyBin of ['python3', 'python']) {
    const probe = spawnSync(pyBin, ['--version'], { encoding: 'utf8' })
    if (probe.status === 0) {
      const compiled = spawnSync(pyBin, ['-m', 'py_compile', serverPyPath, colabWorkerPath], { encoding: 'utf8' })
      assert.equal(compiled.status, 0, `py_compile failed via ${pyBin}: ${compiled.stderr}`)
      break
    }
  }
})

test('POST /settings/rig-worker/test /health handshake handles authenticated, 401 unauthorized, and error token redaction', async () => {
  const { createRouter } = await import('../../services/backend/http/router.js')
  const middleware = await import('../../services/backend/http/middleware.js')
  const settingsRoutes = await import('../../services/backend/routes/settings.js')

  const secretToken = 'seethrough-test-secret-7744'
  let storedToken = ''
  const secrets = {
    get: () => storedToken,
    set: async (_id, token) => {
      storedToken = token
      return { configured: true, maskedTail: '…' + token.slice(-4) }
    },
    clear: async () => {
      storedToken = ''
      return { configured: false, maskedTail: '' }
    },
    sanitizeLogValue: (val) => (storedToken ? String(val).split(storedToken).join('[REDACTED]') : val)
  }

  const worker = await startMockSeeThroughWorker({
    apiToken: secretToken,
    mode: 'low-vram-rtx-8gb',
    device: 'cuda',
    vramMb: 8192
  })

  const router = createRouter({ basePath: '/api/v1' })
  let storeState = { version: 1, values: { rigWorker: { seeThroughUrl: '', timeoutMs: 180000 } } }
  const store = {
    read: () => structuredClone(storeState),
    patch: ({ ifVersion, patch }) => {
      if (ifVersion !== storeState.version) throw new middleware.ApiError('CONFLICT', 'version mismatch')
      storeState = { version: storeState.version + 1, values: { ...storeState.values, ...patch } }
      return { version: storeState.version, changedPaths: Object.keys(patch) }
    }
  }
  router.use(middleware.requestId())
  router.use(middleware.errorBoundary())
  router.use(middleware.loopbackOnly())
  router.use(middleware.jsonBody())
  settingsRoutes.registerSettingsRoutes({
    router,
    store,
    secrets,
    fetchImpl: async (url, init) => {
      if (url.includes('trigger-leak-error')) {
        throw new Error(`connect failed using Bearer ${storedToken}`)
      }
      return fetch(url, init)
    }
  })

  const backendServer = http.createServer((req, res) => void router.handle(req, res))
  await new Promise((resolve) => backendServer.listen(0, '127.0.0.1', resolve))
  const backendBase = `http://127.0.0.1:${backendServer.address().port}/api/v1`

  try {
    // 1. Reject empty/malformed token save
    const badPut = await fetch(`${backendBase}/settings/rig-worker/token`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token: '   ' })
    })
    assert.equal(badPut.status, 400)

    // 2. Unauthorized probe without token -> 401 from worker -> ok: false, statusCode: 401
    const unauthRes = await fetch(`${backendBase}/settings/rig-worker/test`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ seeThroughUrl: worker.baseUrl })
    })
    assert.equal(unauthRes.status, 200)
    const unauthJson = await unauthRes.json()
    assert.equal(unauthJson.data.ok, false)
    assert.equal(unauthJson.data.statusCode, 401)
    assert.equal(unauthJson.data.hasToken, false)

    // 3. Store valid token & probe authenticated /health
    const putRes = await fetch(`${backendBase}/settings/rig-worker/token`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token: secretToken })
    })
    assert.equal(putRes.status, 200)

    const okRes = await fetch(`${backendBase}/settings/rig-worker/test`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ seeThroughUrl: worker.baseUrl })
    })
    assert.equal(okRes.status, 200)
    const okJson = await okRes.json()
    assert.equal(okJson.data.ok, true)
    assert.equal(okJson.data.hasToken, true)
    assert.equal(okJson.data.statusCode, 200)
    assert.equal(okJson.data.engine, 'see-through')
    assert.equal(okJson.data.device, 'cuda')
    assert.equal(okJson.data.vramMb, 8192)
    assert.equal(okJson.data.mode, 'low-vram-rtx-8gb')
    assert.equal(JSON.stringify(okJson).includes(secretToken), false)

    // 4. Error message containing token is redacted
    const leakRes = await fetch(`${backendBase}/settings/rig-worker/test`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ seeThroughUrl: 'http://127.0.0.1:19999/trigger-leak-error' })
    })
    assert.equal(leakRes.status, 200)
    const leakJson = await leakRes.json()
    assert.equal(leakJson.data.ok, false)
    assert.equal(JSON.stringify(leakJson).includes(secretToken), false)
    assert.match(leakJson.data.message, /\[REDACTED\]/)
  } finally {
    backendServer.closeAllConnections?.()
    await new Promise((resolve) => backendServer.close(resolve))
    await worker.close()
  }
})

test('see-through-http and hybrid-quality run end-to-end through runRigCreationPipeline and pass all 16 QA gates', async () => {
  const token = 'e2e-worker-token-5511'
  const worker = await startMockSeeThroughWorker({ apiToken: token, mode: 'full', vramMb: 24576 })

  try {
    await withTempDir(async (root) => {
      const sourceImagePath = path.join(root, 'character.png')
      const sourcePng = await sharp({
        create: { width: 512, height: 512, channels: 4, background: { r: 240, g: 210, b: 195, alpha: 1 } }
      }).png().toBuffer()
      fs.writeFileSync(sourceImagePath, sourcePng)

      // 1. Direct see-through-http -> live2d-rig -> 16-gate QA
      const l2dOut = path.join(root, 'live2d-seethrough')
      const l2dRes = await runRigCreationPipeline({
        creationMode: 'live2d-rig',
        decomposeBackend: 'see-through-http',
        sourceImagePath,
        outputDir: l2dOut,
        petId: 'seethrough-live2d',
        displayName: 'SeeThrough Live2D Pet',
        workerConfig: {
          endpointUrl: worker.decomposeUrl,
          bearerToken: token,
          maxLayers: 23,
          timeoutMs: 15000
        }
      })

      assert.equal(l2dRes.ok, true)
      assert.equal(l2dRes.renderMode, 'live2d-open')
      assert.equal(l2dRes.decomposeBackend, 'see-through-http')
      assert.equal(l2dRes.qa.gates.length, 16)
      assert.deepEqual(l2dRes.qa.gates.map((g) => g.id), EXPECTED_QA_GATES)
      assert.equal(l2dRes.qa.gates.every((g) => g.ok), true)

      const qaReport = JSON.parse(fs.readFileSync(path.join(l2dOut, 'qa', 'report.json'), 'utf8'))
      assert.equal(qaReport.ok, true)
      assert.equal(qaReport.gates.length, 16)
      assert.equal(fs.existsSync(path.join(l2dOut, 'qa', 'contact-sheet.png')), true)
      assert.equal(fs.existsSync(path.join(l2dOut, 'rig.json')), true)
      assert.equal(fs.existsSync(path.join(l2dOut, 'pet.json')), true)
      assert.equal(fs.existsSync(path.join(l2dOut, 'preview.png')), true)

      const loadedL2d = loadPetPackFromDirectory(l2dOut)
      assert.equal(loadedL2d.manifest.renderMode, 'live2d-open')
      validatePackModelAssets(loadedL2d)

      // 2. hybrid-quality (with mocked refineFacialLayers) -> skeleton-spine -> 10-gate QA
      const browPng = await sharp({
        create: { width: 32, height: 12, channels: 4, background: { r: 61, g: 64, b: 91, alpha: 1 } }
      }).png().toBuffer()
      let refineCalled = 0

      const spineOut = path.join(root, 'spine-hybrid')
      const spineRes = await runRigCreationPipeline({
        creationMode: 'skeleton-spine',
        decomposeBackend: 'hybrid-quality',
        sourceImagePath,
        outputDir: spineOut,
        petId: 'hybrid-spine',
        displayName: 'Hybrid Spine Pet',
        workerConfig: {
          endpointUrl: worker.decomposeUrl,
          bearerToken: token,
          maxLayers: 23,
          timeoutMs: 15000
        },
        providerBridge: {
          refineFacialLayers: async ({ canvas, existingLayerIds }) => {
            refineCalled += 1
            assert.equal(canvas.width, 512)
            assert.ok(existingLayerIds.includes('face'))
            return {
              landmarks: {
                headCenter: { x: 256, y: 174 }
              },
              layers: [
                {
                  id: 'brow_l',
                  name: 'brow_l',
                  role: 'brow_l',
                  x: 202,
                  y: 138,
                  width: 32,
                  height: 12,
                  zIndex: 20,
                  pngBase64: browPng.toString('base64')
                }
              ]
            }
          }
        }
      })

      assert.equal(refineCalled, 1)
      assert.equal(spineRes.ok, true)
      assert.equal(spineRes.renderMode, 'skeleton-spine')
      assert.equal(spineRes.decomposeBackend, 'hybrid-quality')
      assert.equal(spineRes.qa.gates.every((g) => g.ok), true)

      const spineReport = JSON.parse(fs.readFileSync(path.join(spineOut, 'qa', 'report.json'), 'utf8'))
      assert.equal(spineReport.ok, true)
      assert.equal(fs.existsSync(path.join(spineOut, 'qa', 'contact-sheet.png')), true)
      assert.equal(fs.existsSync(path.join(spineOut, 'rig.json')), true)
      assert.equal(fs.existsSync(path.join(spineOut, 'pet.json')), true)

      const rigJson = JSON.parse(fs.readFileSync(path.join(spineOut, 'rig.json'), 'utf8'))
      assert.ok(rigJson.parts.some((p) => p.id === 'brow_l'))

      const loadedSpine = loadPetPackFromDirectory(spineOut)
      assert.equal(loadedSpine.manifest.renderMode, 'skeleton-spine')
      validatePackModelAssets(loadedSpine)
    })
  } finally {
    await worker.close()
  }
})

test('decomposeCharacterToLayers and runRigCreationPipeline handle 401 mismatch, timeout, and AbortSignal cleanly', async () => {
  const worker = await startMockSeeThroughWorker({ apiToken: 'expected-token-123' })
  const slowWorker = await startMockSeeThroughWorker({ apiToken: '', delayMs: 2500 })

  try {
    await withTempDir(async (root) => {
      const sourceImagePath = path.join(root, 'portrait.png')
      fs.writeFileSync(
        sourceImagePath,
        await sharp({ create: { width: 128, height: 128, channels: 4, background: { r: 220, g: 180, b: 160, alpha: 1 } } }).png().toBuffer()
      )

      // 1. Bearer token mismatch -> HTTP 401
      await assert.rejects(
        decomposeCharacterToLayers({
          backend: 'see-through-http',
          sourceImagePath,
          workerConfig: {
            endpointUrl: worker.decomposeUrl,
            bearerToken: 'wrong-token-999'
          }
        }),
        /See-through worker HTTP 401/
      )

      // 2. Worker request timeout (timeoutMs clamped min 1000ms vs 2500ms slowWorker)
      await assert.rejects(
        decomposeCharacterToLayers({
          backend: 'see-through-http',
          sourceImagePath,
          workerConfig: {
            endpointUrl: slowWorker.decomposeUrl,
            timeoutMs: 1000
          }
        }),
        (err) => err && (err.name === 'TimeoutError' || err.name === 'AbortError' || /abort|timed out|timeout/i.test(err.message))
      )

      // 3. In-flight AbortSignal cancellation leaves zero partial output
      const controller = new AbortController()
      const canceledOut = path.join(root, 'canceled-rig-out')
      setTimeout(() => controller.abort(), 60)

      await assert.rejects(
        runRigCreationPipeline({
          creationMode: 'live2d-rig',
          decomposeBackend: 'see-through-http',
          sourceImagePath,
          outputDir: canceledOut,
          workerConfig: {
            endpointUrl: slowWorker.decomposeUrl,
            timeoutMs: 15000
          },
          signal: controller.signal
        }),
        (err) => err && (err.name === 'AbortError' || /abort|cancel/i.test(err.message))
      )
      assert.equal(fs.existsSync(canceledOut), false)
    })
  } finally {
    await worker.close()
    await slowWorker.close()
  }
})
