const fs = require('fs')
const path = require('path')
const crypto = require('crypto')
const { pathToFileURL } = require('url')
const zipArchiveUtils = require('../zip-archive-utils')
const { writeJsonAtomic } = require('../json-file-utils')
const { loadLegacyPetPack } = require('../../pet/pet-pack/loader')
const { normalizePetPackManifest } = require('../../pet/pet-pack/schema')
const { assertCompleteSprite, inspectSprite } = require('../../pet/pet-pack/sprite-image')
const { detectCommunityPetPack } = require('../../../../../packages/shared/runtime/rig/pet-pack-importers.cjs')
const { validateRigDocument } = require('../../../../../packages/shared/runtime/rig/rig-schema.cjs')
const { parseSpineAtlas } = require('../../../../../packages/shared/runtime/rig/spine-importer.cjs')

const BUILT_IN_PACK_ID = 'legacy-cat'
// zip 安全策略（限制、超时、软链接/加密拒绝）与插件包共用 zip-archive-utils。
const PET_PACK_ZIP_SUBJECT = 'Pet pack package'
const PET_PACK_FOLDER_SUBJECT = 'Pet pack'
const CREATOR_PACK_MANIFEST_FIELDS = new Set(['displayName', 'version', 'provenance'])
const CREATOR_PACK_MANIFEST_PROVENANCE_FIELDS = new Set(['sourceUrl', 'assetAuthor', 'license', 'licenseUrl'])

const isSafePackId = (packId) => /^[a-zA-Z0-9][a-zA-Z0-9_-]*$/.test(packId || '')

const ensureDirectory = (dirPath) => fs.mkdirSync(dirPath, { recursive: true })

const hashBuffer = (buffer) => crypto.createHash('sha256').update(buffer).digest('hex')

const getFileHash = (filePath) => hashBuffer(fs.readFileSync(filePath))

const listFiles = (rootPath) => {
  const files = []
  const walk = (currentPath, relativeRoot = '') => {
    const entries = fs.readdirSync(currentPath, { withFileTypes: true })
    for (const entry of entries) {
      const relativePath = relativeRoot ? `${relativeRoot}/${entry.name}` : entry.name
      const entryPath = path.join(currentPath, entry.name)
      if (entry.isDirectory()) walk(entryPath, relativePath)
      else if (entry.isFile()) files.push(relativePath)
    }
  }
  walk(rootPath)
  return files.sort()
}

const readJsonFile = (filePath) => JSON.parse(fs.readFileSync(filePath, 'utf-8'))

const writeJsonFile = (filePath, value) => writeJsonAtomic(filePath, value)

const getDirectoryPackageHash = (rootPath) => hashBuffer(Buffer.from(listFiles(rootPath).map((relativePath) => {
  const fileHash = hashBuffer(fs.readFileSync(path.join(rootPath, relativePath)))
  return `${relativePath}:${fileHash}`
}).join('\n'), 'utf-8'))

const compareVersions = (left = '', right = '') => {
  const parse = (value) => String(value || '')
    .split(/[.-]/)
    .map((part) => (/^\d+$/.test(part) ? Number(part) : part))

  const leftParts = parse(left)
  const rightParts = parse(right)
  const length = Math.max(leftParts.length, rightParts.length, 3)
  for (let index = 0; index < length; index += 1) {
    const a = leftParts[index] ?? 0
    const b = rightParts[index] ?? 0
    if (typeof a === 'number' && typeof b === 'number') {
      if (a !== b) return a > b ? 1 : -1
    } else {
      const result = String(a).localeCompare(String(b))
      if (result !== 0) return result > 0 ? 1 : -1
    }
  }
  return 0
}

const createVersionConflict = (manifest, installed = {}) => {
  if (!installed.id) {
    return {
      installed: false,
      decision: 'new-install',
      requiresReview: false,
      installedVersion: '',
      incomingVersion: manifest.version
    }
  }

  const comparison = compareVersions(manifest.version, installed.version)
  const decision = comparison > 0
    ? 'upgrade'
    : comparison < 0
      ? 'downgrade'
      : 'same-version'
  return {
    installed: true,
    decision,
    requiresReview: true,
    installedDisplayName: installed.displayName || '',
    installedPackageHash: installed.packageHash || '',
    installedVersion: installed.version || '',
    incomingVersion: manifest.version
  }
}

