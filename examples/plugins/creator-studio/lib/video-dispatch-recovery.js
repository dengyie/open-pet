const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const { isVideoTechnicalFailure } = require('./video-action-runner')

const SAFE_CANDIDATE = /^video-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}-[1-9]\d*$/i
const SAFE_TASK = /^[A-Za-z0-9_-]{1,256}$/
const SAFE_MODEL = /^[A-Za-z0-9_.:-]{1,120}$/
const SAFE_PROVIDER_REQUEST = /^[A-Za-z0-9_.:-]{1,160}$/
const LEGACY_LOCAL_DOWNLOAD_FAILURES = new Set(['video_source_clipped', 'video_matte_pipeline_invalid'])
// Historical local QA codes prove that a paid clip reached local processing,
// even after the current review policy promotes those findings to warnings.
// Do not couple recovery accounting to today's technical-quality verdict.
// Historical findings only prove that a paid clip reached local processing;
// they are never used to accept or reject a video under the direct-use policy.
const LEGACY_DOWNLOADED_QA_CODES = new Set([
  'empty-used-cell',
  'video-frame-empty',
  'mask-dropout',
  'mask-coverage-missing',
  'alpha-coverage-missing',
  'root-anchor-missing',
  'identity-drift',
  'motion-is-static',
  'loop-seam-too-large',
  'video_source_clipped',
  'detached-effect-contamination'
])
const hashFile = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
const uncertainCode = code => /outcome_unknown|timeout|network_error|retryable_http|rate_limited|unavailable|cancel(?:ed|led)|^ABORT_ERR$/.test(String(code || ''))
// A terminal provider task can remain a non-retryable channel outage in the
// current command, while its recorded outcome permits a later manual retry.
const terminalOutage = record => record?.state === 'failed' && record.failure?.stage === 'poll' &&
  record.failure.code === 'video_provider_unavailable' &&
  ['failed', 'failure', 'canceled', 'cancelled', 'error'].includes(record.failure.providerTaskStatus)

const parseMuseConflictProof = ({ evidenceFiles, manifest, manifestPath, runId, actionId, candidateId, model, providerRequestId }) => {
  if (model !== 'muse-video' || evidenceFiles.length !== 1) return null
  const evidencePath = path.resolve(evidenceFiles[0])
  const stat = fs.lstatSync(evidencePath)
  if (stat.isSymbolicLink() || !stat.isFile()) return null
  const proof = JSON.parse(fs.readFileSync(evidencePath, 'utf8'))
  const host = proof.hostSubmit
  const row = proof.gatewayRow
  const startedAt = Date.parse(host?.startedAt)
  const failedAt = Date.parse(host?.failedAt)
  const executionTime = fs.statSync(manifestPath).mtimeMs
  const hostSpan = failedAt - startedAt
  const rowTime = Number(row?.created_at) * 1000
  const message = 'Idempotency-Key reused with different request'
  if (proof.schemaVersion !== 1 || proof.decision !== undefined || proof.runId !== runId || proof.actionId !== actionId ||
    proof.candidateId !== candidateId || proof.model !== model || proof.executionSha256 !== hashFile(manifestPath) ||
    proof.providerRequestId !== providerRequestId || !Number.isFinite(startedAt) || !Number.isFinite(failedAt) || hostSpan < 0 || hostSpan > 30_000 ||
    executionTime < startedAt - 5_000 || executionTime > failedAt + 5_000 || !Number.isFinite(rowTime) ||
    rowTime < startedAt - 5_000 || rowTime > failedAt + 5_000 || host.runId !== runId || host.actionId !== actionId ||
    host.model !== model || host.stage !== 'submit' || host.errorCode !== 'video_provider_http_error' ||
    row.type !== 5 || row.channel_id !== 418 || row.model_name !== model || row.quota !== 0 || row.request_id !== providerRequestId ||
    !String(row.content || '').includes(message) || !/status_code\s*=\s*409/.test(row.content) ||
    row.other?.request_path !== '/v1/videos' || row.other?.status_code !== 409 ||
    !row.other?.admin_info?.request_policy?.some(attempt => attempt.status === 409 && attempt.error_source === 'upstream')) return null
  return { proof, evidence: { path: evidencePath, name: path.basename(evidencePath), sha256: hashFile(evidencePath) } }
}

