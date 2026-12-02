const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const { isPathInsideRoot, rmWithWindowsRetrySync } = require('./fs-utils')

const sameRealPath = (filePath) => isPathInsideRoot(fs.realpathSync(filePath), filePath, { allowEqual: true }) && isPathInsideRoot(filePath, fs.realpathSync(filePath), { allowEqual: true })

const refused = reason => new Error(`Video working-frame cleanup refused: ${reason}`)

// Working PNGs are reproducible from the paid MP4. Keep the source, task,
// prompt, input reference, final frames and all evaluation evidence durable.
const cleanupVideoWorkingFrames = ({ dataDir, relativeDir, actionId, dryRun = false, cacheKind = '' } = {}) => {
  const root = fs.realpathSync(dataDir)
  if (!/^[a-z][a-z-]{0,63}$/.test(String(actionId))) throw refused('action identity')
  if (cacheKind && !['decoded', 'alpha'].includes(cacheKind)) throw refused('cache kind')
  if (typeof relativeDir !== 'string' || !relativeDir.startsWith('runs/') || relativeDir.includes('\\') || relativeDir.split('/').some(p => !p || p === '..' || p === '.')) throw refused('directory scope')
  const directory = path.resolve(root, relativeDir)
  if (!sameRealPath(directory)) throw refused('directory symlink')
  const manifest = JSON.parse(fs.readFileSync(path.join(directory, 'execution.json'), 'utf8'))
  if (!['completed', 'failed'].includes(manifest.state) || manifest.actionId !== actionId) throw refused('processing is not terminal')
  const source = manifest.rawVideo
  let expectedRaw = `${relativeDir}/raw/${actionId}.mp4`
  const qaReview = /^runs\/([^/]+)\/(?:repairs\/([^/]+)\/)?qa\/(.+)\/video$/.exec(relativeDir)
  if (qaReview) {
    const [, runId, archiveId, qaPath] = qaReview
    if (manifest.runId !== runId) throw refused('QA review scope')
    const retainedQaSource = `runs/${runId}/qa/${qaPath}/retained-source.mp4`
    const originalCandidate = new RegExp(`^runs/${runId}/candidates/${actionId}/([^/]+)/video/raw/${actionId}\\.mp4$`).exec(String(source?.relativePath || ''))
    if (source?.relativePath === retainedQaSource) {
      if (manifest.actionId !== actionId || manifest.state !== 'completed') throw refused('QA retained source binding')
    } else {
      if (!originalCandidate || manifest.dispatch?.candidateId !== originalCandidate[1]) throw refused('QA review source binding')
      const sourceVideoDir = path.dirname(path.dirname(path.resolve(root, source.relativePath)))
      const sourceManifestPath = path.join(sourceVideoDir, 'execution.json')
      if (!sameRealPath(sourceManifestPath)) throw refused('QA source manifest symlink')
      const original = JSON.parse(fs.readFileSync(sourceManifestPath, 'utf8'))
      if (original.runId !== runId || original.actionId !== actionId || original.dispatch?.candidateId !== originalCandidate[1] ||
        original.taskId !== manifest.taskId || original.model !== manifest.model || original.providerTaskSha256 !== manifest.providerTaskSha256 ||
        original.prompt?.sha256 !== manifest.prompt?.sha256 || original.reference?.sha256 !== manifest.reference?.sha256 ||
        JSON.stringify(original.processing) !== JSON.stringify(manifest.processing) || JSON.stringify(original.dispatch) !== JSON.stringify(manifest.dispatch)) {
        throw refused('QA source evidence')
      }
    }
    if (archiveId) {
      const archivedRunPath = path.resolve(root, `runs/${runId}/repairs/${archiveId}/run.json`)
      const originalReviewPath = path.resolve(root, `runs/${runId}/qa/${qaPath}/video/execution.json`)
      if (!sameRealPath(archivedRunPath) || !sameRealPath(originalReviewPath)) throw refused('QA archive source path')
      const archivedRun = JSON.parse(fs.readFileSync(archivedRunPath, 'utf8'))
      const originalReview = JSON.parse(fs.readFileSync(originalReviewPath, 'utf8'))
      if (archivedRun.runId !== runId || originalReview.runId !== runId || originalReview.actionId !== actionId ||
        originalReview.taskId !== manifest.taskId || originalReview.model !== manifest.model ||
        originalReview.providerTaskSha256 !== manifest.providerTaskSha256 || originalReview.prompt?.sha256 !== manifest.prompt?.sha256 ||
        originalReview.reference?.sha256 !== manifest.reference?.sha256 || originalReview.rawVideo?.relativePath !== source.relativePath ||
        originalReview.rawVideo?.sha256 !== source.sha256 || JSON.stringify(originalReview.processing) !== JSON.stringify(manifest.processing) ||
        JSON.stringify(originalReview.dispatch) !== JSON.stringify(manifest.dispatch)) throw refused('QA archive source evidence')
    }
    expectedRaw = source?.relativePath
  }
  const archive = /^(runs\/([^/]+)\/(?:repairs|candidate-archives)\/[^/]+)\/candidates\/([^/]+)\/([^/]+)\/video$/.exec(relativeDir)
  if (archive) {
    const archivedAction = archive[3]
    const archivedCandidate = archive[4]
    if (archivedAction !== actionId) throw refused('archive action binding')
    expectedRaw = `runs/${archive[2]}/candidates/${actionId}/${archivedCandidate}/video/raw/${actionId}.mp4`
    const originalPath = path.resolve(root, `runs/${archive[2]}/candidates/${actionId}/${archivedCandidate}/video/execution.json`)
    if (!sameRealPath(originalPath)) throw refused('source manifest symlink')
    const original = JSON.parse(fs.readFileSync(originalPath, 'utf8'))
    if (original.actionId !== actionId || original.taskId !== manifest.taskId || original.rawVideo?.relativePath !== expectedRaw || original.rawVideo?.sha256 !== source?.sha256) throw refused('archive source evidence')
  }
  const recovery = /^(runs\/[^/]+\/candidates\/([^/]+)\/([^/]+))\/recoveries\/[^/]+\/video$/.exec(relativeDir)
  if (recovery) {
    if (recovery[2] !== actionId || manifest.dispatch?.candidateId !== recovery[3]) throw refused('recovery candidate binding')
    expectedRaw = `${recovery[1]}/video/raw/${actionId}.mp4`
    const originalPath = path.resolve(root, `${recovery[1]}/video/execution.json`)
    if (!sameRealPath(originalPath)) throw refused('source manifest symlink')
    const original = JSON.parse(fs.readFileSync(originalPath, 'utf8'))
    if (original.actionId !== actionId || original.taskId !== manifest.taskId) throw refused('recovery source evidence')
    if (original.rawVideo?.relativePath === expectedRaw && original.rawVideo?.sha256 === source?.sha256) {
      // Local re-reviews can rebuild from an already retained MP4.
    } else {
      const receiptPath = path.resolve(root, `${recovery[1]}/video/raw/${actionId}.mp4.task.json`)
      if (original.runId !== recovery[1].split('/')[1] || original.state !== 'failed' || original.failure?.stage !== 'poll' ||
        original.failure?.code !== 'video_provider_network_error' || original.model !== manifest.model ||
        original.providerTaskSha256 !== manifest.providerTaskSha256 || original.prompt?.sha256 !== manifest.prompt?.sha256 ||
        original.reference?.sha256 !== manifest.reference?.sha256 || JSON.stringify(original.processing) !== JSON.stringify(manifest.processing) ||
        original.dispatch?.candidateId !== recovery[3] || JSON.stringify(original.dispatch) !== JSON.stringify(manifest.dispatch) ||
        !sameRealPath(receiptPath)) throw refused('recovered task evidence')
      const receipt = JSON.parse(fs.readFileSync(receiptPath, 'utf8'))
      if (receipt.schemaVersion !== 1 || receipt.taskId !== manifest.taskId || receipt.model !== manifest.model) throw refused('recovered task receipt')
    }
  }
  if (source?.relativePath !== expectedRaw || !/^[a-f0-9]{64}$/.test(String(source?.sha256))) throw refused('raw source binding')
  const rawPath = path.resolve(root, source.relativePath)
  if (!sameRealPath(rawPath) || !fs.statSync(rawPath).isFile() || crypto.createHash('sha256').update(fs.readFileSync(rawPath)).digest('hex') !== source.sha256) throw refused('raw source hash')
  const inspect = target => {
    const stat = fs.lstatSync(target)
    if (stat.isSymbolicLink() || (typeof process.getuid === 'function' && stat.uid !== process.getuid())) throw refused('cache ownership or symlink')
    if (stat.isFile()) {
      if (!/^\d+\.png$/.test(path.basename(target))) throw refused('non-frame cache content')
      return stat.size
    }
    if (!stat.isDirectory()) throw refused('cache file type')
    return fs.readdirSync(target).reduce((bytes, name) => bytes + inspect(path.join(target, name)), 0)
  }
  const targets = [
    ...(cacheKind !== 'alpha' ? [path.join(directory, 'decoded')] : []),
    ...(cacheKind !== 'decoded' ? [path.join(directory, actionId, 'alpha')] : [])
  ]
    .filter(target => fs.existsSync(target))
    .map(target => ({ path: target, bytes: inspect(target) }))
  const report = {
    version: 1,
    rawVideo: source,
    recovery: `Rebuild working frames from ${source.relativePath} using execution.json processing and source indexes.`,
    targets,
    removed: [],
    dryRun: dryRun === true
  }
  if (dryRun === true) return report
  const reportPath = path.join(directory, 'working-frame-cleanup.json')
  if (fs.existsSync(reportPath)) {
    let previous
    try { previous = JSON.parse(fs.readFileSync(reportPath, 'utf8')) } catch { throw refused('cleanup report evidence') }
    const allowedTargets = new Set([path.join(directory, 'decoded'), path.join(directory, actionId, 'alpha')])
    if (previous.version !== report.version || previous.rawVideo?.relativePath !== source.relativePath || previous.rawVideo?.sha256 !== source.sha256 || !Array.isArray(previous.removed)) {
      throw refused('cleanup report source binding')
    }
    for (const item of previous.removed) {
      if (!allowedTargets.has(item.path) || item.verifiedAbsent !== true || !Number.isSafeInteger(item.bytes) || item.bytes < 0) {
        throw refused('cleanup report evidence')
      }
      report.removed.push({ path: item.path, bytes: item.bytes, verifiedAbsent: true })
    }
  }
  const save = () => fs.writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
  save()
  for (const target of targets) {
    rmWithWindowsRetrySync(target.path, { recursive: true, force: false })
    report.removed.push({ ...target, verifiedAbsent: !fs.existsSync(target.path) })
    save()
  }
  return report
}

module.exports = { cleanupVideoWorkingFrames }
