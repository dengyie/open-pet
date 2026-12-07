const test = require('node:test')
const assert = require('node:assert/strict')
const http = require('node:http')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { EventEmitter } = require('node:events')

const hostModule = import('../../services/backend/host.js')

function request(address, pathname, options = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({
      host: address.host,
      port: address.port,
      path: pathname,
      method: options.method || 'GET',
      headers: options.headers || {}
    }, (res) => {
      const chunks = []
      res.on('data', (chunk) => chunks.push(chunk))
      res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString('utf8') }))
    })
    req.once('error', reject)
    if (options.body !== undefined) {
      req.setHeader('content-type', 'application/json')
      req.end(JSON.stringify(options.body))
    } else req.end()
  })
}

async function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-web-control-'))
  const webRoot = path.join(root, 'web')
  fs.mkdirSync(path.join(webRoot, 'assets'), { recursive: true })
  fs.writeFileSync(path.join(webRoot, 'index.html'), '<!doctype html><title>OpenPet</title>')
  fs.writeFileSync(path.join(webRoot, 'assets', 'app.js'), 'console.log("openpet")')
  const upstream = http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ ok: true, route: req.url, authorization: req.headers.authorization }))
  })
  const upstreamAddress = await new Promise((resolve) => upstream.listen(0, '127.0.0.1', () => resolve(upstream.address())))
  const child = new EventEmitter()
  child.pid = 1234
  child.exitCode = null
  child.send = (message) => {
    if (message.body.type !== 'init') return
    setImmediate(() => child.emit('message', {
      v: 1,
      id: 'ready',
      at: Date.now(),
      body: { type: 'ready', port: upstreamAddress.port, apiVersion: 'v1', pid: child.pid, sessionToken: 'child-session-token-01234567890123456789', startupMs: 1 }
    }))
  }
  child.kill = () => {
    child.exitCode = 0
    setImmediate(() => child.emit('exit', 0, 'SIGTERM'))
  }
  const host = (await hostModule).createBackendHost({
    port: 0,
    bridgePort: 48_341,
    backendPort: 48_342,
    dataDir: path.join(root, 'data'),
    webRoot,
    webPassword: 'mesh-password',
    fork: () => child,
    startupTimeoutMs: 1000
  })
  const address = await host.listen()
  return { root, upstream, host, address }
}

test('web control serves static assets only from the configured root and authenticates proxy requests', async (t) => {
  const ctx = await fixture()
  t.after(async () => {
    await ctx.host.close()
    await new Promise((resolve) => ctx.upstream.close(resolve))
    fs.rmSync(ctx.root, { recursive: true, force: true })
  })

  const session = await request(ctx.address, '/__openpet/session', {
    method: 'POST',
    body: { bridgeToken: 'a'.repeat(64), providerKeys: {}, localHttpConfig: { enabled: false, host: '127.0.0.1', port: 0 } }
  })
  assert.equal(session.status, 200)
  assert.equal((await request(ctx.address, '/', {})).status, 200)
  assert.equal((await request(ctx.address, '/assets/app.js', {})).status, 200)
  assert.equal((await request(ctx.address, '/../../etc/passwd', {})).status, 404)

  const wrong = await request(ctx.address, '/__openpet/web/login', { method: 'POST', body: { password: 'wrong' } })
  assert.equal(wrong.status, 401)
  const login = await request(ctx.address, '/__openpet/web/login', { method: 'POST', body: { password: 'mesh-password' } })
  assert.equal(login.status, 200)
  const webToken = JSON.parse(login.body).data.token
  assert.match(webToken, /^[a-f0-9]{64}$/)

  const proxy = await request(ctx.address, '/api/v1/health', { headers: { authorization: `Bearer ${webToken}` } })
  assert.equal(proxy.status, 200)
  assert.equal(JSON.parse(proxy.body).authorization, 'Bearer child-session-token-01234567890123456789')
  const job = await request(ctx.address, '/api/v1/jobs/creator.character%3Aabc-123', { headers: { authorization: `Bearer ${webToken}` } })
  assert.equal(job.status, 200)
  for (const pathname of [
    '/api/v1/ai/images/web-generate',
    '/api/v1/creator/export',
    '/api/v1/creator/runs/run-1/retry-identity',
    '/api/v1/creator/runs/run-1/retry-action',
    '/api/v1/creator/runs/run-1/accept-action-candidate'
  ]) {
    const allowed = await request(ctx.address, pathname, {
      method: 'POST', headers: { authorization: `Bearer ${webToken}` }, body: {}
    })
    assert.equal(allowed.status, 200, pathname)
  }
  const preview = await request(ctx.address, '/api/v1/ai/images/preview?relativePath=creator-web%2Fruns%2Fjob-1%2F0001.png', {
    headers: { authorization: `Bearer ${webToken}` }
  })
  assert.equal(preview.status, 200)
  const forbiddenRoute = await request(ctx.address, '/api/v1/plugins', { headers: { authorization: `Bearer ${webToken}` } })
  assert.equal(forbiddenRoute.status, 403)
  const forbiddenMethod = await request(ctx.address, '/api/v1/health', { method: 'POST', headers: { authorization: `Bearer ${webToken}` }, body: {} })
  assert.equal(forbiddenMethod.status, 403)
  assert.equal((await request(ctx.address, '/api/v1/health')).status, 401)

  assert.equal((await request(ctx.address, '/__openpet/web/logout', { method: 'POST', headers: { authorization: `Bearer ${webToken}` } })).status, 200)
  assert.equal((await request(ctx.address, '/api/v1/health', { headers: { authorization: `Bearer ${webToken}` } })).status, 401)
})

