const test = require('node:test')
const assert = require('node:assert/strict')
const http = require('node:http')
const { setTimeout: delay } = require('node:timers/promises')

const { callBridge } = require('../../examples/plugins/creator-studio/lib/bridge-client')

test('video bridge carries only terminal provider status from a poll response', async t => {
  const previous = { url: process.env.OPENPET_BRIDGE_URL, token: process.env.OPENPET_BRIDGE_TOKEN, fetch: global.fetch }
  t.after(() => {
    global.fetch = previous.fetch
    for (const [key, value] of [['OPENPET_BRIDGE_URL', previous.url], ['OPENPET_BRIDGE_TOKEN', previous.token]]) value === undefined ? delete process.env[key] : process.env[key] = value
  })
  process.env.OPENPET_BRIDGE_URL = 'http://127.0.0.1:1'
  process.env.OPENPET_BRIDGE_TOKEN = 'fixture-token'
  for (const [stage, providerTaskStatus, expected] of [['poll', 'failed', 'failed'], ['poll', 'queued', undefined], ['submit', 'failed', undefined]]) {
    global.fetch = async () => new Response(JSON.stringify({ ok: false, code: 'video_provider_unavailable', retryable: false,
      errorDetails: { taskId: 'paid-task-1', stage, providerTaskStatus } }))
    await assert.rejects(callBridge('/creator/model-video-generate'), error => {
      assert.equal(error.providerTaskStatus, expected)
      assert.equal(error.retryable, false)
      return true
    })
  }
})

test('video bridge keeps only allowlisted submit correlation details', async t => {
  const previous = { url: process.env.OPENPET_BRIDGE_URL, token: process.env.OPENPET_BRIDGE_TOKEN, fetch: global.fetch }
  t.after(() => {
    global.fetch = previous.fetch
    for (const [key, value] of [['OPENPET_BRIDGE_URL', previous.url], ['OPENPET_BRIDGE_TOKEN', previous.token]]) value === undefined ? delete process.env[key] : process.env[key] = value
  })
  process.env.OPENPET_BRIDGE_URL = 'http://127.0.0.1:1'
  process.env.OPENPET_BRIDGE_TOKEN = 'fixture-token'
  global.fetch = async () => new Response(JSON.stringify({ ok: false, code: 'video_provider_http_error', retryable: false,
    errorDetails: { stage: 'submit', httpStatus: 409, upstreamCode: 'fail_to_fetch_task', providerRequestId: 'req_abc-123:west', arbitrary: 'must-not-cross' } }))
  await assert.rejects(callBridge('/creator/model-video-generate'), error => {
    assert.equal(error.status, 409)
    assert.equal(error.upstreamCode, 'fail_to_fetch_task')
    assert.equal(error.providerRequestId, 'req_abc-123:west')
    assert.equal(error.arbitrary, undefined)
    return true
  })
})

test('video bridge transport loss is an uncertain paid outcome, never a replayable candidate failure', async () => {
  const previous = { url: process.env.OPENPET_BRIDGE_URL, token: process.env.OPENPET_BRIDGE_TOKEN, fetch: global.fetch }
  process.env.OPENPET_BRIDGE_URL = 'http://127.0.0.1:1'
  process.env.OPENPET_BRIDGE_TOKEN = 'fixture-token'
  global.fetch = async () => { throw new TypeError('fetch failed') }
  try {
    await assert.rejects(callBridge('/creator/model-video-generate'), error => {
      assert.equal(error.code, 'video_generation_outcome_unknown')
      assert.equal(error.retryable, false)
      return true
    })
  } finally {
    global.fetch = previous.fetch
    for (const [key, value] of [['OPENPET_BRIDGE_URL', previous.url], ['OPENPET_BRIDGE_TOKEN', previous.token]]) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
})

test('video bridge incomplete JSON is uncertain, while explicit caller cancellation remains cancellation', async () => {
  const previous = { url: process.env.OPENPET_BRIDGE_URL, token: process.env.OPENPET_BRIDGE_TOKEN, fetch: global.fetch }
  process.env.OPENPET_BRIDGE_URL = 'http://127.0.0.1:1'
  process.env.OPENPET_BRIDGE_TOKEN = 'fixture-token'
  const failure = new Error('response terminated')
  global.fetch = async () => ({ json: async () => { throw failure } })
  try {
    await assert.rejects(callBridge('/creator/model-video-generate'), { code: 'video_generation_outcome_unknown', retryable: false })
    const controller = new AbortController()
    controller.abort(failure)
    await assert.rejects(callBridge('/creator/model-video-generate', {}, { signal: controller.signal }), error => error === failure)
  } finally {
    global.fetch = previous.fetch
    for (const [key, value] of [['OPENPET_BRIDGE_URL', previous.url], ['OPENPET_BRIDGE_TOKEN', previous.token]]) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
})

test('creator bridge client preserves structured provider attempt diagnostics', async () => {
  const server = http.createServer((_request, response) => {
    response.writeHead(400, { 'Content-Type': 'application/json' })
    response.end(JSON.stringify({
      ok: false,
      error: 'Image Provider generation failed with HTTP 524',
      code: 'video_provider_network_error',
      retryable: true,
      errorDetails: {
        taskId: 'paid-task-1',
        stage: 'poll',
        modelAttempts: [{
          model: 'gpt-image-2',
          ok: false,
          errorCode: 'provider_http_error',
          httpStatus: 524,
          timeoutMs: 120000,
          durationMs: 119000,
          requestId: 'request-524'
        }]
      }
    }))
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  const previousUrl = process.env.OPENPET_BRIDGE_URL
  const previousToken = process.env.OPENPET_BRIDGE_TOKEN
  process.env.OPENPET_BRIDGE_URL = `http://127.0.0.1:${address.port}`
  process.env.OPENPET_BRIDGE_TOKEN = 'bridge-token'

  try {
    await assert.rejects(() => callBridge('/creator/model-image-generate'), (error) => {
      assert.equal(error.code, 'video_provider_network_error')
      assert.equal(error.retryable, true)
      assert.equal(error.taskId, 'paid-task-1')
      assert.equal(error.stage, 'poll')
      assert.deepEqual(error.modelAttempts, [{
        model: 'gpt-image-2',
        ok: false,
        errorCode: 'provider_http_error',
        httpStatus: 524,
        timeoutMs: 120000,
        durationMs: 119000,
        requestId: 'request-524'
      }])
      return true
    })
  } finally {
    if (previousUrl === undefined) delete process.env.OPENPET_BRIDGE_URL
    else process.env.OPENPET_BRIDGE_URL = previousUrl
    if (previousToken === undefined) delete process.env.OPENPET_BRIDGE_TOKEN
    else process.env.OPENPET_BRIDGE_TOKEN = previousToken
    await new Promise((resolve) => server.close(resolve))
  }
})
