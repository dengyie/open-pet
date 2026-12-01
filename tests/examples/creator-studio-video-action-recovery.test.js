const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const crypto = require('node:crypto')
const sharp = require('sharp')
const { runVideoAction } = require('../../examples/plugins/creator-studio/lib/video-action-runner')
const { createQualityFirstHostRuntime } = require('../../examples/plugins/creator-studio/lib/host-model-bridge').__testInternals
const { createSpriteAssetPlan } = require('../../examples/plugins/creator-studio/lib/sprite-asset-plan')
const { getQualityFirstQualityProfile } = require('../../examples/plugins/creator-studio/lib/pet-generation-quality-profile')

const hash = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
const interrupted = async ({ color = '#ffb344', startColor } = {}) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-action-recovery-'))
  const runId = 'resume-action', candidateId = 'video-01234567-1234-4567-89ab-0123456789ab-1'
  const canonicalPath = path.join(dataDir, `runs/${runId}/canonical.png`)
  fs.mkdirSync(path.dirname(canonicalPath), { recursive: true })
  await sharp(Buffer.from(`<svg width="512" height="512"><ellipse cx="256" cy="280" rx="100" ry="145" fill="${color}"/></svg>`)).png().toFile(canonicalPath)
  const canonical = { relativePath: `runs/${runId}/canonical.png`, sha256: hash(canonicalPath) }
  const sourceDir = `runs/${runId}/candidates/waving/${candidateId}/video`
  const plan = createSpriteAssetPlan({ version: 1, revision: 1, character: { assetClass: 'grounded-compact-character' }, actions: [{ actionId: 'waving' }] })
  const bindings = { planHash: plan.hash, canonicalHash: canonical.sha256, profileHash: 'b'.repeat(64), processorVersion: 13, qualityProfileHash: getQualityFirstQualityProfile().hash }
  const dispatch = { candidateId, attemptKind: 'initial', dispatchIndex: 1, bindings }
  let startFrame
  if (startColor) {
    const file = path.join(dataDir, `runs/${runId}/start.png`)
    await sharp({ create: { width: 8, height: 8, channels: 4, background: startColor } }).png().toFile(file)
    startFrame = { relativePath: `runs/${runId}/start.png`, sha256: hash(file) }
  }
  const options = { dataDir, run: { runId, input: { prompt: 'orange pet', referenceImage: canonical } }, canonical,
    ...(startFrame ? { startFrame } : {}), action: plan.actions[0], model: 'muse-video', dispatch }
  let originalRequest
  await assert.rejects(runVideoAction({ ...options, outputRelativeDir: sourceDir, bridge: async (_route, request) => {
    originalRequest = request
    const receipt = path.join(dataDir, request.output.dataRelativeDir, `${request.output.fileName}.task.json`)
    fs.mkdirSync(path.dirname(receipt), { recursive: true })
    fs.writeFileSync(receipt, JSON.stringify({ schemaVersion: 1, taskId: 'task_original_paid', model: 'muse-video' }))
    throw Object.assign(new Error('local command stopped'), { code: 'video_provider_canceled', taskId: 'task_original_paid', stage: 'poll' })
  } }), error => error.code === 'video_provider_canceled')
  const framePaths = []
  for (let index = 0; index < 4; index++) {
    const file = path.join(dataDir, `frame-${index}.png`)
    await sharp(Buffer.from(`<svg width="512" height="512"><rect width="512" height="512" fill="#12ff4d"/><ellipse cx="256" cy="280" rx="${100 + (index === 1 ? 6 : 0)}" ry="145" fill="#ffb344"/></svg>`)).png().toFile(file)
    framePaths.push(file)
  }
  return { options, dataDir, canonicalPath, sourceDir, dispatch, plan, originalRequest, framePaths,
    resumeOptions: { ...options, outputRelativeDir: `${sourceDir}/recovery-one`, resumeExecutionRelativePath: `${sourceDir}/execution.json`, decode: async () => ({ framePaths, sourceFrameCount: 144, sourceIndexes: [0, 48, 96, 143] }) } }
}