const parseProviderRejectionProof = ({ evidenceFiles, manifest, manifestPath, runId, actionId, candidateId, model, providerRequestId }) => {
  if (model !== 'grok-imagine-video-1.5' || evidenceFiles.length !== 1) return null
  try {
    const evidencePath = path.resolve(evidenceFiles[0])
    const stat = fs.lstatSync(evidencePath)
    if (stat.isSymbolicLink() || !stat.isFile()) return null
    const proof = JSON.parse(fs.readFileSync(evidencePath, 'utf8'))
    const row = proof.gatewayRow
    const rowTime = Number(row?.created_at) * 1000
    const executionTime = fs.statSync(manifestPath).mtimeMs
    const content = String(row?.content || '')
    if (proof.schemaVersion !== 1 || proof.runId !== runId || proof.actionId !== actionId || proof.candidateId !== candidateId ||
      proof.model !== model || proof.executionSha256 !== hashFile(manifestPath) || proof.providerRequestId !== providerRequestId ||
      !Number.isFinite(rowTime) || Math.abs(rowTime - executionTime) > 30_000 || row.type !== 5 || row.model_name !== model ||
      row.request_id !== providerRequestId || row.quota !== 0 || row.other?.request_path !== '/v1/videos' || row.other?.status_code !== 400 ||
      !/status_code\s*=\s*400/.test(content) || !content.includes('wxi_api_error') || !content.includes('grok-official') ||
      !content.includes('/v1/videos') || !row.other?.admin_info?.request_policy?.some(attempt => attempt.status === 400 && attempt.error_source === 'upstream')) return null
    return proof
  } catch (_) {
    return null
  }
}