const extractZipToTemp = (zipPath, { limits, inspectArchive, extractArchive }) => zipArchiveUtils.extractZipToTemp(zipPath, {
  subject: PET_PACK_ZIP_SUBJECT,
  folderSubject: PET_PACK_FOLDER_SUBJECT,
  tempPrefix: 'openpet-pet-pack-zip-',
  limits,
  inspectArchive,
  extractArchive
})

const findPetPackRoot = (extractRoot, { allowCommunityAutoDetect = false } = {}) => {
  if (fs.existsSync(path.join(extractRoot, 'pet.json'))) return extractRoot
  const candidates = fs.readdirSync(extractRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => path.join(extractRoot, entry.name))
    .filter((entryPath) => fs.existsSync(path.join(entryPath, 'pet.json')))
  if (candidates.length === 1) return candidates[0]
  if (candidates.length === 0 && allowCommunityAutoDetect) {
    const detected = detectCommunityPetPack(extractRoot)
    if (detected?.sourceRoot) return detected.sourceRoot
  }
  throw new Error('Pet pack package must contain exactly one pet.json root')
}

const normalizePetPackSettings = (settings = {}) => ({
  activePackId: settings.activePackId || BUILT_IN_PACK_ID,
  installed: settings.installed && typeof settings.installed === 'object' && !Array.isArray(settings.installed)
    ? settings.installed
    : {}
})

const createSelectionId = () => `${Date.now()}-${Math.random().toString(36).slice(2)}`

const createBuiltInPack = ({ projectRoot, loadLegacyAnimations }) => {
  const pack = loadLegacyPetPack({
    id: BUILT_IN_PACK_ID,
    displayName: 'Legacy Cat',
    getPetAnimations: loadLegacyAnimations
  })
  return {
    ...pack,
    rootPath: projectRoot,
    source: { type: 'built-in', path: projectRoot }
  }
}

const listBundledPackRoots = (bundledPacksDir) => {
  if (!bundledPacksDir || !fs.existsSync(bundledPacksDir)) return []
  return fs.readdirSync(bundledPacksDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => path.join(bundledPacksDir, entry.name))
    .filter((entryPath) => fs.existsSync(path.join(entryPath, 'pet.json')))
    .sort()
}

const assertInsideDirectory = (rootPath, targetPath, fieldName) => {
  const rootRealPath = fs.realpathSync(rootPath)
  const targetRealPath = fs.realpathSync(targetPath)
  const left = process.platform === 'win32' ? rootRealPath.toLowerCase() : rootRealPath
  const right = process.platform === 'win32' ? targetRealPath.toLowerCase() : targetRealPath
  if (right !== left && !right.startsWith(`${left}${path.sep}`)) {
    throw new Error(`Pet pack ${fieldName} must stay inside the pet pack directory`)
  }
}

const assertNoSymlinks = (rootPath) => zipArchiveUtils.assertNoSymlinks(rootPath, { subject: PET_PACK_FOLDER_SUBJECT })

const invalidPack = (message) => Object.assign(new Error(message), { code: 'VALIDATION_FAILED' })

const resolveSpritePath = (pack, action) => {
  const spritePath = path.join(pack.rootPath, action.sprite)
  if (!fs.statSync(spritePath, { throwIfNoEntry: false })?.isFile()) {
    throw invalidPack(`Pet pack action sprite does not exist: ${action.sprite}`)
  }
  assertInsideDirectory(pack.rootPath, spritePath, `action(${action.id}).sprite`)
  return spritePath
}

const spriteDecodeError = (action, error) => invalidPack(`Pet pack action sprite could not be decoded: ${action.sprite} (${error.message})`)

const resolveSafePackFile = (rootPath, relativePath, fieldName) => {
  const filePath = path.join(rootPath, relativePath)
  if (!fs.statSync(filePath, { throwIfNoEntry: false })?.isFile()) {
    throw invalidPack(`Pet pack ${fieldName} does not exist: ${relativePath}`)
  }
  assertInsideDirectory(rootPath, filePath, fieldName)
  return filePath
}

