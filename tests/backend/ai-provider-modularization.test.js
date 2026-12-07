'use strict'

const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const PROVIDER_DIR = path.resolve(__dirname, '../../services/backend/domains/ai/provider')
const PROVIDER_FILE = path.resolve(__dirname, '../../services/backend/domains/ai/provider.js')

test('provider.js preserves exact named export parity and CJS compatibility bridge', async () => {
  const providerEsm = await import('../../services/backend/domains/ai/provider.js')
  const providerCjs = require('../../apps/desktop/src/services/ai-service.js')

  const expectedExports = [
    'DEFAULT_AI_CONFIG',
    'DEFAULT_MAX_CONVERSATIONS',
    'DEFAULT_MAX_HISTORY_MESSAGES',
    'DEFAULT_REQUEST_TIMEOUT_MS',
    'MAX_CONVERSATION_ID_CHARS',
    'MAX_USER_MESSAGE_CHARS',
    'StructuredToolArgumentsError',
    'createAiService',
    'getBehaviorToolDefinition',
    'parseChatResult',
    'parseNamedToolCall'
  ]

  assert.deepEqual(Object.keys(providerEsm).sort(), expectedExports)
  for (const key of expectedExports) {
    assert.equal(providerCjs[key], providerEsm[key], `CJS bridge should match ESM export ${key}`)
  }
})

