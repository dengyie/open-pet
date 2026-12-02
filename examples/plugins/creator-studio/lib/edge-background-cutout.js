const sharp = require('./sharp-compat')
const { readChromaPolicy, canKeyColor } = require('./chroma-color-policy')

const VISIBLE_ALPHA_THRESHOLD = 8
const BACKGROUND_COLOR_DISTANCE_THRESHOLD = 86
const DARK_BACKGROUND_COLOR_DISTANCE_THRESHOLD = 18
const BACKGROUND_LUMA_THRESHOLD = 216
const BACKGROUND_SATURATION_THRESHOLD = 38
const MIN_BACKGROUND_REMOVAL_RATIO = 0.08
const MIN_REMAINING_SUBJECT_RATIO = 0.01

const extractVisibleBounds = ({ data, info }) => {
  let minX = info.width
  let minY = info.height
  let maxX = -1
  let maxY = -1
  let visiblePixels = 0

  for (let y = 0; y < info.height; y += 1) {
    for (let x = 0; x < info.width; x += 1) {
      const pixelIndex = ((y * info.width) + x) * info.channels
      const alpha = data[pixelIndex + 3]
      if (alpha > 0) {
        visiblePixels += 1
        if (x < minX) minX = x
        if (y < minY) minY = y
        if (x > maxX) maxX = x
        if (y > maxY) maxY = y
      }
    }
  }

  if (visiblePixels <= 0) return null
  return {
    left: minX,
    top: minY,
    width: Math.max(1, (maxX - minX) + 1),
    height: Math.max(1, (maxY - minY) + 1)
  }
}

const getPixelIndex = ({ x, y, width, channels }) => ((y * width) + x) * channels

const getPixelColor = ({ data, index }) => ({
  r: data[index],
  g: data[index + 1],
  b: data[index + 2],
  alpha: data[index + 3]
})

const rgbDistance = (a, b) => (
  Math.abs(Number(a.r) - Number(b.r)) +
  Math.abs(Number(a.g) - Number(b.g)) +
  Math.abs(Number(a.b) - Number(b.b))
)

const luminance = ({ r, g, b }) => (0.2126 * Number(r)) + (0.7152 * Number(g)) + (0.0722 * Number(b))

const saturationRange = ({ r, g, b }) => Math.max(Number(r), Number(g), Number(b)) - Math.min(Number(r), Number(g), Number(b))

const resolveEdgeBackgroundColor = ({ data, info }) => {
  const samples = []
  const addSample = (x, y) => {
    const index = getPixelIndex({ x, y, width: info.width, channels: info.channels })
    const color = getPixelColor({ data, index })
    if (color.alpha > VISIBLE_ALPHA_THRESHOLD) samples.push(color)
  }
  const step = Math.max(1, Math.floor(Math.min(info.width, info.height) / 64))
  for (let x = 0; x < info.width; x += step) {
    addSample(x, 0)
    addSample(x, info.height - 1)
  }
  for (let y = 0; y < info.height; y += step) {
    addSample(0, y)
    addSample(info.width - 1, y)
  }
  if (samples.length === 0) return { r: 255, g: 255, b: 255 }
  const totals = samples.reduce((acc, color) => ({
    r: acc.r + color.r,
    g: acc.g + color.g,
    b: acc.b + color.b
  }), { r: 0, g: 0, b: 0 })
  return {
    r: totals.r / samples.length,
    g: totals.g / samples.length,
    b: totals.b / samples.length
  }
}

const isLikelyEdgeBackground = ({ color, backgroundColor }) => {
  if (color.alpha <= VISIBLE_ALPHA_THRESHOLD) return true
  // A wide distance around black includes authored dark-brown outlines.
  // Keep neutral dark matte removal conservative so connected contour pixels
  // cannot be flood-filled away along with the background.
  const distanceThreshold = luminance(backgroundColor) < 64 && saturationRange(backgroundColor) < BACKGROUND_SATURATION_THRESHOLD
    ? DARK_BACKGROUND_COLOR_DISTANCE_THRESHOLD : BACKGROUND_COLOR_DISTANCE_THRESHOLD
  if (rgbDistance(color, backgroundColor) <= distanceThreshold) return true
  return luminance(color) >= BACKGROUND_LUMA_THRESHOLD &&
    saturationRange(color) <= BACKGROUND_SATURATION_THRESHOLD
}

