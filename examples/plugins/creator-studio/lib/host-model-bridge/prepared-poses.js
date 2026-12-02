// Prepare, verify and reuse reviewed action start/peak references.

const { createCanonicalEvaluatorBoard } = require('../hatch-pet-sprite-review-board')
const path = require('path')
const fs = require('fs')
const { getQualityFirstQualityProfile } = require('../pet-generation-quality-profile')
const { canonicalReviewEvidenceMatches, restorePreparedPoseRepairArtifacts } = require('../prepared-pose-repair')
const sharp = require('../sharp-compat')
const { evaluateActionKeyframeQuality } = require('./image-quality')
const { readImageMaskMetrics } = require('./image-preparation')
const { createWorkMotionReferenceBoard, createWorkPeakReferenceBoard } = require('../action-reference-board')
const { requestHatchPetSpriteEvaluation } = require('./host-rpc')
const { sha256File, resolveCreatorProviderTimeout } = require('./generation-records')
const { generateActionKeyframe } = require('./keyframe-generation')

const WORK_POSE_SOURCE_CONTRACT_VERSION = 2

const reviewPreparedActionPose = async ({ dataDir, run, canonical, reference, keyframeRole, actionId = 'running',
  createBoard = createCanonicalEvaluatorBoard, requestEvaluation = requestHatchPetSpriteEvaluation }) => {
  if (!['running', 'jumping'].includes(actionId) || !['start', 'peak'].includes(keyframeRole)) throw new Error('Prepared action pose intent is invalid')
  const posePath = path.join(dataDir, reference.relativePath)
  const canonicalPath = path.join(dataDir, canonical.relativePath)
  if (sha256File(posePath) !== reference.sha256 || sha256File(canonicalPath) !== canonical.sha256) {
    throw Object.assign(new Error('Prepared pose source hash changed before visual review'), { code: 'action_pose_source_changed' })
  }
  const poseIntent = actionId === 'jumping' ? (keyframeRole === 'start' ? 'jump-crouch' : 'jump-apex') : (keyframeRole === 'start' ? 'work-contact' : 'work-lift')
  const evidenceStem = `runs/${run.runId}/references/${actionId}/${poseIntent}-${canonical.sha256}-${reference.sha256}`
  const poseRelativePath = `${evidenceStem}-source.png`
  const retainedPosePath = path.join(dataDir, poseRelativePath)
  fs.mkdirSync(path.dirname(retainedPosePath), { recursive: true })
  if (!fs.existsSync(retainedPosePath)) fs.copyFileSync(posePath, retainedPosePath, fs.constants.COPYFILE_EXCL)
  if (sha256File(retainedPosePath) !== reference.sha256) {
    throw Object.assign(new Error('Retained pose hash changed'), { code: 'action_pose_source_changed' })
  }
  const board = await createBoard({ sourcePath: canonicalPath, candidates: [{ candidateId: actionId === 'jumping' ? 'jump-pose' : 'work-pose', path: retainedPosePath }],
    outputPath: path.join(dataDir, `${evidenceStem}-board.png`) })
  const verdictPath = path.join(dataDir, `${evidenceStem}-verdict.json`)
  if (fs.existsSync(verdictPath)) {
    const previous = JSON.parse(fs.readFileSync(verdictPath, 'utf8'))
    if (previous.boardSha256 === board.sha256 && previous.canonicalSha256 === canonical.sha256 &&
        previous.poseSha256 === reference.sha256 && previous.result?.gate?.ok === false) {
      throw Object.assign(new Error('Prepared pose retains its prior visual rejection'), {
        code: 'action_pose_visual_gate_failed', evidenceRelativePath: path.relative(dataDir, verdictPath).replace(/\\/g, '/')
      })
    }
  }
  const result = await requestEvaluation({ runId: run.runId, scope: 'canonical',
    board: { relativePath: path.relative(dataDir, board.path).replace(/\\/g, '/'), sha256: board.sha256, regions: board.regions },
    qa: { ok: true, failures: [], poseIntent } })
  if (sha256File(posePath) !== reference.sha256 || sha256File(retainedPosePath) !== reference.sha256 || sha256File(canonicalPath) !== canonical.sha256 || sha256File(board.path) !== board.sha256) {
    throw Object.assign(new Error('Prepared pose source hash changed during visual review'), { code: 'action_pose_source_changed' })
  }
  fs.writeFileSync(verdictPath, `${JSON.stringify({ version: 1, poseIntent, canonicalSha256: canonical.sha256,
    ...(actionId === 'running' ? { sourceContractVersion: WORK_POSE_SOURCE_CONTRACT_VERSION } : {}),
    poseRelativePath, poseSha256: reference.sha256, boardSha256: board.sha256, result }, null, 2)}\n`)
  if (result?.gate?.ok !== true) {
    throw Object.assign(new Error('Prepared pose failed the canonical visual quality gate'), {
      code: 'action_pose_visual_gate_failed', evidenceRelativePath: path.relative(dataDir, verdictPath).replace(/\\/g, '/')
    })
  }
  return { ...reference, relativePath: poseRelativePath, path: retainedPosePath, fileName: path.basename(retainedPosePath), visualApprovalArtifacts: [
    { role: `${poseIntent}-source`, path: retainedPosePath, sha256: reference.sha256 },
    { role: `${poseIntent}-visual-board`, path: board.path, sha256: board.sha256 },
    { role: `${poseIntent}-visual-verdict`, path: verdictPath, sha256: sha256File(verdictPath) }
  ] }
}