test('extracted provider submodules form a strictly acyclic dependency graph', () => {
  const configHelpersSrc = fs.readFileSync(path.join(PROVIDER_DIR, 'config-helpers.js'), 'utf8')
  const streamParserSrc = fs.readFileSync(path.join(PROVIDER_DIR, 'stream-parser.js'), 'utf8')
  const historyStoreSrc = fs.readFileSync(path.join(PROVIDER_DIR, 'history-store.js'), 'utf8')
  const providerSrc = fs.readFileSync(PROVIDER_FILE, 'utf8')

  for (const [name, src] of [
    ['config-helpers.js', configHelpersSrc],
    ['stream-parser.js', streamParserSrc],
    ['history-store.js', historyStoreSrc]
  ]) {
    assert.doesNotMatch(src, /from\s+['"]\.\.\/provider(?:\.js)?['"]/, `${name} must not import ../provider.js`)
    assert.doesNotMatch(src, /require\(['"]\.\.\/provider(?:\.js)?['"]\)/, `${name} must not require ../provider.js`)
  }

  assert.doesNotMatch(configHelpersSrc, /stream-parser|history-store/)
  assert.doesNotMatch(streamParserSrc, /history-store/)
  assert.doesNotMatch(historyStoreSrc, /stream-parser/)
  assert.match(providerSrc, /\.\/provider\/config-helpers\.js/)
  assert.match(providerSrc, /\.\/provider\/stream-parser\.js/)
  assert.match(providerSrc, /\.\/provider\/history-store\.js/)
})

test('config-helpers normalizes config, URLs, redaction, and runtime validation', async () => {
  const helpers = await import('../../services/backend/domains/ai/provider/config-helpers.js')

  assert.equal(helpers.isPlainObject({ a: 1 }), true)
  assert.equal(helpers.isPlainObject([]), false)
  assert.equal(Boolean(helpers.isPlainObject(null)), false)

  const candidates = helpers.normalizeActionCandidates([
    { id: ' ', label: 'skip' },
    { id: 'wave', label: ' Wave ', kind: 'greet' },
    { id: 'nap' }
  ])
  assert.deepEqual(candidates, [
    { id: 'wave', label: 'Wave', kind: 'greet' },
    { id: 'nap', label: 'nap', kind: 'custom' }
  ])

  const toolDef = helpers.getBehaviorToolDefinition({ actions: candidates })
  assert.equal(toolDef.function.name, 'openpet_behavior')
  assert.deepEqual(toolDef.function.parameters.properties.actionId.enum, ['wave', 'nap'])

  const normalized = helpers.normalizeConfig({
    baseUrl: 'https://example.com/v1///',
    apiKeyRef: 'spoofed.ref',
    enabled: 1,
    vision: { mode: 'override', baseUrl: 'https://vision.example/v1/', apiKeyRef: 'spoofed.vision' }
  })
  assert.equal(normalized.baseUrl, 'https://example.com/v1')
  assert.equal(normalized.apiKeyRef, 'ai.default')
  assert.equal(normalized.enabled, true)
  assert.equal(normalized.vision.mode, 'override')
  assert.equal(normalized.vision.baseUrl, 'https://vision.example/v1')
  assert.equal(normalized.vision.apiKeyRef, 'ai.vision')

  assert.equal(helpers.joinUrl('https://api.example/v1/', '/chat/completions'), 'https://api.example/v1/chat/completions')
  assert.equal(helpers.joinUrl('https://api.example/v1', 'models'), 'https://api.example/v1/models')
  assert.equal(helpers.normalizeEndpointForLog('https://user:secret@api.example/v1/'), 'https://api.example/v1/chat/completions')
  assert.equal(helpers.normalizeEndpointForLog('not-a-url'), 'invalid-ai-base-url')

  const mergedHatch = helpers.mergeHatchPetConfigWithoutDisplayDowngrade(
    { baseUrl: 'https://user:pass@hatch.example/v1?token=1', budgets: { maxPlannerCalls: 10 } },
    { baseUrl: 'https://hatch.example/v1', budgets: { maxEvaluatorCalls: 20 } }
  )
  assert.equal(mergedHatch.baseUrl, 'https://user:pass@hatch.example/v1?token=1')
  assert.deepEqual(mergedHatch.budgets, { maxPlannerCalls: 10, maxEvaluatorCalls: 20 })

  assert.throws(
    () => helpers.resolveRuntimeProviderConfig({ provider: 'openai-compatible', baseUrl: 'ftp://bad.example/v1', model: 'm' }, 'AI'),
    /AI Base URL must use HTTP or HTTPS/
  )

  const err401 = helpers.createProviderError({ status: 401, code: 'bad_key\nsecret' })
  assert.equal(err401.providerStatus, 401)
  assert.equal(err401.message, 'AI provider authentication failed')
  assert.deepEqual(helpers.classifyConnectionError(err401), {
    code: 'auth_failed',
    message: 'AI provider rejected the API key'
  })
  assert.equal(helpers.providerErrorDiagnostic(new helpers.StructuredToolArgumentsError('bad')), 'AI provider returned invalid tool arguments')
  assert.equal(helpers.safeTransportDiagnostic('ECONNRESET'), 'ECONNRESET')
  assert.equal(helpers.safeTransportDiagnostic('bad spaces!'), '')
  assert.equal(helpers.isStreamingUnsupportedProviderResponse({ code: 'unsupported_value', message: 'stream is not supported' }), true)
  assert.equal(helpers.isOptionalModelsProbeStatus(404), true)
  assert.equal(helpers.isOptionalModelsProbeStatus(500), false)

  const effectiveFollow = helpers.buildEffectiveVisionConfig({
    config: { provider: 'openai-compatible', baseUrl: 'https://chat.example/v1', model: 'chat-m', apiKeyRef: 'ai.default', vision: { mode: 'follow-chat' } },
    secretService: { getSecretValue: (ref) => (ref === 'ai.default' ? 'chat-key' : '') },
    storedState: {}
  })
  assert.equal(effectiveFollow.effectiveModel, 'chat-m')
  assert.equal(effectiveFollow.effectiveHasApiKey, true)
})

test('stream-parser handles tool calls, SSE frames, UTF-8 splits, sniffing, and byte limits', async () => {
  const parser = await import('../../services/backend/domains/ai/provider/stream-parser.js')
  const { createLinkedAbortSignal } = await import('../../services/backend/domains/ai/provider/config-helpers.js')

  const chatRes = parser.parseChatResult({
    choices: [{
      message: {
        content: '',
        tool_calls: [{
          function: {
            name: 'ibot_behavior',
            arguments: JSON.stringify({ intent: 'greet', actionId: 'wave', confidence: 0.9, bubbleText: 'Hi!', displayMode: 'bubble' })
          }
        }]
      }
    }]
  })
  assert.equal(chatRes.reply, 'Hi!')
  assert.equal(chatRes.behaviorIntent.intent, 'greet')
  assert.equal(chatRes.behaviorIntent.displayMode, 'bubble')

  assert.throws(
    () => parser.parseNamedToolCall({ choices: [{ message: { tool_calls: [{ function: { name: 'inspect', arguments: '{' } }] } }] }, 'inspect'),
    parser.StructuredToolArgumentsError
  )
  assert.equal(
    parser.validateStructuredToolDefinition({ type: 'function', function: { name: 'inspect_1' } }),
    'inspect_1'
  )
  assert.throws(
    () => parser.validateStructuredToolDefinition({ type: 'function', function: { name: 'bad name!' } }),
    /tool name is invalid/
  )

  assert.deepEqual(
    parser.parseOpenAiStreamLine('data: {"choices":[{"delta":{"content":"hi"},"finish_reason":"stop"}]}'),
    { delta: 'hi', finishReason: 'stop' }
  )
  assert.deepEqual(parser.parseOpenAiStreamLine('data: [DONE]'), { done: true })
  assert.throws(() => parser.parseOpenAiStreamLine('data: {bad-json'), (err) => err.providerCode === 'response_parse_failed')

  // Multi-byte UTF-8 split across chunks
  const utf8Payload = Buffer.from(`data: ${JSON.stringify({ choices: [{ delta: { content: '你好世界' } }] })}\n\ndata: [DONE]\n\n`, 'utf8')
  const splitStream = new ReadableStream({
    start(controller) {
      controller.enqueue(utf8Payload.subarray(0, 42))
      controller.enqueue(utf8Payload.subarray(42))
      controller.close()
    }
  })
  const linked = createLinkedAbortSignal(null, 5000)
  const deltas = []
  const streamState = { reply: '', replyBytes: 0, chunkCount: 0, finishReason: '' }
  const consumed = await parser.consumeOpenAiSseStream({
    streamChunks: parser.readStreamTextChunks(splitStream, linked, 4096),
    linkedSignal: linked,
    replyBytesLimit: 100,
    onDelta: (d) => deltas.push(d),
    state: streamState
  })
  linked.clear()
  assert.equal(consumed.reply, '你好世界')
  assert.deepEqual(deltas, ['你好世界'])

  // Byte limit tracking preserves partial state before throwing
  const limitLinked = createLinkedAbortSignal(null, 5000)
  const limitedState = { reply: '', replyBytes: 0, chunkCount: 0, finishReason: '' }
  async function * overLimitChunks() {
    yield `data: ${JSON.stringify({ choices: [{ delta: { content: '12345' } }] })}\n\n`
    yield `data: ${JSON.stringify({ choices: [{ delta: { content: '67890!' } }] })}\n\n`
  }
  await assert.rejects(
    () => parser.consumeOpenAiSseStream({
      streamChunks: overLimitChunks(),
      linkedSignal: limitLinked,
      replyBytesLimit: 8,
      state: limitedState
    }),
    (err) => err.providerCode === 'response_too_large'
  )
  limitLinked.clear()
  assert.equal(limitedState.chunkCount, 1)
  assert.equal(limitedState.reply, '12345')

  // Sniff JSON disguised without content-type header
  const jsonResponse = new Response('\uFEFF{"choices":[{"message":{"content":"ok"}}]}', { status: 200 })
  const sniffed = await parser.sniffProviderResponseBody(jsonResponse.body, null, parser.classifyProviderResponse(jsonResponse), 4096)
  assert.equal(sniffed.mode, 'json')
  const parsedBody = await parser.readSniffedJsonBody(sniffed, null)
  assert.equal(parsedBody.choices[0].message.content, 'ok')

  // Model discovery redacts secret
  assert.deepEqual(
    parser.extractDiscoveredModelIds({ data: [{ id: 'gpt-4o' }, { id: 'sk-secret-key' }] }, { secrets: ['sk-secret-key'] }),
    ['gpt-4o']
  )
})

test('history-store normalizes, bounds, serializes, and persists conversation snapshots', async () => {
  const storeMod = await import('../../services/backend/domains/ai/provider/history-store.js')

  assert.throws(() => storeMod.assertValidConversationId('x'.repeat(161)), /too long/)
  assert.equal(storeMod.normalizeStoredConversationId('x'.repeat(161)), '')
  assert.deepEqual(
    storeMod.normalizeHistory([
      { role: 'system', content: 'ignored' },
      { role: 'user', content: '  first  ' },
      { role: 'assistant', content: 'second' },
      { role: 'user', content: 'third' }
    ], 2),
    [
      { role: 'assistant', content: 'second' },
      { role: 'user', content: 'third' }
    ]
  )

  let settings = {
    ai: {
      enabled: true,
      model: 'gpt-4o-mini',
      modelCatalog: { cacheKey: 'k', models: ['gpt-4o-mini'] },
      conversations: { old: [{ role: 'user', content: 'hello' }] }
    }
  }
  const historyStore = storeMod.createHistoryStore({
    settingsService: {
      get: () => settings,
      update: (updater) => {
        settings = updater(settings)
        return settings
      }
    },
    historyLimit: 2,
    conversationLimit: 2
  })

  assert.deepEqual(historyStore.getConversation('old'), [{ role: 'user', content: 'hello' }])
  historyStore.rememberConversation('c1', [{ role: 'user', content: 'm1' }])
  historyStore.rememberConversation('c2', [{ role: 'user', content: 'm2' }])
  // Exceeding conversationLimit=2 evicts oldest ('old') while preserving modelCatalog
  assert.deepEqual(historyStore.getConversation('old'), [])
  assert.deepEqual(historyStore.getConversation('c1'), [{ role: 'user', content: 'm1' }])
  assert.deepEqual(historyStore.getConversation('c2'), [{ role: 'user', content: 'm2' }])
  assert.deepEqual(settings.ai.modelCatalog, { cacheKey: 'k', models: ['gpt-4o-mini'] })

  historyStore.clearConversation('c1')
  assert.deepEqual(historyStore.getConversation('c1'), [])

  // Enqueue serializes per conversationId
  const order = []
  await Promise.all([
    historyStore.enqueueConversation('serial', async () => {
      await new Promise((r) => setTimeout(r, 15))
      order.push(1)
    }),
    historyStore.enqueueConversation('serial', async () => {
      order.push(2)
    })
  ])
  assert.deepEqual(order, [1, 2])
})
