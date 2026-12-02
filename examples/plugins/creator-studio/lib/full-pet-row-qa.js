const sharp = require('./sharp-compat')
const {
  FULL_PET_ROW_QUALITY,
  getOfficialFullPetRow
} = require('./full-pet-row-contract')
const {
  createQualityProfileEvidence,
  getDefaultQualityProfile
} = require('./pet-generation-quality-profile')

const getFramePath = (frame) => frame.path || frame

const measureFrame = async (frame, visibleAlphaThreshold) => {
  const framePath = getFramePath(frame)
  const { data, info } = await sharp(framePath)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true })

  let visiblePixels = 0
  let minX = info.width
  let minY = info.height
  let maxX = -1
  let maxY = -1
  let sumX = 0
  let sumY = 0
  let opaquePixels = 0

  for (let y = 0; y < info.height; y += 1) {
    for (let x = 0; x < info.width; x += 1) {
      const alpha = data[(y * info.width + x) * info.channels + 3]
      if (alpha <= visibleAlphaThreshold) continue
      if (alpha >= 250) opaquePixels += 1
      visiblePixels += 1
      minX = Math.min(minX, x)
      minY = Math.min(minY, y)
      maxX = Math.max(maxX, x)
      maxY = Math.max(maxY, y)
      sumX += x
      sumY += y
    }
  }

  if (visiblePixels === 0) {
    return {
      framePath,
      width: info.width,
      height: info.height,
      visiblePixels,
      alphaCoverage: 0,
      opaqueCoverage: 0,
      bbox: null,
      centroid: null,
      baseline: null
    }
  }

  const bbox = {
    left: minX,
    top: minY,
    right: maxX,
    bottom: maxY,
    width: maxX - minX + 1,
    height: maxY - minY + 1
  }
  return {
    framePath,
    width: info.width,
    height: info.height,
    visiblePixels,
    alphaCoverage: visiblePixels / (info.width * info.height),
    opaqueCoverage: opaquePixels / (info.width * info.height),
    bbox,
    centroid: {
      x: sumX / visiblePixels,
      y: sumY / visiblePixels
    },
    baseline: maxY
  }
}

const range = (values) => {
  if (values.length === 0) return 0
  return Math.max(...values) - Math.min(...values)
}

const ratioRange = (values) => {
  if (values.length === 0) return 0
  const min = Math.min(...values)
  const max = Math.max(...values)
  if (max <= 0) return 0
  return (max - min) / max
}

const maxCentroidDistance = (frames) => {
  const centroids = frames.map((frame) => frame.centroid).filter(Boolean)
  if (centroids.length === 0) return 0
  const average = centroids.reduce((acc, centroid) => ({
    x: acc.x + centroid.x,
    y: acc.y + centroid.y
  }), { x: 0, y: 0 })
  average.x /= centroids.length
  average.y /= centroids.length
  return Math.max(...centroids.map((centroid) => Math.hypot(centroid.x - average.x, centroid.y - average.y)))
}