const sanitizeNearTransparentPixels = async (sourceInput, { alphaThreshold = VISIBLE_ALPHA_THRESHOLD } = {}) => {
  const decoded = await sharp(sourceInput)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true })
  const output = Buffer.from(decoded.data)
  const threshold = Math.max(0, Math.min(255, Math.round(Number(alphaThreshold) || 0)))
  for (let pixel = 0; pixel < decoded.info.width * decoded.info.height; pixel += 1) {
    const outputIndex = pixel * decoded.info.channels
    if (output[outputIndex + 3] > threshold) continue
    output[outputIndex] = 0
    output[outputIndex + 1] = 0
    output[outputIndex + 2] = 0
    output[outputIndex + 3] = 0
  }
  return sharp(output, {
    raw: {
      width: decoded.info.width,
      height: decoded.info.height,
      channels: decoded.info.channels
    }
  }).png().toBuffer()
}

// Enclosed pixels are ambiguous on a normal backdrop: white eyes and black
// outlines can match it. Only key saturated or near-black matte when an independent
// identity reference proves that color is absent, using a narrow dark tolerance.
const enclosedMatteDistance = async (backgroundColor, referenceInput) => {
  const channels = [backgroundColor.r, backgroundColor.g, backgroundColor.b].sort((a, b) => b - a)
  const chroma = channels[0] >= 220 && channels[1] <= 60
  const dark = channels[0] <= 8
  if (!referenceInput || (!chroma && !dark)) return 0
  const distance = dark ? DARK_BACKGROUND_COLOR_DISTANCE_THRESHOLD : BACKGROUND_COLOR_DISTANCE_THRESHOLD
  const reference = await sharp(referenceInput).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  let visible = 0
  for (let index = 0; index < reference.data.length; index += reference.info.channels) {
    const color = getPixelColor({ data: reference.data, index })
    if (color.alpha <= VISIBLE_ALPHA_THRESHOLD) continue
    visible += 1
    if (rgbDistance(color, backgroundColor) <= distance) return 0
  }
  return visible > 0 ? distance : 0
}

const createConnectedAuthoredGreenPalette = async (referenceInput) => {
  if (!referenceInput) return new Map()
  const reference = await sharp(referenceInput).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  const { data, info } = reference
  const pixelCount = info.width * info.height
  const mask = new Uint8Array(pixelCount)
  for (let pixel = 0; pixel < pixelCount; pixel += 1) {
    const offset = pixel * info.channels
    const r = data[offset], g = data[offset + 1], b = data[offset + 2]
    if (data[offset + 3] > VISIBLE_ALPHA_THRESHOLD && g >= 32 && g - r >= 8 && g - b >= 8) mask[pixel] = 1
  }
  const visited = new Uint8Array(pixelCount)
  const queue = new Int32Array(pixelCount)
  const palette = new Map()
  for (let start = 0; start < pixelCount; start += 1) {
    if (!mask[start] || visited[start]) continue
    let head = 0, tail = 0
    queue[tail++] = start
    visited[start] = 1
    while (head < tail) {
      const pixel = queue[head++]
      if (pixel % info.width > 0) {
        const left = pixel - 1
        if (mask[left] && !visited[left]) { visited[left] = 1; queue[tail++] = left }
      }
      if (pixel % info.width < info.width - 1) {
        const right = pixel + 1
        if (mask[right] && !visited[right]) { visited[right] = 1; queue[tail++] = right }
      }
      if (pixel >= info.width) {
        const above = pixel - info.width
        if (mask[above] && !visited[above]) { visited[above] = 1; queue[tail++] = above }
      }
      if (pixel < pixelCount - info.width) {
        const below = pixel + info.width
        if (mask[below] && !visited[below]) { visited[below] = 1; queue[tail++] = below }
      }
    }
    if (tail < 16) continue
    for (let index = 0; index < tail; index += 1) {
      const offset = queue[index] * info.channels
      const color = [data[offset], data[offset + 1], data[offset + 2]]
      const key = color.map(value => Math.floor(value / 16)).join(',')
      const bucket = palette.get(key) || []
      if (!bucket.some(existing => existing[0] === color[0] && existing[1] === color[1] && existing[2] === color[2])) bucket.push(color)
      palette.set(key, bucket)
    }
  }
  return palette
}

