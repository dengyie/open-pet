const crypto = require('crypto')
const fs = require('fs')
const path = require('path')
const sharp = require('../sharp-compat.cjs')
const { sanitizeLogText } = require('../log-safety.cjs')
const {
  MAX_LOSSLESS_REFERENCE_DIMENSION,
  MAX_REFERENCE_IMAGE_BYTES,
  MAX_REFERENCE_IMAGE_DIMENSION,
  REFERENCE_IMAGE_WEBP_QUALITY,
  REQUESTED_PROVIDER_OUTPUT_COUNT,
  getProviderGenerationBackgroundMode,
  getProviderImageQuality,
  isGptImage2Model
} = require('./config-and-url.cjs')

const ensureInsideDataDir = ({ dataDir, dataRelativeDir }) => {
  const root = path.resolve(String(dataDir || ''))
  const relativeDir = String(dataRelativeDir || '').trim()
  if (!root || !relativeDir) throw new Error('Image generation output must target the allowed data directory')
  if (!fs.existsSync(root)) fs.mkdirSync(root, { recursive: true })
  const targetDir = path.resolve(root, relativeDir)
  const relative = path.relative(root, targetDir)
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) {
    throw new Error('Image generation output must stay inside the allowed data directory')
  }
  const existingPath = fs.existsSync(targetDir)
    ? targetDir
    : (() => {
        let currentPath = path.dirname(targetDir)
        while (currentPath && !fs.existsSync(currentPath)) {
          const nextPath = path.dirname(currentPath)
          if (nextPath === currentPath) break
          currentPath = nextPath
        }
        return currentPath
      })()
  const realRoot = fs.realpathSync.native(root)
  const realExistingPath = fs.realpathSync.native(existingPath)
  const realRelative = path.relative(realRoot, realExistingPath)
  if (realRelative.startsWith('..') || path.isAbsolute(realRelative)) {
    throw new Error('Image generation output must stay inside the allowed data directory')
  }
  return { root, relativeDir, targetDir }
}

const sha256File = (filePath) => {
  const hash = crypto.createHash('sha256')
  hash.update(fs.readFileSync(filePath))
  return hash.digest('hex')
}

const writeOutputPng = ({ targetDir, index, bytes }) => {
  if (!Buffer.isBuffer(bytes) && !(bytes instanceof Uint8Array)) {
    throw new Error('Image output bytes must be a Buffer or Uint8Array')
  }
  const buffer = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes)
  if (!buffer.length) {
    throw new Error('Image output bytes cannot be empty')
  }
  fs.mkdirSync(targetDir, { recursive: true })
  const fileName = `${String(index).padStart(4, '0')}.png`
  const outputPath = path.join(targetDir, fileName)
  const tempPath = path.join(targetDir, `.${fileName}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`)
  try {
    fs.writeFileSync(tempPath, buffer)
    fs.renameSync(tempPath, outputPath)
  } catch (error) {
    fs.rmSync(tempPath, { force: true })
    throw error
  }
  return { outputPath, fileName }
}

const persistDecodedOutputs = ({ decodedImages, targetDir, relativeDir }) => {
  const outputPaths = []
  try {
    return decodedImages.map((bytes, index) => {
      const { outputPath, fileName } = writeOutputPng({ targetDir, index: index + 1, bytes })
      outputPaths.push(outputPath)
      return {
        dataRelativePath: path.posix.join(relativeDir.replace(/\\/g, '/'), fileName),
        mimeType: 'image/png',
        sha256: sha256File(outputPath)
      }
    })
  } catch (error) {
    for (const outputPath of outputPaths) fs.rmSync(outputPath, { force: true })
    throw error
  }
}

const getImageMimeType = (filePath) => {
  const extension = path.extname(String(filePath || '')).toLowerCase()
  if (extension === '.jpg' || extension === '.jpeg') return 'image/jpeg'
  if (extension === '.webp') return 'image/webp'
  if (extension === '.gif') return 'image/gif'
  return 'image/png'
}

const createSafeReferenceRelativePath = (value) => {
  const normalized = String(value || '').trim().replace(/\\/g, '/')
  if (!normalized || normalized.startsWith('/') || normalized.includes('../')) return ''
  return normalized
}

const createReferenceContractError = (code, message) => {
  const error = new Error(message)
  error.code = code
  return error
}

const assertExactlyOneReferenceImage = (referenceImages) => {
  if (!Array.isArray(referenceImages) || referenceImages.length === 0) {
    throw createReferenceContractError(
      'reference_image_required',
      'Image generation requires exactly one reference image'
    )
  }
  if (referenceImages.length !== 1) {
    throw createReferenceContractError(
      'reference_image_count_invalid',
      'Image generation requires exactly one reference image; compose multiple sources into one local reference image'
    )
  }
}

