const test = require('node:test')
const assert = require('node:assert/strict')
const sharp = require('sharp')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { processMatteFrame, processFrameSequence } = require('../../examples/plugins/creator-studio/lib/video-matte-pipeline')

test('compressed red matte is transparent at the boundary while pink skin and authored red stay intact', async () => {
  const width = 40, height = 40, data = Buffer.alloc(width * height * 4)
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const body = x >= 10 && x < 30 && y >= 10 && y < 30
    const fringe = x >= 9 && x <= 30 && y >= 9 && y <= 30
    data.set(body ? [255, 153, 187, 255] : fringe ? [220, 35, 85, 255] : [255, 36, 77, 255], (y * width + x) * 4)
  }
  data.set([160, 30, 60, 255], (20 * width + 10) * 4)
  const reference = await sharp(Buffer.from('<svg width="40" height="40"><rect x="10" y="10" width="20" height="20" fill="#ff99bb"/><rect x="10" y="18" width="3" height="4" fill="#a01e3c"/></svg>')).png().toBuffer()
  const input = await sharp(data, { raw: { width, height, channels: 4 } }).png().toBuffer()
  const result = await processMatteFrame(input, { backgroundColor: '#ff244d', referenceInput: reference })
  const pixels = await sharp(result.buffer).ensureAlpha().raw().toBuffer()
  const at = (x, y) => [...pixels.subarray((y * width + x) * 4, (y * width + x) * 4 + 4)]
  assert.deepEqual(at(9, 20), [0, 0, 0, 0], 'compressed red screen must not remain an opaque outline')
  assert.deepEqual(at(11, 10), [255, 153, 187, 255], 'pink skin at the boundary is authored')
  assert.deepEqual(at(10, 20), [160, 30, 60, 255], 'a red accessory on the silhouette is authored')
})

test('red mixed into a blue contour is removed even when it is less saturated than the red screen', async () => {
  const input = await sharp(Buffer.from('<svg width="40" height="40"><rect width="40" height="40" fill="#ff244d"/><rect x="9" y="9" width="22" height="22" fill="#b64284"/><rect x="10" y="10" width="20" height="20" fill="#7777ee"/></svg>')).png().toBuffer()
  const referenceInput = await sharp(Buffer.from('<svg width="40" height="40"><rect x="10" y="10" width="20" height="20" fill="#7777ee"/><rect x="16" y="16" width="8" height="8" fill="#ff99bb"/></svg>')).png().toBuffer()
  const result = await processMatteFrame(input, { backgroundColor: '#ff244d', referenceInput })
  const pixels = await sharp(result.buffer).ensureAlpha().raw().toBuffer()
  assert.deepEqual([...pixels.subarray((20 * 40 + 9) * 4, (20 * 40 + 9) * 4 + 4)], [0, 0, 0, 0])
  assert.deepEqual([...pixels.subarray((20 * 40 + 10) * 4, (20 * 40 + 10) * 4 + 4)], [119, 119, 238, 255])
})

test('a lip color in the reference cannot protect a similar red halo around blue hair', async () => {
  const input = await sharp(Buffer.from('<svg width="40" height="40"><rect width="40" height="40" fill="#ff244d"/><rect x="9" y="9" width="22" height="22" fill="#b0244b"/><rect x="10" y="10" width="20" height="20" fill="#7777ee"/></svg>')).png().toBuffer()
  const referenceInput = await sharp(Buffer.from('<svg width="40" height="40"><rect x="10" y="10" width="20" height="20" fill="#7777ee"/><rect x="18" y="18" width="4" height="4" fill="#b53c4b"/></svg>')).png().toBuffer()
  const result = await processMatteFrame(input, { backgroundColor: '#ff244d', referenceInput })
  const pixels = await sharp(result.buffer).ensureAlpha().raw().toBuffer()
  assert.deepEqual([...pixels.subarray((20 * 40 + 9) * 4, (20 * 40 + 9) * 4 + 4)], [0, 0, 0, 0])
})

