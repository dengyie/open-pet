// Archive bounded repair evidence while preserving its verified paths.

const fs = require('fs')
const path = require('path')

const createSafeArchiveSegment = (value) => String(value || '')
  .replace(/[^a-zA-Z0-9._-]+/g, '-')
  .replace(/-{2,}/g, '-')
  .replace(/^-|-$/g, '')
  || 'repair'

const copyRepairEvidencePath = ({ sourcePath, archiveDir, relativePath }) => {
  if (!fs.existsSync(sourcePath)) return
  const targetPath = path.join(archiveDir, relativePath)
  fs.mkdirSync(path.dirname(targetPath), { recursive: true })
  fs.cpSync(sourcePath, targetPath, {
    recursive: true,
    force: true,
    // Reflinks retain independent archive bytes without duplicating media
    // blocks on supported filesystems. Other filesystems use normal copies.
    mode: fs.constants.COPYFILE_FICLONE,
    // Paid sources, receipts and final frames stay durable. These working
    // frames can be rebuilt from the retained video and execution manifest.
    filter: source => !/\/video\/(?:decoded(?:\/|$)|[^/]+\/alpha(?:\/|$))/.test(source.split(path.sep).join('/'))
  })
}

const archiveRepairEvidence = ({ dataDir, run, scope, actionId = '', archivedAt, localReview = false }) => {
  const runDir = path.join(dataDir, 'runs', run.runId)
  const baseArchiveId = `${createSafeArchiveSegment(archivedAt)}-${scope}${actionId ? `-${createSafeArchiveSegment(actionId)}` : ''}`
  let archiveRelativePath = ''
  let archiveDir = ''
  for (let attempt = 1; attempt <= 999; attempt += 1) {
    const archiveId = attempt === 1 ? baseArchiveId : `${baseArchiveId}-${attempt}`
    archiveRelativePath = path.join('runs', run.runId, 'repairs', archiveId).replace(/\\/g, '/')
    archiveDir = path.join(dataDir, archiveRelativePath)
    if (!fs.existsSync(archiveDir)) break
  }
  if (!archiveDir || fs.existsSync(archiveDir)) throw new Error('Creator Studio could not allocate a repair evidence archive')
  fs.mkdirSync(archiveDir, { recursive: true })
  fs.writeFileSync(path.join(archiveDir, 'run.json'), `${JSON.stringify(run, null, 2)}\n`)
  copyRepairEvidencePath({
    sourcePath: path.join(runDir, 'full-pet-action-checkpoints.json'),
    archiveDir,
    relativePath: 'full-pet-action-checkpoints.json'
  })
  // Local review keeps paid source media in place. Frame/checkpoint publication
  // and profile reconstruction can still mutate state before packaging fails.
  const commonPaths = localReview ? [] : ['outputs', 'qa', 'prepared-pose-repairs']
  const scopedPaths = localReview ? [path.join('candidates', `action-${actionId}`)] : scope === 'identity'
    ? [
        'anchors',
        path.join('inputs', 'anchors'),
        path.join('inputs', 'keyframes'),
        'keyframes',
        'prompts',
        path.join('frames', 'base'),
        'official-row-frames',
        'candidates',
        'evaluations',
        'quality-first',
        'recovery',
        'character-scale-profile.json',
        'sprite-plan.json'
      ]
    : [
        path.join('candidates', actionId),
        path.join('candidates', `action-${actionId}`),
        path.join('references', actionId),
        path.join('quality-first', 'frames', actionId),
        ...(actionId === 'running-right' ? [path.join('quality-first', 'frames', 'running-left')] : []),
        path.join('prompts', 'quality-first'),
        'evaluations',
        path.join('keyframes', 'actions', `${actionId}-start-keyframe`),
        path.join('keyframes', 'actions', `${actionId}-peak-keyframe`),
        path.join('inputs', 'keyframes', 'actions'),
        path.join('prompts', 'keyframes', 'actions'),
        path.join('prompts', 'anchors', 'actions'),
        path.join('frames', 'base', `${actionId}-keyframe-row`),
        path.join('official-row-frames', actionId),
        ...(actionId === 'running-right' ? [path.join('official-row-frames', 'running-left')] : [])
      ]
  const rollbackPaths = scope === 'action' ? actionRepairRollbackPaths(actionId) : []
  for (const relativePath of new Set([...commonPaths, ...scopedPaths, ...rollbackPaths])) {
    copyRepairEvidencePath({
      sourcePath: path.join(runDir, relativePath),
      archiveDir,
      relativePath
    })
  }
  return archiveRelativePath
}

const actionRepairRollbackPaths = (actionId) => {
  const frames = path.join('quality-first', 'frames')
  if (actionId === 'idle') return [path.join(frames, 'idle'), 'character-scale-profile.json']
  return [
    path.join(frames, actionId),
    ...(actionId === 'running-right' ? [path.join(frames, 'running-left')] : [])
  ]
}

const restoreActionRepairState = ({ dataDir, runId, actionId, evidenceArchive }) => {
  const runDir = path.join(dataDir, 'runs', runId)
  const archiveDir = path.join(dataDir, evidenceArchive)
  for (const relativePath of [...actionRepairRollbackPaths(actionId), 'full-pet-action-checkpoints.json']) {
    fs.rmSync(path.join(runDir, relativePath), { recursive: true, force: true })
    copyRepairEvidencePath({ sourcePath: path.join(archiveDir, relativePath), archiveDir: runDir, relativePath })
  }
}

module.exports = {
  restoreActionRepairState,
  archiveRepairEvidence
}