const normalizeReferenceImages = async (referenceImages = [], { dataDir } = {}) => {
  assertExactlyOneReferenceImage(referenceImages)
  const rawDataDir = String(dataDir || '').trim()
  if (!rawDataDir) {
    throw createReferenceContractError(
      'reference_image_unusable',
      'Reference image data directory is unavailable'
    )
  }
  const root = path.resolve(rawDataDir)
  if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) {
    throw createReferenceContractError(
      'reference_image_unusable',
      'Reference image data directory is unavailable'
    )
  }
  const realRoot = fs.realpathSync.native(root)
  return Promise.all(referenceImages
    .map(async (entry, index) => {
      if (!entry || typeof entry !== 'object') {
        throw createReferenceContractError(
          'reference_image_invalid',
          `Reference image ${index + 1} must be an object`
        )
      }
      const rawSourcePath = String(entry.path || '').trim()
      if (!rawSourcePath) {
        throw createReferenceContractError(
          'reference_image_invalid',
          `Reference image ${index + 1} path is required`
        )
      }
      const sourcePath = path.resolve(rawSourcePath)
      if (!fs.existsSync(sourcePath)) {
        throw createReferenceContractError(
          'reference_image_unusable',
          `Reference image ${index + 1} does not exist`
        )
      }
      if (fs.lstatSync(sourcePath).isSymbolicLink()) {
        throw createReferenceContractError(
          'reference_image_unusable',
          `Reference image ${index + 1} must not be a symbolic link`
        )
      }
      const stat = fs.statSync(sourcePath)
      if (!stat.isFile()) {
        throw createReferenceContractError(
          'reference_image_unusable',
          `Reference image ${index + 1} must be a regular file`
        )
      }
      const realSourcePath = fs.realpathSync.native(sourcePath)
      const relativeToRoot = path.relative(realRoot, realSourcePath)
      if (!relativeToRoot || relativeToRoot.startsWith('..') || path.isAbsolute(relativeToRoot)) {
        throw createReferenceContractError(
          'reference_image_unusable',
          `Reference image ${index + 1} must stay inside the allowed data directory`
        )
      }
      const fileName = String(entry.fileName || path.basename(sourcePath) || `reference-${index + 1}.png`).trim() || `reference-${index + 1}.png`
      const mimeType = String(entry.mimeType || getImageMimeType(sourcePath)).trim() || 'image/png'
      const sourceBytes = fs.readFileSync(sourcePath)
      let bytes = sourceBytes
      let normalizedFileName = fileName
      let normalizedMimeType = mimeType
      // Keep small references untouched. Larger pixel-art and reference-board
      // PNGs often fit the upload budget losslessly without losing geometry.
      const needsCompression = sourceBytes.byteLength > MAX_REFERENCE_IMAGE_BYTES
      if (needsCompression) {
        try {
          const metadata = await sharp(sourceBytes).metadata()
          let normalizedBytes
          if (metadata.width > 0 && metadata.height > 0 &&
              metadata.width <= MAX_LOSSLESS_REFERENCE_DIMENSION && metadata.height <= MAX_LOSSLESS_REFERENCE_DIMENSION) {
            const lossless = await sharp(sourceBytes).rotate().webp({ lossless: true, effort: 4 }).toBuffer()
            if (lossless.byteLength <= MAX_REFERENCE_IMAGE_BYTES) normalizedBytes = lossless
          }
          normalizedBytes ||= await sharp(sourceBytes)
            .rotate()
            .resize({
              width: MAX_REFERENCE_IMAGE_DIMENSION,
              height: MAX_REFERENCE_IMAGE_DIMENSION,
              fit: 'inside',
              withoutEnlargement: true
            })
            .webp({ quality: REFERENCE_IMAGE_WEBP_QUALITY, alphaQuality: REFERENCE_IMAGE_WEBP_QUALITY })
            .toBuffer()
          bytes = normalizedBytes
          normalizedFileName = `${path.basename(fileName, path.extname(fileName)) || `reference-${index + 1}`}.webp`
          normalizedMimeType = 'image/webp'
        } catch (error) {
          throw createReferenceContractError(
            'reference_image_unusable',
            `Reference image ${index + 1} could not be normalized: ${sanitizeLogText(error?.message || error, { maxChars: 240 })}`
          )
        }
      }
      const sha256 = crypto.createHash('sha256').update(bytes).digest('hex')
      return {
        path: realSourcePath,
        fileName: normalizedFileName,
        mimeType: normalizedMimeType,
        byteLength: bytes.length,
        sha256,
        relativePath: createSafeReferenceRelativePath(entry.relativePath),
        metadataRelativePath: createSafeReferenceRelativePath(entry.metadataRelativePath),
        role: String(entry.role || 'reference-image').trim() || 'reference-image',
        bytes
      }
    }))
}