test('a red-screen blend is removed at the boundary even when blue keeps red from being dominant', () => {
  const { removeBoundaryMatteFringe } = require('../../examples/plugins/creator-studio/lib/video-matte-pipeline')
  const size = 24, data = Buffer.alloc(size * size * 4)
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const inside = x >= 8 && x <= 15 && y >= 8 && y <= 15
    data.set(inside ? [40, 60, 255, 255] : [255, 36, 77, 0], (y * size + x) * 4)
  }
  // A codec blend halfway between the red screen and blue hair; blue remains
  // the largest channel, so a red-dominance-only fringe detector misses it.
  data.set([148, 48, 166, 255], (11 * size + 7) * 4)
  const removed = removeBoundaryMatteFringe({ data, info: { width: size, height: size, channels: 4 },
    chromaPolicy: { key: [255, 36, 77], channel: 0, otherChannels: [1, 2], visible: 1, keyColorPresent: false, exactKeyConflict: false } })
  assert.equal(removed, 1)
  assert.deepEqual([...data.subarray((11 * size + 7) * 4, (11 * size + 7) * 4 + 4)], [0, 0, 0, 0])
  assert.deepEqual([...data.subarray((11 * size + 8) * 4, (11 * size + 8) * 4 + 4)], [40, 60, 255, 255])
})

test('an authored purple edge stays intact even when its RGB resembles a red-screen blend', async () => {
  const { readChromaPolicy, isReferenceChromaColor } = require('../../examples/plugins/creator-studio/lib/chroma-color-policy')
  const { removeBoundaryMatteFringe } = require('../../examples/plugins/creator-studio/lib/video-matte-pipeline')
  const source = await sharp(Buffer.from('<svg width="24" height="24"><rect x="7" y="7" width="10" height="10" fill="#9430a6"/><rect x="8" y="8" width="8" height="8" fill="#283cff"/></svg>')).png().toBuffer()
  const policy = await readChromaPolicy(source, '#ff244d')
  assert.equal(isReferenceChromaColor([148, 48, 166], policy, 0), true, 'palette protection includes blue-dominant purple')
  const { data, info } = await sharp(source).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  removeBoundaryMatteFringe({ data, info, chromaPolicy: policy })
  assert.deepEqual([...data.subarray((11 * 24 + 7) * 4, (11 * 24 + 7) * 4 + 4)], [148, 48, 166, 255])
})

test('an action on green also clears the earlier idle red matte inherited by its starting pose', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-inherited-red-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const source = path.join(root, 'source.png')
  await sharp(Buffer.from('<svg width="40" height="40"><rect width="40" height="40" fill="#12ff4d"/><rect x="9" y="9" width="22" height="22" fill="#dc2355"/><rect x="10" y="10" width="20" height="20" fill="#7777ee"/></svg>')).png().toFile(source)
  const referenceInput = await sharp(Buffer.from('<svg width="40" height="40"><rect x="10" y="10" width="20" height="20" fill="#7777ee"/><rect x="16" y="16" width="8" height="8" fill="#ff99bb"/></svg>')).png().toBuffer()
  const result = await processFrameSequence({ framePaths: [source], outputDir: path.join(root, 'processed'),
    canvasWidth: 40, canvasHeight: 40, referenceInput, inheritedBackgroundColor: '#ff244d' })
  const pixels = await sharp(result.normalizedFrames[0].path).ensureAlpha().raw().toBuffer()
  const residue = []
  for (let offset = 0; offset < pixels.length; offset += 4) {
    if (pixels[offset + 3] > 8 && pixels[offset] > pixels[offset + 1] + 30 && pixels[offset] > pixels[offset + 2] + 30) residue.push([...pixels.subarray(offset, offset + 4)])
  }
  assert.deepEqual(residue, [], 'the earlier matte must not become a permanent action outline')
})

