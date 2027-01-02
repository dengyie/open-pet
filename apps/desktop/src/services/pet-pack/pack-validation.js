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
const { importSpineToOpenRig, parseSpineAtlas } = require('../../../../../packages/shared/runtime/rig/spine-importer.cjs')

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
      if (!checkedImages.has(part.image)) {
        resolveSafePackFile(pack.rootPath, part.image, `rig.part(${part.id}).image`)
        checkedImages.add(part.image)
      }
      if (part.attachments && typeof part.attachments === 'object') {
        for (const [attName, att] of Object.entries(part.attachments)) {
          if (!att?.image || checkedImages.has(att.image)) continue
          resolveSafePackFile(pack.rootPath, att.image, `rig.part(${part.id}).attachments.${attName}.image`)
          checkedImages.add(att.image)
        }
      }
    }
    if (check.rig.skins && typeof check.rig.skins === 'object') {
      for (const [skinName, slotMap] of Object.entries(check.rig.skins)) {
        if (!slotMap || typeof slotMap !== 'object') continue
        for (const [slotName, entry] of Object.entries(slotMap)) {
          if (entry?.image && !checkedImages.has(entry.image)) {
            resolveSafePackFile(pack.rootPath, entry.image, `rig.skins.${skinName}.${slotName}.image`)
            checkedImages.add(entry.image)
          }
          if (entry?.attachments && typeof entry.attachments === 'object') {
            for (const [attName, att] of Object.entries(entry.attachments)) {
              if (!att?.image || checkedImages.has(att.image)) continue
              resolveSafePackFile(pack.rootPath, att.image, `rig.skins.${skinName}.${slotName}.attachments.${attName}.image`)
              checkedImages.add(att.image)
            }
          }
        }
      }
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

const FORBIDDEN_SUMMARY_KEYS = new Set(['__proto__', 'constructor', 'prototype'])

const extractOpenRigInspectorSummary = (rig) => {
  if (!rig || typeof rig !== 'object') return {}
  const rawExpressions = rig.expressions && typeof rig.expressions === 'object' && !Array.isArray(rig.expressions)
    ? Object.keys(rig.expressions).map((key) => String(key || '').trim()).filter(Boolean)
    : []
  const expressions = rawExpressions.slice(0, 32)
  const rawParams = Array.isArray(rig.parameters) ? rig.parameters : []
  const parameterCount = rawParams.length
  const parameters = rawParams
    .filter((p) => p && typeof p === 'object' && typeof p.id === 'string' && p.id.trim() && !FORBIDDEN_SUMMARY_KEYS.has(p.id.trim()))
    .slice(0, 32)
    .map((p) => {
      const id = sanitizeQaText(p.id, 64)
      const label = sanitizeQaText(typeof p.label === 'string' && p.label.trim() ? p.label : p.id, 64)
      return {
        id,
        ...(label ? { label } : {}),
        ...(Number.isFinite(Number(p.min)) ? { min: Number(p.min) } : {}),
        ...(Number.isFinite(Number(p.default)) ? { default: Number(p.default) } : {}),
        ...(Number.isFinite(Number(p.max)) ? { max: Number(p.max) } : {})
      }
    })
    .filter((p) => Boolean(p.id))
  const rawHitAreas = Array.isArray(rig.hitAreas) ? rig.hitAreas : []
  const hitAreaCount = rawHitAreas.length
  const hitAreas = rawHitAreas
    .filter((h) => h && typeof h === 'object' && typeof h.id === 'string' && h.id.trim() && !FORBIDDEN_SUMMARY_KEYS.has(h.id.trim()))
    .slice(0, 16)
    .map((h) => {
      const id = sanitizeQaText(h.id, 64)
      const label = sanitizeQaText(typeof h.label === 'string' && h.label.trim() ? h.label : h.id, 64)
      return { id, ...(label ? { label } : {}) }
    })
    .filter((h) => Boolean(h.id))
  const rawPoseGroups = Array.isArray(rig.poseGroups) ? rig.poseGroups : []
  const poseGroups = rawPoseGroups
    .filter((g) => g && typeof g === 'object' && typeof g.id === 'string' && g.id.trim() && !FORBIDDEN_SUMMARY_KEYS.has(g.id.trim()) && Array.isArray(g.partIds))
    .slice(0, 16)
    .map((g) => {
      const id = sanitizeQaText(g.id, 64)
      const label = sanitizeQaText(typeof g.label === 'string' && g.label.trim() ? g.label : g.id, 64)
      const partIds = g.partIds
        .filter((pid) => typeof pid === 'string' && pid.trim() && !FORBIDDEN_SUMMARY_KEYS.has(pid.trim()))
        .map((pid) => sanitizeQaText(pid, 64))
        .filter(Boolean)
        .slice(0, 16)
      return partIds.length >= 2 ? { id, ...(label ? { label } : {}), partIds } : null
    })
    .filter(Boolean)
  const rawParts = Array.isArray(rig.parts) ? rig.parts : []
  const parts = rawParts
    .filter((p) => p && typeof p === 'object' && p.maskOnly !== true && typeof p.id === 'string' && p.id.trim() && !FORBIDDEN_SUMMARY_KEYS.has(p.id.trim()))
    .slice(0, 24)
    .map((p) => {
      const id = sanitizeQaText(p.id, 64)
      const label = sanitizeQaText(typeof p.slot === 'string' && p.slot.trim() ? p.slot : p.id, 64)
      return id ? { id, ...(label ? { label } : {}) } : null
    })
    .filter(Boolean)
  const rawSkinNames = rig.skins && typeof rig.skins === 'object' && !Array.isArray(rig.skins)
    ? Object.keys(rig.skins)
      .filter((k) => typeof k === 'string' && k.trim() && !FORBIDDEN_SUMMARY_KEYS.has(k.trim()))
      .map((k) => sanitizeQaText(k, 64))
      .filter(Boolean)
      .slice(0, 16)
    : []
  const hasPhysics = Array.isArray(rig.physics) && rig.physics.length > 0
  return {
    ...(rawExpressions.length > 0 ? { expressionCount: rawExpressions.length } : {}),
    ...(expressions.length > 0 ? { expressions } : {}),
    ...(parameterCount > 0 ? { parameterCount } : {}),
    ...(parameters.length > 0 ? { parameters } : {}),
    ...(hitAreaCount > 0 ? { hitAreaCount } : {}),
    ...(hitAreas.length > 0 ? { hitAreas } : {}),
    ...(poseGroups.length > 0 ? { poseGroups } : {}),
    ...(parts.length > 0 ? { parts } : {}),
    ...(rawSkinNames.length >= 2 ? { skins: rawSkinNames } : {}),
    ...(hasPhysics ? { hasPhysics: true } : {})
  }
}

const sanitizeQaText = (value, maxLength) => String(typeof value === 'string' ? value : '')
  .slice(0, 1024)
  .replace(/file:\/\/\/?[^\s,;"')\]}]+/gi, '[redacted-path]')
  .replace(/[A-Za-z]:[\\/][^\s,;"')\]}]*/g, '[redacted-path]')
  .replace(/\\\\[^\s,;"')\]}]+/g, '[redacted-path]')
  .replace(/(^|[\s(:="'\[])\/(?:Users|home|opt|var|tmp|private|etc|usr|Volumes|root|srv|mnt|media|app|workspace)(?:\/[^\s,;"')\]}]*)?/gi, '$1[redacted-path]')
  .replace(/(^|[\s(:="'\[])(?:\/[A-Za-z0-9._-]+){2,}\/?/g, '$1[redacted-path]')
  .replace(/\\+/g, ' ')
  .trim()
  .slice(0, maxLength)

const buildRigQaSummary = (report) => {
  if (!report || typeof report !== 'object' || Array.isArray(report)) return null
  if (!Array.isArray(report.gates) || report.gates.length === 0) return null
  const gates = report.gates
    .filter((gate) => gate && typeof gate === 'object' && !Array.isArray(gate))
    .slice(0, 24)
    .map((gate) => ({
      id: sanitizeQaText(typeof gate.id === 'string' || typeof gate.id === 'number' ? String(gate.id) : '', 64),
      ok: Boolean(gate.ok),
      detail: typeof gate.detail === 'string' ? sanitizeQaText(gate.detail, 160) : ''
    }))
  if (gates.length === 0) return null
  return {
    ok: Boolean(report.ok),
    passedCount: gates.filter((gate) => gate.ok).length,
    totalCount: gates.length,
    gates
  }
}

const buildRigSummary = (pack, { coreAvailable } = {}) => {
  const renderMode = pack?.manifest?.renderMode || 'sprite-atlas'
  if (renderMode === 'sprite-atlas') return null
  const model = pack?.manifest?.model || {}
  const rootPath = pack?.rootPath || ''

  const tryReadJson = (relPath) => {
    if (!rootPath || !relPath) return null
    try {
      const target = resolveSafePackFile(rootPath, relPath, 'model.asset')
      return readJsonFile(target)
    } catch {
      return null
    }
  }

  const qaSummary = buildRigQaSummary(tryReadJson('qa/report.json'))
  const withQaSummary = (summary) => (qaSummary ? { ...summary, qaSummary } : summary)

  if (renderMode === 'live2d-open' || (renderMode === 'skeleton-spine' && (model.format || 'openpet-rig-v1') === 'openpet-rig-v1')) {
    const rig = tryReadJson(model.entry)
    return withQaSummary({
      partCount: Array.isArray(rig?.parts) ? rig.parts.length : 0,
      boneCount: Array.isArray(rig?.bones) ? rig.bones.length : 0,
      ikCount: Array.isArray(rig?.ikConstraints) ? rig.ikConstraints.length : 0,
      animationCount: rig?.animations && typeof rig.animations === 'object'
        ? Object.keys(rig.animations).length
        : (Array.isArray(pack?.manifest?.actions) ? pack.manifest.actions.length : 0),
      requiresCubismCore: false,
      ...extractOpenRigInspectorSummary(rig)
    })
  }

  if (renderMode === 'skeleton-spine' && model.format === 'spine-json') {
    const skel = tryReadJson(model.entry)
    let atlasText = ''
    if (rootPath && model.atlas) {
      try {
        atlasText = fs.readFileSync(resolveSafePackFile(rootPath, model.atlas, 'model.atlas'), 'utf-8')
      } catch {
        atlasText = ''
      }
    }
    if (skel && atlasText) {
      try {
        const atlasDir = path.posix.dirname(String(model.atlas || '').replace(/\\/g, '/'))
        const imported = importSpineToOpenRig({
          skeletonJson: skel,
          atlasText,
          atlasDirRelative: atlasDir === '.' ? '' : atlasDir
        })
        return withQaSummary({
          partCount: imported.rig.parts.length,
          boneCount: imported.rig.bones.length,
          ikCount: imported.rig.ikConstraints.length,
          animationCount: Object.keys(imported.rig.animations || {}).length,
          requiresCubismCore: false,
          interopReport: imported.interopReport,
          ...extractOpenRigInspectorSummary(imported.rig)
        })
      } catch {
        // Fallback to raw skeleton counts below when Spine conversion encounters malformed input
      }
    }
    return withQaSummary({
      partCount: Array.isArray(skel?.slots) ? skel.slots.length : 0,
      boneCount: Array.isArray(skel?.bones) ? skel.bones.length : 0,
      ikCount: Array.isArray(skel?.ik) ? skel.ik.length : 0,
      animationCount: skel?.animations && typeof skel.animations === 'object'
        ? Object.keys(skel.animations).length
        : (Array.isArray(pack?.manifest?.actions) ? pack.manifest.actions.length : 0),
      requiresCubismCore: false
    })
  }

  if (renderMode === 'live2d-cubism') {
    const model3 = tryReadJson(model.modelJson)
    const refs = model3?.FileReferences && typeof model3.FileReferences === 'object' ? model3.FileReferences : {}
    const motionsObj = refs.Motions && typeof refs.Motions === 'object' && !Array.isArray(refs.Motions) ? refs.Motions : {}
    const motionCount = Object.values(motionsObj).reduce((sum, items) => (
      sum + (Array.isArray(items) ? items.length : (items ? 1 : 0))
    ), 0)
    const motionGroups = Object.keys(motionsObj).map((key) => String(key || '').trim()).filter(Boolean).slice(0, 32)
    const rawExpressions = Array.isArray(refs.Expressions) ? refs.Expressions : []
    const expressions = rawExpressions
      .map((item) => (typeof item?.Name === 'string' ? item.Name.trim() : ''))
      .filter(Boolean)
      .slice(0, 32)
    const expressionCount = rawExpressions.length
    const hitAreaCount = Array.isArray(model3?.HitAreas)
      ? model3.HitAreas.length
      : (Array.isArray(model?.hitAreas) ? model.hitAreas.length : 0)
    const hasPhysics = typeof refs.Physics === 'string' && refs.Physics.trim().length > 0
    const hasPose = typeof refs.Pose === 'string' && refs.Pose.trim().length > 0
    const displayInfoRel = typeof refs.DisplayInfo === 'string' ? refs.DisplayInfo.trim() : ''
    const hasDisplayInfo = displayInfoRel.length > 0
    const userDataRel = typeof refs.UserData === 'string' ? refs.UserData.trim() : ''
    const hasUserData = userDataRel.length > 0
    const modelBaseDir = path.dirname(String(model.modelJson || ''))
    const joinModelRel = (rel) => {
      const normalized = String(rel || '').replace(/\\/g, '/').trim()
      if (!normalized) return ''
      return modelBaseDir && modelBaseDir !== '.'
        ? path.posix.join(modelBaseDir.replace(/\\/g, '/'), normalized)
        : normalized
    }
    const displayInfo = hasDisplayInfo ? tryReadJson(joinModelRel(displayInfoRel)) : null
    const userDataJson = hasUserData ? tryReadJson(joinModelRel(userDataRel)) : null
    const userDataCount = Array.isArray(userDataJson?.UserData) ? userDataJson.UserData.length : 0
    const parameterCount = Array.isArray(displayInfo?.Parameters) ? displayInfo.Parameters.length : 0
    const partLabelById = {}
    if (Array.isArray(displayInfo?.Parts)) {
      for (const item of displayInfo.Parts) {
        const pid = typeof item?.Id === 'string' ? item.Id.trim() : ''
        if (!pid || FORBIDDEN_SUMMARY_KEYS.has(pid)) continue
        const safeName = sanitizeQaText(typeof item?.Name === 'string' && item.Name.trim() ? item.Name : pid, 64)
        if (safeName) partLabelById[pid] = safeName
      }
    }
    const paramGroupLabelById = {}
    if (Array.isArray(displayInfo?.ParameterGroups)) {
      for (const grp of displayInfo.ParameterGroups) {
        const gid = typeof grp?.Id === 'string' ? grp.Id.trim() : ''
        if (!gid || FORBIDDEN_SUMMARY_KEYS.has(gid)) continue
        const gLabel = sanitizeQaText(typeof grp?.Name === 'string' && grp.Name.trim() ? grp.Name : gid, 64)
        if (gLabel) paramGroupLabelById[gid] = gLabel
      }
    }
    const parameters = Array.isArray(displayInfo?.Parameters)
      ? displayInfo.Parameters
        .filter((item) => item && typeof item === 'object' && typeof item.Id === 'string' && item.Id.trim() && !FORBIDDEN_SUMMARY_KEYS.has(item.Id.trim()))
        .slice(0, 64)
        .map((item) => {
          const id = sanitizeQaText(item.Id, 64)
          const label = sanitizeQaText(typeof item.Name === 'string' && item.Name.trim() ? item.Name : item.Id, 64)
          const rawGid = typeof item.GroupId === 'string' ? item.GroupId.trim() : ''
          const groupId = rawGid && !FORBIDDEN_SUMMARY_KEYS.has(rawGid) ? sanitizeQaText(rawGid, 64) : ''
          const groupLabel = groupId && Object.hasOwn(paramGroupLabelById, rawGid) ? paramGroupLabelById[rawGid] : ''
          return id ? { id, ...(label ? { label } : {}), ...(groupId ? { groupId } : {}), ...(groupLabel ? { groupLabel } : {}) } : null
        })
        .filter(Boolean)
      : []
    const poseRel = hasPose ? refs.Pose.trim() : ''
    const poseJson = poseRel ? tryReadJson(joinModelRel(poseRel)) : null
    const poseGroups = []
    if (Array.isArray(poseJson?.Groups)) {
      for (let gi = 0; gi < poseJson.Groups.length && poseGroups.length < 16; gi += 1) {
        const rawGroup = poseJson.Groups[gi]
        const items = Array.isArray(rawGroup)
          ? rawGroup
          : (Array.isArray(rawGroup?.Parts) ? rawGroup.Parts : [])
        const partIds = []
        const partLabels = {}
        for (const item of items) {
          const rawId = typeof item?.Id === 'string' ? item.Id.trim() : ''
          if (!rawId || FORBIDDEN_SUMMARY_KEYS.has(rawId) || partIds.length >= 16) continue
          const safeId = sanitizeQaText(rawId, 64)
          if (!safeId || partIds.includes(safeId)) continue
          partIds.push(safeId)
          if (Object.hasOwn(partLabelById, rawId)) partLabels[safeId] = partLabelById[rawId]
        }
        if (partIds.length >= 2) {
          poseGroups.push({
            id: `pose-group-${gi}`,
            label: `Pose ${gi + 1}`,
            partIds,
            ...(Object.keys(partLabels).length > 0 ? { partLabels } : {})
          })
        }
      }
    }
    const rawHitAreas = Array.isArray(model3?.HitAreas)
      ? model3.HitAreas
      : (Array.isArray(model?.hitAreas) ? model.hitAreas : [])
    const hitAreas = rawHitAreas
      .filter((area) => area && typeof area === 'object')
      .slice(0, 16)
      .map((area) => {
        const rawId = typeof (area.Name ?? area.name ?? area.Id ?? area.id) === 'string'
          ? String(area.Name ?? area.name ?? area.Id ?? area.id).trim()
          : ''
        if (!rawId || FORBIDDEN_SUMMARY_KEYS.has(rawId)) return null
        const id = sanitizeQaText(rawId, 64)
        return id ? { id, label: id } : null
      })
      .filter(Boolean)
    const parts = []
    if (Array.isArray(displayInfo?.Parts)) {
      for (const item of displayInfo.Parts) {
        if (parts.length >= 48) break
        const rawPid = typeof item?.Id === 'string' ? item.Id.trim() : ''
        if (!rawPid || FORBIDDEN_SUMMARY_KEYS.has(rawPid)) continue
        const id = sanitizeQaText(rawPid, 64)
        const label = sanitizeQaText(typeof item?.Name === 'string' && item.Name.trim() ? item.Name : rawPid, 64)
        if (id && !parts.some((p) => p.id === id)) parts.push({ id, ...(label ? { label } : {}) })
      }
    }
    if (parts.length === 0 && poseGroups.length > 0) {
      for (const group of poseGroups) {
        for (const pid of group.partIds) {
          if (parts.length >= 48) break
          if (!parts.some((p) => p.id === pid)) {
            const label = group.partLabels?.[pid] || pid
            parts.push({ id: pid, label })
          }
        }
      }
    }
    const rawVersion = model3?.Version ?? model?.cubismVersion
    const cubismVersion = Number.isFinite(Number(rawVersion)) && Number(rawVersion) > 0 ? Number(rawVersion) : 0
    return withQaSummary({
      partCount: Array.isArray(refs.Textures) ? refs.Textures.length : 0,
      boneCount: 0,
      ikCount: 0,
      animationCount: motionCount || (Array.isArray(pack?.manifest?.actions) ? pack.manifest.actions.length : 0),
      requiresCubismCore: true,
      ...(coreAvailable !== undefined ? { coreAvailable: Boolean(coreAvailable) } : {}),
      ...(expressionCount > 0 ? { expressionCount } : {}),
      ...(expressions.length > 0 ? { expressions } : {}),
      ...(motionGroups.length > 0 ? { motionGroups } : {}),
      ...(parameterCount > 0 ? { parameterCount } : {}),
      ...(parameters.length > 0 ? { parameters } : {}),
      ...(hitAreaCount > 0 ? { hitAreaCount } : {}),
      ...(hitAreas.length > 0 ? { hitAreas } : {}),
      ...(poseGroups.length > 0 ? { poseGroups } : {}),
      ...(parts.length > 0 ? { parts } : {}),
      ...(hasPhysics ? { hasPhysics: true } : {}),
      ...(hasPose ? { hasPose: true } : {}),
      ...(hasDisplayInfo ? { hasDisplayInfo: true } : {}),
      ...(hasUserData ? { hasUserData: true } : {}),
      ...(userDataCount > 0 ? { userDataCount } : {}),
      ...(cubismVersion > 0 ? { cubismVersion } : {})
    })
  }

  return withQaSummary({
    partCount: 0,
    boneCount: 0,
    ikCount: 0,
    animationCount: Array.isArray(pack?.manifest?.actions) ? pack.manifest.actions.length : 0,
    requiresCubismCore: false
  })
}

const createPackSummary = (pack, { active = false, installedAt = '', updatedAt = '', coreAvailable } = {}) => {
  const previewAction = pickPreviewAction(pack.manifest.actions)
  const previewRelPath = previewAction?.sprite || pack.manifest.model?.preview || ''
  const provenance = {
    ...(pack.manifest.provenance || {}),
    ...(pack.metadata?.provenance || {})
  }
  const rigSummary = buildRigSummary(pack, { coreAvailable })
  return {
    id: pack.manifest.id,
    displayName: pack.manifest.displayName,
    version: pack.manifest.version,
    schemaVersion: pack.manifest.schemaVersion || 1,
    renderMode: pack.manifest.renderMode || 'sprite-atlas',
    ...(rigSummary ? { rigSummary } : {}),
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

const buildInspectedPackSummary = ({ pack, packageHash, sourcePackageHash = '', originalFormat, blockStatus, installedMetadata, coreAvailable }) => ({
  ...createPackSummary({
    ...pack,
    metadata: {
      packageHash,
      ...(sourcePackageHash ? { sourcePackageHash } : {}),
      provenance: { originalFormat }
    }
  }, { coreAvailable }),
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
  buildRigSummary,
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
