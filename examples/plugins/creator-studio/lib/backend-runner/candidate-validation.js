// Validate retained candidate bytes, hashes and bindings before selection.

const crypto = require('node:crypto')
const path = require('path')
const fs = require('fs')
const { sha256 } = require('../fake-hatch-pet')
const { getQualityFirstQualityProfile } = require('../pet-generation-quality-profile')
const sharp = require('../sharp-compat')
const { normalizeStoredCandidateDecision } = require('../candidate-decision')

const createCandidateValidationError = (code, message) => {
  const error = new Error(message)
  error.code = code
  return error
}

const hasCurrentEmbeddedHash = (value) => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const recordedHash = String(value.hash || '').trim().toLowerCase()
  if (!/^[a-f0-9]{64}$/.test(recordedHash)) return false
  const { hash: _hash, ...valueWithoutHash } = value
  return crypto.createHash('sha256').update(JSON.stringify(valueWithoutHash)).digest('hex') === recordedHash
}

const assertRetainedCandidateAssetCurrent = ({ dataDir, runId, candidate }) => {
  const relativePath = String(candidate?.relativePath || '').trim().replace(/\\/g, '/')
  if (!relativePath) throw createCandidateValidationError('candidate_asset_missing', 'Candidate asset path is missing')
  const expectedPrefix = `runs/${runId}/`
  if (
    relativePath.startsWith('/') ||
    /^[a-z][a-z0-9+.-]*:/i.test(relativePath) ||
    relativePath.split('/').includes('..') ||
    !relativePath.startsWith(expectedPrefix)
  ) {
    throw createCandidateValidationError('candidate_path_unsafe', 'Candidate asset path is unsafe')
  }
  const runDir = path.resolve(dataDir, 'runs', runId)
  const targetPath = path.resolve(dataDir, relativePath)
  if (!fs.existsSync(targetPath) || !fs.statSync(targetPath).isFile()) {
    throw createCandidateValidationError('candidate_asset_missing', 'Candidate asset is missing')
  }
  const realRunDir = fs.realpathSync.native(runDir)
  const realTargetPath = fs.realpathSync.native(targetPath)
  const relativeToRun = path.relative(realRunDir, realTargetPath)
  if (!relativeToRun || relativeToRun.startsWith('..') || path.isAbsolute(relativeToRun)) {
    throw createCandidateValidationError('candidate_path_unsafe', 'Candidate asset escaped the run directory')
  }
  if (sha256(realTargetPath) !== String(candidate.sha256 || '').trim().toLowerCase()) {
    throw createCandidateValidationError('candidate_hash_mismatch', 'Candidate asset changed after review')
  }
}

const verifyRetainedCandidateArtifact = ({ dataDir, runId, artifact, label }) => {
  const relativePath = String(artifact?.relativePath || '').trim().replace(/\\/g, '/')
  const expectedHash = String(artifact?.sha256 || '').trim().toLowerCase()
  if (!relativePath || !/^[a-f0-9]{64}$/.test(expectedHash)) {
    throw createCandidateValidationError('candidate_technically_unusable', `${label} evidence is incomplete`)
  }
  assertRetainedCandidateAssetCurrent({
    dataDir,
    runId,
    candidate: { relativePath, sha256: expectedHash }
  })
  return relativePath
}

const assertCandidateBindingsCurrent = ({ candidate, actionId, plan, canonical, profile, processorVersion = 1 }) => {
  const bindings = candidate?.bindings
  const expectedProfileHash = actionId === 'idle' ? '' : String(profile?.hash || '')
  if (
    !bindings ||
    String(bindings.planHash || '') !== String(plan?.hash || '') ||
    String(bindings.canonicalHash || '') !== String(canonical?.sha256 || '') ||
    String(bindings.profileHash || '') !== expectedProfileHash ||
    Number(bindings.processorVersion) !== processorVersion ||
    String(bindings.qualityProfileHash || '') !== String(getQualityFirstQualityProfile().hash || '')
  ) {
    throw createCandidateValidationError('candidate_binding_stale', 'Candidate dependency binding is missing or stale')
  }
}

const assertRetainedCandidateImageDecodable = async ({ dataDir, relativePath }) => {
  try {
    const metadata = await sharp(path.resolve(dataDir, String(relativePath || '')), { failOn: 'error' }).metadata()
    if (!metadata.width || !metadata.height) throw new Error('missing image dimensions')
  } catch (_) {
    throw createCandidateValidationError('candidate_decode_failed', 'Candidate image cannot be decoded')
  }
}

const reconstructLegacyActionCandidateDecision = async ({ dataDir, runId, candidate }) => {
  const artifacts = Array.isArray(candidate?.artifacts) ? candidate.artifacts : []
  const requiredRoles = ['raw-sheet', 'processed-sheet', 'contact-sheet', 'gif']
  const artifactsByRole = new Map(artifacts.map((artifact) => [String(artifact?.role || ''), artifact]))
  for (const role of requiredRoles) {
    const relativePath = verifyRetainedCandidateArtifact({
      dataDir,
      runId,
      artifact: artifactsByRole.get(role),
      label: `Legacy candidate ${role}`
    })
    await assertRetainedCandidateImageDecodable({ dataDir, relativePath })
  }
  return normalizeStoredCandidateDecision({
    ...candidate,
    technicalEligible: true,
    recommended: candidate?.eligible === true && candidate?.qa?.ok === true && candidate?.gate?.ok === true
  })
}

module.exports = {
  hasCurrentEmbeddedHash,
  createCandidateValidationError,
  assertRetainedCandidateAssetCurrent,
  assertRetainedCandidateImageDecodable,
  assertCandidateBindingsCurrent,
  reconstructLegacyActionCandidateDecision
}
