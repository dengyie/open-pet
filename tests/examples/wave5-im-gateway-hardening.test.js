const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const { test } = require('node:test')

const { createQqOfficialAdapter } = require('../../examples/plugins/im-gateway/service/adapters/qq-official')
const { createTelegramAdapter } = require('../../examples/plugins/im-gateway/service/adapters/telegram')
const { callbackSignature, createWecomAdapter } = require('../../examples/plugins/im-gateway/service/adapters/wecom')
const { normalizeImGatewayConfig } = require('../../examples/plugins/im-gateway/service/config')
const { createImGateway } = require('../../examples/plugins/im-gateway/service/core/gateway')
const { createSlidingWindowRateLimiter } = require('../../examples/plugins/im-gateway/service/core/rate-limiter')
const { createImGatewayServer } = require('../../examples/plugins/im-gateway/service/im-gateway-service')

class FakeSocket {
  constructor() {
    this.sent = []
    this.listeners = new Map()
    this.closed = false
  }

  on(event, handler) {
    const list = this.listeners.get(event) || []
    list.push(handler)
    this.listeners.set(event, list)
  }

  emit(event, value) {
    for (const handler of this.listeners.get(event) || []) handler(value)
  }

  send(value) {
    this.sent.push(JSON.parse(value))
  }

  close() {
    this.closed = true
    this.emit('close')
  }
}

const createWecomCredentials = () => ({
  corpId: 'corp-id',
  corpSecret: 'corp-secret',
  token: 'callback-token',
  encodingAesKey: Buffer.alloc(32, 7).toString('base64').replace(/=+$/, '')
})

const encryptWecom = (message, credentials, receiveId = credentials.corpId) => {
  const key = Buffer.from(`${credentials.encodingAesKey}=`, 'base64')
  const content = Buffer.from(message)
  const body = Buffer.alloc(20 + content.length + Buffer.byteLength(receiveId))
  crypto.randomFillSync(body.subarray(0, 16))
  body.writeUInt32BE(content.length, 16)
  content.copy(body, 20)
  Buffer.from(receiveId).copy(body, 20 + content.length)
  const padLength = 32 - (body.length % 32)
  const padded = Buffer.concat([body, Buffer.alloc(padLength, padLength)])
  const cipher = crypto.createCipheriv('aes-256-cbc', key, key.subarray(0, 16))
  cipher.setAutoPadding(false)
  return Buffer.concat([cipher.update(padded), cipher.final()]).toString('base64')
}

test('qq-official identifies with shard [0, 1] and emits canonical health error codes', async () => {
  const missing = createQqOfficialAdapter({ config: { qqEnabled: true }, secrets: {} })
  await missing.start()
  assert.equal(missing.getStatus().status, 'missing-credentials')
  assert.equal(missing.getStatus().lastErrorCode, 'qq-missing-credentials')

  const socket = new FakeSocket()
  const adapter = createQqOfficialAdapter({
    config: { qqEnabled: true },
    secrets: { appId: 'app-1', clientSecret: 'secret-1' },
    httpClient: {
      request: async () => ({ status: 200, body: { access_token: 'tok-1', expires_in: 3600 } })
    },
    websocketFactory: () => socket
  })
  const releases = []
  adapter.onMessage(() => new Promise((resolve) => releases.push(resolve)))
  await adapter.start()
  socket.emit('open')
  socket.emit('message', JSON.stringify({ op: 10, d: { heartbeat_interval: 60000 } }))

  assert.deepEqual(socket.sent[0], {
    op: 2,
    d: { token: 'QQBot tok-1', intents: 1107296256, shard: [0, 1] }
  })

  for (let i = 0; i < 129; i += 1) {
    socket.emit('message', JSON.stringify({
      op: 0,
      t: 'C2C_MESSAGE_CREATE',
      d: { id: `m-${i}`, author: { user_openid: 'u1' }, content: 'hi' }
    }))
  }
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(adapter.getStatus().pendingHandlerCount, 128)
  assert.equal(adapter.getStatus().droppedHandlerCount, 1)
  assert.equal(adapter.getStatus().lastErrorCode, 'handler-overloaded')

  for (const release of releases) release()
  await adapter.stop()
})