test('inherited red matte enclosed by hair is transparent despite warm skin in the reference', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-enclosed-inherited-red-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const source = path.join(root, 'source.png')
  await sharp(Buffer.from('<svg width="48" height="48"><rect width="48" height="48" fill="#12ff4d"/><rect x="6" y="6" width="36" height="36" fill="#7777ee"/><rect x="18" y="18" width="12" height="12" fill="#f4324e"/></svg>')).png().toFile(source)
  const referenceInput = await sharp(Buffer.from('<svg width="48" height="48"><rect x="6" y="6" width="36" height="36" fill="#7777ee"/><rect x="18" y="18" width="12" height="12" fill="#ff99bb"/></svg>')).png().toBuffer()
  // The action palette contains the stale red screen; only the independent
  // canonical may authorize cleanup of an inherited matte.
  const contaminatedReference = await sharp({ create: { width: 8, height: 8, channels: 4, background: '#f4324e' } }).png().toBuffer()
  const result = await processFrameSequence({ framePaths: [source], outputDir: path.join(root, 'processed'),
    canvasWidth: 48, canvasHeight: 48, referenceInput: contaminatedReference,
    inheritedReferenceInput: referenceInput, inheritedBackgroundColor: '#ff244d' })
  const { data, info } = await sharp(result.normalizedFrames[0].path).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  assert.equal(data[((Math.floor(info.height / 2) * info.width) + Math.floor(info.width / 2)) * 4 + 3], 0)
})

test('a dark compressed red patch enclosed by hair is not mistaken for warm skin', async () => {
  const source = await sharp(Buffer.from('<svg width="48" height="48"><rect width="48" height="48" fill="#ff244d"/><rect x="6" y="6" width="36" height="36" fill="#7777ee"/><rect x="18" y="18" width="12" height="12" fill="#a42e4f"/></svg>')).png().toBuffer()
  const referenceInput = await sharp(Buffer.from('<svg width="48" height="48"><rect x="6" y="6" width="36" height="36" fill="#7777ee"/><rect x="18" y="18" width="12" height="12" fill="#ff99bb"/></svg>')).png().toBuffer()
  const result = await processMatteFrame(source, { backgroundColor: '#ff244d', referenceInput })
  const pixels = await sharp(result.buffer).ensureAlpha().raw().toBuffer()
  assert.deepEqual([...pixels.subarray((24 * 48 + 24) * 4, (24 * 48 + 24) * 4 + 4)], [0, 0, 0, 0])
  assert.deepEqual([...pixels.subarray((10 * 48 + 10) * 4, (10 * 48 + 10) * 4 + 4)], [119, 119, 238, 255])
})

const fixture = async () => {
  const width = 24, height = 24, data = Buffer.alloc(width * height * 4)
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const core = x >= 7 && x <= 16 && y >= 7 && y <= 16
    const edge = x >= 6 && x <= 17 && y >= 6 && y <= 17
    data.set(core ? (x < 12 ? [255, 153, 187, 255] : [255, 255, 255, 255]) : edge ? [8, 96, 22, 255] : [18, 255, 77, 255], (y * width + x) * 4)
  }
  // A fully enclosed hole and a dark compressed halo have different RGB
  // distances from the key; both come from the same green backdrop.
  data.set([0, 250, 8, 255], (10 * width + 10) * 4)
  const source = await sharp(data, { raw: { width, height, channels: 4 } }).png().toBuffer()
  const reference = await sharp(Buffer.from('<svg width="24" height="24"><rect x="6" y="6" width="12" height="12" fill="#ff99bb"/></svg>')).png().toBuffer()
  return { width, height, source, reference }
}

test('reference-protected video matting removes compressed green halos outside the key-distance threshold', async () => {
  const f = await fixture(), result = await processMatteFrame(f.source, { referenceInput: f.reference })
  const pixels = await sharp(result.buffer).ensureAlpha().raw().toBuffer()
  const at = (x, y) => [...pixels.subarray((y * f.width + x) * 4, (y * f.width + x) * 4 + 4)]
  const edge = at(6, 12)
  assert.ok(edge[1] <= Math.max(edge[0], edge[2]) + 2, `compressed dark edge must lose its green spill: ${edge}`)
  assert.ok(edge[3] > 0 && edge[3] < 255, 'a partially covered outline should stay antialiased')
  assert.deepEqual(at(8, 8), [255, 153, 187, 255], 'pink subject colors stay exact')
  assert.deepEqual(at(14, 8), [255, 255, 255, 255], 'white subject colors stay exact')
  assert.deepEqual(at(10, 10), [0, 0, 0, 0], 'enclosed green hole is transparent')
  assert.deepEqual(at(0, 0), [0, 0, 0, 0], 'transparent RGB stays cleared')
})

