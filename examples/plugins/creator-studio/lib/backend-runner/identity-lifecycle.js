// Run identity generation, retry and canonical acceptance while the facade owns the lease.

const { appendRunLog, readRun, createGenerationLease, writeRun, createGenerationLeaseHeartbeat, updateRunStatus } = require('../run-store')
const { normalizeCreatorBackend, FIXTURE_BACKEND, PROVIDER_BACKEND } = require('../backend-mode')
const { archiveRepairEvidence } = require('./repair-evidence')
const { invalidateAllActionCheckpoints } = require('../full-pet-action-checkpoints')
const { hasCurrentEmbeddedHash, createCandidateValidationError, assertRetainedCandidateAssetCurrent, assertRetainedCandidateImageDecodable } = require('./candidate-validation')
const { normalizeStoredCandidateDecision, assertHumanCandidateSelection } = require('../candidate-decision')

const createBackendStatus = ({ backend, state, message = '', updatedAt }) => ({
  backend,
  state,
  message,
  updatedAt
})

const shouldRestartIdentityPlanning = ({ run, hasPlan = false } = {}) => (
  hasPlan !== true &&
  run?.status === 'failed' &&
  run?.generationTask?.pipeline === 'quality-first-v1' &&
  run?.generationTask?.mode === 'full-pet' &&
  !run?.qualityFirst
)

const appendDiagnosticRunLog = (entry) => {
  try {
    return appendRunLog(entry)
  } catch (_) {
    return null
  }
}

const assertTaskReadyForGeneration = (run) => {
  if (!run.generationTask) return
  if (!run.taskStatus || run.taskStatus === 'confirmed') return
  if (run.taskStatus === 'ready_for_confirmation' && (run.generationTask.questions || []).length === 0) return
  const error = new Error('Creator Studio task must be confirmed before generation')
  error.backend = normalizeCreatorBackend(run.backend || run.input?.backend, FIXTURE_BACKEND)
  error.state = 'failed'
  throw error
}

const runQualityFirstIdentityStage = async ({
  dataDir,
  runId,
  orchestrator,
  plan,
  sourceReference = null,
  actions = [],
  requireIdentityReviewBeforeActions = false,
  now = () => new Date().toISOString()
} = {}) => {
  if (!orchestrator?.start) throw new Error('Quality-first identity stage requires an orchestrator')
  const run = readRun({ dataDir, runId })
  assertTaskReadyForGeneration(run)
  if (run.generationTask?.mode !== 'full-pet') throw new Error('Quality-first identity stage requires a full-pet run')
  const startedAt = now()
  const lease = createGenerationLease({ commandId: 'quality-first-identity', startedAt, leaseId: `${runId}-quality-first-identity-${startedAt}` })
  const generatingRun = {
    ...run,
    status: 'generating',
    currentStep: 'canonical-candidates',
    updatedAt: startedAt,
    generationLease: lease,
    backendStatus: createBackendStatus({ backend: PROVIDER_BACKEND, state: 'running', message: 'Generating canonical identity candidates', updatedAt: startedAt }),
    error: ''
  }
  writeRun({ dataDir, run: generatingRun })
  appendRunLog({ dataDir, runId, event: 'quality-first.identity.started', message: 'Canonical identity candidate generation started', now: () => startedAt })
  const stopLeaseHeartbeat = createGenerationLeaseHeartbeat({ dataDir, runId, leaseId: lease.leaseId, now })
  try {
    const requestedActions = Array.isArray(actions) && actions.length
      ? actions
      : ['idle']
    const next = await orchestrator.start({
      run: generatingRun,
      plan,
      sourceReference,
      actions: requestedActions,
      requireIdentityReviewBeforeActions: requireIdentityReviewBeforeActions === true,
      persistRunState: async (nextRun) => {
        if (!nextRun || String(nextRun.runId || '') !== runId) throw new Error('Quality-first durable run state is invalid')
        writeRun({ dataDir, run: nextRun })
      }
    })
    const { generationLease: _generationLease, ...pendingRun } = next
    const awaitingIdentityReview = pendingRun.status === 'awaiting_identity_review'
    const readyForReview = pendingRun.status === 'ready_for_review'
    const persisted = {
      ...pendingRun,
      backendStatus: createBackendStatus({
        backend: PROVIDER_BACKEND,
        state: awaitingIdentityReview ? 'awaiting-review' : (readyForReview ? 'ready' : 'recovery-required'),
        message: awaitingIdentityReview
          ? 'Canonical identity review required'
          : (readyForReview ? 'Quality-first actions ready for review' : 'Asset recovery required'),
        updatedAt: now()
      })
    }
    writeRun({ dataDir, run: persisted })
    appendDiagnosticRunLog({ dataDir, runId, event: 'quality-first.identity.completed', message: 'Canonical identity candidate generation completed', data: { candidateCount: Array.isArray(persisted.qualityFirst?.canonicalCandidates) ? persisted.qualityFirst.canonicalCandidates.length : 0 }, now })
    if (awaitingIdentityReview) {
      appendDiagnosticRunLog({ dataDir, runId, event: 'quality-first.identity.awaiting-review', message: 'Canonical identity candidates require human selection', now })
    } else {
      appendDiagnosticRunLog({
        dataDir,
        runId,
        event: 'quality-first.identity.selected',
        message: 'Canonical identity selected and action generation continued',
        data: { candidateId: String(persisted.qualityFirst?.acceptedCanonical?.candidateId || '').slice(0, 128) },
        now
      })
    }
    return { outputDir: '', bundlePath: '', sha256: '', run: persisted }
  } catch (error) {
    const latestRun = readRun({ dataDir, runId })
    const identityWasSelected = Boolean(latestRun?.qualityFirst?.acceptedCanonical) || ['generating-idle', 'generating-actions', 'repairing-final-package', 'ready_for_review', 'recovery-required'].includes(String(latestRun?.qualityFirst?.phase || ''))
    appendDiagnosticRunLog({
      dataDir,
      runId,
      level: 'error',
      event: identityWasSelected ? 'quality-first.actions.failed' : 'quality-first.identity.failed',
      message: identityWasSelected ? 'Quality-first action generation failed' : 'Canonical identity candidate generation failed',
      data: { failureCode: String(error?.code || (identityWasSelected ? 'action_generation_error' : 'identity_generation_error')).replace(/[^A-Za-z0-9:_-]/g, '_').slice(0, 120) },
      now
    })
    const canonicalPool = error?.code === 'canonical_identity_candidates_unusable' && Array.isArray(error?.canonicalPool?.candidates)
      ? error.canonicalPool
      : null
    updateRunStatus({
      dataDir,
      runId,
      status: 'failed',
      patch: {
        generationLease: undefined,
        error: error.message,
        backendStatus: createBackendStatus({ backend: PROVIDER_BACKEND, state: 'failed', message: error.message, updatedAt: now() }),
        ...(canonicalPool
          ? {
              qualityFirst: {
                version: 1,
                phase: 'identity-generation-failed',
                planHash: String(plan?.hash || '').slice(0, 128),
                canonicalCandidates: canonicalPool.candidates,
                acceptedCanonical: null,
                actionResults: {},
                dispatchCount: Math.max(0, Math.min(4, Number(canonicalPool.dispatchCount) || canonicalPool.candidates.length)),
                passingCandidateCount: Math.max(0, Number(canonicalPool.passingCandidateCount) || 0),
                requireIdentityReviewBeforeActions: requireIdentityReviewBeforeActions === true,
                failureCode: 'canonical_identity_candidates_unusable',
                nextAction: 'retry-identity'
              }
            }
          : {})
      },
      now
    })
    throw error
  } finally {
    stopLeaseHeartbeat()
  }
}

