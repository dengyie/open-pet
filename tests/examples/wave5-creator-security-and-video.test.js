const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const http = require('node:http')
const net = require('node:net')
const os = require('node:os')
const path = require('node:path')
const sharp = require('sharp')

const { createCreatorStudioServer } = require('../../examples/plugins/creator-studio/service/studio-service')
const { createGrokVideoProvider, validateDownloadUrl } = require('../../examples/plugins/creator-studio/lib/grok-video-provider')
const { fetchBytes, isPrivateOrReservedIp } = require('../../examples/plugins/creator-studio/lib/video-provider-capabilities')
const { createVideoCandidateArtifacts } = require('../../examples/plugins/creator-studio/lib/video-action-runner')
const { selectFrameIndexes } = require('../../examples/plugins/creator-studio/lib/video-frame-extractor')
const { readActionCheckpoints, writeActionCheckpoint } = require('../../examples/plugins/creator-studio/lib/full-pet-action-checkpoints')

const sendRawHttpRequest = ({ port, method = 'GET', requestPath = '/health', headers = {}, body = '' }) => new Promise((resolve, reject) => {
  const req = http.request({
    host: '127.0.0.1',
    port,
    method,
    path: requestPath,
    headers: {
      ...(body ? { 'Content-Length': Buffer.byteLength(body) } : {}),
      ...headers
    }
  }, (res) => {
    const chunks = []
    res.on('data', (chunk) => chunks.push(chunk))
    res.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8')
      let json = null
      try { json = JSON.parse(text) } catch {}
      resolve({ status: res.statusCode, headers: res.headers, text, json })
    })
  })
  req.on('error', reject)
  if (body) req.write(body)
  req.end()
})

test('studio-service enforces loopback Host header against DNS rebinding on all routes', async (t) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-studio-host-guard-'))
  const dashboardPath = path.join(__dirname, '../../examples/plugins/creator-studio/web/dashboard/index.html')
  const server = createCreatorStudioServer({ dataDir, dashboardPath })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = server.address().port
  t.after(() => new Promise((resolve) => server.close(() => {
    fs.rmSync(dataDir, { recursive: true, force: true })
    resolve()
  })))

  for (const badHost of ['evil.com:8794', '127.0.0.1.nip.io:8794', 'localhost.evil.com', '[::ffff:127.0.0.1]:8794']) {
    const healthRes = await sendRawHttpRequest({ port, requestPath: '/health', headers: { Host: badHost } })
    assert.equal(healthRes.status, 403, `Expected 403 for Host=${badHost} on /health`)
    const apiRes = await sendRawHttpRequest({ port, requestPath: '/api/runs', headers: { Host: badHost } })
    assert.equal(apiRes.status, 403, `Expected 403 for Host=${badHost} on /api/runs`)
  }
  const emptyHostStatus = await new Promise((resolve, reject) => {
    const socket = net.connect({ host: '127.0.0.1', port }, () => {
      socket.write('GET /health HTTP/1.1\r\nHost: \r\nConnection: close\r\n\r\n')
    })
    let raw = ''
    socket.on('data', (chunk) => { raw += chunk.toString('utf8') })
    socket.on('end', () => resolve(Number((raw.match(/^HTTP\/1\.\d\s+(\d+)/) || [])[1] || 0)))
    socket.on('error', reject)
  })
  assert.equal(emptyHostStatus, 403, 'Expected 403 for empty Host header on /health')

  for (const goodHost of [`127.0.0.1:${port}`, `localhost:${port}`, `[::1]:${port}`]) {
    const okRes = await sendRawHttpRequest({ port, requestPath: '/health', headers: { Host: goodHost } })
    assert.equal(okRes.status, 200, `Expected 200 for Host=${goodHost}`)
    assert.equal(okRes.json?.ok, true)
  }
})

