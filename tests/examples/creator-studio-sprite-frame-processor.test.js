const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const test = require('node:test')
const assert = require('node:assert/strict')
const sharp = require('sharp')

const { getSpriteLayout } = require('../../examples/plugins/creator-studio/lib/action-sheet-layout')
const { processSpriteSheet } = require('../../examples/plugins/creator-studio/lib/sprite-frame-processor')

const createTempDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-sprite-processor-'))

test('sprite processor clears enclosed chroma matte using the canonical reference and preserves raw evidence', async () => {
  const dir = createTempDir(), inputPath = path.join(dir, 'raw.png')
  const body = '<rect x="150" y="100" width="220" height="320" fill="#ef8eae"/><rect x="220" y="180" width="60" height="60" fill="#00ff00"/>'
  const raw = await sharp(Buffer.from(`<svg width="1024" height="1024"><rect width="1024" height="1024" fill="#00ff00"/>${body}<g transform="translate(512 0)">${body}</g><g transform="translate(0 512)">${body}</g><g transform="translate(512 512)">${body}</g></svg>`)).png().toBuffer()
  fs.writeFileSync(inputPath, raw)
  const referenceInput = await sharp({ create: { width: 64, height: 64, channels: 4, background: '#ef8eae' } }).png().toBuffer()
  const result = await processSpriteSheet({ inputPath, outputDir: path.join(dir, 'output'), layout: getSpriteLayout(4), referenceInput })
  const frame = await sharp(result.reviewFrames[0].path).ensureAlpha().raw().toBuffer()
  let green = 0
  for (let i = 0; i < frame.length; i += 4) if (frame[i + 3] > 8 && frame[i + 1] > frame[i] + 80 && frame[i + 1] > frame[i + 2] + 80) green++
  assert.equal(green, 0)
  assert.deepEqual(fs.readFileSync(inputPath), raw)
})

test('sprite review frames retain source detail alongside the exact runtime placement', async () => {
  const dir = createTempDir()
  const inputPath = path.join(dir, 'detail-sheet.png')
  const bars = Array.from({ length: 120 }, (_, index) => `<rect x="${150 + index * 2}" y="120" width="1" height="320" fill="${index % 2 ? '#ffeecc' : '#331100'}"/>`).join('')
  const body = `<rect x="150" y="120" width="240" height="320" fill="#cc8844"/>${bars}`
  await sharp(Buffer.from(`<svg width="1024" height="1024" xmlns="http://www.w3.org/2000/svg">${body}<g transform="translate(512 0)">${body}</g></svg>`)).png().toFile(inputPath)
  const result = await processSpriteSheet({ inputPath, outputDir: path.join(dir, 'processed'), layout: { ...getSpriteLayout(4), unusedCells: [2, 3] }, profile: { runtimeStandingHeightPx: 92 } })
  assert.equal(result.reviewFrames?.length, result.frames.length)
  const detail = await sharp(result.reviewFrames[0].path).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  assert.equal(detail.info.width, 512)
  assert.equal(detail.info.height, 512)
  const enlargedRuntime = await sharp(result.frames[0].path).resize(512, 512, { kernel: 'nearest' }).ensureAlpha().raw().toBuffer()
  assert.notDeepEqual(detail.data, enlargedRuntime, 'detail must come from source pixels rather than enlarged 128px runtime')
  const contrast = (pixels, y, left, right) => {
    const samples = Array.from({ length: right - left }, (_, index) => pixels[(y * 512 + left + index) * 4])
    return Math.max(...samples) - Math.min(...samples)
  }
  assert.ok(contrast(detail.data, 200, 160, 350) > contrast(enlargedRuntime, 200, 160, 350) + 60)
  assert.equal(detail.data[(460 * 512 + 256) * 4 + 3], 0, 'detail baseline matches runtime baseline scaled by four')
  assert.ok(detail.data[(459 * 512 + 256) * 4 + 3] > 0)
})