test('authored dark green in the canonical disables global spill suppression', async () => {
  const f = await fixture()
  const reference = await sharp({ create: { width: 8, height: 8, channels: 4, background: '#086016' } }).png().toBuffer()
  const result = await processMatteFrame(f.source, { referenceInput: reference })
  const data = await sharp(result.buffer).ensureAlpha().raw().toBuffer(), offset = (12 * f.width + 6) * 4
  assert.deepEqual([...data.subarray(offset, offset + 4)], [8, 96, 22, 255], 'a green character must not be recolored')
})

test('sparse green noise in a large compact reference does not veto the green-screen matte', async () => {
  const width = 240, height = 120
  const reference = Buffer.alloc(width * height * 4)
  for (let pixel = 0; pixel < width * height; pixel++) reference.set([255, 153, 187, 255], pixel * 4)
  for (let pixel = 0; pixel < 7; pixel++) reference.set([18, 255, 77, 255], pixel * 4)
  const referenceInput = await sharp(reference, { raw: { width, height, channels: 4 } }).png().toBuffer()
  const source = Buffer.alloc(width * height * 4)
  for (let pixel = 0; pixel < width * height; pixel++) source.set([18, 255, 77, 255], pixel * 4)
  for (let y = 40; y < 80; y++) for (let x = 100; x < 140; x++) source.set([255, 153, 187, 255], (y * width + x) * 4)
  const sourceInput = await sharp(source, { raw: { width, height, channels: 4 } }).png().toBuffer()
  const result = await processMatteFrame(sourceInput, { backgroundColor: '#12ff4d', referenceInput })
  const { data } = await sharp(result.buffer).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  assert.equal(data[3], 0, 'green backdrop pixel is transparent')
  assert.equal(data[(60 * width + 120) * 4 + 3], 255, 'pink subject remains opaque')
})

test('near-transparent chroma outline residue is cleared instead of retaining a colored fringe', async () => {
  const source = Buffer.from([255, 36, 77, 3, 255, 36, 77, 12])
  const input = await sharp(source, { raw: { width: 2, height: 1, channels: 4 } }).png().toBuffer()
  const result = await processMatteFrame(input, { backgroundColor: '#12ff4d' })
  const { data } = await sharp(result.buffer).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  assert.deepEqual([...data.subarray(0, 4)], [0, 0, 0, 0])
  assert.deepEqual([...data.subarray(4, 8)], [255, 36, 77, 12])
})

test('reference-absent matte hue is removed at transparency boundaries while interior color stays intact', () => {
  const { removeBoundaryMatteFringe } = require('../../examples/plugins/creator-studio/lib/video-matte-pipeline')
  const size = 15, data = Buffer.alloc(size * size * 4)
  for (let y = 2; y <= 12; y++) for (let x = 2; x <= 12; x++) data.set([255, 153, 187, 255], (y * size + x) * 4)
  data.set([90, 250, 40, 255], (7 * size + 7) * 4)
  data.set([90, 250, 40, 255], (1 * size + 7) * 4)
  const removed = removeBoundaryMatteFringe({ data, info: { width: size, height: size, channels: 4 },
    chromaPolicy: { key: [18, 255, 77], channel: 1, otherChannels: [0, 2], visible: 100, keyColorPresent: false } })
  assert.equal(removed, 1)
  assert.deepEqual([...data.subarray((1 * size + 7) * 4, (1 * size + 7) * 4 + 4)], [0, 0, 0, 0], 'outer green matte residue becomes transparent')
  assert.deepEqual([...data.subarray((7 * size + 7) * 4, (7 * size + 7) * 4 + 4)], [90, 250, 40, 255], 'an interior authored green detail remains intact')
})

test('unproven interior colors and an explicit despill opt-out remain unchanged', async () => {
  const f = await fixture()
  for (const options of [{}, { referenceInput: f.reference, despill: false }]) {
    const result = await processMatteFrame(f.source, options)
    const data = await sharp(result.buffer).ensureAlpha().raw().toBuffer(), offset = (12 * f.width + 6) * 4
    assert.deepEqual([...data.subarray(offset, offset + 4)], [8, 96, 22, 255])
  }
})

