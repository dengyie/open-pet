// Assemble the quality-first runtime and orchestrator with explicit module dependencies.

const { isSupportedVideoModel } = require('./video-provider-capabilities')
const { resolveOriginalReferenceImage, isUsableLocalReferenceImage, createProviderReferenceContractError, createSafeRelativePath } = require('./host-model-bridge/references')
const { createSpriteAssetPlan } = require('./sprite-asset-plan')
const path = require('path')
const { getQualityFirstQualityProfile } = require('./pet-generation-quality-profile')
const crypto = require('crypto')
const fs = require('fs')
const sharp = require('./sharp-compat')
const { selectChromaBackground } = require('./chroma-color-policy')
const { measureBodyMask, createCharacterScaleProfile } = require('./character-scale-profile')
const { createProviderImageTask } = require('./provider-image-task')
const { createCanonicalRequestedChanges, createQualityFirstActionCandidateTask } = require('./host-model-bridge/action-policy')
const { compileProviderImagePrompt } = require('./provider-image-prompt-compiler')
const { prepareGeneratedKeyframeOutput, normalizeGeneratedCanonicalOutput, readImageMaskMetrics } = require('./host-model-bridge/image-preparation')
const { createSpriteImageDescriptors } = require('./sprite-image-descriptor')
const { isHatchPetBudgetError } = require('./quality-first-action-runner')
const { writeCandidateRecord, archiveCandidateRevision } = require('./sprite-candidate-store')
const { resolveReusableActionResult, writeActionCheckpoints, readActionCheckpoints } = require('./full-pet-action-checkpoints')
const { validateCanonicalRigRow, renderCanonicalSupportRig, restoreCanonicalRigCandidate, exportCanonicalRigEvidence } = require('./canonical-support-rig')
const { runVideoAction, createVideoCandidateArtifacts, isVideoTechnicalFailure } = require('./video-action-runner')
const { attachVideoFailureEvidence } = require('./video-execution-evidence')
const { resolveLocalVideoReview, nextVideoTaskRecovery } = require('./video-task-recovery')
const { assertVideoDispatchesRecorded } = require('./video-dispatch-recovery')
const { loadReprocessableVideoActionCandidates, loadInterruptedVideoActionCandidates } = require('./interrupted-video-candidates')
const { reviewPreparedPoseWithRepair } = require('./prepared-pose-repair')
const { assertVideoRuntimeFrames } = require('./video-use-policy')
const { createJumpMotionReferenceBoard, createWorkMotionReferenceBoard, createActionReferenceBoard } = require('./action-reference-board')
const { createCharacterAnchorGrid } = require('./character-anchor-grid')
const { createActionCandidateRenderer } = require('./action-candidate-renderer')
const { analyzeSpriteCandidate } = require('./sprite-candidate-qa')
const { processSpriteSheet } = require('./sprite-frame-processor')
const { getOfficialFullPetRow } = require('./full-pet-row-contract')
const { resolvePackageActionRows } = require('./package-action-rows')
const { buildRealAtlasFromGeneratedImage } = require('./real-atlas-builder')
const { PROVIDER_BACKEND } = require('./backend-mode')
const { createCreatorStudioMetadata, writeZip, sha256 } = require('./fake-hatch-pet')
const { createQualityFirstFullPetOrchestrator } = require('./quality-first-full-pet-orchestrator')
const { appendRunLog } = require('./run-store')
const { readHostModelSettings, requestHatchPetSpritePlan } = require('./host-model-bridge/host-rpc')
const { writeJsonFile, generateWithModelFallback, resolveCompiledPromptConstraints, resolveCreatorProviderTimeout, sha256File, collectQualityFirstCandidateArtifacts, loadRetainedQualityFirstActionCandidates, hasHumanCandidateSelection } = require('./host-model-bridge/generation-records')
const { createFailedCanonicalCandidate, generateCanonicalCandidatePool, evaluateCanonicalCandidatePool, generateSelectedFullPetAction } = require('./host-model-bridge/canonical-pool')
const { reviewPreparedActionPose, createVideoStartReferenceResolver, createWorkPeakReferenceResolver, createJumpPeakReferenceResolver } = require('./host-model-bridge/prepared-poses')
const { evaluateQualityFirstActionCandidate, evaluateQualityFirstFinalPackage } = require('./host-model-bridge/evaluation')
const { createQualityFirstRecoveryBundle } = require('./host-model-bridge/recovery-bundle')
const { createFinalizePackage } = require('./quality-first-host-runtime/package-builder')
const { createRunAction } = require('./quality-first-host-runtime/action-execution')
const { createMaterializeActionCandidate } = require('./quality-first-host-runtime/candidate-materializer')
const { createPrepareActionCheckpoint } = require('./quality-first-host-runtime/checkpoint-builder')
const { createReprocessActionCheckpoint } = require('./quality-first-host-runtime/checkpoint-reprocessor')

