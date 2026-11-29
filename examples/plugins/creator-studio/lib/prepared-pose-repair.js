const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const { isDeepStrictEqual } = require('node:util')

const SHA = /^[a-f0-9]{64}$/
const RUN_ID = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/
const DIRECTIVES = Object.freeze({
  'style-drift': 'Match the accepted canonical outline weight, shading, palette, texture and edge treatment exactly; change only the specified joint articulation.',
  'identity-drift': 'Preserve the accepted canonical face design, species, limb count, markings and anatomical proportions while articulating only existing joints.',
  'silhouette-inconsistent': 'Preserve canonical skull width and torso length; achieve the requested pose by changing existing joint angles without resizing body parts.',
  'cross-frame-inconsistent': 'Keep the prepared pose consistent with the accepted canonical face, body proportions, markings and rendering; change only the requested articulation.',
  'incomplete-subject': 'Keep every original body part and accessory complete inside the frame with clear padding; do not crop or invent anatomy.',
  'small-scale-unreadable': 'Keep the original face and limb silhouettes clear at desktop-pet size while preserving the canonical design and rendering.'
})
const hash = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
const invalid = () => Object.assign(new Error('Prepared pose repair evidence is incomplete or changed'), { code: 'action_pose_repair_evidence_invalid' })
const inside = (root, target) => {
  const relative = path.relative(root, target)
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) throw invalid()
  return target
}
const resolveFile = (root, relative) => {
  if (typeof relative !== 'string' || !relative || relative.includes('\\') || relative.split('/').some(part => !part || part === '.' || part === '..') || path.isAbsolute(relative)) throw invalid()
  return inside(root, fs.realpathSync(path.join(root, relative)))
}
const readJson = file => JSON.parse(fs.readFileSync(file, 'utf8'))
const canonicalReviewEvidenceMatches = ({ runId, boardSha256, gate, evidenceRelativePath, evidencePath }) => {
  const legacy = `runs/${runId}/evaluations/canonical/${boardSha256}.json`
  if (gate?.version === 1) return evidenceRelativePath === legacy
  if (gate?.version !== 2 || gate.policy !== 'dynamic-perceptual-v1') return false
  const stem = `runs/${runId}/evaluations/canonical-dynamic-perceptual-v1/${boardSha256}`
  return evidenceRelativePath === `${stem}.json` ||
    (evidenceRelativePath.startsWith(`${stem}/`) && evidenceRelativePath === `${stem}/${hash(evidencePath)}.json`)
}

