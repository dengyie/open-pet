const test = require('node:test')
const assert = require('node:assert/strict')

const { createMcpTransportService, validateInputSchema } = require('../../apps/desktop/src/services/mcp-transport-service')

const createRequest = (sessionId = '') => ({ headers: sessionId ? { 'mcp-session-id': sessionId } : {} })

test('mcp transport creates sessions and expires them by ttl', () => {
  let now = 1000
  const service = createMcpTransportService({
    petService: { getSnapshot: () => ({ ok: true }) },
    sessionTtlMs: 50,
    nowMs: () => now
  })

  const initialized = service.handleJsonRpc(createRequest(), { jsonrpc: '2.0', id: 1, method: 'initialize' })
  const sessionId = initialized.headers['Mcp-Session-Id']

  assert.equal(service.hasSession(createRequest(sessionId)), true)
  now += 51
  assert.equal(service.hasSession(createRequest(sessionId)), false)
})

test('mcp transport validates tool input schema', () => {
  const schema = {
    type: 'object',
    properties: { text: { type: 'string' } },
    required: ['text'],
    additionalProperties: false
  }

  assert.doesNotThrow(() => validateInputSchema(schema, { text: 'hello' }))
  assert.throws(() => validateInputSchema(schema, {}), /required: text/)
  assert.throws(() => validateInputSchema(schema, { text: 1 }), /text must be a string/)
  assert.throws(() => validateInputSchema(schema, { text: 'ok', extra: true }), /not allowed: extra/)
  assert.throws(() => validateInputSchema({
    type: 'object',
    properties: { ttlMs: { type: 'number' } },
    additionalProperties: false
  }, { ttlMs: '700' }), /ttlMs must be a number/)
})

test('mcp transport tools call uses pet service and rejects invalid args', () => {
  const calls = []
  const service = createMcpTransportService({
    petService: {
      getSnapshot: () => ({ ok: true }),
      say: (payload) => {
        calls.push(payload)
        return payload
      }
    }
  })
  const initialized = service.handleJsonRpc(createRequest(), { jsonrpc: '2.0', id: 1, method: 'initialize' })
  const request = createRequest(initialized.headers['Mcp-Session-Id'])

  const ok = service.handleJsonRpc(request, {
    jsonrpc: '2.0',
    id: 2,
    method: 'tools/call',
    params: { name: 'openpet.say', arguments: { text: 'hello' } }
  })
  const bad = service.handleJsonRpc(request, {
    jsonrpc: '2.0',
    id: 3,
    method: 'tools/call',
    params: { name: 'openpet.say', arguments: { text: 'hello', extra: true } }
  })
  const legacy = service.handleJsonRpc(request, {
    jsonrpc: '2.0',
    id: 4,
    method: 'tools/call',
    params: { name: 'ibot.say', arguments: { text: 'legacy' } }
  })

  assert.deepEqual(calls, [
    { text: 'hello', ttlMs: undefined, source: 'mcp', sourceSurface: 'mcp-tool' },
    { text: 'legacy', ttlMs: undefined, source: 'mcp', sourceSurface: 'mcp-tool' }
  ])
  assert.equal(ok.body.result.structuredContent.text, 'hello')
  assert.equal(bad.body.error.code, -32602)
  assert.equal(legacy.body.result.structuredContent.text, 'legacy')
})

test('mcp transport preserves JSON-RPC errors for asynchronous Shell failures', async () => {
  const service = createMcpTransportService({
    petService: {
      getSnapshot: () => ({}),
      say: async () => { throw new Error('Shell pet command failed') }
    }
  })
  const initialized = service.handleJsonRpc(createRequest(), { jsonrpc: '2.0', id: 1, method: 'initialize' })
  const result = await service.handleJsonRpc(createRequest(initialized.headers['Mcp-Session-Id']), {
    jsonrpc: '2.0',
    id: 2,
    method: 'tools/call',
    params: { name: 'openpet.say', arguments: { text: 'hello' } }
  })
  assert.deepEqual(result.body, { jsonrpc: '2.0', id: 2, error: { code: -32602, message: 'Shell pet command failed' } })
})

test('mcp transport handles notifications with 202 empty body and ping with empty result', () => {
  const service = createMcpTransportService({
    petService: { getSnapshot: () => ({}) }
  })
  const initialized = service.handleJsonRpc(createRequest(), { jsonrpc: '2.0', id: 1, method: 'initialize' })
  const request = createRequest(initialized.headers['Mcp-Session-Id'])

  const notifyInitialized = service.handleJsonRpc(request, { jsonrpc: '2.0', method: 'notifications/initialized' })
  assert.equal(notifyInitialized.statusCode, 202)
  assert.equal(notifyInitialized.body, null)

  const notifyCustom = service.handleJsonRpc(request, { jsonrpc: '2.0', method: 'notifications/progress' })
  assert.equal(notifyCustom.statusCode, 202)
  assert.equal(notifyCustom.body, null)

  const withId = service.handleJsonRpc(request, { jsonrpc: '2.0', id: 9, method: 'notifications/initialized' })
  assert.equal(withId.statusCode, 200)
  assert.equal(withId.body.error.code, -32601)

  const pinged = service.handleJsonRpc(request, { jsonrpc: '2.0', id: 5, method: 'ping' })
  assert.equal(pinged.statusCode, 200)
  assert.deepEqual(pinged.body, { jsonrpc: '2.0', id: 5, result: {} })
})

test('mcp transport deletes individual sessions and evicts least recently used sessions', () => {
  let now = 1000
  const service = createMcpTransportService({
    petService: { getSnapshot: () => ({}) },
    maxSessions: 2,
    sessionTtlMs: 100,
    nowMs: () => now
  })

  const s1 = service.handleJsonRpc(createRequest(), { jsonrpc: '2.0', id: 1, method: 'initialize' }).headers['Mcp-Session-Id']
  now += 1
  const s2 = service.handleJsonRpc(createRequest(), { jsonrpc: '2.0', id: 2, method: 'initialize' }).headers['Mcp-Session-Id']
  now += 1
  // Touch s1 so s2 becomes the least recently used session.
  const ping1 = service.handleJsonRpc(createRequest(s1), { jsonrpc: '2.0', id: 3, method: 'ping' })
  assert.equal(ping1.statusCode, 200)

  now += 1
  const s3 = service.handleJsonRpc(createRequest(), { jsonrpc: '2.0', id: 4, method: 'initialize' }).headers['Mcp-Session-Id']

  assert.equal(service.hasSession(createRequest(s1)), true)
  assert.equal(service.hasSession(createRequest(s2)), false)
  assert.equal(service.hasSession(createRequest(s3)), true)

  assert.equal(service.deleteSession(createRequest(s1)), true)
  assert.equal(service.deleteSession(createRequest(s1)), false)
  assert.equal(service.hasSession(createRequest(s1)), false)
  assert.equal(service.hasSession(createRequest(s3)), true)
})
