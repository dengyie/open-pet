const { test } = require('node:test')
const assert = require('node:assert')
const fs = require('fs')
const os = require('os')
const path = require('path')
const sharp = require('sharp')

const { removeOpaqueEdgeBackground } = require('../../examples/plugins/creator-studio/lib/edge-background-cutout')

const makeTempDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-edge-cutout-test-'))

test('opaque chroma cutout clears enclosed green after edge removal despite unrelated reference green', async () => {
  const input = await sharp(Buffer.from('<svg width="64" height="64"><rect width="64" height="64" fill="#00ff00"/><rect x="12" y="12" width="40" height="40" fill="#7777ee"/><rect x="20" y="20" width="8" height="12" fill="#00ff00"/></svg>')).png().toBuffer()
  const referenceInput = await sharp(Buffer.from('<svg width="64" height="64"><rect x="12" y="12" width="40" height="40" fill="#7777ee"/><rect x="35" y="30" width="8" height="8" fill="#086016"/></svg>')).png().toBuffer()
  const result = await removeOpaqueEdgeBackground(input, { referenceInput })
  const pixels = await sharp(result.buffer).ensureAlpha().raw().toBuffer()
  assert.equal(pixels[(24 * 64 + 24) * 4 + 3], 0, 'the distinct enclosed matte must not become canonical identity')
  assert.deepEqual([...pixels.subarray((40 * 64 + 40) * 4, (40 * 64 + 40) * 4 + 4)], [119, 119, 238, 255])
})

test('opaque generated green matte tolerates background variation without consuming a distinct reference accessory', async () => {
  const input = await sharp(Buffer.from('<svg width="64" height="64"><rect width="64" height="64" fill="#00ef00"/><rect width="32" height="64" fill="#00ff00"/><rect x="12" y="12" width="40" height="40" fill="#7777ee"/><rect x="20" y="20" width="8" height="12" fill="#00ff00"/><rect x="36" y="30" width="8" height="8" fill="#086016"/></svg>')).png().toBuffer()
  const referenceInput = await sharp(Buffer.from('<svg width="64" height="64"><rect x="12" y="12" width="40" height="40" fill="#7777ee"/><rect x="36" y="30" width="8" height="8" fill="#086016"/></svg>')).png().toBuffer()
  const result = await removeOpaqueEdgeBackground(input, { referenceInput })
  const pixels = await sharp(result.buffer).ensureAlpha().raw().toBuffer()
  assert.equal(pixels[3], 0)
  assert.equal(pixels[(24 * 64 + 24) * 4 + 3], 0)
  assert.deepEqual([...pixels.subarray((34 * 64 + 40) * 4, (34 * 64 + 40) * 4 + 4)], [8, 96, 22, 255])
})

const writeStripedBackgroundSubject = async (filePath) => {
  await sharp({
    create: {
      width: 128,
      height: 128,
      channels: 4,
      background: { r: 252, g: 252, b: 250, alpha: 1 }
    }
  })
    .composite([{
      input: Buffer.from(`
        <svg width="128" height="128" xmlns="http://www.w3.org/2000/svg">
          <rect x="0" y="0" width="32" height="128" fill="#efefef" />
          <rect x="64" y="0" width="32" height="128" fill="#f4f4f4" />
          <circle cx="64" cy="68" r="28" fill="#d99a3e" />
          <circle cx="54" cy="60" r="4" fill="#3f8b40" />
          <circle cx="74" cy="60" r="4" fill="#3f8b40" />
        </svg>
      `),
      left: 0,
      top: 0
    }])
    .png()
    .toFile(filePath)
}

test('edge background cutout clears RGB channels for transparent background pixels', async () => {
  const tempDir = makeTempDir()
  const sourcePath = path.join(tempDir, 'striped-source.png')
  await writeStripedBackgroundSubject(sourcePath)

  const result = await removeOpaqueEdgeBackground(sourcePath)

  assert.equal(result.removed, true)
  const { data, info } = await sharp(result.buffer)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true })
  let transparentPixels = 0
  let transparentPixelsWithRgb = 0
  for (let pixel = 0; pixel < info.width * info.height; pixel += 1) {
    const index = pixel * info.channels
    if (data[index + 3] !== 0) continue
    transparentPixels += 1
    if (data[index] !== 0 || data[index + 1] !== 0 || data[index + 2] !== 0) {
      transparentPixelsWithRgb += 1
    }
  }

  assert.equal(transparentPixels > 0, true)
  assert.equal(transparentPixelsWithRgb, 0)
})

