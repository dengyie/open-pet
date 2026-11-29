// Candidate evidence validation and identity-review views.

const path = require('path')
const crypto = require('crypto')
const fs = require('fs')
const { getQualityFirstQualityProfile } = require('../../../../../examples/plugins/creator-studio/lib/pet-generation-quality-profile.js')
const { normalizeText, SAFE_ID_PATTERN, isPlainObject, createUniqueTextList, OFFICIAL_PROGRESS_ACTION_IDS } = require('./values')
const { normalizeSafeRelativePath, isRunRelativePath, getSafeCreatorRunDir, isPathInsideDirectory } = require('./paths')
const { hasSupportedImageSignature, readJsonIfExists, canPreviewImageFile } = require('./media')

const createQualityFirstModelAttemptViews = (value) => Array.isArray(value)
  ? value.slice(0, 16).map((attempt) => {
      const errorCode = normalizeText(attempt?.errorCode)
      const httpStatus = Math.max(0, Math.min(599, Number(attempt?.httpStatus) || 0))
      const requestId = normalizeText(attempt?.requestId)
      return {
        model: normalizeText(attempt?.model).slice(0, 160),
        ok: attempt?.ok === true,
        ...(SAFE_ID_PATTERN.test(errorCode) ? { errorCode: errorCode.slice(0, 80) } : {}),
        ...(httpStatus ? { httpStatus } : {}),
        timeoutMs: Math.max(0, Number(attempt?.timeoutMs) || 0),
        durationMs: Math.max(0, Number(attempt?.durationMs) || 0),
        ...(SAFE_ID_PATTERN.test(requestId) ? { requestId: requestId.slice(0, 128) } : {})
      }
    })
  : []

const hasVerifiedCandidateArtifact = ({ pluginDataDir, runId, artifact }) => {
  const relativePath = normalizeSafeRelativePath(artifact?.relativePath || artifact?.path)
  const expectedHash = normalizeText(artifact?.sha256).toLowerCase()
  if (!relativePath || !isRunRelativePath({ runId, relativePath }) || !/^[a-f0-9]{64}$/.test(expectedHash)) return false
  const safeRun = getSafeCreatorRunDir({ pluginDataDir, runId, requireExisting: true })
  const absolutePath = path.resolve(pluginDataDir, relativePath)
  if (!safeRun || !isPathInsideDirectory({ rootPath: safeRun.runDir, targetPath: absolutePath, requireExisting: true })) return false
  try {
    return crypto.createHash('sha256').update(fs.readFileSync(absolutePath)).digest('hex') === expectedHash
  } catch (_) {
    return false
  }
}

const reconstructLegacyCandidateTechnicalEligibility = ({ candidate, pluginDataDir, runId }) => {
  const artifacts = Array.isArray(candidate?.artifacts) ? candidate.artifacts : []
  const roles = new Map(artifacts.map((artifact) => [normalizeText(artifact?.role), artifact]))
  if (roles.has('raw-sheet')) {
    return ['raw-sheet', 'processed-sheet', 'contact-sheet', 'gif']
      .every((role) => {
        const artifact = roles.get(role)
        const relativePath = normalizeSafeRelativePath(artifact?.relativePath || artifact?.path)
        return hasVerifiedCandidateArtifact({ pluginDataDir, runId, artifact }) && hasSupportedImageSignature(path.resolve(pluginDataDir, relativePath))
      })
  }
  const canonicalArtifact = roles.get('raw-canonical') || {
    relativePath: candidate?.relativePath,
    sha256: candidate?.sha256
  }
  const canonicalRelativePath = normalizeSafeRelativePath(canonicalArtifact?.relativePath || canonicalArtifact?.path)
  return hasVerifiedCandidateArtifact({ pluginDataDir, runId, artifact: canonicalArtifact }) &&
    hasSupportedImageSignature(path.resolve(pluginDataDir, canonicalRelativePath))
}

