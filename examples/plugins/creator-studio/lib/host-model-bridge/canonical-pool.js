// Generate and evaluate canonical identity candidate pools.

const { CANONICAL_DIVERSITY_PROFILES } = require('./action-policy')
const { areSpriteCandidatesDuplicates, runQualityFirstAction } = require('../quality-first-action-runner')
const { createCanonicalEvaluatorBoard } = require('../hatch-pet-sprite-review-board')
const path = require('path')
const { requestHatchPetSpriteEvaluation } = require('./host-rpc')

const createFailedCanonicalCandidate = ({
  candidateId,
  promptRelativePath,
  settings = {},
  error,
  traceContext
} = {}) => {
  const modelAttempts = Array.isArray(error?.modelAttempts) ? error.modelAttempts.slice(0, 16) : []
  const failureCode = String(error?.code || 'canonical-generation-failed')
    .replace(/[^A-Za-z0-9:_-]/g, '_')
    .slice(0, 120)
  const model = String(modelAttempts.at(-1)?.model || settings.model || '')
  return {
    candidateId,
    sha256: '',
    eligible: false,
    technicalEligible: false,
    recommended: false,
    score: 0,
    generationFailed: true,
    retryable: error?.retryable === true,
    promptRelativePath,
    provider: String(settings.provider || ''),
    model,
    descriptors: { perceptualHash: candidateId, identityDescriptor: [0], alphaMaskDescriptor: [0] },
    requestId: String(modelAttempts.at(-1)?.requestId || ''),
    traceContext,
    modelAttempts,
    technicalFailureCodes: [failureCode],
    qualityWarningCodes: [],
    failureCodes: [failureCode]
  }
}

const generateCanonicalCandidatePool = async ({
  generateCandidate,
  persistCandidate = () => {},
  maxDispatches = 4
} = {}) => {
  if (typeof generateCandidate !== 'function') throw new Error('Canonical candidate pool requires a generation callback')
  const candidates = []
  const distinctCandidates = []
  const limit = Math.min(4, Math.max(3, Number(maxDispatches) || 4))
  for (let dispatchIndex = 1; dispatchIndex <= limit && distinctCandidates.length < 3; dispatchIndex += 1) {
    const diversityProfileId = CANONICAL_DIVERSITY_PROFILES[Math.min(dispatchIndex - 1, CANONICAL_DIVERSITY_PROFILES.length - 1)]
    const attemptKind = dispatchIndex <= 3 ? 'initial' : 'duplicate-replacement'
    const generated = await generateCandidate({
      candidateId: `canonical-${dispatchIndex}`,
      dispatchIndex,
      attemptKind,
      diversityProfileId
    })
    const sha256 = String(generated?.sha256 || '')
    const duplicateOf = distinctCandidates.find((candidate) => (
      candidate.sha256 === sha256 || areSpriteCandidatesDuplicates(candidate, generated, {
        perceptualHashDistance: 4,
        identityDescriptorDistance: 0.08,
        alphaMaskDistance: 0.08,
        meanColorDistance: 0.08
      })
    ))
    const duplicate = Boolean(duplicateOf)
    const technicalEligible = typeof generated?.technicalEligible === 'boolean'
      ? generated.technicalEligible
      : generated?.eligible === true
    const recommended = typeof generated?.recommended === 'boolean'
      ? generated.recommended
      : technicalEligible
    const candidate = {
      ...generated,
      candidateId: String(generated?.candidateId || `canonical-${dispatchIndex}`),
      dispatchIndex,
      attemptKind,
      diversityProfileId,
      technicalEligible,
      recommended,
      eligible: recommended,
      technicalFailureCodes: technicalEligible ? [] : [...new Set(generated?.technicalFailureCodes || generated?.failureCodes || [])],
      qualityWarningCodes: [...new Set(generated?.qualityWarningCodes || [])],
      diversityStatus: duplicate ? 'duplicate' : 'distinct',
      failureCodes: Array.isArray(generated?.failureCodes) ? [...new Set(generated.failureCodes)] : [],
      ...(duplicate ? {
        duplicateOfCandidateId: duplicateOf.candidateId,
        duplicateOfSha256: duplicateOf.sha256
      } : {})
    }
    candidates.push(candidate)
    if (candidate.technicalEligible && !duplicate && sha256) distinctCandidates.push(candidate)
    await persistCandidate(candidate)
    if (candidate.generationFailed && !candidate.retryable) {
      return { version: 1, dispatchCount: candidates.length, distinctEligibleCount: distinctCandidates.length, candidates, generationFailureCode: candidate.failureCodes[0] }
    }
  }
  return { version: 1, dispatchCount: candidates.length, distinctEligibleCount: distinctCandidates.length, candidates }
}

