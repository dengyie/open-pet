// Validate and publish explicit human action-candidate selections.

const { readRun, createGenerationLease, writeRun, createGenerationLeaseHeartbeat, updateRunStatus } = require('../run-store')
const { GENERATED_FULL_PET_ACTION_IDS } = require('../full-pet-basic-actions')
const { createCandidateValidationError, hasCurrentEmbeddedHash, assertCandidateBindingsCurrent, assertRetainedCandidateAssetCurrent, assertRetainedCandidateImageDecodable } = require('./candidate-validation')
const { loadRetainedActionCandidateForSelection, invalidateProfileBoundActionResults, removeGeneratedPackageArtifacts, createQualityFirstActionResultView } = require('./action-result')
const { assertHumanCandidateSelection, createCandidateSelection } = require('../candidate-decision')
const { PROVIDER_BACKEND } = require('../backend-mode')
const { invalidateAllActionCheckpoints, invalidateActionCheckpoint } = require('../full-pet-action-checkpoints')
const { OFFICIAL_FULL_PET_ACTION_IDS } = require('../full-pet-row-contract')
const { createBackendStatus, appendDiagnosticRunLog } = require('./identity-lifecycle')

const acceptQualityFirstActionCandidate = async ({
  dataDir,
  runId,
  actionId,
  candidateId,
  expectedHash,
  qualityOverride = false,
  acknowledgedWarningCodes = [],
  runtime,
  plan,
  profile,
  now = () => new Date().toISOString()
} = {}) => {
  if (!runtime?.materializeActionCandidate || !runtime?.persistActionResult || !runtime?.finalizePackage) {
    throw new Error('Quality-first action candidate selection requires a complete host runtime')
  }
  const run = readRun({ dataDir, runId })
  const normalizedActionId = String(actionId || '').trim()
  if (run.status === 'generating') throw new Error('This character already has a generation in progress')
  const normalizedCandidateId = String(candidateId || '').trim()
  if (!GENERATED_FULL_PET_ACTION_IDS.includes(normalizedActionId)) {
    throw createCandidateValidationError('candidate_binding_stale', 'Requested action candidate does not belong to a generated action')
  }
  if (!['ready_for_review', 'recovery-required', 'failed'].includes(String(run.status || ''))) {
    throw createCandidateValidationError('candidate_binding_stale', 'Action candidate review is not available for this run state')
  }
  const canonical = run.qualityFirst?.acceptedCanonical
  if (!canonical?.candidateId || !canonical?.sha256) {
    throw createCandidateValidationError('candidate_binding_stale', 'Action candidate selection requires an accepted canonical identity')
  }
  const runPlanHash = String(run.qualityFirst?.planHash || '')
  if (runPlanHash && (!hasCurrentEmbeddedHash(plan) || String(plan.hash) !== runPlanHash)) {
    throw createCandidateValidationError('candidate_binding_stale', 'Action candidate selection requires the current sprite plan')
  }
  if (normalizedActionId !== 'idle' && (
    !hasCurrentEmbeddedHash(profile) ||
    String(profile.hash) !== String(run.qualityFirst?.scaleProfileHash || '')
  )) {
    throw createCandidateValidationError('candidate_binding_stale', 'Action candidate selection requires the current scale profile')
  }
  const actionResult = run.qualityFirst?.actionResults?.[normalizedActionId]
  const candidateView = actionResult?.candidates?.find((candidate) => String(candidate?.candidateId || '') === normalizedCandidateId)
  if (!candidateView) throw createCandidateValidationError('candidate_not_found', 'Retained action candidate was not found')
  const candidate = await loadRetainedActionCandidateForSelection({
    dataDir,
    runId,
    actionId: normalizedActionId,
    candidateView
  })
  assertCandidateBindingsCurrent({
    candidate,
    actionId: normalizedActionId,
    plan,
    canonical,
    profile,
    processorVersion: typeof runtime.processorVersionForAction === 'function'
      ? runtime.processorVersionForAction(normalizedActionId)
      : runtime.actionProcessorVersion || 1
  })
  assertHumanCandidateSelection({
    candidate,
    expectedHash,
    qualityOverride,
    acknowledgedWarningCodes
  })
  assertRetainedCandidateAssetCurrent({ dataDir, runId, candidate })
  await assertRetainedCandidateImageDecodable({ dataDir, relativePath: candidate.relativePath })
  const selection = createCandidateSelection({
    candidate,
    expectedHash,
    authority: 'human-override',
    qualityOverride,
    acknowledgedWarningCodes,
    now
  })
  const pendingActionResult = {
    ...actionResult,
    disposition: 'selected-by-human',
    selectedCandidateId: normalizedCandidateId,
    selection,
    candidates: Array.isArray(actionResult?.candidates)
      ? actionResult.candidates.map((entry) => (
          String(entry?.candidateId || '') === normalizedCandidateId
            ? { ...entry, selection }
            : entry
        ))
      : []
  }
  const priorActionResults = normalizedActionId === 'idle'
    ? invalidateProfileBoundActionResults(run.qualityFirst?.actionResults)
    : { ...(run.qualityFirst?.actionResults || {}) }
  if (normalizedActionId === 'running-right') {
    delete priorActionResults['running-left']
  }
  const { package: _stalePackage, ...qualityFirstWithoutStalePackage } = run.qualityFirst || {}
  const pendingQualityFirst = {
    ...qualityFirstWithoutStalePackage,
    actionResults: {
      ...priorActionResults,
      [normalizedActionId]: pendingActionResult
    },
    ...(normalizedActionId === 'idle' ? { scaleProfileHash: '' } : {})
  }
  const startedAt = now()
  const lease = createGenerationLease({ commandId: 'accept-action-candidate', startedAt, leaseId: `${runId}-accept-action-candidate-${startedAt}` })
  const generatingRun = {
    ...run,
    status: 'generating',
    currentStep: normalizedActionId,
    artifacts: removeGeneratedPackageArtifacts(run.artifacts),
    reviewStatus: 'pending',
    importStatus: 'not-imported',
    generationLease: lease,
    qualityFirst: pendingQualityFirst,
    backendStatus: createBackendStatus({ backend: PROVIDER_BACKEND, state: 'running', message: `Applying retained ${normalizedActionId} candidate`, updatedAt: startedAt })
  }
  writeRun({ dataDir, run: generatingRun })
  let durableSelectionRun = generatingRun
  const stopLeaseHeartbeat = createGenerationLeaseHeartbeat({ dataDir, runId, leaseId: lease.leaseId, now })
  appendDiagnosticRunLog({ dataDir, runId, event: 'quality-first.action.selection-started', message: `Applying retained action candidate for ${normalizedActionId}`, data: { actionId: normalizedActionId, candidateId: normalizedCandidateId }, now })
  try {
    if (normalizedActionId === 'idle') {
      invalidateAllActionCheckpoints({ dataDir, runId, reason: 'human-idle-candidate-selection', now })
    } else {
      invalidateActionCheckpoint({ dataDir, runId, actionId: normalizedActionId, reason: 'human-candidate-selection', now })
      if (normalizedActionId === 'running-right') {
        invalidateActionCheckpoint({ dataDir, runId, actionId: 'running-left', reason: 'human-running-mirror-selection', now })
      }
    }
    const materialized = await runtime.materializeActionCandidate({
      actionId: normalizedActionId,
      candidate: { ...candidate, selection },
      canonical,
      profile,
      plan
    })
    if (materialized?.ok !== true || materialized?.selectedCandidateId !== normalizedCandidateId) {
      throw createCandidateValidationError('override_checkpoint_rebuild_failed', 'Retained action candidate could not be materialized')
    }
    const materializedSelectedCandidate = { ...(materialized.selectedCandidate || candidate), selection }
    const retainedCandidates = Array.isArray(actionResult?.candidates)
      ? actionResult.candidates.map((entry) => (
          String(entry?.candidateId || '') === normalizedCandidateId
            ? { ...entry, ...materializedSelectedCandidate, selection }
            : entry
        ))
      : []
    if (!retainedCandidates.some((entry) => String(entry?.candidateId || '') === normalizedCandidateId)) {
      retainedCandidates.push(materializedSelectedCandidate)
    }
    const selectedResult = {
      ...materialized,
      selection,
      selectedCandidate: materializedSelectedCandidate,
      candidates: retainedCandidates
    }
    let effectiveProfile = profile
    if (normalizedActionId === 'idle') {
      if (!runtime?.createCharacterScaleProfile || !runtime?.persistScaleProfile) {
        throw createCandidateValidationError('override_checkpoint_rebuild_failed', 'Idle candidate selection requires scale-profile reconstruction')
      }
      effectiveProfile = await runtime.createCharacterScaleProfile({ canonical, idle: selectedResult })
      if (!effectiveProfile?.hash) {
        throw createCandidateValidationError('override_checkpoint_rebuild_failed', 'Idle candidate selection produced an invalid scale profile')
      }
      await runtime.persistScaleProfile({ profile: effectiveProfile, canonical, idle: selectedResult })
    }
    await runtime.persistActionResult({ actionId: normalizedActionId, result: selectedResult, canonical, profile: effectiveProfile })
    const actionResults = {
      ...priorActionResults,
      [normalizedActionId]: createQualityFirstActionResultView(selectedResult)
    }
    const persistSelectionProgress = () => {
      const nextRun = {
        ...durableSelectionRun,
        updatedAt: now(),
        qualityFirst: {
          ...durableSelectionRun.qualityFirst,
          actionResults: { ...actionResults },
          ...(effectiveProfile?.hash ? { scaleProfileHash: effectiveProfile.hash } : {}),
          omittedActionIds: OFFICIAL_FULL_PET_ACTION_IDS.filter(id => actionResults[id]?.ok !== true)
        }
      }
      writeRun({ dataDir, run: nextRun })
      durableSelectionRun = nextRun
    }
    persistSelectionProgress()
    if (normalizedActionId === 'running-right') {
      if (!runtime?.mirrorRunningLeft) {
        throw createCandidateValidationError('override_checkpoint_rebuild_failed', 'Running-right candidate selection requires mirror reconstruction')
      }
      const mirrored = await runtime.mirrorRunningLeft({ source: selectedResult, profile: effectiveProfile, canonical })
      if (mirrored?.ok !== true) {
        throw createCandidateValidationError('override_checkpoint_rebuild_failed', 'Running-left mirror reconstruction failed')
      }
      await runtime.persistActionResult({ actionId: 'running-left', result: mirrored, canonical, profile: effectiveProfile })
      actionResults['running-left'] = createQualityFirstActionResultView(mirrored)
      persistSelectionProgress()
    }
    const packageResult = actionResults.idle?.ok === true
      ? await runtime.finalizePackage({ run, canonical, profile: effectiveProfile, actionResults })
      : null
    if (actionResults.idle?.ok === true && (!packageResult?.artifacts || typeof packageResult.artifacts !== 'object')) {
      throw createCandidateValidationError('override_checkpoint_rebuild_failed', 'Final package artifacts are missing after action selection')
    }
    const { artifacts: packageArtifacts, ...publicPackageResult } = packageResult || {}
    const completedAt = now()
    const completedRun = {
      ...durableSelectionRun,
      ...(packageArtifacts ? { artifacts: { ...(durableSelectionRun.artifacts || {}), ...packageArtifacts } } : {}),
      status: actionResults.idle?.ok === true ? 'ready_for_review' : 'recovery-required',
      currentStep: actionResults.idle?.ok === true ? 'review' : 'recovery',
      reviewStatus: actionResults.idle?.ok === true ? 'pending' : 'recovery-required',
      importStatus: 'not-imported',
      generationLease: undefined,
      updatedAt: completedAt,
      backendStatus: createBackendStatus({
        backend: PROVIDER_BACKEND,
        state: actionResults.idle?.ok === true ? 'ready' : 'recovery-required',
        message: `Retained ${normalizedActionId} candidate applied`,
        updatedAt: completedAt
      }),
      qualityFirst: {
        ...durableSelectionRun.qualityFirst,
        phase: actionResults.idle?.ok === true ? 'ready_for_review' : 'recovery-required',
        actionResults,
        ...(effectiveProfile?.hash ? { scaleProfileHash: effectiveProfile.hash } : {}),
        ...(packageResult ? { package: publicPackageResult } : {}),
        nextAction: actionResults.idle?.ok === true ? 'human-review' : 'select-or-retry-idle'
      }
    }
    writeRun({ dataDir, run: completedRun })
    appendDiagnosticRunLog({ dataDir, runId, event: 'quality-first.action.selected', message: `Retained action candidate applied for ${normalizedActionId}`, data: { actionId: normalizedActionId, candidateId: normalizedCandidateId, qualityOverride: selection.qualityOverride }, now })
    return { outputDir: '', bundlePath: '', sha256: '', run: completedRun }
  } catch (error) {
    const failedAt = now()
    const failureCode = String(error?.code || 'override_checkpoint_rebuild_failed').replace(/[^A-Za-z0-9:_-]/g, '_').slice(0, 120)
    updateRunStatus({
      dataDir,
      runId,
      status: 'recovery-required',
      patch: {
        generationLease: undefined,
        currentStep: 'recovery',
        error: error.message,
        backendStatus: createBackendStatus({ backend: PROVIDER_BACKEND, state: 'recovery-required', message: error.message, updatedAt: failedAt }),
        qualityFirst: { ...durableSelectionRun.qualityFirst, phase: 'recovery-required', failureCode, nextAction: 'select-or-retry-action' }
      },
      now: () => failedAt
    })
    appendDiagnosticRunLog({ dataDir, runId, level: 'error', event: 'quality-first.action.selection-failed', message: `Retained action candidate selection failed for ${normalizedActionId}`, data: { actionId: normalizedActionId, candidateId: normalizedCandidateId, failureCode }, now: () => failedAt })
    throw error
  } finally {
    stopLeaseHeartbeat()
  }
}

module.exports = {
  acceptQualityFirstActionCandidate
}
