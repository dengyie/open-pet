const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const sharp = require('./sharp-compat')
const { createVisibleFeatureMask } = require('./visible-feature-mask')
const { readChromaPolicy } = require('./chroma-color-policy')

const { createStablePlacements } = require('./video-stabilizer')
const { measureBodyMask } = require('./character-scale-profile')
const { selectJumpingFrameIndexes } = require('./video-frame-extractor')

// Grok's requested chroma background is compressed and varies across the
// frame. A low threshold leaves disconnected green islands that look like
// subject components after edge-connected traversal.
const DEFAULT_BACKGROUND_TOLERANCE = 180

const matteError = (message) => Object.assign(new Error(`Invalid video matte pipeline input: ${message}`), {
  code: 'video_matte_pipeline_invalid'
})

const throwIfAborted = (signal) => {
  if (signal?.aborted) {
    const error = signal.reason instanceof Error ? signal.reason : new Error('Video matte pipeline canceled')
    error.code ||= 'video_matte_pipeline_canceled'
    throw error
  }
}

const SAFE_KEY_DISTANCE = 24

const clamp = (value, min, max) => Math.max(min, Math.min(max, value))

const parseHexColor = (value) => {
  const normalized = String(value || '').trim().toLowerCase()
  if (!/^#[0-9a-f]{6}$/.test(normalized)) throw matteError('background color must be a six digit hex color')
  return {
    r: Number.parseInt(normalized.slice(1, 3), 16),
    g: Number.parseInt(normalized.slice(3, 5), 16),
    b: Number.parseInt(normalized.slice(5, 7), 16)
  }
}

const normalizeThreshold = (value, label, fallback, max) => {
  const normalized = value === undefined ? fallback : Number(value)
  if (!Number.isFinite(normalized) || normalized < 0 || normalized > max) throw matteError(`${label} is invalid`)
  return normalized
}

// Scalar mirrors of chroma-color-policy helpers to avoid per-pixel array/closure allocations.
const hasReferenceChromaColor = (r, g, b, policy, tolerance = 16) => {
  const referenceColors = policy?.referenceColors
  if (!referenceColors || referenceColors.size === 0) return false
  const br = r >> 5
  const bg = g >> 5
  const bb = b >> 5
  const radius = Math.ceil(tolerance / 32)
  const xMin = Math.max(0, br - radius)
  const xMax = Math.min(7, br + radius)
  const yMin = Math.max(0, bg - radius)
  const yMax = Math.min(7, bg + radius)
  const zMin = Math.max(0, bb - radius)
  const zMax = Math.min(7, bb + radius)
  for (let x = xMin; x <= xMax; x += 1) {
    const xBase = x * 64
    for (let y = yMin; y <= yMax; y += 1) {
      const xyBase = xBase + y * 8
      for (let z = zMin; z <= zMax; z += 1) {
        const colors = referenceColors.get(xyBase + z)
        if (colors) {
          for (const value of colors) {
            if (Math.abs(r - (value >> 16)) + Math.abs(g - ((value >> 8) & 255)) + Math.abs(b - (value & 255)) <= tolerance) {
              return true
            }
          }
        }
      }
    }
  }
  return false
}

const canKeyRgb = (r, g, b, policy, keyR, keyG, keyB) => {
  if (!policy?.authoredKeyChannel && !policy?.keyColorPresent) return true
  if (policy.exactKeyConflict) return false
  return Math.abs(r - keyR) + Math.abs(g - keyG) + Math.abs(b - keyB) <= SAFE_KEY_DISTANCE
}

// A video can expose the backdrop inside a hair loop or between limbs. Those
// pixels are disconnected from the frame border. Key them only when an
// independent canonical proves that this saturated matte color is absent.
const canonicalChromaPolicy = async (referenceInput, backgroundColor, distance = DEFAULT_BACKGROUND_TOLERANCE + 28) => {
  const policy = await readChromaPolicy(referenceInput, backgroundColor, distance)
  const absent = policy.visible > 0 && !policy.authoredKeyChannel && !policy.keyColorPresent
  return { ...policy, keyAbsent: absent, spillAbsent: absent }
}

const processMatteFrame = async (sourceInput, {
  backgroundColor = '#12ff4d',
  tolerance = DEFAULT_BACKGROUND_TOLERANCE,
  softness = 28,
  despill = true,
  referenceInput = null
} = {}, resolvedChromaPolicy = null) => {
  const background = parseHexColor(backgroundColor)
  const colorTolerance = normalizeThreshold(tolerance, 'tolerance', 86, 765)
  const edgeSoftness = normalizeThreshold(softness, 'softness', 28, 765)
  const decoded = await sharp(sourceInput).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  const { data, info } = decoded
  const chromaPolicy = resolvedChromaPolicy || await canonicalChromaPolicy(referenceInput, backgroundColor, colorTolerance + edgeSoftness)
  const width = info.width
  const height = info.height
  const channels = info.channels
  const pixelCount = width * height
  const candidate = new Uint8Array(pixelCount)
  const visited = new Uint8Array(pixelCount)
  const queue = new Int32Array(pixelCount)
  const bgR = background.r
  const bgG = background.g
  const bgB = background.b
  const policyChannel = chromaPolicy.channel
  const otherA = chromaPolicy.otherChannels[0]
  const otherB = chromaPolicy.otherChannels[1]
  const policyKey = chromaPolicy.key
  const policyKeyR = policyKey ? policyKey[0] : 0
  const policyKeyG = policyKey ? policyKey[1] : 0
  const policyKeyB = policyKey ? policyKey[2] : 0
  const hasVisiblePolicy = chromaPolicy.visible > 0 && !chromaPolicy.authoredKeyChannel && !chromaPolicy.keyColorPresent
  const baseAllowedDistance = colorTolerance + edgeSoftness
  const distinctAllowedDistance = baseAllowedDistance + 100
  let head = 0
  let tail = 0
  for (let pixel = 0, offset = 0; pixel < pixelCount; pixel += 1, offset += channels) {
    const r = data[offset]
    const g = data[offset + 1]
    const b = data[offset + 2]
    const distance = Math.abs(r - bgR) + Math.abs(g - bgG) + Math.abs(b - bgB)
    const dominant = data[offset + policyChannel]
    const neutral = Math.max(data[offset + otherA], data[offset + otherB])
    const authoredReferenceColor = distance > 24 && hasReferenceChromaColor(r, g, b, chromaPolicy, 0)
    // Skin and pink details share the red channel but are far less saturated
    // than a red screen. Do not let that broad channel overlap freeze codec
    // variations of a distinct, absent matte hue into the silhouette.
    const distinctMatteHue = hasVisiblePolicy &&
      !authoredReferenceColor && dominant > 0 && (dominant - neutral) / dominant > 0.55
    const allowedDistance = distinctMatteHue ? distinctAllowedDistance : baseAllowedDistance
    candidate[pixel] = data[offset + 3] > 0 && distance <= allowedDistance &&
      (distinctMatteHue || (!authoredReferenceColor && canKeyRgb(r, g, b, chromaPolicy, policyKeyR, policyKeyG, policyKeyB))) ? 1 : 0
  }
  if (width > 0 && height > 0) {
    const bottomRowBase = (height - 1) * width
    for (let x = 0; x < width; x += 1) {
      if (candidate[x] && !visited[x]) {
        visited[x] = 1
        queue[tail++] = x
      }
      const bottom = bottomRowBase + x
      if (candidate[bottom] && !visited[bottom]) {
        visited[bottom] = 1
        queue[tail++] = bottom
      }
    }
    for (let y = 1; y < height - 1; y += 1) {
      const left = y * width
      if (candidate[left] && !visited[left]) {
        visited[left] = 1
        queue[tail++] = left
      }
      const right = left + width - 1
      if (candidate[right] && !visited[right]) {
        visited[right] = 1
        queue[tail++] = right
      }
    }
    while (head < tail) {
      const pixel = queue[head++]
      const x = pixel % width
      const y = (pixel - x) / width
      if (x + 1 < width) {
        const next = pixel + 1
        if (candidate[next] && !visited[next]) {
          visited[next] = 1
          queue[tail++] = next
        }
      }
      if (x > 0) {
        const next = pixel - 1
        if (candidate[next] && !visited[next]) {
          visited[next] = 1
          queue[tail++] = next
        }
      }
      if (y + 1 < height) {
        const next = pixel + width
        if (candidate[next] && !visited[next]) {
          visited[next] = 1
          queue[tail++] = next
        }
      }
      if (y > 0) {
        const next = pixel - width
        if (candidate[next] && !visited[next]) {
          visited[next] = 1
          queue[tail++] = next
        }
      }
    }
  }
  if (chromaPolicy.keyAbsent || (chromaPolicy.visible > 0 && !chromaPolicy.keyColorPresent)) {
    for (let pixel = 0; pixel < pixelCount; pixel += 1) {
      if (candidate[pixel]) visited[pixel] = 1
    }
  }

  const output = Buffer.from(data)
  const softnessDenom = Math.max(1, edgeSoftness)
  const bgKeyVal = policyChannel === 0 ? bgR : policyChannel === 1 ? bgG : bgB
  const bgOtherA = otherA === 0 ? bgR : otherA === 1 ? bgG : bgB
  const bgOtherB = otherB === 0 ? bgR : otherB === 1 ? bgG : bgB
  const keyExcess = bgKeyVal - Math.max(bgOtherA, bgOtherB)
  const keyExcessDenom = Math.max(1, keyExcess)
  const despillSpillAbsent = Boolean(despill && chromaPolicy.spillAbsent)
  const despillVisitedSpill = Boolean(despill && !chromaPolicy.spillAbsent && !chromaPolicy.authoredKeyChannel && !chromaPolicy.keyColorPresent)
  let removedPixelCount = 0
  let visiblePixelCount = 0
  for (let pixel = 0, offset = 0; pixel < pixelCount; pixel += 1, offset += channels) {
    const r = output[offset]
    const g = output[offset + 1]
    const b = output[offset + 2]
    const distance = Math.abs(r - bgR) + Math.abs(g - bgG) + Math.abs(b - bgB)
    if (visited[pixel]) {
      const alphaScale = distance <= colorTolerance ? 0 : clamp((distance - colorTolerance) / softnessDenom, 0, 1)
      output[offset + 3] = Math.round(output[offset + 3] * alphaScale)
    }
    // Codec mixtures near dark outlines can be far from the key RGB despite
    // containing strong chroma. Only suppress them when the independent pet
    // reference contains no authored color dominated by the key channel.
    if (despillSpillAbsent && output[offset + 3] > 0 && distance > 24 &&
      !hasReferenceChromaColor(r, g, b, chromaPolicy, 0)) {
      const neutral = Math.max(output[offset + otherA], output[offset + otherB])
      const excess = output[offset + policyChannel] - neutral
      if (excess > 0) {
        if (excess > 8) {
          const coverage = clamp(1 - excess / keyExcessDenom, 0, 1)
          output[offset + 3] = Math.round(output[offset + 3] * coverage)
        }
        output[offset + policyChannel] = neutral
      }
    }
    if (output[offset + 3] <= 8) output[offset + 3] = 0
    if (output[offset + 3] === 0) {
      output[offset] = 0
      output[offset + 1] = 0
      output[offset + 2] = 0
      removedPixelCount += 1
    } else {
      visiblePixelCount += 1
      if (despillVisitedSpill && visited[pixel]) {
        const neutral = Math.max(output[offset + otherA], output[offset + otherB])
        const spill = clamp((output[offset + policyChannel] - neutral) / 255, 0, 1) * (1 - output[offset + 3] / 255)
        output[offset + policyChannel] = Math.round(output[offset + policyChannel] * (1 - spill) + neutral * spill)
      }
    }
  }
  // Red-screen mixtures survive the narrow key because pink skin legitimately
  // shares that channel. Resolve only absent boundary colors against the frozen
  // reference palette. Green/blue keep their existing conservative color rules.
  if (despill) for (const policy of [chromaPolicy, ...(chromaPolicy.boundaryPolicies || [])]) {
    if (policy.channel === 0) removeBoundaryMatteFringe({ data: output, info, chromaPolicy: policy })
  }
  // Boundary cleanup can change coverage after the initial matte pass.
  removedPixelCount = 0
  visiblePixelCount = 0
  for (let pixel = 0; pixel < pixelCount; pixel++) {
    if (output[pixel * info.channels + 3] === 0) removedPixelCount++
    else visiblePixelCount++
  }
  const outputBuffer = await sharp(output, {
    raw: { width: info.width, height: info.height, channels: info.channels }
  }).png().toBuffer()
  return Object.freeze({
    buffer: outputBuffer,
    width: info.width,
    height: info.height,
    removedPixelRatio: Number((removedPixelCount / Math.max(1, pixelCount)).toFixed(6)),
    visiblePixelRatio: Number((visiblePixelCount / Math.max(1, pixelCount)).toFixed(6)),
    sha256: crypto.createHash('sha256').update(outputBuffer).digest('hex')
  })
}

const inspectAlphaBounds = async (input) => {
  const { data, info } = await sharp(input).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  let left = info.width
  let top = info.height
  let right = -1
  let bottom = -1
  let visible = 0
  for (let y = 0; y < info.height; y += 1) {
    for (let x = 0; x < info.width; x += 1) {
      const alpha = data[((y * info.width) + x) * info.channels + 3]
      if (alpha <= 0) continue
      visible += 1
      left = Math.min(left, x)
      top = Math.min(top, y)
      right = Math.max(right, x)
      bottom = Math.max(bottom, y)
    }
  }
  if (!visible) return null
  const body = measureBodyMask({ data, width: info.width, height: info.height })
  if (body.empty) return null
  const bounds = body.bodyBounds
  return {
    canvas: { width: info.width, height: info.height },
    bbox: { left: bounds.minX, top: bounds.minY, width: bounds.maxX - bounds.minX + 1, height: bounds.maxY - bounds.minY + 1 },
    root: { x: body.compactRootX * info.width, y: body.compactBaselineY * info.height },
    alphaCoverage: visible / (info.width * info.height),
    maskCoverage: body.bodyMaskArea / (info.width * info.height),
    hash: body.bodyMaskSha256,
    edgeTouch: left <= 0 || top <= 0 || right >= info.width - 1 || bottom >= info.height - 1,
    unmatchedComponentCount: body.unmatchedComponents.length,
    bodyMaskSha256: body.bodyMaskSha256 || '',
    visibleFeatureSha256: crypto.createHash('sha256').update(createVisibleFeatureMask({ data, ...info })).digest('hex')
  }
}

const hasInteriorColorScalar = (data, width, height, channels, distance, originalAlpha, x, y, r, g, b) => {
  const yStart = y > 7 ? y - 7 : 0
  const yEnd = y + 7 < height ? y + 7 : height - 1
  const xStart = x > 7 ? x - 7 : 0
  const xEnd = x + 7 < width ? x + 7 : width - 1
  for (let ny = yStart; ny <= yEnd; ny += 1) {
    const rowBase = ny * width
    for (let nx = xStart; nx <= xEnd; nx += 1) {
      const next = rowBase + nx
      if (distance[next] <= 5 || !originalAlpha[next]) continue
      const offset = next * channels
      if (Math.abs(data[offset] - r) + Math.abs(data[offset + 1] - g) + Math.abs(data[offset + 2] - b) <= 64) {
        return true
      }
    }
  }
  return false
}

const isRedScreenBlendScalar = (data, width, height, channels, distance, originalAlpha, chromaPolicy, bgR, bgG, bgB, pixel, x, y, r, g, b) => {
  if (chromaPolicy.channel !== 0 || distance[pixel] > 2 || r <= g + 16 || hasReferenceChromaColor(r, g, b, chromaPolicy, 16)) {
    return false
  }
  const yStart = y > 7 ? y - 7 : 0
  const yEnd = y + 7 < height ? y + 7 : height - 1
  const xStart = x > 7 ? x - 7 : 0
  const xEnd = x + 7 < width ? x + 7 : width - 1
  for (let ny = yStart; ny <= yEnd; ny += 1) {
    const rowBase = ny * width
    for (let nx = xStart; nx <= xEnd; nx += 1) {
      const next = rowBase + nx
      if (distance[next] < 3 || originalAlpha[next] < 240) continue
      const offset = next * channels
      const ir = data[offset]
      const ig = data[offset + 1]
      const ib = data[offset + 2]
      if (r < ir + 24 || g > ig - 8) continue
      const vx = bgR - ir
      const vy = bgG - ig
      const vz = bgB - ib
      const length = vx * vx + vy * vy + vz * vz
      if (!length) continue
      const amount = (vx * (r - ir) + vy * (g - ig) + vz * (b - ib)) / length
      if (amount < 0.2 || amount > 0.85) continue
      if (
        Math.abs(r - ir - amount * vx) +
        Math.abs(g - ig - amount * vy) +
        Math.abs(b - ib - amount * vz) <= 18
      ) {
        return true
      }
    }
  }
  return false
}

const removeBoundaryMatteFringe = ({ data, info, chromaPolicy }) => {
  const background = chromaPolicy?.key
  if (!background || !chromaPolicy.visible || chromaPolicy.exactKeyConflict) return 0
  const { channel, otherChannels } = chromaPolicy
  if (channel !== 0 && chromaPolicy.keyColorPresent) return 0
  const width = info.width
  const height = info.height
  const channels = info.channels
  const pixelCount = width * height
  const originalAlpha = new Uint8Array(pixelCount)
  const distance = new Uint8Array(pixelCount)
  distance.fill(255)
  const queue = new Int32Array(pixelCount)
  let head = 0
  let tail = 0
  for (let y = 0; y < height; y += 1) {
    const rowBase = y * width
    const isRowEdge = y === 0 || y === height - 1
    for (let x = 0; x < width; x += 1) {
      const pixel = rowBase + x
      const alpha = data[pixel * channels + 3]
      originalAlpha[pixel] = alpha
      if (!alpha || isRowEdge || x === 0 || x === width - 1) {
        distance[pixel] = 0
        queue[tail++] = pixel
      }
    }
  }
  while (head < tail) {
    const pixel = queue[head++]
    const nextDistance = distance[pixel] + 1
    if (nextDistance > 5) continue
    const x = pixel % width
    const y = (pixel - x) / width
    const dyMin = y > 0 ? -1 : 0
    const dyMax = y + 1 < height ? 1 : 0
    const dxMin = x > 0 ? -1 : 0
    const dxMax = x + 1 < width ? 1 : 0
    for (let dy = dyMin; dy <= dyMax; dy += 1) {
      const nyRow = (y + dy) * width
      for (let dx = dxMin; dx <= dxMax; dx += 1) {
        const next = nyRow + x + dx
        if (distance[next] <= nextDistance) continue
        distance[next] = nextDistance
        queue[tail++] = next
      }
    }
  }
  const bgR = background[0]
  const bgG = background[1]
  const bgB = background[2]
  const otherA = otherChannels[0]
  const otherB = otherChannels[1]
  const isChannel0 = channel === 0
  const noKeyColorPresent = !chromaPolicy.keyColorPresent
  // Reuse the dead BFS queue buffer to record offsets to clear after full-frame evaluation.
  const eraseOffsets = queue
  let removed = 0
  for (let y = 0, pixel = 0, offset = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1, pixel += 1, offset += channels) {
      if (!data[offset + 3]) continue
      const r = data[offset]
      const g = data[offset + 1]
      const b = data[offset + 2]
      const colorDistance = Math.abs(r - bgR) + Math.abs(g - bgG) + Math.abs(b - bgB)
      const dominant = data[offset + channel]
      const neutral = Math.max(data[offset + otherA], data[offset + otherB])
      // A red screen blended with blue hair can still be blue-dominant. Require
      // a local opaque interior color and a matching screen mixture, rather
      // than erasing purple edges merely because their hue looks suspicious.
      if (isChannel0 && isRedScreenBlendScalar(data, width, height, channels, distance, originalAlpha, chromaPolicy, bgR, bgG, bgB, pixel, x, y, r, g, b)) {
        eraseOffsets[removed++] = offset
        continue
      }
      if (colorDistance > 280 || dominant <= neutral) continue
      // Hair loops can enclose an earlier red matte, with no transparent neighbor
      // left to seed the boundary pass. Key only the strongly saturated, absent
      // hue; pink skin and independently authored red remain protected.
      if (isChannel0 && noKeyColorPresent && dominant >= 96 &&
        (dominant - neutral) / dominant > 0.4 && !hasReferenceChromaColor(r, g, b, chromaPolicy, 16)) {
        eraseOffsets[removed++] = offset
        continue
      }
      if (distance[pixel] > 5) continue
      // A global lip/skin palette must not protect an unrelated red hair halo.
      // Preserve exact authored details, or colors supported by nearby interior
      // pixels. Make all decisions on the same untouched frame to avoid erosion
      // depending on traversal order.
      if (isChannel0 && ((dominant - neutral) / Math.max(1, dominant) < 0.12 ||
        hasReferenceChromaColor(r, g, b, chromaPolicy, 0) ||
        (hasReferenceChromaColor(r, g, b, chromaPolicy, 32) && hasInteriorColorScalar(data, width, height, channels, distance, originalAlpha, x, y, r, g, b)))) continue
      eraseOffsets[removed++] = offset
    }
  }
  for (let i = 0; i < removed; i += 1) {
    const offset = eraseOffsets[i]
    data[offset] = data[offset + 1] = data[offset + 2] = data[offset + 3] = 0
  }
  return removed
}

