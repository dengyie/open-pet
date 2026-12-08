const fs = require('fs')
const path = require('path')
const { isPathInside } = require('./json-file-utils')

const MAX_PLUGIN_ASSET_IMPORT_FRAMES = 240
const MAX_PLUGIN_ASSET_IMPORT_FRAME_PIXELS = 1024 * 1024
const MAX_PLUGIN_ASSET_IMPORT_TOTAL_PIXELS = 48 * 1000 * 1000
const MAX_PLUGIN_ASSET_IMPORT_BYTES = 50 * 1024 * 1024

const getDirectoryByteSize = (folderPath) => {
  let totalBytes = 0
  for (const entry of fs.readdirSync(folderPath, { withFileTypes: true })) {
    const entryPath = path.join(folderPath, entry.name)
    const stat = fs.lstatSync(entryPath)
    if (stat.isDirectory() && !stat.isSymbolicLink()) {
      totalBytes += getDirectoryByteSize(entryPath)
    } else {
      totalBytes += stat.size
    }
  }
  return totalBytes
}

const assertDirectoryHasNoSymlinks = (folderPath) => {
  for (const entry of fs.readdirSync(folderPath, { withFileTypes: true })) {
    const entryPath = path.join(folderPath, entry.name)
    const stat = fs.lstatSync(entryPath)
    if (stat.isSymbolicLink()) {
      throw new Error('Plugin asset folder must not contain symlinks')
    }
    if (stat.isDirectory()) assertDirectoryHasNoSymlinks(entryPath)
  }
}

/**
 * Validate inspected creator frame metrics and directory byte size against import limits.
 * @param {Record<string, any>} [inspection]
 * @param {string} [sourceDir]
 */
const assertCreatorAssetImportWithinLimits = (inspection = {}, sourceDir = '') => {
  if (!inspection.valid) throw new Error((inspection.errors || []).join('; ') || 'Frame folder is invalid')
  const frameCount = Number(inspection.frameCount) || 0
  const maxWidth = Number(inspection.maxWidth) || 0
  const maxHeight = Number(inspection.maxHeight) || 0
  const framePixels = maxWidth * maxHeight
  const totalPixels = framePixels * frameCount
  const totalBytes = sourceDir ? getDirectoryByteSize(sourceDir) : 0

  if (frameCount > MAX_PLUGIN_ASSET_IMPORT_FRAMES) {
    throw new Error(`Frame folder has too many frames: ${frameCount}/${MAX_PLUGIN_ASSET_IMPORT_FRAMES}`)
  }
  if (framePixels > MAX_PLUGIN_ASSET_IMPORT_FRAME_PIXELS) {
    throw new Error(`Frame dimensions are too large: ${maxWidth}x${maxHeight}`)
  }
  if (totalPixels > MAX_PLUGIN_ASSET_IMPORT_TOTAL_PIXELS) {
    throw new Error(`Frame folder is too large to import: ${totalPixels} pixels`)
  }
  if (totalBytes > MAX_PLUGIN_ASSET_IMPORT_BYTES) {
    throw new Error(`Frame folder is too large to import: ${totalBytes} bytes`)
  }
}

const ensurePluginCreatorDirs = (manifest) => {
  const baseDir = path.join(path.dirname(manifest.basePath || process.cwd()), '.openpet', manifest.id)
  const dataDir = path.join(baseDir, 'data')
  const cacheDir = path.join(baseDir, 'cache')
  const logDir = path.join(baseDir, 'logs')
  fs.mkdirSync(dataDir, { recursive: true })
  fs.mkdirSync(cacheDir, { recursive: true })
  fs.mkdirSync(logDir, { recursive: true })
  return { dataDir, cacheDir, logDir }
}

