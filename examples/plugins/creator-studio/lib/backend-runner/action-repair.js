// Retry one action and bounded package repair under the caller-owned lease.

const { createCandidateValidationError } = require('./candidate-validation')
const { readRun, createGenerationLease, writeRun, createGenerationLeaseHeartbeat, updateRunStatus } = require('../run-store')
const { GENERATED_FULL_PET_ACTION_IDS } = require('../full-pet-basic-actions')
const path = require('path')
const fs = require('fs')
const { archiveRepairEvidence, restoreActionRepairState } = require('./repair-evidence')
const { readActionCheckpoints, invalidateActionCheckpoint, hasRejectedRunningPair, canResumeRunningMirrorPackaging, RUNNING_PAIR_ATLAS_FAILURE } = require('../full-pet-action-checkpoints')
const { PROVIDER_BACKEND } = require('../backend-mode')
const { createQualityFirstActionResultView, removeGeneratedPackageArtifacts } = require('./action-result')
const { OFFICIAL_FULL_PET_ACTION_IDS } = require('../full-pet-row-contract')
const crypto = require('node:crypto')
const { finalizePackageWithRepair, assertFinalPackageArtifacts } = require('../final-package-workflow')
const { createBackendStatus, appendDiagnosticRunLog } = require('./identity-lifecycle')

const WINDOWS_RETRY_CODES = new Set(['EPERM', 'EACCES', 'EBUSY'])
const RETRY_WAIT = new Int32Array(new SharedArrayBuffer(4))
const renameSyncWithWindowsRetry = (sourcePath, targetPath) => {
  for (let attempt = 0; ; attempt += 1) {
    try { fs.renameSync(sourcePath, targetPath); return } catch (error) {
      if (process.platform !== 'win32' || attempt >= 4 || !WINDOWS_RETRY_CODES.has(error?.code)) throw error
      Atomics.wait(RETRY_WAIT, 0, 0, 15 * (attempt + 1))
    }
  }
}

const reconcileUnreportedRunningRows = async ({ dataDir, runId, runtime, canonical, profile, actionResults }) => {
  if (typeof runtime?.loadActionCheckpoint !== 'function') return []
  const runningRows = ['running-right', 'running-left']
  const missing = runningRows.filter((actionId) => !Object.hasOwn(actionResults, actionId))
  if (!missing.length || runningRows.some((actionId) => Object.hasOwn(actionResults, actionId) && actionResults[actionId]?.ok !== true)) return []
  const checkpoints = readActionCheckpoints({ dataDir, runId }).actions
  if (!missing.every((actionId) => checkpoints?.[actionId]?.ok === true)) return []
  const recovered = await Promise.all(missing.map((actionId) => runtime.loadActionCheckpoint({ actionId, canonical, profile })))
  if (!recovered.every((result) => result?.ok === true)) return []
  missing.forEach((actionId, index) => { actionResults[actionId] = createQualityFirstActionResultView(recovered[index]) })
  return missing
}

const finalizeRepairPackage = async ({ runtime, optionalRows, ...options }) => {
  try {
    return await runtime.finalizePackage(options)
  } catch (error) {
    if (error?.code !== 'official_full_pet_row_qa_failed' || !optionalRows.includes(error.actionId)) throw error
    for (const actionId of ['running-right', 'running-left']) {
      options.actionResults[actionId] = createQualityFirstActionResultView({
        actionId, disposition: 'omitted', failureCode: RUNNING_PAIR_ATLAS_FAILURE
      })
    }
    return runtime.finalizePackage(options)
  }
}

const isHatchBudgetFailure = code => /^hatch_pet_.*_budget_exhausted$/.test(code)