test('dark backdrop removal retains connected dark brown outlines and enclosed cream pixels exactly', async () => {
  const width = 64, height = 64
  const pixels = Buffer.alloc(width * height * 4)
  const outline = [36, 18, 1, 255], cream = [250, 235, 205, 255]
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const inside = x >= 16 && x < 48 && y >= 16 && y < 48
    const edge = inside && (x < 19 || x >= 45 || y < 19 || y >= 45)
    pixels.set(edge ? outline : inside ? cream : [2, 2, 2, 255], (y * width + x) * 4)
  }
  const input = await sharp(pixels, { raw: { width, height, channels: 4 } }).png().toBuffer()
  const cutout = await removeOpaqueEdgeBackground(input)
  assert.equal(cutout.removed, true)
  const output = await sharp(cutout.buffer).ensureAlpha().raw().toBuffer()
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const index = (y * width + x) * 4
    if (x >= 16 && x < 48 && y >= 16 && y < 48) {
      assert.deepEqual([...output.subarray(index, index + 4)], [...pixels.subarray(index, index + 4)], `authored pixel ${x},${y}`)
    } else assert.deepEqual([...output.subarray(index, index + 4)], [0, 0, 0, 0])
  }
})

test('transparent input remains byte-identical when no opaque edge background exists', async () => {
  const input = await sharp(Buffer.from('<svg width="64" height="64"><rect x="16" y="16" width="32" height="32" fill="#241201"/></svg>')).png().toBuffer()
  const result = await removeOpaqueEdgeBackground(input)
  assert.equal(result.removed, false)
  assert.deepEqual(result.buffer, input)
})

test('partially transparent generated art clears reference-absent green matte remnants', async () => {
  const input = await sharp(Buffer.from('<svg width="64" height="64"><rect x="12" y="10" width="40" height="44" fill="#ef8eae"/><rect x="16" y="20" width="8" height="24" fill="#00ff00"/><rect x="53" y="8" width="1" height="1" fill="#ef8eae"/></svg>')).png().toBuffer()
  const referenceInput = await sharp(Buffer.from('<svg width="64" height="64"><rect x="12" y="10" width="40" height="44" fill="#ef8eae"/></svg>')).png().toBuffer()
  const result = await removeOpaqueEdgeBackground(input, { referenceInput })
  const pixels = await sharp(result.buffer).ensureAlpha().raw().toBuffer()
  assert.equal(result.removed, true)
  assert.equal(pixels[(32 * 64 + 18) * 4 + 3], 0, 'green matte inside the partially transparent subject should be removed')
  assert.deepEqual([...pixels.subarray((32 * 64 + 30) * 4, (32 * 64 + 30) * 4 + 4)], [239, 142, 174, 255])
  assert.equal(pixels[3], 0, 'transparent exterior should remain transparent')
})

test('partially transparent generated art preserves an exact authored green from the reference', async () => {
  const input = await sharp(Buffer.from('<svg width="64" height="64"><rect x="12" y="10" width="40" height="44" fill="#ef8eae"/><rect x="16" y="20" width="8" height="24" fill="#00ff00"/><rect x="53" y="8" width="1" height="1" fill="#ef8eae"/></svg>')).png().toBuffer()
  const referenceInput = await sharp(Buffer.from('<svg width="64" height="64"><rect x="12" y="10" width="40" height="44" fill="#ef8eae"/><rect x="16" y="20" width="8" height="24" fill="#00ff00"/></svg>')).png().toBuffer()
  const result = await removeOpaqueEdgeBackground(input, { referenceInput })
  const pixels = await sharp(result.buffer).ensureAlpha().raw().toBuffer()
  assert.equal(result.removed, false)
  assert.deepEqual([...pixels.subarray((32 * 64 + 18) * 4, (32 * 64 + 18) * 4 + 4)], [0, 255, 0, 255])
})

test('partially transparent generated art clears a distinct matte while retaining a green reference accessory', async () => {
  const input = await sharp(Buffer.from('<svg width="64" height="64"><rect x="12" y="10" width="40" height="44" fill="#ef8eae"/><rect x="16" y="20" width="8" height="24" fill="#00ff00"/><rect x="26" y="20" width="8" height="24" fill="#18df1a"/><rect x="53" y="8" width="1" height="1" fill="#ef8eae"/></svg>')).png().toBuffer()
  const referenceInput = await sharp(Buffer.from('<svg width="64" height="64"><rect x="12" y="10" width="40" height="44" fill="#ef8eae"/><rect x="26" y="20" width="8" height="24" fill="#18df1a"/></svg>')).png().toBuffer()
  const result = await removeOpaqueEdgeBackground(input, { referenceInput })
  const pixels = await sharp(result.buffer).ensureAlpha().raw().toBuffer()
  assert.equal(pixels[(32 * 64 + 18) * 4 + 3], 0, 'reference-absent matte should be removed')
  assert.deepEqual([...pixels.subarray((32 * 64 + 30) * 4, (32 * 64 + 30) * 4 + 4)], [24, 223, 26, 255])
})

