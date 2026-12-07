const fs = require('fs')
const path = require('path')
const { inferAnimationType } = require('./action-semantics')
const { averageIdentityDescriptors, createIdentityDescriptor } = require('./identity-descriptor')
const { resolveGeneratedImagePath } = require('./real-atlas-builder')

const SAFE_ACTION_ID_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9_-]*$/
const FRAME_WIDTH = 192
const FRAME_HEIGHT = 208
const MAX_FRAME_COUNT = 32
const CONTACT_SHEET_THUMB_WIDTH = 96
const CONTACT_SHEET_THUMB_HEIGHT = 104
const CONTACT_SHEET_LABEL_HEIGHT = 20
const CONTACT_SHEET_GAP = 12
const CONTACT_SHEET_COLUMNS = 4
const VISIBLE_ALPHA_THRESHOLD = 8

const assertSafeActionId = (actionId) => {
  if (!SAFE_ACTION_ID_PATTERN.test(actionId || '')) {
    throw new Error('Creator Studio actionId is invalid')
  }
}

const normalizeFrameCount = (value) => {
  const count = Number(value)
  if (!Number.isInteger(count) || count < 1 || count > MAX_FRAME_COUNT) {
    throw new Error(`Creator Studio action frameCount must be between 1 and ${MAX_FRAME_COUNT}`)
  }
  return count
}

const normalizeFrameIndex = ({ fileName, frameCount }) => {
  const match = String(fileName || '').match(/^(\d{4})\.png$/)
  if (!match) throw new Error('Creator Studio action frame fileName is invalid')
  const frameIndex = Number(match[1]) - 1
  if (!Number.isInteger(frameIndex) || frameIndex < 0 || frameIndex >= frameCount) {
    throw new Error('Creator Studio action frame fileName is outside the action frame range')
  }
  return frameIndex
}

const isCompleteFrameEvidence = ({ frames, frameCount }) => Array.from({ length: frameCount }, (_entry, index) => {
  const frame = frames[index]
  return frame?.fileName === `${String(index + 1).padStart(4, '0')}.png` &&
    Number(frame.width) === FRAME_WIDTH &&
    Number(frame.height) === FRAME_HEIGHT &&
    Number(frame.visiblePixels) > 0
}).every(Boolean)

const writeJson = (filePath, value) => {
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  fs.writeFileSync(filePath, `${JSON.stringify(value, null, 2)}\n`)
}

const getNearestExistingPath = (targetPath) => {
  let currentPath = targetPath
  while (!fs.existsSync(currentPath)) {
    const nextPath = path.dirname(currentPath)
    if (nextPath === currentPath) break
    currentPath = nextPath
  }
  return currentPath
}

const assertWritablePathInsideDataDir = ({ dataDir, targetPath, label }) => {
  const root = path.resolve(dataDir)
  const resolvedTarget = path.resolve(targetPath)
  const relative = path.relative(root, resolvedTarget)
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) {
    throw new Error(`Creator Studio ${label} must stay inside the data directory`)
  }
  if (!fs.existsSync(root)) fs.mkdirSync(root, { recursive: true })
  const realRoot = fs.realpathSync.native(root)
  const nearestExisting = getNearestExistingPath(resolvedTarget)
  const realExisting = fs.realpathSync.native(nearestExisting)
  const realRelative = path.relative(realRoot, realExisting)
  if (realRelative.startsWith('..') || path.isAbsolute(realRelative)) {
    throw new Error(`Creator Studio ${label} must stay inside the data directory`)
  }
  return resolvedTarget
}

const toDataRelativePath = ({ dataDir, targetPath }) => path
  .relative(path.resolve(dataDir), path.resolve(targetPath))
  .split(path.sep)
  .join('/')

const resolveGeneratedImageEntries = ({ dataDir, generationResult }) => {
  const outputs = Array.isArray(generationResult?.outputs) ? generationResult.outputs : []
  if (outputs.length === 0) {
    throw new Error('Generated image is missing')
  }
  if (outputs.length !== 1) {
    throw new Error('Deliverable action generation requires one complete provider-generated sprite sheet; multi-output frame sets are not allowed')
  }
  return outputs.map((output) => resolveGeneratedImagePath({
    dataDir,
    generationResult: { outputs: [output] }
  }))
}