const removeReferenceAbsentGreenMatte = async ({ data, info, referenceInput }) => {
  if (!referenceInput) return null
  const authoredGreenPalette = await createConnectedAuthoredGreenPalette(referenceInput)
  let hasTransparency = false
  let greenPixelCount = 0
  for (let index = 0; index < info.width * info.height; index += 1) {
    const offset = index * info.channels
    const alpha = data[offset + 3]
    if (alpha < 255) hasTransparency = true
    if (alpha <= VISIBLE_ALPHA_THRESHOLD) continue
    const r = data[offset], g = data[offset + 1], b = data[offset + 2]
    if (g >= 64 && g - r >= 24 && g - b >= 24) greenPixelCount += 1
  }
  if (!hasTransparency || greenPixelCount < Math.max(16, Math.ceil(info.width * info.height * 0.0001))) return null
  const output = Buffer.from(data)
  let removedPixelCount = 0
  for (let pixel = 0; pixel < info.width * info.height; pixel += 1) {
    const offset = pixel * info.channels
    if (output[offset + 3] <= VISIBLE_ALPHA_THRESHOLD) continue
    const r = output[offset], g = output[offset + 1], b = output[offset + 2]
    if (g < 64 || g - r < 24 || g - b < 24) continue
    let authored = false
    if (authoredGreenPalette.size > 0) {
      const bucket = [r, g, b].map(value => Math.floor(value / 16))
      for (let redBucket = Math.max(0, bucket[0] - 1); redBucket <= Math.min(15, bucket[0] + 1) && !authored; redBucket += 1) {
        for (let greenBucket = Math.max(0, bucket[1] - 1); greenBucket <= Math.min(15, bucket[1] + 1) && !authored; greenBucket += 1) {
          for (let blueBucket = Math.max(0, bucket[2] - 1); blueBucket <= Math.min(15, bucket[2] + 1) && !authored; blueBucket += 1) {
            const colors = authoredGreenPalette.get(`${redBucket},${greenBucket},${blueBucket}`) || []
            authored = colors.some(color => Math.abs(color[0] - r) + Math.abs(color[1] - g) + Math.abs(color[2] - b) <= 24)
          }
        }
      }
    }
    if (authored) continue
    output[offset] = 0
    output[offset + 1] = 0
    output[offset + 2] = 0
    output[offset + 3] = 0
    removedPixelCount += 1
  }
  if (!removedPixelCount) return null
  return {
    buffer: await sharp(output, {
      raw: { width: info.width, height: info.height, channels: info.channels }
    }).png().toBuffer(),
    removed: true,
    removedPixelRatio: Number((removedPixelCount / (info.width * info.height)).toFixed(6))
  }
}