test('local review resolves a downloaded candidate without a provider recovery or new dispatch', async () => {
  const f = await interrupted()
  const rawRelativePath = `${f.sourceDir}/raw/waving.mp4`
  fs.writeFileSync(path.join(f.dataDir, rawRelativePath), 'paid-source')
  const manifestPath = path.join(f.dataDir, f.sourceDir, 'execution.json')
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
  fs.writeFileSync(manifestPath, JSON.stringify({ ...manifest, state: 'failed',
    failure: { stage: 'matte', code: 'video_source_clipped' },
    rawVideo: { relativePath: rawRelativePath, sha256: hash(path.join(f.dataDir, rawRelativePath)), byteLength: 11, taskId: 'task_original_paid' } }))
  const { resolveLocalVideoReview } = require('../../examples/plugins/creator-studio/lib/video-task-recovery')
  const request = { dataDir: f.dataDir, runId: f.options.run.runId, actionId: 'waving', model: 'muse-video',
    bindings: f.dispatch.bindings, candidateId: f.dispatch.candidateId }
  const resolved = resolveLocalVideoReview(request)
  assert.equal(resolved.resumeExecutionRelativePath, `${f.sourceDir}/execution.json`)
  assert.equal(resolved.candidateId, f.dispatch.candidateId)
  assert.equal(resolved.localOnly, true)
  assert.throws(() => resolveLocalVideoReview({ ...request, candidateId: '../escaped' }), error => error.code === 'video_recovery_invalid')
  assert.throws(() => resolveLocalVideoReview({ ...request, bindings: { ...f.dispatch.bindings, processorVersion: 99 } }), error => error.code === 'video_recovery_invalid')
  fs.appendFileSync(path.join(f.dataDir, rawRelativePath), 'tampered')
  assert.throws(() => resolveLocalVideoReview(request), error => error.code === 'video_recovery_invalid')
})

test('local review migrates a receipt-bound legacy video only from its current candidate record', async () => {
  const f = await interrupted()
  const rawRelativePath = `${f.sourceDir}/raw/waving.mp4`
  fs.writeFileSync(path.join(f.dataDir, rawRelativePath), 'paid-source')
  const manifestPath = path.join(f.dataDir, f.sourceDir, 'execution.json')
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
  delete manifest.dispatch
  fs.writeFileSync(manifestPath, JSON.stringify({ ...manifest, state: 'failed', failure: { stage: 'matte', code: 'video_source_clipped' },
    rawVideo: { relativePath: rawRelativePath, sha256: hash(path.join(f.dataDir, rawRelativePath)), byteLength: 11, taskId: 'task_original_paid' } }))
  const recordPath = path.join(f.dataDir, 'runs', f.options.run.runId, 'candidates', 'action-waving', f.dispatch.candidateId, 'candidate.json')
  fs.mkdirSync(path.dirname(recordPath), { recursive: true })
  fs.writeFileSync(recordPath, JSON.stringify({ version: 1, runId: f.options.run.runId, scope: 'action-waving', candidate: {
    candidateId: f.dispatch.candidateId, attemptKind: 'initial', dispatchIndex: 1, requestId: 'task_original_paid',
    provider: 'mango-api', model: 'muse-video', strategyId: 'video-muse-video', bindings: f.dispatch.bindings,
    artifacts: [{ role: 'raw-video', relativePath: rawRelativePath, sha256: hash(path.join(f.dataDir, rawRelativePath)) }]
  } }))
  const { resolveLocalVideoReview } = require('../../examples/plugins/creator-studio/lib/video-task-recovery')
  const request = { dataDir: f.dataDir, runId: f.options.run.runId, actionId: 'waving', model: 'muse-video', bindings: f.dispatch.bindings, candidateId: f.dispatch.candidateId }
  assert.deepEqual(resolveLocalVideoReview(request), { ...f.dispatch, localOnly: true, resumeExecutionRelativePath: `${f.sourceDir}/execution.json`, taskId: 'task_original_paid' })
  const record = JSON.parse(fs.readFileSync(recordPath, 'utf8'))
  record.candidate.bindings.processorVersion += 1
  fs.writeFileSync(recordPath, JSON.stringify(record))
  assert.throws(() => resolveLocalVideoReview(request), error => error.code === 'video_recovery_invalid')
})

