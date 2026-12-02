const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')

const { createGrokVideoProvider } = require('../../examples/plugins/creator-studio/lib/grok-video-provider')
const { fetchJson, isMuseVideoModel, isSupportedVideoModel } = require('../../examples/plugins/creator-studio/lib/video-provider-capabilities')

const jsonResponse = (payload, status = 200) => ({
  ok: status >= 200 && status < 300,
  status,
  headers: { get: () => 'application/json' },
  async json() { return payload },
  async arrayBuffer() { return Buffer.from(JSON.stringify(payload)) }
})

const binaryResponse = (bytes, contentType = 'video/mp4', status = 200) => ({
  ok: status >= 200 && status < 300,
  status,
  headers: { get: (name) => name.toLowerCase() === 'content-type' ? contentType : '' },
  async json() { return JSON.parse(Buffer.from(bytes).toString('utf8')) },
  async arrayBuffer() { return bytes }
})

test('Muse persists an explicit body-bound submission key before POST and distinguishes fresh dispatches', async () => {
  const crypto = require('node:crypto')
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'openpet-muse-submission-key-'))
  const keys = []
  for (const [directory, prompt] of [['first', 'blink once'], ['second', 'blink once'], ['third', 'wave once']]) {
    const outputDir = path.join(root, directory)
    const provider = createGrokVideoProvider({ baseUrl: 'https://api.mangoqwq.com/v1', apiKey: 'runtime-only-key',
      fetchImpl: async (url, init) => {
        if (init.method === 'POST') {
          const key = init.headers['Idempotency-Key']
          assert.match(key || '', /^openpet-video-[a-f0-9]{64}$/)
          const proof = JSON.parse(await fs.readFile(path.join(outputDir, 'video.mp4.submission.json'), 'utf8'))
          assert.equal(proof.schemaVersion, 1)
          assert.equal(proof.model, 'muse-video')
          assert.equal(proof.idempotencyKey, key)
          assert.equal(proof.requestSha256, crypto.createHash('sha256').update(init.body).digest('hex'))
          assert.equal(JSON.stringify(proof).includes('runtime-only-key'), false)
          assert.equal(JSON.stringify(proof).includes(prompt), false)
          keys.push(key)
          return jsonResponse({ id: `task-${directory}`, status: 'completed' })
        }
        assert.equal(init.headers['Idempotency-Key'], undefined, 'content GET must not inherit submission headers')
        return binaryResponse(Buffer.from('generated-video'))
      } })
    await provider.generateVideo({ model: 'muse-video', prompt, outputDir })
  }
  assert.equal(new Set(keys).size, 3)
})

test('Muse submit failure retains its identity proof and forbids another POST to the destination', async () => {
  const outputDir = await fs.mkdtemp(path.join(os.tmpdir(), 'openpet-muse-submit-proof-'))
  let posts = 0
  const provider = createGrokVideoProvider({ baseUrl: 'https://api.mangoqwq.com/v1', apiKey: 'runtime-only-key',
    fetchImpl: async () => { posts += 1; throw new Error('lost submit response') } })
  await assert.rejects(provider.generateVideo({ model: 'muse-video', prompt: 'blink once', outputDir }), error => error.stage === 'submit' && error.retryable === false)
  const proof = await fs.readFile(path.join(outputDir, 'video.mp4.submission.json'), 'utf8')
  await assert.rejects(provider.generateVideo({ model: 'muse-video', prompt: 'different gesture', outputDir }), error => error.code === 'video_output_conflict')
  assert.equal(posts, 1)
  assert.equal(await fs.readFile(path.join(outputDir, 'video.mp4.submission.json'), 'utf8'), proof)
})

test('JSON submission identity rejects invalid headers before fetching', async () => {
  for (const idempotencyKey of ['', 'unsafe\r\nAuthorization: changed', 'x'.repeat(129), 123]) {
    await assert.rejects(fetchJson({ fetchImpl: async () => assert.fail('invalid header must not reach network'),
      url: 'https://api.mangoqwq.com/v1/videos', apiKey: 'runtime-only-key', method: 'POST', body: {}, idempotencyKey }), /submission identity is invalid/)
  }
  await assert.rejects(fetchJson({ fetchImpl: async () => assert.fail('GET must not inherit POST identity'),
    url: 'https://api.mangoqwq.com/v1/videos/task', apiKey: 'runtime-only-key', idempotencyKey: 'valid-key' }), /submission identity is invalid/)
})

test('provider HTTP failures retain only safe request correlation fields', async () => {
  const response = jsonResponse({ error: { code: 'fail_to_fetch_task', message: 'Idempotency-Key reused with different request' } }, 409)
  response.headers.get = name => name === 'x-request-id' ? 'req_abc-123:west' : ''
  await assert.rejects(fetchJson({ fetchImpl: async () => response, url: 'https://api.mangoqwq.com/v1/videos',
    apiKey: 'runtime-only-key', method: 'POST', body: { model: 'muse-video' } }), error => {
    assert.equal(error.status, 409)
    assert.equal(error.upstreamCode, 'fail_to_fetch_task')
    assert.equal(error.providerRequestId, 'req_abc-123:west')
    assert.equal(error.apiKey, undefined)
    return true
  })
  const unsafe = jsonResponse({ error: { code: 'bad code\nsecret', message: 'no' } }, 409)
  unsafe.headers.get = () => 'Bearer private-token'
  await assert.rejects(fetchJson({ fetchImpl: async () => unsafe, url: 'https://api.mangoqwq.com/v1/videos',
    apiKey: 'runtime-only-key', method: 'POST', body: {} }), error => {
    assert.equal(error.upstreamCode, undefined)
    assert.equal(error.providerRequestId, undefined)
    return true
  })
})

