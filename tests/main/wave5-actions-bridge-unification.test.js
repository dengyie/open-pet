'use strict'

const assert = require('node:assert/strict')
const Module = require('node:module')
const { test } = require('node:test')

const { createActionsSidecarBridge: createServiceBridge } = require('../../apps/desktop/src/services/actions-sidecar-bridge')
const { createActionsSidecarBridge: createIpcBridge } = require('../../apps/desktop/src/ipc/actions-sidecar-bridge')
const { createOpenPetRuntime } = require('../../apps/desktop/src/services/bootstrap/create-openpet-runtime')
const { IPC } = require('../../apps/desktop/src/shared/ipc-channels')

const ipcPath = require.resolve('../../apps/desktop/src/ipc')

const loadIpcWithElectron = (electronStub) => {
  delete require.cache[ipcPath]
  const originalLoad = Module._load
  Module._load = function patchedLoad(request, parent, isMain) {
    if (request === 'electron') return electronStub
    return originalLoad.call(this, request, parent, isMain)
  }
  try {
    return require(ipcPath)
  } finally {
    Module._load = originalLoad
  }
}

const createIpcMainStub = () => {
  const handlers = new Map()
  const listeners = new Map()
  return {
    handlers,
    listeners,
    handle(channel, handler) {
      handlers.set(channel, handler)
    },
    on(channel, handler) {
      listeners.set(channel, handler)
    }
  }
}

function createServiceBridgeFixture(overrides = {}) {
  const calls = []
  let activePackId = 'pack-a'
  let inspectionValid = true
  const animations = { defaultAction: 'idle', clickAction: 'wave', actions: [{ id: 'idle' }, { id: 'wave' }] }
  const scheduledTimers = []
  let timerSeq = 0

  const bridge = createServiceBridge({
    actionService: {},
    petService: {
      getPreviewAnimations: () => animations,
      reloadAnimations: () => animations,
    },
    actionImportService: {
      inspectActionFrames: async (input) => {
        calls.push(['inspect', input])
        return {
          actionId: input.actionId,
          folderName: 'frames',
          sourceDir: input.sourceDir,
          path: input.sourceDir,
          inspection: {
            valid: inspectionValid,
            errors: inspectionValid ? [] : ['missing frames'],
          },
        }
      },
      importActionFrames: async (input) => {
        calls.push(['import', input])
        return { importedAction: { id: input.actionId, label: input.label } }
      },
    },
    dialog: {
      showOpenDialog: async (...args) => {
        calls.push(['dialog', ...args])
        return { canceled: false, filePaths: ['/selected/frames'] }
      },
    },
    BrowserWindow: {
      fromWebContents: (sender) => sender?.ownerWindow || null,
    },
    getActivePackId: () => activePackId,
    reloadAndSendAnimations: () => {
      calls.push(['reload'])
      return animations
    },
    refreshTriggerRuleRuntime: () => {
      calls.push(['refresh-rules'])
    },
    getTriggerRuntimeDiagnostics: () => ({ currentState: { actionId: '' }, decisions: [] }),
    setTimeoutImpl: (fn, delayMs) => {
      const handle = { id: ++timerSeq, fn, delayMs, cleared: false, unref() {} }
      scheduledTimers.push(handle)
      return handle
    },
    clearTimeoutImpl: (handle) => {
      if (handle) handle.cleared = true
    },
    ...overrides,
  })

  return {
    bridge,
    calls,
    animations,
    scheduledTimers,
    setActivePackId: (id) => { activePackId = id },
    setInspectionValid: (valid) => { inspectionValid = valid },
  }
}

test('services actions bridge inspectFromIpc rejects renderer-supplied payload.path and never opens dialog', async () => {
  const { bridge, calls } = createServiceBridgeFixture()
  for (const payload of [{ path: '/etc' }, { path: '' }, { path: null }]) {
    await assert.rejects(
      () => bridge.inspectFromIpc({ sender: {} }, payload),
      (err) => err.code === 'VALIDATION_FAILED' && /forbidden/i.test(err.message)
    )
  }
  assert.equal(calls.length, 0)
})