const reviewPreparedWorkPose = options => reviewPreparedActionPose({ ...options, actionId: 'running' })

const resolveReviewedActionPose = async ({ dataDir, run, canonical, action, keyframeRole = 'start', poseSha256: requiredPoseSha256 }) => {
  if (!['start', 'peak'].includes(keyframeRole)) return null
  const actionId = action?.actionId
  if (!['jumping', 'running'].includes(actionId) || !/^[a-zA-Z0-9_-]+$/.test(run?.runId || '') || !/^[a-f0-9]{64}$/.test(canonical?.sha256 || '')) return null
  if (requiredPoseSha256 !== undefined && !/^[a-f0-9]{64}$/.test(requiredPoseSha256)) return null
  const poseIntent = actionId === 'jumping' ? (keyframeRole === 'start' ? 'jump-crouch' : 'jump-apex') : (keyframeRole === 'start' ? 'work-contact' : 'work-lift')
  try {
    const root = fs.realpathSync(dataDir)
    const resolveFile = relativePath => {
      if (typeof relativePath !== 'string' || path.isAbsolute(relativePath) || relativePath.split(/[\\/]/).includes('..')) throw new Error('Invalid retained evidence path')
      const file = fs.realpathSync(path.join(root, relativePath))
      if (!file.startsWith(`${root}${path.sep}`) || !fs.statSync(file).isFile()) throw new Error('Retained evidence escapes data directory')
      return file
    }
    const canonicalPath = resolveFile(canonical.relativePath)
    if (sha256File(canonicalPath) !== canonical.sha256) return null
    const directory = `runs/${run.runId}/references/${actionId}`
    const prefix = `${poseIntent}-${canonical.sha256}-`
    const names = fs.readdirSync(path.join(root, directory)).filter(name => name.startsWith(prefix) && /^[a-f0-9]{64}-verdict\.json$/.test(name.slice(prefix.length))).sort()
    const profile = getQualityFirstQualityProfile()
    const isPassingGate = gate => [1, 2].includes(gate?.version) && (gate.version !== 2 || gate.policy === 'dynamic-perceptual-v1') && gate.scope === 'canonical' && gate.ok === true && gate.outcome === 'pass' && Array.isArray(gate.failures) && gate.failures.length === 0
    const { isDeepStrictEqual } = require('node:util')
    for (const name of names) {
      try {
        const verdictPath = resolveFile(`${directory}/${name}`)
        const verdictHash = sha256File(verdictPath)
        const verdict = JSON.parse(fs.readFileSync(verdictPath, 'utf8'))
        if (actionId === 'running' && verdict.sourceContractVersion !== WORK_POSE_SOURCE_CONTRACT_VERSION) continue
        const stem = `${directory}/${name.slice(0, -'-verdict.json'.length)}`
        const poseSha256 = name.slice(prefix.length, prefix.length + 64)
        if (requiredPoseSha256 && poseSha256 !== requiredPoseSha256) continue
        if (verdict.version !== 1 || verdict.poseIntent !== poseIntent || verdict.canonicalSha256 !== canonical.sha256 ||
            verdict.poseSha256 !== poseSha256 || verdict.poseRelativePath !== `${stem}-source.png` || !/^[a-f0-9]{64}$/.test(verdict.boardSha256 || '')) continue
        const result = verdict.result, evaluation = result?.evaluation
        if (!isPassingGate(result?.gate) || evaluation?.schemaVersion !== 1 || evaluation.recommendation !== 'pass' ||
            !Number.isFinite(evaluation.confidence) || evaluation.confidence < profile.visual.confidence || evaluation.confidence > 1 ||
            !Array.isArray(evaluation.defects) || evaluation.defects.some(defect =>
              defect?.code === 'board-unreadable' ||
              (defect?.severity !== 'minor' && !(result.gate.policy === 'dynamic-perceptual-v1' &&
                ['silhouette-inconsistent', 'style-drift', 'cross-frame-inconsistent', 'cross-action-inconsistent'].includes(defect?.code) &&
                result.gate.warnings?.includes(`visual-defect-${defect.code}`))))) continue
        const acceptanceScores = result.gate.policy === 'dynamic-perceptual-v1'
          ? [['overall', 80]]
          : Object.entries(profile.visual.canonical)
        if (acceptanceScores.some(([key, threshold]) => !Number.isFinite(evaluation.scores?.[key]) || evaluation.scores[key] < threshold || evaluation.scores[key] > 100)) continue
        const evidencePath = resolveFile(result.evidenceRelativePath)
        if (!canonicalReviewEvidenceMatches({ runId: run.runId, boardSha256: verdict.boardSha256, gate: result.gate, evidenceRelativePath: result.evidenceRelativePath, evidencePath })) continue
        const evidenceHash = sha256File(evidencePath)
        const evidence = JSON.parse(fs.readFileSync(evidencePath, 'utf8'))
        const { gate, boardSha256, provider, model, ...originalEvaluation } = evidence.evaluation || {}
        if (evidence.version !== 1 || evidence.scope !== 'canonical' || boardSha256 !== verdict.boardSha256 ||
            !isDeepStrictEqual(gate, result.gate) || !isDeepStrictEqual(originalEvaluation, evaluation) ||
            provider !== result.provider || model !== result.model) continue
        const posePath = resolveFile(verdict.poseRelativePath)
        const boardPath = resolveFile(`${stem}-board.png`)
        if (sha256File(posePath) !== poseSha256 || sha256File(boardPath) !== verdict.boardSha256) continue
        const alpha = (await sharp(posePath).stats()).channels[3]
        if (!alpha || alpha.min !== 0) continue
        const qa = evaluateActionKeyframeQuality({ metrics: await readImageMaskMetrics(posePath),
          referenceMetrics: await readImageMaskMetrics(canonicalPath), action })
        if (!qa.ok) continue
        const rebuilt = await createCanonicalEvaluatorBoard({ sourcePath: canonicalPath,
          candidates: [{ candidateId: actionId === 'jumping' ? 'jump-pose' : 'work-pose', path: posePath }], outputPath: path.join(root, `${stem}-verified-board.png`) })
        if (rebuilt.sha256 !== verdict.boardSha256 || sha256File(canonicalPath) !== canonical.sha256 ||
            sha256File(posePath) !== poseSha256 || sha256File(boardPath) !== verdict.boardSha256 ||
            sha256File(verdictPath) !== verdictHash || sha256File(evidencePath) !== evidenceHash) continue
        return { relativePath: verdict.poseRelativePath, path: posePath, fileName: path.basename(posePath), mimeType: 'image/png',
          sha256: poseSha256, sourceStageReused: true, visualApprovalArtifacts: [
            { role: `${poseIntent}-source`, path: posePath, sha256: poseSha256 },
            { role: `${poseIntent}-visual-board`, path: boardPath, sha256: verdict.boardSha256 },
            { role: `${poseIntent}-visual-verdict`, path: verdictPath, sha256: verdictHash },
            { role: `${poseIntent}-original-evaluation`, path: evidencePath, sha256: evidenceHash },
            ...restorePreparedPoseRepairArtifacts({ dataDir: root, run, canonical, actionId, keyframeRole, poseSha256 })
          ] }
      } catch (_) { /* Incomplete or changed evidence must fall back to fresh generation. */ }
    }
  } catch (_) { /* A run without complete retained evidence cannot resume this stage. */ }
  return null
}