test('studio-service blocks cross-site/cross-origin and non-JSON mutating CSRF requests', async (t) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-studio-csrf-guard-'))
  const dashboardPath = path.join(__dirname, '../../examples/plugins/creator-studio/web/dashboard/index.html')
  const server = createCreatorStudioServer({ dataDir, dashboardPath })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = server.address().port
  t.after(() => new Promise((resolve) => server.close(() => {
    fs.rmSync(dataDir, { recursive: true, force: true })
    resolve()
  })))

  const baseHeaders = { Host: `127.0.0.1:${port}` }

  // Cross-site Sec-Fetch-Site
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
    const res = await sendRawHttpRequest({
      port,
      method,
      requestPath: '/api/tasks/draft',
      headers: { ...baseHeaders, 'Sec-Fetch-Site': 'cross-site', 'Content-Type': 'application/json' },
      body: '{}'
    })
    assert.equal(res.status, 403, `Expected 403 for ${method} with Sec-Fetch-Site: cross-site`)
  }

  // Non-loopback or cross-origin Origin
  for (const badOrigin of [
    'https://attacker.example',
    `http://attacker.example:${port}`,
    'null',
    `http://127.0.0.1:${port + 1}`,
    `http://localhost:${port}`,
    `https://127.0.0.1:${port}`
  ]) {
    const res = await sendRawHttpRequest({
      port,
      method: 'POST',
      requestPath: '/api/tasks/draft',
      headers: { ...baseHeaders, Origin: badOrigin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: 'wave once', backend: 'fixture' })
    })
    assert.equal(res.status, 403, `Expected 403 for Origin=${badOrigin}`)
  }

  // Missing or non-JSON Content-Type on mutating methods
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
    for (const contentType of [undefined, 'text/plain', 'application/x-www-form-urlencoded', 'multipart/form-data; boundary=x']) {
      const res = await sendRawHttpRequest({
        port,
        method,
        requestPath: '/api/tasks/draft',
        headers: {
          ...baseHeaders,
          ...(contentType === undefined ? {} : { 'Content-Type': contentType })
        },
        body: contentType ? 'prompt=test' : ''
      })
      assert.equal(res.status, 415, `Expected 415 for ${method} with Content-Type=${contentType}`)
    }
  }

  // Unhandled mutating methods must not hit GET handlers
  const putRuns = await sendRawHttpRequest({
    port,
    method: 'PUT',
    requestPath: '/api/runs',
    headers: { ...baseHeaders, 'Content-Type': 'application/json' },
    body: '{}'
  })
  assert.equal(putRuns.status, 404)

  // Valid same-origin JSON POST succeeds
  const validDraft = await sendRawHttpRequest({
    port,
    method: 'POST',
    requestPath: '/api/tasks/draft',
    headers: {
      ...baseHeaders,
      Origin: `http://127.0.0.1:${port}`,
      'Sec-Fetch-Site': 'same-origin',
      'Content-Type': 'application/json; charset=utf-8'
    },
    body: JSON.stringify({ prompt: 'wave once', backend: 'fixture' })
  })
  assert.equal(validDraft.status, 200)
  assert.equal(validDraft.json?.ok, true)
})