const createQualityFirstHostRuntime = async ({ dataDir, run, planOverride = null } = {}) => {
  const settings = await readHostModelSettings()
  const videoSettings = settings.videoGeneration && typeof settings.videoGeneration === 'object'
    ? settings.videoGeneration
    : null
  const videoModel = String(videoSettings?.model || '').trim()
  // Candidate provenance names the generation adapter. Settings.provider is
  // its HTTP transport dialect (for example openai-compatible), not its origin.
  const videoProvider = 'mango-api'
  const useVideoActionPipeline = Boolean(videoSettings?.hasApiKey === true && isSupportedVideoModel(videoModel))
  // Processing bindings cover runtime media conversion. Keep video action
  // versions scoped so only work affected by a conversion change is rebuilt.
  const actionProcessorVersion = useVideoActionPipeline ? 13 : 5
  // Scope motion/semantic changes to their actions, preserving accepted rows
  // and the idle-owned scale profile. Mirrored left shares the right version.
  const processorVersionForAction = (actionId) => (
    !useVideoActionPipeline ? (actionId === 'running' ? 39 : actionId === 'jumping' ? 25 : ['running-right', 'running-left'].includes(actionId) ? 10 : ['review', 'waiting'].includes(actionId) ? 6 : actionProcessorVersion)
      : actionId === 'running' ? 27
        : actionId === 'review' ? 20
        : actionId === 'waiting' ? 14
        : actionId === 'jumping' ? 18
        : actionId === 'running-right' || actionId === 'running-left' ? 19
          : actionProcessorVersion
  )
  const sourceReference = resolveOriginalReferenceImage({ dataDir, run })
  const canonicalBackgroundColor = await selectChromaBackground([sourceReference.path])
  if (!isUsableLocalReferenceImage({ dataDir, referenceImage: sourceReference })) {
    throw createProviderReferenceContractError('reference_image_required', 'Quality-first generation requires one usable local reference image')
  }
  const planResult = planOverride ? {
    proposal: null,
    budgetLedger: null
  } : await requestHatchPetSpritePlan({
    runId: run.runId,
    userIntent: run.input?.originalPrompt || run.input?.prompt || ''
  })
  const plannerActions = Array.isArray(planResult.proposal?.actions) ? planResult.proposal.actions : []
  const backendFullPetActions = run?.creatorExecution === 'backend' &&
    run?.generationTask?.mode === 'full-pet' &&
    Array.isArray(run.generationTask.actions)
    ? run.generationTask.actions
        .map((action) => String(action?.actionId || '').trim())
        .filter((actionId) => actionId && actionId !== 'running-left')
    : null
  const selectedPlanActions = backendFullPetActions
    ? (() => {
        const plannedById = new Map(plannerActions.map((action) => [String(action?.actionId || '').trim(), action]))
        return backendFullPetActions.map((actionId) => plannedById.get(actionId) || { actionId })
      })()
    : plannerActions
  const plan = planOverride || createSpriteAssetPlan({
    version: 1,
    revision: 1,
    character: { assetClass: planResult.proposal.assetClass },
    actions: selectedPlanActions,
    qualityProfile: { id: 'pet-generation-default-v2', sourceDatasetId: '' }
  })
  const planRelativePath = `runs/${run.runId}/sprite-plan.json`
  writeJsonFile(path.join(dataDir, planRelativePath), plan)
  const qualityProfile = getQualityFirstQualityProfile()
  const persistedScaleProfilePath = path.join(dataDir, `runs/${run.runId}/character-scale-profile.json`)
  const isHashBoundScaleProfile = (value) => {
    if (!value || typeof value !== 'object' || Array.isArray(value) || !/^[a-f0-9]{64}$/.test(String(value.hash || ''))) return false
    const { hash: recordedHash, ...profileWithoutHash } = value
    return crypto.createHash('sha256').update(JSON.stringify(profileWithoutHash)).digest('hex') === recordedHash
  }
  const readPersistedScaleProfile = () => {
    try {
      const value = JSON.parse(fs.readFileSync(persistedScaleProfilePath, 'utf8'))
      return isHashBoundScaleProfile(value) ? value : null
    } catch (_) {
      return null
    }
  }
  const canonicalMetrics = async (candidate) => {
    const decoded = await sharp(candidate.path).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
    return measureBodyMask({ data: decoded.data, width: decoded.info.width, height: decoded.info.height, characterClass: plan.character.assetClass })
  }
  const generateCanonicalCandidate = async ({ candidateId, diversityProfileId }) => {
    const task = createProviderImageTask({
      taskType: 'character-image',
      backgroundColor: canonicalBackgroundColor,
      stage: 'identity',
      canvas: { width: 1024, height: 1024 },
      referenceRole: sourceReference.role,
      // Identity assets need visible margin around extremities before they can seed
      // the fixed-size action grid. The Provider consistently overfills this task
      // at the old 72% target, so use a conservative occupancy target and explicit
      // padding that leaves room for horns, wings, tails, and antialiasing.
      subject: { count: 1, framing: 'full-body', targetOccupancyPercent: 64, safePaddingPercent: 16, rootAnchor: 'lower-center' },
      strategyId: diversityProfileId,
      requestedChanges: createCanonicalRequestedChanges(diversityProfileId)
    })
    const buildPromptForModel = (model) => {
      const compiled = compileProviderImagePrompt({ task, model })
      return { prompt: compiled.text, promptCompiler: compiled.safeSummary }
    }
    const compiled = buildPromptForModel(String(settings.model || 'gpt-image-2'))
    const promptRelativePath = `runs/${run.runId}/prompts/quality-first/${candidateId}.txt`
    fs.mkdirSync(path.dirname(path.join(dataDir, promptRelativePath)), { recursive: true })
    fs.writeFileSync(path.join(dataDir, promptRelativePath), `${compiled.prompt}\n`)
    try {
      const generated = await generateWithModelFallback({
        settings,
        preferredModel: String(settings.model || ''),
        prompt: compiled.prompt,
        promptCompiler: compiled.promptCompiler,
        buildPromptForModel,
        constraints: resolveCompiledPromptConstraints(compiled),
        requestedTimeoutMs: resolveCreatorProviderTimeout(settings.timeoutMs),
        referenceImages: [sourceReference],
        runId: run.runId,
        traceContext: { runId: run.runId, stage: 'canonical-candidate', candidateId },
        dataRelativeDir: `runs/${run.runId}/candidates/canonical/${candidateId}/raw`
      })
      const outputs = Array.isArray(generated.response?.result?.outputs) ? generated.response.result.outputs : []
      if (outputs.length !== 1) throw new Error('canonical candidate requires exactly one Provider output')
      const output = outputs[0]
      const outputPath = path.join(dataDir, output.dataRelativePath)
      const cutout = await prepareGeneratedKeyframeOutput(outputPath, { referenceInput: sourceReference.path })
      const normalization = cutout.safe
        ? await normalizeGeneratedCanonicalOutput(outputPath)
        : null
      const metrics = await readImageMaskMetrics(outputPath)
      const eligible = cutout.safe && metrics.visiblePixels > 0 && metrics.edgeRatio === 0 && metrics.minPaddingRatio >= 0.05
      const sha256 = sha256File(outputPath)
      const descriptors = await createSpriteImageDescriptors({ imagePath: outputPath })
      return {
        candidateId,
        sha256,
        path: outputPath,
        relativePath: output.dataRelativePath,
        promptRelativePath,
        model: generated.selectedModel,
        eligible,
        score: eligible ? Math.round((1 - metrics.centerOffsetRatio) * 100) : 0,
        canonicalMetrics: await canonicalMetrics({ path: outputPath }),
        normalization,
        descriptors,
        artifacts: [{ role: 'raw-canonical', path: outputPath, sha256 }],
        provider: generated.response?.provider || settings.provider,
        requestId: generated.response?.result?.requestId || generated.attempts?.at(-1)?.requestId || '',
        traceContext: generated.response?.result?.traceContext || { runId: run.runId, stage: 'canonical-candidate', candidateId },
        modelAttempts: generated.attempts,
        failureCodes: eligible ? [] : [cutout.failureCondition || 'canonical-technical-qa-failed']
      }
    } catch (error) {
      if (isHatchPetBudgetError(error)) throw error
      return createFailedCanonicalCandidate({
        candidateId,
        promptRelativePath,
        settings,
        error,
        traceContext: { runId: run.runId, stage: 'canonical-candidate', candidateId },
      })
    }
  }
  const persistCanonicalCandidate = async (candidate) => {
    const artifacts = candidate.path
      ? collectQualityFirstCandidateArtifacts({
          dataDir,
          candidate: { ...candidate, artifacts: [{ role: 'raw-canonical', path: candidate.path, sha256: candidate.sha256 }] }
        })
      : []
    const record = writeCandidateRecord({
      dataDir,
      runId: run.runId,
      scope: 'canonical',
      candidate: {
        ...candidate,
        ...(artifacts.length ? { artifacts } : {})
      }
    })
    candidate.candidateRecordRelativePath = record.relativePath
  }
  const canonicalPool = async () => {
    const pool = await generateCanonicalCandidatePool({
      generateCandidate: generateCanonicalCandidate,
      persistCandidate: persistCanonicalCandidate
    })
    return evaluateCanonicalCandidatePool({
      pool,
      dataDir,
      runId: run.runId,
      sourcePath: sourceReference.path,
      persistCandidate: persistCanonicalCandidate
    })
  }
const runAction = createRunAction({
  analyzeSpriteCandidate,
  archiveCandidateRevision,
  assertVideoDispatchesRecorded,
  assertVideoRuntimeFrames,
  attachVideoFailureEvidence,
  collectQualityFirstCandidateArtifacts,
  compileProviderImagePrompt,
  createActionCandidateRenderer,
  createActionReferenceBoard,
  createCharacterAnchorGrid,
  createJumpMotionReferenceBoard,
  createJumpPeakReferenceResolver,
  createQualityFirstActionCandidateTask,
  createSpriteImageDescriptors,
  createVideoCandidateArtifacts,
  createVideoStartReferenceResolver,
  createWorkMotionReferenceBoard,
  createWorkPeakReferenceResolver,
  crypto,
  dataDir,
  evaluateQualityFirstActionCandidate,
  fs,
  generateSelectedFullPetAction,
  generateWithModelFallback,
  isVideoTechnicalFailure,
  loadInterruptedVideoActionCandidates,
  loadReprocessableVideoActionCandidates,
  loadRetainedQualityFirstActionCandidates,
  nextVideoTaskRecovery,
  path,
  plan,
  processSpriteSheet,
  processorVersionForAction,
  qualityProfile,
  readPersistedScaleProfile,
  renderCanonicalSupportRig,
  resolveCompiledPromptConstraints,
  resolveCreatorProviderTimeout,
  resolveLocalVideoReview,
  resolveReusableActionResult,
  reviewPreparedActionPose,
  reviewPreparedPoseWithRepair,
  run,
  runVideoAction,
  settings,
  sha256File,
  sourceReference,
  useVideoActionPipeline,
  validateCanonicalRigRow,
  videoModel,
  videoProvider,
  writeCandidateRecord
})
const materializeActionCandidate = createMaterializeActionCandidate({
  analyzeSpriteCandidate,
  createSafeRelativePath,
  dataDir,
  fs,
  isHashBoundScaleProfile,
  path,
  plan,
  processSpriteSheet,
  processorVersionForAction,
  restoreCanonicalRigCandidate,
  run,
  sha256File,
  sourceReference
})
const prepareActionCheckpoint = createPrepareActionCheckpoint({
  crypto,
  dataDir,
  fs,
  getOfficialFullPetRow,
  path,
  plan,
  processorVersionForAction,
  qualityProfile,
  run,
  sharp,
  validateCanonicalRigRow
})
  const persistActionResults = async ({ results, canonical, profile }) => {
    if (!Array.isArray(results) || !results.length) throw new Error('Action checkpoint publication requires results')
    const actionIds = results.map(entry => entry?.actionId)
    if (actionIds.some(id => !getOfficialFullPetRow(id)) || new Set(actionIds).size !== actionIds.length) {
      throw new Error('Action checkpoint publication requires unique official actions')
    }
    const prepared = []
    for (const { actionId, result } of results) {
      if (result?.checkpointReused === true) continue
      prepared.push(await prepareActionCheckpoint({ actionId, result, canonical, profile }))
    }
    return prepared.length
      ? writeActionCheckpoints({ dataDir, runId: run.runId, results: prepared })
      : readActionCheckpoints({ dataDir, runId: run.runId }).actions
  }
  const persistActionResult = async ({ actionId, result, canonical, profile }) => {
    const actions = await persistActionResults({ results: [{ actionId, result }], canonical, profile })
    return actions?.[actionId] || null
  }
const finalizePackage = createFinalizePackage({
  PROVIDER_BACKEND,
  buildRealAtlasFromGeneratedImage,
  createCreatorStudioMetadata,
  crypto,
  dataDir,
  evaluateQualityFirstFinalPackage,
  exportCanonicalRigEvidence,
  fs,
  getOfficialFullPetRow,
  hasHumanCandidateSelection,
  path,
  plan,
  processorVersionForAction,
  qualityProfile,
  reprocessCheckpoint: args => reprocessCheckpoint(args),
  resolvePackageActionRows,
  run,
  settings,
  sha256,
  sha256File,
  sourceReference,
  useVideoActionPipeline,
  writeActionCheckpoints,
  writeZip
})
  const persistScaleProfile = async ({ profile }) => {
    const relativePath = `runs/${run.runId}/character-scale-profile.json`
    writeJsonFile(path.join(dataDir, relativePath), profile)
    return { relativePath, hash: String(profile?.hash || '') }
  }
  const mirrorRunningLeft = async ({ source }) => {
    const selected = source?.selectedCandidate
    const sourceFrames = Array.isArray(selected?.processed?.frames) ? selected.processed.frames : []
    const outputDir = path.join(dataDir, `runs/${run.runId}/candidates/running-left/mirror/${crypto.randomUUID()}`)
    fs.mkdirSync(outputDir, { recursive: true })
    const mirroredFrames = []
    for (const [index, frame] of sourceFrames.entries()) {
      const outputPath = path.join(outputDir, `${String(index + 1).padStart(2, '0')}.png`)
      await sharp(frame.path).flop().png().toFile(outputPath)
      mirroredFrames.push({ ...frame, path: outputPath, index })
    }
    return {
      ok: mirroredFrames.length === sourceFrames.length && mirroredFrames.length > 0,
      actionId: 'running-left',
      mirroredFrom: 'running-right',
      processorVersion: processorVersionForAction('running-left'),
      selectedCandidateId: `${source.selectedCandidateId || 'running-right'}-mirror`,
      selectedCandidate: {
        model: selected?.model || '',
        processed: { frames: mirroredFrames },
        qa: { ok: mirroredFrames.length > 0, failures: [] },
        gate: { ok: mirroredFrames.length > 0, outcome: 'pass', failures: [] }
      },
      candidates: []
    }
  }
  const reprocessCheckpoint = createReprocessActionCheckpoint({
    crypto, dataDir, path, run, materializeActionCandidate, mirrorRunningLeft, prepareActionCheckpoint
  })
  const createRecoveryBundle = ({ run: recoveryRun, actionResults, reason }) => createQualityFirstRecoveryBundle({
    dataDir,
    run: recoveryRun,
    actionResults,
    reason
  })
  const createRuntimeCharacterScaleProfile = async ({ canonical, idle }) => {
    if (idle?.checkpointReused === true) {
      const persisted = readPersistedScaleProfile()
      if (persisted) return persisted
    }
    return createCharacterScaleProfile({
      canonicalMetrics: canonical.canonicalMetrics,
      idleMetrics: idle.selectedCandidate?.processed?.metrics?.frames || [],
      characterClass: plan.character.assetClass,
      anchorPolicy: 'compact-contact-root-v1',
      canonicalMasterSha256: canonical.sha256,
      idleCheckpointSha256: idle.selectedCandidateId,
      processorVersion: actionProcessorVersion
    })
  }
  const orchestrator = createQualityFirstFullPetOrchestrator({
    generateCanonicalCandidatePool: canonicalPool,
    runQualityFirstAction: runAction,
    createCharacterScaleProfile: createRuntimeCharacterScaleProfile,
    mirrorRunningLeft,
    persistActionResult,
    persistActionResults,
    persistScaleProfile,
    finalizePackage,
    createRecoveryBundle,
    recordEvent: ({ scope, status, actionId, candidateCount, failureCode, diversityStatus, warningCodes, distinctCandidateCount, evaluatedCandidateCount }) => {
      if (scope !== 'action') return
      const safeActionId = String(actionId || '').replace(/[^A-Za-z0-9:_-]/g, '_').slice(0, 120)
      const event = `quality-first.action.${status}`
      try {
        appendRunLog({
          dataDir,
          runId: run.runId,
          level: status === 'failed' ? 'error' : 'info',
          event,
          message: status === 'started'
            ? `Quality-first action ${safeActionId} generation started`
            : status === 'completed'
              ? `Quality-first action ${safeActionId} generation completed`
              : `Quality-first action ${safeActionId} generation failed`,
          data: {
            actionId: safeActionId,
            ...(Number.isInteger(candidateCount) ? { candidateCount } : {}),
            ...(diversityStatus === 'degraded' || diversityStatus === 'sufficient' ? { diversityStatus } : {}),
            ...(Array.isArray(warningCodes) && warningCodes.length ? { warningCodes: warningCodes.map(String).slice(0, 16) } : {}),
            ...(Number.isFinite(distinctCandidateCount) ? { distinctCandidateCount: Math.max(0, Number(distinctCandidateCount)) } : {}),
            ...(Number.isFinite(evaluatedCandidateCount) ? { evaluatedCandidateCount: Math.max(0, Number(evaluatedCandidateCount)) } : {}),
            ...(status === 'failed' ? { failureCode: String(failureCode || 'action_quality_gate_failed').replace(/[^A-Za-z0-9:_-]/g, '_').slice(0, 120) } : {})
          }
        })
      } catch (_) {
        // Diagnostics are supplementary evidence; a journal write failure must not abort generation.
      }
    },
    now: () => new Date().toISOString()
  })
  return {
    plan,
    actionProcessorVersion,
    processorVersionForAction,
    planResult,
    // Candidate ranking is deterministic and hash-bound; planner output must
    // not turn routine identity selection into a human approval checkpoint.
    requireIdentityReviewBeforeActions: false,
    orchestrator,
    sourceReference,
    planRelativePath,
    createCharacterScaleProfile: createRuntimeCharacterScaleProfile,
    runAction,
    materializeActionCandidate,
    mirrorRunningLeft,
    createRecoveryBundle,
    persistActionResult,
    persistActionResults,
    finalizePackage,
    persistScaleProfile
  }
}

module.exports = {
  createQualityFirstHostRuntime
}
