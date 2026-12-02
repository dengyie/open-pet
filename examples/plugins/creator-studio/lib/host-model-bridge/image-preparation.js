// Inspect and prepare generated identity/keyframe images using technical image invariants.

const sharp = require('../sharp-compat')
const { createIdentityDescriptor } = require('../identity-descriptor')
const { removeOpaqueEdgeBackground, sanitizeNearTransparentPixels } = require('../edge-background-cutout')
const fs = require('fs')
const path = require('path')

const clampNumber = (value, min, max) => Math.min(max, Math.max(min, Number(value) || 0))

const roundMetric = (value, digits = 4) => {
  const factor = 10 ** digits
  return Math.round((Number(value) || 0) * factor) / factor
}

const distanceRgb = (a = {}, b = {}) => {
  const dr = (Number(a.r) || 0) - (Number(b.r) || 0)
  const dg = (Number(a.g) || 0) - (Number(b.g) || 0)
  const db = (Number(a.b) || 0) - (Number(b.b) || 0)
  return Math.sqrt((dr * dr) + (dg * dg) + (db * db))
}

const readImageMaskMetrics = async (filePath) => {
  const decoded = await sharp(filePath)
    .ensureAlpha()
    .resize({
      width: 256,
      height: 256,
      fit: 'inside',
      withoutEnlargement: true
    })
    .raw()
    .toBuffer({ resolveWithObject: true })
  const { data, info } = decoded
  const width = Number(info.width) || 0
  const height = Number(info.height) || 0
  const totalPixels = width * height
  if (!width || !height || totalPixels <= 0) {
    return {
      width,
      height,
      visiblePixels: 0,
      coverage: 0,
      edgeRatio: 1,
      minPaddingRatio: 0,
      centerOffsetRatio: 1,
      meanRgb: { r: 0, g: 0, b: 0 },
      bounds: null
    }
  }

  let alphaVisiblePixels = 0
  const edgeSample = { r: 0, g: 0, b: 0, count: 0 }
  const edgeWidth = Math.max(2, Math.round(Math.min(width, height) * 0.02))
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const index = ((y * width) + x) * 4
      const alpha = data[index + 3]
      if (alpha > 24) alphaVisiblePixels += 1
      const onEdge = x < edgeWidth || y < edgeWidth || x >= width - edgeWidth || y >= height - edgeWidth
      if (onEdge && alpha > 24) {
        edgeSample.r += data[index]
        edgeSample.g += data[index + 1]
        edgeSample.b += data[index + 2]
        edgeSample.count += 1
      }
    }
  }
  const hasUsefulTransparency = alphaVisiblePixels < totalPixels * 0.96
  const edgeMean = edgeSample.count > 0
    ? {
        r: edgeSample.r / edgeSample.count,
        g: edgeSample.g / edgeSample.count,
        b: edgeSample.b / edgeSample.count
      }
    : { r: 255, g: 255, b: 255 }
  const useAlphaMask = hasUsefulTransparency

  let visiblePixels = 0
  let edgePixels = 0
  let minX = width
  let minY = height
  let maxX = -1
  let maxY = -1
  let sumX = 0
  let sumY = 0
  const rgb = { r: 0, g: 0, b: 0 }

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const index = ((y * width) + x) * 4
      const alpha = data[index + 3]
      if (alpha <= 24) continue
      const isForeground = useAlphaMask || distanceRgb({
        r: data[index],
        g: data[index + 1],
        b: data[index + 2]
      }, edgeMean) > 28
      if (!isForeground) continue
      visiblePixels += 1
      sumX += x
      sumY += y
      rgb.r += data[index]
      rgb.g += data[index + 1]
      rgb.b += data[index + 2]
      if (x < minX) minX = x
      if (y < minY) minY = y
      if (x > maxX) maxX = x
      if (y > maxY) maxY = y
      if (x < edgeWidth || y < edgeWidth || x >= width - edgeWidth || y >= height - edgeWidth) {
        edgePixels += 1
      }
    }
  }

  if (visiblePixels < totalPixels * 0.01 && !useAlphaMask && alphaVisiblePixels > 0) {
    return readImageMaskMetricsFromAlpha({ data, width, height, totalPixels, edgeWidth })
  }

  if (visiblePixels <= 0) {
    return {
      width,
      height,
      visiblePixels: 0,
      coverage: 0,
      edgeRatio: 1,
      minPaddingRatio: 0,
      centerOffsetRatio: 1,
      meanRgb: { r: 0, g: 0, b: 0 },
      bounds: null
    }
  }

  const boundsWidth = maxX - minX + 1
  const boundsHeight = maxY - minY + 1
  const centroidX = sumX / visiblePixels
  const centroidY = sumY / visiblePixels
  const targetCenterX = width * 0.5
  const targetCenterY = height * 0.54
  const centerOffsetRatio = Math.sqrt(
    ((centroidX - targetCenterX) / width) ** 2 +
    ((centroidY - targetCenterY) / height) ** 2
  )
  const minPadding = Math.min(minX, minY, width - maxX - 1, height - maxY - 1)
  return {
    width,
    height,
    visiblePixels,
    coverage: visiblePixels / totalPixels,
    edgeRatio: edgePixels / visiblePixels,
    minPaddingRatio: minPadding / Math.min(width, height),
    centerOffsetRatio,
    meanRgb: {
      r: rgb.r / visiblePixels,
      g: rgb.g / visiblePixels,
      b: rgb.b / visiblePixels
    },
    bounds: {
      left: minX,
      top: minY,
      right: maxX,
      bottom: maxY,
      width: boundsWidth,
      height: boundsHeight,
      centroidX,
      centroidY
    },
    identityDescriptor: createIdentityDescriptor({
      data,
      info,
      bounds: { left: minX, top: minY, right: maxX, bottom: maxY, width: boundsWidth, height: boundsHeight },
      alphaThreshold: 24
    })
  }
}