test('sprite processor splits exact cells and applies one sheet-level scale', async () => {
  const dir = createTempDir()
  const inputPath = path.join(dir, 'raw-sheet.png')
  const svg = `<svg width="1024" height="1024" xmlns="http://www.w3.org/2000/svg">
    <rect x="200" y="120" width="110" height="320" fill="#cc3344"/>
    <rect x="712" y="120" width="110" height="320" fill="#cc3344"/>
    <rect x="200" y="632" width="110" height="320" fill="#cc3344"/>
    <rect x="712" y="632" width="110" height="320" fill="#cc3344"/>
  </svg>`
  await sharp(Buffer.from(svg)).ensureAlpha().png().toFile(inputPath)

  const result = await processSpriteSheet({
    inputPath,
    outputDir: path.join(dir, 'processed'),
    layout: getSpriteLayout(4),
    profile: { characterClass: 'grounded-compact-character', anchorPolicy: 'compact-contact-root-v1', runtimeStandingHeightPx: 92 },
    actionPolicy: { actionId: 'waving', anchorPolicy: 'compact-contact-root-v1' }
  })

  assert.equal(result.frames.length, 4)
  assert.equal(new Set(result.metrics.frames.map((frame) => frame.appliedScale)).size, 1)
  assert.equal(result.metrics.frames.some((frame) => frame.pasteClamped), false)
  assert.equal(result.metrics.frames.some((frame) => frame.edgeTouch), false)
  assert.equal(result.metrics.frames.every((frame) => frame.outputSubjectHeightRatio === 92 / 128), true)
  assert.equal(result.metrics.frames.every((frame) => Number.isFinite(frame.outputAnchorYRatio)), true)
  for (const frame of result.frames) assert.equal(fs.existsSync(frame.path), true)
  assert.equal(fs.existsSync(result.contactSheet.path), true)
  assert.equal(fs.existsSync(result.gif.path), true)
  assert.equal(result.hashes.contactSheet, result.contactSheet.sha256)
  assert.equal(result.hashes.gif, result.gif.sha256)
  const gifMetadata = await sharp(result.gif.path, { animated: true }).metadata()
  assert.equal(gifMetadata.pages, 4)
})

test('sprite processor normalizes a same-aspect provider sheet to the declared canvas', async () => {
  const dir = createTempDir()
  const inputPath = path.join(dir, 'provider-sheet.png')
  const svg = `<svg width="1254" height="1254" xmlns="http://www.w3.org/2000/svg">
    <rect x="120" y="140" width="100" height="280" fill="#cc3344"/>
    <rect x="540" y="140" width="100" height="280" fill="#cc3344"/>
    <rect x="960" y="140" width="100" height="280" fill="#cc3344"/>
    <rect x="120" y="770" width="100" height="280" fill="#cc3344"/>
    <rect x="540" y="770" width="100" height="280" fill="#cc3344"/>
    <rect x="960" y="770" width="100" height="280" fill="#cc3344"/>
  </svg>`
  await sharp(Buffer.from(svg)).png().toFile(inputPath)

  const result = await processSpriteSheet({
    inputPath,
    outputDir: path.join(dir, 'processed'),
    layout: getSpriteLayout(6),
    profile: { characterClass: 'grounded-compact-character' }
  })

  assert.deepEqual(result.metrics.sourceDimensions, { width: 1254, height: 1254 })
  assert.equal(result.metrics.normalizedToCanvas, true)
  assert.deepEqual(result.metrics.canvas, { width: 1024, height: 1024 })
  assert.equal(result.frames.length, 6)
})