test('local review resolves a completed legacy candidate from a hash-bound archive', async () => {
  const f = await interrupted()
  const runId = f.options.run.runId
  const candidateId = f.dispatch.candidateId
  const manifestPath = path.join(f.dataDir, f.sourceDir, 'execution.json')
  const rawRelativePath = `${f.sourceDir}/raw/waving.mp4`
  const rawPath = path.join(f.dataDir, rawRelativePath)
  const receiptPath = `${rawPath}.task.json`
  fs.writeFileSync(rawPath, 'paid-source')
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
  delete manifest.dispatch
  fs.writeFileSync(manifestPath, JSON.stringify({ ...manifest, state: 'completed',
    rawVideo: { relativePath: rawRelativePath, sha256: hash(rawPath), byteLength: 11 } }))
  const { writeCandidateRecord, archiveCandidateRevision } = require('../../examples/plugins/creator-studio/lib/sprite-candidate-store')
  const scope = 'action-waving'
  writeCandidateRecord({ dataDir: f.dataDir, runId, scope, candidate: {
    ...f.dispatch, requestId: 'task_original_paid', strategyId: 'video-muse-video', provider: 'mango-api', model: 'muse-video',
    artifacts: [['raw-video', rawPath], ['video-execution-manifest', manifestPath], ['video-task-receipt', receiptPath]]
      .map(([role, file]) => ({ role, path: file, sha256: hash(file) }))
  } })
  const archive = archiveCandidateRevision({ dataDir: f.dataDir, runId, scope })
  const { resolveLocalVideoReview } = require('../../examples/plugins/creator-studio/lib/video-task-recovery')
  const request = { dataDir: f.dataDir, runId, actionId: 'waving', model: 'muse-video', bindings: f.dispatch.bindings, candidateId }
  assert.deepEqual(resolveLocalVideoReview(request), { ...f.dispatch, localOnly: true, resumeExecutionRelativePath: `${f.sourceDir}/execution.json`, taskId: 'task_original_paid' })
  const record = JSON.parse(fs.readFileSync(path.join(f.dataDir, archive, candidateId, 'candidate.json'), 'utf8'))
  const archivedVideo = record.candidate.artifacts.find(artifact => artifact.role === 'raw-video')
  fs.appendFileSync(path.join(f.dataDir, archivedVideo.relativePath), 'tampered')
  assert.throws(() => resolveLocalVideoReview(request), error => error.code === 'video_recovery_invalid')
  assert.equal(hash(rawPath), manifest.rawVideo?.sha256 || archivedVideo.sha256)
})

test('action recovery preserves original prompt/first frame and re-enters real matte/temporal processing', async () => {
  const f = await interrupted()
  const manifest = path.join(f.dataDir, f.sourceDir, 'execution.json')
  const before = hash(manifest)
  let reads = 0
  const result = await runVideoAction({ ...f.resumeOptions, bridge: async (route, request) => {
    reads++
    assert.equal(route, '/creator/model-video-generate')
    assert.equal(request.resumeTask.taskId, 'task_original_paid')
    assert.equal(request.prompt, f.originalRequest.prompt)
    assert.deepEqual(request.referenceImages, f.originalRequest.referenceImages)
    assert.deepEqual(request.output, f.originalRequest.output)
    const relativePath = `${request.output.dataRelativeDir}/${request.output.fileName}`
    fs.writeFileSync(path.join(f.dataDir, relativePath), 'retained-video')
    return { result: { outputs: [{ dataRelativePath: relativePath, taskId: 'task_original_paid' }] } }
  } })
  assert.equal(reads, 1)
  assert.equal(result.rawVideo.taskId, 'task_original_paid')
  assert.equal(result.processed.normalizedFrames.length, 4)
  assert.deepEqual(result.visualReview, { policy: 'video-direct-use-v1', outcome: 'not-evaluated' })
  assert.equal(hash(manifest), before, 'the source execution remains immutable')
  const artifacts = result.executionEvidence.snapshot().artifacts
  assert.equal(artifacts.filter(a => a.role === 'video-execution-manifest').length, 1)
  assert.equal(artifacts.find(a => a.role === 'video-execution-manifest').path, fs.realpathSync(manifest))
  assert.ok(artifacts.some(a => a.role === 'video-recovery-manifest'))
})

test('video action accepts feature-identical clips without running motion evaluation', async t => {
  const f = await interrupted()
  t.after(() => fs.rmSync(f.dataDir, { recursive: true, force: true }))
  let providerReads = 0
  const result = await runVideoAction({ ...f.resumeOptions,
    decode: async () => ({ framePaths: Array(6).fill(f.framePaths[0]), sourceFrameCount: 144, sourceIndexes: [0, 24, 48, 72, 96, 120] }),
    bridge: async (_route, request) => {
      providerReads++
      const relativePath = `${request.output.dataRelativeDir}/${request.output.fileName}`
      fs.writeFileSync(path.join(f.dataDir, relativePath), 'retained-video')
      return { result: { outputs: [{ dataRelativePath: relativePath, taskId: 'task_original_paid' }] } }
    }
  })
  assert.equal(providerReads, 1)
  assert.equal(result.ok, true)
  assert.deepEqual(result.visualReview, { policy: 'video-direct-use-v1', outcome: 'not-evaluated' })
})