const hasCurrentCandidatePrimaryAsset = ({ candidate, pluginDataDir, runId }) => {
  const artifacts = Array.isArray(candidate?.artifacts) ? candidate.artifacts : []
  const primaryArtifact = artifacts.find((artifact) => ['raw-sheet', 'raw-canonical'].includes(normalizeText(artifact?.role))) || {
    relativePath: candidate?.relativePath,
    sha256: candidate?.sha256
  }
  const relativePath = normalizeSafeRelativePath(primaryArtifact?.relativePath || primaryArtifact?.path)
  return hasVerifiedCandidateArtifact({ pluginDataDir, runId, artifact: primaryArtifact }) &&
    hasSupportedImageSignature(path.resolve(pluginDataDir, relativePath))
}

const hasCurrentCandidateBindings = ({ candidate, expectedBindings }) => {
  if (!expectedBindings) return true
  const bindings = candidate?.bindings
  return Boolean(
    bindings &&
    normalizeText(bindings.planHash) === normalizeText(expectedBindings.planHash) &&
    normalizeText(bindings.canonicalHash) === normalizeText(expectedBindings.canonicalHash) &&
    normalizeText(bindings.profileHash) === normalizeText(expectedBindings.profileHash) &&
    Number(bindings.processorVersion) === Number(expectedBindings.processorVersion) &&
    normalizeText(bindings.qualityProfileHash) === normalizeText(expectedBindings.qualityProfileHash)
  )
}

