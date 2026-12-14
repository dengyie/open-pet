const fs = require('fs')
const path = require('path')
const os = require('os')
const { isDeepStrictEqual } = require('util')
const zipArchiveUtils = require('./zip-archive-utils')
const { renameWithWindowsRetrySync } = require('./json-file-utils')
const { redactLive2dCoreStatus } = require('./live2d-core-settings')
const { getLegacyPetAnimations, loadPetPackFromDirectory } = require('../pet/pet-pack/loader')
const {
  BUILT_IN_PACK_ID,
  isSafePackId,
  ensureDirectory,
  getFileHash,
  readJsonFile,
  writeJsonFile,
  getDirectoryPackageHash,
  extractZipToTemp,
  findPetPackRoot,
  normalizePetPackSettings,
  createSelectionId,
  createBuiltInPack,
  listBundledPackRoots,
  assertNoSymlinks,
  invalidPack,
  validatePackFiles,
  validatePackSprites,
  createPackSummary,
  removeImportDirectory,
  makeStagedPackWritable,
  writePackManifest,
  cloneCreatorPackManifestView,
  validateCreatorPackManifestMutation,
  buildCreatorManifestUpdatePayload,
  buildInspectedPackSummary,
  buildUpdatedPetJsonManifest,
  isProtectedPackTarget
} = require('./pet-pack/pack-validation')

const DEFAULT_BUNDLED_PACKS_DIR = path.join(__dirname, '..', '..', '..', '..', 'assets', 'pet-packs')
const PET_PACK_SELECTION_TTL_MS = 10 * 60 * 1000