test('services actions bridge inspectFromIpc uses parent BrowserWindow and shares selection with reinspect/import/clear', async () => {
  const ownerWindow = { id: 'ctrl-win', isDestroyed: () => false }
  const { bridge, calls, scheduledTimers } = createServiceBridgeFixture()

  const inspected = await bridge.inspectFromIpc({ sender: { ownerWindow } }, { actionId: 'jump' })
  assert.equal(inspected.canceled, false)
  assert.match(inspected.selectionId, /^action-selection:/)
  assert.equal('sourceDir' in inspected || 'path' in inspected, false)
  assert.deepEqual(calls[0], ['dialog', ownerWindow, { title: '选择动作帧文件夹', properties: ['openDirectory'] }])
  assert.equal(scheduledTimers.length, 1)
  assert.equal(scheduledTimers[0].delayMs, 10 * 60 * 1000)

  const reinspected = await bridge.handle({
    operation: 'reinspect-frames',
    payload: { selectionId: inspected.selectionId, actionId: 'jump' },
  })
  assert.equal(reinspected.selectionId, inspected.selectionId)
  assert.equal('sourceDir' in reinspected || 'path' in reinspected, false)

  const imported = await bridge.handle({
    operation: 'import-frames',
    payload: { selectionId: inspected.selectionId, actionId: 'jump', label: 'Jump' },
  })
  assert.equal(imported.ok, true)
  assert.equal(scheduledTimers[0].cleared, true)
  assert.deepEqual(calls.find(([op]) => op === 'import'), ['import', { sourceDir: '/selected/frames', actionId: 'jump', label: 'Jump' }])
  assert.ok(calls.some(([op]) => op === 'reload'))
  assert.ok(calls.some(([op]) => op === 'refresh-rules'))

  await assert.rejects(
    () => bridge.handle({ operation: 'reinspect-frames', payload: { selectionId: inspected.selectionId, actionId: 'jump' } }),
    { code: 'NOT_FOUND' }
  )
})

test('services actions bridge detects pack changes mid-flight and across reinspect/import, and keeps invalid selection for retry', async () => {
  let setPack = null
  const { bridge, calls, setActivePackId, setInspectionValid, scheduledTimers } = createServiceBridgeFixture({
    actionImportService: {
      inspectActionFrames: async (input) => {
        calls.push(['inspect', input])
        if (setPack) {
          setActivePackId(setPack)
          setPack = null
        }
        return { actionId: input.actionId, folderName: 'frames', inspection: { valid: false, errors: ['empty'] } }
      },
      importActionFrames: async (input) => {
        calls.push(['import', input])
        return { importedAction: { id: input.actionId } }
      },
    },
  })

  // Mid-flight pack change during inspectFromIpc
  setPack = 'pack-b'
  await assert.rejects(
    () => bridge.inspectFromIpc(null, { actionId: 'jump' }),
    { code: 'CONFLICT' }
  )
  assert.equal(scheduledTimers.length, 0)

  // Invalid inspection during import-frames keeps selection intact for retry
  const validFixture = createServiceBridgeFixture()
  validFixture.setInspectionValid(false)
  const sel = await validFixture.bridge.inspectFromIpc(null, { actionId: 'jump' })
  const invalidImport = await validFixture.bridge.handle({
    operation: 'import-frames',
    payload: { selectionId: sel.selectionId, actionId: 'jump' },
  })
  assert.equal(invalidImport.ok, false)
  assert.equal(invalidImport.inspectionResult.selectionId, sel.selectionId)
  assert.equal(invalidImport.inspectionResult.inspection.valid, false)
  assert.equal(validFixture.calls.some(([op]) => op === 'import'), false)

  // Retry succeeds after frames become valid
  validFixture.setInspectionValid(true)
  const retryReinspect = await validFixture.bridge.handle({
    operation: 'reinspect-frames',
    payload: { selectionId: sel.selectionId, actionId: 'jump' },
  })
  assert.equal(retryReinspect.inspection.valid, true)

  // Active pack change blocks reinspect & import with CONFLICT
  validFixture.setActivePackId('pack-other')
  await assert.rejects(
    () => validFixture.bridge.handle({ operation: 'reinspect-frames', payload: { selectionId: sel.selectionId, actionId: 'jump' } }),
    { code: 'CONFLICT' }
  )
  await assert.rejects(
    () => validFixture.bridge.handle({ operation: 'import-frames', payload: { selectionId: sel.selectionId, actionId: 'jump' } }),
    { code: 'CONFLICT' }
  )
  assert.equal(validFixture.calls.some(([op]) => op === 'import'), false)
})