test('normalization removes key-channel spill reintroduced by resampling clean neighboring colors', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-matte-resampling-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const width = 24, height = 24, data = Buffer.alloc(width * height * 4)
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const inside = x >= 5 && x <= 18 && y >= 5 && y <= 18
    data.set(inside ? (x % 2 ? [255, 220, 0, 255] : [0, 220, 255, 255]) : [18, 255, 77, 255], (y * width + x) * 4)
  }
  const source = path.join(root, 'source.png'), reference = path.join(root, 'reference.png')
  await sharp(data, { raw: { width, height, channels: 4 } }).png().toFile(source)
  await sharp({ create: { width: 8, height: 8, channels: 4, background: '#ff99bb' } }).png().toFile(reference)
  const result = await processFrameSequence({ framePaths: [source], outputDir: path.join(root, 'processed'),
    canvasWidth: 11, canvasHeight: 12, referenceInput: reference })
  const output = await sharp(result.normalizedFrames[0].path).ensureAlpha().raw().toBuffer()
  for (let i = 0; i < output.length; i += 4) if (output[i + 3] > 16) {
    assert.ok(output[i + 1] <= Math.max(output[i], output[i + 2]) + 1, `resampling reintroduced green: ${[...output.subarray(i, i + 4)]}`)
  }
  for (let i = 0; i < output.length; i += 4) {
    assert.ok(output[i + 3] === 0 || output[i + 3] > 8, `resampling retained a near-transparent fringe: ${[...output.subarray(i, i + 4)]}`)
  }
})

test('final normalization preserves an authored green pet and source alpha mode', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-matte-authored-green-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const source = path.join(root, 'green.png')
  await sharp(Buffer.from('<svg width="24" height="24"><rect x="4" y="4" width="16" height="16" fill="#086016"/></svg>')).png().toFile(source)
  for (const backgroundMode of ['color-key', 'source-alpha']) {
    const result = await processFrameSequence({ framePaths: [source], outputDir: path.join(root, backgroundMode),
      canvasWidth: 24, canvasHeight: 24, backgroundMode, referenceInput: source })
    const { data, info } = await sharp(result.normalizedFrames[0].path).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
    const offset = (12 * info.width + 12) * 4
    assert.deepEqual([...data.subarray(offset, offset + 4)], [8, 96, 22, 255])
  }
})

const greenSubjectFixture = async (authored, referenceColor = authored) => {
  const width = 24, height = 24, data = Buffer.alloc(width * height * 4)
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const body = x >= 7 && x <= 16 && y >= 6 && y <= 18
    const sleeve = x >= 4 && x <= 8 && y >= 9 && y <= 14
    data.set(sleeve ? authored : body ? [255, 153, 187, 255] : [18, 255, 77, 255], (y * width + x) * 4)
  }
  // The green sleeve is connected to the exterior backdrop; the eye is enclosed.
  data.set(authored, (8 * width + 12) * 4)
  const ref = Buffer.alloc(width * height * 4)
  ref.set([255, 153, 187, 255], (12 * width + 12) * 4)
  ref.set(referenceColor, (8 * width + 12) * 4)
  return { width, source: await sharp(data, { raw: { width, height, channels: 4 } }).png().toBuffer(),
    reference: await sharp(ref, { raw: { width, height, channels: 4 } }).png().toBuffer() }
}

for (const [label, color, referenceColor] of [
  ['connected green sleeve and enclosed eye', [24, 205, 58, 255], [24, 205, 58, 255]],
  ['brighter green accessory from a darker reference', [24, 205, 58, 255], [8, 96, 22, 255]],
  ['faint authored green detail', [24, 205, 58, 12], [24, 205, 58, 12]]
]) test(`video matte protects ${label} while removing the distinct backdrop`, async () => {
  const f = await greenSubjectFixture(color, referenceColor)
  const result = await processMatteFrame(f.source, { referenceInput: f.reference })
  const data = await sharp(result.buffer).ensureAlpha().raw().toBuffer()
  for (const [x, y] of [[5, 12], [12, 8]]) {
    const offset = (y * f.width + x) * 4
    assert.deepEqual([...data.subarray(offset, offset + 4)], color, `${label} at ${x},${y}`)
  }
  assert.deepEqual([...data.subarray(0, 4)], [0, 0, 0, 0], 'the separate background is still removed')
})