test('accepted receipt resumes through GET/content only without replacing its identity', async () => {
  const outputDir = await fs.mkdtemp(path.join(os.tmpdir(), 'openpet-video-resume-task-'))
  const receiptPath = path.join(outputDir, 'video.mp4.task.json')
  const receiptBytes = JSON.stringify({ schemaVersion: 1, taskId: 'accepted-resume', model: 'muse-video' })
  await fs.writeFile(receiptPath, receiptBytes)
  const calls = []
  const provider = createGrokVideoProvider({
    baseUrl: 'https://api.mangoqwq.com/v1', apiKey: 'runtime-only-key', sleepImpl: async () => {},
    fetchImpl: async (url, init) => {
      calls.push({ url, method: init.method || 'GET' })
      assert.notEqual(init.method, 'POST')
      if (url.endsWith('/videos/accepted-resume')) return jsonResponse({ id: 'accepted-resume', status: 'completed' })
      if (url.endsWith('/videos/accepted-resume/content')) return binaryResponse(Buffer.from('resumed-video'))
      assert.fail(url)
    }
  })
  const result = await provider.resumeVideo({ taskId: 'accepted-resume', model: 'muse-video', outputDir })
  assert.equal(result.taskId, 'accepted-resume')
  assert.equal(await fs.readFile(result.absolutePath, 'utf8'), 'resumed-video')
  assert.equal(await fs.readFile(receiptPath, 'utf8'), receiptBytes)
  assert.equal(calls.length, 2)
  const resumedAgain = await provider.resumeVideo({ taskId: 'accepted-resume', model: 'muse-video', outputDir })
  assert.equal(resumedAgain.sha256, result.sha256)
  assert.equal(calls.length, 2, 'verified local download needs no network reads')
  await fs.appendFile(result.absolutePath, 'changed')
  await assert.rejects(provider.resumeVideo({ taskId: 'accepted-resume', model: 'muse-video', outputDir }), error => error.code === 'video_recovery_invalid')
  assert.equal(calls.length, 2)
})

for (const defect of ['missing', 'task', 'model', 'json', 'symlink']) test(`resume rejects ${defect} receipt without any network request`, async (t) => {
  const outputDir = await fs.mkdtemp(path.join(os.tmpdir(), 'openpet-video-bad-resume-'))
  const receipt = path.join(outputDir, 'video.mp4.task.json')
  const bytes = JSON.stringify({ schemaVersion: 1, taskId: defect === 'task' ? 'other' : 'accepted-resume', model: defect === 'model' ? 'grok-imagine-video' : 'muse-video' })
  if (defect !== 'missing') await fs.writeFile(defect === 'symlink' ? `${receipt}.source` : receipt, defect === 'json' ? '{' : bytes)
  if (defect === 'symlink') {
    try {
      await fs.symlink(`${receipt}.source`, receipt)
    } catch (error) {
      if (process.platform === 'win32' && error?.code === 'EPERM') {
        t.skip('Windows file symlinks require Developer Mode')
        return
      }
      throw error
    }
  }
  const provider = createGrokVideoProvider({ baseUrl: 'https://api.mangoqwq.com/v1', apiKey: 'runtime-only-key', fetchImpl: async () => assert.fail('receipt must be verified first') })
  await assert.rejects(provider.resumeVideo({ taskId: 'accepted-resume', model: 'muse-video', outputDir }), error => error.code === 'video_recovery_invalid' && error.retryable === false)
})

test('invalid content envelope retains the accepted paid task identity', async () => {
  let posts = 0
  const provider = createGrokVideoProvider({
    baseUrl: 'https://api.mangoqwq.com/v1', apiKey: 'runtime-only-key',
    fetchImpl: async url => {
      if (url.endsWith('/videos')) { posts += 1; return jsonResponse({ id: 'paid-invalid-content', status: 'completed' }) }
      return binaryResponse(Buffer.from('{broken'), 'application/json')
    }
  })
  await assert.rejects(provider.generateVideo({ model: 'muse-video', prompt: 'blink once', outputDir: await fs.mkdtemp(path.join(os.tmpdir(), 'openpet-invalid-envelope-')) }), error => {
    assert.equal(error.code, 'video_provider_invalid_response')
    assert.equal(error.taskId, 'paid-invalid-content')
    assert.equal(error.retryable, false)
    assert.equal(error.stage, 'content')
    return true
  })
  assert.equal(posts, 1)
})

test('accepted task receipt survives polling failure and blocks a new paid POST to the same destination', async () => {
  const outputDir = await fs.mkdtemp(path.join(os.tmpdir(), 'openpet-paid-receipt-'))
  let posts = 0
  const provider = createGrokVideoProvider({
    baseUrl: 'https://api.mangoqwq.com/v1', apiKey: 'runtime-only-key', sleepImpl: async () => {},
    fetchImpl: async url => {
      if (url.endsWith('/videos')) { posts += 1; return jsonResponse({ id: 'paid-receipt', status: 'queued' }) }
      return jsonResponse({}, 503)
    }
  })
  const options = { model: 'muse-video', prompt: 'one blink', outputDir, outputFileName: 'blink.mp4' }
  await assert.rejects(provider.generateVideo(options), error => error.taskId === 'paid-receipt')
  const receipt = JSON.parse(await fs.readFile(path.join(outputDir, 'blink.mp4.task.json'), 'utf8'))
  assert.equal(receipt.taskId, 'paid-receipt')
  assert.equal(receipt.model, 'muse-video')
  assert.doesNotMatch(JSON.stringify(receipt), /runtime-only-key|data:image|https:/)
  await assert.rejects(provider.generateVideo(options), error => error.code === 'video_output_conflict')
  assert.equal(posts, 1)
})

