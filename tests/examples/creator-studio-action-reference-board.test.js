const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const test = require('node:test')
const assert = require('node:assert/strict')
const sharp = require('sharp')

const { createActionReferenceBoard, createWorkMotionReferenceBoard, createWorkPeakReferenceBoard } = require('../../examples/plugins/creator-studio/lib/action-reference-board')

const createTempDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-action-board-'))

test('work peak conditioning keeps canonical texture at full resolution beside one contact pose', async () => {
  const dataDir = createTempDir()
  const canonicalPath = path.join(dataDir, 'canonical.png')
  const contactPath = path.join(dataDir, 'contact.png')
  const pixels = Buffer.alloc(1024 * 1024 * 4)
  for (let i = 0; i < 1024 * 1024; i++) {
    pixels[i * 4] = i % 2 ? 240 : 20
    pixels[i * 4 + 1] = Math.floor(i / 1024) % 2 ? 200 : 30
    pixels[i * 4 + 2] = 80
    pixels[i * 4 + 3] = 255
  }
  await sharp(pixels, { raw: { width: 1024, height: 1024, channels: 4 } }).png().toFile(canonicalPath)
  await sharp({ create: { width: 1280, height: 1280, channels: 4, background: '#0000ff' } }).png().toFile(contactPath)
  const board = await createWorkPeakReferenceBoard({ dataDir, canonicalPath, contactPath, outputPath: path.join(dataDir, 'peak.png') })
  assert.ok((await sharp(board.path).extract({ left: 0, top: 0, width: 1024, height: 1024 }).raw().toBuffer()).equals(pixels))
  assert.deepEqual([...await sharp(board.path).extract({ left: 1280, top: 512, width: 1, height: 1 }).raw().toBuffer()], [0, 0, 255, 255])
  assert.deepEqual(board.regions.map(({ role, x, y, width, height }) => ({ role, x, y, width, height })), [
    { role: 'source-detail', x: 0, y: 0, width: 1024, height: 1024 },
    { role: 'contact-pose', x: 1024, y: 256, width: 512, height: 512 }
  ])
  const crypto = require('node:crypto')
  assert.equal(board.regions[1].sourceSha256, crypto.createHash('sha256').update(fs.readFileSync(contactPath)).digest('hex'))
  assert.equal(JSON.parse(fs.readFileSync(board.metadataPath)).referenceLayout, 'canonical-with-work-contact')
  await assert.rejects(createWorkPeakReferenceBoard({ dataDir, canonicalPath, contactPath, outputPath: path.join(dataDir, '..', 'escaped-peak.png') }), /inside/)
})

test('action reference board combines anchor grid and source detail into one exact image', async () => {
  const dataDir = createTempDir()
  const anchorGridPath = path.join(dataDir, 'anchor.png')
  const sourceDetailPath = path.join(dataDir, 'source.png')
  const outputPath = path.join(dataDir, 'runs', 'run-1', 'boards', 'idle.png')
  await sharp({ create: { width: 1024, height: 1024, channels: 4, background: { r: 20, g: 120, b: 220, alpha: 1 } } }).png().toFile(anchorGridPath)
  await sharp({ create: { width: 800, height: 1000, channels: 4, background: { r: 240, g: 180, b: 40, alpha: 1 } } }).png().toFile(sourceDetailPath)

  const result = await createActionReferenceBoard({ anchorGridPath, sourceDetailPath, outputPath, dataDir, metadata: { actionId: 'idle' } })
  const image = await sharp(result.path).metadata()
  assert.equal(image.width, 1536)
  assert.equal(image.height, 1024)
  assert.deepEqual(result.regions.map(({ regionId, x, y, width, height }) => ({ regionId, x, y, width, height })), [
    { regionId: 'anchor-grid', x: 0, y: 0, width: 1024, height: 1024 },
    { regionId: 'source-detail', x: 1024, y: 0, width: 512, height: 1024 }
  ])
  assert.match(result.sha256, /^[a-f0-9]{64}$/)
})

test('action reference board rejects output paths outside dataDir', async () => {
  const dataDir = createTempDir()
  await assert.rejects(() => createActionReferenceBoard({
    anchorGridPath: path.join(dataDir, 'missing-anchor.png'),
    sourceDetailPath: path.join(dataDir, 'missing-source.png'),
    outputPath: path.join(os.tmpdir(), 'escaped-board.png'),
    dataDir
  }), /inside the Creator Studio data directory/)
})