const runQualityFirstIdentityRetry = async ({
  dataDir,
  runId,
  orchestrator,
  plan,
  sourceReference = null,
  actions = [],
  requireIdentityReviewBeforeActions,
  now = () => new Date().toISOString()
} = {}) => {
  const run = readRun({ dataDir, runId })
  if (run.generationTask?.pipeline !== 'quality-first-v1' || run.generationTask?.mode !== 'full-pet') {
    throw new Error('Quality-first identity retry requires a quality-first full-pet run')
  }
  const startedAt = now()
  const evidenceArchive = archiveRepairEvidence({ dataDir, run, scope: 'identity', archivedAt: startedAt })
  invalidateAllActionCheckpoints({ dataDir, runId, reason: 'quality-first-identity-retry', now })
  const { qualityFirst: _qualityFirst, generationLease: _generationLease, ...baseRun } = run
  writeRun({
    dataDir,
    run: {
      ...baseRun,
      status: 'confirmed',
      currentStep: 'confirmed',
      reviewStatus: 'pending',
      importStatus: 'not-imported',
      error: '',
      updatedAt: startedAt,
      backendStatus: createBackendStatus({ backend: PROVIDER_BACKEND, state: 'idle', message: 'Canonical identity candidates archived for regeneration', updatedAt: startedAt })
    }
  })
  const output = await runQualityFirstIdentityStage({
    dataDir,
    runId,
    orchestrator,
    plan,
    sourceReference,
    actions,
    requireIdentityReviewBeforeActions: typeof requireIdentityReviewBeforeActions === 'boolean'
      ? requireIdentityReviewBeforeActions
      : run.qualityFirst?.requireIdentityReviewBeforeActions === true,
    now
  })
  return {
    ...output,
    repair: { scope: 'identity', actionId: '', evidenceArchive }
  }
}

