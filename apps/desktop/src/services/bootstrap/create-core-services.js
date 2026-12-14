const fs = require('fs')
const path = require('path')
const { safeStorage } = require('electron')
const { createAiSidecarProxy } = require('../ai-sidecar-proxy')
const { createPetIntentDispatcher } = require('../pet-service')
const { createCompanionIntentBroker: createDefaultCompanionIntentBroker } = require('../companion-intent-broker-service')
const { SETTINGS_CHANGED } = require('../settings-service')
const { writeJsonAtomic } = require('../json-file-utils')
const { getLegacyPetAnimations } = require('../../pet/pet-pack/loader')

const isAsarOrPackagedPath = (app, targetPath) => Boolean(
  app?.isPackaged === true ||
  /(?:^|[\\/])[^\\/]+\.asar(?:$|[\\/])/i.test(String(targetPath || ''))
)

const isReadOnlyWriteError = (error) => (
  error?.code === 'ENOTDIR' ||
  error?.code === 'EROFS' ||
  error?.code === 'EACCES' ||
  error?.code === 'EPERM'
)

/**
 * Recursively copy a bundled directory without `fs.cpSync`, which fails with ENOENT on
 * Electron ASAR virtual directories in Node 24 / Electron 42.
 */
const copyDirectoryAsarSafe = (sourceDir, targetDir, { deferFileNames = [] } = {}) => {
  fs.mkdirSync(targetDir, { recursive: true })
  const deferred = new Set(deferFileNames)
  const entries = fs.readdirSync(sourceDir)
  const regularEntries = entries.filter((name) => !deferred.has(name))
  const deferredEntries = entries.filter((name) => deferred.has(name))
  for (const name of [...regularEntries, ...deferredEntries]) {
    const sourcePath = path.join(sourceDir, name)
    const targetPath = path.join(targetDir, name)
    const stat = fs.statSync(sourcePath)
    if (stat.isDirectory()) {
      copyDirectoryAsarSafe(sourcePath, targetPath)
    } else if (stat.isFile()) {
      fs.writeFileSync(targetPath, fs.readFileSync(sourcePath))
    }
  }
}