const evaluateCanonicalCandidatePool = async ({
  pool,
  dataDir,
  runId,
  sourcePath,
  createBoard = createCanonicalEvaluatorBoard,
  requestEvaluation = requestHatchPetSpriteEvaluation,
  persistCandidate = async () => {}
} = {}) => {
  const candidates = Array.isArray(pool?.candidates) ? pool.candidates : []
  const evaluable = candidates.filter((candidate) => (
    candidate?.technicalEligible === true &&
    candidate?.path &&
    candidate?.sha256
  ))
  if (evaluable.length === 0) {
    return {
      ...pool,
      passingCandidateCount: 0,
      candidates: candidates.map((candidate) => ({
        ...candidate,
        eligible: false,
        recommended: false,
        disposition: candidate?.technicalEligible === true ? 'selectable-with-warning' : 'unusable'
      }))
    }
  }
  const evaluatorBoardPath = path.join(dataDir, `runs/${runId}/evaluations/canonical-comparison-board.png`)
  const board = await createBoard({ sourcePath, candidates: evaluable, outputPath: evaluatorBoardPath })
  const evaluation = await requestEvaluation({
    runId,
    scope: 'canonical-comparison',
    board: {
      relativePath: path.relative(dataDir, board.path).replace(/\\/g, '/'),
      sha256: board.sha256,
      regions: board.regions
    },
    qa: {
      ok: true,
      failures: [],
      metrics: {
        candidateCount: evaluable.length,
        distinctCandidateCount: Math.max(0, Number(pool?.distinctEligibleCount) || 0)
      }
    }
  })
  for (const candidate of evaluable) {
    const candidateEvaluation = evaluation.evaluation?.candidates?.find((entry) => entry.candidateId === candidate.candidateId)
    const candidateGate = evaluation.gate?.candidateGates?.[candidate.candidateId]
    candidate.evaluation = candidateEvaluation || null
    candidate.gate = candidateGate || { ok: false, outcome: 'cannot-evaluate', failures: ['canonical-comparison-result-missing'] }
    candidate.recommended = candidate.gate.ok === true
    candidate.eligible = candidate.recommended
    candidate.score = Number(candidateEvaluation?.scores?.overall) || 0
    candidate.failureCodes = [...new Set([...(candidate.failureCodes || []), ...(candidate.gate.failures || [])])]
    candidate.technicalFailureCodes = [...new Set(candidate.technicalFailureCodes || [])]
    candidate.qualityWarningCodes = [...new Set(candidate.gate.failures || [])]
    candidate.disposition = candidate.recommended
      ? (candidate.duplicateOfCandidateId ? 'duplicate-alternate' : 'alternate')
      : 'selectable-with-warning'
    candidate.evaluationEvidenceRelativePath = evaluation.evidenceRelativePath
    await persistCandidate(candidate)
  }
  const normalizedCandidates = candidates.map((candidate) => (
    evaluable.includes(candidate)
      ? candidate
      : {
          ...candidate,
          eligible: false,
          recommended: false,
          disposition: candidate?.technicalEligible === true ? 'selectable-with-warning' : 'unusable'
        }
  ))
  return {
    ...pool,
    passingCandidateCount: normalizedCandidates.filter((candidate) => candidate.recommended === true).length,
    candidates: normalizedCandidates,
    evaluationEvidenceRelativePath: evaluation.evidenceRelativePath,
    evaluatorBoardRelativePath: path.relative(dataDir, board.path).replace(/\\/g, '/')
  }
}

const generateSelectedFullPetAction = (options = {}) => runQualityFirstAction(options)

module.exports = {
  createFailedCanonicalCandidate,
  evaluateCanonicalCandidatePool,
  generateCanonicalCandidatePool,
  generateSelectedFullPetAction
}