const createQualityFirstCandidateView = ({ candidate = {}, pluginDataDir = '', runId = '', expectedBindings = null } = {}) => {
  const safeRun = getSafeCreatorRunDir({ pluginDataDir, runId, requireExisting: true })
  const candidateRecordRelativePath = normalizeSafeRelativePath(candidate.candidateRecordRelativePath)
  const candidateRecordPath = candidateRecordRelativePath && isRunRelativePath({ runId, relativePath: candidateRecordRelativePath })
    ? path.resolve(pluginDataDir, candidateRecordRelativePath)
    : ''
  const candidateRecord = candidateRecordPath && safeRun && isPathInsideDirectory({
    rootPath: safeRun.runDir,
    targetPath: candidateRecordPath,
    requireExisting: true
  })
    ? readJsonIfExists(candidateRecordPath, null)
    : null
  const persistedCandidate = isPlainObject(candidateRecord?.candidate) && normalizeText(candidateRecord.candidate.candidateId) === normalizeText(candidate.candidateId)
    ? candidateRecord.candidate
    : null
  const candidateViewSource = persistedCandidate
    ? {
        ...candidate,
        ...persistedCandidate,
        candidateRecordRelativePath,
        technicalEligible: persistedCandidate.technicalEligible,
        recommended: persistedCandidate.recommended,
        eligible: persistedCandidate.eligible,
        bindings: persistedCandidate.bindings,
        disposition: Object.hasOwn(candidate, 'disposition') ? candidate.disposition : persistedCandidate.disposition,
        selection: Object.hasOwn(candidate, 'selection') ? candidate.selection : persistedCandidate.selection
      }
    : candidate
  const sourceArtifacts = Array.isArray(candidateViewSource.artifacts) ? candidateViewSource.artifacts : []
  const rawArtifact = sourceArtifacts.find((artifact) => ['raw-sheet', 'raw-canonical'].includes(normalizeText(artifact?.role)))
  const promptArtifact = sourceArtifacts.find((artifact) => normalizeText(artifact?.role) === 'prompt')
  const relativePath = normalizeSafeRelativePath(candidateViewSource.relativePath || rawArtifact?.relativePath)
  const promptRelativePath = normalizeSafeRelativePath(candidateViewSource.promptRelativePath || promptArtifact?.relativePath)
  const safeAssetPath = relativePath && isRunRelativePath({ runId, relativePath }) ? relativePath : ''
  const safePromptPath = promptRelativePath && isRunRelativePath({ runId, relativePath: promptRelativePath })
    ? promptRelativePath
    : ''
  const absolutePath = safeAssetPath && pluginDataDir ? path.resolve(pluginDataDir, safeAssetPath) : ''
  const previewable = Boolean(
    safeAssetPath &&
    safeRun &&
    isPathInsideDirectory({
      rootPath: safeRun.runDir,
      targetPath: absolutePath,
      requireExisting: true
    }) &&
    canPreviewImageFile(absolutePath)
  )
  const artifacts = sourceArtifacts.length
    ? sourceArtifacts.map((artifact) => {
        const artifactPath = normalizeSafeRelativePath(artifact?.relativePath || artifact?.path)
        return artifactPath && isRunRelativePath({ runId, relativePath: artifactPath })
          ? {
              role: normalizeText(artifact?.role).slice(0, 80),
              relativePath: artifactPath,
              sha256: normalizeText(artifact?.sha256).slice(0, 128)
            }
          : null
      }).filter(Boolean)
    : []
  const hasStoredTechnicalDecision = typeof candidateViewSource.technicalEligible === 'boolean'
  const currentArtifactEvidenceValid = hasStoredTechnicalDecision
    ? hasCurrentCandidatePrimaryAsset({ candidate: candidateViewSource, pluginDataDir, runId })
    : reconstructLegacyCandidateTechnicalEligibility({ candidate: candidateViewSource, pluginDataDir, runId })
  const currentBindingEvidenceValid = hasCurrentCandidateBindings({ candidate: candidateViewSource, expectedBindings })
  const technicalEligible = hasStoredTechnicalDecision
    ? candidateViewSource.technicalEligible === true && currentArtifactEvidenceValid && currentBindingEvidenceValid
    : currentArtifactEvidenceValid && currentBindingEvidenceValid
  const recommended = typeof candidateViewSource.recommended === 'boolean'
    ? candidateViewSource.recommended
    : hasStoredTechnicalDecision
      ? candidateViewSource.eligible === true
      : technicalEligible && candidateViewSource.eligible === true && candidateViewSource.qa?.ok === true && candidateViewSource.gate?.ok === true
  const selection = isPlainObject(candidateViewSource.selection) && ['automatic', 'human-override'].includes(normalizeText(candidateViewSource.selection.selectionAuthority))
    ? {
        candidateId: normalizeText(candidateViewSource.selection.candidateId).slice(0, 128),
        sha256: normalizeText(candidateViewSource.selection.sha256).slice(0, 128),
        selectionAuthority: normalizeText(candidateViewSource.selection.selectionAuthority),
        qualityOverride: candidateViewSource.selection.qualityOverride === true,
        acknowledgedWarningCodes: createUniqueTextList(candidateViewSource.selection.acknowledgedWarningCodes || []).slice(0, 32),
        selectedAt: normalizeText(candidateViewSource.selection.selectedAt).slice(0, 64)
      }
    : null
  const selectionState = technicalEligible !== true
    ? 'technically-unusable'
    : selection?.selectionAuthority === 'human-override'
      ? 'selected-by-human'
      : recommended === true
        ? 'recommended'
        : 'selectable-with-warning'
  const disposition = normalizeText(candidateViewSource.disposition)
  const modelAttempts = createQualityFirstModelAttemptViews(candidateViewSource.modelAttempts)
  const recordedModel = modelAttempts.slice().reverse().find((attempt) => attempt.model)?.model || ''
  return {
    candidateId: normalizeText(candidate.candidateId),
    eligible: recommended,
    technicalEligible,
    recommended,
    selectionState,
    disposition: ['selected-anchor', 'alternate', 'duplicate-alternate', 'selectable-with-warning', 'selected-by-human', 'unusable', 'technically-unusable'].includes(disposition)
      ? disposition
      : selectionState,
    sha256: normalizeText(candidateViewSource.sha256 || rawArtifact?.sha256).slice(0, 128),
    score: Number.isFinite(Number(candidateViewSource.score ?? candidateViewSource.evaluation?.scores?.overall))
      ? Number(candidateViewSource.score ?? candidateViewSource.evaluation?.scores?.overall)
      : null,
    model: normalizeText(candidateViewSource.model || recordedModel).slice(0, 160),
    relativePath: safeAssetPath,
    promptRelativePath: safePromptPath,
    previewable,
    technicalFailureCodes: createUniqueTextList([
      ...(candidateViewSource.technicalFailureCodes || []),
      ...(hasStoredTechnicalDecision && candidateViewSource.technicalEligible === true && !currentArtifactEvidenceValid
        ? ['candidate-asset-missing-or-changed']
        : []),
      ...(!currentBindingEvidenceValid ? ['candidate-binding-stale'] : [])
    ]).slice(0, 32),
    qualityWarningCodes: createUniqueTextList(candidateViewSource.qualityWarningCodes || candidateViewSource.gate?.failures || []).slice(0, 32),
    failureCodes: createUniqueTextList([
      ...(Array.isArray(persistedCandidate?.failureCodes) ? persistedCandidate.failureCodes : []),
      ...(Array.isArray(candidate?.failureCodes) ? candidate.failureCodes : [])
    ]).slice(0, 12),
    attemptKind: normalizeText(candidate.attemptKind).slice(0, 80),
    diversityProfileId: normalizeText(candidate.diversityProfileId).slice(0, 120),
    duplicateOfCandidateId: normalizeText(candidate.duplicateOfCandidateId).slice(0, 128),
    artifacts,
    canonicalMetrics: isPlainObject(candidate.canonicalMetrics) ? candidate.canonicalMetrics : null,
    descriptors: isPlainObject(candidate.descriptors) ? candidate.descriptors : null,
    modelAttempts,
    selection
  }
}