test('isPrivateOrReservedIp and validateDownloadUrl block private, benchmarking, and IPv4-mapped IPv6 ranges', () => {
  for (const blockedIp of [
    '127.0.0.1',
    '10.0.0.1',
    '172.16.0.1',
    '192.168.1.1',
    '169.254.169.254',
    '100.64.0.1',
    '198.18.0.1',
    '198.19.255.254',
    '0.0.0.0',
    '224.0.0.1',
    '::1',
    '::',
    'fe80::1',
    'fc00::1',
    'fd12:3456::1',
    'ff02::1',
    '::ffff:127.0.0.1',
    '::ffff:198.18.0.1',
    '::ffff:7f00:1',
    '0:0:0:0:0:ffff:c612:0001'
  ]) {
    assert.equal(isPrivateOrReservedIp(blockedIp), true, `Expected ${blockedIp} to be blocked`)
  }

  for (const publicIp of ['93.184.216.34', '203.0.113.10', '2001:4860:4860::8888']) {
    assert.equal(isPrivateOrReservedIp(publicIp), false, `Expected ${publicIp} to be public`)
  }

  const base = 'https://api.mangoqwq.com/v1'
  for (const unsafeUrl of [
    'http://127.0.0.1/video.mp4',
    'https://127.0.0.1/video.mp4',
    'https://198.18.0.35/video.mp4',
    'https://[::ffff:127.0.0.1]/video.mp4',
    'https://[::ffff:198.18.0.1]/video.mp4',
    'https://[fe80::1]/video.mp4',
    'https://[fc00::1]/video.mp4',
    'https://169.254.169.254/latest/meta-data',
    'https://metadata.internal/video.mp4',
    'https://user:pass@cdn.example.com/video.mp4'
  ]) {
    assert.equal(validateDownloadUrl(unsafeUrl, base), '', `Expected ${unsafeUrl} to be rejected`)
  }

  assert.equal(validateDownloadUrl('https://cdn.example.com/video.mp4', base), 'https://cdn.example.com/video.mp4')
  assert.equal(validateDownloadUrl('https://[2001:4860:4860::8888]/video.mp4', base), 'https://[2001:4860:4860::8888]/video.mp4')
  assert.equal(validateDownloadUrl('http://127.0.0.1:8787/video.mp4', 'http://127.0.0.1:8787/v1'), 'http://127.0.0.1:8787/video.mp4')
})

test('default transport resolves DNS, pins IP, validates redirects (max 3), and blocks DNS rebinding', async () => {
  // 1. DNS rebinding on initial host
  await assert.rejects(
    fetchBytes({
      url: 'https://rebind.example.com/video.mp4',
      resolveAddress: async () => [{ address: '198.18.0.10', family: 4 }],
      connectImpl: async () => assert.fail('must not connect to private IP')
    }),
    (err) => err.code === 'video_provider_invalid_response'
  )

  // 2. Mixed public + IPv4-mapped loopback DNS answer is blocked
  await assert.rejects(
    fetchBytes({
      url: 'https://dual.example.com/video.mp4',
      resolveAddress: async () => [{ address: '93.184.216.34', family: 4 }, { address: '::ffff:127.0.0.1', family: 6 }],
      connectImpl: async () => assert.fail('must not connect when any DNS answer is private')
    }),
    (err) => err.code === 'video_provider_invalid_response'
  )

  // 3. Redirect hop to rebinded private host is blocked before connecting
  const calls = []
  await assert.rejects(
    fetchBytes({
      url: 'https://api.example.com/v1/videos/1/content',
      apiKey: 'secret-key',
      resolveAddress: async (hostname) => hostname === 'api.example.com'
        ? [{ address: '93.184.216.34', family: 4 }]
        : [{ address: '127.0.0.1', family: 4 }],
      connectImpl: async (req) => {
        calls.push(req)
        return {
          ok: false,
          status: 302,
          headers: { get: (k) => k.toLowerCase() === 'location' ? 'https://rebind-hop.example.com/payload.mp4' : '' },
          body: new ReadableStream({ start(c) { c.close() } })
        }
      }
    }),
    (err) => err.code === 'video_provider_invalid_response'
  )
  assert.equal(calls.length, 1)
  assert.equal(calls[0].address, '93.184.216.34')

  // 4. Redirect chain > 3 hops is rejected, while <= 3 safe hops succeeds and strips Authorization cross-origin
  const hopCalls = []
  const okResult = await fetchBytes({
    url: 'https://api.example.com/start',
    apiKey: 'secret-key',
    resolveAddress: async () => [{ address: '93.184.216.34', family: 4 }],
    connectImpl: async (req) => {
      hopCalls.push(req)
      const hop = hopCalls.length
      if (hop <= 3) {
        return {
          ok: false,
          status: 302,
          headers: { get: (k) => k.toLowerCase() === 'location' ? `https://cdn${hop}.example.com/v.mp4` : '' },
          body: new ReadableStream({ start(c) { c.close() } })
        }
      }
      return {
        ok: true,
        status: 200,
        headers: { get: () => 'video/mp4' },
        body: new ReadableStream({
          start(c) {
            c.enqueue(Buffer.from('ok-video'))
            c.close()
          }
        })
      }
    }
  })
  assert.equal(hopCalls.length, 4)
  assert.equal(hopCalls[0].headers.Authorization, 'Bearer secret-key')
  assert.equal(hopCalls[1].headers.Authorization, undefined)
  assert.equal(okResult.bytes.toString('utf8'), 'ok-video')

  // 4 redirects (5th hop) exceeds max 3
  await assert.rejects(
    fetchBytes({
      url: 'https://api.example.com/start',
      resolveAddress: async () => [{ address: '93.184.216.34', family: 4 }],
      connectImpl: async () => ({
        ok: false,
        status: 302,
        headers: { get: (k) => k.toLowerCase() === 'location' ? 'https://cdn.example.com/loop' : '' },
        body: new ReadableStream({ start(c) { c.close() } })
      })
    }),
    (err) => err.code === 'video_provider_invalid_response'
  )
})