test('cancellation after acceptance preserves its task receipt before stopping', async () => {
  const controller = new AbortController()
  const outputDir = await fs.mkdtemp(path.join(os.tmpdir(), 'openpet-cancel-receipt-'))
  let calls = 0
  const provider = createGrokVideoProvider({
    baseUrl: 'https://api.mangoqwq.com/v1', apiKey: 'runtime-only-key',
    fetchImpl: async () => {
      calls += 1
      controller.abort('cancel-after-acceptance')
      return jsonResponse({ id: 'accepted-before-cancel', status: 'queued' })
    }
  })
  await assert.rejects(provider.generateVideo({ model: 'muse-video', prompt: 'one blink', outputDir, outputFileName: 'blink.mp4', signal: controller.signal }), reason => reason === 'cancel-after-acceptance')
  assert.equal(JSON.parse(await fs.readFile(path.join(outputDir, 'blink.mp4.task.json'), 'utf8')).taskId, 'accepted-before-cancel')
  assert.equal(calls, 1)
})

test('malformed submission response stops as an ambiguous submission', async () => {
  const provider = createGrokVideoProvider({ baseUrl: 'https://api.mangoqwq.com/v1', apiKey: 'runtime-only-key', fetchImpl: async () => jsonResponse({ status: 'queued' }) })
  await assert.rejects(provider.generateVideo({ model: 'muse-video', prompt: 'one blink', outputDir: await fs.mkdtemp(path.join(os.tmpdir(), 'openpet-missing-task-id-')) }), error => error.code === 'video_provider_invalid_response' && error.retryable === false && error.stage === 'submit')
})

test('Mango model discovery returns only the deployed Grok video models', async () => {
  const calls = []
  const provider = createGrokVideoProvider({
    baseUrl: 'https://api.mangoqwq.com/v1/',
    apiKey: 'runtime-only-key',
    fetchImpl: async (url, init) => {
      calls.push({ url, init })
      return jsonResponse({ data: [
        { id: 'grok-imagine-video' },
        { id: 'grok-imagine-video-1.5' },
        { id: 'grok-imagine-video-1.5-preview' },
        { id: 'gemini-web-video' },
        { id: 'grok-imagine-image-2.0' },
        { id: 'text-model' }
      ] })
    }
  })

  const result = await provider.discoverModels()
  assert.deepEqual(result.videoModels, [
    'grok-imagine-video',
    'grok-imagine-video-1.5',
    'grok-imagine-video-1.5-preview'
  ])
  assert.equal(calls[0].url, 'https://api.mangoqwq.com/v1/models')
  assert.equal(calls[0].init.headers.Authorization, 'Bearer runtime-only-key')
  assert.equal(calls[0].init.headers['User-Agent'], 'OpenPet/1.0 (video-provider)')
})

test('Muse discovery admits its exact model without admitting unknown video contracts', async () => {
  const provider = createGrokVideoProvider({
    baseUrl: 'https://api.mangoqwq.com/v1', apiKey: 'runtime-only-key',
    fetchImpl: async () => jsonResponse({ data: [
      { id: 'muse-video' }, { id: 'muse-image' }, { id: 'muse-video-unknown' },
      { id: 'grok-imagine-video-1.5' }, { id: 'another-video-model' }
    ] })
  })
  assert.deepEqual((await provider.discoverModels()).videoModels, ['muse-video', 'grok-imagine-video-1.5'])
  assert.equal(isMuseVideoModel(' MUSE-VIDEO '), true)
  assert.equal(isMuseVideoModel('muse-video-unknown'), false)
  assert.equal(isSupportedVideoModel('grok-imagine-video-1.5'), true)
  assert.equal(isSupportedVideoModel('muse-image'), false)
})

for (const { seconds, expectedDuration } of [
  { seconds: undefined, expectedDuration: 6 },
  { seconds: 1, expectedDuration: 6 },
  { seconds: 4, expectedDuration: 6 },
  { seconds: 6, expectedDuration: 6 },
  { seconds: 8, expectedDuration: 8 }
]) test(`Muse uses the verified images-array contract and duration ${seconds ?? 'default'}->${expectedDuration}`, async () => {
  const outputDir = await fs.mkdtemp(path.join(os.tmpdir(), 'openpet-muse-video-'))
  const calls = []
  const progress = []
  const provider = createGrokVideoProvider({
    baseUrl: 'https://api.mangoqwq.com/v1', apiKey: 'runtime-only-key',
    fetchImpl: async (url, init) => {
      calls.push({ url, init })
      if (url.endsWith('/videos')) return jsonResponse({ id: 'task-muse', status: 'queued' })
      if (url.endsWith('/videos/task-muse')) return jsonResponse({ id: 'task-muse', status: 'completed' })
      if (url.endsWith('/videos/task-muse/content')) return binaryResponse(Buffer.from('fake-muse-video'))
      throw new Error(`unexpected URL ${url}`)
    },
    sleepImpl: async () => {}
  })
  const result = await provider.generateVideo({
    model: 'muse-video', prompt: 'Doro jumps once and returns to its start pose.',
    referenceDataUrl: 'data:image/png;base64,AAAA', seconds, size: '512x512', outputDir,
    onProgress: event => progress.push(event)
  })
  const body = JSON.parse(calls[0].init.body)
  assert.deepEqual(body.images, ['data:image/png;base64,AAAA'])
  assert.equal(body.image, undefined)
  assert.equal(body.image_url, undefined)
  assert.equal(body.seconds, undefined)
  assert.equal(body.duration, expectedDuration)
  assert.equal(body.aspect_ratio, '1:1')
  assert.equal(body.resolution, '720p')
  assert.equal(result.taskId, 'task-muse')
  assert.equal(calls.length, 3)
  assert.deepEqual(progress.map(event => event.status), ['queued', 'completed', 'downloaded'])
})