test('sprite processor supports a null profile before the idle profile is established', async () => {
  const dir = createTempDir()
  const inputPath = path.join(dir, 'idle-sheet.png')
  const svg = `<svg width="1024" height="1024" xmlns="http://www.w3.org/2000/svg">
    <rect x="120" y="140" width="100" height="280" fill="#cc3344"/>
    <rect x="450" y="140" width="100" height="280" fill="#cc3344"/>
    <rect x="780" y="140" width="100" height="280" fill="#cc3344"/>
    <rect x="120" y="650" width="100" height="280" fill="#cc3344"/>
    <rect x="450" y="650" width="100" height="280" fill="#cc3344"/>
    <rect x="780" y="650" width="100" height="280" fill="#cc3344"/>
  </svg>`
  await sharp(Buffer.from(svg)).png().toFile(inputPath)

  const result = await processSpriteSheet({
    inputPath,
    outputDir: path.join(dir, 'processed'),
    layout: getSpriteLayout(6),
    profile: null
  })

  assert.equal(result.frames.length, 6)
  assert.equal(result.metrics.frames.every((frame) => Number.isFinite(frame.appliedScale)), true)
})

test('sprite processor removes an opaque black atlas background before measuring each frame and unused cell', async () => {
  const dir = createTempDir()
  const inputPath = path.join(dir, 'black-background-sheet.png')
  const svg = `<svg width="1024" height="1024" xmlns="http://www.w3.org/2000/svg">
    <rect width="1024" height="1024" fill="#000000"/>
    <rect x="120" y="120" width="100" height="200" fill="#e8a34b"/>
    <rect x="460" y="120" width="100" height="200" fill="#e8a34b"/>
    <rect x="800" y="120" width="100" height="200" fill="#e8a34b"/>
    <rect x="120" y="620" width="100" height="200" fill="#e8a34b"/>
    <rect x="460" y="620" width="100" height="200" fill="#e8a34b"/>
  </svg>`
  await sharp(Buffer.from(svg)).png().toFile(inputPath)

  const result = await processSpriteSheet({
    inputPath,
    outputDir: path.join(dir, 'processed'),
    layout: getSpriteLayout(5),
    profile: { characterClass: 'grounded-compact-character', runtimeStandingHeightPx: 92 }
  })

  for (const frame of result.frames) {
    const { data, info } = await sharp(frame.path).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
    const alphaAt = (x, y) => data[((y * info.width) + x) * info.channels + 3]
    const visiblePixels = Array.from({ length: info.width * info.height }, (_, pixel) => data[pixel * info.channels + 3])
      .filter((alpha) => alpha > 8).length
    assert.equal(alphaAt(20, 30), 0, `frame ${frame.index} retained the atlas background`)
    assert.ok(visiblePixels > 0, `frame ${frame.index} lost the character`)
  }
})

test('sprite processor rejects visible pixels in declared unused cells', async () => {
  const dir = createTempDir()
  const inputPath = path.join(dir, 'raw-sheet.png')
  const svg = `<svg width="1024" height="1024" xmlns="http://www.w3.org/2000/svg">
    <rect x="200" y="120" width="110" height="320" fill="#cc3344"/>
    <rect x="712" y="120" width="110" height="320" fill="#cc3344"/>
    <rect x="200" y="632" width="110" height="320" fill="#cc3344"/>
    <rect x="712" y="632" width="110" height="320" fill="#cc3344"/>
  </svg>`
  await sharp(Buffer.from(svg)).ensureAlpha().png().toFile(inputPath)
  await assert.rejects(() => processSpriteSheet({
    inputPath,
    outputDir: path.join(dir, 'processed'),
    layout: { columns: 3, rows: 2, cellCount: 6, unusedCells: [5] },
    profile: { characterClass: 'grounded-compact-character' }
  }), /unused-cell-contamination/)
})