const reconcileRejectedSubmit = ({ dataDir, runId, actionId, candidateId, model, httpStatus, upstreamCode, providerRequestId, evidenceFiles } = {}) => {
  const allowedLegacy400 = httpStatus === 400 && upstreamCode === 'wxi_api_error'
  const allowedMuse409 = httpStatus === 409 && upstreamCode === 'idempotency_key_conflict'
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(String(runId || '')) || !/^[a-z0-9][a-z0-9-]{0,79}$/.test(String(actionId || '')) ||
    !SAFE_CANDIDATE.test(String(candidateId || '')) || !SAFE_MODEL.test(String(model || '')) || !(allowedLegacy400 || allowedMuse409) ||
    !SAFE_PROVIDER_REQUEST.test(String(providerRequestId || '')) || !Array.isArray(evidenceFiles) || evidenceFiles.length === 0) {
    throw Object.assign(new Error('Rejected-submit reconciliation requires an exact, known provider rejection'), { code: 'video_recovery_invalid', retryable: false })
  }
  const root = fs.realpathSync.native(dataDir)
  const videoDir = path.join(root, 'runs', runId, 'candidates', actionId, candidateId, 'video')
  const manifestPath = path.join(videoDir, 'execution.json')
  const reconciliationPath = path.join(videoDir, 'submit-reconciliation.json')
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
  if (manifest.schemaVersion !== 1 || manifest.runId !== runId || manifest.actionId !== actionId || manifest.model !== model || manifest.state !== 'failed' ||
    !['submit', 'provider'].includes(manifest.failure?.stage) || manifest.failure?.code !== 'video_provider_http_error' || manifest.taskId ||
    manifest.dispatch?.candidateId !== candidateId) {
    throw Object.assign(new Error('Execution does not match a known failed submit without a task'), { code: 'video_recovery_invalid', retryable: false })
  }
  const receiptPath = path.join(videoDir, 'raw', `${actionId}.mp4.task.json`)
  const rawPath = path.join(videoDir, 'raw', `${actionId}.mp4`)
  if (fs.existsSync(receiptPath) || fs.existsSync(rawPath) || fs.existsSync(reconciliationPath)) {
    throw Object.assign(new Error('Submit reconciliation cannot replace a receipt, video, or prior decision'), { code: 'video_recovery_invalid', retryable: false })
  }
  const museConflict = allowedMuse409 ? parseMuseConflictProof({ evidenceFiles, manifest, manifestPath, runId, actionId, candidateId, model, providerRequestId }) : null
  if (allowedMuse409 && !museConflict) {
    throw Object.assign(new Error('Muse HTTP 409 evidence must match Host submit logs and the original channel #418 row'), { code: 'video_recovery_invalid', retryable: false })
  }
  const providerRejection = manifest.failure.stage === 'provider'
    ? parseProviderRejectionProof({ evidenceFiles, manifest, manifestPath, runId, actionId, candidateId, model, providerRequestId })
    : null
  if (manifest.failure.stage === 'provider' && !providerRejection) {
    throw Object.assign(new Error('Provider-stage rejection requires the exact timestamp-bound gateway HTTP 400 evidence'), { code: 'video_recovery_invalid', retryable: false })
  }
  const evidence = evidenceFiles.map(file => {
    const absolute = path.resolve(file)
    if (fs.lstatSync(absolute).isSymbolicLink() || !fs.lstatSync(absolute).isFile()) throw new Error('Reconciliation evidence must be a regular file')
    return { path: absolute, name: path.basename(absolute), sha256: hashFile(absolute) }
  })
  if (new Set(evidence.map(item => item.name)).size !== evidence.length) throw new Error('Reconciliation evidence names must be unique')
  if (!museConflict && !evidence.some(item => fs.readFileSync(item.path, 'utf8').includes(providerRequestId))) {
    throw Object.assign(new Error('Reconciliation evidence does not contain the provider request ID'), { code: 'video_recovery_invalid', retryable: false })
  }
  const record = {
    schemaVersion: allowedMuse409 ? 2 : providerRejection ? 3 : 1,
    decision: 'rejected-before-task',
    runId,
    actionId,
    candidateId,
    model,
    executionSha256: hashFile(manifestPath),
    failure: { stage: manifest.failure.stage, code: 'video_provider_http_error', httpStatus, upstreamCode, providerRequestId },
    evidence,
    ...(museConflict ? { museConflict: museConflict.proof } : {})
  }
  fs.writeFileSync(reconciliationPath, `${JSON.stringify(record, null, 2)}\n`, { encoding: 'utf8', flag: 'wx', mode: 0o600 })
  return record
}

const isReconciledRejectedSubmit = ({ record, manifest, candidateId, runId, actionId, executionHash, manifestPath }) =>
  [1, 2, 3].includes(record?.schemaVersion) && record.decision === 'rejected-before-task' && record.runId === runId && record.actionId === actionId &&
  record.candidateId === candidateId && record.model === manifest.model && record.executionSha256 === executionHash &&
  manifest.state === 'failed' && ['submit', 'provider'].includes(manifest.failure?.stage) && manifest.failure?.stage === record.failure?.stage && manifest.failure?.code === 'video_provider_http_error' && !manifest.taskId &&
  manifest.dispatch?.candidateId === candidateId && record.failure?.stage === manifest.failure.stage && record.failure?.code === manifest.failure.code &&
  ((record.failure?.httpStatus === 400 && record.failure?.upstreamCode === 'wxi_api_error' && record.schemaVersion === 1 && manifest.failure?.stage === 'submit') ||
    (record.failure?.httpStatus === 409 && record.failure?.upstreamCode === 'idempotency_key_conflict' && record.schemaVersion === 2 &&
      (() => { try { return Boolean(parseMuseConflictProof({ evidenceFiles: record.evidence.map(item => item.path), manifest, manifestPath, runId, actionId, candidateId, model: manifest.model, providerRequestId: record.failure.providerRequestId })) &&
        JSON.stringify(record.museConflict) === JSON.stringify(JSON.parse(fs.readFileSync(record.evidence[0].path, 'utf8'))) } catch (_) { return false } })()) ||
    (record.failure?.httpStatus === 400 && record.failure?.upstreamCode === 'wxi_api_error' && record.schemaVersion === 3 && manifest.failure?.stage === 'provider' &&
      Boolean(parseProviderRejectionProof({ evidenceFiles: record.evidence.map(item => item.path), manifest, manifestPath, runId, actionId, candidateId,
        model: manifest.model, providerRequestId: record.failure.providerRequestId })))) &&
  SAFE_PROVIDER_REQUEST.test(String(record.failure?.providerRequestId || '')) &&
  Array.isArray(record.evidence) && record.evidence.length > 0 && record.evidence.some(item => {
    if (!/^[A-Za-z0-9_.-]{1,180}$/.test(String(item?.name || '')) || path.basename(String(item?.path || '')) !== item.name || !/^[a-f0-9]{64}$/.test(String(item?.sha256 || ''))) return false
    try { return fs.lstatSync(item.path).isFile() && !fs.lstatSync(item.path).isSymbolicLink() && hashFile(item.path) === item.sha256 && fs.readFileSync(item.path, 'utf8').includes(record.failure.providerRequestId) } catch (_) { return false }
  })