const createMultipartBoundary = () => `----OpenPetFormBoundary${crypto.randomBytes(12).toString('hex')}`

const sanitizeMultipartToken = (value, fallback) => {
  const normalized = String(value || '').replace(/[\r\n"]/g, '').trim()
  return normalized || fallback
}

const appendMultipartTextPart = (buffers, boundary, name, value) => {
  buffers.push(Buffer.from(
    `--${boundary}\r\n` +
    `Content-Disposition: form-data; name="${sanitizeMultipartToken(name, 'field')}"\r\n\r\n` +
    `${String(value)}\r\n`
  ))
}

const appendMultipartFilePart = (buffers, boundary, name, referenceImage) => {
  const fieldName = sanitizeMultipartToken(name, 'image')
  const fileName = sanitizeMultipartToken(referenceImage.fileName, 'reference.png')
  const mimeType = sanitizeMultipartToken(referenceImage.mimeType, 'application/octet-stream')
  buffers.push(Buffer.from(
    `--${boundary}\r\n` +
    `Content-Disposition: form-data; name="${fieldName}"; filename="${fileName}"\r\n` +
    `Content-Type: ${mimeType}\r\n\r\n`
  ))
  buffers.push(referenceImage.bytes)
  buffers.push(Buffer.from('\r\n'))
}

const buildProviderEditMultipartRequest = ({ model, prompt, constraints, referenceImages = [], outputCount = REQUESTED_PROVIDER_OUTPUT_COUNT }) => {
  assertExactlyOneReferenceImage(referenceImages)
  const boundary = createMultipartBoundary()
  const buffers = []
  const quality = getProviderImageQuality({ model, constraints })
  const backgroundMode = getProviderGenerationBackgroundMode({ model, constraints })
  appendMultipartFilePart(buffers, boundary, 'image', referenceImages[0])
  appendMultipartTextPart(buffers, boundary, 'model', model)
  appendMultipartTextPart(buffers, boundary, 'prompt', prompt)
  appendMultipartTextPart(buffers, boundary, 'size', `${constraints.width}x${constraints.height}`)
  appendMultipartTextPart(buffers, boundary, 'n', outputCount)
  if (quality) appendMultipartTextPart(buffers, boundary, 'quality', quality)
  if (!isGptImage2Model(model)) {
    appendMultipartTextPart(buffers, boundary, 'background', backgroundMode)
    appendMultipartTextPart(buffers, boundary, 'response_format', 'b64_json')
  }
  buffers.push(Buffer.from(`--${boundary}--\r\n`))
  const body = Buffer.concat(buffers)
  return {
    body,
    headers: {
      'Content-Type': `multipart/form-data; boundary=${boundary}`,
      'Content-Length': String(body.byteLength)
    }
  }
}

const buildProviderGenerationJsonRequest = ({ model, prompt, constraints, outputCount }) => {
  const quality = getProviderImageQuality({ model, constraints })
  const body = {
    model,
    prompt,
    n: outputCount,
    size: `${constraints.width}x${constraints.height}`,
    ...(quality ? { quality } : {})
  }
  return {
    body: JSON.stringify(body),
    headers: { 'Content-Type': 'application/json' }
  }
}

const createConditioningSummary = ({
  endpoint,
  referenceImages = [],
  constraints,
  model,
  promptCompiler = null,
  textToImage = false,
  outputCount = REQUESTED_PROVIDER_OUTPUT_COUNT
}) => ({
  mode: textToImage ? 'text-to-image' : 'image-edit',
  endpoint,
  referenceImageCount: referenceImages.length,
  ...(!textToImage ? { multipartImageField: 'image' } : {}),
  requestedOutputCount: outputCount,
  requestedTransparent: Boolean(constraints?.transparent),
  size: `${constraints?.width || 0}x${constraints?.height || 0}`,
  quality: getProviderImageQuality({ model, constraints }),
  ...(promptCompiler ? { promptCompiler } : {}),
  references: referenceImages.map((referenceImage) => ({
    fileName: referenceImage.fileName,
    mimeType: referenceImage.mimeType,
    sha256: referenceImage.sha256,
    byteLength: referenceImage.byteLength,
    relativePath: referenceImage.relativePath,
    metadataRelativePath: referenceImage.metadataRelativePath,
    role: referenceImage.role
  })),
  model: String(model || '')
})

module.exports = {
  ensureInsideDataDir,
  sha256File,
  writeOutputPng,
  persistDecodedOutputs,
  getImageMimeType,
  createSafeReferenceRelativePath,
  createReferenceContractError,
  assertExactlyOneReferenceImage,
  normalizeReferenceImages,
  createMultipartBoundary,
  sanitizeMultipartToken,
  appendMultipartTextPart,
  appendMultipartFilePart,
  buildProviderEditMultipartRequest,
  buildProviderGenerationJsonRequest,
  createConditioningSummary
}