test('sprite processor records raw jumping trajectory for candidate QA', async () => {
  const dir = createTempDir()
  const inputPath = path.join(dir, 'jump-sheet.png')
  const svg = `<svg width="1024" height="1024" xmlns="http://www.w3.org/2000/svg">
    <rect x="120" y="600" width="120" height="220" fill="#cc3344"/>
    <rect x="440" y="500" width="120" height="220" fill="#cc3344"/>
    <rect x="760" y="300" width="120" height="180" fill="#cc3344"/>
    <rect x="120" y="600" width="120" height="220" fill="#cc3344"/>
    <rect x="440" y="500" width="120" height="220" fill="#cc3344"/>
  </svg>`
  await sharp(Buffer.from(svg)).ensureAlpha().png().toFile(inputPath)
  const result = await processSpriteSheet({
    inputPath,
    outputDir: path.join(dir, 'processed'),
    layout: { columns: 3, rows: 2, cellCount: 6, unusedCells: [5] },
    profile: { characterClass: 'grounded-compact-character' },
    actionPolicy: { actionId: 'jumping', anchorPolicy: 'action-relative-root-v1', minJumpExcursionRatio: 0.1 }
  })

  assert.ok(result.metrics.rawTrajectory.maxY - result.metrics.rawTrajectory.minY > 0.1)
})

test('jumping uses one shared placement offset when a valid source trajectory fits at runtime', async () => {
  const dir = createTempDir()
  const inputPath = path.join(dir, 'low-jump.png')
  const positions = [300, 260, 200, 260, 300]
  const svg = `<svg width="1024" height="1024" xmlns="http://www.w3.org/2000/svg">${positions.map((top, i) => `<rect x="${(i % 3) * 341 + 100}" y="${Math.floor(i / 3) * 512 + top}" width="100" height="180" fill="#cc3344"/>`).join('')}</svg>`
  await sharp(Buffer.from(svg)).png().toFile(inputPath)
  const result = await processSpriteSheet({ inputPath, outputDir: path.join(dir, 'processed'),
    layout: { columns: 3, rows: 2, cellCount: 6, unusedCells: [5] },
    profile: { characterClass: 'grounded-compact-character', runtimeStandingHeightPx: 92 },
    actionPolicy: { actionId: 'jumping', anchorPolicy: 'action-relative-root-v1' } })
  assert.ok(result.metrics.frames.every(frame => frame.pasteClamped === false), 'a jointly placeable trajectory must not suppress ground frames')
  const offsets = result.metrics.frames.map(frame => frame.outputAnchorYRatio - frame.anchorY)
  assert.ok(Math.max(...offsets) - Math.min(...offsets) < 0.01, 'use one offset, never clamp individual poses')
  assert.ok(offsets[0] < -0.05)
  for (const frame of result.frames) {
    const { data } = await sharp(frame.path).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
    assert.ok(data.some((value, index) => index % 4 === 3 && value > 0))
    assert.equal(result.metrics.frames.find(entry => entry.index === frame.index).outputSubjectHeightRatio, 92 / 128)
  }
})

test('sprite processor preserves jumping anchor trajectory in exported frame pixels', async () => {
  const dir = createTempDir()
  const inputPath = path.join(dir, 'jump-anchor-sheet.png')
  const svg = `<svg width="1024" height="1024" xmlns="http://www.w3.org/2000/svg">
    <rect x="120" y="100" width="120" height="180" fill="#cc3344"/>
    <rect x="440" y="170" width="120" height="180" fill="#cc3344"/>
    <rect x="760" y="240" width="120" height="180" fill="#cc3344"/>
    <rect x="120" y="612" width="120" height="180" fill="#cc3344"/>
    <rect x="440" y="682" width="120" height="180" fill="#cc3344"/>
  </svg>`
  await sharp(Buffer.from(svg)).ensureAlpha().png().toFile(inputPath)
  const result = await processSpriteSheet({
    inputPath,
    outputDir: path.join(dir, 'processed'),
    layout: { columns: 3, rows: 2, cellCount: 6, unusedCells: [5] },
    profile: { characterClass: 'grounded-compact-character' },
    actionPolicy: { actionId: 'jumping', anchorPolicy: 'action-relative-root-v1', minJumpExcursionRatio: 0.1 }
  })

  const nonEmpty = result.metrics.frames.filter((frame) => !frame.empty)
  assert.ok(nonEmpty.length >= 5)
  assert.ok(nonEmpty.every((frame) => Math.abs(frame.outputAnchorYRatio - frame.anchorY) < 0.02))
  const pixelCentroids = []
  for (const frame of result.frames) {
    const metrics = result.metrics.frames.find((entry) => entry.index === frame.index)
    if (metrics.empty) continue
    const { data, info } = await sharp(frame.path).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
    let weightedY = 0
    let alphaTotal = 0
    for (let y = 0; y < info.height; y += 1) {
      for (let x = 0; x < info.width; x += 1) {
        const alpha = data[((y * info.width) + x) * info.channels + 3]
        weightedY += y * alpha
        alphaTotal += alpha
      }
    }
    assert.ok(alphaTotal > 0, `frame ${frame.index} should retain visible pixels`)
    const centroidRatio = weightedY / alphaTotal / info.height
    assert.ok(Math.abs(centroidRatio - metrics.outputAnchorYRatio) < 0.02)
    pixelCentroids.push(centroidRatio)
  }
  assert.ok(Math.max(...pixelCentroids) - Math.min(...pixelCentroids) > 0.1)
})