const splitGridDimension = ({ size, count, index }) => {
  const start = Math.floor((size * index) / count)
  const end = Math.floor((size * (index + 1)) / count)
  return { start, size: Math.max(1, end - start) }
}

/**
 * Computes tight alpha-nonzero bounding box, centroid, lower-root anchor, mean RGB,
 * and identity descriptor from an RGBA pixel buffer.
 */
const extractVisibleBounds = ({ data, info }) => {
  let minX = info.width
  let minY = info.height
  let maxX = -1
  let maxY = -1
  let visiblePixels = 0
  let sumX = 0
  let sumY = 0
  let sumR = 0
  let sumG = 0
  let sumB = 0

  for (let y = 0; y < info.height; y += 1) {
    for (let x = 0; x < info.width; x += 1) {
      const pixelIndex = ((y * info.width) + x) * info.channels
      const alpha = data[pixelIndex + 3]
      if (alpha > 0) {
        visiblePixels += 1
        sumX += x
        sumY += y
        sumR += data[pixelIndex]
        sumG += data[pixelIndex + 1]
        sumB += data[pixelIndex + 2]
        if (x < minX) minX = x
        if (y < minY) minY = y
        if (x > maxX) maxX = x
        if (y > maxY) maxY = y
      }
    }
  }

  if (visiblePixels <= 0) return null
  const bounds = {
    left: minX,
    top: minY,
    width: Math.max(1, (maxX - minX) + 1),
    height: Math.max(1, (maxY - minY) + 1),
    right: maxX,
    bottom: maxY,
    centroidX: Number((sumX / visiblePixels).toFixed(2)),
    centroidY: Number((sumY / visiblePixels).toFixed(2)),
    baselineY: maxY,
    meanRgb: {
      r: Number((sumR / visiblePixels).toFixed(2)),
      g: Number((sumG / visiblePixels).toFixed(2)),
      b: Number((sumB / visiblePixels).toFixed(2))
    },
    visiblePixels
  }
  const lowerBandTop = Math.max(minY, maxY - Math.max(4, Math.floor((maxY - minY + 1) * 0.14)))
  let lowerMinX = info.width
  let lowerMaxX = -1
  for (let y = lowerBandTop; y <= maxY; y += 1) {
    for (let x = minX; x <= maxX; x += 1) {
      const pixelIndex = ((y * info.width) + x) * info.channels
      if (data[pixelIndex + 3] <= VISIBLE_ALPHA_THRESHOLD) continue
      lowerMinX = Math.min(lowerMinX, x)
      lowerMaxX = Math.max(lowerMaxX, x)
    }
  }
  bounds.lowerRootX = Number((lowerMaxX >= lowerMinX
    ? (lowerMinX + lowerMaxX) / 2
    : sumX / visiblePixels).toFixed(2))
  bounds.identityDescriptor = createIdentityDescriptor({ data, info, bounds, alphaThreshold: 0 })
  return bounds
}

const resolveIdentityReferenceMeanRgb = (generationResult = {}) => {
  const values = Array.isArray(generationResult?.keyframeSpriteRow?.keyframes)
    ? generationResult.keyframeSpriteRow.keyframes
        .map((keyframe) => keyframe?.quality?.metrics?.meanRgb)
        .filter((meanRgb) => meanRgb && typeof meanRgb === 'object')
    : []
  if (values.length === 0) return null
  return values.reduce((accumulator, meanRgb) => ({
    r: accumulator.r + (Number(meanRgb.r) || 0) / values.length,
    g: accumulator.g + (Number(meanRgb.g) || 0) / values.length,
    b: accumulator.b + (Number(meanRgb.b) || 0) / values.length
  }), { r: 0, g: 0, b: 0 })
}

const resolveIdentityReferenceDescriptor = (generationResult = {}) => averageIdentityDescriptors(
  Array.isArray(generationResult?.keyframeSpriteRow?.keyframes)
    ? generationResult.keyframeSpriteRow.keyframes
        .map((keyframe) => keyframe?.quality?.metrics?.identityDescriptor)
        .filter(Boolean)
    : []
)

