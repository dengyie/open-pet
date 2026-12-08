const test = require('node:test')
const assert = require('node:assert/strict')
const { performance } = require('node:perf_hooks')
const sharp = require('sharp')

const {
  processMatteFrame,
  removeBoundaryMatteFringe
} = require('../../examples/plugins/creator-studio/lib/video-matte-pipeline')
const {
  readChromaPolicy,
  isReferenceChromaColor
} = require('../../examples/plugins/creator-studio/lib/chroma-color-policy')

// Reference implementation of the original removeBoundaryMatteFringe math/algorithm
// (preserving array/closure operations and exact floating-point evaluation order).
const referenceRemoveBoundaryMatteFringe = ({ data, info, chromaPolicy }) => {
  const background = chromaPolicy?.key
  if (!background || !chromaPolicy.visible || chromaPolicy.exactKeyConflict) return 0
  const { channel, otherChannels } = chromaPolicy
  if (channel !== 0 && chromaPolicy.keyColorPresent) return 0
  const originalAlpha = Buffer.alloc(info.width * info.height)
  for (let pixel = 0; pixel < originalAlpha.length; pixel++) originalAlpha[pixel] = data[pixel * info.channels + 3]
  const distance = new Uint8Array(originalAlpha.length).fill(255)
  const queue = new Int32Array(originalAlpha.length)
  let head = 0, tail = 0
  for (let pixel = 0; pixel < originalAlpha.length; pixel++) {
    const x = pixel % info.width, y = Math.floor(pixel / info.width)
    if (!originalAlpha[pixel] || x === 0 || y === 0 || x === info.width - 1 || y === info.height - 1) {
      distance[pixel] = 0
      queue[tail++] = pixel
    }
  }
  while (head < tail) {
    const pixel = queue[head++], nextDistance = distance[pixel] + 1
    if (nextDistance > 5) continue
    const x = pixel % info.width, y = Math.floor(pixel / info.width)
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const nx = x + dx, ny = y + dy
      if (nx < 0 || ny < 0 || nx >= info.width || ny >= info.height) continue
      const next = ny * info.width + nx
      if (distance[next] <= nextDistance) continue
      distance[next] = nextDistance
      queue[tail++] = next
    }
  }
  const hasInteriorColor = (pixel, color) => {
    const x = pixel % info.width, y = Math.floor(pixel / info.width)
    for (let dy = -7; dy <= 7; dy++) for (let dx = -7; dx <= 7; dx++) {
      const nx = x + dx, ny = y + dy
      if (nx < 0 || ny < 0 || nx >= info.width || ny >= info.height) continue
      const next = ny * info.width + nx
      if (distance[next] <= 5 || !originalAlpha[next]) continue
      const offset = next * info.channels
      if (Math.abs(data[offset] - color[0]) + Math.abs(data[offset + 1] - color[1]) + Math.abs(data[offset + 2] - color[2]) <= 64) return true
    }
    return false
  }
  const isRedScreenBlend = (pixel, color) => {
    if (channel !== 0 || distance[pixel] > 2 || color[0] <= color[1] + 16 || isReferenceChromaColor(color, chromaPolicy, 16)) return false
    const x = pixel % info.width, y = Math.floor(pixel / info.width)
    for (let dy = -7; dy <= 7; dy++) for (let dx = -7; dx <= 7; dx++) {
      const nx = x + dx, ny = y + dy
      if (nx < 0 || ny < 0 || nx >= info.width || ny >= info.height) continue
      const next = ny * info.width + nx, offset = next * info.channels
      if (distance[next] < 3 || originalAlpha[next] < 240) continue
      const interior = [data[offset], data[offset + 1], data[offset + 2]]
      if (color[0] < interior[0] + 24 || color[1] > interior[1] - 8) continue
      const vector = background.map((value, index) => value - interior[index])
      const length = vector.reduce((sum, value) => sum + value * value, 0)
      if (!length) continue
      const amount = vector.reduce((sum, value, index) => sum + value * (color[index] - interior[index]), 0) / length
      if (amount < 0.2 || amount > 0.85) continue
      if (color.reduce((sum, value, index) => sum + Math.abs(value - interior[index] - amount * vector[index]), 0) <= 18) return true
    }
    return false
  }
  const erase = []
  let removed = 0
  for (let offset = 0; offset < data.length; offset += info.channels) {
    if (!data[offset + 3]) continue
    const pixel = Math.floor(offset / info.channels)
    const colorDistance = Math.abs(data[offset] - background[0]) + Math.abs(data[offset + 1] - background[1]) + Math.abs(data[offset + 2] - background[2])
    const dominant = data[offset + channel]
    const neutral = Math.max(...otherChannels.map(index => data[offset + index]))
    const color = [data[offset], data[offset + 1], data[offset + 2]]
    if (isRedScreenBlend(pixel, color)) {
      erase.push(offset)
      removed++
      continue
    }
    if (colorDistance > 280 || dominant <= neutral) continue
    if (channel === 0 && !chromaPolicy.keyColorPresent && dominant >= 96 &&
      (dominant - neutral) / dominant > 0.4 && !isReferenceChromaColor(color, chromaPolicy, 16)) {
      erase.push(offset)
      removed++
      continue
    }
    if (distance[pixel] > 5) continue
    if (channel === 0 && ((dominant - neutral) / Math.max(1, dominant) < 0.12 ||
      isReferenceChromaColor(color, chromaPolicy, 0) ||
      (isReferenceChromaColor(color, chromaPolicy, 32) && hasInteriorColor(pixel, color)))) continue
    erase.push(offset)
    removed++
  }
  for (const offset of erase) data[offset] = data[offset + 1] = data[offset + 2] = data[offset + 3] = 0
  return removed
}