test('prepared-pose board preserves full-resolution canonical pixels as the dominant view', async () => {
  const dataDir = createTempDir()
  const anchorGridPath = path.join(dataDir, 'prepared.png')
  const sourceDetailPath = path.join(dataDir, 'canonical.png')
  await sharp({ create: { width: 1024, height: 1024, channels: 4, background: '#ff3300' } }).png().toFile(anchorGridPath)
  const pixels = Buffer.alloc(1024 * 1024 * 4)
  for (let y = 0; y < 1024; y++) for (let x = 0; x < 1024; x++) {
    const offset = (y * 1024 + x) * 4
    pixels[offset] = x % 2 ? 230 : 30
    pixels[offset + 1] = y % 2 ? 190 : 10
    pixels[offset + 2] = 85
    pixels[offset + 3] = 255
  }
  await sharp(pixels, { raw: { width: 1024, height: 1024, channels: 4 } }).png().toFile(sourceDetailPath)
  const board = await createActionReferenceBoard({ dataDir, anchorGridPath, sourceDetailPath,
    outputPath: path.join(dataDir, 'board.png'), referenceLayout: 'canonical-primary' })
  const actual = await sharp(board.path).extract({ left: 0, top: 0, width: 1024, height: 1024 }).ensureAlpha().raw().toBuffer()
  assert.ok(actual.equals(pixels), 'canonical style must not be downsampled to a 512px detail view')
  assert.deepEqual(board.regions.map(({ regionId, x, y, width, height }) => ({ regionId, x, y, width, height })), [
    { regionId: 'source-detail', x: 0, y: 0, width: 1024, height: 1024 },
    { regionId: 'anchor-grid', x: 1024, y: 256, width: 512, height: 512 }
  ])
  const metadata = JSON.parse(fs.readFileSync(board.metadataPath))
  assert.equal(metadata.referenceLayout, 'canonical-primary')
})

test('work motion board keeps canonical pixels and two distinct full-size pose examples', async () => {
  const dataDir = createTempDir()
  const canonicalPath = path.join(dataDir, 'canonical.png')
  const contactPath = path.join(dataDir, 'contact.png')
  const liftPath = path.join(dataDir, 'lift.png')
  for (const [file, color] of [[canonicalPath, '#11aa33'], [contactPath, '#ff0000'], [liftPath, '#0000ff']]) {
    await sharp({ create: { width: 1024, height: 1024, channels: 4, background: color } }).png().toFile(file)
  }
  const board = await createWorkMotionReferenceBoard({ dataDir, canonicalPath, contactPath, liftPath,
    outputPath: path.join(dataDir, 'work-board.png'), metadata: { actionId: 'running' } })
  const original = await sharp(canonicalPath).raw().toBuffer()
  assert.ok((await sharp(board.path).extract({ left: 0, top: 0, width: 1024, height: 1024 }).raw().toBuffer()).equals(original))
  assert.deepEqual(board.regions.map(({ role, x, y, width, height }) => ({ role, x, y, width, height })), [
    { role: 'source-detail', x: 0, y: 0, width: 1024, height: 1024 },
    { role: 'contact-pose', x: 1024, y: 0, width: 512, height: 512 },
    { role: 'lift-pose', x: 1024, y: 512, width: 512, height: 512 }
  ])
  for (const [y, color] of [[0, [255, 0, 0, 255]], [512, [0, 0, 255, 255]]]) {
    const pixel = await sharp(board.path).extract({ left: 1250, top: y + 200, width: 1, height: 1 }).raw().toBuffer()
    assert.deepEqual([...pixel], color)
  }
  const metadata = JSON.parse(fs.readFileSync(board.metadataPath))
  assert.equal(metadata.referenceLayout, 'canonical-with-work-motion')
  assert.notEqual(metadata.regions[1].sourceSha256, metadata.regions[2].sourceSha256)
  await assert.rejects(() => createWorkMotionReferenceBoard({ dataDir, canonicalPath, contactPath,
    liftPath: path.join(dataDir, '..', 'outside.png'), outputPath: path.join(dataDir, 'escape.png') }), /inside/)
})

test('jump motion board distinguishes grounded crouch and airborne apex while preserving canonical pixels', async () => {
  const { createJumpMotionReferenceBoard } = require('../../examples/plugins/creator-studio/lib/action-reference-board')
  const dataDir = createTempDir()
  const canonicalPath = path.join(dataDir, 'canonical.png'), crouchPath = path.join(dataDir, 'crouch.png'), apexPath = path.join(dataDir, 'apex.png')
  for (const [file, color] of [[canonicalPath, '#11aa33'], [crouchPath, '#ff0000'], [apexPath, '#0000ff']]) {
    await sharp({ create: { width: 1024, height: 1024, channels: 4, background: color } }).png().toFile(file)
  }
  const board = await createJumpMotionReferenceBoard({ dataDir, canonicalPath, crouchPath, apexPath, outputPath: path.join(dataDir, 'jump.png') })
  assert.ok((await sharp(board.path).extract({ left: 0, top: 0, width: 1024, height: 1024 }).raw().toBuffer()).equals(await sharp(canonicalPath).raw().toBuffer()))
  assert.deepEqual(board.regions.map(({ role, y }) => [role, y]), [['source-detail', 0], ['crouch-pose', 0], ['apex-pose', 512]])
  assert.notEqual(board.regions[1].sourceSha256, board.regions[2].sourceSha256)
  assert.equal(JSON.parse(fs.readFileSync(board.metadataPath)).referenceLayout, 'canonical-with-jump-motion')
  await assert.rejects(createJumpMotionReferenceBoard({ dataDir, canonicalPath, crouchPath, outputPath: path.join(dataDir, 'bad.png') }), /apex/)
})