test('Muse text-only terminal failure preserves its task and does not download or resubmit', async () => {
  const calls = []
  const provider = createGrokVideoProvider({
    baseUrl: 'https://api.mangoqwq.com/v1', apiKey: 'runtime-only-key',
    fetchImpl: async (url, init) => {
      calls.push({ url, init })
      if (init.method === 'POST') return jsonResponse({ id: 'task-muse-text', status: 'queued' })
      return jsonResponse({ id: 'task-muse-text', status: 'failed', error: 'Muse only returned text and no media' })
    },
    sleepImpl: async () => {}
  })
  await assert.rejects(provider.generateVideo({ model: 'muse-video', prompt: 'Doro waves.', outputDir: await fs.mkdtemp(path.join(os.tmpdir(), 'openpet-muse-text-failure-')) }), error => {
    assert.equal(error.code, 'video_generation_failed')
    assert.equal(error.taskId, 'task-muse-text')
    assert.equal(error.stage, 'poll')
    assert.equal(error.retryable, false)
    assert.match(error.message, /only returned text/)
    return true
  })
  assert.equal(calls.length, 2)
  assert.equal(calls.filter(({ init }) => init.method === 'POST').length, 1)
})

for (const envelope of [
  { error_code: 'upstream_attachment_broken', error: 'reference delivery failed' },
  { data: { error_code: 'upstream_attachment_broken', error: 'reference delivery failed' } },
  { error_code: 'native_video_unavailable', error: 'no native video tool' },
  { error_code: 'generation_failed', error: '上游附件失效：消息已送达（用户气泡出现）但 25 秒内附件从未进入生成上下文' },
  { error_code: 'generation_failed', error: '参考素材上传未确认（0/1），已停止生成' },
  { error: { code: 'upstream_attachment_broken', message: 'reference delivery failed' } }
]) test(`Muse structured channel failure stops replacement: ${JSON.stringify(envelope)}`, async () => {
  let submissions = 0
  const provider = createGrokVideoProvider({
    baseUrl: 'https://api.mangoqwq.com/v1', apiKey: 'runtime-only-key',
    fetchImpl: async (_url, init) => {
      if (init.method === 'POST') submissions++
      return jsonResponse({ id: 'task-muse-channel', status: 'failed', ...envelope })
    }
  })
  await assert.rejects(provider.generateVideo({ model: 'muse-video', prompt: 'Doro waves.',
    outputDir: await fs.mkdtemp(path.join(os.tmpdir(), 'openpet-muse-channel-')) }), error => {
    assert.equal(error.code, 'video_provider_unavailable')
    assert.equal(error.retryable, false)
    assert.equal(error.taskId, 'task-muse-channel')
    assert.equal(error.stage, 'poll')
    assert.equal(error.providerTaskStatus, 'failed')
    assert.match(error.message, /upstream_attachment_broken|native_video_unavailable|参考素材上传未确认|附件从未进入生成上下文/)
    return true
  })
  assert.equal(submissions, 1)
})

test('Muse attachment-context failure stops the action batch after one accepted task', async () => {
  const { runQualityFirstAction } = require('../../examples/plugins/creator-studio/lib/quality-first-action-runner')
  const outputDir = await fs.mkdtemp(path.join(os.tmpdir(), 'openpet-muse-attachment-context-'))
  let dispatches = 0
  let submissions = 0
  const retained = []
  const provider = createGrokVideoProvider({
    baseUrl: 'https://api.mangoqwq.com/v1', apiKey: 'runtime-only-key',
    fetchImpl: async (_url, init) => {
      if (init.method === 'POST') submissions++
      return jsonResponse({ id: 'task-muse-attachment-context', status: 'failed', error_code: 'generation_failed',
        error: '上游附件失效：消息已送达（用户气泡出现）但 25 秒内附件从未进入生成上下文' })
    }
  })
  await assert.rejects(runQualityFirstAction({
    context: { actionId: 'jumping', generationKind: 'video', model: 'muse-video', provider: 'mango-api' },
    reserveCreativeDispatch: async () => {},
    generateCandidate: async ({ candidateId }) => {
      dispatches++
      return provider.generateVideo({ model: 'muse-video', prompt: 'Doro completes one compact jump.',
        referenceDataUrl: 'data:image/png;base64,AAAA', outputDir, outputFileName: `${candidateId}.mp4` })
    },
    processCandidate: async () => assert.fail('unavailable Muse task has no video to process'),
    evaluateCandidate: async () => assert.fail('unavailable Muse task has no video to evaluate'),
    persistCandidate: candidate => retained.push(candidate)
  }), error => {
    assert.equal(error.code, 'video_provider_unavailable')
    assert.equal(error.retryable, false)
    assert.equal(error.taskId, 'task-muse-attachment-context')
    return true
  })
  assert.equal(dispatches, 1)
  assert.equal(submissions, 1)
  assert.equal(retained.length, 1)
  assert.equal(retained[0].requestId, 'task-muse-attachment-context')
  assert.deepEqual(retained[0].failureCodes, ['video_provider_unavailable'])
})