test('custom fetchImpl uses redirect: manual and validates redirect hops', async () => {
  const seenInit = []
  await assert.rejects(
    fetchBytes({
      fetchImpl: async (_url, init) => {
        seenInit.push(init)
        return {
          ok: false,
          status: 302,
          headers: { get: (k) => k.toLowerCase() === 'location' ? 'http://127.0.0.1/internal.mp4' : '' },
          body: new ReadableStream({ start(c) { c.close() } })
        }
      },
      url: 'https://api.mangoqwq.com/v1/videos/1/content'
    }),
    (err) => err.code === 'video_provider_invalid_response'
  )
  assert.equal(seenInit[0].redirect, 'manual')
})

test('fetchBytes enforces maxBytes incrementally on streamed chunks without arrayBuffer buffering', async () => {
  let chunksPulled = 0
  let canceled = false
  const stream = new ReadableStream({
    pull(controller) {
      chunksPulled += 1
      if (chunksPulled <= 10) {
        controller.enqueue(new Uint8Array(100))
      } else {
        controller.close()
      }
    },
    cancel() {
      canceled = true
    }
  })

  await assert.rejects(
    fetchBytes({
      fetchImpl: async () => ({
        ok: true,
        status: 200,
        headers: { get: () => 'video/mp4' },
        body: stream,
        async arrayBuffer() {
          throw new Error('arrayBuffer() must not be called when streaming body is available')
        }
      }),
      url: 'https://cdn.example.com/video.mp4',
      maxBytes: 250
    }),
    (err) => err.code === 'video_content_too_large'
  )
  assert.equal(canceled, true)
  assert.ok(chunksPulled <= 4, `Expected early abort around 3 chunks, got ${chunksPulled}`)
})