const enclosedMatteFixture = async (matte = '#00ff00') => sharp(Buffer.from(
  `<svg width="64" height="64"><rect width="64" height="64" fill="${matte}"/><rect x="12" y="12" width="40" height="40" fill="#ef8eae"/><rect x="24" y="24" width="16" height="16" fill="${matte}"/></svg>`
)).png().toBuffer()

test('reference-protected chroma cutout removes enclosed matte without removing the subject', async () => {
  const input = await enclosedMatteFixture()
  const referenceInput = await sharp(Buffer.from('<svg width="64" height="64"><rect x="12" y="12" width="40" height="40" fill="#ef8eae"/></svg>')).png().toBuffer()
  const result = await removeOpaqueEdgeBackground(input, { referenceInput })
  const pixels = await sharp(result.buffer).ensureAlpha().raw().toBuffer()
  assert.deepEqual([...pixels.subarray((32 * 64 + 32) * 4, (32 * 64 + 32) * 4 + 4)], [0, 0, 0, 0])
  assert.deepEqual([...pixels.subarray((16 * 64 + 16) * 4, (16 * 64 + 16) * 4 + 4)], [239, 142, 174, 255])
})

test('enclosed colors stay authored when the reference contains the chroma color or no reference is supplied', async () => {
  const input = await enclosedMatteFixture()
  for (const options of [{}, { referenceInput: input }]) {
    const result = await removeOpaqueEdgeBackground(input, options)
    const pixels = await sharp(result.buffer).ensureAlpha().raw().toBuffer()
    assert.deepEqual([...pixels.subarray((32 * 64 + 32) * 4, (32 * 64 + 32) * 4 + 4)], [0, 255, 0, 255])
  }
})

test('reference protection never keys enclosed neutral white subject details', async () => {
  const input = await enclosedMatteFixture('#ffffff')
  const referenceInput = await sharp({ create: { width: 8, height: 8, channels: 4, background: '#ef8eae' } }).png().toBuffer()
  const result = await removeOpaqueEdgeBackground(input, { referenceInput })
  const pixels = await sharp(result.buffer).ensureAlpha().raw().toBuffer()
  assert.equal(pixels[(32 * 64 + 32) * 4 + 3], 255)
})

test('reference-protected dark matte clears enclosed pure black but preserves authored dark outlines', async () => {
  const input = await sharp(Buffer.from('<svg width="64" height="64"><rect width="64" height="64" fill="#000000"/><rect x="12" y="12" width="40" height="40" fill="#241201"/><rect x="16" y="16" width="32" height="32" fill="#ef8eae"/><rect x="24" y="24" width="16" height="16" fill="#000000"/></svg>')).png().toBuffer()
  const referenceInput = await sharp({ create: { width: 64, height: 64, channels: 4, background: '#241201' } }).png().toBuffer()
  const result = await removeOpaqueEdgeBackground(input, { referenceInput })
  const pixels = await sharp(result.buffer).ensureAlpha().raw().toBuffer()
  assert.equal(pixels[(32 * 64 + 32) * 4 + 3], 0)
  assert.deepEqual([...pixels.subarray((14 * 64 + 14) * 4, (14 * 64 + 14) * 4 + 4)], [36, 18, 1, 255])
})

test('image cutout protects a connected authored green accessory against a distinct green backdrop', async () => {
  const input = await sharp(Buffer.from('<svg width="64" height="64"><rect width="64" height="64" fill="#00ff00"/><rect x="20" y="12" width="32" height="40" fill="#ef8eae"/><rect x="12" y="24" width="12" height="16" fill="#18df1a"/></svg>')).png().toBuffer()
  const referenceInput = await sharp(Buffer.from('<svg width="64" height="64"><rect x="20" y="12" width="32" height="40" fill="#ef8eae"/><rect x="12" y="24" width="12" height="16" fill="#18df1a"/></svg>')).png().toBuffer()
  const result = await removeOpaqueEdgeBackground(input, { referenceInput })
  const pixels = await sharp(result.buffer).ensureAlpha().raw().toBuffer(), offset = (32 * 64 + 16) * 4
  assert.deepEqual([...pixels.subarray(offset, offset + 4)], [24, 223, 26, 255])
  assert.equal(pixels[3], 0)
})