const createPetPackService = ({
  settingsService,
  userPacksDir,
  projectRoot = path.join(__dirname, '..', '..', '..', '..'),
  resolveLegacyRootPath = () => projectRoot,
  bundledPacksDir = DEFAULT_BUNDLED_PACKS_DIR,
  loadLegacyAnimations = getLegacyPetAnimations,
  now = () => new Date(),
  nowMs = () => Date.now(),
  getPetPackBlockStatus = () => ({ blocked: false, reasons: [] }),
  hasCubismCore,
  zipLimits = {},
  inspectArchive = zipArchiveUtils.inspectZipArchive,
  extractArchive = zipArchiveUtils.extractZipArchive
}) => {
  if (!settingsService) throw new Error('settingsService is required')
  if (!userPacksDir) throw new Error('userPacksDir is required')

  let pendingSelection = null
  const limits = { ...zipArchiveUtils.DEFAULT_ZIP_LIMITS, ...zipLimits }

  const isCubismCoreAvailable = () => (
    typeof hasCubismCore === 'function'
      ? Boolean(hasCubismCore())
      : redactLive2dCoreStatus(settingsService.get()).configured
  )

  const getSettings = () => normalizePetPackSettings(settingsService.get().petPacks)
  const getActivePackId = () => getSettings().activePackId

  const savePetPackSettings = (petPacks) => {
    const settings = settingsService.get()
    settingsService.save({ ...settings, petPacks })
    return getSettings()
  }

  const getBuiltInPack = () => createBuiltInPack({
    projectRoot: resolveLegacyRootPath() || projectRoot,
    loadLegacyAnimations
  })

  const resetActivePackToBuiltIn = () => {
    const current = getSettings()
    if (current.activePackId === BUILT_IN_PACK_ID) return current
    return savePetPackSettings({ ...current, activePackId: BUILT_IN_PACK_ID })
  }

  const listBundledPacks = () => listBundledPackRoots(bundledPacksDir).map((packRoot) => {
    const pack = loadPetPackFromDirectory(packRoot)
    validatePackFiles(pack)
    return {
      ...pack,
      source: { type: 'built-in', path: packRoot }
    }
  })

  const getBundledPack = (packId) => listBundledPacks().find((pack) => pack.manifest.id === packId) || null

  const getBundledPackPolicyInput = (packId) => {
    const pack = getBundledPack(packId)
    return pack ? { id: packId, packageHash: getDirectoryPackageHash(pack.rootPath) } : null
  }

  const isBuiltInPackId = (packId) => packId === BUILT_IN_PACK_ID || Boolean(getBundledPack(packId))

  const assertInstallablePackId = (packId) => {
    if (!isSafePackId(packId)) throw new Error('Pet pack id is invalid')
    if (isBuiltInPackId(packId)) throw invalidPack(`Pet pack id is reserved for a built-in pack: ${packId}`)
  }

  const getPolicyStatus = ({ id, sha256, sourceSha256, packageHash } = {}) =>
    getPetPackBlockStatus({ id, sha256, sourceSha256, packageHash }) || { blocked: false, reasons: [] }

  const assertPackAllowed = ({ id, sha256, sourceSha256, packageHash } = {}) => {
    const status = getPolicyStatus({ id, sha256, sourceSha256, packageHash })
    if (status.blocked) throw new Error(`Pet pack is blocked: ${status.reasons.join(', ')}`)
    return status
  }

  const loadInstalledPack = (packId, { checkCompleteness = true } = {}) => {
    const metadata = getSettings().installed[packId]
    if (!metadata) throw new Error(`Pet pack is not installed: ${packId}`)
    const pack = loadPetPackFromDirectory(path.join(userPacksDir, packId))
    if (pack.manifest.id !== packId) throw new Error(`Installed pet pack id mismatch: ${packId}`)
    validatePackFiles(pack, { checkCompleteness })
    return {
      ...pack,
      source: { type: 'user-installed', path: pack.rootPath },
      metadata
    }
  }

  const getActivePetPack = () => {
    const petPackSettings = getSettings()
    const activeBundledPack = petPackSettings.activePackId === BUILT_IN_PACK_ID ? null : getBundledPack(petPackSettings.activePackId)
    if (activeBundledPack) {
      assertPackAllowed({ id: activeBundledPack.manifest.id, packageHash: getDirectoryPackageHash(activeBundledPack.rootPath) })
      return activeBundledPack
    }

    if (petPackSettings.activePackId && petPackSettings.activePackId !== BUILT_IN_PACK_ID) {
      try {
        const metadata = petPackSettings.installed[petPackSettings.activePackId]
        assertPackAllowed({ id: petPackSettings.activePackId, packageHash: metadata?.packageHash || '', sourceSha256: metadata?.sourcePackageHash || '' })
        return loadInstalledPack(petPackSettings.activePackId)
      } catch (error) {
        console.error('Failed to load active pet pack:', error.message)
        resetActivePackToBuiltIn()
      }
    }
    return getBuiltInPack()
  }

  const listPacks = () => {
    let petPackSettings = getSettings()
    if (petPackSettings.activePackId && petPackSettings.activePackId !== BUILT_IN_PACK_ID && !getBundledPack(petPackSettings.activePackId)) {
      try {
        const metadata = petPackSettings.installed[petPackSettings.activePackId]
        assertPackAllowed({ id: petPackSettings.activePackId, packageHash: metadata?.packageHash || '', sourceSha256: metadata?.sourcePackageHash || '' })
        loadInstalledPack(petPackSettings.activePackId)
      } catch (error) {
        console.error('Failed to load active pet pack:', error.message)
        petPackSettings = resetActivePackToBuiltIn()
      }
    }
    const coreAvailable = isCubismCoreAvailable()
    const builtInPack = getBuiltInPack()
    const packs = [{
      ...createPackSummary(builtInPack, { active: petPackSettings.activePackId === BUILT_IN_PACK_ID, coreAvailable }),
      blockStatus: getPolicyStatus({ id: BUILT_IN_PACK_ID })
    }]

    for (const bundledPack of listBundledPacks()) {
      packs.push({
        ...createPackSummary(bundledPack, { active: petPackSettings.activePackId === bundledPack.manifest.id, coreAvailable }),
        blockStatus: getPolicyStatus({ id: bundledPack.manifest.id, packageHash: getDirectoryPackageHash(bundledPack.rootPath) })
      })
    }

    for (const [packId, metadata] of Object.entries(petPackSettings.installed)) {
      const conflictsWithBuiltIn = packs.some((pack) => pack.source === 'built-in' && pack.id === packId)
      try {
        if (conflictsWithBuiltIn) throw new Error(`Installed copy conflicts with the built-in pet pack ID: ${packId}`)
        const pack = loadInstalledPack(packId)
        packs.push({
          ...createPackSummary(pack, {
            active: petPackSettings.activePackId === packId,
            installedAt: metadata.installedAt,
            updatedAt: metadata.updatedAt,
            coreAvailable
          }),
          blockStatus: getPolicyStatus({ id: packId, packageHash: metadata.packageHash, sourceSha256: metadata.sourcePackageHash })
        })
      } catch (error) {
        packs.push({
          id: packId,
          displayName: metadata.displayName || packId,
          version: metadata.version || 'unknown',
          source: 'user-installed',
          rootPath: path.join(userPacksDir, packId),
          active: !conflictsWithBuiltIn && petPackSettings.activePackId === packId,
          installedAt: metadata.installedAt || '',
          updatedAt: metadata.updatedAt || '',
          actionCount: 0,
          defaultAction: '',
          clickAction: '',
          previewSprite: '',
          valid: false,
          blockStatus: getPolicyStatus({ id: packId, packageHash: metadata.packageHash, sourceSha256: metadata.sourcePackageHash }),
          error: error.message || 'Failed to load pet pack'
        })
      }
    }

    return { activePackId: petPackSettings.activePackId, packs }
  }

  const cleanupPendingSelection = () => {
    const cleanupPath = pendingSelection?.cleanupPath
    pendingSelection = null
    if (cleanupPath) removeImportDirectory(cleanupPath)
  }

  const appendInspectionMetadata = (result, packSummary) => {
    result.schemaVersion = packSummary.schemaVersion || 1
    result.renderMode = packSummary.renderMode || 'sprite-atlas'
    result.rigSummary = packSummary.rigSummary || null
    if (!Array.isArray(result.warnings)) result.warnings = []
    if (packSummary.rigSummary?.requiresCubismCore && !packSummary.rigSummary.coreAvailable) {
      result.warnings.push('Live2D Cubism Core is not configured; install live2dcubismcore.min.js in Settings before running Cubism models.')
    }
  }

  const inspectPackDirectory = async (sourceDir) => {
    const selectionId = createSelectionId()
    const result = {
      selectionId,
      folderName: path.basename(sourceDir || ''),
      valid: false,
      errors: [],
      warnings: [],
      pack: null
    }

    try {
      cleanupPendingSelection()
      if (!sourceDir || !fs.existsSync(sourceDir) || !fs.statSync(sourceDir).isDirectory()) {
        throw new Error('Pet pack folder does not exist')
      }
      assertNoSymlinks(sourceDir)
      const packageHash = getDirectoryPackageHash(sourceDir)
      const pack = loadPetPackFromDirectory(sourceDir, { allowCommunityAutoDetect: true })
      assertInstallablePackId(pack.manifest.id)
      const blockStatus = assertPackAllowed({ id: pack.manifest.id, sha256: packageHash })
      await validatePackSprites(pack)
      result.valid = true
      result.pack = buildInspectedPackSummary({
        pack,
        packageHash,
        originalFormat: pack.source?.type || 'directory',
        blockStatus,
        installedMetadata: getSettings().installed[pack.manifest.id],
        coreAvailable: isCubismCoreAvailable()
      })
      appendInspectionMetadata(result, result.pack)
      pendingSelection = {
        id: selectionId,
        sourceDir: pack.rootPath || sourceDir,
        inspectedAt: nowMs(),
        packId: pack.manifest.id,
        sourceType: 'directory',
        cleanupPath: ''
      }
    } catch (error) {
      result.errors.push(error.message || 'Pet pack inspection failed')
      pendingSelection = null
    }

    return result
  }

  const inspectPackSource = async (sourcePath) => {
    const selectionId = createSelectionId()
    const result = {
      selectionId,
      folderName: path.basename(sourcePath || ''),
      valid: false,
      errors: [],
      warnings: [],
      pack: null
    }
    let cleanupPath = ''
    try {
      cleanupPendingSelection()
      if (!sourcePath || !fs.existsSync(sourcePath)) {
        throw new Error('Pet pack source does not exist')
      }
      let sourceDir = sourcePath
      let sourceType = 'directory'
      if (!fs.statSync(sourcePath).isDirectory()) {
        if (!fs.statSync(sourcePath).isFile() || !/\.zip$/i.test(sourcePath)) {
          throw new Error('Pet pack source must be a directory or zip package')
        }
        sourceDir = await extractZipToTemp(sourcePath, { limits, inspectArchive, extractArchive })
        cleanupPath = sourceDir
        sourceType = 'zip'
      }
      const petPackRoot = findPetPackRoot(sourceDir, { allowCommunityAutoDetect: true })
      assertNoSymlinks(petPackRoot)
      const packageHash = getDirectoryPackageHash(petPackRoot)
      const sourcePackageHash = sourceType === 'zip' ? getFileHash(sourcePath) : ''
      const pack = loadPetPackFromDirectory(petPackRoot, { allowCommunityAutoDetect: true })
      assertInstallablePackId(pack.manifest.id)
      const blockStatus = assertPackAllowed({ id: pack.manifest.id, sha256: packageHash, sourceSha256: sourcePackageHash })
      await validatePackSprites(pack)
      result.valid = true
      result.rootPath = petPackRoot
      result.pack = buildInspectedPackSummary({
        pack,
        packageHash,
        sourcePackageHash,
        originalFormat: sourceType === 'zip' ? 'openpet-pet-zip' : pack.source?.type || 'directory',
        blockStatus,
        installedMetadata: getSettings().installed[pack.manifest.id],
        coreAvailable: isCubismCoreAvailable()
      })
      appendInspectionMetadata(result, result.pack)
      cleanupPendingSelection()
      pendingSelection = {
        id: selectionId,
        sourceDir: petPackRoot,
        inspectedAt: nowMs(),
        packId: pack.manifest.id,
        sourceType,
        cleanupPath,
        sourcePackageHash
      }
    } catch (error) {
      if (cleanupPath) fs.rmSync(cleanupPath, { recursive: true, force: true })
      result.errors.push(error.message || 'Pet pack inspection failed')
      pendingSelection = null
    }
    return result
  }

  const getPendingSelection = (selectionId) => {
    if (!pendingSelection || pendingSelection.id !== selectionId) {
      throw new Error('Selected pet pack folder is no longer available')
    }
    if (nowMs() - pendingSelection.inspectedAt > PET_PACK_SELECTION_TTL_MS) {
      cleanupPendingSelection()
      throw new Error('Selected pet pack folder expired')
    }
    return pendingSelection
  }

  const clearPendingSelection = (selectionId) => {
    if (!selectionId || pendingSelection?.id === selectionId) cleanupPendingSelection()
    return { ok: true }
  }

  const importPack = async (selectionId, { packageHash = '', sourcePackageHash = '', expectedInstalledPackageHash } = {}) => {
    const selection = getPendingSelection(selectionId)
    assertNoSymlinks(selection.sourceDir)
    const pack = loadPetPackFromDirectory(selection.sourceDir, { allowCommunityAutoDetect: true })
    const packId = pack.manifest.id
    assertInstallablePackId(packId)
    ensureDirectory(userPacksDir)
    const targetParentRealPath = fs.realpathSync(userPacksDir)
    const targetDir = path.join(targetParentRealPath, packId)
    const sourceRealPath = fs.realpathSync(selection.sourceDir)
    const compareSource = process.platform === 'win32' ? sourceRealPath.toLowerCase() : sourceRealPath
    const compareTarget = process.platform === 'win32' ? targetDir.toLowerCase() : targetDir
    if (compareSource === compareTarget || compareSource.startsWith(`${compareTarget}${path.sep}`)) {
      throw new Error('Cannot import a pet pack from its install target')
    }

    const stagingRoot = fs.mkdtempSync(path.join(targetParentRealPath, '.import-'))
    const stagedDir = path.join(stagingRoot, 'pack')
    const backupDir = path.join(stagingRoot, 'previous')
    let backedUp = false
    let swapped = false
    let previousSettings
    let keepBackup = false
    try {
      fs.cpSync(selection.sourceDir, stagedDir, { recursive: true })
      assertNoSymlinks(stagedDir)
      makeStagedPackWritable(stagedDir)
      const stagedManifestPath = path.join(stagedDir, 'pet.json')
      if (pack.synthesizedManifest && !fs.existsSync(stagedManifestPath)) {
        writeJsonFile(stagedManifestPath, pack.manifest)
      }
      const stagedPack = loadPetPackFromDirectory(stagedDir)
      if (stagedPack.manifest.id !== packId) throw new Error('Pet pack id changed during import')
      await validatePackSprites(stagedPack)
      getPendingSelection(selectionId)
      const contentPackageHash = packageHash || getDirectoryPackageHash(stagedDir)
      const downloadedPackageHash = sourcePackageHash || selection.sourcePackageHash || ''
      assertPackAllowed({ id: packId, packageHash: contentPackageHash, sourceSha256: downloadedPackageHash })

      const current = getSettings()
      const previousMetadata = current.installed[packId] || {}
      const installedDirectory = fs.lstatSync(targetDir, { throwIfNoEntry: false })
      if (expectedInstalledPackageHash !== undefined && (installedDirectory || previousMetadata.id) && (
        !expectedInstalledPackageHash ||
        previousMetadata.packageHash !== expectedInstalledPackageHash ||
        !installedDirectory?.isDirectory() ||
        getDirectoryPackageHash(targetDir) !== expectedInstalledPackageHash
      )) {
        throw Object.assign(new Error(`Pet pack "${packId}" is already installed; no pack was replaced`), {
          code: 'pet_pack_import_conflict'
        })
      }
      const timestamp = now().toISOString()
      const provenance = {
        ...(stagedPack.manifest.provenance || {}),
        originalFormat: selection.sourceType === 'zip' ? 'openpet-pet-zip' : stagedPack.source?.type || 'directory',
        importedAt: previousMetadata.provenance?.importedAt || previousMetadata.importedAt || timestamp
      }
      const installPath = path.join(userPacksDir, packId)
      const summary = createPackSummary({
        ...stagedPack,
        rootPath: installPath,
        source: { type: 'user-installed', path: installPath },
        metadata: { packageHash: contentPackageHash, sourcePackageHash: downloadedPackageHash, provenance }
      }, { coreAvailable: isCubismCoreAvailable() })
      if (installedDirectory) {
        renameWithWindowsRetrySync(targetDir, backupDir, { maxRetries: 6 })
        backedUp = true
      }
      renameWithWindowsRetrySync(stagedDir, targetDir, { maxRetries: 6 })
      swapped = true
      previousSettings = current
      const nextSettings = savePetPackSettings({
        ...current,
        installed: {
          ...current.installed,
          [packId]: {
            id: packId,
            displayName: stagedPack.manifest.displayName,
            version: stagedPack.manifest.version,
            packageHash: contentPackageHash,
            sourcePackageHash: downloadedPackageHash,
            provenance,
            installedAt: previousMetadata.installedAt || timestamp,
            updatedAt: timestamp
          }
        }
      })
      cleanupPendingSelection()
      return { pack: summary, petPacks: nextSettings }
    } catch (error) {
      try {
        if (swapped) renameWithWindowsRetrySync(targetDir, stagedDir, { maxRetries: 6 })
        if (backedUp) {
          renameWithWindowsRetrySync(backupDir, targetDir, { maxRetries: 6 })
          backedUp = false
        }
        if (previousSettings && !isDeepStrictEqual(getSettings(), previousSettings)) {
          savePetPackSettings(previousSettings)
        }
      } catch (rollbackError) {
        keepBackup = backedUp
        const recoveryPath = keepBackup ? `; previous pack preserved at ${backupDir}` : ''
        throw new AggregateError([error, rollbackError], `Pet pack import failed: ${error.message}; rollback failed: ${rollbackError.message}${recoveryPath}`)
      }
      throw error
    } finally {
      if (!keepBackup) removeImportDirectory(stagingRoot)
    }
  }

  const exportPack = async (packId, outputDir) => {
    if (!isSafePackId(packId)) throw new Error('Pet pack id is invalid')
    if (isBuiltInPackId(packId)) throw new Error('Cannot export the built-in pet pack')
    if (!outputDir) throw new Error('Pet pack export output directory is required')
    const pack = loadInstalledPack(packId)
    ensureDirectory(outputDir)
    const safeVersion = String(pack.manifest.version || '1.0.0').replace(/[^a-zA-Z0-9+._-]/g, '_')
    const fileName = `${pack.manifest.id}-${safeVersion}.openpet-pet.zip`
    const outputPath = path.join(outputDir, fileName)
    const exportRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-pet-pack-export-'))
    try {
      fs.cpSync(pack.rootPath, exportRoot, { recursive: true })
      writePackManifest(exportRoot, pack)
      await zipArchiveUtils.writeZipFromDirectory(exportRoot, outputPath)
    } finally {
      fs.rmSync(exportRoot, { recursive: true, force: true, maxRetries: 6, retryDelay: 40 })
    }
    return {
      packId,
      fileName,
      outputPath,
      sha256: getFileHash(outputPath),
      byteSize: fs.statSync(outputPath).size
    }
  }

  const updateActivePetPackManifest = (nextManifest = {}) => {
    const current = getSettings()
    const activePackId = current.activePackId
    if (!activePackId) throw new Error('No active pet pack is selected')
    if (isBuiltInPackId(activePackId)) {
      throw new Error('The built-in pet pack cannot be modified through pet-pack persistence')
    }
    const metadata = current.installed[activePackId]
    if (!metadata) throw new Error(`Pet pack is not installed: ${activePackId}`)
    const targetDir = path.join(userPacksDir, activePackId)
    if (!fs.existsSync(path.join(targetDir, 'pet.json'))) {
      throw new Error(`Pet pack manifest is missing: ${activePackId}`)
    }
    const currentManifest = loadPetPackFromDirectory(targetDir).manifest
    const manifestPath = path.join(targetDir, 'pet.json')
    const manifest = buildUpdatedPetJsonManifest(readJsonFile(manifestPath), currentManifest, nextManifest)
    writeJsonFile(manifestPath, manifest)
    return loadPetPackFromDirectory(targetDir).manifest
  }

  const assertCreatorEditableActivePack = () => {
    const pack = getActivePetPack()
    if (pack.source?.type !== 'user-installed') {
      throw new Error('Creator pack manifest workflows require an active installed pet pack')
    }
    return pack
  }

  const getActiveCreatorPackManifest = () => cloneCreatorPackManifestView(assertCreatorEditableActivePack())

  const validateActiveCreatorPackManifestMutation = (mutation = {}) => {
    let pack = null
    try {
      pack = assertCreatorEditableActivePack()
    } catch (error) {
      return { ok: false, errors: [error.message], warnings: [], manifest: null }
    }
    return validateCreatorPackManifestMutation(pack, mutation)
  }

  const applyActiveCreatorPackManifestMutation = (mutation = {}) => {
    const validation = validateActiveCreatorPackManifestMutation(mutation)
    if (!validation.ok) {
      throw new Error(`Creator pack manifest mutation is invalid: ${validation.errors.join('; ')}`)
    }
    const current = getSettings()
    const activePackId = current.activePackId
    const targetDir = path.join(userPacksDir, activePackId)
    const manifestPath = path.join(targetDir, 'pet.json')
    const nextManifest = buildCreatorManifestUpdatePayload(readJsonFile(manifestPath), validation.manifest)
    writeJsonFile(manifestPath, nextManifest)
    return cloneCreatorPackManifestView(loadInstalledPack(activePackId))
  }

  const getPackManifest = (packId) => {
    if (!isSafePackId(packId)) throw new Error('Pet pack id is invalid')
    if (packId === BUILT_IN_PACK_ID) return structuredClone(getBuiltInPack().manifest)
    const bundledPack = getBundledPack(packId)
    if (bundledPack) {
      assertPackAllowed({ id: packId, packageHash: getDirectoryPackageHash(bundledPack.rootPath) })
      return structuredClone(bundledPack.manifest)
    }
    const metadata = getSettings().installed[packId]
    assertPackAllowed({ id: packId, packageHash: metadata?.packageHash || '', sourceSha256: metadata?.sourcePackageHash || '' })
    return structuredClone(loadInstalledPack(packId).manifest)
  }

  const setActivePack = async (packId) => {
    if (!isSafePackId(packId)) throw new Error('Pet pack id is invalid')
    const metadata = getSettings().installed[packId]
    const bundledPolicyInput = getBundledPackPolicyInput(packId)
    assertPackAllowed(bundledPolicyInput || { id: packId, packageHash: metadata?.packageHash || '', sourceSha256: metadata?.sourcePackageHash || '' })
    if (!bundledPolicyInput && packId !== BUILT_IN_PACK_ID) {
      await validatePackSprites(loadInstalledPack(packId, { checkCompleteness: false }))
    }
    const current = getSettings()
    const nextSettings = savePetPackSettings({ ...current, activePackId: packId })
    return { activePackId: nextSettings.activePackId, pack: createPackSummary(getActivePetPack(), { active: true, coreAvailable: isCubismCoreAvailable() }) }
  }

  const removePack = (packId) => {
    if (!isSafePackId(packId)) throw new Error('Pet pack id is invalid')
    const current = getSettings()
    const builtIn = isBuiltInPackId(packId)
    if (!Object.hasOwn(current.installed, packId)) {
      if (builtIn) throw new Error('Cannot remove the built-in pet pack')
      if (current.activePackId === packId) throw new Error('Cannot remove the active pet pack')
      throw new Error(`Pet pack is not installed: ${packId}`)
    }
    if (!builtIn && current.activePackId === packId) throw new Error('Cannot remove the active pet pack')
    if (fs.existsSync(userPacksDir)) {
      const targetDir = path.join(fs.realpathSync(userPacksDir), packId)
      const protectedRoots = [...listBundledPackRoots(bundledPacksDir), projectRoot]
      if (isProtectedPackTarget(targetDir, protectedRoots)) throw new Error('Cannot remove the built-in pet pack')
      fs.rmSync(targetDir, { recursive: true, force: true, maxRetries: 6, retryDelay: 40 })
    }
    const nextInstalled = { ...current.installed }
    delete nextInstalled[packId]
    const nextSettings = savePetPackSettings({ ...current, installed: nextInstalled })
    return { petPacks: nextSettings }
  }

  return {
    getActivePackId,
    getActivePetPack,
    getPackManifest,
    listPacks,
    inspectPackDirectory,
    inspectPackSource,
    clearPendingSelection,
    importPack,
    exportPack,
    updateActivePetPackManifest,
    getActiveCreatorPackManifest,
    validateActiveCreatorPackManifestMutation,
    applyActiveCreatorPackManifestMutation,
    setActivePack,
    removePack
  }
}

module.exports = {
  BUILT_IN_PACK_ID,
  createPetPackService,
  isSafePackId,
  normalizePetPackSettings
}