const runQualityFirstActionRepair = async ({
  dataDir,
  runId,
  actionId,
  retainedCandidateId,
  runtime,
  plan,
  profile,
  now = () => new Date().toISOString()
} = {}) => {
  const normalizedActionId = String(actionId || '').trim()
  const mirrorOnly = normalizedActionId === 'running-left'
  if (!(mirrorOnly ? runtime?.loadActionCheckpoint && runtime?.mirrorRunningLeft : runtime?.runAction) || !runtime?.persistActionResult || !runtime?.finalizePackage) {
    throw new Error('Quality-first action repair requires a complete host runtime')
  }
  if (retainedCandidateId !== undefined && (typeof retainedCandidateId !== 'string' ||
    !/^video-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}-[1-9]\d*$/i.test(retainedCandidateId))) {
    throw createCandidateValidationError('video_recovery_invalid', 'Retained video candidate ID is invalid')
  }
  const run = readRun({ dataDir, runId })
  if (run.generationTask?.pipeline !== 'quality-first-v1' || run.generationTask?.mode !== 'full-pet') {
    throw new Error('Quality-first action repair requires a quality-first full-pet run')
  }
  if (!mirrorOnly && !GENERATED_FULL_PET_ACTION_IDS.includes(normalizedActionId)) {
    throw new Error(normalizedActionId === 'running-left'
      ? 'Creator Studio running-left repair must regenerate running-right and derive its mirror'
      : `Creator Studio cannot repair unknown generated action: ${normalizedActionId || '(missing)'}`)
  }
  const canonical = run.qualityFirst?.acceptedCanonical
  if (!canonical?.candidateId || !canonical?.sha256) {
    throw new Error('Quality-first action repair requires accepted canonical identity')
  }
  if (normalizedActionId !== 'idle' && !profile?.hash) {
    throw new Error('Quality-first non-idle action repair requires a scale profile')
  }
  if (normalizedActionId === 'idle' && !profile?.hash && (
    typeof runtime.createCharacterScaleProfile !== 'function' || typeof runtime.persistScaleProfile !== 'function'
  )) {
    throw new Error('Quality-first idle recovery requires scale-profile reconstruction support')
  }
  let mirrorSource
  let savedMirror
  const rejectedRunningPair = hasRejectedRunningPair(run)
  if (mirrorOnly) {
    if (rejectedRunningPair) throw new Error('Creator Studio running pair failed atlas QA; regenerate running-right')
    const checkpoints = readActionCheckpoints({ dataDir, runId }).actions
    const resumePackaging = canResumeRunningMirrorPackaging({ run, checkpoints })
    if (!['failed', 'cancelled', 'ready_for_review', 'recovery-required'].includes(run.status) ||
      ((run.qualityFirst?.actionResults?.['running-left']?.ok === true || checkpoints?.['running-left']?.ok === true) &&
        !resumePackaging)) {
      throw new Error('Creator Studio mirror recovery requires a missing running-left row')
    }
    mirrorSource = await runtime.loadActionCheckpoint({ actionId: 'running-right', canonical, profile })
    if (mirrorSource?.ok !== true) throw new Error('Creator Studio mirror recovery requires a valid running-right checkpoint')
    if (resumePackaging) {
      savedMirror = await runtime.loadActionCheckpoint({ actionId: 'running-left', canonical, profile })
      if (savedMirror?.ok !== true) throw new Error('Creator Studio packaging recovery requires a valid running-left checkpoint')
    }
  }
  const startedAt = now()
  const checkpointFile = path.join(dataDir, 'runs', runId, 'full-pet-action-checkpoints.json')
  const acceptedCheckpointBytes = run.qualityFirst?.actionResults?.[normalizedActionId]?.ok === true && fs.existsSync(checkpointFile)
    ? fs.readFileSync(checkpointFile) : null
  const evidenceArchive = archiveRepairEvidence({ dataDir, run, scope: 'action', actionId: normalizedActionId, archivedAt: startedAt,
    localReview: retainedCandidateId !== undefined })
  // Interrupted finalization may leave an accepted checkpoint ahead of the
  // public run. The host revalidates all bindings/assets before reusing it;
  // stale checkpoints still fall through to normal generation.
  const unreportedCheckpoint = !(normalizedActionId === 'running-right' && rejectedRunningPair) && run.qualityFirst?.actionResults?.[normalizedActionId]?.ok !== true &&
    readActionCheckpoints({ dataDir, runId }).actions?.[normalizedActionId]?.ok === true
  const replacingAcceptedAction = run.qualityFirst?.actionResults?.[normalizedActionId]?.ok === true
  if (!mirrorOnly && !unreportedCheckpoint && !replacingAcceptedAction) {
    invalidateActionCheckpoint({ dataDir, runId, actionId: normalizedActionId, reason: 'quality-first-action-repair', now })
  }
  if (normalizedActionId === 'running-right' && !replacingAcceptedAction) {
    invalidateActionCheckpoint({ dataDir, runId, actionId: 'running-left', reason: 'quality-first-running-mirror-repair', now })
  }
  const lease = createGenerationLease({ commandId: 'retry-action', startedAt, leaseId: `${runId}-retry-action-${startedAt}` })
  const generatingRun = {
    ...run,
    status: 'generating',
    currentStep: normalizedActionId,
    generationLease: lease,
    qualityFirst: {
      ...run.qualityFirst,
      phase: normalizedActionId === 'idle' ? 'generating-idle' : 'generating-actions',
      nextAction: normalizedActionId === 'idle' ? 'generate-idle' : 'generate-actions'
    },
    backendStatus: createBackendStatus({ backend: PROVIDER_BACKEND, state: 'running', message: `Regenerating ${normalizedActionId}`, updatedAt: startedAt })
  }
  writeRun({ dataDir, run: generatingRun })
  const stopLeaseHeartbeat = createGenerationLeaseHeartbeat({ dataDir, runId, leaseId: lease.leaseId, now })
  appendDiagnosticRunLog({ dataDir, runId, event: 'quality-first.action.repair-started', message: `Quality-first action ${normalizedActionId} repair started`, data: { actionId: normalizedActionId }, now })
  let actionResultAvailable = false
  let reusedUnreportedCheckpoint = false
  const retainPreviousAction = ({ failureCode, message }) => {
    const retained = {
      ...run, generationLease: undefined, updatedAt: now(),
      backendStatus: createBackendStatus({ backend: PROVIDER_BACKEND, state: 'ready', message, updatedAt: now() }),
      qualityFirst: { ...run.qualityFirst, lastActionAttempt: {
        actionId: normalizedActionId, ok: false, retainedPrevious: true, failureCode, evidenceArchive, completedAt: now()
      } }
    }
    writeRun({ dataDir, run: retained })
    return retained
  }
  try {
    let effectiveProfile = profile
    const priorActionResult = run.qualityFirst?.actionResults?.[normalizedActionId]
    const failureCodes = [...new Set([
      ...(Array.isArray(priorActionResult?.failureCodes) ? priorActionResult.failureCodes : []),
      ...(Array.isArray(priorActionResult?.candidates) ? priorActionResult.candidates.flatMap((candidate) => [
        ...(Array.isArray(candidate?.failureCodes) ? candidate.failureCodes : []),
        ...(Array.isArray(candidate?.qualityWarningCodes) ? candidate.qualityWarningCodes : [])
      ]) : [])
    ].map((code) => String(code || '').trim()).filter((code) => /^[a-z0-9][a-z0-9:_-]{0,119}$/i.test(code)))].slice(0, 32)
    const result = mirrorOnly ? savedMirror || await runtime.mirrorRunningLeft({ source: mirrorSource, profile: effectiveProfile, canonical }) : await runtime.runAction({ actionId: normalizedActionId, canonical, profile: effectiveProfile, plan,
      failureCodes,
      ...(normalizedActionId === 'running-right' && !unreportedCheckpoint ? { reuseCheckpoint: false } : {}),
      ...(replacingAcceptedAction && retainedCandidateId === undefined ? { forceNewVideoBatch: true } : {}),
      reasonDirectedRepair: retainedCandidateId === undefined && !unreportedCheckpoint &&
        priorActionResult?.ok === false && failureCodes.some((code) => /^visual-(?:defect|score)-/.test(code)),
      ...(retainedCandidateId !== undefined ? { retainedCandidateId } : {}) })
    if (mirrorOnly && result?.ok !== true) throw new Error('Creator Studio could not derive the running-left row')
    reusedUnreportedCheckpoint = !savedMirror && unreportedCheckpoint && result?.checkpointReused === true
    actionResultAvailable = true
    if (replacingAcceptedAction && result?.ok !== true) {
      const retained = retainPreviousAction({ failureCode: String(result?.failureCode || 'action_generation_failed'),
        message: `Replacement ${normalizedActionId} failed; previous action remains available` })
      appendDiagnosticRunLog({ dataDir, runId, level: 'warn', event: 'quality-first.action.replacement-retained',
        message: 'Unusable replacement retained the previous action and package', data: { actionId: normalizedActionId, evidenceArchive }, now })
      return { outputDir: '', bundlePath: '', sha256: '', run: retained, repair: { scope: 'action', actionId: normalizedActionId, evidenceArchive, retainedPrevious: true } }
    }
    if (normalizedActionId === 'idle' && result?.ok === true && !effectiveProfile?.hash) {
      effectiveProfile = await runtime.createCharacterScaleProfile({ canonical, idle: result })
      if (!effectiveProfile?.hash) throw new Error('Quality-first idle recovery produced an invalid scale profile')
      await runtime.persistScaleProfile({ profile: effectiveProfile, canonical, idle: result })
    }
    if (!savedMirror) await runtime.persistActionResult({ actionId: normalizedActionId, result, canonical, profile: effectiveProfile })
    let actionResults = {
      ...(run.qualityFirst?.actionResults || {}),
      [normalizedActionId]: savedMirror && run.qualityFirst?.actionResults?.[normalizedActionId]?.ok === true
        ? run.qualityFirst.actionResults[normalizedActionId] : createQualityFirstActionResultView(result)
    }
    if (mirrorOnly && actionResults['running-right']?.ok !== true) {
      actionResults['running-right'] = createQualityFirstActionResultView(mirrorSource)
    }
    if (normalizedActionId === 'running-right') {
      actionResults['running-left'] = createQualityFirstActionResultView({
        ok: false, actionId: 'running-left', disposition: 'omitted', failureCode: 'source_action_pending'
      })
    }
    // Each checkpoint is durable before dependent work starts. Keep the public
    // run aligned even when mirroring or package evaluation later fails.
    const { package: _stalePackage, ...pendingQualityFirst } = generatingRun.qualityFirst
    const persistActionProgress = () => writeRun({ dataDir, run: {
      ...generatingRun,
      artifacts: removeGeneratedPackageArtifacts(generatingRun.artifacts),
      qualityFirst: {
        ...pendingQualityFirst,
        actionResults,
        ...(effectiveProfile?.hash ? { scaleProfileHash: effectiveProfile.hash } : {}),
        omittedActionIds: OFFICIAL_FULL_PET_ACTION_IDS.filter((id) => actionResults[id]?.ok !== true)
      }
    } })
    persistActionProgress()
    if (normalizedActionId === 'running-right' && result?.ok === true) {
      if (typeof runtime.mirrorRunningLeft !== 'function') throw new Error('Quality-first running-right repair requires mirror runtime')
      const mirrored = await runtime.mirrorRunningLeft({ source: result, profile: effectiveProfile, canonical })
      await runtime.persistActionResult({ actionId: 'running-left', result: mirrored, canonical, profile: effectiveProfile })
      actionResults['running-left'] = createQualityFirstActionResultView(mirrored)
      persistActionProgress()
    } else if (normalizedActionId === 'running-right') {
      actionResults['running-left'] = createQualityFirstActionResultView({
        ok: false,
        actionId: 'running-left',
        disposition: 'omitted',
        failureCode: 'source_action_rejected'
      })
      persistActionProgress()
    }
    const idleOk = normalizedActionId === 'idle' ? result?.ok === true : actionResults.idle?.ok === true
    const optionalRows = idleOk ? await reconcileUnreportedRunningRows({ dataDir, runId, runtime, canonical, profile: effectiveProfile, actionResults }) : []
    // A rejected missing action cannot change the accepted atlas. Preserve its
    // existing evaluation (including rejection) instead of paying to rescore it.
    const previousPackage = run.qualityFirst?.package
    const retainedActions = previousPackage?.basicActions?.availableActionIds
    const acceptedActions = OFFICIAL_FULL_PET_ACTION_IDS.filter(id => actionResults[id]?.ok === true)
    const retainedPackageCurrent = result?.ok !== true &&
      run.qualityFirst?.actionResults?.[normalizedActionId]?.ok !== true &&
      Array.isArray(retainedActions) && retainedActions.length === acceptedActions.length &&
      acceptedActions.every(id => retainedActions.includes(id)) &&
      typeof previousPackage?.visualEvaluation?.gate?.ok === 'boolean' &&
      [['spritesheetRelativePath', 'spritesheetSha256'], ['bundleRelativePath', 'bundleSha256']].every(([pathKey, hashKey]) => {
        try {
          const relativePath = previousPackage[pathKey]
          if (typeof relativePath !== 'string' || !relativePath.startsWith(`runs/${runId}/`) || relativePath.split(/[\\/]/).includes('..')) return false
          const root = path.join(fs.realpathSync.native(dataDir), 'runs', runId)
          const file = fs.realpathSync.native(path.resolve(dataDir, relativePath))
          if (!file.startsWith(`${root}${path.sep}`) || !fs.statSync(file).isFile()) return false
          return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex') === previousPackage[hashKey]
        } catch (_) { return false }
      })
    let packageResult = null
    let packageRun = readRun({ dataDir, runId })
    if (idleOk) {
      if (retainedPackageCurrent) {
        packageResult = { ...previousPackage, artifacts: run.artifacts || {} }
      } else {
        const finalized = await finalizePackageWithRepair({
          run: packageRun, canonical, profile: effectiveProfile, actionResults, finalPackageActionId: normalizedActionId,
          repairableActionIds: GENERATED_FULL_PET_ACTION_IDS,
          finalizePackage: args => finalizeRepairPackage({ runtime, optionalRows, ...args }),
          runAction: args => runtime.runAction({ ...args, plan }),
          mirrorRunningLeft: typeof runtime.mirrorRunningLeft === 'function' ? args => runtime.mirrorRunningLeft(args) : null,
          persistActionResult: args => runtime.persistActionResult(args),
          persistActionResults: typeof runtime.persistActionResults === 'function' ? args => runtime.persistActionResults(args) : null,
          persistRunState: nextRun => writeRun({ dataDir, run: nextRun }),
          serializeActionResult: createQualityFirstActionResultView, now
        })
        packageResult = finalized.packageResult
        packageRun = finalized.run
        actionResults = finalized.actionResults
      }
    }
    if (idleOk) assertFinalPackageArtifacts(packageResult)
    const { artifacts: packageArtifacts, ...publicPackageResult } = packageResult && typeof packageResult === 'object'
      ? packageResult
      : {}
    const recovery = !idleOk && typeof runtime.createRecoveryBundle === 'function'
      ? await runtime.createRecoveryBundle({ run, actionResults, reason: 'idle_generation_failed' })
      : null
    const status = idleOk ? 'ready_for_review' : 'recovery-required'
    const actionAccepted = result?.ok === true
    const completedRun = {
      ...generatingRun,
      ...(packageArtifacts && typeof packageArtifacts === 'object'
        ? { artifacts: { ...(generatingRun.artifacts || {}), ...packageArtifacts } }
        : {}),
      status,
      error: '',
      currentStep: status === 'ready_for_review' ? 'review' : 'recovery',
      reviewStatus: status === 'ready_for_review' ? 'pending' : 'recovery-required',
      generationLease: undefined,
      backendStatus: createBackendStatus({
        backend: PROVIDER_BACKEND,
        state: status === 'ready_for_review' ? 'ready' : 'recovery-required',
        message: actionAccepted ? `Action ${normalizedActionId} repaired` : `Action ${normalizedActionId} still requires quality review`,
        updatedAt: now()
      }),
      qualityFirst: {
        ...packageRun.qualityFirst,
        phase: status === 'ready_for_review' ? 'ready_for_review' : 'recovery-required',
        actionResults,
        lastActionAttempt: { actionId: normalizedActionId, ok: actionAccepted, failureCode: actionAccepted ? '' : String(result?.failureCode || 'action_quality_gate_failed'), completedAt: now(), evidenceArchive },
        ...(packageResult ? { package: publicPackageResult } : {}),
        ...(status === 'ready_for_review'
          ? { omittedActionIds: [...(publicPackageResult?.basicActions?.omittedActionIds || [])] }
          : {}),
        ...(recovery ? { recovery } : {}),
        nextAction: status === 'ready_for_review' ? 'human-review' : 'export-recovery-bundle'
      }
    }
    writeRun({ dataDir, run: completedRun })
    appendDiagnosticRunLog({
      dataDir,
      runId,
      level: actionAccepted ? 'info' : 'warn',
      event: actionAccepted ? 'quality-first.action.repaired' : 'quality-first.action.repair-rejected',
      message: actionAccepted ? `Quality-first action ${normalizedActionId} repair completed` : `Quality-first action ${normalizedActionId} did not pass quality review`,
      data: {
        actionId: normalizedActionId,
        evidenceArchive,
        ...(!actionAccepted ? { failureCode: String(result?.failureCode || 'action_quality_gate_failed') } : {})
      },
      now
    })
    return { outputDir: '', bundlePath: '', sha256: '', run: completedRun, repair: { scope: 'action', actionId: normalizedActionId, evidenceArchive } }
  } catch (error) {
    appendDiagnosticRunLog({ dataDir, runId, level: 'error', event: 'quality-first.action.repair-failed', message: `Quality-first action ${normalizedActionId} repair failed`, data: { actionId: normalizedActionId, failureCode: String(error?.code || 'action_repair_failed').replace(/[^A-Za-z0-9:_-]/g, '_').slice(0, 120) }, now })
    const failureCode = String(error?.code || 'action_repair_failed').replace(/[^A-Za-z0-9:_-]/g, '_').slice(0, 120)
    if (replacingAcceptedAction) {
      if (acceptedCheckpointBytes) {
        const temporary = `${checkpointFile}.restore-${process.pid}`
        fs.writeFileSync(temporary, acceptedCheckpointBytes)
        renameSyncWithWindowsRetry(temporary, checkpointFile)
      }
      retainPreviousAction({ failureCode, message: `Replacement ${normalizedActionId} failed; previous action remains available` })
      appendDiagnosticRunLog({ dataDir, runId, level: 'warn', event: 'quality-first.action.replacement-retained',
        message: 'Failed replacement retained the previous action checkpoint and published package', data: { actionId: normalizedActionId, evidenceArchive }, now })
      throw error
    }
    const rollbackRevision = mirrorOnly || isHatchBudgetFailure(failureCode) ||
      error?.code === 'official_full_pet_row_qa_failed' || /^Official full-pet row /.test(error?.message || '')
    if (rollbackRevision) {
      restoreActionRepairState({ dataDir, runId, actionId: normalizedActionId, evidenceArchive })
      if (reusedUnreportedCheckpoint) invalidateActionCheckpoint({ dataDir, runId, actionId: normalizedActionId, reason: 'quality-first-action-repair-failed', now })
    }
    const patch = {
      ...(rollbackRevision ? { artifacts: run.artifacts, qualityFirst: run.qualityFirst } : {}),
      generationLease: undefined,
      error: error.message,
      backendStatus: createBackendStatus({ backend: PROVIDER_BACKEND, state: 'failed', message: error.message, updatedAt: now() })
    }
    // A video dispatch or its recovery guard can fail before runAction returns.
    // Publish the current failure rather than the prior attempt's candidates;
    // archiveRepairEvidence already preserved that attempt. This is status
    // reporting only: unknown submissions still require reconciliation.
    // Once runAction returns, keep its result through downstream failures.
    if (!actionResultAvailable && /^video_(?:provider_(?:unavailable|rate_limited|timeout|http_error)|generation_outcome_unknown|recovery_required)$/.test(failureCode)) {
      const actionResults = {
        ...(run.qualityFirst?.actionResults || {}),
        [normalizedActionId]: createQualityFirstActionResultView({
          ok: false,
          actionId: normalizedActionId,
          disposition: 'omitted',
          failureCode,
          candidates: []
        })
      }
      patch.qualityFirst = {
        ...(run.qualityFirst || {}),
        actionResults,
        omittedActionIds: OFFICIAL_FULL_PET_ACTION_IDS.filter((id) => actionResults[id]?.ok !== true)
      }
    }
    updateRunStatus({
      dataDir,
      runId,
      status: 'failed',
      patch,
      now
    })
    throw error
  } finally {
    stopLeaseHeartbeat()
  }
}

module.exports = {
  runQualityFirstActionRepair
}