test('qq-official proactively refreshes token before expiry and retries once on 401', async () => {
  let currentMs = 1_000_000
  let tokenIndex = 0
  const postCalls = []
  let force401Once = true
  const socket = new FakeSocket()

  const adapter = createQqOfficialAdapter({
    config: { qqEnabled: true },
    secrets: { appId: 'app-1', clientSecret: 'secret-1' },
    clock: { nowMs: () => currentMs },
    httpClient: {
      request: async (url, options = {}) => {
        if (url.endsWith('/app/getAppAccessToken')) {
          tokenIndex += 1
          return { status: 200, body: { access_token: `tok-${tokenIndex}`, expires_in: 120 } }
        }
        postCalls.push({ url, auth: options.headers.Authorization })
        if (force401Once && options.headers.Authorization === 'QQBot tok-2') {
          force401Once = false
          return { status: 401, ok: false, body: { message: 'token expired' } }
        }
        return { status: 200, body: { id: 'ok' } }
      }
    },
    websocketFactory: () => socket
  })

  await adapter.start()
  socket.emit('open')
  socket.emit('message', JSON.stringify({ op: 10, d: { heartbeat_interval: 60000 } }))

  // Within valid window (60s refresh margin on 120s TTL -> refreshes at >= +60s)
  currentMs += 30_000
  await adapter.sendReceipt({ chatType: 'private', chatId: 'user-1', messageId: 'msg-1' }, 'first')
  assert.equal(tokenIndex, 1)

  // Advance past refresh margin (+60s from issue) -> proactive refresh to tok-2, then 401 triggers refresh to tok-3
  currentMs += 35_000
  await adapter.sendReceipt({ chatType: 'private', chatId: 'user-1', messageId: 'msg-2' }, 'second')
  assert.equal(tokenIndex, 3)
  assert.deepEqual(postCalls.map((call) => call.auth), [
    'QQBot tok-1',
    'QQBot tok-2',
    'QQBot tok-3'
  ])

  await adapter.stop()
})

test('qq-official schedules bounded exponential backoff reconnect on op 7, op 9, and unexpected close and cancels on stop', async () => {
  const scheduled = []
  const cleared = []
  let timerSeq = 0
  const sockets = []

  const adapter = createQqOfficialAdapter({
    config: { qqEnabled: true },
    secrets: { appId: 'app-1', clientSecret: 'secret-1' },
    reconnectBaseDelayMs: 100,
    reconnectMaxDelayMs: 250,
    maxReconnectAttempts: 4,
    clock: {
      setTimeout: (fn, delay) => {
        const id = ++timerSeq
        scheduled.push({ id, fn, delay })
        return id
      },
      clearTimeout: (id) => {
        cleared.push(id)
      }
    },
    httpClient: {
      request: async () => ({ status: 200, body: { access_token: `tok-${sockets.length + 1}`, expires_in: 3600 } })
    },
    websocketFactory: () => {
      const ws = new FakeSocket()
      sockets.push(ws)
      return ws
    }
  })

  await adapter.start()
  assert.equal(sockets.length, 1)
  sockets[0].emit('open')
  sockets[0].emit('message', JSON.stringify({ op: 10, d: { heartbeat_interval: 60000 } }))
  sockets[0].emit('message', JSON.stringify({ op: 0, s: 12, t: 'C2C_MESSAGE_CREATE', d: { id: 'u1', author: { user_openid: 'u' }, content: 'hi' } }))

  // Unexpected close triggers attempt 1 (100ms)
  sockets[0].emit('close')
  assert.equal(adapter.getStatus().status, 'disconnected')
  const reconnect1 = scheduled.find((entry) => entry.delay === 100)
  assert.ok(reconnect1)
  reconnect1.fn()
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(sockets.length, 2)

  // Before op 10 resets attempt counter, op 7 triggers attempt 2 (200ms)
  sockets[1].emit('message', JSON.stringify({ op: 7, d: null }))
  assert.equal(adapter.getStatus().lastErrorCode, 'qq-reconnect-required')
  const reconnect2 = scheduled.find((entry) => entry.delay === 200)
  assert.ok(reconnect2)
  reconnect2.fn()
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(sockets.length, 3)

  // op 9 invalid session clears sequence and triggers bounded max delay (250ms) -> fresh identify
  sockets[2].emit('message', JSON.stringify({ op: 9, d: false }))
  assert.equal(adapter.getStatus().lastErrorCode, 'qq-invalid-session')
  const reconnect3 = scheduled.find((entry) => entry.delay === 250)
  assert.ok(reconnect3)
  reconnect3.fn()
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(sockets.length, 4)

  // Fresh op 10 sends shard [0, 1] and resets backoff
  sockets[3].emit('open')
  sockets[3].emit('message', JSON.stringify({ op: 10, d: { heartbeat_interval: 60000 } }))
  assert.deepEqual(sockets[3].sent[0].d.shard, [0, 1])

  // Trigger another close, then stop() cancels the pending reconnect timer cleanly
  sockets[3].emit('close')
  const pendingReconnect = scheduled.at(-1)
  await adapter.stop()
  assert.equal(cleared.includes(pendingReconnect.id), true)
  assert.equal(adapter.getStatus().status, 'stopped')
})