// Pure eligibility check: no reservation, image request, or model-authored prose.
const readPreparedPoseRepairEvidence = ({ dataDir, run, canonical, actionId, reference, keyframeRole, error } = {}) => {
  if (error?.code !== 'action_pose_visual_gate_failed' || !RUN_ID.test(run?.runId || '') ||
    !['jumping', 'running'].includes(actionId) || !['start', 'peak'].includes(keyframeRole) ||
    !SHA.test(canonical?.sha256 || '') || !SHA.test(reference?.sha256 || '')) return null
  const poseIntent = actionId === 'jumping' ? (keyframeRole === 'start' ? 'jump-crouch' : 'jump-apex') : (keyframeRole === 'start' ? 'work-contact' : 'work-lift')
  const stem = `runs/${run.runId}/references/${actionId}/${poseIntent}-${canonical.sha256}-${reference.sha256}`
  if (error.evidenceRelativePath !== `${stem}-verdict.json`) return null
  try {
    const root = fs.realpathSync(dataDir)
    const verdictPath = resolveFile(root, `${stem}-verdict.json`)
    const verdict = readJson(verdictPath)
    const boardPath = resolveFile(root, `${stem}-board.png`)
    const sourcePath = resolveFile(root, `${stem}-source.png`)
    const canonicalPath = resolveFile(root, canonical.relativePath)
    const referencePath = resolveFile(root, reference.relativePath)
    if (verdict.version !== 1 || verdict.poseIntent !== poseIntent || verdict.canonicalSha256 !== canonical.sha256 ||
      verdict.poseRelativePath !== `${stem}-source.png` || verdict.poseSha256 !== reference.sha256 || !SHA.test(verdict.boardSha256 || '') ||
      hash(boardPath) !== verdict.boardSha256 || hash(sourcePath) !== reference.sha256 || hash(referencePath) !== reference.sha256 || hash(canonicalPath) !== canonical.sha256) throw invalid()
    const { evaluation, gate, evidenceRelativePath } = verdict.result || {}
    // Legacy incomplete verdicts do not authorize spending.
    if (![1, 2].includes(gate?.version) || gate.scope !== 'canonical' || gate.ok !== false || gate.outcome !== 'repair' ||
      evaluation?.schemaVersion !== 1 || evaluation.recommendation !== 'repair' ||
      !Number.isFinite(evaluation.confidence) || evaluation.confidence < 0.8 || evaluation.confidence > 1 ||
      !Array.isArray(evaluation.defects)) return null
    const evaluationPath = resolveFile(root, evidenceRelativePath)
    if (!canonicalReviewEvidenceMatches({ runId: run.runId, boardSha256: verdict.boardSha256, gate, evidenceRelativePath, evidencePath: evaluationPath })) throw invalid()
    const stored = readJson(evaluationPath)
    const { gate: storedGate, boardSha256, provider, model, ...originalEvaluation } = stored.evaluation || {}
    if (stored.version !== 1 || stored.scope !== 'canonical' || boardSha256 !== verdict.boardSha256 ||
      !isDeepStrictEqual(storedGate, gate) || !isDeepStrictEqual(originalEvaluation, evaluation) ||
      provider !== verdict.result.provider || model !== verdict.result.model) throw invalid()
    const regionId = actionId === 'jumping' ? 'jump-pose' : 'work-pose'
    const reasons = new Set()
    for (const defect of evaluation.defects) {
      if (!['minor', 'major'].includes(defect?.severity) || defect.code === 'board-unreadable') return null
      if (defect.severity === 'minor') continue
      if (defect.regionId !== regionId || !Object.hasOwn(DIRECTIVES, defect.code)) return null
      reasons.add(defect.code)
    }
    if (!reasons.size) return null
    return {
      rejectedPoseSha256: reference.sha256,
      rejectedBoardSha256: verdict.boardSha256,
      rejectionEvidenceRelativePath: error.evidenceRelativePath,
      failureCodes: [...reasons].map(code => `visual-defect-${code}`),
      requestedChanges: [...reasons].map(code => DIRECTIVES[code]),
      auditSources: [
        ['canonical', canonicalPath], ['rejected-source', sourcePath], ['rejected-board', boardPath],
        ['rejected-verdict', verdictPath], ['original-evaluation', evaluationPath]
      ].map(([role, file]) => ({ role, path: file, sha256: hash(file) }))
    }
  } catch (cause) {
    if (cause?.code === 'action_pose_repair_evidence_invalid') throw cause
    throw invalid()
  }
}

const ensureDirectory = (root, relative) => {
  let current = root
  for (const segment of relative.split('/')) {
    const next = path.join(current, segment)
    try { fs.mkdirSync(next) } catch (error) { if (error.code !== 'EEXIST') throw error }
    current = inside(root, fs.realpathSync(next))
    if (!fs.statSync(current).isDirectory()) throw invalid()
  }
  return current
}

const restorePreparedPoseRepairArtifacts = ({ dataDir, run, canonical, actionId, keyframeRole, poseSha256 } = {}) => {
  const relative = `runs/${run?.runId}/prepared-pose-repairs/${actionId}-${canonical?.sha256}`
  if (!RUN_ID.test(run?.runId || '') || !['jumping', 'running'].includes(actionId) || !SHA.test(canonical?.sha256 || '') || !SHA.test(poseSha256 || '')) throw invalid()
  const root = fs.realpathSync(dataDir)
  if (!fs.existsSync(path.join(root, relative, 'reservation.json'))) return []
  try {
    const reservationPath = resolveFile(root, `${relative}/reservation.json`)
    const reservation = readJson(reservationPath)
    if (reservation.version !== 1 || reservation.runId !== run.runId || reservation.actionId !== actionId ||
      reservation.canonicalSha256 !== canonical.sha256) throw invalid()
    if (reservation.keyframeRole !== keyframeRole) return []
    const outcomePath = resolveFile(root, `${relative}/outcome.json`)
    const outcome = readJson(outcomePath)
    if (outcome.status !== 'accepted' || outcome.repairedPoseSha256 !== poseSha256) return []
    if (!Array.isArray(outcome.artifacts) || outcome.artifacts.length !== 6) throw invalid()
    const artifacts = outcome.artifacts.map(artifact => {
      if (!artifact?.relativePath?.startsWith(`${relative}/`) || !SHA.test(artifact.sha256 || '')) throw invalid()
      const file = resolveFile(root, artifact.relativePath)
      if (hash(file) !== artifact.sha256) throw invalid()
      return { role: artifact.role, path: file, sha256: artifact.sha256 }
    })
    artifacts.push({ role: 'outcome', path: outcomePath, sha256: hash(outcomePath) })
    return artifacts.map(artifact => ({ ...artifact, role: `${actionId}-${keyframeRole}-pose-repair-${artifact.role}` }))
  } catch (_) { throw invalid() }
}