test('action recovery records a provider terminal outage without modifying the original evidence', async () => {
  const f = await interrupted()
  const originalPath = path.join(f.dataDir, f.sourceDir, 'execution.json')
  const before = hash(originalPath)
  await assert.rejects(runVideoAction({ ...f.resumeOptions, bridge: async () => {
    throw Object.assign(new Error('reference delivery failed'), { code: 'video_provider_unavailable', taskId: 'task_original_paid', stage: 'poll', providerTaskStatus: 'failed' })
  } }), error => {
    const recovery = error.videoCandidateEvidence.artifacts.find(a => a.role === 'video-recovery-manifest')
    assert.deepEqual(JSON.parse(fs.readFileSync(recovery.path, 'utf8')).failure,
      { stage: 'poll', code: 'video_provider_unavailable', providerTaskStatus: 'failed' })
    return true
  })
  assert.equal(hash(originalPath), before)
})

test('action recovery retains allowlisted submit diagnostics in its recovery manifest', async () => {
  const f = await interrupted()
  await assert.rejects(runVideoAction({ ...f.resumeOptions, bridge: async () => {
    throw Object.assign(new Error('idempotency conflict'), { code: 'video_provider_http_error', status: 409, stage: 'submit', upstreamCode: 'fail_to_fetch_task', providerRequestId: 'req_abc-123:west' })
  } }), error => {
    const recovery = error.videoCandidateEvidence.artifacts.find(a => a.role === 'video-recovery-manifest')
    assert.deepEqual(JSON.parse(fs.readFileSync(recovery.path, 'utf8')).failure,
      { stage: 'submit', code: 'video_provider_http_error', httpStatus: 409, upstreamCode: 'fail_to_fetch_task', providerRequestId: 'req_abc-123:west' })
    return true
  })
})

test('action recovery drops unsafe submit diagnostics and ignores poll HTTP details', async () => {
  const submit = await interrupted()
  await assert.rejects(runVideoAction({ ...submit.resumeOptions, bridge: async () => {
    throw Object.assign(new Error('idempotency conflict'), { code: 'video_provider_http_error', status: 409, stage: 'submit', upstreamCode: 'bad code', providerRequestId: 'Bearer secret' })
  } }), error => {
    const recovery = error.videoCandidateEvidence.artifacts.find(a => a.role === 'video-recovery-manifest')
    assert.deepEqual(JSON.parse(fs.readFileSync(recovery.path, 'utf8')).failure,
      { stage: 'submit', code: 'video_provider_http_error', httpStatus: 409 })
    return true
  })
  const poll = await interrupted()
  await assert.rejects(runVideoAction({ ...poll.resumeOptions, bridge: async () => {
    throw Object.assign(new Error('poll failed'), { code: 'video_provider_unavailable', status: 503, stage: 'poll', providerTaskStatus: 'failed', upstreamCode: 'safe-code', providerRequestId: 'req_123' })
  } }), error => {
    const recovery = error.videoCandidateEvidence.artifacts.find(a => a.role === 'video-recovery-manifest')
    assert.deepEqual(JSON.parse(fs.readFileSync(recovery.path, 'utf8')).failure,
      { stage: 'poll', code: 'video_provider_unavailable', providerTaskStatus: 'failed' })
    return true
  })
})

