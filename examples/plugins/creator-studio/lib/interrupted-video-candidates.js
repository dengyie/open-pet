const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const sharp = require('./sharp-compat')
const { processFrameSequence } = require('./video-matte-pipeline')
const { createMotionDriver } = require('./motion-driver-registry')
const { VIDEO_MOTION_POLICY } = require('./video-motion-contract')
const { createVideoCandidateArtifacts } = require('./video-action-runner')
const { createSpriteImageDescriptors } = require('./sprite-image-descriptor')
const { extractVideoFrames } = require('./video-decoder')
const { archiveCandidateRevision, writeCandidateRecord } = require('./sprite-candidate-store')
const { assertVideoDispatchesRecorded } = require('./video-dispatch-recovery')

const VIDEO_MATTE_PROCESSOR_MIGRATIONS = Object.freeze({
  idle: [12, 13], waving: [12, 13], failed: [12, 13], running: [26, 27],
  review: [19, 20], waiting: [13, 14], jumping: [17, 18],
  'running-right': [18, 19], 'running-left': [18, 19]
})

const fileHash = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
const invalidRecovery = reason => Object.assign(new Error(`Retained video recovery refused: ${reason}`), { code: 'video_recovery_invalid', retryable: false })
const batchId = id => /^(video-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})-\d+$/i.exec(String(id || ''))?.[1]
const interrupted = candidate => candidate?.gate?.outcome === 'cannot-evaluate' && candidate.gate.failures?.includes('candidate-evaluation-failed')
const uncertainOutcome = candidate => candidate?.technicalFailureCodes?.some(code => [
  'video_generation_outcome_unknown', 'video_provider_timeout', 'video_provider_network_error',
  'video_provider_retryable_http', 'video_provider_rate_limited', 'video_provider_unavailable'
].includes(code))
const recoverable = candidate => Boolean(candidate?.artifacts?.some(artifact => artifact.role === 'raw-video')) || interrupted(candidate) || candidate?.evaluationState === 'pending' || (
  candidate?.evaluationState === 'completed' && candidate.technicalEligible === true &&
  candidate.recommended === true && candidate.qa?.ok === true && candidate.gate?.ok === true
)