const validatePackModelAssets = (pack) => {
  const renderMode = pack.manifest.renderMode || 'sprite-atlas'
  if (renderMode === 'sprite-atlas') return
  const model = pack.manifest.model || {}
  if (model.preview) {
    resolveSafePackFile(pack.rootPath, model.preview, 'model.preview')
  }

  if (renderMode === 'live2d-open' || (renderMode === 'skeleton-spine' && (model.format || 'openpet-rig-v1') === 'openpet-rig-v1')) {
    const rigPath = resolveSafePackFile(pack.rootPath, model.entry, 'model.entry')
    let rigJson
    try {
      rigJson = readJsonFile(rigPath)
    } catch (error) {
      throw invalidPack(`Pet pack rig JSON could not be parsed: ${model.entry} (${error.message})`)
    }
    const check = validateRigDocument(rigJson)
    if (!check.ok) {
      throw invalidPack(`Pet pack rig document is invalid: ${check.errors.join('; ')}`)
    }
    const checkedImages = new Set()
    for (const part of check.rig.parts) {
      if (checkedImages.has(part.image)) continue
      resolveSafePackFile(pack.rootPath, part.image, `rig.part(${part.id}).image`)
      checkedImages.add(part.image)
    }
    return
  }

  if (renderMode === 'skeleton-spine' && model.format === 'spine-json') {
    const skelPath = resolveSafePackFile(pack.rootPath, model.entry, 'model.entry')
    const atlasPath = resolveSafePackFile(pack.rootPath, model.atlas, 'model.atlas')
    let skel
    try {
      skel = readJsonFile(skelPath)
    } catch (error) {
      throw invalidPack(`Spine skeleton JSON could not be parsed: ${model.entry} (${error.message})`)
    }
    if (!skel || typeof skel !== 'object' || !Array.isArray(skel.bones)) {
      throw invalidPack(`Spine skeleton JSON missing bones array: ${model.entry}`)
    }
    const atlas = parseSpineAtlas(fs.readFileSync(atlasPath, 'utf-8'))
    const atlasDir = path.dirname(model.atlas)
    for (const page of atlas.pages) {
      if (!page.name) continue
      const pageRel = atlasDir && atlasDir !== '.' ? path.posix.join(atlasDir.replace(/\\/g, '/'), page.name) : page.name
      resolveSafePackFile(pack.rootPath, pageRel, `spine.atlas.page(${page.name})`)
    }
    return
  }

  if (renderMode === 'live2d-cubism') {
    const modelJsonPath = resolveSafePackFile(pack.rootPath, model.modelJson, 'model.modelJson')
    let model3
    try {
      model3 = readJsonFile(modelJsonPath)
    } catch (error) {
      throw invalidPack(`Live2D model3 JSON could not be parsed: ${model.modelJson} (${error.message})`)
    }
    const refs = model3?.FileReferences || {}
    if (!refs.Moc || typeof refs.Moc !== 'string') {
      throw invalidPack(`Live2D model3 missing FileReferences.Moc: ${model.modelJson}`)
    }
    const modelBaseDir = path.dirname(model.modelJson)
    const joinModelRel = (rel) => (modelBaseDir && modelBaseDir !== '.'
      ? path.posix.join(modelBaseDir.replace(/\\/g, '/'), rel.replace(/\\/g, '/'))
      : rel.replace(/\\/g, '/'))
    resolveSafePackFile(pack.rootPath, joinModelRel(refs.Moc), 'model3.FileReferences.Moc')
    if (!Array.isArray(refs.Textures) || refs.Textures.length === 0) {
      throw invalidPack(`Live2D model3 missing FileReferences.Textures: ${model.modelJson}`)
    }
    for (const tex of refs.Textures) {
      resolveSafePackFile(pack.rootPath, joinModelRel(tex), `model3.Texture(${tex})`)
    }
  }
}