test('services actions bridge blocks direct path import bypass by default and honors TTL expiration', async () => {
  const { bridge, calls, scheduledTimers } = createServiceBridgeFixture()
  await assert.rejects(
    () => bridge.handle({ operation: 'import-frames', payload: { path: '/etc/passwd', actionId: 'jump' } }),
    { code: 'VALIDATION_FAILED' }
  )
  await assert.rejects(
    () => bridge.handle({ operation: 'import-frames', payload: { actionId: 'jump' } }),
    { code: 'NOT_FOUND' }
  )
  assert.equal(calls.length, 0)

  const sel = await bridge.inspectFromIpc(null, { actionId: 'jump' })
  scheduledTimers[0].fn()
  await assert.rejects(
    () => bridge.handle({ operation: 'import-frames', payload: { selectionId: sel.selectionId, actionId: 'jump' } }),
    { code: 'NOT_FOUND' }
  )

  const legacyFixture = createServiceBridgeFixture({ allowDirectPath: true })
  const imported = await legacyFixture.bridge.handle({
    operation: 'import-frames',
    payload: { path: '/legacy/frames', actionId: 'jump', label: 'Jump' },
  })
  assert.equal(imported.ok, true)
  assert.deepEqual(legacyFixture.calls.find(([op]) => op === 'import'), ['import', { sourceDir: '/legacy/frames', actionId: 'jump', label: 'Jump' }])
})

test('ipc actions-sidecar-bridge strictly rejects any payload.path in inspect', async () => {
  let dialogCalled = false
  const bridge = createIpcBridge({
    actionService: {},
    actionImportService: { inspectActionFrames: async () => ({}) },
    petService: {},
    getPetWindow: () => null,
    showOpenDialogForEvent: async () => { dialogCalled = true; return { canceled: true, filePaths: [] } },
    createActionsViewState: () => ({}),
    reloadAndSendAnimations: () => ({}),
    refreshTriggerRuleRuntime: () => {},
    recordAppLog: () => {},
  })

  for (const payload of [{ path: '/abs/path' }, { path: '' }, { path: null }]) {
    await assert.rejects(
      () => bridge.inspect(null, payload),
      { code: 'VALIDATION_FAILED' }
    )
  }
  assert.equal(dialogCalled, false)
})

test('ipc/index.js uses injected actionsSidecarBridge for IPC.ACTIONS_INSPECT_FRAMES and fixes executeBehaviorDecision setEvent', async () => {
  const ipcMain = createIpcMainStub()
  const { registerIpcHandlers, executeBehaviorDecision } = loadIpcWithElectron({
    ipcMain,
    BrowserWindow: { fromWebContents: () => null },
    app: { quit: () => {} },
    dialog: {},
    screen: { getDisplayMatching: () => ({ workArea: { x: 0, y: 0, width: 900, height: 700 } }) },
  })

  const setEventCalls = []
  const decisionResult = executeBehaviorDecision(
    { setEvent: (payload) => { setEventCalls.push(payload); return payload } },
    { matched: true, type: 'setEvent', event: 'focus_done', message: 'Great job' }
  )
  assert.deepEqual(setEventCalls, [{ type: 'focus_done', message: 'Great job', source: 'ai:behavior' }])
  assert.deepEqual(decisionResult.result, { type: 'focus_done', message: 'Great job', source: 'ai:behavior' })

  const { bridge } = createServiceBridgeFixture()
  const noop = () => {}
  const runtime = registerIpcHandlers({
    getPetWindow: () => null,
    petService: {
      onSay: noop, onAction: noop, onEvent: noop,
      getAnimations: () => ({ actions: [] }),
      getPreviewAnimations: () => ({ actions: [] }),
      reloadAnimations: () => ({ actions: [] }),
      getSettings: () => ({ localHttp: {}, menuPosition: 'auto' }),
      saveSettings: (s) => s,
      previewSettings: noop,
      say: noop, playAction: noop, setEvent: noop,
    },
    petPackService: { getActivePackId: () => 'pack-a', listPacks: () => ({ activePackId: 'pack-a', packs: [] }) },
    aiService: { getConfig: () => ({}) },
    hatchPetAgentService: { getConfig: () => ({}) },
    imageGenerationModelService: { getConfig: () => ({}) },
    behaviorOrchestratorService: { getConfig: () => ({}) },
    pluginService: { listPlugins: () => [] },
    pluginInstallService: {},
    pluginGithubImportService: {},
    localHttpService: { getStatus: () => ({ running: false }) },
    actionService: {},
    actionImportService: {},
    cursorAssetService: {},
    systemCursorService: { getStatus: () => ({}) },
    appLogService: { record: noop },
    applyWindowScale: noop,
    clampToWorkArea: (_w, x, y) => ({ x, y }),
    getMovementState: () => null,
    createSettingsWindow: noop,
    petMovementPolicy: { normalizePetBehaviorSettings: () => ({}) },
    persistCanonicalSettings: async () => {},
    ipcMainService: ipcMain,
    actionsSidecarBridge: bridge,
  })

  const picked = await ipcMain.handlers.get(IPC.ACTIONS_INSPECT_FRAMES)({ sender: {} }, { actionId: 'wave' })
  assert.match(picked.selectionId, /^action-selection:/)
  const imported = await runtime.handleActionsRequest({
    operation: 'import-frames',
    payload: { selectionId: picked.selectionId, actionId: 'wave', label: 'Wave' },
  })
  assert.equal(imported.ok, true)
})

