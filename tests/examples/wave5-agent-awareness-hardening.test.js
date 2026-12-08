const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const http = require('node:http')
const net = require('node:net')
const os = require('node:os')
const path = require('node:path')

const {
  createAgentAwarenessServer,
  isAuthorized
} = require('../../examples/plugins/agent-awareness/service/agent-awareness-service')
const { TOKEN_FILE } = require('../../examples/plugins/agent-awareness/commands/codex-hook-plan')
const { normalizeGitSummary, readGitSummaryAsync, getGitSummaryAsync } = require('../../examples/plugins/agent-awareness/service/git-summary')
const { normalizeCodexEvent, sanitizeText } = require('../../examples/plugins/agent-awareness/service/adapters/codex')
const {
  MAX_SEEN_KEYS,
  createCodexRolloutPoller
} = require('../../examples/plugins/agent-awareness/service/adapters/codex-rollout-poller')
const { createSessionStore } = require('../../examples/plugins/agent-awareness/service/session-store')

const sendHttpRequest = ({ port, method = 'GET', requestPath = '/health', headers = {}, body = '' }) => new Promise((resolve, reject) => {
  const req = http.request({
    hostname: '127.0.0.1',
    port,
    method,
    path: requestPath,
    headers
  }, (res) => {
    let raw = ''
    res.setEncoding('utf-8')
    res.on('data', (chunk) => { raw += chunk })
    res.on('end', () => {
      let json = null
      try {
        json = raw ? JSON.parse(raw) : null
      } catch (_) {}
      resolve({ statusCode: res.statusCode, raw, json })
    })
  })
  req.on('error', reject)
  if (body) req.write(body)
  req.end()
})

const sendRawHttp = ({ port, rawRequest }) => new Promise((resolve, reject) => {
  const socket = net.connect({ host: '127.0.0.1', port }, () => {
    socket.write(rawRequest)
  })
  let raw = ''
  socket.setEncoding('utf-8')
  socket.on('data', (chunk) => { raw += chunk })
  socket.on('end', () => {
    const statusLine = raw.split(/\r?\n/, 1)[0] || ''
    const statusCode = Number((statusLine.match(/^HTTP\/\d\.\d\s+(\d{3})/) || [])[1] || 0)
    resolve({ statusCode, raw })
  })
  socket.on('error', reject)
})

test('agent-awareness service auto-provisions token on start and fails closed in isAuthorized', async () => {
  assert.equal(isAuthorized({ request: { headers: { authorization: 'Bearer anything' } }, token: '' }), false)
  assert.equal(isAuthorized({ request: { headers: {} }, token: '' }), false)
  assert.equal(isAuthorized({ request: { headers: { authorization: 'Bearer secret' } }, token: 'secret' }), true)
  assert.equal(isAuthorized({ request: { headers: { authorization: 'Bearer secre' } }, token: 'secret' }), false)
  assert.equal(isAuthorized({ request: { headers: { authorization: 'Bearer secret\u00e9' } }, token: 'secret1' }), false)

  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-aa-token-autoprovision-'))
  const service = createAgentAwarenessServer({
    dataDir,
    bridgeClient: { event: async () => {}, say: async () => {} },
    createRolloutPoller: () => ({ getStatus: () => ({ enabled: true }), start: () => {}, stop: () => {} })
  })

  await service.start(0)
  const port = service.server.address().port
  const tokenPath = path.join(dataDir, TOKEN_FILE)
  assert.equal(fs.existsSync(tokenPath), true)
  const token = fs.readFileSync(tokenPath, 'utf-8').trim()
  assert.ok(token.length >= 32)
  if (process.platform !== 'win32') {
    assert.equal(fs.statSync(tokenPath).mode & 0o777, 0o600)
  }

  const eventPayload = JSON.stringify({
    eventId: 'hardening-auth-1',
    sessionId: 'session-auth-1',
    type: 'turn.completed',
    status: 'completed',
    timestamp: '2026-07-12T00:00:00.000Z'
  })

  const noAuth = await sendHttpRequest({
    port,
    method: 'POST',
    requestPath: '/api/events',
    headers: { 'Content-Type': 'application/json' },
    body: eventPayload
  })
  const wrongAuth = await sendHttpRequest({
    port,
    method: 'POST',
    requestPath: '/api/events',
    headers: {
      Authorization: 'Bearer wrong-token',
      'Content-Type': 'application/json'
    },
    body: eventPayload
  })
  const validAuth = await sendHttpRequest({
    port,
    method: 'POST',
    requestPath: '/api/events',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json; charset=utf-8'
    },
    body: eventPayload
  })

  fs.rmSync(tokenPath)
  const missingTokenOnDisk = await sendHttpRequest({
    port,
    method: 'POST',
    requestPath: '/api/events',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json'
    },
    body: eventPayload
  })

  await service.close()

  assert.equal(noAuth.statusCode, 401)
  assert.equal(wrongAuth.statusCode, 401)
  assert.equal(validAuth.statusCode, 200)
  assert.equal(missingTokenOnDisk.statusCode, 401)
})