// Ordinary recovery requires an explicit pending stage, interrupted evaluator,
// or passed result whose checkpoint publication may have been interrupted. The explicit matte
// migration also permits a completed active batch, redecoding its raw videos
// and discarding every old decision. An isolated repair may recover only the
// unique initial archive belonging to its verified original batch UUID.
const restoreVideoActionCandidates = async ({ dataDir, runId, action, canonical, matteReference = canonical, bindings, model, provider, characterClass = 'grounded-compact-character', scaleProfile = {}, migrate = false, decode = extractVideoFrames } = {}) => {
  const actionId = String(action?.actionId || '')
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(String(runId || '')) || !/^[a-z0-9][a-z0-9-]{0,79}$/.test(actionId)) throw invalidRecovery('invalid scope')
  const root = fs.realpathSync.native(dataDir)
  const scope = path.join(root, 'runs', runId, 'candidates', `action-${actionId}`)
  if (!fs.existsSync(scope)) return []
  if (!fs.realpathSync.native(scope).startsWith(`${root}${path.sep}`)) throw invalidRecovery('scope escaped data directory')
  const resolveFile = (relativePath, hash) => {
    if (typeof relativePath !== 'string' || relativePath.includes('\\') || !relativePath.startsWith(`runs/${runId}/`) || relativePath.split('/').some(part => !part || part === '.' || part === '..')) throw invalidRecovery('invalid artifact path')
    const absolute = path.resolve(root, relativePath)
    let real
    try { real = fs.realpathSync.native(absolute) } catch (_) { throw invalidRecovery('artifact missing') }
    if (!real.startsWith(`${root}${path.sep}`) || !fs.statSync(real).isFile() || !/^[a-f0-9]{64}$/.test(String(hash || '')) || fileHash(real) !== hash) throw invalidRecovery('artifact hash or path mismatch')
    return real
  }
  const readRecords = sourceScope => fs.readdirSync(sourceScope, { withFileTypes: true }).filter(entry => entry.isDirectory() && !entry.isSymbolicLink()).map(entry => {
    const file = path.join(sourceScope, entry.name, 'candidate.json')
    try {
      if (!fs.realpathSync.native(file).startsWith(`${sourceScope}${path.sep}`)) throw invalidRecovery('candidate record escaped scope')
      const record = JSON.parse(fs.readFileSync(file, 'utf8'))
      if (batchId(entry.name) && record?.candidate?.candidateId !== entry.name) throw invalidRecovery('retained video record identity mismatch')
      return { record, name: entry.name, file }
    } catch (error) {
      if (error.code === 'video_recovery_invalid') throw error
      if (batchId(entry.name)) throw invalidRecovery('retained video record unreadable')
      return { name: entry.name, file }
    }
  })
  let records = readRecords(scope)
  const migration = VIDEO_MATTE_PROCESSOR_MIGRATIONS[actionId]
  let sourceArchive = false
  // Pose preparation can fail before the video provider is ever called. Such
  // a current-bound record is an audit marker, not an old video processor
  // output. It is safe to ignore only when every binding and identity field is
  // still current and the record contains no paid-task or media evidence.
  if (migrate && records.length === 1 && records[0].record?.candidate?.attemptKind === 'repair') {
    const active = records[0].record.candidate
    const preVideoFailure = ['video_start_frame_rejected', 'action_peak_frame_rejected'].some(code => (
      active.technicalFailureCodes?.includes(code) || active.failureCodes?.includes(code)
    ))
    if (preVideoFailure) {
      const attempts = Array.isArray(active.modelAttempts) ? active.modelAttempts : []
      const attributedModel = String(attempts.at(-1)?.model || '')
      const paidEvidence = active.requestId || active.taskId || active.rawPath || active.rawVideoPath || active.sha256 ||
        (Array.isArray(active.artifacts) && active.artifacts.length) || active.executionEvidence || active.videoTemporalQuality
      if (!migration || active.provider !== provider || active.strategyId !== `video-${model}` ||
        active.model !== attributedModel || !attributedModel || active.model === model || paidEvidence ||
        active.dispatchIndex < 1 || !active.candidateId.endsWith(`-${active.dispatchIndex}`)) {
        throw invalidRecovery('invalid current-bound pre-video pose failure')
      }
      for (const key of ['planHash', 'canonicalHash', 'profileHash', 'processorVersion', 'qualityProfileHash']) {
        if (active.bindings?.[key] !== bindings?.[key]) throw invalidRecovery(`stale pre-video ${key}`)
      }
      return []
    }
  }
  // A repair was dispatched only after its initial batch was archived. Recover
  // that exact batch, never a different character attempt or an older UUID.
  if (migrate && records.length === 1 && records[0].record?.candidate?.attemptKind === 'repair') {
    const active = records[0].record.candidate
    if (!migration || bindings?.processorVersion !== migration[1] || active.model !== model) throw invalidRecovery('unsupported repair migration')
    if (active.bindings?.processorVersion === migration[1] &&
      (!active.originCandidateId || active.evaluationState === 'completed')) return []
    if (active.bindings?.processorVersion !== (active.originCandidateId ? migration[1] : migration[0])) throw invalidRecovery('unsupported repair source processor')
    for (const key of ['planHash', 'canonicalHash', 'profileHash', 'qualityProfileHash']) {
      if (active.bindings?.[key] !== bindings?.[key]) throw invalidRecovery(`stale repair ${key}`)
    }
    let origin = active
    if (active.originCandidateId) {
      const sources = (active.artifacts || []).filter(artifact => artifact.role === 'reprocess-source-candidate')
      if (sources.length !== 1) throw invalidRecovery('missing repair origin evidence')
      for (const artifact of active.artifacts || []) resolveFile(artifact.relativePath, artifact.sha256)
      origin = JSON.parse(fs.readFileSync(resolveFile(sources[0].relativePath, sources[0].sha256), 'utf8')).candidate
      if (origin?.candidateId !== active.originCandidateId || origin.attemptKind !== 'repair' || origin.bindings?.processorVersion !== migration[0]) throw invalidRecovery('repair origin mismatch')
    }
    const originalBatch = batchId(origin.candidateId)
    if (!originalBatch) throw invalidRecovery('invalid original repair batch')
    const archivesRoot = path.join(root, 'runs', runId, 'candidate-archives', `action-${actionId}`)
    const matches = []
    if (fs.existsSync(archivesRoot)) {
      if (!fs.realpathSync.native(archivesRoot).startsWith(`${root}${path.sep}`)) throw invalidRecovery('archive root escaped data directory')
      for (const revision of fs.readdirSync(archivesRoot, { withFileTypes: true })) {
        if (!revision.isDirectory() || revision.isSymbolicLink()) continue
        const revisionRoot = path.join(archivesRoot, revision.name)
        const sameBatchNames = fs.readdirSync(revisionRoot, { withFileTypes: true }).filter(entry => entry.isDirectory() && !entry.isSymbolicLink() && batchId(entry.name) === originalBatch)
        if (!sameBatchNames.some(entry => entry.name === `${originalBatch}-1`) || !sameBatchNames.some(entry => entry.name === `${originalBatch}-2`)) continue
        const batchRecords = readRecords(revisionRoot).filter(entry => batchId(entry.name) === originalBatch && entry.record?.candidate?.attemptKind !== 'repair')
        if (batchRecords.length) matches.push(batchRecords)
      }
    }
    if (matches.length > 1) throw invalidRecovery('ambiguous original initial batch archive')
    if (matches.length === 1) {
      records = matches[0]
      sourceArchive = true
    } else if (active.originCandidateId) {
      // Older repair chains may retain only the exact paid repair candidate,
      // not its original batch. Reprocess that hash-verified source alone;
      // downstream artifact and video receipt validation still applies.
      const hasVideo = origin.attemptKind === 'repair' && (origin.artifacts || []).some(artifact => artifact.role === 'raw-video')
      if (!hasVideo) throw invalidRecovery('original initial batch archive missing; paid regeneration disabled')
      const sourceArtifact = (active.artifacts || []).find(artifact => artifact.role === 'reprocess-source-candidate')
      if (!sourceArtifact) throw invalidRecovery('missing repair origin evidence')
      records = [{ record: { version: 1, runId, scope: `action-${actionId}`, candidate: origin }, name: origin.candidateId,
        file: resolveFile(sourceArtifact.relativePath, sourceArtifact.sha256) }]
      sourceArchive = true
    }
  }
  let settledTerminalCandidateHashes
  const assertProviderOutcome = entry => {
    // Use the same hash-bound execution/receipt/recovery proof as dispatch.
    // An outage code alone cannot distinguish a failed task from a lost read.
    try {
      settledTerminalCandidateHashes ||= assertVideoDispatchesRecorded({ dataDir: root, runId, actionId })
      const candidate = entry.record?.candidate
      if (!settledTerminalCandidateHashes.has(fileHash(entry.file)) ||
        candidate.technicalFailureCodes.some(code => code !== 'video_provider_unavailable' && uncertainOutcome({ technicalFailureCodes: [code] }))) {
        throw invalidRecovery('unresolved provider outcome')
      }
    }
    catch (_) { throw invalidRecovery('unresolved provider outcome') }
  }
  if (!migrate) for (const entry of records) if (uncertainOutcome(entry.record?.candidate)) assertProviderOutcome(entry)
  const markers = records.filter(entry => {
    const candidate = entry.record?.candidate
    if (!batchId(candidate?.candidateId) || (migrate ? false : !recoverable(candidate))) return false
    return canonical?.sha256 !== bindings?.canonicalHash || candidate.bindings?.canonicalHash === bindings?.canonicalHash
  })
  if (!markers.length) return []
  if (migrate) {
    if (!migration || bindings?.processorVersion !== migration[1]) throw invalidRecovery('unsupported processor migration')
    if (markers.every(entry => entry.record.candidate.bindings?.processorVersion === bindings.processorVersion)) return []
    if (new Set(markers.map(entry => batchId(entry.record.candidate.candidateId))).size !== 1) throw invalidRecovery('ambiguous retained video batch')
  } else if (new Set(markers.map(entry => batchId(entry.record.candidate.candidateId))).size !== 1) throw invalidRecovery('ambiguous interrupted batch')
  const batch = batchId(markers[0].record.candidate.candidateId)
  if (!batch) throw invalidRecovery('invalid batch identity')
  const selected = records.filter(entry => batchId(entry.name) === batch)
  const candidates = selected.map(entry => {
    const record = entry.record
    const candidate = record?.candidate
    if (record?.version !== 1 || record.runId !== runId || record.scope !== `action-${actionId}` || candidate?.candidateId !== entry.name) throw invalidRecovery('candidate record mismatch')
    if (candidate.model !== model || candidate.provider !== provider || candidate.strategyId !== `video-${model}`) throw invalidRecovery('provider or model changed')
    for (const key of ['planHash', 'canonicalHash', 'profileHash', 'processorVersion', 'qualityProfileHash']) {
      const expected = migrate && key === 'processorVersion' ? migration[0] : bindings?.[key]
      if (candidate.bindings?.[key] !== expected) throw invalidRecovery(`stale ${key}`)
    }
    if (!Number.isInteger(candidate.dispatchIndex) || candidate.dispatchIndex < 1 || !candidate.candidateId.endsWith(`-${candidate.dispatchIndex}`)) throw invalidRecovery('dispatch identity mismatch')
    const failedDispatch = !migrate && candidate.technicalEligible === false && !candidate.descriptors && !candidate.sha256 && candidate.technicalFailureCodes?.length > 0
    if (!failedDispatch && (!Array.isArray(candidate.artifacts) || !candidate.artifacts.length)) throw invalidRecovery('missing artifacts')
    const artifacts = (candidate.artifacts || []).map(artifact => ({ role: artifact.role, path: resolveFile(artifact.relativePath, artifact.sha256), sha256: artifact.sha256 }))
    if (failedDispatch) {
      // An uncertain accepted task must be reconciled before buying a replacement.
      if (uncertainOutcome(candidate)) assertProviderOutcome(entry)
      return { source: candidate, artifacts, failedDispatch: true }
    }
    const byRole = role => {
      const matches = artifacts.filter(artifact => artifact.role === role)
      if (matches.length !== 1) throw invalidRecovery(`missing or ambiguous ${role}`)
      return matches[0]
    }
    const raw = byRole('raw-sheet'), video = byRole('raw-video'), reference = byRole('video-first-frame')
    const execution = artifacts.find(artifact => artifact.role === 'video-execution-manifest')
    const matteReferences = artifacts.filter(artifact => artifact.role === 'matte-reference')
    if (matteReferences.length > 1) throw invalidRecovery('ambiguous matte reference')
    let backgroundColor = '#12ff4d', motionPolicy
    if (execution) {
      const record = JSON.parse(fs.readFileSync(execution.path, 'utf8'))
      motionPolicy = record.processing?.motionPolicy
      if (/^#[0-9a-f]{6}$/i.test(String(record.processing?.backgroundColor || ''))) backgroundColor = record.processing.backgroundColor
    }
    if (raw.sha256 !== candidate.sha256) throw invalidRecovery('raw sheet binding mismatch')
    const review = artifacts.filter(artifact => /^review-frame-\d+$/.test(artifact.role))
    if (review.length !== action.frameCount) throw invalidRecovery('incomplete review frames')
    const frames = Array.from({ length: action.frameCount }, (_, index) => ({ ...byRole(`review-frame-${index + 1}`), index }))
    return { source: candidate, artifacts, frames, raw, video, reference, execution, matteReference: matteReferences[0], backgroundColor, motionPolicy, recordFile: entry.file }
  }).sort((a, b) => a.source.dispatchIndex - b.source.dispatchIndex)
  const repairBatch = candidates.length === 1 && candidates[0].source.attemptKind === 'repair'
  const initialCount = candidates.filter(entry => entry.source.attemptKind === 'initial').length
  if (!repairBatch && ((migrate ? initialCount !== 2 : initialCount < 1 || initialCount > 2) || candidates.length > 3 || candidates.some(entry => !['initial', 'duplicate-replacement'].includes(entry.source.attemptKind)))) throw invalidRecovery('incomplete initial batch')
  if (!repairBatch && candidates.some((entry, index) => entry.source.dispatchIndex !== index + 1 || entry.source.attemptKind !== (index < 2 ? 'initial' : 'duplicate-replacement'))) throw invalidRecovery('initial dispatch sequence mismatch')
  if (new Set(candidates.map(entry => entry.source.dispatchIndex)).size !== candidates.length) throw invalidRecovery('duplicate dispatch')
  // Validate the canonical independently from its metadata and the provider
  // first-frame reference; both establish the identity binding of this retry.
  resolveFile(canonical?.relativePath, canonical?.sha256)
  if (canonical.sha256 !== bindings?.canonicalHash) throw invalidRecovery('canonical binding mismatch')
  const fallbackMatteReferencePath = migrate && candidates.some(entry => !entry.failedDispatch && !entry.matteReference)
    ? resolveFile(matteReference?.relativePath, matteReference?.sha256) : null
  const driver = createMotionDriver({ actionId })
  const result = []
  const migratedBatchId = `video-${crypto.randomUUID()}`
  for (const entry of candidates) {
    const candidate = entry.source
    const { execution, backgroundColor, motionPolicy } = entry
    const fixedAnchor = motionPolicy === VIDEO_MOTION_POLICY
    const matteReferencePath = entry.matteReference?.path || fallbackMatteReferencePath
    const matteReferenceHash = entry.matteReference?.sha256 || matteReference?.sha256
    if (entry.failedDispatch) {
      result.push({ ...candidate, artifacts: entry.artifacts })
      continue
    }
    const candidateId = migrate ? `${migratedBatchId}-${candidate.dispatchIndex}` : candidate.candidateId
    const recoveryRoot = path.join(root, 'runs', runId, 'candidates', actionId, candidateId, `evaluation-resume-${crypto.randomUUID()}`)
    let measured
    if (migrate) {
      const decoded = await decode({ videoPath: entry.video.path, outputDir: path.relative(root, path.join(recoveryRoot, 'decoded')).split(path.sep).join('/'), dataDir: root, fps: driver.fps, maxFrames: actionId === 'jumping' && !fixedAnchor ? 40 : driver.frameCount, minFrames: driver.frameCount, loop: actionId === 'running-right' })
      measured = await processFrameSequence({ framePaths: decoded.framePaths, outputDir: path.join(recoveryRoot, 'matte'), canvasWidth: 512, canvasHeight: 512, fps: driver.fps, backgroundColor, referenceInput: matteReferencePath, anchorPolicy: action.anchorPolicy, targetStandingHeightRatio: (Number(scaleProfile.runtimeStandingHeightPx) || 92) / (Number(scaleProfile.runtimeCell?.height) || 128), preserveSourceCoordinates: fixedAnchor, selectJumpPhases: actionId === 'jumping' && !fixedAnchor })
    } else {
      const metadata = await sharp(entry.frames[0].path).metadata()
      measured = await processFrameSequence({ framePaths: entry.frames.map(frame => frame.path), outputDir: path.join(recoveryRoot, 'measure'), canvasWidth: metadata.width, canvasHeight: metadata.height, fps: driver.fps, backgroundMode: 'source-alpha', anchorPolicy: action.anchorPolicy, preserveSourceCoordinates: true })
    }
    // Review frames already contain final normalization and jump travel. Use
    // their original pixels, never the second normalization's output frames.
    const processed = await createVideoCandidateArtifacts({ processed: migrate ? measured : { ...measured, normalizedFrames: entry.frames, normalizedFrameMetrics: measured.frameMetrics }, outputDir: path.join(recoveryRoot, 'processed'), layout: action.layout, expectedFrameCount: action.frameCount, characterClass })
    const artifacts = migrate ? [entry.video, entry.reference, ...(execution ? [execution] : []),
      { role: 'matte-reference', path: matteReferencePath, sha256: matteReferenceHash },
      { role: 'raw-sheet', ...processed.rawSheet }, { role: 'processed-sheet', ...processed.processedSheet },
      { role: 'contact-sheet', ...processed.contactSheet }, { role: 'gif', ...processed.gif },
      ...processed.reviewFrames.map(frame => ({ role: `review-frame-${frame.index + 1}`, path: frame.path, sha256: frame.sha256 }))] : entry.artifacts
    result.push({ candidateId, evaluationState: 'pending', ...(migrate ? { originCandidateId: candidate.candidateId, sourceProcessorVersion: migration[0] } : candidate.originCandidateId ? { originCandidateId: candidate.originCandidateId, sourceProcessorVersion: candidate.sourceProcessorVersion } : {}), attemptKind: candidate.attemptKind, dispatchIndex: candidate.dispatchIndex, strategyId: candidate.strategyId, provider: candidate.provider, model: candidate.model, requestId: candidate.requestId, traceContext: { ...candidate.traceContext, candidateId }, rawPath: migrate ? processed.rawSheet.path : entry.raw.path, rawVideoPath: entry.video.path, sha256: migrate ? processed.rawSheet.sha256 : entry.raw.sha256, artifacts, descriptors: await createSpriteImageDescriptors({ imagePath: processed.processedSheet.path }), actionPolicy: { anchorPolicy: action.anchorPolicy }, outputDir: path.join(recoveryRoot, 'processed'), processed, videoReview: { policy: 'video-direct-use-v1', outcome: 'not-evaluated' } })
  }
  if (migrate) {
    const archive = archiveCandidateRevision({ dataDir: root, runId, scope: `action-${actionId}`, reason: `video-matte-processor-${migration[0]}-to-${migration[1]}` })
    for (const candidate of result) {
      const sourceRecord = sourceArchive ? candidates.find(entry => entry.source.candidateId === candidate.originCandidateId).recordFile : path.join(root, archive, candidate.originCandidateId, 'candidate.json')
      candidate.artifacts.push({ role: 'reprocess-source-candidate', path: sourceRecord, sha256: fileHash(sourceRecord) })
      const record = writeCandidateRecord({ dataDir: root, runId, scope: `action-${actionId}`, candidate: { ...candidate, bindings } })
      candidate.candidateRecordRelativePath = record.relativePath
    }
  }
  return result
}

const loadInterruptedVideoActionCandidates = options => restoreVideoActionCandidates(options)
const loadReprocessableVideoActionCandidates = options => restoreVideoActionCandidates({ ...options, migrate: true })

module.exports = { loadInterruptedVideoActionCandidates, loadReprocessableVideoActionCandidates, VIDEO_MATTE_PROCESSOR_MIGRATIONS }