const reviewPreparedPoseWithRepair = async ({ dataDir, run, canonical, actionId, reference, keyframeRole, review, regenerate } = {}) => {
  let refusal
  try { return await review({ reference, keyframeRole }) } catch (error) { refusal = error }
  if (typeof regenerate !== 'function') throw refusal
  const evidence = readPreparedPoseRepairEvidence({ dataDir, run, canonical, actionId, reference, keyframeRole, error: refusal })
  if (!evidence) throw refusal
  const root = fs.realpathSync(dataDir)
  const directory = ensureDirectory(root, `runs/${run.runId}/prepared-pose-repairs/${actionId}-${canonical.sha256}`)
  const reservationPath = path.join(directory, 'reservation.json')
  const repairRevision = `pose-repair-${crypto.randomUUID()}`
  const { auditSources, ...binding } = evidence
  const reservation = { version: 1, runId: run.runId, actionId, keyframeRole, canonicalSha256: canonical.sha256,
    ...binding, repairRevision, maxExtraCreativeRequests: 1, reservedAt: new Date().toISOString() }
  try {
    // The slot is shared by contact/crouch and lift/apex. Any interruption or
    // request failure consumes it, including when no outcome file was written.
    fs.writeFileSync(reservationPath, `${JSON.stringify(reservation, null, 2)}\n`, { flag: 'wx' })
  } catch (error) {
    if (error.code === 'EEXIST') throw refusal
    throw error
  }
  const artifacts = [{ role: 'reservation', path: reservationPath, sha256: hash(reservationPath) }]
  for (const source of auditSources) {
    const target = path.join(directory, `${source.role}${path.extname(source.path)}`)
    fs.copyFileSync(source.path, target, fs.constants.COPYFILE_EXCL)
    if (hash(target) !== source.sha256) throw invalid()
    artifacts.push({ role: source.role, path: target, sha256: source.sha256 })
  }
  const recordOutcome = outcome => {
    const target = path.join(directory, 'outcome.json')
    fs.writeFileSync(target, `${JSON.stringify({ version: 1, ...outcome, at: new Date().toISOString() }, null, 2)}\n`, { flag: 'wx' })
    return { role: 'outcome', path: target, sha256: hash(target) }
  }
  const verifyAudit = () => {
    try {
      for (const source of [...auditSources, ...artifacts]) if (hash(source.path) !== source.sha256) throw invalid()
    } catch (_) { throw invalid() }
  }
  let repaired, approved, phase = 'generation-failed'
  try {
    repaired = await regenerate({ repairRevision, requestedChanges: evidence.requestedChanges, allowSoftIdentityRetry: false })
    verifyAudit()
    const repairedPath = resolveFile(root, repaired?.relativePath)
    if (!SHA.test(repaired?.sha256 || '') || hash(repairedPath) !== repaired.sha256) throw invalid()
    if (repaired.sha256 === reference.sha256) { phase = 'duplicate'; throw refusal }
    phase = 'rejected'
    approved = await review({ reference: repaired, keyframeRole })
    if (approved?.sha256 !== repaired.sha256) throw invalid()
    if (hash(repairedPath) !== repaired.sha256) throw invalid()
    verifyAudit()
  } catch (error) {
    recordOutcome({ status: phase, ...(SHA.test(repaired?.sha256 || '') ? { repairedPoseSha256: repaired.sha256 } : {}),
      errorCode: /^[a-z0-9_]{1,100}$/.test(error?.code || '') ? error.code : 'prepared_pose_repair_failed' })
    throw error
  }
  artifacts.push(recordOutcome({ status: 'accepted', repairedPoseSha256: repaired.sha256,
    artifacts: artifacts.map(artifact => ({ role: artifact.role, sha256: artifact.sha256, relativePath: path.relative(root, artifact.path).split(path.sep).join('/') })) }))
  return { ...approved, visualApprovalArtifacts: [
    ...(approved.visualApprovalArtifacts || []),
    ...artifacts.map(artifact => ({ ...artifact, role: `${actionId}-${keyframeRole}-pose-repair-${artifact.role}` }))
  ] }
}

module.exports = { readPreparedPoseRepairEvidence, reviewPreparedPoseWithRepair, restorePreparedPoseRepairArtifacts, canonicalReviewEvidenceMatches }