const inspectImageAlpha = async (sourceInput) => {
  const decoded = await sharp(sourceInput)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true })
  const pixelCount = decoded.info.width * decoded.info.height
  let transparentPixels = 0
  let opaquePixels = 0
  for (let index = 3; index < decoded.data.length; index += decoded.info.channels) {
    const alpha = decoded.data[index]
    if (alpha <= 24) transparentPixels += 1
    if (alpha >= 250) opaquePixels += 1
  }
  return {
    pixelCount,
    transparentPixels,
    opaquePixels,
    fullyOpaque: pixelCount > 0 && opaquePixels === pixelCount
  }
}

const prepareGeneratedKeyframeOutput = async (filePath, { referenceInput = null } = {}) => {
  const before = await inspectImageAlpha(filePath)
  const backgroundRemoval = await removeOpaqueEdgeBackground(filePath, { referenceInput })
  const sanitized = await sanitizeNearTransparentPixels(backgroundRemoval?.buffer || filePath)
  fs.writeFileSync(filePath, sanitized)
  const after = await inspectImageAlpha(filePath)
  const safe = !before.fullyOpaque || after.transparentPixels > 0
  return {
    safe,
    backgroundRemoved: Boolean(backgroundRemoval?.removed),
    backgroundRemovedPixelRatio: roundMetric(backgroundRemoval?.removedPixelRatio, 6),
    wasFullyOpaque: before.fullyOpaque,
    transparentPixelRatio: roundMetric(
      after.pixelCount > 0 ? after.transparentPixels / after.pixelCount : 0,
      6
    ),
    failureCondition: safe ? '' : 'background-not-safely-removable'
  }
}