test('agent-awareness service enforces loopback Host, Sec-Fetch-Site, Origin, and JSON Content-Type', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-aa-http-guards-'))
  const service = createAgentAwarenessServer({
    dataDir,
    bridgeClient: { event: async () => {}, say: async () => {} },
    createRolloutPoller: () => ({ getStatus: () => ({ enabled: true }), start: () => {}, stop: () => {} })
  })

  await service.start(0)
  const port = service.server.address().port
  const token = fs.readFileSync(path.join(dataDir, TOKEN_FILE), 'utf-8').trim()

  const loopbackHost = await sendHttpRequest({ port, headers: { Host: `localhost:${port}` } })
  const ipv6LoopbackHost = await sendHttpRequest({ port, headers: { Host: `[::1]:${port}` } })
  const evilHost = await sendHttpRequest({ port, headers: { Host: `evil.example:${port}` } })
  const userinfoHost = await sendHttpRequest({ port, headers: { Host: `user@127.0.0.1:${port}` } })
  const missingHost = await sendRawHttp({
    port,
    rawRequest: 'GET /health HTTP/1.0\r\nConnection: close\r\n\r\n'
  })

  const crossSite = await sendHttpRequest({
    port,
    headers: {
      Host: `127.0.0.1:${port}`,
      'Sec-Fetch-Site': 'cross-site'
    }
  })
  const sameOrigin = await sendHttpRequest({
    port,
    headers: {
      Host: `127.0.0.1:${port}`,
      'Sec-Fetch-Site': 'same-origin',
      Origin: `http://127.0.0.1:${port}`
    }
  })
  const evilOrigin = await sendHttpRequest({
    port,
    headers: {
      Host: `127.0.0.1:${port}`,
      Origin: 'https://evil.example'
    }
  })
  const nullOrigin = await sendHttpRequest({
    port,
    headers: {
      Host: `127.0.0.1:${port}`,
      Origin: 'null'
    }
  })
  const crossPortOrigin = await sendHttpRequest({
    port,
    headers: {
      Host: `127.0.0.1:${port}`,
      Origin: `http://127.0.0.1:${port + 1}`
    }
  })
  const crossHostOrigin = await sendHttpRequest({
    port,
    headers: {
      Host: `127.0.0.1:${port}`,
      Origin: `http://localhost:${port}`
    }
  })

  const eventPayload = JSON.stringify({
    eventId: 'hardening-ct-1',
    sessionId: 'session-ct-1',
    type: 'turn.completed',
    status: 'completed',
    timestamp: '2026-07-12T00:00:00.000Z'
  })
  const textContentType = await sendHttpRequest({
    port,
    method: 'POST',
    requestPath: '/api/events',
    headers: {
      Host: `127.0.0.1:${port}`,
      Authorization: `Bearer ${token}`,
      'Content-Type': 'text/plain'
    },
    body: eventPayload
  })
  const missingContentType = await sendHttpRequest({
    port,
    method: 'POST',
    requestPath: '/api/events',
    headers: {
      Host: `127.0.0.1:${port}`,
      Authorization: `Bearer ${token}`
    },
    body: eventPayload
  })

  await service.close()

  assert.equal(loopbackHost.statusCode, 200)
  assert.equal(ipv6LoopbackHost.statusCode, 200)
  assert.equal(evilHost.statusCode, 403)
  assert.equal(userinfoHost.statusCode, 403)
  assert.equal(missingHost.statusCode, 403)
  assert.equal(crossSite.statusCode, 403)
  assert.equal(sameOrigin.statusCode, 200)
  assert.equal(evilOrigin.statusCode, 403)
  assert.equal(nullOrigin.statusCode, 403)
  assert.equal(crossPortOrigin.statusCode, 403)
  assert.equal(crossHostOrigin.statusCode, 403)
  assert.equal(textContentType.statusCode, 415)
  assert.equal(missingContentType.statusCode, 415)
})