const createCoreServices = ({
  app,
  projectRoot,
  settingsRuntime,
  factories,
  screen,
  getBackend,
  fetchImpl,
  onAiSnapshot,
  onSystemCursorUnexpectedExit = () => {}
}) => {
  const {
    createEventBus,
    createSettingsService,
    createActionService,
    createPetPackService,
    createPetService,
    createCompanionIntentBroker = createDefaultCompanionIntentBroker,
    createCompanionAudioLeaseService,
    createSecretService,
    createImageGenerationModelService,
    createVideoGenerationModelService,
    createTriggerRuleRuntimeService,
    createCreatorReferenceService,
    createLocalHttpService,
    createActionImportService,
    createCursorAssetService,
    createSystemCursorService,
    createAppLogService,
    createPetMovementPolicy
  } = factories

  const { loadSettings, saveSettings, syncLoginItemSettings } = settingsRuntime
  const eventBus = createEventBus()
  const settingsService = createSettingsService({
    eventBus,
    loadSettings,
    saveSettings,
    syncSideEffects: (settings) => syncLoginItemSettings(settings.autoStart)
  })
  const companionAudioLeaseService = typeof createCompanionAudioLeaseService === 'function'
    ? createCompanionAudioLeaseService({ getSettings: () => settingsService.get() })
    : null

  const userDataDir = app.getPath('userData')
  const legacyOverlayRoot = path.join(userDataDir, 'legacy-cat')
  const legacyOverlayCatDir = path.join(legacyOverlayRoot, 'cat_anime')
  const bundledCatDir = path.join(projectRoot, 'cat_anime')
  let forceOverlayRoot = isAsarOrPackagedPath(app, projectRoot) || fs.existsSync(path.join(legacyOverlayCatDir, 'animations.json'))
  const ensureMutableLegacyCatDir = () => {
    forceOverlayRoot = true
    const targetAnimations = path.join(legacyOverlayCatDir, 'animations.json')
    if (fs.existsSync(targetAnimations)) return legacyOverlayCatDir
    fs.mkdirSync(legacyOverlayCatDir, { recursive: true })
    if (fs.existsSync(path.join(bundledCatDir, 'animations.json'))) {
      copyDirectoryAsarSafe(bundledCatDir, legacyOverlayCatDir, { deferFileNames: ['animations.json'] })
    }
    return legacyOverlayCatDir
  }
  const resolveLegacyRootPath = () => {
    if (fs.existsSync(path.join(legacyOverlayCatDir, 'animations.json'))) {
      return legacyOverlayRoot
    }
    return projectRoot
  }

  let catalogService = null
  const petPackService = createPetPackService({
    settingsService,
    userPacksDir: path.join(userDataDir, 'pet-packs'),
    projectRoot,
    resolveLegacyRootPath,
    loadLegacyAnimations: () => {
      const overlayConfig = path.join(legacyOverlayCatDir, 'animations.json')
      if (fs.existsSync(overlayConfig)) {
        return getLegacyPetAnimations({ configPath: overlayConfig })
      }
      return getLegacyPetAnimations({ configPath: path.join(bundledCatDir, 'animations.json') })
    },
    getPetPackBlockStatus: (candidate) => catalogService?.getPetPackBlockStatus(candidate) || { blocked: false, reasons: [] }
  })
  const actionService = createActionService({
    petPackService,
    settingsService,
    saveLegacyAnimations: (config) => {
      if (forceOverlayRoot) {
        ensureMutableLegacyCatDir()
        writeJsonAtomic(path.join(legacyOverlayCatDir, 'animations.json'), config)
        return config
      }
      const configPath = path.join(bundledCatDir, 'animations.json')
      try {
        writeJsonAtomic(configPath, config)
      } catch (error) {
        if (!isReadOnlyWriteError(error)) throw error
        ensureMutableLegacyCatDir()
        writeJsonAtomic(path.join(legacyOverlayCatDir, 'animations.json'), config)
      }
      return config
    }
  })
  const secretService = createSecretService({ safeStorage })
  const appLogService = createAppLogService({
    logDir: path.join(app.getPath('userData'), 'logs')
  })
  const companionIntentBroker = createCompanionIntentBroker({
    now: Date.now,
    isEnabled: () => settingsService.get()?.companion?.enabled !== false,
    dispatch: createPetIntentDispatcher({
      eventBus,
      now: Date.now,
      resolveAttentionPresentation: (status) => actionService.resolvePresentation?.(status)
    }),
    onTimerError: (error) => {
      try {
        appLogService.record?.({
          actor: 'system',
          scope: 'pet',
          level: 'error',
          event: 'companion.intent.expiry-dispatch.failed',
          message: 'Companion intent expiry dispatch failed',
          details: { errorCode: String(error?.code || error?.name || 'dispatch-error').slice(0, 80) }
        })
      } catch (_) {
        // Expiry diagnostics must not crash the Electron main process.
      }
    }
  })
  const syncCompanionFocus = (settings) => {
    try {
      companionIntentBroker.setFocusedSession(settings?.companion?.focusedSessionKey || '')
    } catch (error) {
      try {
        appLogService.record?.({
          actor: 'system',
          scope: 'pet',
          level: 'warn',
          event: 'companion.focus.sync.failed',
          message: 'Companion focus setting was rejected',
          details: { errorCode: String(error?.code || error?.name || 'invalid-focus').slice(0, 80) }
        })
      } catch (_) {
        // Settings synchronization must never break pet startup.
      }
    }
  }
  const syncCompanionEnabled = (settings) => {
    companionIntentBroker.setCompanionEnabled?.(settings?.companion?.enabled !== false)
  }
  syncCompanionEnabled(settingsService.get())
  syncCompanionFocus(settingsService.get())
  eventBus.on?.(SETTINGS_CHANGED, (settings) => {
    syncCompanionEnabled(settings)
    syncCompanionFocus(settings)
  })
  const petService = createPetService({
    eventBus,
    settingsService,
    actionService,
    appLogService,
    companionIntentBroker,
    companionAudioLeaseService
  })
  const aiSidecar = createAiSidecarProxy({ getBackend, fetchImpl, onSnapshot: onAiSnapshot, getActivePetPackId: () => petPackService.getActivePetPack?.()?.manifest?.id || '' })
  const { aiService, aiTalkService, petUtteranceLogService, behaviorOrchestratorService } = aiSidecar
  let backendImageConfig
  const applyBackendImageConfig = (config) => { backendImageConfig = config }
  const imageSettingsService = {
    ...settingsService,
    get: () => {
      const settings = settingsService.get()
      return backendImageConfig === undefined ? settings : {
        ...settings,
        models: { ...settings.models, imageGeneration: backendImageConfig }
      }
    }
  }
  const imageGenerationModelService = createImageGenerationModelService({
    settingsService: imageSettingsService, secretService, appLogService,
    canPersistModelCatalog: () => backendImageConfig === undefined
  })
  const videoGenerationModelService = typeof createVideoGenerationModelService === 'function'
    ? createVideoGenerationModelService({ settingsService, secretService, appLogService })
    : null
  const triggerRuleRuntimeService = createTriggerRuleRuntimeService({ actionService, petService, appLogService })
  const creatorReferenceService = createCreatorReferenceService({
    settingsService,
    referenceRoot: path.join(app.getPath('userData'), 'creator-references')
  })
  const localHttpService = createLocalHttpService({ petService, settingsService })
  const petMovementPolicy = createPetMovementPolicy({ screen })
  const createLegacyActionImportService = () => {
    const useOverlay = forceOverlayRoot || fs.existsSync(path.join(legacyOverlayCatDir, 'animations.json'))
    const legacyBase = useOverlay ? ensureMutableLegacyCatDir() : bundledCatDir
    return createActionImportService({
      framesRoot: path.join(legacyBase, 'flames'),
      spritesDir: path.join(legacyBase, 'sprites'),
      configPath: path.join(legacyBase, 'animations.json')
    })
  }
  const createActiveActionImportService = () => {
    const activePack = petPackService.getActivePetPack?.()
    if (!activePack) return createLegacyActionImportService()
    const sourceType = activePack.source?.type || ''
    if (sourceType === 'user-installed') {
      return createActionImportService({
        framesRoot: path.join(activePack.rootPath, 'frames'),
        spritesDir: path.join(activePack.rootPath, 'sprites'),
        configPath: path.join(activePack.rootPath, 'pet.json'),
        configType: 'pet-pack',
        spriteRelativeDir: 'sprites'
      })
    }
    if (sourceType === 'built-in' && activePack.manifest?.id === 'legacy-cat') {
      return createLegacyActionImportService()
    }
    throw new Error('Action frame editing is only available for the built-in legacy pack or active installed pet packs')
  }
  const actionImportService = {
    inspectActionFrames: (payload) => createActiveActionImportService().inspectActionFrames(payload),
    importActionFrames: (payload) => createActiveActionImportService().importActionFrames(payload),
    regenerate: (payload) => createActiveActionImportService().regenerate(payload),
    updateActionConfig: (payload) => createActiveActionImportService().updateActionConfig(payload),
    deleteAction: (actionId) => createActiveActionImportService().deleteAction(actionId)
  }
  const cursorAssetService = createCursorAssetService({
    cursorDir: path.join(app.getPath('userData'), 'cursors')
  })
  const systemCursorService = typeof createSystemCursorService === 'function'
    ? createSystemCursorService({
        projectRoot,
        userDataPath: app.getPath('userData'),
        appLogService,
        onUnexpectedExit: onSystemCursorUnexpectedExit
      })
    : {
        getStatus: () => ({ supported: false, platform: process.platform, active: false, helperPid: 0 }),
        sync: async () => {},
        dispose: async () => {}
      }

  return {
    setCatalogService: (nextCatalogService) => {
      catalogService = nextCatalogService
    },
    syncLoginItemSettings,
    services: {
      actionImportService,
      actionService,
      aiService,
      aiTalkService,
      aiSidecar,
      appLogService,
      companionAudioLeaseService,
      behaviorOrchestratorService,
      cursorAssetService,
      systemCursorService,
      creatorReferenceService,
      applyBackendImageConfig,
      imageGenerationModelService,
      videoGenerationModelService,
      triggerRuleRuntimeService,
      localHttpService,
      petMovementPolicy,
      petPackService,
      petService,
      petUtteranceLogService,
      secretService,
      settingsService
    }
  }
}

module.exports = {
  copyDirectoryAsarSafe,
  createCoreServices
}