test('telegram adapter restarts polling with bounded exponential backoff on transient error and cancels on stop', async () => {
  const scheduled = []
  const cleared = []
  let timerSeq = 0
  let startCount = 0
  let onStartRef = null

  class FlakyBot {
    on() {}
    catch() {}
    start(options = {}) {
      startCount += 1
      if (startCount <= 3) {
        return Promise.reject(new Error(`transient network failure ${startCount}`))
      }
      onStartRef = options.onStart
      options.onStart?.()
      return new Promise(() => {})
    }
    stop() {}
  }

  const adapter = createTelegramAdapter({
    token: 'telegram-token',
    config: normalizeImGatewayConfig({ telegramEnabled: true }),
    grammy: { Bot: FlakyBot },
    pollingRetryBaseDelayMs: 50,
    pollingRetryMaxDelayMs: 120,
    maxPollingRetries: 5,
    clock: {
      setTimeout: (fn, delay) => {
        const id = ++timerSeq
        scheduled.push({ id, fn, delay })
        return id
      },
      clearTimeout: (id) => cleared.push(id)
    }
  })

  await adapter.start()
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(startCount, 1)
  assert.equal(adapter.getStatus().status, 'failed')
  assert.equal(scheduled[0].delay, 50)

  scheduled[0].fn()
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(startCount, 2)
  assert.equal(scheduled[1].delay, 100)

  scheduled[1].fn()
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(startCount, 3)
  assert.equal(scheduled[2].delay, 120)

  scheduled[2].fn()
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(startCount, 4)
  assert.equal(typeof onStartRef, 'function')
  assert.equal(adapter.getStatus().status, 'connected')
  assert.equal(adapter.getStatus().lastErrorCode, '')

  await adapter.stop()
  assert.equal(adapter.getStatus().status, 'stopped')

  // Verify stop() cancels a pending retry timer
  let stoppedStartCount = 0
  class AlwaysFailBot {
    on() {}
    catch() {}
    start() {
      stoppedStartCount += 1
      return Promise.reject(new Error('network down'))
    }
    stop() {}
  }
  const scheduled2 = []
  const cleared2 = []
  const adapter2 = createTelegramAdapter({
    token: 'telegram-token',
    config: normalizeImGatewayConfig({ telegramEnabled: true }),
    grammy: { Bot: AlwaysFailBot },
    pollingRetryBaseDelayMs: 50,
    clock: {
      setTimeout: (fn, delay) => {
        const id = ++timerSeq
        scheduled2.push({ id, fn, delay })
        return id
      },
      clearTimeout: (id) => cleared2.push(id)
    }
  })
  await adapter2.start()
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(stoppedStartCount, 1)
  assert.equal(scheduled2.length, 1)
  await adapter2.stop()
  assert.equal(cleared2.includes(scheduled2[0].id), true)
  scheduled2[0].fn()
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(stoppedStartCount, 1)
})

test('wecom routes group chatid replies to appchat/send and private replies to message/send', async () => {
  const credentials = createWecomCredentials()
  const requests = []
  const adapter = createWecomAdapter({
    config: { wecomEnabled: true, wecomCorpId: credentials.corpId, wecomAgentId: 7 },
    secrets: credentials,
    httpClient: {
      request: async ({ method, url, body }) => {
        requests.push({ method, url, body })
        if (url.includes('/cgi-bin/gettoken')) {
          return { status: 200, ok: true, json: async () => ({ errcode: 0, access_token: 'tok-wecom', expires_in: 7200 }) }
        }
        return { status: 200, ok: true, json: async () => ({ errcode: 0 }) }
      }
    }
  })
  await adapter.start()

  await adapter.sendReceipt({ chatType: 'private', chatId: 'user-1' }, 'hello user')
  await adapter.sendReceipt({ chatType: 'group', chatId: 'chat-group-9' }, 'hello group')

  assert.equal(requests.length, 3)
  assert.match(requests[1].url, /\/cgi-bin\/message\/send\?access_token=tok-wecom/)
  assert.deepEqual(requests[1].body, {
    touser: 'user-1',
    msgtype: 'text',
    agentid: 7,
    text: { content: 'hello user' }
  })
  assert.match(requests[2].url, /\/cgi-bin\/appchat\/send\?access_token=tok-wecom/)
  assert.deepEqual(requests[2].body, {
    chatid: 'chat-group-9',
    msgtype: 'text',
    text: { content: 'hello group' }
  })
})

