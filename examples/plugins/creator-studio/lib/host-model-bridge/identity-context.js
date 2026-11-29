// Resolve the reusable character identity context for single-action generation.

const path = require('path')
const { isUsableLocalReferenceImage } = require('./references')
const { getDefaultQualityProfile } = require('../pet-generation-quality-profile')
const { buildAnchorReferenceBoard } = require('../anchor-reference-board')
const { createOutputFromGeneratedPath, resolveAnchorCharacterBrief } = require('./generation-records')

const createGeneratedOutputReferenceImage = ({ dataDir, output, role = 'generated-base-identity-reference' }) => {
  const materialized = createOutputFromGeneratedPath({ dataDir, output })
  if (!materialized) return null
  return {
    path: path.join(dataDir, materialized.dataRelativePath),
    fileName: path.basename(materialized.dataRelativePath),
    relativePath: materialized.dataRelativePath,
    role
  }
}

const hasUsableLocalReferenceImages = (referenceImages = [], dataDir = '') => (
  Array.isArray(referenceImages) &&
  referenceImages.length > 0 &&
  referenceImages.every((referenceImage) => (
    isUsableLocalReferenceImage({ dataDir, referenceImage })
  ))
)

const createFullPetActionIdentityContext = async ({
  dataDir,
  run,
  baseOutputs = [],
  originalReferenceImages = [],
  qualityProfile = getDefaultQualityProfile(),
  qualityGuidance = null
}) => {
  if (baseOutputs.length > 1) {
    throw new Error(
      `Creator Studio full-pet action identity requires exactly one canonical generated output; received ${baseOutputs.length}`
    )
  }
  const canonicalReference = createGeneratedOutputReferenceImage({
    dataDir,
    output: baseOutputs[0],
    role: 'canonical-generated-identity'
  })
  const usableOriginal = hasUsableLocalReferenceImages(originalReferenceImages, dataDir)
    ? originalReferenceImages[0]
    : null
  if (!canonicalReference) {
    const references = usableOriginal ? [usableOriginal] : []
    return {
      referenceImages: references,
      qualityReferenceImages: references,
      evidence: null
    }
  }
  const sourceReferences = [
    canonicalReference,
    usableOriginal
      ? {
          ...usableOriginal,
          role: 'original-source-identity'
        }
      : null
  ].filter(Boolean)
  if (sourceReferences.length === 1) {
    return {
      referenceImages: [canonicalReference],
      qualityReferenceImages: [canonicalReference],
      evidence: {
        role: canonicalReference.role,
        relativePath: canonicalReference.relativePath,
        metadataRelativePath: '',
        qualityReferenceRole: canonicalReference.role,
        qualityReferenceRelativePath: canonicalReference.relativePath
      }
    }
  }
  const board = await buildAnchorReferenceBoard({
    dataDir,
    runId: run.runId,
    sourceReferences,
    characterBrief: [
      resolveAnchorCharacterBrief(run),
      'Canonical generated identity is the pose, framing, scale, and cross-row continuity authority; original source remains the visible-detail authority.'
    ].filter(Boolean).join(' '),
    outputRelativeDir: path.join('runs', run.runId, 'inputs', 'keyframes', 'identity').replace(/\\/g, '/'),
    boardRole: 'full-pet-action-identity-board',
    fileBaseName: 'full-pet-action-identity-board',
    qualityProfile,
    qualityGuidance
  })
  const boardReference = {
    path: board.path,
    fileName: path.basename(board.relativePath),
    relativePath: board.relativePath,
    metadataRelativePath: board.metadataRelativePath,
    role: board.role
  }
  return {
    referenceImages: [boardReference],
    qualityReferenceImages: [canonicalReference],
    evidence: {
      role: board.role,
      relativePath: board.relativePath,
      metadataRelativePath: board.metadataRelativePath,
      qualityReferenceRole: canonicalReference.role,
      qualityReferenceRelativePath: canonicalReference.relativePath
    }
  }
}

const hasAnchorEligibleRunReference = (run = {}) => {
  const referenceImage = run?.input?.referenceImage
  return Number(referenceImage?.width) > 0 && Number(referenceImage?.height) > 0
}

module.exports = {
  createFullPetActionIdentityContext,
  hasAnchorEligibleRunReference,
  hasUsableLocalReferenceImages
}