const validatePackFiles = (pack, { checkCompleteness = false } = {}) => {
  if ((pack.manifest.renderMode || 'sprite-atlas') !== 'sprite-atlas') {
    validatePackModelAssets(pack)
    return
  }
  const checked = new Set()
  for (const action of pack.manifest.actions) {
    const spritePath = resolveSpritePath(pack, action)
    if (!checkCompleteness || checked.has(spritePath)) continue
    try {
      assertCompleteSprite(fs.readFileSync(spritePath))
    } catch (error) {
      throw spriteDecodeError(action, error)
    }
    checked.add(spritePath)
  }
}

const validatePackSprites = async (pack) => {
  if ((pack.manifest.renderMode || 'sprite-atlas') !== 'sprite-atlas') {
    validatePackModelAssets(pack)
    return
  }
  const spriteActions = new Map()
  for (const action of pack.manifest.actions) {
    const spritePath = resolveSpritePath(pack, action)
    if (!spriteActions.has(spritePath)) spriteActions.set(spritePath, [])
    spriteActions.get(spritePath).push(action)
  }

  for (const [spritePath, actions] of spriteActions) {
    let sprite
    try {
      sprite = await inspectSprite(await fs.promises.readFile(spritePath))
    } catch (error) {
      throw spriteDecodeError(actions[0], error)
    }
    const { width, height } = sprite
    let declaredPixelCount
    for (const action of actions) {
      const columns = action.atlas?.columns ?? action.frameCount
      const rows = action.atlas?.rows ?? 1
      const expectedWidth = columns * action.frameWidth
      const expectedHeight = rows * action.frameHeight
      if (width !== expectedWidth || height !== expectedHeight
          || (action.atlas && (action.atlas.width !== width || action.atlas.height !== height))
          || (action.frameColumn ?? 0) + action.frameCount > columns || (action.frameRow ?? 0) >= rows) {
        throw invalidPack(`Pet pack action ${action.id} sprite dimensions do not match the manifest: ${action.sprite} (${width}x${height}, expected ${expectedWidth}x${expectedHeight})`)
      }
      declaredPixelCount ??= expectedWidth * expectedHeight
    }
    try {
      await sprite.decode?.(declaredPixelCount)
    } catch (error) {
      throw spriteDecodeError(actions[0], error)
    }
  }
}

const pickPreviewAction = (actions = []) => {
  return actions.find((action) => action.kind === 'idle')
    || actions.find((action) => action.kind === 'greeting')
    || actions[0]
}

const createPackSummary = (pack, { active = false, installedAt = '', updatedAt = '' } = {}) => {
  const previewAction = pickPreviewAction(pack.manifest.actions)
  const previewRelPath = previewAction?.sprite || pack.manifest.model?.preview || ''
  const provenance = {
    ...(pack.manifest.provenance || {}),
    ...(pack.metadata?.provenance || {})
  }
  return {
    id: pack.manifest.id,
    displayName: pack.manifest.displayName,
    version: pack.manifest.version,
    schemaVersion: pack.manifest.schemaVersion || 1,
    renderMode: pack.manifest.renderMode || 'sprite-atlas',
    source: pack.source?.type || 'directory',
    rootPath: pack.rootPath,
    active,
    installedAt,
    updatedAt,
    packageHash: pack.metadata?.packageHash || '',
    sourcePackageHash: pack.metadata?.sourcePackageHash || '',
    provenance,
    actionCount: pack.manifest.actions.length,
    defaultAction: pack.manifest.defaultAction,
    clickAction: pack.manifest.clickAction,
    presentation: pack.manifest.presentation ? structuredClone(pack.manifest.presentation) : null,
    previewSprite: previewRelPath
      ? pathToFileURL(path.join(pack.rootPath, previewRelPath)).toString()
      : '',
    previewAction: previewAction ? {
      id: previewAction.id,
      label: previewAction.label || previewAction.id,
      frameCount: previewAction.frameCount,
      frameWidth: previewAction.frameWidth,
      frameHeight: previewAction.frameHeight,
      frameMs: previewAction.frameMs,
      frameRow: previewAction.frameRow,
      frameColumn: previewAction.frameColumn,
      atlas: previewAction.atlas,
      frameDurations: previewAction.frameDurations
    } : null
  }
}