const normalizeSafePluginRelativePath = (relativePath, { requiredMessage, unsafeMessage }) => {
  if (typeof relativePath !== 'string' || !relativePath.trim()) {
    throw new Error(requiredMessage)
  }
  const normalized = relativePath.replace(/\\/g, '/')
  if (
    normalized.startsWith('/') ||
    /^[a-zA-Z]:\//.test(normalized) ||
    normalized.includes('\0') ||
    normalized.split('/').includes('..')
  ) {
    throw new Error(unsafeMessage)
  }
  return normalized
}

const resolveContainmentTargetPath = (rootDir, normalizedRelativePath, {
  outsideMessage,
  missingMessage
}) => {
  const basePath = path.resolve(rootDir)
  const targetPath = path.resolve(basePath, normalizedRelativePath)
  if (!isPathInside(basePath, targetPath)) {
    throw new Error(outsideMessage)
  }
  if (!fs.existsSync(targetPath)) throw new Error(missingMessage)
  const realTargetPath = fs.realpathSync(targetPath)
  const realBasePath = fs.realpathSync(basePath)
  if (!isPathInside(realBasePath, realTargetPath)) {
    throw new Error(outsideMessage)
  }
  return realTargetPath
}

const resolvePluginAssetPath = (manifest, relativePath) => {
  if (!manifest.basePath) throw new Error('Plugin assets require a local plugin directory')
  const normalized = normalizeSafePluginRelativePath(relativePath, {
    requiredMessage: 'Plugin asset relativePath is required',
    unsafeMessage: 'Plugin asset path must be a safe relative path'
  })
  const realTargetPath = resolveContainmentTargetPath(manifest.basePath, normalized, {
    outsideMessage: 'Plugin asset path must stay inside the plugin directory',
    missingMessage: 'Plugin asset path does not exist'
  })
  if (!fs.statSync(realTargetPath).isDirectory()) throw new Error('Plugin asset path must be a folder')
  assertDirectoryHasNoSymlinks(realTargetPath)
  return realTargetPath
}

const resolvePluginDataPath = (manifest, relativePath) => {
  const normalized = normalizeSafePluginRelativePath(relativePath, {
    requiredMessage: 'Plugin data relative path is required',
    unsafeMessage: 'Plugin data path must be a safe relative path'
  })
  const { dataDir } = ensurePluginCreatorDirs(manifest)
  const realTargetPath = resolveContainmentTargetPath(dataDir, normalized, {
    outsideMessage: 'Plugin data path must stay inside plugin data directory',
    missingMessage: 'Plugin data path does not exist'
  })
  if (fs.statSync(realTargetPath).isDirectory()) assertDirectoryHasNoSymlinks(realTargetPath)
  return realTargetPath
}

const resolvePickedAssetPath = (sourceDir) => {
  if (typeof sourceDir !== 'string' || !sourceDir.trim()) {
    throw new Error('Selected frame folder is required')
  }
  const targetPath = path.resolve(sourceDir)
  if (!fs.existsSync(targetPath)) throw new Error('Selected frame folder does not exist')
  if (fs.lstatSync(targetPath).isSymbolicLink()) throw new Error('Selected frame folder must not be a symlink')
  const realTargetPath = fs.realpathSync(targetPath)
  if (!fs.statSync(realTargetPath).isDirectory()) throw new Error('Selected frame folder must be a folder')
  assertDirectoryHasNoSymlinks(realTargetPath)
  return realTargetPath
}

const createCreatorReferenceContractError = (code, message) => {
  const error = new Error(message)
  error.code = code
  return error
}

const assertExactlyOneCreatorModelReferenceImage = (referenceImages) => {
  if (!Array.isArray(referenceImages) || referenceImages.length === 0) {
    throw createCreatorReferenceContractError(
      'reference_image_required',
      'Image generation requires exactly one reference image'
    )
  }
  if (referenceImages.length !== 1) {
    throw createCreatorReferenceContractError(
      'reference_image_count_invalid',
      'Image generation requires exactly one reference image; compose multiple sources into one local reference image'
    )
  }
}