test('git-summary async helper uses execFile with timeout without stalling event loop and redacts /home paths', async () => {
  assert.equal(getGitSummaryAsync, readGitSummaryAsync)

  let timerFiredDuringAsyncGit = false
  const receivedTimeouts = []
  const summary = await readGitSummaryAsync({
    cwd: '/home/alice/repos/OpenPet',
    timeout: 1234,
    execFileAsync: async (_file, args, options) => {
      receivedTimeouts.push(options.timeout)
      assert.equal(options.windowsHide, true)
      await new Promise((resolve) => setTimeout(() => {
        timerFiredDuringAsyncGit = true
        resolve()
      }, 15))
      const cmd = args.join(' ')
      if (cmd === 'rev-parse --is-inside-work-tree') return { stdout: 'true\n' }
      if (cmd === 'branch --show-current') return { stdout: 'feat/linux-path\n' }
      if (cmd === 'rev-parse --show-toplevel') return { stdout: '/home/alice/repos/OpenPet\n' }
      if (cmd === 'status --porcelain=v1 --branch') return { stdout: '## feat/linux-path...origin/main [ahead 2, behind 1]\n M a.js\n' }
      return { stdout: '' }
    }
  })

  assert.equal(timerFiredDuringAsyncGit, true)
  assert.equal(receivedTimeouts.every((value) => value === 1234), true)
  assert.equal(summary.branch, 'feat/linux-path')
  assert.equal(summary.dirty, true)
  assert.equal(summary.dirtyCount, 1)
  assert.equal(summary.ahead, 2)
  assert.equal(summary.behind, 1)
  assert.match(summary.repository, /^OpenPet #[a-f0-9]{6}$/)

  const redactedGit = normalizeGitSummary({
    branch: 'feat /home/alice/repo',
    repository: 'OpenPet at /home/alice/OpenPet and /Users/bob/OpenPet and C:\\Users\\carol\\OpenPet'
  })
  assert.equal(redactedGit.branch.includes('/home/alice'), false)
  assert.equal(redactedGit.repository.includes('/home/alice'), false)
  assert.equal(redactedGit.repository.includes('/Users/bob'), false)
  assert.equal(redactedGit.repository.includes('C:\\Users\\carol'), false)

  const redactedText = sanitizeText('Linux /home/alice/secret macOS /Users/bob/secret Win C:\\Users\\carol\\secret', 200)
  assert.equal(redactedText, 'Linux [path] macOS [path] Win [path]')

  const event = normalizeCodexEvent({
    sessionId: 'linux-session',
    type: 'tool.started',
    cwd: '/home/alice/workspace/OpenPet',
    message: 'Running in /home/alice/workspace/OpenPet'
  }, { now: () => '2026-07-12T00:00:00.000Z' })
  assert.equal(event.message, 'Running in [path]')
  assert.match(event.project, /^OpenPet #[a-f0-9]{6}$/)
  assert.equal(JSON.stringify(event).includes('/home/alice'), false)
})

test('codex rollout poller avoids double-prefixed seen keys, raises MAX_SEEN_KEYS >= 8192, and awaits async git provider', async () => {
  assert.ok(MAX_SEEN_KEYS >= 8192)

  const codexHome = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-aa-poller-hardening-'))
  const sessionsDir = path.join(codexHome, 'sessions')
  fs.mkdirSync(sessionsDir, { recursive: true })
  const filePath = path.join(sessionsDir, 'rollout-hardening.jsonl')
  const lines = [
    JSON.stringify({ type: 'session_meta', timestamp: '2026-07-12T00:00:00.000Z', payload: { id: 'raw-hardening', cwd: '/home/alice/OpenPet' } }),
    JSON.stringify({ type: 'turn_context', timestamp: '2026-07-12T00:00:01.000Z', payload: { cwd: '/home/alice/OpenPet' } })
  ]
  for (let index = 0; index < 2100; index += 1) {
    lines.push(JSON.stringify({
      type: 'response_item',
      timestamp: new Date(Date.UTC(2026, 6, 12, 0, 1, index)).toISOString(),
      payload: { type: 'function_call', name: `tool_${index}` }
    }))
  }
  fs.writeFileSync(filePath, lines.join('\n'))

  const emitted = []
  const poller = createCodexRolloutPoller({
    codexHome,
    maxLines: 256,
    gitSummaryProvider: async () => {
      await new Promise((resolve) => setTimeout(resolve, 5))
      return {
        branch: 'main',
        dirty: false,
        dirtyCount: 0,
        ahead: 0,
        behind: 0,
        repository: 'OpenPet #111111'
      }
    },
    onEvent: async (event, meta) => emitted.push({ event, meta })
  })

  const firstScan = await poller.scanOnce()
  const secondScan = await poller.scanOnce()

  assert.equal(firstScan.emitted > 0, true)
  assert.equal(secondScan.emitted, 0)
  for (const { meta } of emitted) {
    assert.equal(meta.eventId.startsWith(`${filePath}:`), true)
    assert.equal(meta.eventId.startsWith(`${filePath}:${filePath}:`), false)
  }

  // Verify >2000 distinct events across multiple files do not evict earlier tail keys
  const multiCodexHome = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-aa-poller-multi-'))
  const multiSessionsDir = path.join(multiCodexHome, 'sessions')
  fs.mkdirSync(multiSessionsDir, { recursive: true })
  for (let fileIdx = 0; fileIdx < 12; fileIdx += 1) {
    const fileLines = []
    for (let lineIdx = 0; lineIdx < 200; lineIdx += 1) {
      fileLines.push(JSON.stringify({
        type: 'response_item',
        timestamp: new Date(Date.UTC(2026, 6, 12, fileIdx, 0, lineIdx)).toISOString(),
        payload: { type: 'function_call', name: `tool_${fileIdx}_${lineIdx}` }
      }))
    }
    fs.writeFileSync(path.join(multiSessionsDir, `rollout-${fileIdx}.jsonl`), fileLines.join('\n'))
  }
  const multiEmitted = []
  const multiPoller = createCodexRolloutPoller({
    codexHome: multiCodexHome,
    maxFiles: 24,
    maxLines: 256,
    onEvent: async (event) => multiEmitted.push(event)
  })
  const multiFirst = await multiPoller.scanOnce()
  const multiSecond = await multiPoller.scanOnce()
  assert.equal(multiFirst.emitted, 2400)
  assert.equal(multiPoller.getStatus().seenCount, 2400)
  assert.equal(multiSecond.emitted, 0)
})

test('session-store and service handle evicted eventDedupe entries gracefully during bursts', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-aa-store-burst-'))
  const store = createSessionStore({
    dataDir,
    dedupeMaxEntries: 2,
    dedupeTtlMs: 60_000
  })

  const first = store.upsertEvent({
    sessionId: 'burst-session',
    project: 'OpenPet #111111',
    status: 'working',
    type: 'tool.started',
    timestamp: '2026-07-12T00:00:00.000Z'
  }, { eventId: 'burst-1', notification: { status: 'pending', retry: 'not-automatic' } })

  store.upsertEvent({
    sessionId: 'burst-session',
    project: 'OpenPet #111111',
    status: 'working',
    type: 'tool.started',
    timestamp: '2026-07-12T00:00:01.000Z'
  }, { eventId: 'burst-2', notification: { status: 'pending', retry: 'not-automatic' } })

  store.upsertEvent({
    sessionId: 'burst-session',
    project: 'OpenPet #111111',
    status: 'completed',
    type: 'turn.completed',
    timestamp: '2026-07-12T00:00:02.000Z'
  }, { eventId: 'burst-3', notification: { status: 'pending', retry: 'not-automatic' } })

  assert.equal(store.getCommittedEvent('burst-1'), null)
  const updatedEvicted = store.updateCommittedEvent('burst-1', {
    notification: { status: 'delivered', retry: 'not-needed' }
  })
  assert.equal(updatedEvicted.event.type, first.event.type)
  assert.deepEqual(updatedEvicted.notification, { status: 'delivered', retry: 'not-needed' })
  assert.equal(store.updateCommittedEvent('never-committed-id', { notification: { status: 'delivered' } }), null)

  const persisted = JSON.parse(fs.readFileSync(path.join(dataDir, 'sessions.json'), 'utf-8'))
  assert.equal(persisted.eventDedupe.length, 2)
  assert.deepEqual(persisted.eventDedupe.map((entry) => entry.id), ['burst-2', 'burst-3'])
  assert.equal(store.getStatus().totalEvents, 3)

  // Verify concurrent burst through createAgentAwarenessServer does not throw when bridge resolves after eviction
  const serviceDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-aa-service-burst-'))
  const service = createAgentAwarenessServer({
    dataDir: serviceDataDir,
    dedupeMaxEntries: 2,
    bridgeClient: {
      event: async () => new Promise((resolve) => setTimeout(resolve, 25)),
      say: async () => {}
    },
    createRolloutPoller: () => ({ getStatus: () => ({ enabled: true }), start: () => {}, stop: () => {} })
  })

  const burstResults = await Promise.all([1, 2, 3, 4, 5].map((index) => service.handleEvent({
    eventId: `concurrent-burst-${index}`,
    sessionId: 'concurrent-session',
    type: 'turn.completed',
    status: 'completed',
    timestamp: new Date(Date.UTC(2026, 6, 12, 0, 0, index)).toISOString()
  })))

  assert.equal(burstResults.length, 5)
  for (const result of burstResults) {
    assert.equal(result.notification.status, 'delivered')
    assert.ok(result.event?.eventId)
    assert.ok(result.session?.sessionId)
  }
  assert.equal(service.store.getStatus().totalEvents, 5)
})