for (const defect of ['unreadable', 'none', 'mixed-unknown', 'missing-recovery']) test(`interrupted candidate loader validates terminal outage evidence: ${defect}`, async () => {
  const settled = defect !== 'unreadable'
  const f = await interrupted()
  let evidence
  await assert.rejects(runVideoAction({ ...f.resumeOptions, bridge: async () => {
    throw Object.assign(new Error('reference delivery failed'), { code: 'video_provider_unavailable', taskId: 'task_original_paid', stage: 'poll', ...(settled ? { providerTaskStatus: 'failed' } : {}) })
  } }), error => { evidence = error.videoCandidateEvidence; return true })
  require('../../examples/plugins/creator-studio/lib/sprite-candidate-store').writeCandidateRecord({ dataDir: f.dataDir, runId: f.options.run.runId, scope: 'action-waving', candidate: {
    candidateId: f.dispatch.candidateId, attemptKind: 'initial', dispatchIndex: 1, bindings: f.dispatch.bindings,
    model: 'muse-video', provider: 'mango-api', strategyId: 'video-muse-video', requestId: 'task_original_paid',
    technicalEligible: false, technicalFailureCodes: ['video_provider_unavailable', ...(defect === 'mixed-unknown' ? ['video_generation_outcome_unknown'] : [])],
    artifacts: defect === 'missing-recovery' ? evidence.artifacts.filter(a => a.role !== 'video-recovery-manifest') : evidence.artifacts
  } })
  const load = () => require('../../examples/plugins/creator-studio/lib/interrupted-video-candidates').loadInterruptedVideoActionCandidates({
    dataDir: f.dataDir, runId: f.options.run.runId, action: f.plan.actions[0], canonical: f.options.canonical,
    bindings: f.dispatch.bindings, model: 'muse-video', provider: 'mango-api'
  })
  if (defect === 'none') assert.deepEqual(await load(), [])
  else await assert.rejects(load(), error => error.code === 'video_recovery_invalid')
})

for (const corrupt of [false, true]) test(`recovery ${corrupt ? 'rejects altered' : 'reuses exact'} task-bound QA download after remote content expires without another bridge request`, async () => {
  const f = await interrupted()
  const source = JSON.parse(fs.readFileSync(path.join(f.dataDir, f.sourceDir, 'execution.json'), 'utf8'))
  const qaDir = `runs/${f.options.run.runId}/qa/retained-task`
  const rawRelativePath = `${qaDir}/retained.mp4`
  fs.mkdirSync(path.join(f.dataDir, qaDir), { recursive: true })
  fs.writeFileSync(path.join(f.dataDir, rawRelativePath), 'already-downloaded-task-video')
  fs.writeFileSync(path.join(f.dataDir, qaDir, 'execution.json'), JSON.stringify({ ...source, taskId: 'task_original_paid', state: 'completed', failure: undefined,
    rawVideo: { relativePath: rawRelativePath, sha256: hash(path.join(f.dataDir, rawRelativePath)), byteLength: fs.statSync(path.join(f.dataDir, rawRelativePath)).size } }))
  if (corrupt) {
    fs.appendFileSync(path.join(f.dataDir, rawRelativePath), 'tampered')
    await assert.rejects(runVideoAction({ ...f.resumeOptions, bridge: async () => assert.fail('corrupted paid evidence must not authorize another call') }), error => error.code === 'video_recovery_invalid')
    return
  }
  const result = await runVideoAction({ ...f.resumeOptions, bridge: async () => assert.fail('remote task has already been downloaded') })
  assert.equal(result.rawVideo.relativePath, rawRelativePath)
  assert.equal(result.processed.normalizedFrames.length, 4)
  assert.ok(result.executionEvidence.snapshot().artifacts.some(a => a.role === 'video-retained-source-manifest'))
})

