const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const { renameWithWindowsRetrySync } = require('./fs-utils')

const hashFile = target => crypto.createHash('sha256').update(fs.readFileSync(target)).digest('hex')
const safeTaskId = value => /^[a-zA-Z0-9_-]{1,256}$/.test(String(value || '')) ? String(value) : ''
const safeCode = value => String(value || 'video_processing_failed').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120)

const createVideoExecutionEvidence = ({ dataDir, relativeDir, request, providerTask, providerReference, promptVersion, processing, dispatch }) => {
  const root = path.resolve(dataDir)
  const directory = path.resolve(root, relativeDir)
  const relative = path.relative(root, directory)
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) throw new Error('Video evidence must remain inside the data directory')
  const manifestPath = path.join(directory, 'execution.json')
  const promptPath = path.join(directory, 'prompt.txt')
  const receiptPath = path.resolve(root, request.output.dataRelativeDir, `${request.output.fileName}.task.json`)
  const submissionProofPath = path.resolve(root, request.output.dataRelativeDir, `${request.output.fileName}.submission.json`)
  const receiptRelative = path.relative(root, receiptPath)
  if (!receiptRelative || receiptRelative.startsWith('..') || path.isAbsolute(receiptRelative)) throw new Error('Video task receipt escaped data directory')
  // An occupied evidence destination cannot cause another paid dispatch.
  if (fs.existsSync(manifestPath) || fs.existsSync(promptPath)) throw Object.assign(new Error('Video evidence already exists'), { code: 'video_output_conflict', retryable: false })
  fs.mkdirSync(directory, { recursive: true })
  fs.writeFileSync(promptPath, request.prompt, { encoding: 'utf8', flag: 'wx', mode: 0o600 })
  let rawVideoPath = ''
  let sidecarPath = ''
  const relativePath = target => path.relative(root, target).split(path.sep).join('/')
  const record = {
    schemaVersion: 1,
    state: 'prepared',
    runId: request.runId,
    actionId: providerTask.actionTask.actionId,
    model: request.model,
    providerTaskSha256: providerTask.requestHash,
    canonicalReference: providerTask.actionTask.reference,
    runtimeDurationMs: providerTask.actionTask.durationMs,
    providerSeconds: request.seconds,
    size: request.size,
    aspectRatio: request.request.aspect_ratio,
    resolution: request.request.resolution,
    prompt: { version: promptVersion, relativePath: relativePath(promptPath), sha256: hashFile(promptPath) },
    reference: { relativePath: providerReference.relativePath, sha256: providerReference.sha256 },
    processing,
    ...(dispatch ? { dispatch } : {}),
    // A successful task is not evidence of a zero-price generation.
    billing: { status: 'unknown' }
  }
  fs.writeFileSync(manifestPath, `${JSON.stringify(record, null, 2)}\n`, { encoding: 'utf8', flag: 'wx', mode: 0o600 })
  const update = ({ state, taskId, rawPath, failure, decoded, processed }) => {
    record.state = state
    const normalizedTaskId = safeTaskId(taskId)
    if (normalizedTaskId) record.taskId = normalizedTaskId
    if (rawPath) {
      const absolute = path.resolve(rawPath)
      const rawRelative = path.relative(root, absolute)
      if (!rawRelative || rawRelative.startsWith('..') || path.isAbsolute(rawRelative)) throw new Error('Raw video escaped data directory')
      const realRelative = path.relative(fs.realpathSync(root), fs.realpathSync(absolute))
      if (!realRelative || realRelative.startsWith('..') || path.isAbsolute(realRelative)) throw new Error('Raw video symlink escaped data directory')
      rawVideoPath = absolute
      record.rawVideo = { relativePath: relativePath(absolute), sha256: hashFile(absolute), byteLength: fs.statSync(absolute).size }
    }
    if (failure) record.failure = { stage: failure.stage, code: safeCode(failure.code),
      ...(failure.stage === 'submit' && Number.isInteger(failure.httpStatus) && failure.httpStatus >= 400 && failure.httpStatus <= 599 ? { httpStatus: failure.httpStatus } : {}),
      ...(failure.stage === 'submit' && typeof failure.upstreamCode === 'string' && /^[A-Za-z0-9_.:-]{1,120}$/.test(failure.upstreamCode) ? { upstreamCode: failure.upstreamCode } : {}),
      ...(failure.stage === 'submit' && typeof failure.providerRequestId === 'string' && /^[A-Za-z0-9_.:-]{1,160}$/.test(failure.providerRequestId) ? { providerRequestId: failure.providerRequestId } : {}),
      ...(failure.stage === 'poll' && ['failed', 'failure', 'canceled', 'cancelled', 'error'].includes(failure.providerTaskStatus) ? { providerTaskStatus: failure.providerTaskStatus } : {}) }
    if (decoded) record.decoded = {
      sourceFrameCount: decoded.sourceFrameCount,
      sourceIndexes: Array.isArray(decoded.sourceIndexes) ? decoded.sourceIndexes : []
    }
    if (processed) {
      const selection = Array.isArray(processed.selectedSourceIndexes) ? processed.selectedSourceIndexes : []
      record.processed = {
        frameCount: processed.frameCount,
        selectedDecodedIndexes: selection,
        sourceIndexes: selection.map(index => record.decoded?.sourceIndexes?.[index]).filter(Number.isInteger)
      }
      if (processed.sidecarPath) {
        const candidateSidecar = path.resolve(processed.sidecarPath)
        const sidecarRelative = path.relative(root, candidateSidecar)
        if (!sidecarRelative || sidecarRelative.startsWith('..') || path.isAbsolute(sidecarRelative)) throw new Error('Video sidecar escaped data directory')
        sidecarPath = candidateSidecar
      }
    }
    const temporaryPath = `${manifestPath}.tmp`
    fs.writeFileSync(temporaryPath, `${JSON.stringify(record, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
    renameWithWindowsRetrySync(temporaryPath, manifestPath)
  }
  const snapshot = () => ({
    promptRelativePath: relativePath(promptPath),
    rawVideoPath,
    artifacts: [
      { role: 'video-execution-manifest', path: manifestPath },
      { role: 'video-prompt', path: promptPath },
      { role: 'video-first-frame', path: path.resolve(root, providerReference.relativePath) },
      ...(fs.existsSync(receiptPath) ? [{ role: 'video-task-receipt', path: receiptPath }] : []),
      ...(fs.existsSync(submissionProofPath) ? [{ role: 'video-submission-proof', path: submissionProofPath }] : []),
      ...(sidecarPath ? [{ role: 'video-sidecar', path: sidecarPath }] : []),
      ...(rawVideoPath ? [{ role: 'raw-video', path: rawVideoPath }] : [])
    ].map(artifact => ({ ...artifact, sha256: hashFile(artifact.path) }))
  })
  return { update, snapshot }
}

const attachVideoFailureEvidence = (error, { taskId, evidence }) => {
  // Preserve user-supplied primitive abort reasons.
  if (!error || typeof error !== 'object') return error
  const normalizedTaskId = safeTaskId(taskId || error.taskId)
  if (normalizedTaskId) error.taskId = normalizedTaskId
  error.retryable = false
  error.videoCandidateEvidence = evidence.snapshot()
  return error
}

module.exports = { attachVideoFailureEvidence, createVideoExecutionEvidence }