for (const message of [
  'muse.ai 页面加载超时（未出现聊天输入框），请检查服务器网络后重试；未确认会话失效',
  'Muse page load timeout: chat input did not appear'
]) test(`Muse chat session outage stops creative replacement: ${message}`, async () => {
  const provider = createGrokVideoProvider({
    baseUrl: 'https://api.mangoqwq.com/v1', apiKey: 'runtime-only-key',
    fetchImpl: async (_url, init) => init.method === 'POST'
      ? jsonResponse({ id: 'task-muse-session-outage', status: 'queued' })
      : jsonResponse({ id: 'task-muse-session-outage', status: 'failed', error: message }),
    sleepImpl: async () => {}
  })
  await assert.rejects(provider.generateVideo({ model: 'muse-video', prompt: 'Doro jumps.',
    outputDir: await fs.mkdtemp(path.join(os.tmpdir(), 'openpet-muse-session-outage-')) }), error => {
    assert.equal(error.code, 'video_provider_unavailable')
    assert.equal(error.retryable, false)
    assert.equal(error.taskId, 'task-muse-session-outage')
    return true
  })
})

test('Muse ordinary generation_failed stays a bounded creative failure', async () => {
  const provider = createGrokVideoProvider({
    baseUrl: 'https://api.mangoqwq.com/v1', apiKey: 'runtime-only-key',
    fetchImpl: async () => jsonResponse({ id: 'task-muse-rejected', status: 'failed', error_code: 'generation_failed', error: 'no output' })
  })
  await assert.rejects(provider.generateVideo({ model: 'muse-video', prompt: 'Doro waves.',
    outputDir: await fs.mkdtemp(path.join(os.tmpdir(), 'openpet-muse-rejected-')) }), error => {
    assert.equal(error.code, 'video_generation_failed')
    assert.match(error.message, /generation_failed: no output/)
    return true
  })
})

for (const envelope of [
  { error_code: 'generation_failed', error: '[generation_failed] 带图消息提交状态未知（输入框已空但用户气泡未出现 45s），换号重试' },
  { data: { status: 'failed', error_code: 'generation_failed', error: '带图消息提交状态未知' } },
  { error: { code: 'submission_outcome_unknown', message: 'Submission outcome unknown' } }
]) test(`Muse uncertain submission stops creative replacement: ${JSON.stringify(envelope)}`, async () => {
  const { runQualityFirstAction } = require('../../examples/plugins/creator-studio/lib/quality-first-action-runner')
  let submissions = 0
  const retained = []
  const provider = createGrokVideoProvider({
    baseUrl: 'https://api.mangoqwq.com/v1', apiKey: 'runtime-only-key',
    fetchImpl: async (_url, init) => {
      if (init.method === 'POST') submissions++
      return jsonResponse({ id: 'task-muse-unknown', status: 'failed', ...envelope })
    }
  })
  const outputDir = await fs.mkdtemp(path.join(os.tmpdir(), 'openpet-muse-unknown-'))
  await assert.rejects(runQualityFirstAction({
    context: { actionId: 'waiting', generationKind: 'video', model: 'muse-video' },
    reserveCreativeDispatch: async () => {},
    generateCandidate: async ({ candidateId }) => provider.generateVideo({ model: 'muse-video', prompt: 'Doro waits.', outputDir, outputFileName: `${candidateId}.mp4` }),
    processCandidate: async () => { throw new Error('must not process missing video') },
    evaluateCandidate: async () => { throw new Error('must not evaluate missing video') },
    persistCandidate: async candidate => retained.push(candidate)
  }), error => {
    assert.equal(error.code, 'video_generation_outcome_unknown')
    assert.equal(error.taskId, 'task-muse-unknown')
    assert.equal(error.retryable, false)
    assert.equal(error.stage, 'poll')
    return true
  })
  assert.equal(submissions, 1)
  assert.equal(retained.length, 1)
  assert.equal(retained[0].requestId, 'task-muse-unknown')
  assert.deepEqual(retained[0].technicalFailureCodes, ['video_generation_outcome_unknown'])
})

test('Grok video provider submits, polls, downloads and hashes a video artifact', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'openpet-grok-video-'))
  const outputDir = path.join(root, 'outputs')
  const videoBytes = Buffer.from('fake-mp4-content')
  const calls = []
  const progress = []
  const provider = createGrokVideoProvider({
    baseUrl: 'https://api.mangoqwq.com/v1',
    apiKey: 'runtime-only-key',
    pollIntervalMs: 1,
    fetchImpl: async (url, init) => {
      calls.push({ url, init })
      if (url.endsWith('/videos')) return jsonResponse({ id: 'task-123', status: 'queued' })
      if (url.endsWith('/videos/task-123')) return jsonResponse({ id: 'task-123', status: 'completed' })
      if (url.endsWith('/videos/task-123/content')) return binaryResponse(videoBytes)
      throw new Error(`unexpected URL ${url}`)
    },
    sleepImpl: async () => {}
  })

  const result = await provider.generateVideo({
    model: 'grok-imagine-video-1.5',
    prompt: 'A small orange cat waves once on a locked camera.',
    referenceDataUrl: 'data:image/png;base64,AAAA',
    seconds: 2,
    size: '512x512',
    outputDir,
    outputFileName: 'waving.mp4',
    onProgress: (event) => progress.push(event)
  })

  assert.equal(result.taskId, 'task-123')
  assert.equal(result.relativePath, 'waving.mp4')
  assert.equal(result.mimeType, 'video/mp4')
  assert.equal(result.byteLength, videoBytes.length)
  assert.equal(await fs.readFile(path.join(outputDir, 'waving.mp4'), 'utf8'), 'fake-mp4-content')
  assert.equal(calls.length, 3)
  const submit = JSON.parse(calls[0].init.body)
  assert.equal(submit.model, 'grok-imagine-video-1.5')
  assert.deepEqual(submit.image, { url: 'data:image/png;base64,AAAA' })
  assert.equal(submit.image_url, undefined)
  assert.equal(submit.duration, 2)
  assert.equal(submit.aspect_ratio, '1:1')
  assert.equal(submit.resolution, '720p')
  assert.equal(calls.every(({ init }) => init.headers['User-Agent'] === 'OpenPet/1.0 (video-provider)'), true)
  assert.deepEqual(progress.map((event) => event.status), ['queued', 'completed', 'downloaded'])
})

