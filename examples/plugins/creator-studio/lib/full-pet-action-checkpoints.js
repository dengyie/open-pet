const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const { normalizeRigProvenance } = require('./canonical-support-rig')
const { isPathInsideRoot, renameWithWindowsRetrySync } = require('./fs-utils')

const CHECKPOINT_VERSION = 1
const RUNNING_PAIR_ATLAS_FAILURE = 'running_pair_atlas_qa_failed'
const SAFE_REQUEST_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9:_-]{0,127}$/

const checkpointPath = ({ dataDir, runId }) => path.join(dataDir, 'runs', runId, 'full-pet-action-checkpoints.json')

const readJson = (filePath, fallback) => {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'))
  } catch (error) {
    if (error?.code === 'ENOENT') return fallback
    throw error
  }
}

const ensureDataRelativePath = (dataDir, filePath) => {
  const root = path.resolve(dataDir)
  const absolute = path.resolve(root, filePath)
  if (!isPathInsideRoot(root, absolute)) {
    throw new Error(`Action checkpoint frame path escapes Creator Studio data directory: ${filePath}`)
  }
  const realRoot = fs.realpathSync.native(root)
  const realFile = fs.realpathSync.native(absolute)
  if (!isPathInsideRoot(realRoot, realFile)) {
    throw new Error(`Action checkpoint frame symlink escapes Creator Studio data directory: ${filePath}`)
  }
  const relative = path.relative(root, absolute)
  return { absolute, relative: relative.split(path.sep).join('/') }
}

const sha256File = (filePath) => crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex')
const normalizeRequestIds = (value) => Array.isArray(value)
  ? [...new Set(value.map((entry) => String(entry || '').trim()).filter((entry) => SAFE_REQUEST_ID_PATTERN.test(entry)))].slice(0, 16)
  : []

const normalizeResult = ({ dataDir, result }) => {
  const normalized = {
    actionId: result.actionId,
    ok: result.ok === true,
    ...(typeof result.selectedCandidateId === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/.test(result.selectedCandidateId)
      ? { selectedCandidateId: result.selectedCandidateId } : {}),
    outputCount: Number(result.outputCount || 0),
    ...(Array.isArray(result.requestIds) ? { requestIds: normalizeRequestIds(result.requestIds) } : {}),
    ...(result.model ? { model: result.model } : {}),
    ...(Array.isArray(result.modelAttempts) ? { modelAttempts: result.modelAttempts } : {}),
    ...(Array.isArray(result.failureConditions) ? { failureConditions: result.failureConditions } : {}),
    ...(Array.isArray(result.warningConditions) ? { warningConditions: result.warningConditions.map(String).slice(0, 16) } : {}),
    ...(result.diversityStatus === 'degraded' || result.diversityStatus === 'sufficient' ? { diversityStatus: result.diversityStatus } : {}),
    ...(result.distinctCandidateCount == null ? {} : { distinctCandidateCount: Math.max(0, Number(result.distinctCandidateCount) || 0) }),
    ...(result.evaluatedCandidateCount == null ? {} : { evaluatedCandidateCount: Math.max(0, Number(result.evaluatedCandidateCount) || 0) }),
    ...(Array.isArray(result.generationStages) ? { generationStages: result.generationStages } : {}),
    ...(Array.isArray(result.keyframes) ? { keyframes: result.keyframes } : {}),
    ...(result.quality ? { quality: String(result.quality) } : {}),
    ...(result.error ? { error: result.error } : {})
  }
  if (result.bindings && typeof result.bindings === 'object') {
    normalized.bindings = {
      planHash: String(result.bindings.planHash || ''),
      canonicalHash: String(result.bindings.canonicalHash || ''),
      profileHash: String(result.bindings.profileHash || ''),
      processorVersion: Number(result.bindings.processorVersion),
      qualityProfileHash: String(result.bindings.qualityProfileHash || '')
    }
  }
  if (!result.row || !Array.isArray(result.row.frames)) return normalized

  normalized.row = {
    ...result.row,
    ...(result.row.provenance ? { provenance: normalizeRigProvenance(result.row.provenance) } : {}),
    frames: result.row.frames.map((frame) => {
      const resolved = ensureDataRelativePath(dataDir, frame.path)
      if (!fs.statSync(resolved.absolute).isFile()) throw new Error(`Action checkpoint frame is not a file: ${frame.path}`)
      const { path: _unsafeAbsolutePath, ...safeFrame } = frame
      return {
        ...safeFrame,
        relativePath: resolved.relative,
        sha256: sha256File(resolved.absolute)
      }
    })
  }
  return normalized
}

const readActionCheckpoints = ({ dataDir, runId }) => readJson(checkpointPath({ dataDir, runId }), {
  version: CHECKPOINT_VERSION,
  runId,
  actions: {},
  invalidations: []
})

const writeCheckpointFile = ({ dataDir, runId, checkpoints, now = () => new Date().toISOString() }) => {
  const filePath = checkpointPath({ dataDir, runId })
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  const next = {
    ...checkpoints,
    version: CHECKPOINT_VERSION,
    runId,
    updatedAt: now(),
    actions: checkpoints.actions || {},
    invalidations: Array.isArray(checkpoints.invalidations)
      ? checkpoints.invalidations.slice(-100)
      : []
  }
  const nonce = crypto.randomBytes(6).toString('hex')
  const temporaryPath = `${filePath}.tmp-${process.pid}-${nonce}`
  fs.writeFileSync(temporaryPath, `${JSON.stringify(next, null, 2)}\n`)
  renameWithWindowsRetrySync(temporaryPath, filePath)
  return next
}

