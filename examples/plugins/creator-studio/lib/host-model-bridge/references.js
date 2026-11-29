// Resolve and verify run-bound local reference images.

const path = require('path')
const fs = require('fs')
const crypto = require('crypto')

const createSafeRelativePath = (value) => {
  const normalized = String(value || '').trim().replace(/\\/g, '/')
  if (
    !normalized ||
    normalized.startsWith('/') ||
    /^[a-zA-Z]:\//.test(normalized) ||
    normalized.includes('\0') ||
    normalized.split('/').includes('..')
  ) return ''
  return normalized
}

const createReferenceImageFromRecord = ({ dataDir, record = {}, fallbackFileName = 'reference.png', fallbackRole = 'reference-image' }) => {
  const relativePath = createSafeRelativePath(record?.relativePath)
  if (!dataDir || !relativePath) return null
  const fileName = String(record?.fileName || path.basename(relativePath) || fallbackFileName).trim() || fallbackFileName
  return {
    path: path.join(dataDir, relativePath),
    fileName,
    relativePath,
    metadataRelativePath: createSafeRelativePath(record?.metadataRelativePath),
    sha256: String(record?.contentHash || record?.sha256 || '').trim(),
    role: String(record?.role || fallbackRole).trim() || fallbackRole
  }
}

const isUsableLocalReferenceImage = ({ dataDir, referenceImage }) => {
  const sourcePath = String(referenceImage?.path || '').trim()
  if (!dataDir || !sourcePath || !fs.existsSync(sourcePath)) return false
  try {
    const root = fs.realpathSync.native(path.resolve(dataDir))
    const source = fs.realpathSync.native(path.resolve(sourcePath))
    const relative = path.relative(root, source)
    if (relative.startsWith('..') || path.isAbsolute(relative) || !fs.statSync(source).isFile()) return false
    const recordedSha256 = String(referenceImage?.sha256 || '').trim().toLowerCase()
    if (/^[a-f0-9]{64}$/.test(recordedSha256)) {
      const actualSha256 = crypto.createHash('sha256').update(fs.readFileSync(source)).digest('hex')
      if (actualSha256 !== recordedSha256) return false
    }
    return true
  } catch (_) {
    return false
  }
}

const resolveOriginalReferenceImage = ({ dataDir, run }) => {
  const referenceInput = run?.input?.referenceImage
  if (!referenceInput) return null
  return createReferenceImageFromRecord({
    dataDir,
    record: {
      ...referenceInput,
      fileName: referenceInput.fileName || referenceInput.originalFileName || 'canonical-reference.png',
      role: 'canonical-reference'
    },
    fallbackFileName: 'canonical-reference.png',
    fallbackRole: 'canonical-reference'
  })
}

const findActionAnchorRecord = ({ anchorReferences, actionId }) => {
  const normalizedActionId = String(actionId || '').trim()
  if (!normalizedActionId || !Array.isArray(anchorReferences?.actionAnchors)) return null
  return anchorReferences.actionAnchors.find((anchor) => String(anchor?.actionId || '').trim() === normalizedActionId) || null
}

const findFinalActionBoardRecord = ({ anchorReferences, actionId }) => {
  const normalizedActionId = String(actionId || '').trim()
  if (!normalizedActionId || !Array.isArray(anchorReferences?.finalActionBoards)) return null
  return anchorReferences.finalActionBoards.find((board) => String(board?.actionId || '').trim() === normalizedActionId) || null
}

const resolveAnchorReferenceCandidates = ({ run, stage = 'final', actionId = '' }) => {
  const anchorReferences = run?.artifacts?.anchorReferences
  if (!anchorReferences || typeof anchorReferences !== 'object') return []
  const characterAnchor = anchorReferences.characterAnchor || null
  const compositeBoard = anchorReferences.compositeBoard || null
  const actionAnchor = findActionAnchorRecord({ anchorReferences, actionId })
  const finalActionBoard = findFinalActionBoardRecord({ anchorReferences, actionId })
  if (stage === 'character-anchor') return [compositeBoard]
  if (stage === 'action-anchor') return [characterAnchor, compositeBoard]
  return [finalActionBoard, actionAnchor, characterAnchor, compositeBoard]
}

const resolveRunReferenceImages = ({ dataDir, run, stage = 'final', actionId = '' }) => {
  if (!dataDir || !run || typeof run !== 'object') return []
  const anchorReference = resolveAnchorReferenceCandidates({ run, stage, actionId })
    .map((record) => createReferenceImageFromRecord({
      dataDir,
      record,
      fallbackFileName: 'anchor-reference.png',
      fallbackRole: 'anchor-reference'
    }))
    .find((referenceImage) => isUsableLocalReferenceImage({ dataDir, referenceImage }))
  const originalReference = resolveOriginalReferenceImage({ dataDir, run })
  const resolved = anchorReference || (
    isUsableLocalReferenceImage({ dataDir, referenceImage: originalReference })
      ? originalReference
      : null
  )
  return resolved ? [resolved] : []
}

const resolveRequiredRunReferenceImages = ({ dataDir, run, stage = 'final', actionId = '' }) => {
  const references = resolveRunReferenceImages({ dataDir, run, stage, actionId })
  assertExactlyOneProviderReferenceImage(references)
  return references
}

const createProviderReferenceContractError = (code, message) => {
  const error = new Error(message)
  error.code = code
  return error
}

const assertExactlyOneProviderReferenceImage = (referenceImages = []) => {
  if (!Array.isArray(referenceImages) || referenceImages.length === 0) {
    throw createProviderReferenceContractError(
      'reference_image_required',
      'Creator Studio image generation requires exactly one local reference image'
    )
  }
  if (referenceImages.length !== 1) {
    throw createProviderReferenceContractError(
      'reference_image_count_invalid',
      'Creator Studio image generation requires exactly one local reference image; build one local reference image before calling the image service'
    )
  }
}

module.exports = {
  createSafeRelativePath,
  assertExactlyOneProviderReferenceImage,
  createProviderReferenceContractError,
  isUsableLocalReferenceImage,
  resolveOriginalReferenceImage,
  resolveRequiredRunReferenceImages,
  resolveRunReferenceImages
}