test('createOpenPetRuntime shares unified actionsSidecarBridge, passes appLogService to display lifecycle, and passes createControlCenterWindow to pet window lifecycle', async () => {
  let coordinatorDeps = null
  let registeredIpcDeps = null
  const appLogEntries = []
  const screenHandlers = new Map()
  const settingsWindowPayloads = []
  let activePackId = 'pack-1'

  const settingsWindow = {
    isDestroyed: () => false,
    webContents: {
      isLoading: () => false,
      on: () => {},
      once: () => {},
      send: (_channel, payload) => settingsWindowPayloads.push(payload),
    },
  }
  const petWindow = {
    webContents: { on: (event, handler) => { if (event === 'did-finish-load') petWindow.didFinishLoad = handler }, send: () => {} },
    getBounds: () => ({ x: 0, y: 0, width: 100, height: 100 }),
    setPosition: () => { throw new Error('simulated display failure') },
    isDestroyed: () => false,
  }
  let createdUiSmokeOptions = null

  createOpenPetRuntime({
    app: { getPath: () => '/tmp/openpet-wave5-test', on: () => {} },
    BrowserWindow: { fromWebContents: () => null, getAllWindows: () => [petWindow] },
    dialog: { showOpenDialog: async () => ({ canceled: false, filePaths: ['/picked/frames'] }) },
    shell: { openExternal: () => {} },
    screen: { on: (event, handler) => screenHandlers.set(event, handler) },
    projectRoot: '/workspace/OpenPet',
    settingsRuntime: {
      loadSettings: () => ({
        scale: 1, autoStart: false, localHttp: {},
        petBehavior: { home: { enabled: false, anchor: null } },
        plugins: { enabled: {}, config: {}, storage: {}, logs: [] },
        ai: { behavior: {} },
        petPacks: { activePackId: 'pack-1', installed: {} },
        ecosystem: { blocklist: { pluginIds: [], packIds: [], sha256: [] } },
      }),
      saveSettings: () => {},
      syncLoginItemSettings: () => {},
    },
    getPetWindow: () => petWindow,
    setPetWindow: () => {},
    createSettingsWindow: () => settingsWindow,
    createWindow: () => petWindow,
    loadPetWindow: () => {},
    restorePetPlacement: () => {},
    registerAppLifecycleLogs: () => {},
    safeRecordAppLog: () => {},
    registerIpcHandlers: (deps) => { registeredIpcDeps = deps; return {} },
    createPetRendererSettings: (x) => x,
    normalizeLocalHttpConfig: (_c, next) => next,
    reloadAndSendAnimations: () => ({ actions: [{ id: 'wave' }] }),
    applyWindowScale: () => {},
    applyPetViewport: () => {},
    clampToWorkArea: (_w, x, y) => ({ x, y }),
    getMovementState: () => null,
    maybeRunPackagedRuntimeSmoke: () => {},
    maybeRunPackagedPluginCleanupEvidence: () => {},
    maybeRunPackagedCreatorStudioEvidence: () => {},
    maybeRunPackagedCreatorStudioUiE2e: () => {},
    maybeRunPackagedCreateUiSmoke: (opts) => { createdUiSmokeOptions = opts },
    factories: {
      createAboutService: () => ({}),
      createActionImportService: () => ({
        inspectActionFrames: async ({ actionId }) => ({ actionId, folderName: 'frames', inspection: { valid: true } }),
        importActionFrames: async ({ actionId }) => ({ importedAction: { id: actionId } }),
      }),
      createActionService: () => ({}),
      createAiService: () => ({}),
      createAiTalkService: () => ({}),
      createAiTalkStore: () => ({}),
      createAppLogService: () => ({ record: (entry) => appLogEntries.push(entry), logPath: '/tmp/app.log' }),
      createBasicBehaviorPlugin: () => ({}),
      createBehaviorOrchestratorService: () => ({}),
      createCatalogService: () => ({ getPluginBlockStatus: () => ({ blocked: false }), getPetPackBlockStatus: () => ({ blocked: false }), listCatalog: () => ({}) }),
      createCursorAssetService: () => ({ repairCursor: async () => ({}) }),
      createSystemCursorService: () => ({ getStatus: () => ({}), sync: async () => {}, dispose: async () => {} }),
      createCreatorStudioDefaultFlowService: () => ({}),
      createCreatorReferenceService: () => ({}),
      createCreatorWorkflowService: () => ({}),
      createEventBus: () => ({ on: () => {}, emit: () => {} }),
      createImageGenerationModelService: () => ({}),
      createHatchPetAgentService: () => ({}),
      createTriggerRuleRuntimeService: () => ({
        start: () => {},
        stop: () => {},
        refresh: () => {},
        getDiagnostics: () => ({ currentState: { actionId: '' }, decisions: [] }),
      }),
      createLocalHttpService: () => ({ start: async () => ({}) }),
      createPetBubbleChatWindowManager: () => ({}),
      createPetChatWindowManager: () => ({}),
      createPetMovementPolicy: () => ({
        normalizeWindowForDisplay: () => ({ x: 0, y: 0 }),
        normalizePetBehaviorSettings: (b) => b || { home: { enabled: false, anchor: null } },
      }),
      createPetPackService: () => ({ getActivePackId: () => activePackId }),
      createPetService: () => ({
        getSettings: () => ({ scale: 1, petBehavior: { home: { enabled: false, anchor: null } }, localHttp: {} }),
        getPreviewAnimations: () => ({ actions: [] }),
        reloadAnimations: () => ({ actions: [] }),
      }),
      createPetUtteranceLogService: () => ({}),
      createPluginGithubImportService: () => ({}),
      createPluginInstallService: () => ({}),
      createPluginService: () => ({ stopAllServices: () => {} }),
      createSecretService: () => ({ getSecurityState: () => null }),
      createSettingsService: ({ loadSettings }) => ({ get: loadSettings, save: () => {} }),
      createSidecarRuntimeCoordinator: (deps) => {
        coordinatorDeps = deps
        return { start: async () => {}, stop: async () => {}, getBackend: () => ({ baseUrl: 'http://127.0.0.1:1234', sessionToken: 'tok' }), onChanged: () => () => {} }
      },
      syncBundledPlugins: () => ({ synced: [] }),
    },
  })

  // 1. Unified actionsSidecarBridge injected into registerIpcHandlers and wired to onActionsRequest
  assert.ok(registeredIpcDeps.actionsSidecarBridge)
  const picked = await registeredIpcDeps.actionsSidecarBridge.inspectFromIpc(null, { actionId: 'wave' })
  assert.match(picked.selectionId, /^action-selection:/)

  // Switching pack rejects reinspect via coordinator.onActionsRequest (same selections Map + getActivePackId!)
  activePackId = 'pack-2'
  await assert.rejects(
    () => coordinatorDeps.onActionsRequest({ operation: 'reinspect-frames', payload: { selectionId: picked.selectionId, actionId: 'wave' } }),
    { code: 'CONFLICT' }
  )

  activePackId = 'pack-1'
  const imported = await coordinatorDeps.onActionsRequest({
    operation: 'import-frames',
    payload: { selectionId: picked.selectionId, actionId: 'wave', label: 'Wave' },
  })
  assert.equal(imported.ok, true)

  // 2. registerPetWindowLifecycle receives createControlCenterWindow (injects __openpetBackend)
  petWindow.didFinishLoad()
  assert.ok(createdUiSmokeOptions)
  createdUiSmokeOptions.openControlCenter()
  assert.equal(settingsWindowPayloads.length, 1)
  assert.deepEqual(settingsWindowPayloads[0].__openpetBackend, { baseUrl: 'http://127.0.0.1:1234', sessionToken: 'tok' })

  // 3. registerDisplayLifecycle receives appLogService and records error on failure
  await screenHandlers.get('display-added')()
  assert.equal(appLogEntries.some((entry) => entry.event === 'window.display-normalize.failed'), true)
})