test('wecom enforces +-300s timestamp freshness window and emits canonical health codes', async () => {
  const credentials = createWecomCredentials()
  let currentMs = 1_750_000_000_000
  const currentSec = () => Math.floor(currentMs / 1000)

  const missing = createWecomAdapter({
    config: { wecomEnabled: true, wecomCorpId: credentials.corpId, wecomAgentId: 1 },
    secrets: { token: credentials.token }
  })
  await missing.start()
  assert.equal(missing.health().lastErrorCode, 'wecom-missing-credentials')

  const adapter = createWecomAdapter({
    config: { wecomEnabled: true, wecomCorpId: credentials.corpId, wecomAgentId: 1 },
    secrets: credentials,
    clock: { nowMs: () => currentMs },
    stopTimeoutMs: 5
  })
  let shouldFail = false
  let blockHandler = false
  adapter.onMessage(async () => {
    if (blockHandler) {
      await new Promise((resolve) => setTimeout(resolve, 30))
    }
    if (shouldFail) throw new Error('boom')
  })
  await adapter.start()

  const signAt = (ts, msgId, nonce = 'n1') => ({
    body: { MsgId: msgId, FromUserName: 'u1', Content: 'hello' },
    timestamp: String(ts),
    nonce,
    signature: callbackSignature({ token: credentials.token, timestamp: String(ts), nonce })
  })

  // Stale (-301s), future (+301s), empty, and non-numeric timestamps are rejected even with valid signature
  assert.equal(adapter.verifyCallback(signAt(currentSec() - 301, 'stale-1')), false)
  assert.deepEqual(await adapter.handleUpdate(signAt(currentSec() - 301, 'stale-1')), { ok: false, error: 'wecom-stale-timestamp' })
  assert.deepEqual(await adapter.handleUpdate(signAt(currentSec() + 301, 'future-1')), { ok: false, error: 'wecom-stale-timestamp' })
  assert.deepEqual(await adapter.handleUpdate(signAt('', 'empty-1')), { ok: false, error: 'wecom-stale-timestamp' })
  assert.deepEqual(await adapter.handleUpdate(signAt('not-a-number', 'bad-1')), { ok: false, error: 'wecom-stale-timestamp' })

  // Boundary +-300s succeeds
  assert.deepEqual(await adapter.handleUpdate(signAt(currentSec() - 300, 'edge-past')), { ok: true, accepted: true })
  assert.deepEqual(await adapter.handleUpdate(signAt(currentSec() + 300, 'edge-future', 'n2')), { ok: true, accepted: true })

  // Invalid signature emits wecom-invalid-signature
  assert.deepEqual(await adapter.handleUpdate({
    body: { MsgId: 'bad-sig' },
    timestamp: String(currentSec()),
    nonce: 'n3',
    signature: 'bad'
  }), { ok: false, error: 'wecom-invalid-signature' })
  assert.equal(adapter.health().lastErrorCode, 'wecom-invalid-signature')

  // Handler failure emits wecom-handler-failed
  shouldFail = true
  assert.deepEqual(await adapter.handleUpdate(signAt(currentSec(), 'fail-1', 'n4')), { ok: false, error: 'wecom-handler-failed' })
  assert.equal(adapter.health().lastErrorCode, 'wecom-handler-failed')

  // Stop timeout emits wecom-stop-timeout
  shouldFail = false
  blockHandler = true
  const inFlight = adapter.handleUpdate(signAt(currentSec(), 'hang-1', 'n5'))
  await new Promise((resolve) => setImmediate(resolve))
  await adapter.stop()
  assert.equal(adapter.health().lastErrorCode, 'wecom-stop-timeout')
  await inFlight
})

test('im-gateway-service rejects empty decryptEcho with 400 instead of echoing raw ciphertext', async () => {
  const credentials = createWecomCredentials()
  const nowSec = Math.floor(Date.now() / 1000)
  const emptyEncrypted = encryptWecom('', credentials)
  const adapter = createWecomAdapter({
    config: { wecomEnabled: true, wecomCorpId: credentials.corpId, wecomAgentId: 1 },
    secrets: credentials
  })
  const service = createImGatewayServer({
    config: { wecomEnabled: true, wecomCorpId: credentials.corpId, wecomAgentId: 1 },
    adapters: [adapter],
    bridgeClient: {}
  })

  try {
    await service.start(0)
    const port = service.server.address().port
    const query = new URLSearchParams({
      echostr: emptyEncrypted,
      timestamp: String(nowSec),
      nonce: 'nonce-empty',
      msg_signature: callbackSignature({
        token: credentials.token,
        timestamp: String(nowSec),
        nonce: 'nonce-empty',
        encrypt: emptyEncrypted
      })
    })
    const res = await fetch(`http://127.0.0.1:${port}/wecom/callback?${query}`)
    assert.equal(res.status, 400)
    const text = await res.text()
    assert.equal(text, 'invalid-encrypted-callback')
    assert.equal(text.includes(emptyEncrypted), false)
  } finally {
    await service.close()
  }
})