test('registered jump grounds anticipation, landing and recovery without moving airborne phases independently', async () => {
  const dir = createTempDir()
  const inputPath = path.join(dir, 'ground-contact.png')
  const bottoms = [300, 275, 220, 260, 260]
  const writeSheet = async values => sharp(Buffer.from(`<svg width="1024" height="1024" xmlns="http://www.w3.org/2000/svg">${values.map((bottom, i) => `<rect x="${(i % 3) * 341 + 100}" y="${Math.floor(i / 3) * 512 + bottom - 150}" width="80" height="150" fill="#cc3344"/>`).join('')}</svg>`)).png().toFile(inputPath)
  await writeSheet(bottoms)
  const original = fs.readFileSync(inputPath)
  const options = { inputPath, layout: { columns: 3, rows: 2, cellCount: 6, unusedCells: [5] },
    profile: { characterClass: 'grounded-compact-character', runtimeStandingHeightPx: 92 },
    actionPolicy: { actionId: 'jumping', frameCount: 5, motionPresetId: 'jumping-five-phase-v1', anchorPolicy: 'action-relative-root-v1' } }
  const registered = await processSpriteSheet({ ...options, outputDir: path.join(dir, 'registered') })
  const generic = await processSpriteSheet({ ...options, actionPolicy: { actionId: 'jumping', anchorPolicy: 'action-relative-root-v1' }, outputDir: path.join(dir, 'generic') })
  const measure = async frame => {
    const { data, info } = await sharp(frame.path).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
    const ys = []
    for (let y = 0; y < info.height; y++) for (let x = 0; x < info.width; x++) if (data[(y * info.width + x) * 4 + 3] > 32) ys.push(y)
    return { top: Math.min(...ys), bottom: Math.max(...ys), height: Math.max(...ys) - Math.min(...ys) + 1 }
  }
  const pixels = await Promise.all(registered.frames.map(measure))
  assert.equal(new Set([0, 3, 4].map(i => pixels[i].bottom)).size, 1, JSON.stringify(pixels))
  assert.ok(pixels[0].bottom >= 113 && pixels[0].bottom <= 115)
  assert.ok(pixels[2].bottom < pixels[1].bottom && pixels[1].bottom < pixels[0].bottom)
  assert.ok(pixels.every(p => p.height === 92))
  const genericPixels = await Promise.all(generic.frames.map(measure))
  assert.ok(genericPixels[0].bottom - genericPixels[3].bottom >= 9)
  const sharedOffsets = [1, 2].map(i => registered.metrics.frames[i].outputAnchorY - generic.metrics.frames[i].outputAnchorY)
  assert.ok(Math.abs(sharedOffsets[0] - sharedOffsets[1]) <= 1)
  assert.deepEqual(fs.readFileSync(inputPath), original)
  assert.equal(registered.metrics.jumpGrounding.policy, 'registered-five-phase-support-v1')
  assert.deepEqual(registered.metrics.jumpGrounding.groundedFrameIndices, [0, 3, 4])
  assert.equal(registered.metrics.outputTrajectory.minY, Math.min(...registered.metrics.frames.map(f => f.outputAnchorYRatio)))
  assert.equal(registered.metrics.outputTrajectory.maxY, Math.max(...registered.metrics.frames.map(f => f.outputAnchorYRatio)))
  await writeSheet([300, 275, 220, 180, 260])
  const excessive = await processSpriteSheet({ ...options, outputDir: path.join(dir, 'excessive') })
  assert.equal(excessive.metrics.frames[3].groundingRejected, true)
  assert.equal(excessive.metrics.frames[3].groundingCorrectionY, 0)
  const qa = require('../../examples/plugins/creator-studio/lib/sprite-candidate-qa').analyzeSpriteCandidate({ actionId: 'jumping', rawMetrics: excessive.metrics, profile: options.profile, actionPolicy: options.actionPolicy })
  assert.ok(qa.warnings.includes('jumping-grounding-correction-too-large'), JSON.stringify(qa))
})

