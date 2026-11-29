const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const { assertVideoDispatchesRecorded } = require('./video-dispatch-recovery')

const invalid = reason => Object.assign(new Error(`Retained video task recovery refused: ${reason}`), { code: 'video_recovery_invalid', retryable: false })
const bindingKeys = ['planHash', 'canonicalHash', 'profileHash', 'processorVersion', 'qualityProfileHash']
const sameBindings = (a, b) => bindingKeys.every(key => a?.[key] === b?.[key])
const hashFile = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
const readScoped = (root, file) => {
  try {
    if (fs.realpathSync(file) !== file || !file.startsWith(`${root}${path.sep}`) || !fs.statSync(file).isFile()) throw new Error('invalid file')
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch (_) { throw invalid('evidence path or JSON') }
}
const exists = file => {
  try { fs.lstatSync(file); return true } catch (error) {
    if (error.code === 'ENOENT') return false
    throw invalid('evidence path')
  }
}

// Archive publication relocates the media copies. Bind the archived verdict to
// the original bytes and receipt by hash; its paths must never drive recovery.
const readArchivedLocalCandidate = ({ root, runPath, scope, candidateId, manifestPath, rawPath, receiptPath }) => {
  const archives = path.join(runPath, 'candidate-archives', scope)
  if (!exists(archives) || fs.realpathSync(archives) !== archives) throw invalid('legacy candidate archive path')
  const matches = []
  for (const revision of fs.readdirSync(archives, { withFileTypes: true })) {
    if (!revision.isDirectory()) continue
    const candidateDir = path.join(archives, revision.name, candidateId)
    const recordPath = path.join(candidateDir, 'candidate.json')
    if (!exists(recordPath)) continue
    const record = readScoped(root, recordPath)
    const artifacts = record?.candidate?.artifacts
    const roles = [['video-execution-manifest', manifestPath], ['raw-video', rawPath], ['video-task-receipt', receiptPath]]
    if (!Array.isArray(artifacts)) continue
    const matched = roles.map(([role, original]) => {
      const items = artifacts.filter(item => item?.role === role)
      return items.length === 1 && items[0].sha256 === hashFile(original) ? items[0] : null
    })
    if (matched.some(item => !item)) continue
    for (const item of matched) {
      if (typeof item.relativePath !== 'string' || item.relativePath.split('/').some(part => !part || part === '.' || part === '..') || item.relativePath.includes('\\')) throw invalid('archive artifact path')
      const file = path.resolve(root, item.relativePath)
      const artifactDir = path.join(candidateDir, 'artifacts')
      if (path.dirname(file) !== artifactDir || !exists(file) || fs.realpathSync(file) !== file || !fs.statSync(file).isFile() || hashFile(file) !== item.sha256) throw invalid('archive artifact hash or path')
    }
    matches.push(record)
  }
  if (matches.length !== 1) throw invalid('missing or ambiguous legacy candidate archive')
  return matches[0]
}

// Returns only an accepted task identified by the dispatch guard. Receipt-less
// unknown submissions and corrupted evidence never acquire a resume request.
const nextVideoTaskRecovery = ({ dataDir, runId, actionId, model, bindings } = {}) => {
  let blocked
  try { assertVideoDispatchesRecorded({ dataDir, runId, actionId }); return null } catch (error) { blocked = error }
  if (blocked.code !== 'video_recovery_required' || !blocked.taskId || !blocked.receiptRelativePath || !blocked.executionRelativePath) throw blocked
  const root = fs.realpathSync(dataDir)
  const record = readScoped(root, path.resolve(root, blocked.executionRelativePath))
  if (!record.prompt?.sha256 || !record.reference?.sha256 || !record.providerTaskSha256 || !record.processing) throw blocked
  if (record.model !== model || record.runId !== runId || record.actionId !== actionId) throw invalid('scope or model changed')
  const identity = /^(video-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})-([1-9]\d*)$/i.exec(blocked.candidateId)
  if (!identity) throw invalid('candidate identity')
  const dispatchIndex = Number(identity[2])
  let dispatch = record.dispatch
  if (!dispatch) {
    // Older manifests lack dispatch bindings. An initial task can inherit them
    // only from its contiguous, active same-batch prefix, never an archive or
    // a different character attempt. No repair kind is guessed.
    if (dispatchIndex !== 2) throw invalid('legacy receipt requires its recorded first candidate')
    const sibling = readScoped(root, path.join(root, 'runs', runId, 'candidates', `action-${actionId}`, `${identity[1]}-1`, 'candidate.json'))
    const c = sibling.candidate
    if (sibling.version !== 1 || sibling.runId !== runId || sibling.scope !== `action-${actionId}` || c?.candidateId !== `${identity[1]}-1` || c.dispatchIndex !== 1 || c.attemptKind !== 'initial' || c.model !== model || !sameBindings(c.bindings, bindings)) throw invalid('legacy batch binding')
    dispatch = { candidateId: blocked.candidateId, dispatchIndex, attemptKind: 'initial', bindings }
  }
  if (dispatch.candidateId !== blocked.candidateId || dispatch.dispatchIndex !== dispatchIndex || !sameBindings(dispatch.bindings, bindings) ||
    !((dispatch.attemptKind === 'initial' && dispatchIndex <= 2) || (dispatch.attemptKind === 'duplicate-replacement' && dispatchIndex === 3) || dispatch.attemptKind === 'repair')) throw invalid('dispatch bindings changed')
  return { ...dispatch, resumeExecutionRelativePath: blocked.executionRelativePath, taskId: blocked.taskId }
}