test('Grok video provider rejects failed jobs without exposing response details', async () => {
  const provider = createGrokVideoProvider({
    baseUrl: 'https://api.mangoqwq.com/v1',
    apiKey: 'runtimeOnlyKey_42',
    fetchImpl: async (url) => {
      if (url.endsWith('/videos')) return jsonResponse({ id: 'task-failed', status: 'failed', error: 'provider secret should not escape' })
      throw new Error('unexpected URL')
    }
  })

  await assert.rejects(
    provider.generateVideo({ model: 'grok-imagine-video', prompt: 'test', outputDir: await fs.mkdtemp(path.join(os.tmpdir(), 'openpet-grok-failure-')) }),
    (error) => {
      assert.equal(error.code, 'video_generation_failed')
      assert.doesNotMatch(error.message, /provider secret|runtime-only-secret/)
      return true
    }
  )
})

test('Grok video provider preserves redacted terminal failure details and retryability', async () => {
  const provider = createGrokVideoProvider({
    baseUrl: 'https://api.mangoqwq.com/v1',
    apiKey: 'runtimeOnlyKey_42',
    fetchImpl: async (url) => {
      if (url.endsWith('/videos')) return jsonResponse({ id: 'task-failed-transient', status: 'queued' })
      if (url.endsWith('/videos/task-failed-transient')) return jsonResponse({
        id: 'task-failed-transient',
        status: 'failed',
        error: { code: 'internal_error', message: 'socks connect to https://grok.com/rest/app-chat/conversations/new timed out; runtimeOnlyKey_42' }
      })
      throw new Error('unexpected URL')
    },
    sleepImpl: async () => {}
  })

  await assert.rejects(
    provider.generateVideo({ model: 'grok-imagine-video', prompt: 'test', outputDir: await fs.mkdtemp(path.join(os.tmpdir(), 'openpet-grok-terminal-failure-')) }),
    (error) => {
      assert.equal(error.code, 'video_generation_failed')
      assert.equal(error.retryable, true)
      assert.match(error.message, /internal_error/)
      assert.match(error.message, /timed out/)
      assert.doesNotMatch(error.message, /runtimeOnlyKey_42|grok\.com/)
      return true
    }
  )
})

for (const failure of [
  { code: 'internal_error', message: 'Grok Web 媒体上游返回 429: 8: Too many requests', expected: 'video_provider_rate_limited' },
  { code: 'rate_limited', message: 'capacity exhausted', expected: 'video_provider_rate_limited' },
  { code: 'service_unavailable', message: 'temporarily offline', expected: 'video_provider_unavailable' },
  { code: 'provider_unavailable', message: '上游服务暂不可用', expected: 'video_provider_unavailable' }
]) test(`terminal ${failure.expected} stops paid generation replay and preserves the accepted task`, async () => {
  let submissions = 0
  const provider = createGrokVideoProvider({
    baseUrl: 'https://api.mangoqwq.com/v1', apiKey: 'runtime-only-key',
    fetchImpl: async () => {
      submissions++
      return jsonResponse({ id: 'task-channel-outage', status: 'failed', error: { code: failure.code, message: failure.message, retryable: true } })
    }
  })
  await assert.rejects(provider.generateVideo({ model: 'grok-imagine-video-1.5', prompt: 'test', outputDir: await fs.mkdtemp(path.join(os.tmpdir(), 'openpet-video-outage-')) }), error => {
    assert.equal(error.code, failure.expected)
    assert.equal(error.retryable, false)
    assert.equal(error.taskId, 'task-channel-outage')
    assert.equal(error.stage, 'poll')
    return true
  })
  assert.equal(submissions, 1)
})

test('Grok video provider keeps a bounded, redacted provider error detail', async () => {
  await assert.rejects(
    fetchJson({
      fetchImpl: async () => jsonResponse({
        error: {
          code: 'invalid_request',
          message: 'image_url data:image/png;base64,ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789 rejected credential runtime-only-secret'
        }
      }, 400),
      url: 'https://api.mangoqwq.com/v1/videos',
      apiKey: 'runtime-only-secret'
    }),
    (error) => {
      assert.equal(error.code, 'video_provider_http_error')
      assert.match(error.message, /invalid_request/)
      assert.doesNotMatch(error.message, /ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789/)
      assert.doesNotMatch(error.message, /runtime-only-secret/)
      assert.ok(error.message.length < 360)
      return true
    }
  )
})