const resolveReviewedJumpPose = options => options.action?.actionId === 'jumping' ? resolveReviewedActionPose(options) : null

const resolveReviewedJumpCrouch = options => resolveReviewedJumpPose({ ...options, keyframeRole: 'start' })

// Resume a completed work source stage, never a collection of arbitrary older
// approvals. The last complete motion board binds both poses to this canonical.
const resolveReviewedWorkPair = async ({ dataDir, run, canonical, action }) => {
  if (action?.actionId !== 'running' || !/^[a-zA-Z0-9_-]+$/.test(run?.runId || '')) return null
  try {
    const root = fs.realpathSync(dataDir)
    const resolveFile = relativePath => {
      const file = fs.realpathSync(path.join(root, relativePath))
      if (!file.startsWith(`${root}${path.sep}`) || !fs.statSync(file).isFile()) throw new Error('Work pair evidence escapes data directory')
      return file
    }
    const stem = `runs/${run.runId}/references/running/action-reference-board`
    const boardPath = resolveFile(`${stem}.png`), metadataPath = resolveFile(`${stem}.json`)
    const boardHash = sha256File(boardPath), metadataHash = sha256File(metadataPath)
    const metadata = JSON.parse(fs.readFileSync(metadataPath, 'utf8'))
    if (metadata.version !== 1 || metadata.role !== 'quality-first-action-reference-board' || metadata.actionId !== 'running' ||
        metadata.referenceLayout !== 'canonical-with-work-motion' || !Array.isArray(metadata.regions) || metadata.regions.length !== 3) return null
    const [identity, contact, lift] = metadata.regions
    if (identity.role !== 'source-detail' || identity.sourceSha256 !== canonical?.sha256 || contact.role !== 'contact-pose' ||
        lift.role !== 'lift-pose' || !/^[a-f0-9]{64}$/.test(contact.sourceSha256 || '') ||
        !/^[a-f0-9]{64}$/.test(lift.sourceSha256 || '') || contact.sourceSha256 === lift.sourceSha256) return null
    const start = await resolveReviewedActionPose({ dataDir, run, canonical, action, keyframeRole: 'start', poseSha256: contact.sourceSha256 })
    const peak = await resolveReviewedActionPose({ dataDir, run, canonical, action, keyframeRole: 'peak', poseSha256: lift.sourceSha256 })
    if (!start || !peak) return null
    const rebuilt = await createWorkMotionReferenceBoard({ dataDir: root, canonicalPath: resolveFile(canonical.relativePath),
      contactPath: start.path, liftPath: peak.path, outputPath: path.join(root, `${stem}-verified.png`), metadata: { actionId: 'running' } })
    if (rebuilt.sha256 !== boardHash || !require('node:util').isDeepStrictEqual(JSON.parse(fs.readFileSync(rebuilt.metadataPath, 'utf8')), metadata) ||
        sha256File(boardPath) !== boardHash || sha256File(metadataPath) !== metadataHash ||
        sha256File(start.path) !== start.sha256 || sha256File(peak.path) !== peak.sha256 ||
        sha256File(resolveFile(canonical.relativePath)) !== canonical.sha256 ||
        [start, peak].some(reference => reference.visualApprovalArtifacts.some(artifact => sha256File(artifact.path) !== artifact.sha256))) return null
    return { start, peak }
  } catch (_) { /* An incomplete or changed pair must use fresh reviewed sources. */ }
  return null
}