for (const delivered of [false, true, 'local']) test(`Host retry ${delivered === 'local' ? 'directly adopts a downloaded video without contacting the provider' : delivered ? 'processes a recovered MP4 and adopts it' : 'recovers an accepted orphan without evaluation'} and forbids paid replacement`, async t => {
  const { spawnSync } = require('node:child_process')
  if (delivered && (spawnSync('ffmpeg', ['-version']).status !== 0 || spawnSync('ffprobe', ['-version']).status !== 0)) {
    t.skip('ffmpeg and ffprobe are required for real MP4 recovery')
    return
  }
  const f = await interrupted()
  t.after(() => fs.rmSync(f.dataDir, { recursive: true, force: true }))
  let mp4
  if (delivered) {
    const output = path.join(f.dataDir, 'delivered.mp4')
    const encoded = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-framerate', '4', '-i', path.join(f.dataDir, 'frame-%d.png'), '-frames:v', '4', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', output], { encoding: 'utf8' })
    assert.equal(encoded.status, 0, encoded.stderr)
    mp4 = fs.readFileSync(output)
    if (delivered === 'local') {
      const rawRelativePath = `${f.sourceDir}/raw/waving.mp4`
      fs.writeFileSync(path.join(f.dataDir, rawRelativePath), mp4)
      const file = path.join(f.dataDir, f.sourceDir, 'execution.json')
      const manifest = JSON.parse(fs.readFileSync(file, 'utf8'))
      fs.writeFileSync(file, JSON.stringify({ ...manifest, state: 'failed', failure: { stage: 'matte', code: 'video_source_clipped' },
        rawVideo: { relativePath: rawRelativePath, sha256: hash(path.join(f.dataDir, rawRelativePath)), byteLength: mp4.length, taskId: 'task_original_paid' } }))
    }
  }
  const prior = { fetch: global.fetch, url: process.env.OPENPET_BRIDGE_URL, token: process.env.OPENPET_BRIDGE_TOKEN }
  t.after(() => {
    global.fetch = prior.fetch
    for (const [key, value] of [['OPENPET_BRIDGE_URL', prior.url], ['OPENPET_BRIDGE_TOKEN', prior.token]]) value == null ? delete process.env[key] : process.env[key] = value
  })
  process.env.OPENPET_BRIDGE_URL = 'http://127.0.0.1:1'
  process.env.OPENPET_BRIDGE_TOKEN = 'test-token'
  let recoveries = 0
  let evaluations = 0
  global.fetch = async (url, init) => {
    if (String(url).endsWith('/creator/model-settings')) return new Response(JSON.stringify({ config: { videoGeneration: { hasApiKey: true, model: 'muse-video' } } }))
    if (String(url).endsWith('/creator/model-video-generate')) {
      assert.notEqual(delivered, 'local', 'local review cannot invoke even read/download recovery')
      const request = JSON.parse(init.body)
      assert.equal(request.resumeTask?.taskId, 'task_original_paid', 'must never dispatch a replacement')
      recoveries++
      if (delivered) {
        const relativePath = `${request.output.dataRelativeDir}/${request.output.fileName}`
        fs.writeFileSync(path.join(f.dataDir, relativePath), mp4)
        return new Response(JSON.stringify({ result: { outputs: [{ dataRelativePath: relativePath, taskId: 'task_original_paid' }] } }))
      }
      return new Response(JSON.stringify({ ok: false, code: 'video_provider_unavailable', error: 'retained task is temporarily unreadable', retryable: false, errorDetails: { taskId: 'task_original_paid', stage: 'poll' } }))
    }
    if (String(url).endsWith('/creator/hatch-pet/evaluate')) { evaluations++; assert.fail('video recovery must skip visual evaluation') }
    assert.fail(`unexpected RPC ${url}`)
  }
  const runtime = await createQualityFirstHostRuntime({ dataDir: f.dataDir, run: f.options.run, planOverride: f.plan })
  const input = { actionId: 'waving', canonical: f.options.canonical, profile: { hash: f.dispatch.bindings.profileHash },
    ...(delivered === 'local' ? { retainedCandidateId: f.dispatch.candidateId } : {}) }
  if (delivered) {
    const result = await runtime.runAction(input)
    assert.equal(result.candidates.length, 1)
    assert.equal(result.candidates[0].processed.reviewFrames.length, 4)
    assert.equal(result.ok, true)
    assert.equal(result.selectedCandidate.gate.policy, 'video-direct-use-v1')
    assert.equal(evaluations, 0)
  } else await assert.rejects(runtime.runAction(input), error => error.code === 'video_provider_unavailable')
  assert.equal(recoveries, delivered === 'local' ? 0 : 1)
  const saved = path.join(f.dataDir, `runs/${f.options.run.runId}/candidates/action-waving/${f.dispatch.candidateId}/candidate.json`)
  assert.equal(JSON.parse(fs.readFileSync(saved, 'utf8')).candidate.requestId, 'task_original_paid')
})

for (const defect of ['canonical', 'prompt', 'first-frame', 'matte-reference', 'profile', 'processor', 'receipt-task']) test(`action recovery refuses stale ${defect} before any bridge request`, async () => {
  const f = await interrupted()
  const file = path.join(f.dataDir, f.sourceDir, 'execution.json')
  const record = JSON.parse(fs.readFileSync(file, 'utf8'))
  if (defect === 'canonical') fs.appendFileSync(f.canonicalPath, 'changed')
  if (defect === 'prompt') fs.appendFileSync(path.join(f.dataDir, record.prompt.relativePath), 'changed')
  if (defect === 'first-frame') fs.appendFileSync(path.join(f.dataDir, record.reference.relativePath), 'changed')
  if (defect === 'matte-reference') fs.appendFileSync(path.join(f.dataDir, record.processing.matteReference.relativePath), 'changed')
  if (defect === 'profile') f.resumeOptions.dispatch = { ...f.dispatch, bindings: { ...f.dispatch.bindings, profileHash: 'd'.repeat(64) } }
  if (defect === 'processor') f.resumeOptions.dispatch = { ...f.dispatch, bindings: { ...f.dispatch.bindings, processorVersion: 14 } }
  if (defect === 'receipt-task') fs.writeFileSync(path.join(f.dataDir, f.sourceDir, 'raw/waving.mp4.task.json'), JSON.stringify({ schemaVersion: 1, taskId: 'task_different', model: 'muse-video' }))
  await assert.rejects(runVideoAction({ ...f.resumeOptions, bridge: async () => assert.fail('must validate source first') }), error => error.code === 'video_recovery_invalid')
})