// Candidate records are written after generation returns. This separate guard
// also sees accepted tasks whose command died before it could save a candidate.
// It performs no Provider calls or writes. Legacy local rejections require an
// explicit, hash-bound reconciliation after the raw video has been inspected.
const assertVideoDispatchesRecorded = ({ dataDir, runId, actionId } = {}) => {
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(String(runId || '')) || !/^[a-z0-9][a-z0-9-]{0,79}$/.test(String(actionId || ''))) {
    throw Object.assign(new Error('Invalid video recovery scope'), { code: 'video_recovery_invalid', retryable: false })
  }
  const root = fs.realpathSync.native(dataDir)
  const settledTerminalCandidateHashes = new Set()
  const relative = file => path.relative(root, file).split(path.sep).join('/')
  let context = {}
  const refuse = reason => {
    const identity = context.taskId ? ` ${context.taskId}` : ''
    throw Object.assign(new Error(`已有视频任务${identity}需要恢复核对，已停止新增生成：${reason}`), {
      code: 'video_recovery_required', retryable: false, ...context
    })
  }
  // Reject symlinked evidence, including a symlink in any ancestor. A dangling
  // link is occupied evidence too, never evidence of an absent task.
  const present = file => {
    try { fs.lstatSync(file); return true } catch (error) {
      if (error.code === 'ENOENT') return false
      refuse('无法读取保留证据')
    }
  }
  const checked = (file, directory = false) => {
    let real, stat
    try { real = fs.realpathSync.native(file); stat = fs.lstatSync(file) } catch (_) { refuse('保留证据缺失或不可读') }
    if (real !== file || !real.startsWith(`${root}${path.sep}`) || !(directory ? stat.isDirectory() : stat.isFile())) refuse('保留证据路径无效')
    return file
  }
  const readJson = file => {
    checked(file)
    try { return JSON.parse(fs.readFileSync(file, 'utf8')) } catch (_) { refuse('保留证据 JSON 损坏') }
  }
  const scope = path.join(root, 'runs', runId, 'candidates', actionId)
  if (!present(scope)) return settledTerminalCandidateHashes
  checked(scope, true)
  let archives
  const candidateRecords = candidateId => {
    const files = []
    const active = path.join(root, 'runs', runId, 'candidates', `action-${actionId}`, candidateId, 'candidate.json')
    if (present(active)) files.push(active)
    if (!archives) {
      archives = []
      const archiveRoot = path.join(root, 'runs', runId, 'candidate-archives', `action-${actionId}`)
      if (present(archiveRoot)) {
        checked(archiveRoot, true)
        for (const entry of fs.readdirSync(archiveRoot, { withFileTypes: true })) {
          // The archive store publishes only after its staging directory is
          // complete. A staging copy cannot authorize another paid dispatch.
          if (entry.name.includes('.tmp-')) continue
          if (!entry.isDirectory() && !entry.isSymbolicLink()) continue
          const revision = path.join(archiveRoot, entry.name)
          checked(revision, true)
          const marker = path.join(revision, 'archive.json')
          if (!present(marker)) continue
          const archive = readJson(marker)
          if (archive?.version !== 1 || archive.runId !== runId || archive.scope !== `action-${actionId}`) refuse('归档作用域不匹配')
          archives.push(revision)
        }
      }
    }
    for (const revision of archives) {
      const file = path.join(revision, candidateId, 'candidate.json')
      if (present(file)) files.push(file)
    }
    return files.map(file => ({ record: readJson(file), recordHash: hashFile(file), file }))
  }
  const artifactMatches = (candidate, role, expectedHash) => {
    if (!Array.isArray(candidate.artifacts)) return false
    const artifacts = candidate.artifacts.filter(artifact => artifact?.role === role)
    if (artifacts.length !== 1 || artifacts[0].sha256 !== expectedHash) return false
    const artifact = artifacts[0]
    if (typeof artifact.relativePath !== 'string' || artifact.relativePath.includes('\\') || !artifact.relativePath.startsWith(`runs/${runId}/`) || artifact.relativePath.split('/').some(part => !part || part === '.' || part === '..')) refuse('候选证据路径无效')
    return hashFile(checked(path.resolve(root, artifact.relativePath))) === expectedHash
  }
  const candidateIdentity = (record, candidateId) => {
    if (record?.version !== 1 || record.runId !== runId || record.scope !== `action-${actionId}` || record.candidate?.candidateId !== candidateId) refuse('候选记录标识不一致')
    return record.candidate
  }
  for (const entry of fs.readdirSync(scope, { withFileTypes: true })) {
    context = { candidateId: entry.name }
    const candidateDir = path.join(scope, entry.name)
    if (!entry.isDirectory() && !entry.isSymbolicLink()) continue
    checked(candidateDir, true)
    const videoDir = path.join(candidateDir, 'video')
    if (!present(videoDir)) continue
    checked(videoDir, true)
    const execution = path.join(videoDir, 'execution.json')
    const rawDir = path.join(videoDir, 'raw')
    if (present(rawDir)) checked(rawDir, true)
    const receipt = path.join(rawDir, `${actionId}.mp4.task.json`)
    const raw = path.join(rawDir, `${actionId}.mp4`)
    const reconciliationPath = path.join(videoDir, 'submit-reconciliation.json')
    const legacyReconciliationPath = path.join(videoDir, 'legacy-download-reconciliation.json')
    const hasExecution = present(execution), hasReceipt = present(receipt), hasRaw = present(raw), hasReconciliation = present(reconciliationPath)
    const hasLegacyReconciliation = present(legacyReconciliationPath)
    if (!hasExecution && !hasReceipt && !hasRaw && !hasReconciliation && !hasLegacyReconciliation) continue
    if (!SAFE_CANDIDATE.test(entry.name)) refuse('候选标识无效')
    context = { ...context, executionRelativePath: relative(execution), ...(hasReceipt ? { receiptRelativePath: relative(receipt) } : {}), recoveryStage: hasRaw ? 'downloaded-video' : hasReceipt ? 'accepted-task' : 'submission-unknown' }
    let receiptHash, receiptModel
    if (hasReceipt) {
      const accepted = readJson(receipt)
      if (accepted?.schemaVersion !== 1 || !SAFE_TASK.test(String(accepted.taskId || '')) || typeof accepted.model !== 'string' || !accepted.model) refuse('任务回执无效')
      context.taskId = accepted.taskId
      receiptModel = accepted.model
      receiptHash = hashFile(receipt)
    }
    const rawHash = hasRaw ? hashFile(checked(raw)) : undefined
    const records = candidateRecords(entry.name)
    if (!hasExecution) {
      const isLegacyLocalRejection = record => {
        const candidate = candidateIdentity(record, entry.name)
        const failures = candidate.technicalFailureCodes
        return candidate.model === 'muse-video' && ['openai-compatible', 'mango-api'].includes(candidate.provider) &&
          candidate.technicalEligible === false && !candidate.gate && candidate.evaluationState !== 'pending' &&
          Array.isArray(failures) && failures.length > 0 && failures.every(code => LEGACY_LOCAL_DOWNLOAD_FAILURES.has(code)) &&
          (!Array.isArray(candidate.failureCodes) || candidate.failureCodes.every(code => LEGACY_LOCAL_DOWNLOAD_FAILURES.has(code)))
      }
      const validLegacyProof = (proof, recordEntry) => proof?.schemaVersion === 1 && proof.decision === 'completed-local-rejection' &&
        proof.runId === runId && proof.actionId === actionId && proof.candidateId === entry.name && proof.model === recordEntry.record.candidate.model &&
        proof.candidateRecordRelativePath === relative(recordEntry.file) && proof.candidateRecordSha256 === recordEntry.recordHash &&
        proof.rawVideoRelativePath === relative(raw) && proof.rawVideoSha256 === rawHash &&
        JSON.stringify(proof.failureCodes) === JSON.stringify(recordEntry.record.candidate.technicalFailureCodes)

      if (hasLegacyReconciliation) {
        if (!hasRaw || hasReceipt || hasReconciliation) refuse('旧视频核销记录与素材或候选不匹配')
        const proof = readJson(legacyReconciliationPath)
        const recordRelative = proof.candidateRecordRelativePath
        if (typeof recordRelative !== 'string' || recordRelative.includes('\\') || !recordRelative.startsWith(`runs/${runId}/`) ||
          recordRelative.split('/').some(part => !part || part === '.' || part === '..')) refuse('旧视频核销候选路径无效')
        const recordFile = checked(path.resolve(root, recordRelative))
        const record = readJson(recordFile)
        if (!isLegacyLocalRejection(record) || !validLegacyProof(proof, { record, file: recordFile, recordHash: hashFile(recordFile) })) refuse('旧视频核销记录与素材或候选不匹配')
        continue
      }
      // Before execution manifests/receipts were introduced, completed legacy
      // candidates retained only the raw video. An explicit visual decision or
      // registered local technical rejection can settle the downloaded outcome;
      // both still require task identity and exact raw proof.
      const legacyAccounted = !hasReceipt && hasRaw && records.some(({ record }) => {
        const candidate = candidateIdentity(record, entry.name)
        return typeof candidate.model === 'string' && candidate.model && candidate.strategyId === `video-${candidate.model}` &&
          SAFE_TASK.test(String(candidate.requestId || '')) &&
          (['pass', 'repair', 'reject'].includes(candidate.gate?.outcome) ||
            (!candidate.gate && candidate.evaluationState !== 'pending' && candidate.technicalEligible === false &&
              Array.isArray(candidate.technicalFailureCodes) && candidate.technicalFailureCodes.length > 0 &&
              candidate.technicalFailureCodes.every(code => isVideoTechnicalFailure(code) || LEGACY_DOWNLOADED_QA_CODES.has(code)))) &&
          !(Array.isArray(candidate.technicalFailureCodes) && candidate.technicalFailureCodes.some(uncertainCode)) &&
          Array.isArray(candidate.artifacts) && !candidate.artifacts.some(artifact => ['video-execution-manifest', 'video-task-receipt'].includes(artifact?.role)) &&
          artifactMatches(candidate, 'raw-video', rawHash)
      })
      if (legacyAccounted) continue
      refuse('缺少原执行记录')
    }
    if (hasLegacyReconciliation) refuse('旧视频核销不能覆盖已有执行记录')
    const manifest = readJson(execution)
    if (manifest?.schemaVersion !== 1 || manifest.runId !== runId || manifest.actionId !== actionId || typeof manifest.model !== 'string' || !manifest.model) refuse('执行记录作用域无效')
    if (manifest.taskId && (!SAFE_TASK.test(String(manifest.taskId)) || (context.taskId && context.taskId !== manifest.taskId))) refuse('执行记录与任务号不一致')
    if (manifest.taskId) context.taskId = manifest.taskId
    if (hasReceipt && receiptModel !== manifest.model) refuse('执行记录与回执模型不一致')
    const manifestHash = hashFile(execution)
    if (hasReconciliation) {
      const reconciliation = readJson(reconciliationPath)
      if (!hasReceipt && !hasRaw && isReconciledRejectedSubmit({ record: reconciliation, manifest, candidateId: entry.name, runId, actionId, executionHash: manifestHash, manifestPath: execution })) continue
      refuse('提交拒绝核销记录与执行不匹配')
    }
    const accounted = records.some(({ record, recordHash }) => {
      const candidate = candidateIdentity(record, entry.name)
      if (candidate.model !== manifest.model || candidate.strategyId !== `video-${manifest.model}`) return false
      if (context.taskId && candidate.requestId !== context.taskId) return false
      // Persisting an abort as a generic failure does not prove the accepted
      // remote task failed. A known terminal rejection or retained video is
      // required even when the receipt itself is already in candidate.json.
      const downloadedHash = /^[a-f0-9]{64}$/.test(String(manifest.rawVideo?.sha256 || '')) ? manifest.rawVideo.sha256 : rawHash
      const recoveryProof = candidate.artifacts?.find(artifact => artifact.role === 'video-recovery-manifest')
      let recoveredTerminal = false
      let recoveredTerminalOutage = false
      let recoveredDownload = false
      if (recoveryProof && artifactMatches(candidate, 'video-recovery-manifest', recoveryProof.sha256)) {
        const recovery = readJson(path.resolve(root, recoveryProof.relativePath))
        const bound = recovery.runId === runId && recovery.actionId === actionId && recovery.model === manifest.model && recovery.taskId === context.taskId &&
          recovery.prompt?.sha256 === manifest.prompt?.sha256 && recovery.reference?.sha256 === manifest.reference?.sha256 && recovery.providerTaskSha256 === manifest.providerTaskSha256
        recoveredTerminal = bound && recovery.state === 'failed' && recovery.failure?.stage === 'poll' && recovery.failure.code === 'video_generation_failed'
        recoveredTerminalOutage = bound && terminalOutage(recovery)
        recoveredDownload = bound && /^[a-f0-9]{64}$/.test(String(recovery.rawVideo?.sha256 || '')) && artifactMatches(candidate, 'raw-video', recovery.rawVideo.sha256)
      }
      const settledOutage = terminalOutage(manifest) || recoveredTerminalOutage
      if (Array.isArray(candidate.technicalFailureCodes) && candidate.technicalFailureCodes.some(code => uncertainCode(code) && !(code === 'video_provider_unavailable' && settledOutage))) return false
      const knownOutcome = (manifest.state === 'failed' && manifest.failure?.stage === 'poll' && manifest.failure.code === 'video_generation_failed') ||
        recoveredTerminal ||
        settledOutage ||
        recoveredDownload ||
        (downloadedHash && artifactMatches(candidate, 'raw-video', downloadedHash)) ||
        // The gateway explicitly refused this POST before returning a task.
        // Require the retained manifest below; timeouts, 5xx and any remote
        // artifacts remain uncertain and cannot authorize another dispatch.
        (!context.taskId && !hasReceipt && !hasRaw && manifest.state === 'failed' && manifest.failure?.stage === 'submit' &&
          manifest.failure.code === 'video_provider_http_error' && manifest.failure.httpStatus === 400 && manifest.failure.upstreamCode === 'fail_to_fetch_task') ||
        (!context.taskId && !hasReceipt && manifest.state === 'failed' && ['provider', 'submit'].includes(manifest.failure?.stage) &&
          ['video_model_unsupported', 'video_missing_api_key', 'video_reference_contract_invalid', 'video_provider_unauthorized', 'video_provider_not_found', 'grok_video_provider_invalid', 'video_provider_capability_invalid'].includes(manifest.failure?.code))
      if (!knownOutcome) return false
      const retained = artifactMatches(candidate, 'video-execution-manifest', manifestHash) && (!hasReceipt || artifactMatches(candidate, 'video-task-receipt', receiptHash)) && (!hasRaw || artifactMatches(candidate, 'raw-video', rawHash))
      if (retained && settledOutage) settledTerminalCandidateHashes.add(recordHash)
      return retained
    })
    if (!accounted) refuse('原执行尚未完整保存为候选，请先核对原任务及素材')
  }
  return settledTerminalCandidateHashes
}

module.exports = { assertVideoDispatchesRecorded, reconcileRejectedSubmit }