test('jump placement still rejects a trajectory too tall for the shared runtime scale', async () => {
  const dir = createTempDir()
  const inputPath = path.join(dir, 'oversized-jump-path.png')
  const tops = [300, 180, 20, 180, 300]
  const svg = `<svg width="1024" height="1024" xmlns="http://www.w3.org/2000/svg">${tops.map((top, i) => `<rect x="${(i % 3) * 341 + 100}" y="${Math.floor(i / 3) * 512 + top}" width="100" height="180" fill="#cc3344"/>`).join('')}</svg>`
  await sharp(Buffer.from(svg)).png().toFile(inputPath)
  const result = await processSpriteSheet({ inputPath, outputDir: path.join(dir, 'processed'),
    layout: { columns: 3, rows: 2, cellCount: 6, unusedCells: [5] },
    profile: { characterClass: 'grounded-compact-character', runtimeStandingHeightPx: 92 },
    actionPolicy: { actionId: 'jumping', anchorPolicy: 'action-relative-root-v1' } })
  assert.ok(result.metrics.frames.some(frame => frame.pasteClamped === true))
  assert.ok(result.metrics.frames.every(frame => frame.outputSubjectHeightRatio === 92 / 128), 'do not shrink the character to hide an infeasible trajectory')
})

test('sprite processor records paste clamp without cropping the paid candidate', async () => {
  const dir = createTempDir()
  const inputPath = path.join(dir, 'oversized-sheet.png')
  const svg = `<svg width="1024" height="1024" xmlns="http://www.w3.org/2000/svg">
    <rect x="20" y="20" width="470" height="470" fill="#cc3344"/>
    <rect x="532" y="20" width="470" height="470" fill="#cc3344"/>
    <rect x="20" y="532" width="470" height="470" fill="#cc3344"/>
    <rect x="532" y="532" width="470" height="470" fill="#cc3344"/>
  </svg>`
  await sharp(Buffer.from(svg)).ensureAlpha().png().toFile(inputPath)
  const result = await processSpriteSheet({
    inputPath,
    outputDir: path.join(dir, 'processed'),
    layout: getSpriteLayout(4),
    profile: { characterClass: 'grounded-compact-character', runtimeStandingHeightPx: 180 },
    actionPolicy: { actionId: 'waving', anchorPolicy: 'compact-contact-root-v1' }
  })

  assert.equal(result.metrics.frames.every((frame) => frame.pasteClamped), true)
  assert.equal(result.metrics.frames.every((frame) => frame.outputSuppressed), true)
  assert.equal(result.frames.every((frame) => fs.existsSync(frame.path)), true)
  assert.equal(result.reviewFrames.length, result.frames.length)
  for (const frame of result.reviewFrames) {
    const pixels = await sharp(frame.path).ensureAlpha().raw().toBuffer()
    assert.equal(pixels.some((value, index) => index % 4 === 3 && value > 0), false)
  }
})