test('Grok video provider redacts generic sk/key token formats in terminal failures', async () => {
  const provider = createGrokVideoProvider({
    baseUrl: 'https://api.mangoqwq.com/v1',
    apiKey: 'runtime-key',
    fetchImpl: async (url) => {
      if (url.endsWith('/videos')) return jsonResponse({ id: 'task-token-failure', status: 'queued' })
      if (url.endsWith('/videos/task-token-failure')) return jsonResponse({
        id: 'task-token-failure',
        status: 'failed',
        error: { code: 'internal_error', message: 'upstream returned ' + 'sk' + '-live-1234567890abcdef and key-prod-abcdef123456' }
      })
      throw new Error('unexpected URL ' + url)
    },
    sleepImpl: async () => {}
  })

  await assert.rejects(
    provider.generateVideo({ model: 'grok-imagine-video', prompt: 'test', outputDir: await fs.mkdtemp(path.join(os.tmpdir(), 'openpet-grok-token-failure-')) }),
    (error) => {
      assert.doesNotMatch(error.message, /sk-live-|key-prod-/)
      assert.match(error.message, /internal_error/)
      return true
    }
  )
})

test('Grok video provider propagates cancellation before polling', async () => {
  const controller = new AbortController()
  let pollCalled = false
  const provider = createGrokVideoProvider({
    baseUrl: 'https://api.mangoqwq.com/v1',
    apiKey: 'runtime-only-key',
    fetchImpl: async (url) => {
      if (url.endsWith('/videos')) {
        controller.abort(new Error('cancelled by caller'))
        return jsonResponse({ id: 'task-cancel', status: 'queued' })
      }
      pollCalled = true
      return jsonResponse({ id: 'task-cancel', status: 'completed' })
    },
    sleepImpl: async () => {}
  })

  await assert.rejects(
    provider.generateVideo({ model: 'grok-imagine-video', prompt: 'test', outputDir: await fs.mkdtemp(path.join(os.tmpdir(), 'openpet-grok-cancel-')), signal: controller.signal }),
    (error) => error.message === 'cancelled by caller'
  )
  assert.equal(pollCalled, false)
})

test('Grok video provider rejects unsafe content redirects and oversized content', async () => {
  const provider = createGrokVideoProvider({
    baseUrl: 'https://api.mangoqwq.com/v1',
    apiKey: 'runtime-only-key',
    fetchImpl: async (url) => {
      if (url.endsWith('/videos')) return jsonResponse({ id: 'task-redirect', status: 'completed' })
      if (url.endsWith('/videos/task-redirect/content')) return jsonResponse({ url: 'http://127.0.0.1/private.mp4' })
      throw new Error(`unexpected URL ${url}`)
    }
  })
  await assert.rejects(
    provider.generateVideo({ model: 'grok-imagine-video', prompt: 'test', outputDir: await fs.mkdtemp(path.join(os.tmpdir(), 'openpet-grok-redirect-')) }),
    (error) => error.code === 'video_provider_invalid_response'
  )

  const oversized = createGrokVideoProvider({
    baseUrl: 'https://api.mangoqwq.com/v1',
    apiKey: 'runtime-only-key',
    fetchImpl: async (url) => {
      if (url.endsWith('/videos')) return jsonResponse({ id: 'task-large', status: 'completed' })
      if (url.endsWith('/videos/task-large/content')) return binaryResponse(Buffer.from('0123456789'), 'video/mp4')
      throw new Error(`unexpected URL ${url}`)
    }
  })
  await assert.rejects(
    oversized.generateVideo({ model: 'grok-imagine-video', prompt: 'test', outputDir: await fs.mkdtemp(path.join(os.tmpdir(), 'openpet-grok-large-')), maxOutputBytes: 4 }),
    (error) => error.code === 'video_content_too_large'
  )
})


test('existing video output is rejected before any paid Provider request', async () => {
  const outputDir = await fs.mkdtemp(path.join(os.tmpdir(), 'openpet-video-conflict-'))
  const outputPath = path.join(outputDir, 'idle.mp4')
  await fs.writeFile(outputPath, 'retained-paid-video')
  let calls = 0
  const provider = createGrokVideoProvider({
    baseUrl: 'https://api.mangoqwq.com/v1', apiKey: 'runtime-only-key',
    fetchImpl: async () => { calls += 1; throw new Error('must not contact Provider') }
  })
  await assert.rejects(provider.generateVideo({
    model: 'grok-imagine-video', prompt: 'idle', outputDir, outputFileName: 'idle.mp4'
  }), (error) => error.code === 'video_output_conflict' && error.retryable === false)
  assert.equal(calls, 0)
  assert.equal(await fs.readFile(outputPath, 'utf8'), 'retained-paid-video')
})

for (const stage of ['poll', 'content']) {
  test(`video ${stage} retries the accepted task read without another paid POST`, async () => {
    const outputDir = await fs.mkdtemp(path.join(os.tmpdir(), 'openpet-task-read-retry-'))
    let posts = 0
    let reads = 0
    const provider = createGrokVideoProvider({
      baseUrl: 'https://api.mangoqwq.com/v1', apiKey: 'runtime-only-key', sleepImpl: async () => {},
      fetchImpl: async (url) => {
        if (url.endsWith('/videos')) { posts += 1; return jsonResponse({ id: 'retained-task', status: stage === 'poll' ? 'queued' : 'completed' }) }
        if (url.endsWith('/content')) {
          if (stage === 'content' && ++reads === 1) return binaryResponse(Buffer.from('{}'), 'application/json', 503)
          return binaryResponse(Buffer.from('retained-video'))
        }
        if (++reads === 1) return jsonResponse({ error: { code: 'service_unavailable' } }, 503)
        return jsonResponse({ id: 'retained-task', status: 'completed' })
      }
    })
    const result = await provider.generateVideo({ model: 'grok-imagine-video', prompt: 'jump once', outputDir })
    assert.equal(posts, 1)
    assert.equal(reads, 2)
    assert.equal(result.taskId, 'retained-task')
    assert.equal(await fs.readFile(result.absolutePath, 'utf8'), 'retained-video')
  })

  test(`exhausted video ${stage} read cannot be retried as a new generation`, async () => {
    let posts = 0
    let reads = 0
    const provider = createGrokVideoProvider({
      baseUrl: 'https://api.mangoqwq.com/v1', apiKey: 'runtime-only-key', sleepImpl: async () => {},
      fetchImpl: async (url) => {
        if (url.endsWith('/videos')) { posts += 1; return jsonResponse({ id: 'known-paid-task', status: stage === 'poll' ? 'queued' : 'completed' }) }
        reads += 1
        return jsonResponse({ error: { code: 'service_unavailable' } }, 503)
      }
    })
    await assert.rejects(provider.generateVideo({ model: 'grok-imagine-video', prompt: 'jump once', outputDir: await fs.mkdtemp(path.join(os.tmpdir(), 'openpet-read-exhausted-')) }), error => {
      assert.equal(error.retryable, false)
      assert.equal(error.status, 503)
      assert.equal(error.taskId, 'known-paid-task')
      assert.equal(error.stage, stage)
      return true
    })
    assert.equal(posts, 1)
    assert.equal(reads, 2)
  })
}