const analyzeRowFrames = async ({
  actionId,
  frames,
  sourceKind,
  identityReferenceMeanRgb = null,
  identityReferenceDescriptor = null,
  qualityProfile = getDefaultQualityProfile()
}) => {
  const row = getOfficialFullPetRow(actionId)
  if (!row) {
    throw new Error(`Unknown official full-pet row: ${String(actionId || '').trim() || '(missing)'}`)
  }
  const normalizedFrames = Array.isArray(frames) ? frames : []
  if (sourceKind === 'video-direct-use') {
    const errors = normalizedFrames.length === row.frameCount ? [] : ['row_frame_count_mismatch']
    return {
      actionId: row.id,
      quality: errors.length ? FULL_PET_ROW_QUALITY.FAILED : 'video-direct-use',
      frameCount: normalizedFrames.length,
      expectedFrameCount: row.frameCount,
      errors,
      warnings: [],
      frames: normalizedFrames.map((frame, index) => ({ index, path: frame.path }))
    }
  }
  const limits = qualityProfile.row
  const measures = []
  for (const frame of normalizedFrames) {
    measures.push(await measureFrame(frame, limits.visibleAlphaThreshold))
  }

  const errors = []
  const warnings = []
  const visibleMeasures = measures.filter((measure) => measure.visiblePixels > 0 && measure.bbox)
  const uniqueFrameCount = new Set(visibleMeasures.map(measure => [measure.bbox.left, measure.bbox.top,
    measure.bbox.right, measure.bbox.bottom, Math.round(measure.centroid.x), Math.round(measure.centroid.y)].join(':'))).size
  const centroidDrift = maxCentroidDistance(visibleMeasures)
  const centroidYRange = range(visibleMeasures.map((measure) => measure.centroid.y))
  const baselineDrift = range(visibleMeasures.map((measure) => measure.baseline))
  const sizeDrift = Math.max(
    ratioRange(visibleMeasures.map((measure) => measure.bbox.width)),
    ratioRange(visibleMeasures.map((measure) => measure.bbox.height))
  )
  const edgeTouchFrameCount = visibleMeasures.filter((measure) => (
    measure.bbox.left <= limits.safeMarginPx ||
    measure.bbox.top <= limits.safeMarginPx ||
    measure.bbox.right >= measure.width - 1 - limits.safeMarginPx ||
    measure.bbox.bottom >= measure.height - 1 - limits.safeMarginPx
  )).length
  const maxAlphaCoverage = measures.length > 0 ? Math.max(...measures.map((measure) => measure.alphaCoverage || 0)) : 0
  const maxOpaqueCoverage = measures.length > 0 ? Math.max(...measures.map((measure) => measure.opaqueCoverage || 0)) : 0
  const startCentroidY = Number(visibleMeasures[0]?.centroid?.y || 0)
  const endCentroidY = Number(visibleMeasures[visibleMeasures.length - 1]?.centroid?.y || 0)
  const minimumCentroidY = visibleMeasures.length > 0
    ? Math.min(...visibleMeasures.map((measure) => measure.centroid.y))
    : 0
  const verticalMotion = {
    excursion: Number(Math.max(0, startCentroidY - minimumCentroidY).toFixed(2)),
    returnDrift: Number(Math.abs(endCentroidY - startCentroidY).toFixed(2))
  }

  if (normalizedFrames.length !== row.frameCount) {
    errors.push('row_frame_count_mismatch')
  }
  if (visibleMeasures.length !== measures.length) {
    errors.push('row_empty_frame')
  }
  if (edgeTouchFrameCount > 0) {
    warnings.push('row_frame_touches_edge')
  }
  if (centroidDrift > limits.maxCentroidDrift) warnings.push('row_centroid_drift')
  if (baselineDrift > limits.maxBaselineDrift) warnings.push('row_baseline_drift')
  if (maxAlphaCoverage > limits.maxAlphaCoverage || maxOpaqueCoverage > limits.maxAlphaCoverage) {
    warnings.push('row_opaque_coverage')
  }
  if (normalizedFrames.length) {
    warnings.push('semantic-sequence-review-required')
  }

  const approvedMirror = sourceKind === 'approved-mirror'
  const quality = errors.length > 0
    ? FULL_PET_ROW_QUALITY.FAILED
    : approvedMirror
      ? FULL_PET_ROW_QUALITY.APPROVED_MIRROR
      : FULL_PET_ROW_QUALITY.ROW_REAL

  return {
    actionId: row.id,
    quality,
    qualityProfile: createQualityProfileEvidence(qualityProfile),
    frameCount: normalizedFrames.length,
    expectedFrameCount: row.frameCount,
    uniqueFrameCount,
    centroidDrift,
    centroidYRange,
    baselineDrift,
    sizeDrift,
    edgeTouchFrameCount,
    maxAlphaCoverage: Number(maxAlphaCoverage.toFixed(6)),
    maxOpaqueCoverage: Number(maxOpaqueCoverage.toFixed(6)),
    motion: { comparison: 'perceptual-sequence-review' },
    verticalMotion,
    identityReference: { comparison: 'perceptual-sequence-review' },
    errors,
    warnings,
    frames: measures.map((measure, index) => ({
      index,
      path: measure.framePath,
      visiblePixels: measure.visiblePixels,
      bbox: measure.bbox,
      centroid: measure.centroid,
      baseline: measure.baseline
    }))
  }
}

module.exports = {
  analyzeRowFrames
}