const acceptQualityFirstCanonicalIdentity = async ({
  dataDir,
  runId,
  candidateId,
  expectedHash,
  qualityOverride = false,
  acknowledgedWarningCodes = [],
  orchestrator,
  plan,
  actions = [],
  now = () => new Date().toISOString()
} = {}) => {
  if (!orchestrator?.acceptCanonicalIdentity) throw new Error('Quality-first identity acceptance requires an orchestrator')
  const run = readRun({ dataDir, runId })
  if (run.status !== 'awaiting_identity_review' || run.qualityFirst?.phase !== 'awaiting_identity_review') {
    throw new Error('Creator Studio canonical identity review is not pending')
  }
  const runPlanHash = String(run.qualityFirst?.planHash || '')
  if (runPlanHash && (!hasCurrentEmbeddedHash(plan) || String(plan.hash) !== runPlanHash)) {
    throw createCandidateValidationError('candidate_binding_stale', 'Canonical identity selection requires the current sprite plan')
  }
  const candidate = run.qualityFirst.canonicalCandidates?.find((entry) => entry.candidateId === String(candidateId || ''))
  if (!candidate) {
    throw new Error('Creator Studio canonical identity candidate or hash is invalid')
  }
  const hasStoredTechnicalDecision = typeof candidate.technicalEligible === 'boolean'
  if (!hasStoredTechnicalDecision) {
    assertRetainedCandidateAssetCurrent({ dataDir, runId, candidate })
    await assertRetainedCandidateImageDecodable({ dataDir, relativePath: candidate.relativePath })
  }
  const normalizedCandidate = normalizeStoredCandidateDecision({
    ...candidate,
    ...(hasStoredTechnicalDecision ? {} : { technicalEligible: true })
  })
  assertHumanCandidateSelection({
    candidate: normalizedCandidate,
    expectedHash,
    qualityOverride,
    acknowledgedWarningCodes
  })
  if (candidate.relativePath && hasStoredTechnicalDecision) {
    assertRetainedCandidateAssetCurrent({ dataDir, runId, candidate })
    await assertRetainedCandidateImageDecodable({ dataDir, relativePath: candidate.relativePath })
  } else if (!candidate.relativePath) {
    throw createCandidateValidationError('candidate_asset_missing', 'Candidate asset path is required for a quality override')
  }
  const startedAt = now()
  const lease = createGenerationLease({ commandId: 'accept-identity', startedAt, leaseId: `${runId}-accept-identity-${startedAt}` })
  const generatingRun = {
    ...run,
    status: 'generating',
    currentStep: 'idle',
    updatedAt: startedAt,
    generationLease: lease,
    backendStatus: createBackendStatus({ backend: PROVIDER_BACKEND, state: 'running', message: 'Canonical identity accepted; generating actions', updatedAt: startedAt })
  }
  writeRun({ dataDir, run: generatingRun })
  const stopLeaseHeartbeat = createGenerationLeaseHeartbeat({ dataDir, runId, leaseId: lease.leaseId, now })
  try {
    const next = await orchestrator.acceptCanonicalIdentity({
      run: generatingRun,
      candidateId,
      sha256: expectedHash,
      qualityOverride,
      acknowledgedWarningCodes,
      plan,
      actions,
      persistRunState: async (nextRun) => {
        if (!nextRun || String(nextRun.runId || '') !== runId) throw new Error('Quality-first durable run state is invalid')
        writeRun({ dataDir, run: nextRun })
      }
    })
    const { generationLease: _generationLease, ...completedRun } = next
    const persisted = {
      ...completedRun,
      backendStatus: createBackendStatus({ backend: PROVIDER_BACKEND, state: completedRun.status === 'ready_for_review' ? 'ready' : 'recovery-required', message: completedRun.status === 'ready_for_review' ? 'Quality-first actions ready for review' : 'Asset recovery required', updatedAt: now() })
    }
    writeRun({ dataDir, run: persisted })
    appendDiagnosticRunLog({ dataDir, runId, event: 'quality-first.identity.accepted', message: 'Canonical identity accepted and dependent action stage completed', data: { candidateId: String(candidateId) }, now })
    return { outputDir: '', bundlePath: '', sha256: '', run: persisted }
  } catch (error) {
    appendDiagnosticRunLog({ dataDir, runId, level: 'error', event: 'quality-first.actions.failed', message: 'Quality-first action generation failed', data: { failureCode: String(error?.code || 'action_generation_error').replace(/[^A-Za-z0-9:_-]/g, '_').slice(0, 120) }, now })
    updateRunStatus({ dataDir, runId, status: 'failed', patch: { generationLease: undefined, error: error.message, backendStatus: createBackendStatus({ backend: PROVIDER_BACKEND, state: 'failed', message: error.message, updatedAt: now() }) }, now })
    throw error
  } finally {
    stopLeaseHeartbeat()
  }
}

module.exports = {
  runQualityFirstIdentityStage,
  createBackendStatus,
  shouldRestartIdentityPlanning,
  assertTaskReadyForGeneration,
  acceptQualityFirstCanonicalIdentity,
  runQualityFirstIdentityRetry,
  appendDiagnosticRunLog
}