test('a foreground matching the exact key is preserved conservatively when the reference proves the conflict', async () => {
  const color = [18, 255, 77, 255], f = await greenSubjectFixture(color)
  const result = await processMatteFrame(f.source, { referenceInput: f.reference })
  const data = await sharp(result.buffer).ensureAlpha().raw().toBuffer(), offset = (12 * f.width + 5) * 4
  assert.deepEqual([...data.subarray(offset, offset + 4)], color, 'ambiguous same-color pixels cannot safely be erased')
})

test('teal colors inside the wide key tolerance are protected even without a dominant green channel', async () => {
  const color = [0, 150, 150, 255], f = await greenSubjectFixture(color)
  const result = await processMatteFrame(f.source, { referenceInput: f.reference })
  const data = await sharp(result.buffer).ensureAlpha().raw().toBuffer(), offset = (12 * f.width + 5) * 4
  assert.deepEqual([...data.subarray(offset, offset + 4)], color)
  assert.equal(data[3], 0)
})

test('automatic matte selection counts tiny translucent details, ignores transparent RGB, and avoids both green and blue', async () => {
  const { selectChromaBackground } = require('../../examples/plugins/creator-studio/lib/chroma-color-policy')
  const pixels = Buffer.from([255, 153, 187, 255, 18, 255, 77, 0, 0, 0, 0, 0])
  const image = () => sharp(pixels, { raw: { width: 3, height: 1, channels: 4 } }).png().toBuffer()
  assert.equal(await selectChromaBackground([await image()]), '#12ff4d')
  pixels[7] = 1
  assert.equal(await selectChromaBackground([await image()]), '#244dff', 'a single alpha-1 green detail still avoids the green key')
  pixels.set([36, 77, 255, 255], 8)
  const selected = await selectChromaBackground([await image()])
  // Exact key collisions take priority; red has only broader palette overlap.
  assert.equal(selected, '#ff244d')
  const noRed = Buffer.from([18, 255, 77, 255, 36, 77, 255, 255])
  const reference = await sharp(noRed, { raw: { width: 2, height: 1, channels: 4 } }).png().toBuffer()
  assert.equal(await selectChromaBackground([reference]), '#ff244d')
})

test('automatic matte selection avoids an exact key-color collision before minimizing palette overlap', async () => {
  const { selectChromaBackground } = require('../../examples/plugins/creator-studio/lib/chroma-color-policy')
  const pixels = Buffer.from([255, 153, 187, 255, 18, 255, 77, 255, 36, 77, 255, 255])
  const reference = await sharp(pixels, { raw: { width: 3, height: 1, channels: 4 } }).png().toBuffer()
  assert.equal(await selectChromaBackground([reference]), '#ff244d')
})

test('a one-pixel authored green detail in a large canonical reference remains opaque', async () => {
  const width = 240, height = 120
  const reference = Buffer.alloc(width * height * 4)
  for (let pixel = 0; pixel < width * height; pixel++) reference.set([255, 153, 187, 255], pixel * 4)
  reference.set([24, 220, 60, 255], (60 * width + 120) * 4)
  const referenceInput = await sharp(reference, { raw: { width, height, channels: 4 } }).png().toBuffer()
  const source = Buffer.alloc(width * height * 4)
  for (let pixel = 0; pixel < width * height; pixel++) source.set([18, 255, 77, 255], pixel * 4)
  for (let y = 40; y < 80; y++) for (let x = 100; x < 140; x++) source.set([255, 153, 187, 255], (y * width + x) * 4)
  source.set([24, 220, 60, 255], (60 * width + 120) * 4)
  const sourceInput = await sharp(source, { raw: { width, height, channels: 4 } }).png().toBuffer()
  const result = await processMatteFrame(sourceInput, { backgroundColor: '#12ff4d', referenceInput })
  const { data } = await sharp(result.buffer).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  assert.equal(data[(60 * width + 120) * 4 + 3], 255, 'near-key authored color remains opaque below the global palette threshold')
  assert.equal(data[3], 0, 'actual green screen remains transparent')
})
