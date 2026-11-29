// Project accepted action outcomes and validate retained action candidates.

const path = require('path')
const fs = require('fs')
const { normalizeStoredCandidateDecision } = require('../candidate-decision')
const { createCandidateValidationError, reconstructLegacyActionCandidateDecision } = require('./candidate-validation')

const createQualityFirstActionResultView = (result) => ({
  ok: result?.ok === true,
  processorVersion: Number(result?.processorVersion) || 1,
  actionId: String(result?.actionId || ''),
  disposition: String(result?.disposition || ''),
  selectedCandidateId: String(result?.selectedCandidateId || ''),
  failureCode: String(result?.failureCode || ''),
  diversityStatus: result?.diversityStatus === 'degraded' ? 'degraded' : 'sufficient',
  warningCodes: [...new Set((Array.isArray(result?.warningCodes) ? result.warningCodes : []).map(String))].slice(0, 16),
  distinctCandidateCount: Math.max(0, Number(result?.distinctCandidateCount) || 0),
  evaluatedCandidateCount: Math.max(0, Number(result?.evaluatedCandidateCount) || 0),
  ...((result?.selection || result?.selectedCandidate?.selection) ? {
    selection: result.selection || result.selectedCandidate.selection
  } : {}),
  candidates: Array.isArray(result?.candidates) ? result.candidates.map((candidate) => ({
    candidateId: String(candidate?.candidateId || ''),
    attemptKind: String(candidate?.attemptKind || ''),
    ok: candidate?.qa?.ok === true && candidate?.gate?.ok === true,
    sha256: String(candidate?.sha256 || '').toLowerCase(),
    technicalEligible: candidate?.technicalEligible === true,
    recommended: candidate?.recommended === true,
    technicalFailureCodes: [...new Set(candidate?.technicalFailureCodes || [])].map(String).slice(0, 32),
    qualityWarningCodes: [...new Set(candidate?.qualityWarningCodes || [])].map(String).slice(0, 32),
    failureCodes: [...new Set([...(candidate?.qa?.failures || []), ...(candidate?.gate?.failures || []), ...(candidate?.failureCodes || [])])].map(String).slice(0, 32),
    score: Number(candidate?.evaluation?.scores?.overall) || 0,
    candidateRecordRelativePath: String(candidate?.candidateRecordRelativePath || '').replace(/\\/g, '/')
  })) : []
})

const invalidateActionResultForScaleProfileChange = (result = {}) => {
  const { selection: _selection, ...evidence } = result && typeof result === 'object' ? result : {}
  return {
    ...evidence,
    ok: false,
    disposition: 'invalidated',
    selectedCandidateId: '',
    failureCode: 'candidate-binding-stale',
    candidates: Array.isArray(result?.candidates)
      ? result.candidates.map((candidate) => {
          const { selection: _candidateSelection, ...candidateEvidence } = candidate && typeof candidate === 'object' ? candidate : {}
          return { ...candidateEvidence, disposition: 'invalidated', selection: null }
        })
      : []
  }
}

const invalidateProfileBoundActionResults = (actionResults = {}) => Object.fromEntries(
  Object.entries(actionResults)
    .filter(([actionId]) => actionId !== 'idle')
    .map(([actionId, result]) => [actionId, invalidateActionResultForScaleProfileChange(result)])
)

const removeGeneratedPackageArtifacts = (artifacts = {}) => {
  const {
    outputDir: _outputDir,
    petJson: _petJson,
    spritesheet: _spritesheet,
    bundle: _bundle,
    qa: _qa,
    sourceImageQa: _sourceImageQa,
    actionTaskQa: _actionTaskQa,
    ...retainedEvidence
  } = artifacts && typeof artifacts === 'object' ? artifacts : {}
  return retainedEvidence
}

const loadRetainedActionCandidateForSelection = async ({ dataDir, runId, actionId, candidateView }) => {
  const recordRelativePath = String(candidateView?.candidateRecordRelativePath || '').trim().replace(/\\/g, '/')
  const expectedPrefix = `runs/${runId}/`
  if (
    !recordRelativePath ||
    recordRelativePath.startsWith('/') ||
    /^[a-z][a-z0-9+.-]*:/i.test(recordRelativePath) ||
    recordRelativePath.split('/').includes('..') ||
    !recordRelativePath.startsWith(expectedPrefix)
  ) {
    throw createCandidateValidationError('candidate_path_unsafe', 'Candidate record path is unsafe')
  }
  const runDir = path.resolve(dataDir, 'runs', runId)
  const recordPath = path.resolve(dataDir, recordRelativePath)
  if (!fs.existsSync(recordPath) || !fs.statSync(recordPath).isFile()) {
    throw createCandidateValidationError('candidate_asset_missing', 'Candidate record is missing')
  }
  const realRunDir = fs.realpathSync.native(runDir)
  const realRecordPath = fs.realpathSync.native(recordPath)
  const relativeToRun = path.relative(realRunDir, realRecordPath)
  if (!relativeToRun || relativeToRun.startsWith('..') || path.isAbsolute(relativeToRun)) {
    throw createCandidateValidationError('candidate_path_unsafe', 'Candidate record escaped the run directory')
  }
  let record
  try {
    record = JSON.parse(fs.readFileSync(realRecordPath, 'utf8'))
  } catch (_) {
    throw createCandidateValidationError('candidate_decode_failed', 'Candidate record is invalid')
  }
  const source = record?.candidate && typeof record.candidate === 'object' ? record.candidate : null
  if (!source || String(source.candidateId || '') !== String(candidateView.candidateId || '')) {
    throw createCandidateValidationError('candidate_not_found', 'Candidate record does not match the requested candidate')
  }
  const rawArtifact = Array.isArray(source.artifacts)
    ? source.artifacts.find((artifact) => artifact?.role === 'raw-sheet')
    : null
  const rawRelativePath = String(rawArtifact?.relativePath || '').trim().replace(/\\/g, '/')
  const candidateHash = String(source.sha256 || rawArtifact?.sha256 || candidateView.sha256 || '').trim().toLowerCase()
  const storedCandidate = {
    ...source,
    sha256: candidateHash,
    relativePath: rawRelativePath,
    candidateRecordRelativePath: recordRelativePath
  }
  const hasStoredTechnicalDecision = typeof source.technicalEligible === 'boolean'
  const candidate = hasStoredTechnicalDecision
    ? normalizeStoredCandidateDecision(storedCandidate)
    : await reconstructLegacyActionCandidateDecision({ dataDir, runId, candidate: storedCandidate })
  if (String(candidateView.sha256 || '').trim().toLowerCase() !== candidate.sha256) {
    throw createCandidateValidationError('candidate_hash_mismatch', 'Candidate view no longer matches the retained record')
  }
  if ((hasStoredTechnicalDecision && candidateView.technicalEligible !== true) || candidate.technicalEligible !== true) {
    throw createCandidateValidationError('candidate_technically_unusable', 'Candidate is technically unusable')
  }
  if (String(actionId || '') && !recordRelativePath.includes(`/action-${actionId}/`)) {
    throw createCandidateValidationError('candidate_binding_stale', 'Candidate does not belong to the requested action')
  }
  return candidate
}

module.exports = {
  loadRetainedActionCandidateForSelection,
  invalidateProfileBoundActionResults,
  removeGeneratedPackageArtifacts,
  createQualityFirstActionResultView
}