// Explicit review of paid bytes is independent of the permission to submit a
// new video. Require the original dispatch, receipt and exact retained MP4;
// never interpret a receipt-less failure as a local-review source.
const resolveLocalVideoReview = ({ dataDir, runId, actionId, candidateId, model, bindings } = {}) => {
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(String(runId || '')) ||
    !/^[a-z][a-z-]{0,63}$/.test(String(actionId || '')) ||
    !/^video-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}-[1-9]\d*$/i.test(String(candidateId || ''))) throw invalid('local review identity')
  const root = fs.realpathSync(dataDir)
  const relativeDir = `runs/${runId}/candidates/${actionId}/${candidateId}/video`
  const manifestPath = path.resolve(root, relativeDir, 'execution.json')
  const manifest = readScoped(root, manifestPath)
  const rawRelativePath = `${relativeDir}/raw/${actionId}.mp4`
  const receiptPath = path.resolve(root, `${rawRelativePath}.task.json`)
  const receipt = readScoped(root, receiptPath)
  const raw = manifest.rawVideo
  if (receipt.schemaVersion !== 1 || receipt.model !== model || !/^[A-Za-z0-9_-]{1,256}$/.test(String(receipt.taskId || '')) ||
    receipt.taskId !== manifest.taskId || raw?.relativePath !== rawRelativePath ||
    !/^[a-f0-9]{64}$/.test(String(raw?.sha256 || ''))) throw invalid('local review task/source binding')
  const rawPath = path.resolve(root, raw.relativePath)
  if (!exists(rawPath) || fs.realpathSync(rawPath) !== rawPath || !fs.statSync(rawPath).isFile() || hashFile(rawPath) !== raw.sha256) throw invalid('local review source hash')
  let dispatch = manifest.dispatch
  if (!dispatch) {
    const runPath = path.join(root, 'runs', runId)
    const scope = `action-${actionId}`
    const candidatePath = path.join(runPath, 'candidates', scope, candidateId, 'candidate.json')
    const archived = !exists(candidatePath) && manifest.state === 'completed'
    const record = archived
      ? readArchivedLocalCandidate({ root, runPath, scope, candidateId, manifestPath, rawPath, receiptPath })
      : readScoped(root, candidatePath)
    const candidate = record?.candidate
    const rawRole = candidate?.artifacts?.filter(artifact => artifact?.role === 'raw-video') || []
    if (record.version !== 1 || record.runId !== runId || record.scope !== scope || candidate?.candidateId !== candidateId ||
      candidate.model !== model || candidate.requestId !== manifest.taskId || !sameBindings(candidate.bindings, bindings) || rawRole.length !== 1 ||
      (!archived && rawRole[0].relativePath !== raw.relativePath) || rawRole[0].sha256 !== raw.sha256) throw invalid('legacy candidate record binding')
    dispatch = { candidateId, attemptKind: candidate.attemptKind, dispatchIndex: candidate.dispatchIndex, bindings: candidate.bindings }
  }
  if (manifest.schemaVersion !== 1 || manifest.runId !== runId || manifest.actionId !== actionId || manifest.model !== model ||
    !['completed', 'failed'].includes(manifest.state) || !manifest.prompt?.sha256 || !manifest.reference?.sha256 || !manifest.processing ||
    dispatch?.candidateId !== candidateId || !sameBindings(dispatch?.bindings, bindings) ||
    !Number.isInteger(dispatch.dispatchIndex) || dispatch.dispatchIndex < 1 || !candidateId.endsWith(`-${dispatch.dispatchIndex}`) ||
    !['initial', 'duplicate-replacement', 'repair'].includes(dispatch.attemptKind)) throw invalid('local review bindings')
  return { ...dispatch, localOnly: true, resumeExecutionRelativePath: `${relativeDir}/execution.json`, taskId: receipt.taskId }
}

module.exports = { nextVideoTaskRecovery, resolveLocalVideoReview }