const removeOpaqueEdgeBackground = async (sourceInput, { referenceInput = null } = {}) => {
  const decoded = await sharp(sourceInput)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true })
  const bounds = extractVisibleBounds(decoded)
  const fullFrameVisible = bounds &&
    bounds.left === 0 &&
    bounds.top === 0 &&
    bounds.width === decoded.info.width &&
    bounds.height === decoded.info.height
  if (!fullFrameVisible) {
    const partialMatte = await removeReferenceAbsentGreenMatte({ data: decoded.data, info: decoded.info, referenceInput })
    if (partialMatte) return partialMatte
    return {
      buffer: sourceInput,
      removed: false,
      removedPixelRatio: 0
    }
  }

  const { data, info } = decoded
  const pixelCount = info.width * info.height
  const backgroundColor = resolveEdgeBackgroundColor({ data, info })
  const backgroundHex = '#' + [backgroundColor.r, backgroundColor.g, backgroundColor.b].map(value => Math.round(value).toString(16).padStart(2, '0')).join('')
  const chromaPolicy = await readChromaPolicy(referenceInput, backgroundHex, BACKGROUND_COLOR_DISTANCE_THRESHOLD)
  const visited = new Uint8Array(pixelCount)
  const backgroundMask = new Uint8Array(pixelCount)
  const queue = new Int32Array(pixelCount)
  let head = 0
  let tail = 0

  const tryEnqueue = (x, y) => {
    if (x < 0 || y < 0 || x >= info.width || y >= info.height) return
    const pixel = (y * info.width) + x
    if (visited[pixel]) return
    visited[pixel] = 1
    const color = getPixelColor({
      data,
      index: getPixelIndex({ x, y, width: info.width, channels: info.channels })
    })
    if (color.alpha > 0 && !canKeyColor([color.r, color.g, color.b], chromaPolicy)) return
    if (!isLikelyEdgeBackground({ color, backgroundColor })) return
    backgroundMask[pixel] = 1
    queue[tail] = pixel
    tail += 1
  }

  for (let x = 0; x < info.width; x += 1) {
    tryEnqueue(x, 0)
    tryEnqueue(x, info.height - 1)
  }
  for (let y = 1; y < info.height - 1; y += 1) {
    tryEnqueue(0, y)
    tryEnqueue(info.width - 1, y)
  }

  while (head < tail) {
    const pixel = queue[head]
    head += 1
    const x = pixel % info.width
    const y = Math.floor(pixel / info.width)
    tryEnqueue(x + 1, y)
    tryEnqueue(x - 1, y)
    tryEnqueue(x, y + 1)
    tryEnqueue(x, y - 1)
  }

  let removedPixelCount = tail
  const enclosedDistance = !chromaPolicy.authoredKeyChannel && !chromaPolicy.keyColorPresent && tail / pixelCount >= MIN_BACKGROUND_REMOVAL_RATIO
    ? await enclosedMatteDistance(backgroundColor, referenceInput) : 0
  if (enclosedDistance) {
    for (let pixel = 0; pixel < pixelCount; pixel += 1) {
      if (backgroundMask[pixel]) continue
      const color = getPixelColor({ data, index: pixel * info.channels })
      if (color.alpha > VISIBLE_ALPHA_THRESHOLD && rgbDistance(color, backgroundColor) <= enclosedDistance) {
        backgroundMask[pixel] = 1
        removedPixelCount += 1
      }
    }
  }
  const removedPixelRatio = pixelCount > 0 ? removedPixelCount / pixelCount : 0
  if (removedPixelRatio < MIN_BACKGROUND_REMOVAL_RATIO) {
    return {
      buffer: sourceInput,
      removed: false,
      removedPixelRatio: Number(removedPixelRatio.toFixed(6))
    }
  }

  const output = Buffer.from(data)
  let remainingVisiblePixels = 0
  for (let pixel = 0; pixel < pixelCount; pixel += 1) {
    const outputIndex = pixel * info.channels
    if (backgroundMask[pixel]) {
      output[outputIndex] = 0
      output[outputIndex + 1] = 0
      output[outputIndex + 2] = 0
      output[outputIndex + 3] = 0
    } else if (output[outputIndex + 3] > VISIBLE_ALPHA_THRESHOLD) {
      remainingVisiblePixels += 1
    }
  }

  if (remainingVisiblePixels / pixelCount < MIN_REMAINING_SUBJECT_RATIO) {
    return {
      buffer: sourceInput,
      removed: false,
      removedPixelRatio: 0
    }
  }

  // Apply the partial-alpha reference policy before enclosed matte can be
  // frozen into canonical identity and subsequent video conditioning.
  const partialMatte = await removeReferenceAbsentGreenMatte({ data: output, info, referenceInput })
  return {
    buffer: partialMatte?.buffer || await sharp(output, {
      raw: {
        width: info.width,
        height: info.height,
        channels: info.channels
      }
    }).png().toBuffer(),
    removed: true,
    removedPixelRatio: Number((removedPixelRatio + (partialMatte?.removedPixelRatio || 0)).toFixed(6))
  }
}

module.exports = {
  removeOpaqueEdgeBackground,
  sanitizeNearTransparentPixels
}