const writeActionCheckpoints = ({ dataDir, runId, results, now = () => new Date().toISOString() }) => {
  if (!Array.isArray(results) || results.length === 0) throw new Error('Action checkpoint batch requires results')
  const actionIds = results.map(result => result?.actionId)
  if (actionIds.some(id => typeof id !== 'string' || !/^[a-z][a-z-]{0,63}$/.test(id))) throw new Error('Action checkpoint batch has an invalid action id')
  if (new Set(actionIds).size !== actionIds.length) throw new Error('Action checkpoint batch has duplicate actions')
  const updatedAt = now()
  // Resolve and hash every row before touching the durable checkpoint file.
  const prepared = results.map(result => ({ ...normalizeResult({ dataDir, result }), updatedAt }))
  const checkpoints = readActionCheckpoints({ dataDir, runId })
  checkpoints.actions = checkpoints.actions || {}
  for (const result of prepared) checkpoints.actions[result.actionId] = result
  return writeCheckpointFile({ dataDir, runId, checkpoints, now: () => updatedAt }).actions
}

const writeActionCheckpoint = ({ dataDir, runId, result, now }) => (
  writeActionCheckpoints({ dataDir, runId, results: [result], now })[result.actionId]
)
const normalizeInvalidationReason = (value, fallback) => (
  String(value || '').trim().slice(0, 160) || fallback
)

const invalidateActionCheckpoint = ({
  dataDir,
  runId,
  actionId,
  reason = 'manual-repair',
  now = () => new Date().toISOString()
}) => {
  const normalizedActionId = String(actionId || '').trim()
  if (!normalizedActionId) throw new Error('Action checkpoint invalidation requires an actionId')
  const checkpoints = readActionCheckpoints({ dataDir, runId })
  checkpoints.actions = checkpoints.actions || {}
  delete checkpoints.actions[normalizedActionId]
  checkpoints.invalidations = Array.isArray(checkpoints.invalidations) ? checkpoints.invalidations : []
  checkpoints.invalidations.push({
    scope: 'action',
    actionIds: [normalizedActionId],
    reason: normalizeInvalidationReason(reason, 'manual-repair'),
    invalidatedAt: now()
  })
  return writeCheckpointFile({ dataDir, runId, checkpoints, now })
}

const invalidateAllActionCheckpoints = ({
  dataDir,
  runId,
  reason = 'identity-repair',
  now = () => new Date().toISOString()
}) => {
  const checkpoints = readActionCheckpoints({ dataDir, runId })
  const invalidatedActionIds = Object.keys(checkpoints.actions || {}).sort()
  checkpoints.actions = {}
  checkpoints.invalidations = Array.isArray(checkpoints.invalidations) ? checkpoints.invalidations : []
  checkpoints.invalidations.push({
    scope: 'identity',
    actionIds: invalidatedActionIds,
    reason: normalizeInvalidationReason(reason, 'identity-repair'),
    invalidatedAt: now()
  })
  return writeCheckpointFile({ dataDir, runId, checkpoints, now })
}

const resolveReusableActionResult = ({ dataDir, runId, actionId, planHash, canonicalHash, profileHash, processorVersion, qualityProfileHash, requireBindings = false }) => {
  const record = readActionCheckpoints({ dataDir, runId }).actions?.[actionId]
  if (!record || record.ok !== true || !record.row || !Array.isArray(record.row.frames)) return null
  if (requireBindings && !record.bindings) return null
  if (record.bindings) {
    if (!record.bindings.planHash || record.bindings.planHash !== String(planHash || '') ||
      record.bindings.canonicalHash !== String(canonicalHash || '') ||
      record.bindings.profileHash !== String(profileHash || '') ||
      Number(record.bindings.processorVersion) !== Number(processorVersion) ||
      record.bindings.qualityProfileHash !== String(qualityProfileHash || '')) return null
  }
  try {
    const frames = record.row.frames.map((frame) => {
      const resolved = ensureDataRelativePath(dataDir, frame.relativePath)
      if (!fs.statSync(resolved.absolute).isFile() || sha256File(resolved.absolute) !== frame.sha256) throw new Error('frame hash mismatch')
      return { ...frame, path: resolved.absolute }
    })
    return { ...record, row: { ...record.row, frames } }
  } catch {
    return null
  }
}

const hasRejectedRunningPair = (run) => ['running-right', 'running-left'].some((actionId) =>
  run.qualityFirst?.actionResults?.[actionId]?.failureCode === RUNNING_PAIR_ATLAS_FAILURE)

const canResumeRunningMirrorPackaging = ({ run, checkpoints }) => {
  const packagedActions = run.qualityFirst?.package?.basicActions?.availableActionIds
  const needsRunningRows = Array.isArray(packagedActions)
    ? !packagedActions.includes('running-right') || !packagedActions.includes('running-left')
    : !run.qualityFirst?.package && !run.artifacts?.spritesheet && !run.artifacts?.bundle
  return needsRunningRows && !hasRejectedRunningPair(run) && run.qualityFirst?.actionResults?.idle?.ok === true &&
    checkpoints?.['running-left']?.ok === true && Boolean(checkpoints['running-left'].row?.frames?.length)
}

module.exports = {
  CHECKPOINT_VERSION,
  RUNNING_PAIR_ATLAS_FAILURE,
  canResumeRunningMirrorPackaging,
  hasRejectedRunningPair,
  invalidateActionCheckpoint,
  invalidateAllActionCheckpoints,
  readActionCheckpoints,
  resolveReusableActionResult,
  writeActionCheckpoint,
  writeActionCheckpoints
}