const removeImportDirectory = (dirPath) => {
  try {
    fs.rmSync(dirPath, { recursive: true, force: true, maxRetries: 6, retryDelay: 40 })
  } catch (error) {
    console.warn('Failed to clean up pet pack import:', error.message)
  }
}

const makeStagedPackWritable = (entryPath) => {
  const stats = fs.lstatSync(entryPath)
  if (!stats.isDirectory() && !stats.isFile()) return
  if (!(stats.mode & 0o200)) fs.chmodSync(entryPath, stats.mode | 0o200)
  if (stats.isDirectory()) {
    for (const name of fs.readdirSync(entryPath)) {
      makeStagedPackWritable(path.join(entryPath, name))
    }
  }
}

const writePackManifest = (rootPath, pack) => {
  const manifestPath = path.join(rootPath, 'pet.json')
  const manifest = {
    ...readJsonFile(manifestPath),
    provenance: {
      ...(pack.manifest.provenance || {}),
      ...(pack.metadata?.provenance || {})
    }
  }
  writeJsonFile(manifestPath, manifest)
}

const cloneCreatorPackManifestView = (pack) => ({
  id: pack.manifest.id,
  displayName: pack.manifest.displayName,
  version: pack.manifest.version,
  source: pack.source?.type || 'directory',
  provenance: {
    sourceUrl: pack.manifest.provenance?.sourceUrl || '',
    assetAuthor: pack.manifest.provenance?.assetAuthor || '',
    license: pack.manifest.provenance?.license || '',
    licenseUrl: pack.manifest.provenance?.licenseUrl || ''
  }
})

const collectUnsupportedCreatorManifestErrors = (mutation = {}) => {
  const errors = []
  for (const field of Object.keys(mutation || {})) {
    if (!CREATOR_PACK_MANIFEST_FIELDS.has(field)) {
      errors.push(`Unsupported creator pack manifest field: ${field}`)
    }
  }
  if (mutation.provenance && typeof mutation.provenance === 'object' && !Array.isArray(mutation.provenance)) {
    for (const field of Object.keys(mutation.provenance)) {
      if (!CREATOR_PACK_MANIFEST_PROVENANCE_FIELDS.has(field)) {
        errors.push(`Unsupported creator pack manifest provenance field: ${field}`)
      }
    }
  }
  return errors
}

const validateCreatorPackManifestMutation = (pack, mutation = {}) => {
  if (!mutation || typeof mutation !== 'object' || Array.isArray(mutation)) {
    return {
      ok: false,
      errors: ['Creator pack manifest mutation must be an object'],
      warnings: [],
      manifest: cloneCreatorPackManifestView(pack)
    }
  }

  const errors = collectUnsupportedCreatorManifestErrors(mutation)
  const nextDisplayName = mutation.displayName == null ? pack.manifest.displayName : String(mutation.displayName).trim()
  const nextVersion = mutation.version == null ? pack.manifest.version : String(mutation.version).trim()
  if (!nextDisplayName) errors.push('Creator pack manifest displayName is required')
  if (!nextVersion) errors.push('Creator pack manifest version is required')
  if (mutation.provenance != null && (!mutation.provenance || typeof mutation.provenance !== 'object' || Array.isArray(mutation.provenance))) {
    errors.push('Creator pack manifest provenance must be an object')
  }

  const creatorProvenance = mutation.provenance && typeof mutation.provenance === 'object' && !Array.isArray(mutation.provenance)
    ? Object.fromEntries(Object.entries(mutation.provenance).map(([key, value]) => [key, String(value ?? '').trim()]))
    : {}
  const nextProvenance = {
    ...(pack.manifest.provenance || {}),
    ...creatorProvenance
  }
  const mergedManifest = {
    ...pack.manifest,
    displayName: nextDisplayName,
    version: nextVersion,
    provenance: {
      ...(pack.manifest.provenance || {}),
      sourceUrl: nextProvenance.sourceUrl || '',
      assetAuthor: nextProvenance.assetAuthor || '',
      license: nextProvenance.license || '',
      licenseUrl: nextProvenance.licenseUrl || '',
      importedAt: pack.manifest.provenance?.importedAt || '',
      originalFormat: pack.manifest.provenance?.originalFormat || ''
    }
  }

  if (errors.length === 0) normalizePetPackManifest(mergedManifest)

  return {
    ok: errors.length === 0,
    errors,
    warnings: [],
    manifest: cloneCreatorPackManifestView({ manifest: mergedManifest, source: pack.source })
  }
}