test('default transport streams real HTTP response from pinned loopback baseUrl', async (t) => {
  const server = http.createServer((req, res) => {
    if (req.url === '/v1/videos/t1/content') {
      res.writeHead(200, { 'Content-Type': 'video/mp4' })
      res.write(Buffer.from('hello-'))
      res.end(Buffer.from('stream'))
      return
    }
    res.writeHead(404)
    res.end()
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = server.address().port
  t.after(() => new Promise((resolve) => server.close(resolve)))

  const baseUrl = `http://127.0.0.1:${port}/v1`
  const result = await fetchBytes({
    url: `${baseUrl}/videos/t1/content`,
    baseUrl,
    maxBytes: 1024
  })
  assert.equal(result.bytes.toString('utf8'), 'hello-stream')
})

test('selectFrameIndexes deduplicates against indexes[indexes.length - 1]', () => {
  const selection = selectFrameIndexes({ sourceFrameCount: 24, sourceFps: 24, targetFrameCount: 6, targetFps: 12 })
  assert.equal(new Set(selection.indexes).size, selection.indexes.length)
  assert.deepEqual(selection.indexes, [0, 5, 9, 14, 18, 23])

  // Verify non-loop and loop selections remain strictly increasing with unique source indexes
  for (const [sourceFrameCount, targetFrameCount, loop] of [[10, 10, false], [10, 9, true], [25, 8, true], [7, 5, false]]) {
    const out = selectFrameIndexes({ sourceFrameCount, sourceFps: 24, targetFrameCount, targetFps: 12, loop })
    for (let i = 1; i < out.indexes.length; i += 1) {
      assert.ok(out.indexes[i] > out.indexes[i - 1], `Expected strictly increasing indexes for ${sourceFrameCount}/${targetFrameCount}/${loop}`)
    }
  }
})

test('createVideoCandidateArtifacts preserves aspect ratio with contain instead of squashing wide frames', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-wide-frame-contain-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const sourcePath = path.join(root, 'wide.png')
  // Create a 256x128 frame completely filled with solid orange
  await sharp({
    create: { width: 256, height: 128, channels: 4, background: { r: 240, g: 140, b: 60, alpha: 1 } }
  }).png().toFile(sourcePath)

  const result = await createVideoCandidateArtifacts({
    processed: {
      normalizedFrames: [{ path: sourcePath }, { path: sourcePath }],
      canvas: { width: 256, height: 128 },
      spriteSheet: { sha256: 'a'.repeat(64) }
    },
    outputDir: path.join(root, 'candidate'),
    layout: { columns: 2, rows: 1 },
    expectedFrameCount: 2
  })

  const { data, info } = await sharp(result.frames[0].path).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  assert.equal(info.width, 128)
  assert.equal(info.height, 128)
  // Top row (y=0, x=64) must be transparent letterbox padding (not stretched orange!)
  const topAlpha = data[(0 * 128 + 64) * 4 + 3]
  const centerAlpha = data[(64 * 128 + 64) * 4 + 3]
  assert.equal(topAlpha, 0, 'wide frame top padding must stay transparent')
  assert.equal(centerAlpha, 255, 'wide frame center content must be preserved')
})

test('full-pet-action-checkpoints writes via pid+nonce temporary file', () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-checkpoint-nonce-'))
  const runId = 'nonce-run'
  const seenTempPaths = []
  const originalWriteFileSync = fs.writeFileSync
  fs.writeFileSync = function patchedWrite(filePath, ...rest) {
    if (String(filePath).includes('.tmp-')) seenTempPaths.push(String(filePath))
    return originalWriteFileSync.call(this, filePath, ...rest)
  }
  try {
    writeActionCheckpoint({
      dataDir,
      runId,
      result: { actionId: 'idle', ok: false, outputCount: 0, error: 'none' }
    })
    writeActionCheckpoint({
      dataDir,
      runId,
      result: { actionId: 'waving', ok: false, outputCount: 0, error: 'none' }
    })
  } finally {
    fs.writeFileSync = originalWriteFileSync
  }

  assert.equal(seenTempPaths.length, 2)
  assert.notEqual(seenTempPaths[0], seenTempPaths[1])
  for (const tmp of seenTempPaths) {
    assert.match(path.basename(tmp), new RegExp(`\\.tmp-${process.pid}-[a-f0-9]{12}$`))
    assert.equal(fs.existsSync(tmp), false)
  }
  const stored = readActionCheckpoints({ dataDir, runId })
  assert.equal(Boolean(stored.actions.idle), true)
  assert.equal(Boolean(stored.actions.waving), true)
  fs.rmSync(dataDir, { recursive: true, force: true })
})