const sanitizeCreatorModelReferenceImages = (manifest, referenceImages = [], { allowEmpty = false } = {}) => {
  if (allowEmpty && (referenceImages == null || (Array.isArray(referenceImages) && referenceImages.length === 0))) {
    return []
  }
  assertExactlyOneCreatorModelReferenceImage(referenceImages)
  return referenceImages.map((referenceImage) => {
    if (!referenceImage || typeof referenceImage !== 'object') {
      throw createCreatorReferenceContractError(
        'reference_image_invalid',
        'Creator model reference image must be an object'
      )
    }
    const relativePath = String(referenceImage.relativePath || '').trim()
    if (!relativePath) {
      throw createCreatorReferenceContractError(
        'reference_image_invalid',
        'Creator model reference image relativePath is required'
      )
    }
    const resolvedPath = resolvePluginDataPath(manifest, relativePath)
    const sanitized = {
      path: resolvedPath,
      relativePath: relativePath.replace(/\\/g, '/')
    }
    const metadataRelativePath = typeof referenceImage.metadataRelativePath === 'string'
      ? referenceImage.metadataRelativePath.trim()
      : ''
    if (metadataRelativePath) {
      resolvePluginDataPath(manifest, metadataRelativePath)
      sanitized.metadataRelativePath = metadataRelativePath.replace(/\\/g, '/')
    }
    if (typeof referenceImage.fileName === 'string' && referenceImage.fileName.trim()) {
      sanitized.fileName = referenceImage.fileName.trim()
    }
    if (typeof referenceImage.sha256 === 'string' && referenceImage.sha256.trim()) {
      sanitized.sha256 = referenceImage.sha256.trim()
    }
    if (typeof referenceImage.role === 'string' && referenceImage.role.trim()) {
      sanitized.role = referenceImage.role.trim()
    }
    return sanitized
  })
}

const normalizeCreatorImageTraceContext = ({ runId, traceContext = {} } = {}) => {
  const normalizedRunId = String(runId || '').trim()
  const safeTraceId = (value) => {
    const normalized = String(value || '').trim()
    return /^[A-Za-z0-9][A-Za-z0-9:_-]{0,127}$/.test(normalized) ? normalized : ''
  }
  return Object.fromEntries([
    ['runId', safeTraceId(normalizedRunId)],
    ['actionId', safeTraceId(traceContext?.actionId)],
    ['stage', safeTraceId(traceContext?.stage)],
    ['candidateId', safeTraceId(traceContext?.candidateId)]
  ].filter(([, value]) => value))
}

/**
 * Create creator asset inspection and frame-import helpers bound to host services.
 */