// A failed lift can leave a complete, approved contact stage. Recover only the
// exact contact bound to its retained conditioning board, never arbitrary history.
const resolveReviewedWorkContact = async ({ dataDir, run, canonical, action }) => {
  if (action?.actionId !== 'running' || !/^[a-zA-Z0-9_-]+$/.test(run?.runId || '')) return null
  try {
    const root = fs.realpathSync(dataDir)
    const resolveFile = relativePath => {
      const file = fs.realpathSync(path.join(root, relativePath))
      if (!file.startsWith(`${root}${path.sep}`) || !fs.statSync(file).isFile()) throw new Error('Work contact evidence escapes data directory')
      return file
    }
    const stem = `runs/${run.runId}/references/running/peak-conditioning-board`
    const boardPath = resolveFile(`${stem}.png`), metadataPath = resolveFile(`${stem}.json`)
    const boardHash = sha256File(boardPath), metadataHash = sha256File(metadataPath)
    const metadata = JSON.parse(fs.readFileSync(metadataPath, 'utf8'))
    if (metadata.version !== 1 || metadata.role !== 'quality-first-action-reference-board' || metadata.actionId !== 'running' ||
        metadata.referenceLayout !== 'canonical-with-work-contact' || !Array.isArray(metadata.regions) || metadata.regions.length !== 2) return null
    const [identity, contact] = metadata.regions
    if (identity.role !== 'source-detail' || identity.sourceSha256 !== canonical?.sha256 || contact.role !== 'contact-pose' ||
        !/^[a-f0-9]{64}$/.test(contact.sourceSha256 || '')) return null
    const start = await resolveReviewedActionPose({ dataDir, run, canonical, action, keyframeRole: 'start', poseSha256: contact.sourceSha256 })
    if (!start) return null
    const rebuilt = await createWorkPeakReferenceBoard({ dataDir: root, canonicalPath: resolveFile(canonical.relativePath),
      contactPath: start.path, outputPath: path.join(root, `${stem}-verified.png`), metadata: { actionId: 'running' } })
    if (rebuilt.sha256 !== boardHash || !require('node:util').isDeepStrictEqual(JSON.parse(fs.readFileSync(rebuilt.metadataPath, 'utf8')), metadata) ||
        sha256File(boardPath) !== boardHash || sha256File(metadataPath) !== metadataHash || sha256File(start.path) !== start.sha256 ||
        sha256File(resolveFile(canonical.relativePath)) !== canonical.sha256 ||
        start.visualApprovalArtifacts.some(artifact => sha256File(artifact.path) !== artifact.sha256)) return null
    return start
  } catch (_) { /* Incomplete or changed contact evidence must use fresh reviewed generation. */ }
  return null
}

