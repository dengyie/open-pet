const { test } = require('node:test')
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { assertVideoDispatchesRecorded, reconcileRejectedSubmit } = require('../../examples/plugins/creator-studio/lib/video-dispatch-recovery')
const { writeCandidateRecord, archiveCandidateRevision } = require('../../examples/plugins/creator-studio/lib/sprite-candidate-store')

const hashFile = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
const fixture = ({ receipt = true, raw = false } = {}) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-dispatch-recovery-'))
  const runId = 'dispatch-recovery', actionId = 'waving'
  const candidateId = 'video-01234567-1234-4567-89ab-0123456789ab-1'
  const videoDir = path.join(dataDir, `runs/${runId}/candidates/${actionId}/${candidateId}/video`)
  fs.mkdirSync(path.join(videoDir, 'raw'), { recursive: true })
  const manifestPath = path.join(videoDir, 'execution.json')
  const receiptPath = path.join(videoDir, 'raw/waving.mp4.task.json')
  const rawPath = path.join(videoDir, 'raw/waving.mp4')
  const manifest = { schemaVersion: 1, runId, actionId, model: 'muse-video', ...(receipt ? { state: 'failed', failure: { stage: 'poll', code: 'video_generation_failed' } } : { state: 'prepared' }) }
  const accepted = { schemaVersion: 1, taskId: 'task_paid_original', model: 'muse-video' }
  fs.writeFileSync(manifestPath, JSON.stringify(manifest))
  if (receipt) fs.writeFileSync(receiptPath, JSON.stringify(accepted))
  if (raw) fs.writeFileSync(rawPath, 'retained-video-bytes')
  const options = { dataDir, runId, actionId }
  const save = (overrides = {}) => writeCandidateRecord({ dataDir, runId, scope: `action-${actionId}`, candidate: {
    candidateId, strategyId: 'video-muse-video', provider: 'mango-api', model: 'muse-video',
    requestId: receipt ? accepted.taskId : '', dispatchIndex: 1, attemptKind: 'initial',
    technicalEligible: false, technicalFailureCodes: ['video_generation_failed'],
    artifacts: [[manifestPath, 'video-execution-manifest'], ...(receipt ? [[receiptPath, 'video-task-receipt']] : []), ...(raw ? [[rawPath, 'raw-video']] : [])]
      .map(([file, role]) => ({ role, path: file, sha256: hashFile(file) })), ...overrides
  } })
  return { ...options, options, candidateId, videoDir, manifestPath, receiptPath, rawPath, manifest, accepted, save }
}
const blocked = (f, stage = 'accepted-task') => assert.throws(() => assertVideoDispatchesRecorded(f.options), error => {
  assert.equal(error.code, 'video_recovery_required')
  assert.equal(error.retryable, false)
  if (stage) assert.equal(error.recoveryStage, stage)
  return true
})

test('accepted receipt without a candidate is retained and blocks a new dispatch', () => {
  const f = fixture()
  const before = [f.manifestPath, f.receiptPath].map(file => fs.readFileSync(file))
  assert.throws(() => assertVideoDispatchesRecorded(f.options), error => {
    assert.equal(error.code, 'video_recovery_required')
    assert.equal(error.taskId, f.accepted.taskId)
    assert.equal(error.candidateId, f.candidateId)
    assert.equal(error.receiptRelativePath, path.relative(f.dataDir, f.receiptPath).replace(/\\/g, '/'))
    assert.ok(error.message.includes(f.accepted.taskId))
    return true
  })
  assert.deepEqual([f.manifestPath, f.receiptPath].map(file => fs.readFileSync(file)), before)
})

test('a prepared execution without receipt has an unknown submit outcome', () => blocked(fixture({ receipt: false }), 'submission-unknown'))
test('downloaded but unrecorded video blocks replacement', () => blocked(fixture({ raw: true }), 'downloaded-video'))

test('an active hash-bound resolved task permits existing candidate recovery', () => {
  const f = fixture({ raw: true })
  f.save()
  assert.doesNotThrow(() => assertVideoDispatchesRecorded(f.options))
})

