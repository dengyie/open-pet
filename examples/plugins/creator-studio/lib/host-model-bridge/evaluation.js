// Build image evaluation requests and preserve rejection evidence; video remains direct use.

const crypto = require('crypto')
const path = require('path')
const fs = require('fs')
const { createActionEvaluatorBoard, createFinalPackageEvaluatorBoard } = require('../hatch-pet-sprite-review-board')
const { createMotionDriver } = require('../motion-driver-registry')
const { resolveQualityFirstFramePlan } = require('./action-policy')
const { videoDirectUseDecision } = require('../video-use-policy')
const { resolveFinalPackageRepairTargets } = require('../final-package-repair')
const { sha256File } = require('./generation-records')
const { requestHatchPetSpriteEvaluation } = require('./host-rpc')

const requestEvaluationPreservingRejection = async ({ dataDir, request, requestEvaluation }) => {
  const { runId, scope, board } = request
  const reviewIntentSha256 = crypto.createHash('sha256').update(JSON.stringify({
    evaluationContractVersion: 3,
    actionIntent: request.qa?.actionIntent || null, actionIntents: request.qa?.actionIntents || [], poseIntent: request.qa?.poseIntent || ''
  })).digest('hex')
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/.test(String(runId)) || !/^[a-z-]+$/.test(String(scope)) || !/^[a-f0-9]{64}$/.test(String(board?.sha256))) {
    throw new Error('Evaluation evidence binding is invalid')
  }
  // Review semantics are part of the cache identity. Old strict verdicts stay
  // intact while the user-authorized perceptual policy gets its own evidence.
  const evidenceStem = `runs/${runId}/evaluations/${scope}-dynamic-perceptual-v1/${board.sha256}`
  const directory = path.join(dataDir, evidenceStem)
  const paths = fs.existsSync(directory) ? fs.readdirSync(directory).filter(name => /^[a-f0-9]{64}\.json$/.test(name)).sort().map(name => `${evidenceStem}/${name}`) : []
  if (fs.existsSync(path.join(dataDir, `${evidenceStem}.json`))) paths.push(`${evidenceStem}.json`)
  for (const relativePath of paths) {
    const safePath = resolveQualityFirstDataPath({ dataDir, relativePath, label: 'Retained evaluation' })
    const record = JSON.parse(fs.readFileSync(safePath, 'utf8'))
    const retained = record?.evaluation
    if (record.version !== 1 || record.scope !== scope || retained?.boardSha256 !== board.sha256) {
      throw new Error('Retained evaluation evidence binding mismatch')
    }
    if (retained.reviewIntentSha256 === reviewIntentSha256 && retained.gate?.policy === 'dynamic-perceptual-v1' && retained.gate?.ok === false && ['repair', 'reject'].includes(retained.gate.outcome) &&
      retained.schemaVersion === 1 && Number.isFinite(retained.confidence) &&
      retained.scores && Number.isFinite(retained.scores.overall) && Array.isArray(retained.defects)) {
      const safeBoard = resolveQualityFirstDataPath({ dataDir, relativePath: board.relativePath, label: 'Evaluation board' })
      if (sha256File(safeBoard) !== board.sha256) throw new Error('Evaluation board hash mismatch')
      // Reuse only the same pixels reviewed against the same motion contract.
      // Old records without that binding cannot prove which action was judged.
      return { evaluation: retained, gate: retained.gate, evidenceRelativePath: relativePath, reusedRejection: true }
    }
  }
  return requestEvaluation(request)
}

const evaluateQualityFirstActionCandidate = async ({
  dataDir,
  runId,
  actionId,
  action = {},
  sourcePath,
  canonicalPath,
  candidate,
  createBoard = createActionEvaluatorBoard,
  requestEvaluation = requestHatchPetSpriteEvaluation
} = {}) => {
  const motionDriver = createMotionDriver({
    actionId,
    motionPresetId: action.motionPresetId || '',
    motionParameters: action.motionParameters || {}
  })
  const evaluatorBoardPath = path.join(candidate.outputDir, 'evaluator-board.png')
  const board = await createBoard({
    sourcePath,
    canonicalPath,
    candidateFrames: candidate.processed.reviewFrames || candidate.processed.frames,
    runtimeFrames: candidate.processed.reviewFrames ? candidate.processed.frames : [],
    outputPath: evaluatorBoardPath
  })
  const evaluation = await requestEvaluationPreservingRejection({ dataDir, requestEvaluation, request: {
    runId,
    scope: actionId === 'jumping' ? 'airborne-action' : 'grounded-action',
    board: {
      relativePath: path.relative(dataDir, board.path).replace(/\\/g, '/'),
      sha256: board.sha256,
      regions: board.regions
    },
    qa: {
      ...candidate.qa,
      actionIntent: { actionId, loop: motionDriver.loop, frameCount: motionDriver.frameCount, framePlan: resolveCandidateReviewFramePlan({ dataDir, runId, actionId, action, candidate, motionDriver }) }
    }
  } })
  return {
    evaluation: evaluation.evaluation,
    gate: evaluation.gate,
    evaluationEvidenceRelativePath: evaluation.evidenceRelativePath
  }
}