const generateReviewedPoseReference = async ({ generationInput, generateKeyframe, reviewPreparedPose, keyframeRole, decorate = reference => reference, distinctFrom = '' }) => {
  const generate = async (repair = {}) => {
    const result = await generateKeyframe({ ...generationInput, ...repair })
    if (!result?.ok || !result.referenceImage || !result.keyframe?.sha256) {
      throw Object.assign(new Error(keyframeRole === 'start'
        ? 'Action generation requires a quality-approved action start frame'
        : 'Motion reference requires a quality-approved distinct peak pose'), {
        code: keyframeRole === 'start' ? 'video_start_frame_rejected' : 'action_peak_frame_rejected', modelAttempts: result?.modelAttempts || []
      })
    }
    if (distinctFrom && result.keyframe.sha256 === distinctFrom) {
      throw Object.assign(new Error('Peak pose must be distinct from its grounded crouch or screen contact'), { code: 'action_peak_frame_rejected' })
    }
    return decorate({ ...result.referenceImage, sha256: result.keyframe.sha256 })
  }
  const reference = await generate()
  return reviewPreparedPose ? reviewPreparedPose({ reference, keyframeRole, regenerate: generate }) : reference
}

const createVideoStartReferenceResolver = ({ dataDir, run, settings, action, canonical, prepareJump = false, prepareFocusedWork = false,
  videoDirectUse = false, defaultReference = null, generateKeyframe = generateActionKeyframe, reviewPreparedPose = null }) => {
  let pending
  return async () => {
    // Follow-up actions begin at the published default pose. Initial idle uses
    // the canonical. Neither path needs an extra image-model pose or review.
    if (videoDirectUse) return defaultReference && action.actionId !== 'idle' ? await defaultReference() : canonical
    // Pose-specific actions need an engaged first frame: a resting canonical
    // cannot supply either a side contact or a chest-adjacent working limb.
    const jumpStart = prepareJump && action.actionId === 'jumping'
    if (!jumpStart && !['running-right', 'running', 'review'].includes(action.actionId)) return canonical
    const workState = action.actionId === 'running' || action.actionId === 'review'
    pending ||= (async () => {
      if (jumpStart) {
        const restored = await resolveReviewedJumpCrouch({ dataDir, run, canonical, action })
        if (restored) return restored
      }
      if (prepareFocusedWork && action.actionId === 'running') {
        const restored = await resolveReviewedWorkPair({ dataDir, run, canonical, action })
        if (restored) return restored.start
        const contact = await resolveReviewedWorkContact({ dataDir, run, canonical, action })
        if (contact) return contact
      }
      return generateReviewedPoseReference({ generateKeyframe, reviewPreparedPose, keyframeRole: 'start', generationInput: {
      dataDir, run, settings,
      selectedModel: String(settings.model || ''),
      requestedTimeoutMs: resolveCreatorProviderTimeout(settings.timeoutMs),
      appearanceIntent: [],
      action: workState ? {
        ...action,
        name: action.actionId === 'review' ? 'deliberate task inspection' : prepareFocusedWork ? 'stationary focused work with downward head' : 'stationary focused work',
        animationType: 'stationary_loop',
        viewDirection: 'preserve the canonical viewpoint',
        animatedParts: [action.actionId === 'running'
          ? 'one existing lead-side appendage tip rests on the screen interior below the top rim; back toward the viewer and pads toward the screen; rigid tablet screen faces up and stays visible to the viewer like a lap drawing board'
          : 'one existing lead-side appendage tip ready to tap the held task tablet'],
        lockedParts: [...(prepareFocusedWork && action.actionId === 'running' ? ['face design', 'skull width'] : ['head']), ...(action.actionId === 'running' ? ['eye shape'] : ['eyes']), 'beak or mouth', 'feet', 'body proportions', 'identity markings'],
        forbiddenMotion: ['greeting wave', 'outward wing flap', 'walking', 'hopping', 'speaking', 'new hands or fingers', 'additional props or detached objects']
      } : jumpStart ? {
        ...action,
        name: 'grounded jump anticipation',
        animationType: 'vertical_bounce',
        viewDirection: 'preserve the canonical viewpoint',
        animatedParts: ['lower the greeting appendage; deeply bend existing support joints to bring chest and pelvis toward planted feet without shrinking head or torso; quadrupeds bend front elbows and rear hocks, not an upright seated chest'],
        lockedParts: ['face', 'eyes', 'expression', 'identity markings', 'anatomical proportions', 'horizontal root'],
        forbiddenMotion: ['raised greeting appendage', 'wave', 'blink', 'viewpoint change', 'body scaling', 'floating seated pose']
      } : {
        ...action,
        name: 'right-facing in-place running gait',
        animationType: 'locomotion_loop',
        viewDirection: 'strict right-facing side view: body and head both in a 90-degree side profile, not a front or three-quarter view; gaze follows the travel direction',
        animatedParts: ["the source character's existing locomotion limbs and feet; preserve its original biped or quadruped anatomy"],
        lockedParts: [...(Array.isArray(action.fixedParts) ? action.fixedParts : []), 'facial identity in side projection', 'expression', 'body markings'],
        forbiddenMotion: ['front-facing rotation', 'three-quarter rotation', 'wing flap', 'wave', 'blink', 'shuffle', 'hop']
      },
      ...(prepareFocusedWork && action.actionId === 'running' ? { secondaryMotion: ['tilt the existing head down at the neck; aim pupils at the screen controls, not the viewer; preserve face design and skull width'] } : {}),
      keyframeRole: 'start',
      referenceImages: [{ ...canonical, path: path.join(dataDir, canonical.relativePath), role: 'canonical-reference' }]
    } })
    })()
    return pending
  }
}