test('ambiguous video submission cannot be automatically submitted again', async () => {
  for (const fail of [async () => jsonResponse({}, 524), async () => { throw new TypeError('connection reset') }]) {
    const provider = createGrokVideoProvider({ baseUrl: 'https://api.mangoqwq.com/v1', apiKey: 'runtime-only-key', fetchImpl: fail })
    await assert.rejects(provider.generateVideo({ model: 'grok-imagine-video', prompt: 'jump once', outputDir: await fs.mkdtemp(path.join(os.tmpdir(), 'openpet-unknown-submit-')) }), error => {
      assert.equal(error.retryable, false)
      assert.equal(error.stage, 'submit')
      assert.equal(error.taskId, undefined)
      return true
    })
  }
})

test('video polling limit cannot trigger a replacement paid task', async () => {
  const provider = createGrokVideoProvider({ baseUrl: 'https://api.mangoqwq.com/v1', apiKey: 'runtime-only-key', fetchImpl: async () => jsonResponse({ id: 'still-running', status: 'queued' }) })
  await assert.rejects(provider.generateVideo({ model: 'grok-imagine-video', prompt: 'jump once', outputDir: await fs.mkdtemp(path.join(os.tmpdir(), 'openpet-poll-limit-')), maxPolls: 1 }), error => {
    assert.equal(error.retryable, false)
    assert.equal(error.taskId, 'still-running')
    assert.equal(error.stage, 'poll')
    return true
  })
})

test('cancellation during a task read retry does not issue another request', async () => {
  const controller = new AbortController()
  let requests = 0
  let waits = 0
  const provider = createGrokVideoProvider({
    baseUrl: 'https://api.mangoqwq.com/v1', apiKey: 'runtime-only-key',
    fetchImpl: async () => {
      requests += 1
      return requests === 1 ? jsonResponse({ id: 'cancel-task', status: 'queued' }) : jsonResponse({}, 503)
    },
    sleepImpl: async () => { if (++waits === 2) controller.abort(new Error('cancel read retry')) }
  })
  await assert.rejects(provider.generateVideo({ model: 'grok-imagine-video', prompt: 'jump once', outputDir: await fs.mkdtemp(path.join(os.tmpdir(), 'openpet-cancel-read-')), signal: controller.signal }), /cancel read retry/)
  assert.equal(requests, 2)
})

test('video submission timeout is ambiguous and does not enable generation replay', async () => {
  const provider = createGrokVideoProvider({ baseUrl: 'https://api.mangoqwq.com/v1', apiKey: 'runtime-only-key', fetchImpl: async (_url, { signal }) => new Promise((resolve, reject) => signal.addEventListener('abort', () => reject(new Error('request aborted')), { once: true })) })
  await assert.rejects(provider.generateVideo({ model: 'grok-imagine-video', prompt: 'jump once', outputDir: await fs.mkdtemp(path.join(os.tmpdir(), 'openpet-submit-timeout-')), timeoutMs: 100 }), error => {
    assert.equal(error.code, 'video_provider_timeout')
    assert.equal(error.retryable, false)
    assert.equal(error.stage, 'submit')
    return true
  })
})

test('permanent task read rejection is not retried or resubmitted', async () => {
  let requests = 0
  const provider = createGrokVideoProvider({
    baseUrl: 'https://api.mangoqwq.com/v1', apiKey: 'runtime-only-key', sleepImpl: async () => {},
    fetchImpl: async () => ++requests === 1 ? jsonResponse({ id: 'task-forbidden', status: 'queued' }) : jsonResponse({}, 403)
  })
  await assert.rejects(provider.generateVideo({ model: 'grok-imagine-video', prompt: 'jump once', outputDir: await fs.mkdtemp(path.join(os.tmpdir(), 'openpet-forbidden-read-')) }), error => error.retryable === false && error.taskId === 'task-forbidden')
  assert.equal(requests, 2)
})

test('submission cancellation preserves a caller supplied primitive reason', async () => {
  const controller = new AbortController()
  const provider = createGrokVideoProvider({ baseUrl: 'https://api.mangoqwq.com/v1', apiKey: 'runtime-only-key', fetchImpl: async () => { controller.abort('stop-video'); throw new Error('aborted') } })
  await assert.rejects(provider.generateVideo({ model: 'grok-imagine-video', prompt: 'jump once', outputDir: await fs.mkdtemp(path.join(os.tmpdir(), 'openpet-primitive-cancel-')), signal: controller.signal }), reason => reason === 'stop-video')
})