const resolveCandidateReviewFramePlan = ({ dataDir, runId, actionId, action, candidate, motionDriver }) => {
  if (actionId === 'waiting' && candidate.model !== 'canonical-support-rig-v1') {
    const artifacts = (candidate.artifacts || []).filter(item => item.role === 'video-execution-manifest')
    if (artifacts.length > 1) throw new Error('Video review manifest identity is ambiguous')
    const artifact = artifacts[0]
    if (artifact) {
      const relativePath = artifact.relativePath || path.relative(dataDir, artifact.path || '').split(path.sep).join('/')
      if (!relativePath.startsWith(`runs/${runId}/candidates/waiting/`)) throw new Error('Video review manifest scope is invalid')
      const manifestPath = resolveQualityFirstDataPath({ dataDir, relativePath, label: 'Video review manifest' })
      if (fs.realpathSync.native(manifestPath) !== path.resolve(fs.realpathSync.native(dataDir), relativePath)) throw new Error('Video review manifest symlink is invalid')
      if (sha256File(manifestPath) !== artifact.sha256) throw new Error('Video review manifest hash mismatch')
      const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
      if (manifest.schemaVersion !== 1 || manifest.runId !== runId || manifest.actionId !== actionId) throw new Error('Video review manifest scope is invalid')
      // This registered historic prompt requested head observation, not the
      // later low-paw gesture. Never interpret arbitrary prompt text as policy.
      if (manifest.model === 'muse-video' && ['muse-i2v-v2', 'muse-i2v-v3'].includes(manifest.prompt?.version)) {
        return ['neutral patient pose; body and support paws still', 'left head turn and patient observation hold',
          'right head turn and patient observation hold', 'finish the right observation and begin recovering',
          'recover the head toward center', 'exact centered neutral hold; eyes open and mouth unchanged']
          .map((beat, index) => `Frame ${index + 1}: ${beat}.`)
      }
    }
  }
  return resolveQualityFirstFramePlan({ ...action, actionId, framePlan: motionDriver.framePlan, motionParameters: motionDriver.motionParameters })
}

const resolveQualityFirstDataPath = ({ dataDir, relativePath, label }) => {
  const normalized = String(relativePath || '').trim().replace(/\\/g, '/')
  if (!normalized || normalized.startsWith('/') || /^[a-zA-Z]:\//.test(normalized) || normalized.split('/').includes('..')) {
    throw new Error(`${label} path is invalid`)
  }
  const root = path.resolve(dataDir)
  const target = path.resolve(root, normalized)
  const relative = path.relative(root, target)
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative) || !fs.existsSync(target) || !fs.statSync(target).isFile()) {
    throw new Error(`${label} must stay inside the Creator Studio data directory`)
  }
  return target
}

const resolveQualityFirstInputPath = ({ dataDir, filePath, label }) => {
  const root = fs.realpathSync.native(path.resolve(dataDir))
  const target = path.resolve(String(filePath || ''))
  if (!fs.existsSync(target) || !fs.statSync(target).isFile()) throw new Error(`${label} is missing`)
  const realTarget = fs.realpathSync.native(target)
  const relative = path.relative(root, realTarget)
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) {
    throw new Error(`${label} must stay inside the Creator Studio data directory`)
  }
  return realTarget
}