const createWorkPeakReferenceResolver = ({ dataDir, run, settings, action, canonical, resolveStart, generateKeyframe = generateActionKeyframe,
  createConditioningBoard = createWorkPeakReferenceBoard, reviewPreparedPose = null }) => {
  let pending
  return () => {
    pending ||= (async () => {
      const start = await resolveStart()
      const restored = await resolveReviewedWorkPair({ dataDir, run, canonical, action })
      if (restored && restored.start.sha256 === start.sha256) return restored.peak
      const conditioningBoard = await createConditioningBoard({ dataDir,
        canonicalPath: path.join(dataDir, canonical.relativePath), contactPath: path.join(dataDir, start.relativePath),
        outputPath: path.join(dataDir, `runs/${run.runId}/references/running/peak-conditioning-board.png`), metadata: { actionId: 'running' } })
      return generateReviewedPoseReference({ generateKeyframe, reviewPreparedPose, keyframeRole: 'peak', distinctFrom: start.sha256,
        decorate: reference => ({ ...reference, conditioningBoard, conditioningSource: start }), generationInput: {
        dataDir, run, settings, selectedModel: String(settings.model || ''),
        requestedTimeoutMs: resolveCreatorProviderTimeout(settings.timeoutMs), appearanceIntent: [], keyframeRole: 'peak',
        action: { ...action, name: 'articulated focused work lift', animationType: 'stationary_loop',
          viewDirection: 'preserve the prepared contact viewpoint',
          animatedParts: ['lift only the existing lead appendage tip one paw-height over the screen interior, below chin, pads toward screen; show a clear air gap'],
          lockedParts: ['face design', 'skull width', 'prepared downward head angle', 'eye shape', 'beak or mouth', 'feet', 'body proportions', 'identity markings', 'tablet and opposite gripping appendage'],
          forbiddenMotion: ['greeting wave', 'palm toward viewer', 'new hands or fingers', 'additional props', 'tablet bending or moving', 'lead tip touching screen in this lifted pose'] },
        referenceImages: [{ ...start, path: path.join(dataDir, start.relativePath), role: 'work-contact-conditioning' }],
        referenceInterpretation: { type: 'single-character', primaryRegion: 'complete approved work contact',
          secondaryRegion: '', ignorePresentationLayout: false },
        qualityReferenceImages: [{ ...canonical, path: path.join(dataDir, canonical.relativePath), role: 'canonical-quality-reference' }]
      } })
    })()
    return pending
  }
}