// Provider identity images arrive at arbitrary dimensions and frequently use the
// full source canvas even when the character itself is transparent. Normalize the
// generated subject into the runtime canvas before technical QA so the identity
// asset has deterministic padding and a stable lower-center baseline.
const normalizeGeneratedCanonicalOutput = async (filePath, {
  canvasWidth = 1024,
  canvasHeight = 1024,
  targetHeightRatio = 0.72,
  baselineRatio = 0.88
} = {}) => {
  const source = path.resolve(String(filePath || ''))
  const width = Math.max(1, Math.round(Number(canvasWidth) || 1024))
  const height = Math.max(1, Math.round(Number(canvasHeight) || 1024))
  const targetHeight = Math.max(1, Math.floor(height * Math.max(0.5, Math.min(0.82, Number(targetHeightRatio) || 0.72))))
  const baseline = Math.max(1, Math.min(height - 1, Math.round(height * Math.max(0.72, Math.min(0.94, Number(baselineRatio) || 0.88)))))
  const trimmed = await sharp(source)
    .ensureAlpha()
    .trim({ background: { r: 0, g: 0, b: 0, alpha: 0 }, threshold: 1 })
    .png()
    .toBuffer()
  const trimmedMetadata = await sharp(trimmed).metadata()
  const subjectWidth = Math.max(1, Number(trimmedMetadata.width) || 0)
  const subjectHeight = Math.max(1, Number(trimmedMetadata.height) || 0)
  if (!subjectWidth || !subjectHeight) throw new Error('Canonical identity output has no visible subject')
  const resized = await sharp(trimmed)
    .resize({
      width: Math.max(1, Math.floor(width * 0.84)),
      height: targetHeight,
      fit: 'inside',
      withoutEnlargement: false,
      background: { r: 0, g: 0, b: 0, alpha: 0 }
    })
    .png()
    .toBuffer()
  const resizedMetadata = await sharp(resized).metadata()
  const renderedWidth = Math.max(1, Number(resizedMetadata.width) || 0)
  const renderedHeight = Math.max(1, Number(resizedMetadata.height) || 0)
  const left = Math.max(0, Math.round((width - renderedWidth) / 2))
  const top = Math.max(0, baseline - renderedHeight)
  const temporaryPath = `${source}.normalized-${process.pid}-${Date.now()}.png`
  await sharp({
    create: {
      width,
      height,
      channels: 4,
      background: { r: 0, g: 0, b: 0, alpha: 0 }
    }
  })
    .composite([{ input: resized, left, top }])
    .png()
    .toFile(temporaryPath)
  const retryWait = new Int32Array(new SharedArrayBuffer(4))
  for (let attempt = 0; ; attempt += 1) {
    try { fs.renameSync(temporaryPath, source); break } catch (error) {
      if (process.platform !== 'win32' || attempt >= 4 || !new Set(['EPERM', 'EACCES', 'EBUSY']).has(error?.code)) throw error
      Atomics.wait(retryWait, 0, 0, 15 * (attempt + 1))
    }
  }
  return {
    width,
    height,
    renderedWidth,
    renderedHeight,
    left,
    top,
    baseline
  }
}

const readImageMaskMetricsFromAlpha = ({ data, width, height, totalPixels, edgeWidth }) => {
  let visiblePixels = 0
  let edgePixels = 0
  let minX = width
  let minY = height
  let maxX = -1
  let maxY = -1
  let sumX = 0
  let sumY = 0
  const rgb = { r: 0, g: 0, b: 0 }
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const index = ((y * width) + x) * 4
      const alpha = data[index + 3]
      if (alpha <= 24) continue
      visiblePixels += 1
      sumX += x
      sumY += y
      rgb.r += data[index]
      rgb.g += data[index + 1]
      rgb.b += data[index + 2]
      if (x < minX) minX = x
      if (y < minY) minY = y
      if (x > maxX) maxX = x
      if (y > maxY) maxY = y
      if (x < edgeWidth || y < edgeWidth || x >= width - edgeWidth || y >= height - edgeWidth) {
        edgePixels += 1
      }
    }
  }
  if (visiblePixels <= 0) {
    return {
      width,
      height,
      visiblePixels: 0,
      coverage: 0,
      edgeRatio: 1,
      minPaddingRatio: 0,
      centerOffsetRatio: 1,
      meanRgb: { r: 0, g: 0, b: 0 },
      bounds: null
    }
  }
  const centroidX = sumX / visiblePixels
  const centroidY = sumY / visiblePixels
  const minPadding = Math.min(minX, minY, width - maxX - 1, height - maxY - 1)
  return {
    width,
    height,
    visiblePixels,
    coverage: visiblePixels / totalPixels,
    edgeRatio: edgePixels / visiblePixels,
    minPaddingRatio: minPadding / Math.min(width, height),
    centerOffsetRatio: Math.sqrt(
      ((centroidX - (width * 0.5)) / width) ** 2 +
      ((centroidY - (height * 0.54)) / height) ** 2
    ),
    meanRgb: {
      r: rgb.r / visiblePixels,
      g: rgb.g / visiblePixels,
      b: rgb.b / visiblePixels
    },
    bounds: {
      left: minX,
      top: minY,
      right: maxX,
      bottom: maxY,
      width: maxX - minX + 1,
      height: maxY - minY + 1,
      centroidX,
      centroidY
    },
    identityDescriptor: createIdentityDescriptor({
      data,
      info: { width, height, channels: 4 },
      bounds: {
        left: minX,
        top: minY,
        right: maxX,
        bottom: maxY,
        width: maxX - minX + 1,
        height: maxY - minY + 1
      },
      alphaThreshold: 24
    })
  }
}

module.exports = {
  readImageMaskMetrics,
  prepareGeneratedKeyframeOutput,
  roundMetric,
  normalizeGeneratedCanonicalOutput,
  clampNumber,
  distanceRgb
}
