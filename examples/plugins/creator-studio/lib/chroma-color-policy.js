const sharp = require('./sharp-compat')

const MATTE_COLORS = Object.freeze(['#12ff4d', '#244dff', '#ff244d'])
const SAFE_KEY_DISTANCE = 24
const rgb = color => [1, 3, 5].map(offset => Number.parseInt(color.slice(offset, offset + 2), 16))
const colorDistance = (color, key) => color.reduce((sum, value, index) => sum + Math.abs(value - key[index]), 0)
const paletteBucket = (r, g, b) => ((r >> 5) * 64) + ((g >> 5) * 8) + (b >> 5)

// A warm skin tone must not veto an entire red matte. Retain actual reference
// colors so boundary cleanup can protect red details without protecting every
// pixel whose red channel happens to be dominant.
const isReferenceChromaColor = (color, policy, tolerance = 16) => {
  if (!policy?.referenceColors) return false
  const [r, g, b] = color
  const buckets = color.map(value => value >> 5)
  const radius = Math.ceil(tolerance / 32)
  for (let x = Math.max(0, buckets[0] - radius); x <= Math.min(7, buckets[0] + radius); x++) {
    for (let y = Math.max(0, buckets[1] - radius); y <= Math.min(7, buckets[1] + radius); y++) {
      for (let z = Math.max(0, buckets[2] - radius); z <= Math.min(7, buckets[2] + radius); z++) {
        const colors = policy.referenceColors.get(x * 64 + y * 8 + z)
        if (colors) for (const value of colors) {
          if (Math.abs(r - (value >> 16)) + Math.abs(g - ((value >> 8) & 255)) + Math.abs(b - (value & 255)) <= tolerance) return true
        }
      }
    }
  }
  return false
}

const describeChromaColor = color => {
  if (!/^#[0-9a-f]{6}$/i.test(color)) throw new Error('Invalid chroma background color')
  const key = rgb(color), channel = key.indexOf(Math.max(...key))
  return { key, channel, otherChannels: [0, 1, 2].filter(index => index !== channel),
    name: ['red', 'green', 'blue'][channel], saturated: Math.max(...key) >= 220 && key.filter((_, i) => i !== channel).every(value => value <= 96) }
}

const readChromaPolicy = async (referenceInput, backgroundColor, keyDistance = 208) => {
  const description = describeChromaColor(backgroundColor)
  const policy = { ...description, visible: 0, authoredKeyChannel: false, keyColorPresent: false, exactKeyConflict: false, referenceColors: new Map() }
  let authoredKeyPixels = 0
  let keyColorPixels = 0
  let exactKeyPixels = 0
  if (!referenceInput || !description.saturated) return policy
  const { data, info } = await sharp(referenceInput).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  for (let offset = 0; offset < data.length; offset += info.channels) {
    // Even faint eyes, highlights and translucent accessories are authored.
    if (data[offset + 3] === 0) continue
    policy.visible++
    const bucket = paletteBucket(data[offset], data[offset + 1], data[offset + 2])
    if (!policy.referenceColors.has(bucket)) policy.referenceColors.set(bucket, new Set())
    policy.referenceColors.get(bucket).add((data[offset] << 16) | (data[offset + 1] << 8) | data[offset + 2])
    const [a, b] = description.otherChannels
    if (data[offset + description.channel] - Math.max(data[offset + a], data[offset + b]) > 8) {
      authoredKeyPixels++
    }
    const distance = Math.abs(data[offset] - description.key[0]) + Math.abs(data[offset + 1] - description.key[1]) + Math.abs(data[offset + 2] - description.key[2])
    if (distance <= keyDistance) keyColorPixels++
    if (distance <= SAFE_KEY_DISTANCE) exactKeyPixels++
  }
  // createChromaReference is a compact color swatch, so one contaminated
  // boundary color otherwise vetoes an entire video matte. Keep tiny identity
  // references strict, while requiring large palettes to show material usage.
  const materialColorCount = policy.visible > 10_000 ? Math.ceil(policy.visible * 0.01) : 1
  policy.authoredKeyChannel = authoredKeyPixels >= materialColorCount
  policy.keyColorPresent = keyColorPixels >= materialColorCount
  policy.exactKeyConflict = exactKeyPixels >= materialColorCount
  return policy
}

// Color is not a semantic mask. When authored color shares the key channel,
// only a narrow, distinct backdrop can be keyed. Exact collisions stay intact.
const canKeyColor = (color, policy) => (!policy?.authoredKeyChannel && !policy?.keyColorPresent) ||
  (!policy.exactKeyConflict && colorDistance(color, policy.key) <= SAFE_KEY_DISTANCE)

const scanReferences = async (referenceInputs, collectColors = false) => {
  const usage = [0, 0, 0]
  const exactConflicts = [0, 0, 0]
  const colors = collectColors ? new Set() : null
  const candidates = MATTE_COLORS.map(color => ({ color, ...describeChromaColor(color) }))
  for (const input of new Set(referenceInputs.filter(Boolean))) {
    const { data, info } = await sharp(input).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
    for (let offset = 0; offset < data.length; offset += info.channels) {
      if (!data[offset + 3]) continue
      const r = data[offset], g = data[offset + 1], b = data[offset + 2]
      if (colors) colors.add((r << 16) | (g << 8) | b)
      for (let index = 0; index < candidates.length; index++) {
        const { key, channel, otherChannels } = candidates[index]
        const distance = Math.abs(r - key[0]) + Math.abs(g - key[1]) + Math.abs(b - key[2])
        if (distance <= SAFE_KEY_DISTANCE) exactConflicts[index]++
        if (data[offset + channel] - Math.max(data[offset + otherChannels[0]], data[offset + otherChannels[1]]) > 8 || distance <= 208) usage[index]++
      }
    }
  }
  // Exact collisions are unsafe as a video matte. Among equally safe keys,
  // minimize broader palette overlap and preserve the stable color order.
  const backgroundColor = MATTE_COLORS.map((color, index) => ({ color, index }))
    .sort((left, right) => exactConflicts[left.index] - exactConflicts[right.index] || usage[left.index] - usage[right.index] || left.index - right.index)[0].color
  return { backgroundColor, colors }
}

const selectChromaBackground = async referenceInputs => (await scanReferences(referenceInputs)).backgroundColor

// Matting needs the visible palette, not reference geometry or repeated pixels.
// Retain each exact visible RGB once, including alpha-1 details. This small PNG
// freezes all identity/start-pose colors without duplicating full-size inputs.
const createChromaReference = async referenceInputs => {
  const { backgroundColor, colors } = await scanReferences(referenceInputs, true)
  const ordered = [...colors].sort((a, b) => a - b)
  const width = Math.min(256, Math.max(1, ordered.length)), height = Math.max(1, Math.ceil(ordered.length / width))
  const data = Buffer.alloc(width * height * 4)
  ordered.forEach((color, index) => data.set([color >> 16, (color >> 8) & 255, color & 255, 255], index * 4))
  const buffer = await sharp(data, { raw: { width, height, channels: 4 } }).png().toBuffer()
  return { backgroundColor, buffer }
}

module.exports = { readChromaPolicy, canKeyColor, isReferenceChromaColor, selectChromaBackground, createChromaReference, describeChromaColor }