const evaluateQualityFirstFinalPackage = async ({
  dataDir,
  runId,
  sourcePath,
  canonicalPath,
  spritesheetPath,
  atlasQaPath,
  actions = [],
  officialRows = [],
  generationKind = 'image',
  finalPackageActionId,
  finalVisualConfirmation = null,
  requestEvaluation = requestHatchPetSpriteEvaluation
} = {}) => {
  const safeSourcePath = resolveQualityFirstInputPath({ dataDir, filePath: sourcePath, label: 'Quality-first source' })
  const safeCanonicalPath = resolveQualityFirstInputPath({ dataDir, filePath: canonicalPath, label: 'Quality-first canonical' })
  const safeSpritesheetPath = resolveQualityFirstInputPath({ dataDir, filePath: spritesheetPath, label: 'Quality-first atlas' })
  const safeAtlasQaPath = resolveQualityFirstInputPath({ dataDir, filePath: atlasQaPath, label: 'Quality-first atlas QA' })
  const atlasQa = JSON.parse(fs.readFileSync(safeAtlasQaPath, 'utf8'))
  if (generationKind === 'video') return videoDirectUseDecision()
  if (atlasQa?.ok !== true) {
    const error = new Error('Quality-first final package requires passing atlas QA')
    error.code = 'final_package_atlas_qa_failed'
    throw error
  }
  const actionReviewPath = resolveQualityFirstDataPath({
    dataDir,
    relativePath: atlasQa?.visualReview?.contactSheet,
    label: 'Quality-first action review'
  })
  const outputPath = path.join(dataDir, 'runs', String(runId || ''), 'evaluations', 'package-reviews', crypto.randomUUID(), 'final-package-review-board.png')
  const board = await createFinalPackageEvaluatorBoard({
    sourcePath: safeSourcePath,
    canonicalPath: safeCanonicalPath,
    actionReviewPath,
    atlasPath: safeSpritesheetPath,
    availableActionIds: atlasQa?.basicActions?.availableActionIds || [],
    outputPath
  })
  const evaluated = await requestEvaluationPreservingRejection({ dataDir, requestEvaluation, request: {
    runId,
    scope: 'final-package',
    ...(finalPackageActionId ? { finalPackageActionId } : {}),
    board: {
      relativePath: path.relative(dataDir, board.path).replace(/\\/g, '/'),
      sha256: board.sha256,
      regions: board.regions
    },
    qa: {
      ok: true,
      failures: [],
      actionIntents: board.regions.filter(region => region.role === 'final-action-sequence').map(region => {
        const actionId = region.regionId.slice('sequence-'.length)
        const driverActionId = actionId === 'running-left' ? 'running-right' : actionId
        const action = actions.find(entry => entry.actionId === driverActionId)
        const driver = createMotionDriver({ actionId: driverActionId, motionPresetId: action?.motionPresetId || '', motionParameters: action?.motionParameters || {} })
        const row = officialRows.find(entry => entry.actionId === actionId)
        const framePlan = resolveCandidateReviewFramePlan({ dataDir, runId, actionId, action: action || {},
          candidate: { artifacts: row?.reviewArtifacts || [] }, motionDriver: driver })
        return { regionId: region.regionId, actionId, loop: driver.loop, frameCount: driver.frameCount, framePlan }
      }),
      metrics: {
        atlasVisiblePixels: Math.max(0, Number(atlasQa.visiblePixels) || 0),
        availableActionCount: Array.isArray(atlasQa?.basicActions?.availableActionIds)
          ? atlasQa.basicActions.availableActionIds.length
          : 0
      }
    }
  } })
  if (evaluated?.gate?.ok !== true) {
    const failures = Array.isArray(evaluated?.gate?.failures) ? evaluated.gate.failures.map(String).slice(0, 32) : ['final-package-visual-gate-failed']
    const repairTargets = resolveFinalPackageRepairTargets({ evaluation: evaluated?.evaluation, gate: evaluated?.gate, regions: board.regions })
    const qualityWarningCodes = [...new Set(failures)].sort()
    const evidenceSha256 = crypto.createHash('sha256').update(JSON.stringify({
      scope: 'final-package',
      runId,
      boardSha256: board.sha256,
      regions: board.regions,
      spritesheetSha256: sha256File(safeSpritesheetPath),
      gate: evaluated?.gate,
      evaluation: evaluated?.evaluation
    })).digest('hex')
    const canConfirm = ['repair', 'reject'].includes(evaluated?.gate?.outcome)
    if (
      canConfirm &&
      finalVisualConfirmation?.scope === 'final-package' &&
      finalVisualConfirmation.evidenceSha256 === evidenceSha256 &&
      Array.isArray(finalVisualConfirmation.acknowledgedWarningCodes) &&
      JSON.stringify([...new Set(finalVisualConfirmation.acknowledgedWarningCodes)].sort()) === JSON.stringify(qualityWarningCodes)
    ) {
      return {
        gate: evaluated?.gate || { ok: false, outcome: 'repair', failures },
        recommended: false,
        qualityWarningCodes,
        confirmation: { scope: 'final-package', evidenceSha256, acknowledgedWarningCodes: qualityWarningCodes },
        evidenceRelativePath: String(evaluated?.evidenceRelativePath || '').replace(/\\/g, '/'),
        boardRelativePath: path.relative(dataDir, board.path).replace(/\\/g, '/'),
        boardSha256: board.sha256
      }
    }
    const error = new Error(`Quality-first final package visual gate failed: ${failures.join(', ')}`)
    error.code = 'final_package_visual_gate_failed'
    error.retryable = false
    error.gate = evaluated?.gate || null
    error.evidenceRelativePath = String(evaluated?.evidenceRelativePath || '')
    if (canConfirm) error.confirmationEvidence = { scope: 'final-package', evidenceSha256, acknowledgedWarningCodes: qualityWarningCodes }
    error.boardSha256 = board.sha256
    error.boardRelativePath = path.relative(dataDir, board.path).replace(/\\/g, '/')
    error.repairTargets = repairTargets
    throw error
  }
  return {
    gate: evaluated.gate,
    recommended: true,
    qualityWarningCodes: [],
    evidenceRelativePath: String(evaluated.evidenceRelativePath || '').replace(/\\/g, '/'),
    boardRelativePath: path.relative(dataDir, board.path).replace(/\\/g, '/'),
    boardSha256: board.sha256
  }
}

module.exports = {
  evaluateQualityFirstActionCandidate,
  evaluateQualityFirstFinalPackage
}