for (const legacy of [false, true]) test(`${legacy ? 'legacy green' : 'adaptive blue'} paid-task recovery keeps its original matte without a new submission`, async t => {
  const f = await interrupted({ color: legacy ? '#ffb344' : '#18cd3a' })
  t.after(() => fs.rmSync(f.dataDir, { recursive: true, force: true }))
  if (legacy) {
    const file = path.join(f.dataDir, f.sourceDir, 'execution.json'), record = JSON.parse(fs.readFileSync(file, 'utf8'))
    delete record.processing.backgroundColor
    record.processing.matteReference = f.options.canonical
    fs.writeFileSync(file, JSON.stringify(record))
  }
  const expected = legacy ? '#12ff4d' : '#244dff'
  let processedColor, calls = 0
  const result = await runVideoAction({ ...f.resumeOptions,
    bridge: async (_route, request) => {
      calls++
      assert.equal(request.resumeTask.taskId, 'task_original_paid')
      assert.equal(request.request.background.color, expected)
      assert.equal(request.prompt, f.originalRequest.prompt)
      const rawRelativePath = `${f.sourceDir}/raw/waving.mp4`
      fs.writeFileSync(path.join(f.dataDir, rawRelativePath), 'paid-blue-or-green')
      return { result: { outputs: [{ dataRelativePath: rawRelativePath, taskId: 'task_original_paid' }] } }
    },
    processFrames: async options => { processedColor = options.backgroundColor; return { normalizedFrames: f.framePaths.map(path => ({ path })), frameMetrics: [], frameCount: 4 } }
  })
  assert.equal(calls, 1)
  assert.equal(processedColor, expected)
  assert.equal(result.providerTask.actionTask.background.color, expected)
})

test('paid recovery uses its frozen action palette after the original start pose moves', async t => {
  const f = await interrupted({ startColor: '#18cd3a' })
  t.after(() => fs.rmSync(f.dataDir, { recursive: true, force: true }))
  const start = path.join(f.dataDir, f.options.startFrame.relativePath)
  fs.renameSync(start, `${start}.moved`)
  const source = await sharp({ create: { width: 24, height: 24, channels: 4, background: '#244dff' } })
    .composite([{ input: Buffer.from('<svg width="24" height="24"><rect x="6" y="6" width="12" height="12" fill="#18cd3a"/></svg>') }]).png().toBuffer()
  let reads = 0
  await runVideoAction({ ...f.resumeOptions, bridge: async (_route, request) => {
    reads++
    assert.equal(request.resumeTask.taskId, 'task_original_paid')
    assert.equal(request.prompt, f.originalRequest.prompt)
    assert.equal(request.request.background.color, '#244dff')
    const raw = `${request.output.dataRelativeDir}/${request.output.fileName}`
    fs.writeFileSync(path.join(f.dataDir, raw), 'retained-paid-video')
    return { result: { outputs: [{ dataRelativePath: raw, taskId: 'task_original_paid' }] } }
  }, processFrames: async options => {
    const { processMatteFrame } = require('../../examples/plugins/creator-studio/lib/video-matte-pipeline')
    const output = await processMatteFrame(source, options)
    const pixels = await sharp(output.buffer).ensureAlpha().raw().toBuffer()
    assert.deepEqual([...pixels.subarray((12 * 24 + 12) * 4, (12 * 24 + 12) * 4 + 4)], [24, 205, 58, 255])
    assert.equal(pixels[3], 0)
    return { normalizedFrames: f.framePaths.map(path => ({ path })), frameMetrics: [], frameCount: 4 }
  } })
  assert.equal(reads, 1)
})