const createSharedSequenceCrop = (preparedFrames = []) => {
  const validFrames = preparedFrames.filter((frame) => frame?.bounds)
  if (validFrames.length === 0) throw new Error('Generated action sheet contains no visible frame sources')
  const sourceWidth = Math.min(...validFrames.map((frame) => frame.width))
  const sourceHeight = Math.min(...validFrames.map((frame) => frame.height))
  const padding = Math.ceil(Math.min(sourceWidth, sourceHeight) * 0.04)
  const left = Math.max(0, Math.min(...validFrames.map((frame) => frame.bounds.left)) - padding)
  const top = Math.max(0, Math.min(...validFrames.map((frame) => frame.bounds.top)) - padding)
  const right = Math.min(sourceWidth - 1, Math.max(...validFrames.map((frame) => frame.bounds.right)) + padding)
  const bottom = Math.min(sourceHeight - 1, Math.max(...validFrames.map((frame) => frame.bounds.bottom)) + padding)
  return {
    left,
    top,
    width: Math.max(1, right - left + 1),
    height: Math.max(1, bottom - top + 1)
  }
}

const normalizeSharedCrop = (value = {}) => {
  const left = Number(value.left)
  const top = Number(value.top)
  const width = Number(value.width)
  const height = Number(value.height)
  if (
    !Number.isInteger(left) || left < 0 ||
    !Number.isInteger(top) || top < 0 ||
    !Number.isInteger(width) || width < 1 ||
    !Number.isInteger(height) || height < 1
  ) return null
  return { left, top, width, height }
}

const median = (values = []) => {
  const finiteValues = values.map(Number).filter(Number.isFinite).sort((left, right) => left - right)
  if (finiteValues.length === 0) return 0
  const middle = Math.floor(finiteValues.length / 2)
  return finiteValues.length % 2 === 0
    ? (finiteValues[middle - 1] + finiteValues[middle]) / 2
    : finiteValues[middle]
}

const resolveRootStabilizationPolicy = (action = {}) => {
  const animationType = inferAnimationType(action)
  return {
    mode: 'lower-center-root',
    animationType,
    stabilizeX: true,
    // Preserve intentional airborne motion while removing horizontal jitter.
    stabilizeY: animationType !== 'vertical_bounce'
  }
}

const clampFrameShift = ({ requestedShift, bounds, axis, dimension }) => {
  if (!bounds) return 0
  const start = axis === 'x' ? Number(bounds.left) : Number(bounds.top)
  const end = axis === 'x' ? Number(bounds.right) : Number(bounds.bottom)
  const minimum = -start
  const maximum = (dimension - 1) - end
  return Math.min(maximum, Math.max(minimum, Math.round(requestedShift)))
}

const numericRange = (values) => {
  const finiteValues = values.map(Number).filter(Number.isFinite)
  if (finiteValues.length === 0) return { min: 0, max: 0, range: 0, ratio: 1 }
  const min = Math.min(...finiteValues)
  const max = Math.max(...finiteValues)
  return {
    min,
    max,
    range: Number((max - min).toFixed(2)),
    ratio: min > 0 ? Number((max / min).toFixed(3)) : (max > 0 ? Infinity : 1)
  }
}

const sourceBoundsTouchCellEdge = (frame) => {
  const bounds = frame?.sourceBounds
  const cell = frame?.sourceCell
  if (!bounds || !cell || frame?.sourceOpaqueFullFrameTrimmed) return false
  const tolerance = 2
  const right = Number.isFinite(Number(bounds.right))
    ? Number(bounds.right)
    : Number(bounds.left || 0) + Number(bounds.width || 0) - 1
  const bottom = Number.isFinite(Number(bounds.bottom))
    ? Number(bounds.bottom)
    : Number(bounds.top || 0) + Number(bounds.height || 0) - 1
  return Number(bounds.left || 0) <= tolerance ||
    Number(bounds.top || 0) <= tolerance ||
    right >= Number(cell.width || 0) - 1 - tolerance ||
    bottom >= Number(cell.height || 0) - 1 - tolerance
}

/**
 * Evaluates frame completeness, crop boundaries, unused cells, and drift warnings.
 */