test('gateway rate limits pre-allowlist helper commands, regular commands, and pet-say and passes routedMessage on ai rate limit', async () => {
  const sayCalls = []
  const sentMessages = []
  let clockMs = 10_000
  const adapter = {
    id: 'qq-official',
    platform: 'qq-official',
    sendReceipt: async (msg, text) => sentMessages.push({ msg, text })
  }
  const gateway = createImGateway({
    adapters: [adapter],
    bridgeClient: {
      say: async (payload) => sayCalls.push(payload),
      aiChat: async () => ({ reply: 'ai-ok' })
    },
    aiRateLimiter: createSlidingWindowRateLimiter({
      nowMs: () => clockMs,
      windowMs: 30000,
      limits: { private: 2, group: 1 }
    }),
    config: normalizeImGatewayConfig({
      qqEnabled: true,
      allowedUsers: 'allowed-user',
      privateTextMode: 'pet-say',
      receiptMode: 'commands-only'
    })
  })

  // Unauthenticated caller cannot bypass rate limits using /openpet whoami or /openpet chatid
  for (let i = 0; i < 4; i += 1) {
    await gateway.handleMessage(adapter, {
      platform: 'qq-official',
      chatType: 'private',
      chatId: 'anon-chat',
      userId: 'anon-user',
      messageId: `who-${i}`,
      text: i % 2 === 0 ? '/openpet whoami' : '/openpet chatid'
    })
  }
  assert.equal(sentMessages.length, 2)
  assert.equal(gateway.getHealth().adapters['qq-official'].lastDiagnosticCode, 'rate-limited')

  // Allowed user: regular commands and pet-say share bounded rate limit
  await gateway.handleMessage(adapter, {
    platform: 'qq-official',
    chatType: 'private',
    chatId: 'user-chat',
    userId: 'allowed-user',
    messageId: 'cmd-1',
    text: '/openpet status'
  })
  await gateway.handleMessage(adapter, {
    platform: 'qq-official',
    chatType: 'private',
    chatId: 'user-chat',
    userId: 'allowed-user',
    messageId: 'say-1',
    text: 'hello pet'
  })
  await gateway.handleMessage(adapter, {
    platform: 'qq-official',
    chatType: 'private',
    chatId: 'user-chat',
    userId: 'allowed-user',
    messageId: 'cmd-blocked',
    text: '/openpet status'
  })
  await gateway.handleMessage(adapter, {
    platform: 'qq-official',
    chatType: 'private',
    chatId: 'user-chat',
    userId: 'allowed-user',
    messageId: 'say-blocked',
    text: 'should be blocked'
  })
  assert.equal(sentMessages.length, 3)
  assert.deepEqual(sayCalls, [{ text: 'hello pet', ttlMs: 6000 }])

  // Verify ai-chat rate-limit notice receives routedMessage with authoritative adapter platform
  sentMessages.length = 0
  const aiGateway = createImGateway({
    adapters: [adapter],
    bridgeClient: { aiChat: async () => ({ reply: 'ok' }) },
    aiRateLimiter: createSlidingWindowRateLimiter({
      nowMs: () => clockMs,
      windowMs: 30000,
      limits: { private: 1, group: 1 }
    }),
    config: normalizeImGatewayConfig({
      qqEnabled: true,
      allowedUsers: 'allowed-user',
      privateTextMode: 'ai-chat'
    })
  })
  await aiGateway.handleMessage(adapter, {
    platform: 'spoofed-platform',
    chatType: 'private',
    chatId: 'ai-chat-1',
    userId: 'allowed-user',
    messageId: 'ai-1',
    text: 'first'
  })
  await aiGateway.handleMessage(adapter, {
    platform: 'spoofed-platform',
    chatType: 'private',
    chatId: 'ai-chat-1',
    userId: 'allowed-user',
    messageId: 'ai-2',
    text: 'second'
  })
  assert.equal(sentMessages.at(-1).text, 'Too many requests. Please try again in a moment.')
  assert.equal(sentMessages.at(-1).msg.platform, 'qq-official')
})