const createQualityFirstBudgetView = ({ pluginDataDir = '', runId = '' } = {}) => {
  const safeRun = getSafeCreatorRunDir({ pluginDataDir, runId, requireExisting: true })
  if (!safeRun) return null
  const ledger = readJsonIfExists(path.join(safeRun.runDir, 'budgets', 'ledger.json'), null)
  if (!isPlainObject(ledger) || ledger.version !== 1 || !isPlainObject(ledger.limits) || !isPlainObject(ledger.usage)) return null
  const count = (value) => Math.max(0, Math.trunc(Number(value) || 0))
  const amount = (value) => Math.max(0, Number(value) || 0)
  const limits = {
    providerCalls: count(ledger.limits.maxProviderCalls),
    plannerCalls: count(ledger.limits.maxPlannerCalls),
    evaluatorCalls: count(ledger.limits.maxEvaluatorCalls),
    elapsedMs: count(ledger.limits.maxElapsedMs),
    estimatedCost: ledger.limits.maxEstimatedCost == null ? null : amount(ledger.limits.maxEstimatedCost)
  }
  const usage = {
    providerCalls: Math.min(limits.providerCalls, count(ledger.usage.providerCalls)),
    providerFailures: Math.min(limits.providerCalls, count(ledger.usage.providerFailures)),
    plannerCalls: Math.min(limits.plannerCalls, count(ledger.usage.plannerCalls)),
    evaluatorCalls: Math.min(limits.evaluatorCalls, count(ledger.usage.evaluatorCalls)),
    elapsedMs: Math.min(limits.elapsedMs, Math.max(0, Date.now() - count(ledger.startedAtMs))),
    estimatedCost: amount(ledger.usage.estimatedCost),
    costKnown: ledger.usage.costKnown !== false,
    lastProviderCode: normalizeText(ledger.usage.lastProviderCode).slice(0, 80)
  }
  return {
    limits,
    usage,
    remaining: {
      providerCalls: Math.max(0, limits.providerCalls - usage.providerCalls),
      plannerCalls: Math.max(0, limits.plannerCalls - usage.plannerCalls),
      evaluatorCalls: Math.max(0, limits.evaluatorCalls - usage.evaluatorCalls),
      elapsedMs: Math.max(0, limits.elapsedMs - usage.elapsedMs)
    }
  }
}