const createActionFrameQuality = async ({ frames, frameCount, extraction, framesDir, action = {}, loop, identityReferenceMeanRgb = null, identityReferenceDescriptor = null, sheetLayout = null }) => {
  const complete = isCompleteFrameEvidence({ frames, frameCount })
  const animationType = inferAnimationType(action)
  const frameBounds = frames.map((frame) => frame?.frameBounds).filter(Boolean)
  const heights = numericRange(frameBounds.map((bounds) => bounds.height))
  const widths = numericRange(frameBounds.map((bounds) => bounds.width))
  const visiblePixels = numericRange(frames.map((frame) => frame?.visiblePixels))
  const baseline = numericRange(frameBounds.map((bounds) => bounds.baselineY))
  const lowerRootX = numericRange(frameBounds.map((bounds) => bounds.lowerRootX))
  const centroidX = numericRange(frameBounds.map((bounds) => bounds.centroidX))
  const centroidY = numericRange(frameBounds.map((bounds) => bounds.centroidY))
  const sourceCellEdgeTouchCount = frames.filter(sourceBoundsTouchCellEdge).length
  const sourceCellEdgeTouchRatio = frames.length > 0
    ? Number((sourceCellEdgeTouchCount / frames.length).toFixed(3))
    : 0
  const mode = String(extraction?.mode || '')
  const opaqueMultiOutputFrameCount = mode === 'multi-output'
    ? frames.filter((frame) => frame?.sourceFilledFrame).length
    : 0
  const largeOpaqueMultiOutputFrameCount = mode === 'multi-output'
    ? frames.filter((frame) => {
        const bounds = frame?.sourceBounds || {}
        return frame?.sourceFilledFrame &&
          (Number(bounds.width || 0) > FRAME_WIDTH * 2 || Number(bounds.height || 0) > FRAME_HEIGHT * 2)
      }).length
    : 0
  const actionSheetMode = mode === 'action-sheet' ||
    mode === 'action-sheet-fallback' ||
    mode === 'provider-keyframe-row'
  const errors = []
  const warnings = []
  const centroidYValues = frameBounds.map((bounds) => Number(bounds.centroidY)).filter(Number.isFinite)
  const startCentroidY = centroidYValues[0] || 0
  const endCentroidY = centroidYValues[centroidYValues.length - 1] || 0
  const minimumCentroidY = centroidYValues.length > 0 ? Math.min(...centroidYValues) : 0
  const verticalMotion = {
    excursion: Number(Math.max(0, startCentroidY - minimumCentroidY).toFixed(2)),
    returnDrift: Number(Math.abs(endCentroidY - startCentroidY).toFixed(2))
  }

  if (!complete) {
    errors.push('Action frame QA is incomplete.')
  }
  if (complete && actionSheetMode && sourceCellEdgeTouchCount > 0) {
    errors.push('Generated action sheet appears cropped or sliced: one or more source cells touch grid boundaries.')
  }
  if (complete && opaqueMultiOutputFrameCount > 0) {
    errors.push('Generated multi-output action frames include opaque full-image backgrounds; frames must be transparent cutout sprites.')
  }
  if (complete && sheetLayout?.visibleUnusedCellCount > 0) {
    errors.push('action_sheet_unused_cell_not_empty')
  }
  if (complete && heights.range > 52 && heights.ratio > 1.45) {
    warnings.push('action_sprite_height_variation_high')
  }
  if (complete && visiblePixels.range > 3000 && visiblePixels.ratio > 1.8) {
    warnings.push('action_visible_area_variation_high')
  }
  if (complete && baseline.range > 30 && (heights.range > 38 || visiblePixels.ratio > 1.8)) {
    warnings.push('action_anchor_variation_high')
  } else if (complete && baseline.range > 24) {
    warnings.push('Action frame baseline drift is elevated; review for visible shake before using in production.')
  }

  return {
    ok: complete && errors.length === 0,
    errors,
    warnings,
    metrics: {
      frameCount: frames.length,
      perceptualReviewRequired: complete,
      sourceCellEdgeTouchCount,
      sourceCellEdgeTouchRatio,
      opaqueMultiOutputFrameCount,
      largeOpaqueMultiOutputFrameCount,
      visiblePixels,
      animationType,
      verticalMotion,
      frameBounds: {
        width: widths,
        height: heights,
        baselineY: baseline,
        lowerRootX,
        centroidX,
        centroidY
      },
      identityReference: { review: 'perceptual-sequence-evaluator' },
      sheetLayout
    }
  }
}