const buildSyntheticEdgeHeavy48x48 = () => {
  const width = 48
  const height = 48
  const data = Buffer.alloc(width * height * 4)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const offset = (y * width + x) * 4
      // Transparent outer frame & cutouts
      if (x < 3 || y < 3 || x >= width - 3 || y >= height - 3 || ((x === 14 || x === 34) && y >= 14 && y <= 34)) {
        data.set([255, 36, 77, 0], offset)
        continue
      }
      // Checkerboard boundary edges & thin appendages for dense distance-0..5 transitions
      const onOuterBand = x < 8 || y < 8 || x >= width - 8 || y >= height - 8
      if (onOuterBand) {
        if ((x + y) % 5 === 0) {
          // Transparent pinhole
          data.set([18, 255, 77, 0], offset)
        } else if ((x + y) % 3 === 0) {
          // Blue-dominant red-screen blend near blue hair
          data.set([148, 48, 166, 255], offset)
        } else if ((x + y) % 2 === 0) {
          // Compressed red-screen / green-screen blend
          data.set([220, 42, 82, 230], offset)
        } else {
          // Green-screen edge halo
          data.set([40, 210, 75, 240], offset)
        }
        continue
      }
      // Interior subject regions: dark interior, multi-channel gradients, highlights, and enclosed matte patch
      if (x >= 20 && x <= 27 && y >= 20 && y <= 27) {
        // Enclosed saturated red patch
        data.set([244, 50, 78, 255], offset)
      } else if (x < 24 && y < 24) {
        // Dark interior pixels & blue hair region
        data.set([20 + (x % 16), 36 + (y % 20), 190 + ((x + y) % 60), 255], offset)
      } else if (x >= 24 && y < 24) {
        // Near-background highlights + warm skin gradient
        data.set([Math.min(255, 200 + (x % 50)), 140 + (y % 40), 160 + ((x + y) % 40), 255], offset)
      } else {
        // Multi-channel gradient across R, G, B and semi-transparent edge pixels
        const alpha = (x === 8 || y === 8 || x === width - 9 || y === height - 9) ? 190 : 255
        data.set([(x * 5) & 255, (y * 5) & 255, ((x + y) * 3) & 255, alpha], offset)
      }
    }
  }
  return { width, height, channels: 4, data }
}

test('removeBoundaryMatteFringe is bit-exact identical to the original algorithm across edge-heavy 48x48 cases', async () => {
  const { width, height, channels, data: baseData } = buildSyntheticEdgeHeavy48x48()
  const info = { width, height, channels }

  const referencePng = await sharp(
    Buffer.from('<svg width="48" height="48"><rect x="8" y="8" width="16" height="16" fill="#283cff"/><rect x="24" y="8" width="16" height="16" fill="#ff99bb"/><rect x="10" y="18" width="4" height="4" fill="#a01e3c"/><rect x="30" y="30" width="6" height="6" fill="#9430a6"/></svg>')
  ).png().toBuffer()

  const policies = [
    await readChromaPolicy(referencePng, '#ff244d'),
    await readChromaPolicy(referencePng, '#12ff4d'),
    await readChromaPolicy(referencePng, '#244dff'),
    { key: [255, 36, 77], channel: 0, otherChannels: [1, 2], visible: 100, keyColorPresent: false, exactKeyConflict: false },
    { key: [18, 255, 77], channel: 1, otherChannels: [0, 2], visible: 100, keyColorPresent: false, exactKeyConflict: false }
  ]

  for (const chromaPolicy of policies) {
    const optimized = Buffer.from(baseData)
    const reference = Buffer.from(baseData)

    const removedOptimized = removeBoundaryMatteFringe({ data: optimized, info, chromaPolicy })
    const removedReference = referenceRemoveBoundaryMatteFringe({ data: reference, info, chromaPolicy })

    assert.equal(removedOptimized, removedReference, `removed pixel count must match for channel=${chromaPolicy.channel}`)
    assert.equal(Buffer.compare(optimized, reference), 0, `RGBA bytes must be bit-exact for channel=${chromaPolicy.channel}`)
  }
})