const writeStableFrame = async ({ input, outputPath, placement, canvas, chromaPolicy }) => {
  const width = Math.max(1, Math.round(placement.width))
  const height = Math.max(1, Math.round(placement.height))
  const left = Math.round(placement.left)
  const top = Math.round(placement.top)
  if (left < 0 || top < 0 || left + width > canvas.width || top + height > canvas.height) {
    throw Object.assign(matteError('stabilized subject silhouette exceeds the declared canvas at the required body scale'), {
      code: 'video_normalization_overflow'
    })
  }
  const source = placement.source
  const resized = await sharp(input)
    .extract({ left: source.left, top: source.top, width: source.width, height: source.height })
    .resize({ width, height, fit: 'fill' }).png().toBuffer()
  const composite = sharp({
    create: { width: canvas.width, height: canvas.height, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } }
  }).composite([{ input: resized, left, top }])
  // Interpolation can mix two clean colors into a key-dominant edge again.
  // Keep the already resolved coverage; only remove that new channel excess,
  // under the same independent reference protection as source despilling.
  const { data, info } = await composite.ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  const { channel, otherChannels } = chromaPolicy || { channel: 1, otherChannels: [0, 2] }
  const otherA = otherChannels[0]
  const otherB = otherChannels[1]
  const spillAbsent = Boolean(chromaPolicy?.spillAbsent)
  const channels = info.channels
  for (let offset = 0; offset < data.length; offset += channels) {
    if (data[offset + 3] <= 8) { data[offset] = data[offset + 1] = data[offset + 2] = data[offset + 3] = 0; continue }
    if (spillAbsent) {
      const neutral = Math.max(data[offset + otherA], data[offset + otherB])
      data[offset + channel] = Math.min(data[offset + channel], neutral)
    }
  }
  removeBoundaryMatteFringe({ data, info, chromaPolicy })
  for (const policy of chromaPolicy?.boundaryPolicies || []) removeBoundaryMatteFringe({ data, info, chromaPolicy: policy })
  await sharp(data, { raw: { width: info.width, height: info.height, channels: info.channels } }).png().toFile(outputPath)
}