const createContactSheetLabel = ({ fileName, width }) => Buffer.from(`
  <svg width="${width}" height="${CONTACT_SHEET_LABEL_HEIGHT}" xmlns="http://www.w3.org/2000/svg">
    <text x="${Math.floor(width / 2)}" y="14" text-anchor="middle" font-family="Avenir Next, Arial, sans-serif" font-size="12" font-weight="700" fill="#66727f">${fileName}</text>
  </svg>
`)

const createExtractionWithMode = ({ extraction, mode }) => {
  const requestedMode = String(mode || '').trim()
  if (!requestedMode) return extraction
  return {
    ...(extraction || {}),
    mode: requestedMode,
    originalMode: extraction?.mode || ''
  }
}

const isProviderKeyframeSpriteRowGeneration = (generationResult = {}) => Boolean(
  generationResult?.keyframeSpriteRow?.ok === true &&
  Array.isArray(generationResult.outputs) &&
  generationResult.outputs.length === 1
)

const createFrameEvidenceRecord = ({
  fileName,
  frameInspection,
  fileSha256,
  frameSource,
  extraction,
  includeMeanRgb = false,
  includeSourceOutputIndex = false,
  repairedAt = undefined
}) => ({
  fileName,
  width: FRAME_WIDTH,
  height: FRAME_HEIGHT,
  sha256: frameInspection.sha256,
  fileSha256,
  visiblePixels: frameInspection.visiblePixels,
  frameBounds: frameInspection.bounds,
  ...(includeMeanRgb ? { meanRgb: frameInspection.bounds?.meanRgb || null } : {}),
  identityDescriptor: frameInspection.bounds?.identityDescriptor || null,
  sourceVisiblePixels: frameSource.normalized.sourceVisiblePixels,
  sourceBounds: frameSource.normalized.sourceBounds,
  sourceFilledFrame: frameSource.normalized.sourceFilledFrame,
  sourceOpaqueFullFrameTrimmed: frameSource.normalized.sourceOpaqueFullFrameTrimmed,
  sourceBackgroundRemoved: frameSource.normalized.sourceBackgroundRemoved,
  sourceBackgroundRemovedRatio: frameSource.normalized.sourceBackgroundRemovedRatio,
  stabilization: frameSource.normalized.stabilization,
  ...(extraction?.sourceCell ? { sourceCell: extraction.sourceCell } : {}),
  ...(includeSourceOutputIndex && Number.isInteger(extraction?.sourceOutputIndex)
    ? { sourceOutputIndex: extraction.sourceOutputIndex }
    : {}),
  ...(repairedAt !== undefined ? { repairedAt } : {})
})

module.exports = {
  SAFE_ACTION_ID_PATTERN,
  FRAME_WIDTH,
  FRAME_HEIGHT,
  MAX_FRAME_COUNT,
  CONTACT_SHEET_THUMB_WIDTH,
  CONTACT_SHEET_THUMB_HEIGHT,
  CONTACT_SHEET_LABEL_HEIGHT,
  CONTACT_SHEET_GAP,
  CONTACT_SHEET_COLUMNS,
  VISIBLE_ALPHA_THRESHOLD,
  assertSafeActionId,
  normalizeFrameCount,
  normalizeFrameIndex,
  isCompleteFrameEvidence,
  writeJson,
  getNearestExistingPath,
  assertWritablePathInsideDataDir,
  toDataRelativePath,
  resolveGeneratedImageEntries,
  splitGridDimension,
  extractVisibleBounds,
  resolveIdentityReferenceMeanRgb,
  resolveIdentityReferenceDescriptor,
  createSharedSequenceCrop,
  normalizeSharedCrop,
  median,
  resolveRootStabilizationPolicy,
  clampFrameShift,
  numericRange,
  sourceBoundsTouchCellEdge,
  createActionFrameQuality,
  createContactSheetLabel,
  createExtractionWithMode,
  isProviderKeyframeSpriteRowGeneration,
  createFrameEvidenceRecord
}