const createCreatorAssetImportSupport = ({
  actionImportService,
  actionService,
  selectCreatorAssetFrameFolder,
  appendLog
}) => {
  const selectCreatorAssetSourceDir = async () => {
    const selected = await selectCreatorAssetFrameFolder()
    if (selected?.canceled || !selected?.sourceDir) return { canceled: true }
    return { canceled: false, sourceDir: resolvePickedAssetPath(selected.sourceDir) }
  }

  const resolveDeclaredAssetSourceDir = (manifest, payload = {}) => {
    const sourceDir = payload.dataRelativePath
      ? resolvePluginDataPath(manifest, payload.dataRelativePath)
      : resolvePluginAssetPath(manifest, payload.relativePath)
    assertDirectoryHasNoSymlinks(sourceDir)
    return sourceDir
  }

  const performValidatedFrameImport = async ({
    sourceDir,
    payload = {},
    bridgeState,
    includeLoop = false,
    reloadActions = false
  }) => {
    const actionId = String(payload.actionId || '')
    const label = payload.label == null || payload.label === '' ? undefined : String(payload.label)
    const preflight = await actionImportService.inspectActionFrames({ sourceDir, actionId })
    assertCreatorAssetImportWithinLimits(preflight.inspection, sourceDir)
    if (includeLoop && payload.loop !== undefined && typeof payload.loop !== 'boolean') {
      throw new Error('Invalid action loop')
    }
    const result = await actionImportService.importActionFrames({
      sourceDir,
      actionId,
      label,
      ...(includeLoop ? { loop: payload.loop } : {})
    })
    if (reloadActions) actionService?.reload?.()
    const { importedAction, ...actions } = result
    if (importedAction?.id) bridgeState.importedActionIds.add(String(importedAction.id))
    return { actions, importedAction }
  }

  const inspectFrames = async ({ plugin, commandId, payload = {} }) => {
    if (!actionImportService?.inspectActionFrames) throw new Error('Creator asset inspection is not available')
    const sourceDir = resolveDeclaredAssetSourceDir(plugin.manifest, payload)
    appendLog({ pluginId: plugin.manifest.id, commandId, level: 'info', message: 'Bridge creator.assets inspect-frames invoked' })
    const result = await actionImportService.inspectActionFrames({
      sourceDir,
      actionId: payload.actionId
    })
    return { ok: true, result }
  }

  const importFrames = async ({ plugin, commandId, payload = {}, bridgeState }) => {
    if (!actionImportService?.inspectActionFrames || !actionImportService?.importActionFrames) {
      throw new Error('Creator asset import is not available')
    }
    const sourceDir = resolveDeclaredAssetSourceDir(plugin.manifest, payload)
    appendLog({ pluginId: plugin.manifest.id, commandId, level: 'info', message: 'Bridge creator.assets import-frames invoked' })
    const { actions, importedAction } = await performValidatedFrameImport({
      sourceDir,
      payload,
      bridgeState,
      includeLoop: true,
      reloadActions: true
    })
    return { ok: true, actions, importedAction }
  }

  const pickFramesInspect = async ({ plugin, commandId, payload = {} }) => {
    if (!actionImportService?.inspectActionFrames) throw new Error('Creator asset inspection is not available')
    const selected = await selectCreatorAssetSourceDir()
    if (selected.canceled) return { ok: true, canceled: true }
    appendLog({ pluginId: plugin.manifest.id, commandId, level: 'info', message: 'Bridge creator.assets pick-frames inspect invoked' })
    const result = await actionImportService.inspectActionFrames({
      sourceDir: selected.sourceDir,
      actionId: payload.actionId
    })
    return { ok: true, canceled: false, result }
  }

  const pickFramesImport = async ({ plugin, commandId, payload = {}, bridgeState }) => {
    if (!actionImportService?.inspectActionFrames || !actionImportService?.importActionFrames) {
      throw new Error('Creator asset import is not available')
    }
    const selected = await selectCreatorAssetSourceDir()
    if (selected.canceled) return { ok: true, canceled: true }
    appendLog({ pluginId: plugin.manifest.id, commandId, level: 'info', message: 'Bridge creator.assets pick-frames import invoked' })
    const { actions, importedAction } = await performValidatedFrameImport({
      sourceDir: selected.sourceDir,
      payload,
      bridgeState
    })
    return { ok: true, canceled: false, actions, importedAction }
  }

  return {
    selectCreatorAssetSourceDir,
    inspectFrames,
    importFrames,
    pickFramesInspect,
    pickFramesImport
  }
}

module.exports = {
  MAX_PLUGIN_ASSET_IMPORT_FRAMES,
  MAX_PLUGIN_ASSET_IMPORT_FRAME_PIXELS,
  MAX_PLUGIN_ASSET_IMPORT_TOTAL_PIXELS,
  MAX_PLUGIN_ASSET_IMPORT_BYTES,
  getDirectoryByteSize,
  assertDirectoryHasNoSymlinks,
  assertCreatorAssetImportWithinLimits,
  ensurePluginCreatorDirs,
  resolvePluginAssetPath,
  resolvePluginDataPath,
  resolvePickedAssetPath,
  createCreatorReferenceContractError,
  assertExactlyOneCreatorModelReferenceImage,
  sanitizeCreatorModelReferenceImages,
  normalizeCreatorImageTraceContext,
  createCreatorAssetImportSupport
}