test('configured web login remains available while the desktop Backend session is offline', async (t) => {
  const ctx = await fixture()
  t.after(async () => {
    await ctx.host.close()
    await new Promise((resolve) => ctx.upstream.close(resolve))
    fs.rmSync(ctx.root, { recursive: true, force: true })
  })

  const wrong = await request(ctx.address, '/__openpet/web/login', {
    method: 'POST',
    body: { password: 'wrong-password' }
  })
  assert.equal(wrong.status, 401)

  const login = await request(ctx.address, '/__openpet/web/login', {
    method: 'POST',
    body: { password: 'mesh-password' }
  })
  assert.equal(login.status, 200)
  const webToken = JSON.parse(login.body).data.token

  const offline = await request(ctx.address, '/api/v1/health', {
    headers: { authorization: `Bearer ${webToken}` }
  })
  assert.equal(offline.status, 503)
  assert.deepEqual(JSON.parse(offline.body), {
    ok: false,
    error: 'Backend session is offline'
  })

  const forbidden = await request(ctx.address, '/api/v1/plugins', {
    headers: { authorization: `Bearer ${webToken}` }
  })
  assert.equal(forbidden.status, 403)
})

test('web login enforces same-origin CSRF checks, sliding-window failure throttle, and oldest-token eviction', async (t) => {
  const ctx = await fixture()
  const root2 = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-web-throttle-'))
  const child2 = new EventEmitter()
  child2.pid = 1235
  child2.exitCode = null
  child2.send = (message) => {
    if (message.body.type !== 'init') return
    setImmediate(() => child2.emit('message', {
      v: 1,
      id: 'ready',
      at: Date.now(),
      body: { type: 'ready', port: ctx.upstream.address().port, apiVersion: 'v1', pid: child2.pid, sessionToken: 'child-session-token-throttle-0123456789', startupMs: 1 }
    }))
  }
  child2.kill = () => {
    child2.exitCode = 0
    setImmediate(() => child2.emit('exit', 0, 'SIGTERM'))
  }
  const throttledHost = (await hostModule).createBackendHost({
    port: 0,
    bridgePort: 48_343,
    backendPort: 48_344,
    dataDir: path.join(root2, 'data'),
    webRoot: path.join(ctx.root, 'web'),
    webPassword: 'mesh-password',
    maxWebLoginFailures: 3,
    webLoginFailureWindowMs: 60_000,
    sessionTtlMs: 40,
    fork: () => child2,
    startupTimeoutMs: 1000,
  })
  const throttledAddr = await throttledHost.listen()
  t.after(async () => {
    await throttledHost.close()
    await ctx.host.close()
    await new Promise((resolve) => ctx.upstream.close(resolve))
    fs.rmSync(ctx.root, { recursive: true, force: true })
    fs.rmSync(root2, { recursive: true, force: true })
  })

  // CSRF checks on ctx.address
  const crossSite = await request(ctx.address, '/__openpet/web/login', {
    method: 'POST',
    headers: { 'sec-fetch-site': 'cross-site' },
    body: { password: 'mesh-password' },
  })
  assert.equal(crossSite.status, 403)

  const crossOrigin = await request(ctx.address, '/__openpet/web/login', {
    method: 'POST',
    headers: { origin: 'http://evil.example' },
    body: { password: 'mesh-password' },
  })
  assert.equal(crossOrigin.status, 403)

  const sameOrigin = await request(ctx.address, '/__openpet/web/login', {
    method: 'POST',
    headers: { origin: `http://127.0.0.1:${ctx.address.port}` },
    body: { password: 'mesh-password' },
  })
  assert.equal(sameOrigin.status, 200)

  // Oldest token eviction at capacity 8 (already issued 1 token above, issue 8 more)
  const session = await request(ctx.address, '/__openpet/session', {
    method: 'POST',
    body: { bridgeToken: 'b'.repeat(64), providerKeys: {}, localHttpConfig: { enabled: false, host: '127.0.0.1', port: 0 } },
  })
  assert.equal(session.status, 200)
  const firstToken = JSON.parse(sameOrigin.body).data.token
  const issued = [firstToken]
  for (let i = 0; i < 8; i += 1) {
    const res = await request(ctx.address, '/__openpet/web/login', {
      method: 'POST',
      body: { password: 'mesh-password' },
    })
    assert.equal(res.status, 200)
    issued.push(JSON.parse(res.body).data.token)
  }
  assert.equal((await request(ctx.address, '/api/v1/health', { headers: { authorization: `Bearer ${firstToken}` } })).status, 401)
  assert.equal((await request(ctx.address, '/api/v1/health', { headers: { authorization: `Bearer ${issued.at(-1)}` } })).status, 200)

  // Failed login throttle (maxWebLoginFailures = 3)
  for (let i = 0; i < 3; i += 1) {
    const bad = await request(throttledAddr, '/__openpet/web/login', {
      method: 'POST',
      body: { password: 'wrong' },
    })
    assert.equal(bad.status, 401)
  }
  const throttled = await request(throttledAddr, '/__openpet/web/login', {
    method: 'POST',
    body: { password: 'mesh-password' },
  })
  assert.equal(throttled.status, 429)

  // Web token requests do not extend sessionTtlMs via touch(active)
  const s2 = await request(throttledAddr, '/__openpet/session', {
    method: 'POST',
    body: { bridgeToken: 'c'.repeat(64), providerKeys: {}, localHttpConfig: { enabled: false, host: '127.0.0.1', port: 0 } },
  })
  assert.equal(s2.status, 200)
  const login2 = await request(ctx.address, '/__openpet/web/login', { method: 'POST', body: { password: 'mesh-password' } })
  assert.equal(login2.status, 200)
  // Create a fresh host with valid login on throttledAddr? throttledAddr is currently throttled for login,
  // so log in via a 2nd web token on ctx? Wait: ctx has default sessionTtlMs (30s). Let's test touch on a dedicated host or unthrottled host:
  const root3 = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-web-touch-'))
  const child3 = new EventEmitter()
  child3.pid = 1236
  child3.exitCode = null
  child3.send = (message) => {
    if (message.body.type !== 'init') return
    setImmediate(() => child3.emit('message', {
      v: 1,
      id: 'ready',
      at: Date.now(),
      body: { type: 'ready', port: ctx.upstream.address().port, apiVersion: 'v1', pid: child3.pid, sessionToken: 'child-session-token-touch-01234567890', startupMs: 1 }
    }))
  }
  child3.kill = () => {
    child3.exitCode = 0
    setImmediate(() => child3.emit('exit', 0, 'SIGTERM'))
  }
  const touchHost = (await hostModule).createBackendHost({
    port: 0,
    bridgePort: 48_345,
    backendPort: 48_346,
    dataDir: path.join(root3, 'data'),
    webRoot: path.join(ctx.root, 'web'),
    webPassword: 'mesh-password',
    sessionTtlMs: 80,
    fork: () => child3,
    startupTimeoutMs: 1000,
  })
  const touchAddr = await touchHost.listen()
  t.after(async () => {
    await touchHost.close()
    fs.rmSync(root3, { recursive: true, force: true })
  })
  const s3 = await request(touchAddr, '/__openpet/session', {
    method: 'POST',
    body: { bridgeToken: 'd'.repeat(64), providerKeys: {}, localHttpConfig: { enabled: false, host: '127.0.0.1', port: 0 } },
  })
  assert.equal(s3.status, 200)
  const wt3Res = await request(touchAddr, '/__openpet/web/login', { method: 'POST', body: { password: 'mesh-password' } })
  const wt3 = JSON.parse(wt3Res.body).data.token
  for (let i = 0; i < 6; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 25))
    await request(touchAddr, '/__openpet/heartbeat', { method: 'POST', headers: { authorization: `Bearer ${wt3}` } })
    await request(touchAddr, '/api/v1/health', { headers: { authorization: `Bearer ${wt3}` } })
  }
  assert.equal(touchHost.getState().status, 'idle')
})