for (const model of ['grok-imagine-video-1.5', 'grok-imagine-video-1.5-preview']) {
  test(`versioned video strategy survives persistence and archived task reconciliation: ${model}`, () => {
    const f = fixture()
    fs.writeFileSync(f.manifestPath, JSON.stringify({ ...f.manifest, model }))
    fs.writeFileSync(f.receiptPath, JSON.stringify({ ...f.accepted, model }))
    const saved = f.save({ model, strategyId: `video-${model}` })
    assert.equal(saved.candidate.strategyId, `video-${model}`)
    assert.doesNotThrow(() => assertVideoDispatchesRecorded(f.options))
    const archive = archiveCandidateRevision({ ...f.options, scope: 'action-waving' })
    const record = JSON.parse(fs.readFileSync(path.join(f.dataDir, archive, f.candidateId, 'candidate.json'), 'utf8'))
    assert.equal(record.candidate.strategyId, `video-${model}`)
    assert.doesNotThrow(() => assertVideoDispatchesRecorded(f.options))
    fs.appendFileSync(f.receiptPath, ' ')
    blocked(f)
  })
}

test('a committed archive accounts for original receipts after artifact paths change', () => {
  const f = fixture({ raw: true })
  f.save()
  const archive = archiveCandidateRevision({ ...f.options, scope: 'action-waving', reason: 'rejected-batch' })
  const record = JSON.parse(fs.readFileSync(path.join(f.dataDir, archive, f.candidateId, 'candidate.json'), 'utf8'))
  assert.ok(record.candidate.artifacts.every(artifact => artifact.relativePath.includes('candidate-archives/')))
  assert.doesNotThrow(() => assertVideoDispatchesRecorded(f.options))
})

test('a staging archive cannot account for a task until it is committed', () => {
  const f = fixture()
  f.save()
  const archive = path.join(f.dataDir, archiveCandidateRevision({ ...f.options, scope: 'action-waving' }))
  fs.renameSync(archive, `${archive}.tmp-uncommitted`)
  blocked(f)
})

test('a completed legacy archive without execution manifests accounts for exact retained raw bytes', () => {
  const f = fixture({ raw: true, receipt: false })
  f.save({ requestId: 'task_legacy_paid', technicalEligible: true, technicalFailureCodes: [], gate: { ok: false, outcome: 'repair', failures: ['visual-score-overall-below-minimum'] }, artifacts: [{ role: 'raw-video', path: f.rawPath, sha256: hashFile(f.rawPath) }] })
  fs.renameSync(f.manifestPath, `${f.manifestPath}.preserved`)
  archiveCandidateRevision({ ...f.options, scope: 'action-waving' })
  assert.doesNotThrow(() => assertVideoDispatchesRecorded(f.options))
  fs.appendFileSync(f.rawPath, 'changed')
  blocked(f, 'downloaded-video')
})

