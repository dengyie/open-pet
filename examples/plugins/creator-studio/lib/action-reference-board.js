const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const sharp = require('./sharp-compat')
const { isPathInsideRoot, renameWithWindowsRetrySync } = require('./fs-utils')

const sha256File = (filePath) => crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex')

const resolveInside = ({ dataDir, targetPath, label, requireFile = false }) => {
  const root = path.resolve(dataDir)
  const target = path.resolve(targetPath)
  if (!isPathInsideRoot(root, target)) throw new Error(`${label} must stay inside the Creator Studio data directory`)
  if (requireFile && (!fs.existsSync(target) || !fs.statSync(target).isFile())) throw new Error(`${label} must be a file`)
  const relative = path.relative(root, target)
  return { absolute: target, relative: relative.replace(/\\/g, '/') }
}

const createActionReferenceBoard = async ({ anchorGridPath, sourceDetailPath, outputPath, dataDir, metadata = {}, referenceLayout = 'anchor-primary' }) => {
  if (!dataDir) throw new Error('Action reference board dataDir is required')
  if (!['anchor-primary', 'canonical-primary'].includes(referenceLayout)) throw new Error('Action reference board layout is invalid')
  const canonicalPrimary = referenceLayout === 'canonical-primary'
  const output = resolveInside({ dataDir, targetPath: outputPath, label: 'Action reference board output' })
  const anchor = resolveInside({ dataDir, targetPath: anchorGridPath, label: 'Action reference anchor grid', requireFile: true })
  const source = resolveInside({ dataDir, targetPath: sourceDetailPath, label: 'Action reference source detail', requireFile: true })
  const anchorMetadata = await sharp(anchor.absolute).metadata()
  if (Number(anchorMetadata.width) !== 1024 || Number(anchorMetadata.height) !== 1024) {
    throw new Error('Action reference anchor grid must be 1024x1024')
  }
  const sourceBuffer = await sharp(source.absolute)
    .ensureAlpha()
    .resize({ width: canonicalPrimary ? 1024 : 512, height: 1024, fit: 'inside', withoutEnlargement: false })
    .png()
    .toBuffer()
  const sourceMetadata = await sharp(sourceBuffer).metadata()
  const sourceWidth = Number(sourceMetadata.width) || 512
  const sourceHeight = Number(sourceMetadata.height) || 1024
  const sourceLeft = canonicalPrimary ? Math.round((1024 - sourceWidth) / 2) : 1024 + Math.round((512 - sourceWidth) / 2)
  const sourceTop = Math.round((1024 - sourceHeight) / 2)
  const anchorBuffer = canonicalPrimary ? await sharp(anchor.absolute).resize(512, 512).png().toBuffer() : anchor.absolute
  fs.mkdirSync(path.dirname(output.absolute), { recursive: true })
  const temporaryPath = `${output.absolute}.tmp-${process.pid}-${Date.now()}.png`
  await sharp({ create: { width: 1536, height: 1024, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
    .composite([
      { input: anchorBuffer, left: canonicalPrimary ? 1024 : 0, top: canonicalPrimary ? 256 : 0 },
      { input: sourceBuffer, left: sourceLeft, top: sourceTop }
    ])
    .png()
    .toFile(temporaryPath)
  renameWithWindowsRetrySync(temporaryPath, output.absolute)
  const regions = canonicalPrimary ? [
    { regionId: 'source-detail', role: 'source-detail', x: 0, y: 0, width: 1024, height: 1024, fitMode: 'contain', sourceSha256: sha256File(source.absolute) },
    { regionId: 'anchor-grid', role: 'anchor-grid', x: 1024, y: 256, width: 512, height: 512, fitMode: 'contain', sourceSha256: sha256File(anchor.absolute) }
  ] : [
    { regionId: 'anchor-grid', role: 'anchor-grid', x: 0, y: 0, width: 1024, height: 1024, fitMode: 'exact', sourceSha256: sha256File(anchor.absolute) },
    { regionId: 'source-detail', role: 'source-detail', x: 1024, y: 0, width: 512, height: 1024, fitMode: 'contain', sourceSha256: sha256File(source.absolute) }
  ]
  const boardMetadata = {
    version: 1,
    role: 'quality-first-action-reference-board',
    width: 1536,
    height: 1024,
    actionId: String(metadata.actionId || '').slice(0, 80),
    referenceLayout,
    regions
  }
  const metadataPath = output.absolute.replace(/\.png$/i, '.json')
  fs.writeFileSync(metadataPath, `${JSON.stringify(boardMetadata, null, 2)}\n`)
  return {
    role: boardMetadata.role,
    path: output.absolute,
    relativePath: output.relative,
    metadataPath,
    metadataRelativePath: path.relative(path.resolve(dataDir), metadataPath).replace(/\\/g, '/'),
    sha256: sha256File(output.absolute),
    regions
  }
}

// A motion reference needs visibly different examples. Repeating a contact
// pose in every cell supplies no visual evidence of the requested lift.
const createWorkReferenceBoard = async ({ dataDir, canonicalPath, contactPath, liftPath, outputPath, metadata = {}, motionKind = 'work' }) => {
  if (!['work', 'jump'].includes(motionKind)) throw new Error('Motion reference kind is invalid')
  if (!dataDir) throw new Error('Work motion reference board dataDir is required')
  const output = resolveInside({ dataDir, targetPath: outputPath, label: 'Work motion board output' })
  const sources = [
    { role: 'source-detail', file: canonicalPath, x: 0, y: 0, width: 1024, height: 1024 },
    { role: motionKind === 'jump' ? 'crouch-pose' : 'contact-pose', file: contactPath, x: 1024, y: liftPath ? 0 : 256, width: 512, height: 512 },
    ...(liftPath ? [{ role: motionKind === 'jump' ? 'apex-pose' : 'lift-pose', file: liftPath, x: 1024, y: 512, width: 512, height: 512 }] : [])
  ].map(source => ({ ...source, source: resolveInside({ dataDir, targetPath: source.file, label: source.role, requireFile: true }) }))
  const composites = []
  const regions = []
  for (const { role, source, x, y, width, height } of sources) {
    const input = await sharp(source.absolute).ensureAlpha().resize({ width, height, fit: 'contain',
      background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer()
    composites.push({ input, left: x, top: y })
    regions.push({ regionId: role, role, x, y, width, height, fitMode: 'contain', sourceSha256: sha256File(source.absolute) })
  }
  fs.mkdirSync(path.dirname(output.absolute), { recursive: true })
  const temporaryPath = `${output.absolute}.tmp-${process.pid}-${Date.now()}.png`
  await sharp({ create: { width: 1536, height: 1024, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
    .composite(composites).png().toFile(temporaryPath)
  renameWithWindowsRetrySync(temporaryPath, output.absolute)
  const metadataPath = output.absolute.replace(/\.png$/i, '.json')
  fs.writeFileSync(metadataPath, `${JSON.stringify({ version: 1, role: 'quality-first-action-reference-board', width: 1536,
    height: 1024, actionId: String(metadata.actionId || '').slice(0, 80), referenceLayout: liftPath ? `canonical-with-${motionKind}-motion` : `canonical-with-${motionKind}-contact`, regions }, null, 2)}\n`)
  return { role: 'quality-first-action-reference-board', path: output.absolute, relativePath: output.relative,
    metadataPath, metadataRelativePath: path.relative(path.resolve(dataDir), metadataPath).replace(/\\/g, '/'),
    sha256: sha256File(output.absolute), regions }
}

const createWorkMotionReferenceBoard = options => {
  if (!options?.liftPath) throw new Error('Work motion reference requires a lift pose')
  return createWorkReferenceBoard(options)
}
const createWorkPeakReferenceBoard = ({ liftPath, ...options }) => createWorkReferenceBoard(options)
const createJumpMotionReferenceBoard = async ({ crouchPath, apexPath, ...options }) => {
  if (!apexPath) throw new Error('Jump motion reference requires an apex pose')
  return createWorkReferenceBoard({ ...options, contactPath: crouchPath, liftPath: apexPath, motionKind: 'jump' })
}

module.exports = { createActionReferenceBoard, createWorkMotionReferenceBoard, createWorkPeakReferenceBoard, createJumpMotionReferenceBoard }