test('256x256 RGBA frame completes matting and boundary fringe cleanup within CI-safe bound', async () => {
  const width = 256
  const height = 256
  const sourceRaw = Buffer.alloc(width * height * 4)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const offset = (y * width + x) * 4
      const dx = x - 128
      const dy = y - 128
      const distSq = dx * dx + dy * dy
      if (distSq <= 72 * 72) {
        // Subject interior: pink skin + blue hair + dark outline detail
        if (x >= 120 && x <= 136 && y >= 120 && y <= 136) {
          // Enclosed green screen hole inside subject
          sourceRaw.set([18, 255, 77, 255], offset)
        } else if (y < 110) {
          sourceRaw.set([40, 60, 240, 255], offset)
        } else {
          sourceRaw.set([255, 153, 187, 255], offset)
        }
      } else if (distSq <= 76 * 76) {
        // Compressed boundary fringe with green spill
        sourceRaw.set([30, 140, 50, 255], offset)
      } else {
        // Compressed green screen backdrop
        sourceRaw.set([18, 255, 77, 255], offset)
      }
    }
  }

  const referenceRaw = Buffer.alloc(64 * 64 * 4)
  for (let y = 0; y < 64; y++) {
    for (let x = 0; x < 64; x++) {
      const offset = (y * 64 + x) * 4
      referenceRaw.set(y < 32 ? [40, 60, 240, 255] : [255, 153, 187, 255], offset)
    }
  }

  const sourcePng = await sharp(sourceRaw, { raw: { width, height, channels: 4 } }).png().toBuffer()
  const referencePng = await sharp(referenceRaw, { raw: { width: 64, height: 64, channels: 4 } }).png().toBuffer()
  const redPolicy = await readChromaPolicy(referencePng, '#ff244d')

  // Edge-heavy 256x256 red-screen frame exercising channel === 0 boundary fringe & blend paths
  const redSourceRaw = Buffer.alloc(width * height * 4)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const offset = (y * width + x) * 4
      const dx = x - 128
      const dy = y - 128
      const distSq = dx * dx + dy * dy
      if (distSq <= 72 * 72) {
        if (y < 110) {
          redSourceRaw.set([40, 60, 240, 255], offset)
        } else {
          redSourceRaw.set([255, 153, 187, 255], offset)
        }
      } else if (distSq <= 76 * 76) {
        // Blue-dominant red-screen blend in upper half, red-dominant halo in lower half
        redSourceRaw.set(y < 110 ? [148, 48, 166, 255] : [220, 35, 85, 255], offset)
      } else {
        redSourceRaw.set([255, 36, 77, 255], offset)
      }
    }
  }
  const redSourcePng = await sharp(redSourceRaw, { raw: { width, height, channels: 4 } }).png().toBuffer()

  const startMs = performance.now()
  const matted = await processMatteFrame(sourcePng, { backgroundColor: '#12ff4d', referenceInput: referencePng })
  const { data: mattedRaw, info } = await sharp(matted.buffer).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  removeBoundaryMatteFringe({ data: mattedRaw, info, chromaPolicy: redPolicy })
  const redMatted = await processMatteFrame(redSourcePng, { backgroundColor: '#ff244d', referenceInput: referencePng })
  const { data: redMattedRaw } = await sharp(redMatted.buffer).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  const elapsedMs = performance.now() - startMs

  assert.ok(elapsedMs < 1500, `Expected 256x256 green+red matte pipeline to complete < 1500ms, took ${elapsedMs.toFixed(2)}ms`)

  // Backdrop corner is transparent
  assert.deepEqual([...mattedRaw.subarray(0, 4)], [0, 0, 0, 0])
  // Enclosed green hole is removed
  assert.deepEqual([...mattedRaw.subarray((128 * width + 128) * 4, (128 * width + 128) * 4 + 4)], [0, 0, 0, 0])
  // Pink skin and blue hair interiors stay intact
  assert.deepEqual([...mattedRaw.subarray((150 * width + 128) * 4, (150 * width + 128) * 4 + 4)], [255, 153, 187, 255])
  assert.deepEqual([...mattedRaw.subarray((90 * width + 128) * 4, (90 * width + 128) * 4 + 4)], [40, 60, 240, 255])
  // Boundary spill pixel has green excess cleaned
  const edgeOffset = (128 * width + 202) * 4
  assert.ok(mattedRaw[edgeOffset + 1] <= Math.max(mattedRaw[edgeOffset], mattedRaw[edgeOffset + 2]), 'boundary fringe green spill must be cleaned')

  // Red-screen frame: backdrop & boundary blends are removed while pink skin & blue hair stay opaque
  assert.deepEqual([...redMattedRaw.subarray(0, 4)], [0, 0, 0, 0])
  assert.deepEqual([...redMattedRaw.subarray((150 * width + 128) * 4, (150 * width + 128) * 4 + 4)], [255, 153, 187, 255])
  assert.deepEqual([...redMattedRaw.subarray((90 * width + 128) * 4, (90 * width + 128) * 4 + 4)], [40, 60, 240, 255])
  assert.deepEqual([...redMattedRaw.subarray((54 * width + 128) * 4, (54 * width + 128) * 4 + 4)], [0, 0, 0, 0], 'blue-dominant red-screen boundary blend must be removed')
  assert.deepEqual([...redMattedRaw.subarray((202 * width + 128) * 4, (202 * width + 128) * 4 + 4)], [0, 0, 0, 0], 'red-dominant boundary halo must be removed')
})