const createJumpPeakReferenceResolver = ({ dataDir, run, settings, action, canonical, resolveStart,
  generateKeyframe = generateActionKeyframe, reviewPreparedPose = null }) => {
  let pending
  return () => {
    pending ||= (async () => {
      const start = await resolveStart()
      const restored = await resolveReviewedJumpPose({ dataDir, run, canonical, action, keyframeRole: 'peak' })
      if (restored && restored.sha256 !== start.sha256) return { ...restored, conditioningSource: start }
      return generateReviewedPoseReference({ generateKeyframe, reviewPreparedPose, keyframeRole: 'peak', distinctFrom: start.sha256,
        decorate: reference => ({ ...reference, conditioningSource: start }), generationInput: { dataDir, run, settings, selectedModel: String(settings.model || ''),
        requestedTimeoutMs: resolveCreatorProviderTimeout(settings.timeoutMs), appearanceIntent: [], keyframeRole: 'peak',
        action: { ...action, name: 'articulated airborne jump apex', animationType: 'vertical_bounce',
          viewDirection: 'preserve the canonical viewpoint',
          animatedParts: ['fold the existing support limbs beneath the torso with feet tucked and no planted support silhouette; lower the greeting appendage; keep fixed skull width and torso length'],
          lockedParts: ['face', 'eyes', 'expression', 'skull width', 'torso length', 'identity markings', 'horizontal root'],
          forbiddenMotion: ['greeting wave', 'rigid seated silhouette moved upward', 'body stretching or scaling', 'extra or missing limbs', 'floor line', 'cast shadow'] },
        referenceImages: [{ ...start, path: path.join(dataDir, start.relativePath), role: 'jump-crouch-conditioning' }],
        referenceInterpretation: { type: 'single-character', primaryRegion: 'complete grounded crouch', secondaryRegion: '', ignorePresentationLayout: false },
        qualityReferenceImages: [{ ...canonical, path: path.join(dataDir, canonical.relativePath), role: 'canonical-quality-reference' }] } })
    })()
    return pending
  }
}

module.exports = {
  createVideoStartReferenceResolver,
  createWorkPeakReferenceResolver,
  createJumpPeakReferenceResolver,
  reviewPreparedWorkPose,
  reviewPreparedActionPose,
  resolveReviewedJumpCrouch,
  resolveReviewedJumpPose,
  resolveReviewedWorkPair
}