const buildCreatorManifestUpdatePayload = (rawManifest, validatedManifest) => {
  const nextManifest = {
    ...rawManifest,
    displayName: validatedManifest.displayName,
    version: validatedManifest.version,
    sourceUrl: validatedManifest.provenance.sourceUrl,
    assetAuthor: validatedManifest.provenance.assetAuthor,
    license: validatedManifest.provenance.license,
    licenseUrl: validatedManifest.provenance.licenseUrl,
    provenance: {
      ...(rawManifest.provenance || {}),
      sourceUrl: validatedManifest.provenance.sourceUrl,
      assetAuthor: validatedManifest.provenance.assetAuthor,
      license: validatedManifest.provenance.license,
      licenseUrl: validatedManifest.provenance.licenseUrl
    }
  }
  normalizePetPackManifest(nextManifest)
  return nextManifest
}

const buildInspectedPackSummary = ({ pack, packageHash, sourcePackageHash = '', originalFormat, blockStatus, installedMetadata }) => ({
  ...createPackSummary({
    ...pack,
    metadata: {
      packageHash,
      ...(sourcePackageHash ? { sourcePackageHash } : {}),
      provenance: { originalFormat }
    }
  }),
  packageHash,
  ...(sourcePackageHash ? { sourcePackageHash } : {}),
  blockStatus,
  conflict: createVersionConflict(pack.manifest, installedMetadata)
})

const buildUpdatedPetJsonManifest = (rawManifest, currentManifest, nextManifest = {}) => ({
  ...rawManifest,
  defaultAction: nextManifest.defaultAction ?? currentManifest.defaultAction,
  clickAction: nextManifest.clickAction ?? currentManifest.clickAction,
  actions: Array.isArray(nextManifest.actions) ? nextManifest.actions : currentManifest.actions,
  ...(nextManifest.triggerProposalInbox !== undefined
    ? { triggerProposalInbox: Array.isArray(nextManifest.triggerProposalInbox) ? nextManifest.triggerProposalInbox : [] }
    : {}),
  ...(nextManifest.triggerRules !== undefined
    ? { triggerRules: Array.isArray(nextManifest.triggerRules) ? nextManifest.triggerRules : [] }
    : {})
})

const isProtectedPackTarget = (targetDir, protectedRoots) => protectedRoots.some((root) => {
  if (!fs.existsSync(root)) return false
  const realRoot = fs.realpathSync(root)
  const compareRoot = process.platform === 'win32' ? realRoot.toLowerCase() : realRoot
  const compareTarget = process.platform === 'win32' ? targetDir.toLowerCase() : targetDir
  return compareRoot === compareTarget || compareRoot.startsWith(`${compareTarget}${path.sep}`)
})

module.exports = {
  BUILT_IN_PACK_ID,
  isSafePackId,
  ensureDirectory,
  hashBuffer,
  getFileHash,
  listFiles,
  readJsonFile,
  writeJsonFile,
  getDirectoryPackageHash,
  compareVersions,
  createVersionConflict,
  extractZipToTemp,
  findPetPackRoot,
  normalizePetPackSettings,
  createSelectionId,
  createBuiltInPack,
  listBundledPackRoots,
  assertInsideDirectory,
  assertNoSymlinks,
  invalidPack,
  resolveSafePackFile,
  resolveSpritePath,
  spriteDecodeError,
  validatePackFiles,
  validatePackModelAssets,
  validatePackSprites,
  pickPreviewAction,
  createPackSummary,
  removeImportDirectory,
  makeStagedPackWritable,
  writePackManifest,
  cloneCreatorPackManifestView,
  collectUnsupportedCreatorManifestErrors,
  validateCreatorPackManifestMutation,
  buildCreatorManifestUpdatePayload,
  buildInspectedPackSummary,
  buildUpdatedPetJsonManifest,
  isProtectedPackTarget
}