const processFrameSequence = async ({
  framePaths,
  outputDir,
  canvasWidth,
  canvasHeight,
  fps = 12,
  backgroundColor = '#12ff4d',
  inheritedBackgroundColor = null,
  inheritedReferenceInput = null,
  backgroundMode = 'color-key',
  referenceInput = null,
  padding = 0.1,
  anchorPolicy,
  targetStandingHeightRatio = null,
  maxTrajectoryExcursionRatio = null,
  selectJumpPhases = false,
  preserveSourceCoordinates = false,
  fixedSubjectHeight = null,
  referenceSubjectHeight = null,
  signal
} = {}) => {
  if (!Array.isArray(framePaths) || framePaths.length < 1 || framePaths.length > 128) throw matteError('framePaths must contain 1 to 128 frames')
  if (!Number.isInteger(Number(canvasWidth)) || !Number.isInteger(Number(canvasHeight))) throw matteError('canvas is invalid')
  if (!Number.isInteger(Number(fps)) || fps < 1 || fps > 60) throw matteError('fps is invalid')
  if (!['color-key', 'source-alpha'].includes(backgroundMode)) throw matteError('background mode is invalid')
  if (typeof preserveSourceCoordinates !== 'boolean') throw matteError('preserveSourceCoordinates must be a boolean')
  const chromaPolicy = backgroundMode === 'color-key'
    ? await canonicalChromaPolicy(referenceInput, backgroundColor) : null
  if (chromaPolicy && inheritedBackgroundColor && inheritedBackgroundColor !== backgroundColor) {
    // An action start pose may already contain an earlier matte. Its palette
    // cannot serve as independent evidence that those inherited pixels belong
    // to the pet; use the hash-verified canonical identity where available.
    chromaPolicy.boundaryPolicies = [await canonicalChromaPolicy(inheritedReferenceInput || referenceInput, inheritedBackgroundColor)]
  }
  const alphaDir = path.join(outputDir, 'alpha')
  const stableDir = path.join(outputDir, 'normalized')
  fs.mkdirSync(alphaDir, { recursive: true })
  fs.mkdirSync(stableDir, { recursive: true })
  let alphaFrames = []
  let frameMetrics = []
  for (let index = 0; index < framePaths.length; index += 1) {
    throwIfAborted(signal)
    const sourcePath = String(framePaths[index] || '')
    if (!sourcePath || !fs.existsSync(sourcePath) || !fs.statSync(sourcePath).isFile()) throw matteError(`frame ${index} is missing`)
    const matted = backgroundMode === 'source-alpha'
      ? await sharp(sourcePath).ensureAlpha().png().toBuffer().then((buffer) => ({ buffer, sha256: crypto.createHash('sha256').update(buffer).digest('hex') }))
      : await processMatteFrame(sourcePath, { backgroundColor }, chromaPolicy)
    const alphaPath = path.join(alphaDir, `${String(index + 1).padStart(4, '0')}.png`)
    fs.writeFileSync(alphaPath, matted.buffer)
    const metrics = await inspectAlphaBounds(matted.buffer)
    if (!metrics) throw matteError(`frame ${index} has no visible subject after matting`)
    const box = metrics.bbox
    if (anchorPolicy === 'action-relative-root-v1' && (box.left <= 0 || box.top <= 0 || box.left + box.width >= metrics.canvas.width || box.top + box.height >= metrics.canvas.height)) {
      // Border contact may be a moving hair tip rather than a missing body
      // part. Preserve it for semantic completeness review after safe fitting.
      metrics.sourceClipped = true
    }
    alphaFrames.push({ path: alphaPath, sha256: matted.sha256 })
    frameMetrics.push(metrics)
  }
  const sourceBorderContactIndexes = frameMetrics.flatMap((frame, index) => frame.sourceClipped ? [index] : [])
  let jumpPhaseSelectionWarning = false
  let selectedSourceIndexes
  if (selectJumpPhases) {
    try {
      selectedSourceIndexes = selectJumpingFrameIndexes(frameMetrics)
    } catch (_) {
      // A malformed or unexpected root trajectory is a visual defect for the
      // semantic reviewer, not a corrupt video. Preserve temporal coverage so
      // the action gate can assess the actual poses.
      const fallbackCount = Math.min(5, frameMetrics.length)
      selectedSourceIndexes = fallbackCount === 1 ? [0] : Array.from({ length: fallbackCount }, (_, index) =>
        Math.round(index * (frameMetrics.length - 1) / (fallbackCount - 1)))
      jumpPhaseSelectionWarning = true
    }
  } else selectedSourceIndexes = frameMetrics.map((_, index) => index)
  alphaFrames = selectedSourceIndexes.map((index) => alphaFrames[index])
  frameMetrics = selectedSourceIndexes.map((index) => frameMetrics[index])
  const placements = createStablePlacements({
    frames: frameMetrics,
    canvasWidth: Number(canvasWidth),
    canvasHeight: Number(canvasHeight),
    padding,
    anchorPolicy,
    targetStandingHeightRatio,
    maxTrajectoryExcursionRatio,
    preserveSourceCoordinates,
    fixedSubjectHeight,
    referenceSubjectHeight
  })
  const warnings = [
    ...(jumpPhaseSelectionWarning ? ['jump-phase-contract-not-detected'] : []),
    ...(sourceBorderContactIndexes.length ? ['video_source_clipped'] : []),
    ...(placements.scale < placements.requestedScale - 1e-6 ? ['video-sequence-fit-adjusted'] : []),
    ...(placements.trajectoryCapped ? ['video-jump-trajectory-adjusted'] : [])
  ]
  const normalizedFrames = []
  const normalizedFrameMetrics = []
  for (let index = 0; index < alphaFrames.length; index += 1) {
    throwIfAborted(signal)
    const normalizedPath = path.join(stableDir, `${String(index + 1).padStart(4, '0')}.png`)
    await writeStableFrame({
      input: alphaFrames[index].path,
      outputPath: normalizedPath,
      placement: placements.placements[index],
      canvas: placements.canvas,
      chromaPolicy
    })
    const normalizedMetrics = await inspectAlphaBounds(normalizedPath)
    if (!normalizedMetrics) throw matteError(`normalized frame ${index} has no visible subject`)
    normalizedFrameMetrics.push(normalizedMetrics)
    normalizedFrames.push({
      relativePath: path.relative(outputDir, normalizedPath).replace(/\\/g, '/'),
      path: normalizedPath,
      sha256: crypto.createHash('sha256').update(fs.readFileSync(normalizedPath)).digest('hex')
    })
  }
  throwIfAborted(signal)
  const columns = Math.ceil(Math.sqrt(normalizedFrames.length))
  const rows = Math.ceil(normalizedFrames.length / columns)
  const spriteSheetPath = path.join(outputDir, 'spritesheet.png')
  await sharp({
    create: {
      width: columns * placements.canvas.width,
      height: rows * placements.canvas.height,
      channels: 4,
      background: { r: 0, g: 0, b: 0, alpha: 0 }
    }
  }).composite(normalizedFrames.map((frame, index) => ({
    input: frame.path,
    left: (index % columns) * placements.canvas.width,
    top: Math.floor(index / columns) * placements.canvas.height
  }))).png().toFile(spriteSheetPath)
  const relativeFrames = normalizedFrames.map(({ relativePath, sha256 }) => ({ relativePath, sha256 }))
  const sidecar = {
    schemaVersion: 1,
    frameCount: normalizedFrames.length,
    fps: Number(fps),
    canvas: placements.canvas,
    layout: { columns, rows, readingOrder: 'left-to-right-top-to-bottom' },
    frames: relativeFrames,
    spriteSheet: {
      relativePath: path.relative(outputDir, spriteSheetPath).replace(/\\/g, '/'),
      sha256: crypto.createHash('sha256').update(fs.readFileSync(spriteSheetPath)).digest('hex')
    },
    metrics: frameMetrics,
    rawMetrics: frameMetrics,
    normalizedMetrics: normalizedFrameMetrics,
    trajectoryScale: placements.trajectoryScale,
    trajectoryExcursionLimit: placements.trajectoryExcursionLimit,
    trajectoryCapped: placements.trajectoryCapped,
    warnings,
    sourceBorderContactIndexes,
    preserveSourceCoordinates,
    fixedSubjectHeight: placements.fixedSubjectHeight ?? null,
    referenceSubjectHeight,
    inheritedBackgroundColor,
    selectedSourceIndexes
  }
  const sidecarPath = path.join(outputDir, 'video-sidecar.json')
  fs.writeFileSync(sidecarPath, `${JSON.stringify(sidecar, null, 2)}\n`)
  return Object.freeze({
    fps: Number(fps),
    canvas: placements.canvas,
    frameCount: normalizedFrames.length,
    alphaFrames: Object.freeze(alphaFrames.map((frame) => Object.freeze({ ...frame }))),
    normalizedFrames: Object.freeze(normalizedFrames.map((frame) => Object.freeze({ ...frame }))),
    frameMetrics: Object.freeze(frameMetrics.map((metric) => Object.freeze(metric))),
    normalizedFrameMetrics: Object.freeze(normalizedFrameMetrics.map((metric) => Object.freeze(metric))),
    placements,
    selectedSourceIndexes,
    warnings: Object.freeze(warnings),
    sourceBorderContactIndexes: Object.freeze(sourceBorderContactIndexes),
    spriteSheet: Object.freeze({
      path: spriteSheetPath,
      relativePath: sidecar.spriteSheet.relativePath,
      sha256: sidecar.spriteSheet.sha256,
      columns,
      rows
    }),
    sidecarPath
  })
}

module.exports = {
  DEFAULT_BACKGROUND_TOLERANCE,
  matteError,
  processFrameSequence,
  processMatteFrame,
  removeBoundaryMatteFringe
}