for (const { provider, code } of [
  { provider: 'openai-compatible', code: 'video_source_clipped' },
  { provider: 'mango-api', code: 'video_matte_pipeline_invalid' }
]) test(`explicit legacy reconciliation binds the local rejection and inspected video: ${provider}/${code}`, () => {
  const f = fixture({ raw: true, receipt: false })
  fs.writeFileSync(f.rawPath, Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypisom'), Buffer.from('retained-video-bytes')]))
  f.save({ provider, requestId: '', technicalEligible: false, technicalFailureCodes: [code], artifacts: [] })
  fs.renameSync(f.manifestPath, `${f.manifestPath}.preserved`)
  const archive = archiveCandidateRevision({ ...f.options, scope: 'action-waving', reason: 'legacy-local-rejection' })
  blocked(f, 'downloaded-video')
  const recordPath = path.join(f.dataDir, archive, f.candidateId, 'candidate.json')
  const proofPath = path.join(f.videoDir, 'legacy-download-reconciliation.json')
  fs.writeFileSync(proofPath, JSON.stringify({ schemaVersion: 1, decision: 'completed-local-rejection',
    runId: f.runId, actionId: f.actionId, candidateId: f.candidateId, model: 'muse-video', failureCodes: [code],
    candidateRecordRelativePath: path.relative(f.dataDir, recordPath).replace(/\\/g, '/'), candidateRecordSha256: hashFile(recordPath),
    rawVideoRelativePath: path.relative(f.dataDir, f.rawPath).replace(/\\/g, '/'), rawVideoSha256: hashFile(f.rawPath) }))
  assert.doesNotThrow(() => assertVideoDispatchesRecorded(f.options))
  const proof = JSON.parse(fs.readFileSync(proofPath, 'utf8'))
  assert.equal(proof.candidateId, f.candidateId)
  assert.equal(proof.rawVideoSha256, hashFile(f.rawPath))
  assert.equal(proof.decision, 'completed-local-rejection')
  assert.deepEqual(proof.failureCodes, [code])
  fs.appendFileSync(f.rawPath, 'changed')
  blocked(f, 'downloaded-video')
})

for (const mutation of ['unknown-code', 'pending', 'evaluation', 'record-hash', 'raw-hash', 'scope', 'late-receipt', 'execution', 'symlink', 'path-escape']) {
  test(`explicit legacy reconciliation refuses invalid evidence: ${mutation}`, (t) => {
    const f = fixture({ raw: true, receipt: false })
    const code = mutation === 'unknown-code' ? 'unregistered-local-failure' : 'video_source_clipped'
    const saved = f.save({ provider: 'mango-api', requestId: '', technicalEligible: false, technicalFailureCodes: [code], artifacts: [],
      ...(mutation === 'pending' ? { evaluationState: 'pending' } : {}),
      ...(mutation === 'evaluation' ? { gate: { outcome: 'cannot-evaluate', ok: false } } : {}) })
    fs.renameSync(f.manifestPath, `${f.manifestPath}.preserved`)
    const recordPath = path.join(f.dataDir, saved.relativePath)
    const proofPath = path.join(f.videoDir, 'legacy-download-reconciliation.json')
    const proof = { schemaVersion: 1, decision: 'completed-local-rejection', runId: f.runId, actionId: f.actionId,
      candidateId: f.candidateId, model: 'muse-video', failureCodes: [code],
      candidateRecordRelativePath: saved.relativePath, candidateRecordSha256: hashFile(recordPath),
      rawVideoRelativePath: path.relative(f.dataDir, f.rawPath).replace(/\\/g, '/'), rawVideoSha256: hashFile(f.rawPath) }
    if (mutation === 'record-hash') proof.candidateRecordSha256 = '0'.repeat(64)
    if (mutation === 'raw-hash') proof.rawVideoSha256 = '0'.repeat(64)
    if (mutation === 'scope') proof.actionId = 'jumping'
    if (mutation === 'path-escape') proof.candidateRecordRelativePath = '../outside.json'
    fs.writeFileSync(proofPath, JSON.stringify(proof))
    if (mutation === 'late-receipt') fs.writeFileSync(f.receiptPath, JSON.stringify(f.accepted))
    if (mutation === 'execution') fs.copyFileSync(`${f.manifestPath}.preserved`, f.manifestPath)
    if (mutation === 'symlink') {
      fs.renameSync(recordPath, `${recordPath}.preserved`)
      try {
        fs.symlinkSync(`${recordPath}.preserved`, recordPath)
      } catch (error) {
        if (process.platform === 'win32' && error?.code === 'EPERM') {
          t.skip('Windows file symlinks require Developer Mode')
          return
        }
        throw error
      }
    }
    blocked(f, 'downloaded-video')
  })
}

test('a legacy archive with an interrupted evaluation still requires recovery', () => {
  const f = fixture({ raw: true, receipt: false })
  f.save({ requestId: 'task_legacy_paid', technicalEligible: true, technicalFailureCodes: [], gate: { ok: false, outcome: 'cannot-evaluate', failures: ['candidate-evaluation-failed'] }, artifacts: [{ role: 'raw-video', path: f.rawPath, sha256: hashFile(f.rawPath) }] })
  fs.renameSync(f.manifestPath, `${f.manifestPath}.preserved`)
  archiveCandidateRevision({ ...f.options, scope: 'action-waving' })
  blocked(f, 'downloaded-video')
})

const legacyTechnicalFixture = (overrides = {}) => {
  const f = fixture({ raw: true, receipt: false })
  const saved = f.save({ requestId: 'task_legacy_downloaded', technicalEligible: false,
    technicalFailureCodes: ['loop-seam-too-large'],
    artifacts: [{ role: 'raw-video', path: f.rawPath, sha256: hashFile(f.rawPath) }], ...overrides })
  fs.renameSync(f.manifestPath, `${f.manifestPath}.preserved`)
  return { ...f, saved }
}

for (const code of ['loop-seam-too-large', 'video_source_clipped', 'identity-drift', 'detached-effect-contamination', 'motion-is-static']) {
  test(`a hash-bound legacy local technical rejection is a known download: ${code}`, () => {
    const f = legacyTechnicalFixture({ technicalFailureCodes: [code] })
    archiveCandidateRevision({ ...f.options, scope: 'action-waving' })
    const before = fs.readFileSync(f.rawPath)
    assert.doesNotThrow(() => assertVideoDispatchesRecorded(f.options))
    assert.deepEqual(fs.readFileSync(f.rawPath), before)
  })
}

for (const override of [
  { technicalFailureCodes: ['loop-seam-too-large', 'video_provider_timeout'] },
  { technicalFailureCodes: ['unregistered-local-failure'] },
  { technicalFailureCodes: [] },
  { requestId: '' },
  { technicalEligible: true },
  { evaluationState: 'pending' },
  { gate: { ok: false, outcome: 'cannot-evaluate', failures: ['candidate-evaluation-failed'] } },
  { artifacts: [] }
]) test(`legacy technical recovery refuses incomplete or pending proof: ${JSON.stringify(override)}`, () => {
  blocked(legacyTechnicalFixture(override), 'downloaded-video')
})

test('legacy technical recovery refuses changed raw bytes after archiving', () => {
  const f = legacyTechnicalFixture()
  archiveCandidateRevision({ ...f.options, scope: 'action-waving' })
  fs.appendFileSync(f.rawPath, 'changed')
  blocked(f, 'downloaded-video')
})

test('failed pre-submit evidence already saved in a candidate does not permanently block retry', () => {
  const f = fixture({ receipt: false })
  fs.writeFileSync(f.manifestPath, JSON.stringify({ ...f.manifest, state: 'failed', failure: { stage: 'provider', code: 'video_model_unsupported' } }))
  f.save({ technicalFailureCodes: ['video_model_unsupported'] })
  assert.doesNotThrow(() => assertVideoDispatchesRecorded(f.options))
})

test('a late receipt requires its own retained proof even when the failure manifest is recorded', () => {
  const f = fixture({ receipt: false })
  f.save()
  fs.writeFileSync(f.receiptPath, JSON.stringify(f.accepted))
  blocked(f)
})

for (const change of ['receipt-bytes', 'receipt-model', 'task-id', 'manifest-scope', 'manifest-bytes', 'raw-bytes', 'missing-receipt-proof', 'wrong-request-id', 'missing-manifest']) {
  test(`recorded task refuses changed or incomplete evidence: ${change}`, () => {
    const f = fixture({ raw: true })
    const saved = f.save()
    if (change === 'receipt-bytes') fs.appendFileSync(f.receiptPath, ' ')
    if (change === 'receipt-model') fs.writeFileSync(f.receiptPath, JSON.stringify({ ...f.accepted, model: 'another-model' }))
    if (change === 'task-id') fs.writeFileSync(f.manifestPath, JSON.stringify({ ...f.manifest, taskId: 'task_other' }))
    if (change === 'manifest-scope') fs.writeFileSync(f.manifestPath, JSON.stringify({ ...f.manifest, actionId: 'idle' }))
    if (change === 'manifest-bytes') fs.appendFileSync(f.manifestPath, ' ')
    if (change === 'raw-bytes') fs.appendFileSync(f.rawPath, 'changed')
    if (change === 'missing-manifest') fs.renameSync(f.manifestPath, `${f.manifestPath}.preserved`)
    if (['missing-receipt-proof', 'wrong-request-id'].includes(change)) {
      const file = path.join(f.dataDir, saved.relativePath)
      const record = JSON.parse(fs.readFileSync(file, 'utf8'))
      if (change === 'missing-receipt-proof') record.candidate.artifacts = record.candidate.artifacts.filter(artifact => artifact.role !== 'video-task-receipt')
      else record.candidate.requestId = 'task_other'
      fs.writeFileSync(file, JSON.stringify(record))
    }
    blocked(f, 'downloaded-video')
  })
}

for (const code of ['video_generation_outcome_unknown', 'video_provider_timeout', 'video_provider_canceled', 'ABORT_ERR', 'video_provider_unavailable']) {
  test(`an accounted but unresolved task cannot authorize replacement: ${code}`, () => {
    const f = fixture()
    f.save({ technicalFailureCodes: [code] })
    blocked(f)
  })
}

test('a recorded generic abort with accepted receipt is still an unresolved remote outcome', () => {
  const f = fixture()
  fs.writeFileSync(f.manifestPath, JSON.stringify({ ...f.manifest, state: 'failed', failure: { stage: 'poll', code: 'video_processing_failed' } }))
  f.save({ technicalFailureCodes: ['provider-generation-failed'] })
  blocked(f)
})

test('a recorded provider terminal outage permits a later manual retry without changing its receipt', () => {
  const f = fixture()
  fs.writeFileSync(f.manifestPath, JSON.stringify({ ...f.manifest, taskId: f.accepted.taskId,
    failure: { stage: 'poll', code: 'video_provider_unavailable', providerTaskStatus: 'failed' } }))
  f.save({ technicalFailureCodes: ['video_provider_unavailable'] })
  const before = fs.readFileSync(f.receiptPath)
  assert.doesNotThrow(() => assertVideoDispatchesRecorded(f.options))
  assert.deepEqual(fs.readFileSync(f.receiptPath), before)
})

test('a bound recovery terminal outage settles an old uncertain task', () => {
  const f = fixture()
  const original = { ...f.manifest, taskId: f.accepted.taskId,
    prompt: { sha256: 'a'.repeat(64) }, reference: { sha256: 'b'.repeat(64) }, providerTaskSha256: 'c'.repeat(64),
    failure: { stage: 'poll', code: 'video_provider_unavailable' } }
  fs.writeFileSync(f.manifestPath, JSON.stringify(original))
  const recovery = path.join(f.videoDir, 'recovery.json')
  fs.writeFileSync(recovery, JSON.stringify({ ...original,
    failure: { stage: 'poll', code: 'video_provider_unavailable', providerTaskStatus: 'failed' } }))
  const saved = f.save({ technicalFailureCodes: ['video_provider_unavailable'] })
  const file = path.join(f.dataDir, saved.relativePath)
  const record = JSON.parse(fs.readFileSync(file, 'utf8'))
  record.candidate.artifacts.push({ role: 'video-recovery-manifest', relativePath: path.relative(f.dataDir, recovery).replace(/\\/g, '/'), sha256: hashFile(recovery) })
  fs.writeFileSync(file, JSON.stringify(record))
  assert.doesNotThrow(() => assertVideoDispatchesRecorded(f.options))
  fs.writeFileSync(recovery, JSON.stringify({ ...original, taskId: 'another-task' }))
  blocked(f)
})

for (const providerTaskStatus of [undefined, 'queued', 'completed']) test(`outage without a provider failure status remains unresolved: ${providerTaskStatus}`, () => {
  const f = fixture()
  fs.writeFileSync(f.manifestPath, JSON.stringify({ ...f.manifest,
    failure: { stage: 'poll', code: 'video_provider_unavailable', providerTaskStatus } }))
  f.save({ technicalFailureCodes: ['video_provider_unavailable'] })
  blocked(f)
})

test('a prepared manifest cannot become reconciled just by recording its receipt', () => {
  const f = fixture()
  fs.writeFileSync(f.manifestPath, JSON.stringify({ ...f.manifest, state: 'prepared', failure: undefined }))
  f.save()
  blocked(f)
})

test('a recorded submit response without a task ID cannot authorize another POST', () => {
  const f = fixture({ receipt: false })
  fs.writeFileSync(f.manifestPath, JSON.stringify({ ...f.manifest, state: 'failed', failure: { stage: 'submit', code: 'video_provider_invalid_response' } }))
  f.save({ technicalFailureCodes: ['video_provider_invalid_response'] })
  blocked(f, 'submission-unknown')
})

const rejectedSubmitFixture = (failure = {}, options = {}) => {
  const f = fixture({ receipt: false, ...options })
  fs.writeFileSync(f.manifestPath, JSON.stringify({ ...f.manifest, state: 'failed',
    failure: { stage: 'submit', code: 'video_provider_http_error', httpStatus: 400,
      upstreamCode: 'fail_to_fetch_task', ...failure } }))
  f.save({ technicalFailureCodes: ['video_provider_http_error'] })
  return f
}

test('a retained explicit HTTP 400 submit rejection without remote artifacts permits retry', () => {
  const f = rejectedSubmitFixture()
  const before = fs.readFileSync(f.manifestPath)
  assert.doesNotThrow(() => assertVideoDispatchesRecorded(f.options))
  assert.deepEqual(fs.readFileSync(f.manifestPath), before)
  archiveCandidateRevision({ ...f.options, scope: 'action-waving' })
  assert.doesNotThrow(() => assertVideoDispatchesRecorded(f.options))
})

for (const failure of [{ stage: 'poll' }, { httpStatus: 500 }, { httpStatus: 429 },
  { httpStatus: undefined }, { upstreamCode: 'unknown' }, { upstreamCode: undefined }]) {
  test(`an ambiguous submit failure still requires recovery: ${JSON.stringify(failure)}`, () => {
    blocked(rejectedSubmitFixture(failure), 'submission-unknown')
  })
}

for (const artifact of ['receipt', 'raw', 'taskId', 'changed-manifest']) {
  test(`HTTP 400 rejection cannot settle conflicting evidence: ${artifact}`, () => {
    const f = rejectedSubmitFixture()
    if (artifact === 'receipt') fs.writeFileSync(f.receiptPath, JSON.stringify(f.accepted))
    if (artifact === 'raw') fs.writeFileSync(f.rawPath, 'retained-video')
    if (artifact === 'taskId') {
      const manifest = JSON.parse(fs.readFileSync(f.manifestPath))
      fs.writeFileSync(f.manifestPath, JSON.stringify({ ...manifest, taskId: 'task_remote' }))
      f.save({ requestId: 'task_remote', technicalFailureCodes: ['video_provider_http_error'] })
    }
    if (artifact === 'changed-manifest') fs.appendFileSync(f.manifestPath, ' ')
    blocked(f, artifact === 'receipt' ? 'accepted-task' : artifact === 'raw' ? 'downloaded-video' : 'submission-unknown')
  })
}

test('a hash-bound authoritative HTTP 4xx rejection settles a legacy submit manifest', () => {
  const f = fixture({ receipt: false })
  f.manifest.candidateId = f.candidateId
  f.manifest.dispatch = { candidateId: f.candidateId, attemptKind: 'initial', dispatchIndex: 1 }
  f.manifest.model = 'grok-imagine-video-1.5'
  f.manifest.state = 'failed'
  f.manifest.failure = { stage: 'submit', code: 'video_provider_http_error' }
  fs.writeFileSync(f.manifestPath, JSON.stringify(f.manifest))
  const sourcePath = path.join(f.videoDir, 'provider-result.json')
  fs.writeFileSync(sourcePath, JSON.stringify({ jobId: 'job_1', status: 'failed', httpStatus: 400, requestId: 'req_1' }))

  const record = reconcileRejectedSubmit({
    ...f.options,
    candidateId: f.candidateId,
    model: f.manifest.model,
    httpStatus: 400,
    upstreamCode: 'wxi_api_error',
    providerRequestId: 'req_1',
    evidenceFiles: [sourcePath]
  })

  assert.equal(record.executionSha256, hashFile(f.manifestPath))
  assert.deepEqual(record.evidence, [{ path: sourcePath, name: 'provider-result.json', sha256: hashFile(sourcePath) }])
  assert.doesNotThrow(() => assertVideoDispatchesRecorded(f.options))
})

test('a timestamp and hash-bound gateway rejection settles a legacy provider-stage Grok manifest', () => {
  const f = fixture({ receipt: false })
  f.manifest.candidateId = f.candidateId
  f.manifest.dispatch = { candidateId: f.candidateId, attemptKind: 'initial', dispatchIndex: 1 }
  f.manifest.model = 'grok-imagine-video-1.5'
  f.manifest.state = 'failed'
  f.manifest.failure = { stage: 'provider', code: 'video_provider_http_error' }
  fs.writeFileSync(f.manifestPath, JSON.stringify(f.manifest))
  const rejectedAt = 1795341907
  fs.utimesSync(f.manifestPath, rejectedAt, rejectedAt)
  const sourcePath = path.join(f.videoDir, 'gateway-rejection.json')
  const proof = {
    schemaVersion: 1, runId: f.runId, actionId: f.actionId, candidateId: f.candidateId,
    model: f.manifest.model, executionSha256: hashFile(f.manifestPath), providerRequestId: 'gateway_req_1',
    gatewayRow: {
      created_at: rejectedAt, type: 5, model_name: f.manifest.model, request_id: 'gateway_req_1', quota: 0,
      content: 'status_code=400, {"error":{"type":"wxi_api_error","message":"grok-official does not allow /v1/videos"}}',
      other: { request_path: '/v1/videos', status_code: 400, admin_info: { request_policy: [{ status: 400, error_source: 'upstream' }] } }
    }
  }
  fs.writeFileSync(sourcePath, JSON.stringify(proof))

  const record = reconcileRejectedSubmit({ ...f.options, candidateId: f.candidateId, model: f.manifest.model,
    httpStatus: 400, upstreamCode: 'wxi_api_error', providerRequestId: proof.providerRequestId, evidenceFiles: [sourcePath] })

  assert.equal(record.schemaVersion, 3)
  assert.equal(record.failure.stage, 'provider')
  assert.doesNotThrow(() => assertVideoDispatchesRecorded(f.options))
  proof.gatewayRow.other.status_code = 429
  fs.writeFileSync(sourcePath, JSON.stringify(proof))
  blocked(f, 'submission-unknown')
})

test('an audited Muse conflict response settles only its exact rejected submit', () => {
  const f = fixture({ receipt: false })
  f.manifest.dispatch = { candidateId: f.candidateId, attemptKind: 'initial', dispatchIndex: 1 }
  Object.assign(f.manifest, { state: 'failed', failure: { stage: 'submit', code: 'video_provider_http_error' } })
  fs.writeFileSync(f.manifestPath, JSON.stringify(f.manifest))
  const sourcePath = path.join(f.videoDir, 'gateway-conflict.json')
  const submittedAt = 1794770588
  fs.utimesSync(f.manifestPath, submittedAt, submittedAt)
  const proof = { schemaVersion: 1, runId: f.runId, actionId: f.actionId, candidateId: f.candidateId,
    executionSha256: hashFile(f.manifestPath), providerRequestId: 'req_conflict', model: 'muse-video',
    hostSubmit: { startedAt: new Date((submittedAt - 1) * 1000).toISOString(), failedAt: new Date((submittedAt + 1) * 1000).toISOString(),
      runId: f.runId, actionId: f.actionId, model: 'muse-video', errorCode: 'video_provider_http_error', stage: 'submit' },
    gatewayRow: { id: 123, created_at: submittedAt, request_id: 'req_conflict', type: 5, channel_id: 418,
      model_name: 'muse-video', quota: 0, content: 'status_code=409, {"error":{"code":409,"type":"invalid_request_error","message":"Idempotency-Key reused with different request"}}',
      other: { request_path: '/v1/videos', status_code: 409, admin_info: { request_policy: [{ status: 409, error_source: 'upstream' }] } } } }
  fs.writeFileSync(sourcePath, '{}')
  const options = { ...f.options, candidateId: f.candidateId, model: 'muse-video', httpStatus: 409,
    upstreamCode: 'idempotency_key_conflict', providerRequestId: proof.providerRequestId, evidenceFiles: [sourcePath] }
  assert.throws(() => reconcileRejectedSubmit(options), /evidence/i, 'a bare assertion cannot authorize replay')
  fs.writeFileSync(sourcePath, JSON.stringify(proof))
  const record = reconcileRejectedSubmit(options)
  assert.equal(record.schemaVersion, 2)
  assert.doesNotThrow(() => assertVideoDispatchesRecorded(f.options))
  fs.appendFileSync(sourcePath, ' ')
  blocked(f, 'submission-unknown')
})

for (const mutation of ['manifest', 'scope', 'status', 'request-id', 'evidence', 'receipt']) {
  test(`a rejected-submit reconciliation fails closed when ${mutation} binding changes`, () => {
    const f = fixture({ receipt: false })
    f.manifest.dispatch = { candidateId: f.candidateId, attemptKind: 'initial', dispatchIndex: 1 }
    f.manifest.model = 'grok-imagine-video-1.5'
    f.manifest.state = 'failed'
    f.manifest.failure = { stage: 'submit', code: 'video_provider_http_error' }
    fs.writeFileSync(f.manifestPath, JSON.stringify(f.manifest))
    const sourcePath = path.join(f.videoDir, 'provider-result.json')
    fs.writeFileSync(sourcePath, JSON.stringify({ requestId: 'req_1' }))
    reconcileRejectedSubmit({
      ...f.options,
      candidateId: f.candidateId,
      model: f.manifest.model,
      httpStatus: 400,
      upstreamCode: 'wxi_api_error',
      providerRequestId: 'req_1',
      evidenceFiles: [sourcePath]
    })

    const reconciliationPath = path.join(f.videoDir, 'submit-reconciliation.json')
    const reconciliation = JSON.parse(fs.readFileSync(reconciliationPath, 'utf8'))
    if (mutation === 'manifest') fs.appendFileSync(f.manifestPath, ' ')
    if (mutation === 'scope') reconciliation.actionId = 'idle'
    if (mutation === 'status') reconciliation.failure.httpStatus = 409
    if (mutation === 'request-id') reconciliation.failure.providerRequestId = 'req_other'
    if (mutation === 'evidence') fs.appendFileSync(sourcePath, 'changed')
    if (mutation === 'receipt') fs.writeFileSync(f.receiptPath, JSON.stringify({ schemaVersion: 1, taskId: 'task_accepted', model: f.manifest.model }))
    if (mutation !== 'manifest' && mutation !== 'receipt') fs.writeFileSync(reconciliationPath, JSON.stringify(reconciliation))
    blocked(f, mutation === 'receipt' ? 'accepted-task' : 'submission-unknown')
  })
}

for (const [stage, code] of [['decode', 'video_decode_failed'], ['matte', 'video_normalization_overflow']]) {
  test(`a recorded local processing failure retains a known downloaded remote outcome: ${code}`, () => {
    const f = fixture({ raw: true })
    fs.writeFileSync(f.manifestPath, JSON.stringify({ ...f.manifest, state: 'failed', failure: { stage, code }, rawVideo: { sha256: hashFile(f.rawPath) } }))
    f.save({ technicalFailureCodes: [code] })
    assert.doesNotThrow(() => assertVideoDispatchesRecorded(f.options))
  })
}

for (const fileName of ['execution.json', 'raw/waving.mp4.task.json']) test(`corrupt ${fileName} blocks generation`, () => {
  const f = fixture()
  fs.writeFileSync(path.join(f.videoDir, fileName), '{')
  blocked(f)
})

test('symlinked raw output cannot bypass task reconciliation', (t) => {
  const f = fixture({ raw: true })
  f.save()
  const retained = `${f.rawPath}.preserved`
  fs.renameSync(f.rawPath, retained)
  try {
    fs.symlinkSync(retained, f.rawPath)
  } catch (error) {
    if (process.platform === 'win32' && error?.code === 'EPERM') {
      t.skip('Windows file symlinks require Developer Mode')
      return
    }
    throw error
  }
  blocked(f, 'downloaded-video')
})

test('symlinked candidate scope fails closed without reading the linked receipt', () => {
  const f = fixture()
  const scope = path.dirname(path.dirname(f.videoDir))
  const retained = `${scope}-preserved`
  fs.renameSync(scope, retained)
  fs.symlinkSync(retained, scope, process.platform === 'win32' ? 'junction' : 'dir')
  blocked(f, null)
})

test('another action receipt does not block an independent action', () => {
  const f = fixture()
  assert.doesNotThrow(() => assertVideoDispatchesRecorded({ ...f.options, actionId: 'idle' }))
})

test('unoccupied action material and ordinary files do not imply an accepted task', () => {
  const f = fixture()
  assert.doesNotThrow(() => assertVideoDispatchesRecorded({ ...f.options, runId: 'other-run' }))
  const noTaskScope = path.join(f.dataDir, `runs/${f.runId}/candidates/idle`)
  fs.mkdirSync(path.join(noTaskScope, 'rig-only/rig'), { recursive: true })
  fs.writeFileSync(path.join(noTaskScope, '.DS_Store'), 'ordinary file')
  assert.doesNotThrow(() => assertVideoDispatchesRecorded({ ...f.options, actionId: 'idle' }))
})