const createQualityFirstIdentityReviewView = ({ run = null, pluginDataDir = '' } = {}) => {
  const qualityFirst = isPlainObject(run?.qualityFirst) ? run.qualityFirst : null
  if (!qualityFirst) return null
  const runId = normalizeText(run?.runId)
  const candidates = Array.isArray(qualityFirst.canonicalCandidates)
    ? qualityFirst.canonicalCandidates
      .map((candidate) => createQualityFirstCandidateView({ candidate, pluginDataDir, runId }))
      .filter((candidate) => candidate.candidateId)
    : []
  const phase = normalizeText(qualityFirst.phase)
  const selectedCandidateId = normalizeText(qualityFirst.selectedCandidateId || qualityFirst.selectedCanonical?.candidateId || qualityFirst.acceptedCanonical?.candidateId)
  const acceptedCandidateId = normalizeText(qualityFirst.acceptedCanonical?.candidateId)
  const acceptedSha256 = normalizeText(qualityFirst.acceptedCanonical?.sha256).slice(0, 128)
  const nextAction = normalizeText(qualityFirst.nextAction)
  const packageVisualEvaluation = isPlainObject(qualityFirst.package?.visualEvaluation)
    ? qualityFirst.package.visualEvaluation
    : null
  const packageEvidenceRelativePath = normalizeSafeRelativePath(packageVisualEvaluation?.evidenceRelativePath)
  const packageBoardRelativePath = normalizeSafeRelativePath(packageVisualEvaluation?.boardRelativePath)
  const repairMarker = isPlainObject(qualityFirst.finalPackageRepair) ? qualityFirst.finalPackageRepair : null
  const acceptedCanonicalHash = normalizeText(qualityFirst.acceptedCanonical?.sha256)
  const activeQualityProfileHash = normalizeText(getQualityFirstQualityProfile().hash)
  return {
    pipeline: 'quality-first-v1',
    phase,
    planHash: normalizeText(qualityFirst.planHash).slice(0, 128),
    candidateCount: candidates.length,
    eligibleCandidateCount: candidates.filter((candidate) => candidate.eligible).length,
    dispatchCount: Math.max(0, Math.trunc(Number(qualityFirst.dispatchCount) || candidates.length)),
    passingCandidateCount: Math.max(0, Math.trunc(Number(qualityFirst.passingCandidateCount) || candidates.filter((candidate) => candidate.eligible).length)),
    requireIdentityReviewBeforeActions: qualityFirst.requireIdentityReviewBeforeActions === true,
    failureCode: normalizeText(qualityFirst.failureCode).slice(0, 120),
    currentAction: normalizeText(run?.currentStep),
    nextAction,
    lastActionAttempt: isPlainObject(qualityFirst.lastActionAttempt) && OFFICIAL_PROGRESS_ACTION_IDS.includes(qualityFirst.lastActionAttempt.actionId)
      ? { actionId: qualityFirst.lastActionAttempt.actionId, ok: qualityFirst.lastActionAttempt.ok === true,
          retainedPrevious: qualityFirst.lastActionAttempt.retainedPrevious === true,
          failureCode: /^[a-z0-9][a-z0-9:_-]{0,119}$/i.test(String(qualityFirst.lastActionAttempt.failureCode || '')) ? qualityFirst.lastActionAttempt.failureCode : '' }
      : null,
    budget: createQualityFirstBudgetView({ pluginDataDir, runId }),
    identityReview: {
      status: phase === 'awaiting_identity_review'
        ? 'pending'
        : phase === 'identity-generation-failed'
          ? 'failed'
          : (acceptedCandidateId
              ? (qualityFirst.requireIdentityReviewBeforeActions === true ? 'accepted' : 'selected')
              : 'unavailable'),
      candidates,
      selectedCandidateId,
      acceptedCandidateId,
      acceptedSha256
    },
    packageReview: packageVisualEvaluation
      ? {
          recommended: packageVisualEvaluation.recommended === true || packageVisualEvaluation.gate?.ok === true,
          qualityWarningCodes: createUniqueTextList(packageVisualEvaluation.qualityWarningCodes || packageVisualEvaluation.gate?.failures || []).slice(0, 32),
          evidenceRelativePath: isRunRelativePath({ runId, relativePath: packageEvidenceRelativePath }) ? packageEvidenceRelativePath : '',
          boardRelativePath: isRunRelativePath({ runId, relativePath: packageBoardRelativePath }) ? packageBoardRelativePath : ''
        }
      : null,
    finalPackageRepair: repairMarker?.attempted === true
      ? {
          status: phase === 'repairing-final-package'
            ? (run?.status === 'generating' ? 'in-progress' : 'interrupted')
            : phase === 'ready_for_review' ? 'completed' : 'interrupted',
          boardSha256: /^[a-f0-9]{64}$/i.test(normalizeText(repairMarker.boardSha256))
            ? normalizeText(repairMarker.boardSha256).toLowerCase()
            : '',
          evidenceRelativePath: (() => {
            const value = normalizeSafeRelativePath(repairMarker.evidenceRelativePath)
            return isRunRelativePath({ runId, relativePath: value }) ? value : ''
          })(),
          targets: (Array.isArray(repairMarker.targets) ? repairMarker.targets : []).slice(0, 7).flatMap((target) => {
            const actionId = normalizeText(target?.actionId)
            if (!/^(running-right|waving|jumping|failed|waiting|running|review)$/.test(actionId)) return []
            return [{
              actionId,
              failureCodes: createUniqueTextList(target.failureCodes)
                .filter((code) => /^visual-defect-[a-z-]{1,72}$/.test(code))
                .slice(0, 9)
            }]
          })
        }
      : null,
    recovery: isPlainObject(qualityFirst.recovery)
      ? (() => {
          const value = normalizeSafeRelativePath(qualityFirst.recovery.relativePath)
          const relativePath = isRunRelativePath({ runId, relativePath: value }) ? value : ''
          return {
            reason: normalizeText(qualityFirst.recovery.reason || qualityFirst.recovery.failureCode).slice(0, 200),
            relativePath,
            exportable: Boolean(relativePath && /^[a-f0-9]{64}$/i.test(normalizeText(qualityFirst.recovery.sha256)))
          }
        })()
      : null,
    actionResults: isPlainObject(qualityFirst.actionResults)
      ? Object.fromEntries(Object.entries(qualityFirst.actionResults).map(([actionId, result]) => [
          normalizeText(actionId), {
            ok: result?.ok === true,
            disposition: normalizeText(result?.disposition),
            selectedCandidateId: normalizeText(result?.selectedCandidateId),
            failureCode: normalizeText(result?.failureCode),
            ...(normalizeText(result?.diversityStatus) === 'degraded' || normalizeText(result?.diversityStatus) === 'sufficient'
              ? { diversityStatus: normalizeText(result.diversityStatus) }
              : {}),
            warningCodes: createUniqueTextList(Array.isArray(result?.warningCodes) ? result.warningCodes : []).slice(0, 16),
            distinctCandidateCount: Math.max(0, Math.trunc(Number(result?.distinctCandidateCount) || 0)),
            evaluatedCandidateCount: Math.max(0, Math.trunc(Number(result?.evaluatedCandidateCount) || 0)),
            candidateCount: Array.isArray(result?.candidates) ? result.candidates.length : 0,
            candidates: Array.isArray(result?.candidates)
              ? result.candidates
                .map((candidate) => createQualityFirstCandidateView({
                  candidate,
                  pluginDataDir,
                  runId,
                  expectedBindings: {
                    planHash: normalizeText(qualityFirst.planHash),
                    canonicalHash: acceptedCanonicalHash,
                    profileHash: normalizeText(actionId) === 'idle' ? '' : normalizeText(qualityFirst.scaleProfileHash),
                    processorVersion: Number(result?.processorVersion) || 1,
                    qualityProfileHash: activeQualityProfileHash
                  }
                }))
                .filter((candidate) => candidate.candidateId)
              : []
          }
        ]).filter(([actionId]) => actionId))
      : {}
  }
}

module.exports = {
  createQualityFirstIdentityReviewView
}
