const { spawn } = require('child_process')
const { createServiceProcessTree } = require('./service-process-tree')
const { normalizePluginManifest } = require('./plugins/manifest')
const { coerceConfigValue, normalizeConfigSchema } = require('./plugins/config-schema')
const { connectPinnedHttps } = require('./plugin-network-client')
const { LOCAL_PLUGIN_COMMAND_TIMEOUT_MS } = require('./local-plugin-runner-client')
const { readLocalPluginManifests } = require('./plugin-discovery')
const { createPluginCommandBridgeServer } = require('./plugin-command-bridge-server')
const { createPluginRuntimeBridgeServer, PLUGIN_BRIDGE_HOST } = require('./plugin-runtime-bridge-server')
const { createPluginEntryCwdResolver } = require('./plugin-process-support')
const { createPluginRuntimeControl } = require('./plugin-runtime-control')
const { createPluginRuntimeRegistry } = require('./plugin-runtime-registry')
const { createPluginRuntimeStopSupport } = require('./plugin-runtime-stop-support')
const {
  getPluginSignatureStatus: derivePluginSignatureStatus,
  normalizeServiceHealthPolicy: normalizePluginServiceHealthPolicy,
  normalizePluginConfig: normalizePluginServiceConfig,
  createRuntimeView: buildPluginRuntimeView,
  createSetupRuntimeView: buildPluginSetupRuntimeView,
  decorateEntriesWithRuntime: decoratePluginEntriesWithRuntime,
  listPlugins: listPluginState
} = require('./plugin-service-state')
const { IM_GATEWAY_PLUGIN_ID, createPluginImGatewaySupport } = require('./plugin-im-gateway-support')
const { ensurePluginCreatorDirs, createCreatorAssetImportSupport } = require('./plugin-creator-asset-import')
const {
  PLUGIN_SERVICE_HEALTH_TIMEOUT_MS,
  MIN_PLUGIN_SERVICE_HEALTH_INTERVAL_MS,
  DEFAULT_PLUGIN_SERVICE_HEALTH_INTERVAL_MS,
  MAX_PLUGIN_SERVICE_HEALTH_INTERVAL_MS,
  AGENT_AWARENESS_PLUGIN_ID,
  createServiceHealthView,
  clearRuntimeHealthSchedule,
  createPluginHealthMonitor
} = require('./plugin-health-monitor')
const { createPluginStorageStore } = require('./plugin-storage-store')
const { createPluginDashboardLauncher } = require('./plugin-dashboard-launcher')
const {
  PLUGIN_SERVICE_STOP_GRACE_PERIOD_MS,
  PLUGIN_SETUP_TIMEOUT_MS,
  DEFAULT_PLUGIN_LOG_FLUSH_DELAY_MS,
  CREATOR_STUDIO_PLUGIN_ID,
  CREATOR_NATIVE_APPROVAL_REVOKED,
  ACTIVE_SERVICE_STATUSES,
  DEFAULT_AGENT_AWARENESS_AUTOSTART_INTERVAL_MS,
  SERVICE_BRIDGE_ROUTE_PATTERN,
  SERVICE_BRIDGE_READ_ONLY_ROUTES,
  SERVICE_BRIDGE_JSON_ROUTES,
  createPluginServiceKey,
  parsePluginServiceKey
} = require('./plugin-service/constants')
const { createPluginLogManager } = require('./plugin-service/log-manager')
const { defaultProbeAgentAwarenessActivity, createAgentAwarenessAutostart } = require('./plugin-service/agent-awareness-autostart')
const { createTriggerProposalSupport } = require('./plugin-service/trigger-proposals')
const { createPluginBridgeHandlerImplementations } = require('./plugin-service/bridge-handlers')
const { createPluginSdkFactory } = require('./plugin-service/sdk-factory')
const { createPluginCommandExecutor } = require('./plugin-service/command-runner')
const { createPluginSetupRunner } = require('./plugin-service/setup-runner')
const { createPluginServiceLifecycle } = require('./plugin-service/service-lifecycle')

const defaultServiceProcessTree = createServiceProcessTree()

const createPluginService = ({
  projectRoot = process.cwd(),
  settingsService,
  petService,
  actionService,
  actionImportService,
  petPackService,
  aiService,
  aiTalkService,
  imageGenerationModelService,
  videoGenerationModelService = null,
  secretService = null,
  hatchPetAgentService = null,
  fetchImpl = globalThis.fetch,
  resolveAddress,
  pluginNetworkConnect = connectPinnedHttps,
  pluginNetworkTimeoutMs = 10000,
  serviceHealthTimeoutMs,
  healthCheckTimeoutMs = serviceHealthTimeoutMs ?? PLUGIN_SERVICE_HEALTH_TIMEOUT_MS,
  serviceStopGracePeriodMs = PLUGIN_SERVICE_STOP_GRACE_PERIOD_MS,
  setupTimeoutMs = PLUGIN_SETUP_TIMEOUT_MS,
  logFlushDelayMs = DEFAULT_PLUGIN_LOG_FLUSH_DELAY_MS,
  commandProcessTimeoutMs = LOCAL_PLUGIN_COMMAND_TIMEOUT_MS,
  openExternal = async () => { throw new Error('Dashboard opener is not available') },
  selectCreatorAssetFrameFolder = async () => { throw new Error('Creator asset folder picker is not available') },
  onPetPackActivated = () => {},
  spawnServiceProcess = spawn,
  spawnSetupProcess = spawnServiceProcess,
  spawnCommandProcess = spawnServiceProcess,
  killServiceProcess = process.kill,
  signalServiceProcessTree = defaultServiceProcessTree.signalServiceProcessTree,
  setServiceHealthTimer = setTimeout,
  clearServiceHealthTimer = clearTimeout,
  probeAgentAwarenessActivity = defaultProbeAgentAwarenessActivity,
  setAgentAwarenessAutostartTimer = setInterval,
  clearAgentAwarenessAutostartTimer = clearInterval,
  agentAwarenessAutostartIntervalMs = DEFAULT_AGENT_AWARENESS_AUTOSTART_INTERVAL_MS,
  pluginDirs = [],
  officialPlugins = [],
  readCreatorNativeApproval = null,
  getCreatorStudioRepairToken = null,
  getPluginBlockStatus = () => ({ blocked: false, reasons: [] })
}) => {
  let effectiveHatchPetAgentService = hatchPetAgentService
  if (!settingsService) throw new Error('settingsService is required')
  if (!petService) throw new Error('petService is required')

  const commandBridgeRuntimes = new Map()
  const serviceBridgeRuntimes = new Map()
  const runtimeStopSupport = createPluginRuntimeStopSupport({
    killProcess: killServiceProcess,
    signalProcessTree: signalServiceProcessTree
  })

  const {
    appendLog,
    getLogs,
    getLogPage,
    exportLogs: exportLogEntries,
    clearLogs,
    flushLogStore
  } = createPluginLogManager({ settingsService, logFlushDelayMs })

  const creatorAssetImportSupport = createCreatorAssetImportSupport({
    actionImportService,
    actionService,
    selectCreatorAssetFrameFolder,
    appendLog
  })

  const commandBridgeServer = createPluginCommandBridgeServer({
    appendLog,
    commandBridgeRuntimes
  })
  const serviceBridgeServer = createPluginRuntimeBridgeServer({
    appendLog,
    bridgeRuntimes: serviceBridgeRuntimes,
    getCreatorStudioRepairToken,
    host: PLUGIN_BRIDGE_HOST,
    jsonRoutes: SERVICE_BRIDGE_JSON_ROUTES,
    readOnlyRoutes: SERVICE_BRIDGE_READ_ONLY_ROUTES,
    routePattern: SERVICE_BRIDGE_ROUTE_PATTERN
  })

  const getPlugins = () => [
    ...officialPlugins.map((plugin) => ({
      manifest: normalizePluginManifest(plugin.manifest, { source: 'official' }),
      configSchema: plugin.configSchema ? normalizeConfigSchema(plugin.configSchema) : null,
      activate: plugin.activate,
      mainPath: ''
    })),
    ...readLocalPluginManifests(pluginDirs)
  ]

  const getEnabledMap = () => settingsService.get().plugins?.enabled || {}
  const getConfigMap = () => settingsService.get().plugins?.config || {}
  const getInstalledMap = () => settingsService.get().plugins?.installed || {}

  const normalizeServiceHealthPolicy = (policy = {}) => normalizePluginServiceHealthPolicy(policy, {
    minIntervalMs: MIN_PLUGIN_SERVICE_HEALTH_INTERVAL_MS,
    maxIntervalMs: MAX_PLUGIN_SERVICE_HEALTH_INTERVAL_MS,
    defaultIntervalMs: DEFAULT_PLUGIN_SERVICE_HEALTH_INTERVAL_MS
  })

  const getServiceHealthPolicyMap = () => settingsService.get().plugins?.serviceHealthPolicies || {}
  const getPluginServiceHealthPolicy = (pluginId, serviceId) => normalizeServiceHealthPolicy(
    getServiceHealthPolicyMap()?.[pluginId]?.[serviceId]
  )

  const getPluginPolicyStatus = (manifestOrId) => {
    const pluginId = typeof manifestOrId === 'string' ? manifestOrId : manifestOrId?.id
    const installed = getInstalledMap()[pluginId] || {}
    return getPluginBlockStatus({ id: pluginId, sha256: installed.packageHash || '', sourceSha256: installed.sourcePackageHash || '' }) || { blocked: false, reasons: [] }
  }

  const assertPluginAllowed = (manifestOrId) => {
    const status = getPluginPolicyStatus(manifestOrId)
    if (status.blocked) throw new Error(`Plugin is blocked: ${status.reasons.join(', ')}`)
    return status
  }

  // SECURITY: entries.commands / entries.services / entries.setup spawn native
  // OS processes with the user's full privileges — there is NO VM/permission
  // sandbox around them (unlike JS `main` plugins). They are therefore disabled
  // by default and require explicit per-plugin opt-in. Until OS-level sandboxing
  // (macOS seatbelt / Linux bwrap) lands, this gate is the only thing standing
  // between an installed declaration plugin and arbitrary code execution.
  const getNativeExecutionApprovalMap = () => settingsService.get().plugins?.nativeExecutionApproved || {}
  const isNativeExecutionApproved = (pluginId) => getNativeExecutionApprovalMap()[pluginId] === true
  const assertNativeExecutionAllowed = (manifestOrId, approved) => {
    const pluginId = typeof manifestOrId === 'string' ? manifestOrId : manifestOrId?.id
    if ((approved ?? isNativeExecutionApproved(pluginId)) !== true) {
      throw new Error('Plugin native execution is not approved. Enable native process execution for this plugin in the Control Center before running its commands, services, or setup.')
    }
  }

  const getPluginSignatureStatus = (manifest) => derivePluginSignatureStatus(manifest, getInstalledMap()[manifest.id])
  const getPluginDefinition = (pluginId) => getPlugins().find((candidate) => candidate.manifest.id === pluginId) || null
  const normalizePluginConfig = (schema, config = {}) => normalizePluginServiceConfig(schema, config, coerceConfigValue)
  const getPluginConfig = (pluginId, schema) => normalizePluginConfig(schema, getConfigMap()[pluginId] || {})

  const assertPermission = (manifest, permission) => {
    if (!manifest.permissions.includes(permission)) {
      throw new Error(`Plugin ${manifest.id} does not have ${permission} permission`)
    }
  }

  const storageStore = createPluginStorageStore({
    settingsService,
    getPluginDefinition: (pluginId) => getPluginDefinition(pluginId),
    listPlugins: () => listPlugins(),
    appendLog
  })
  const { getPluginStorageStats, clearStorage } = storageStore

  const createRuntimeView = (runtime, serviceEntry = {}) => buildPluginRuntimeView(
    runtime,
    serviceEntry,
    createServiceHealthView
  )
  const createSetupRuntimeView = (runtime = {}) => buildPluginSetupRuntimeView(runtime)

  const clearServiceHealthSchedule = (runtime) => clearRuntimeHealthSchedule(runtime, clearServiceHealthTimer)

  const runtimeControl = createPluginRuntimeControl({
    appendLog,
    stopServiceProcess: runtimeStopSupport.stopDetachedProcess,
    forceStopServiceProcess: runtimeStopSupport.forceStopDetachedProcess,
    stopRuntimeProcessWithFallback: runtimeStopSupport.stopRuntimeProcessWithFallback,
    clearServiceHealthSchedule,
    clearTimeoutImpl: clearServiceHealthTimer,
    serviceStopGracePeriodMs
  })
  const {
    ensureStopWaiter,
    resolveStopWaiter,
    clearServiceStopTimer,
    stopPluginServiceRuntime,
    stopPluginSetupRuntime,
    stopPluginCommandRuntime
  } = runtimeControl

  const serviceRuntimeRegistry = createPluginRuntimeRegistry({
    runtimeIdKey: 'serviceId',
    alreadyRunningMessage: 'Plugin service is already running',
    stopRuntime: stopPluginServiceRuntime
  })
  const setupRuntimeRegistry = createPluginRuntimeRegistry({
    runtimeIdKey: 'setupId',
    alreadyRunningMessage: 'Plugin setup is already running',
    stopRuntime: stopPluginSetupRuntime
  })
  const commandRuntimeRegistry = createPluginRuntimeRegistry({
    runtimeIdKey: 'commandId',
    alreadyRunningMessage: 'Plugin command is already running',
    stopRuntime: stopPluginCommandRuntime
  })
  const createRuntimeRegistryMapView = (registry) => ({
    get: (runtimeKey) => {
      const { pluginId, runtimeId } = parsePluginServiceKey(runtimeKey)
      return registry.getRuntime(pluginId, runtimeId)
    }
  })
  const serviceRuntimes = createRuntimeRegistryMapView(serviceRuntimeRegistry)
  const setupRuntimes = createRuntimeRegistryMapView(setupRuntimeRegistry)
  const commandRuntimes = {
    ...createRuntimeRegistryMapView(commandRuntimeRegistry),
    set: (_runtimeKey, runtime) => commandRuntimeRegistry.setRuntime(runtime),
    delete: (runtimeKey) => {
      const { pluginId, runtimeId } = parsePluginServiceKey(runtimeKey)
      return commandRuntimeRegistry.deleteRuntime(pluginId, runtimeId)
    }
  }

  const getPluginServiceRuntime = (pluginId, serviceId) => serviceRuntimes.get(createPluginServiceKey(pluginId, serviceId))
  const getPluginSetupRuntime = (pluginId, setupId) => setupRuntimes.get(createPluginServiceKey(pluginId, setupId))
  const setServiceRuntime = (_pluginId, _serviceId, runtime) => serviceRuntimeRegistry.setRuntime(runtime)
  const setSetupRuntime = (_pluginId, _setupId, runtime) => setupRuntimeRegistry.setRuntime(runtime)

  const decorateEntriesWithRuntime = (manifest) => decoratePluginEntriesWithRuntime({
    manifest,
    setupRuntimes,
    serviceRuntimes,
    createPluginServiceKey,
    createSetupRuntimeView,
    createRuntimeView,
    getPluginServiceHealthPolicy
  })

  const listPlugins = () => listPluginState({
    plugins: getPlugins(),
    enabledMap: getEnabledMap(),
    decorateEntriesWithRuntime,
    getPluginSignatureStatus,
    getPluginPolicyStatus,
    getPluginConfig,
    getPluginStorageStats,
    getNativeExecutionApproved: isNativeExecutionApproved
  })

  const getServiceEntry = (plugin, serviceId) => {
    const serviceEntry = (plugin.manifest.entries?.services || []).find((entry) => entry.id === serviceId)
    if (!serviceEntry) throw new Error(`Plugin service not found: ${serviceId}`)
    return serviceEntry
  }
  const getSetupEntry = (plugin, setupId) => {
    const setupEntry = (plugin.manifest.entries?.setup || []).find((entry) => entry.id === setupId)
    if (!setupEntry) throw new Error(`Plugin setup entry not found: ${setupId}`)
    return setupEntry
  }
  const getCommandEntry = (plugin, commandId) => {
    const commandEntry = (plugin.manifest.entries?.commands || []).find((entry) => entry.id === commandId)
    if (!commandEntry) throw new Error(`Plugin command entry not found: ${commandId}`)
    return commandEntry
  }

  const resolvePluginEntryCwd = createPluginEntryCwdResolver()
  const resolveServiceCwd = (manifest, cwd) => resolvePluginEntryCwd(manifest, cwd, 'service')
  const resolveSetupCwd = (manifest, cwd) => resolvePluginEntryCwd(manifest, cwd, 'setup')
  const resolveCommandCwd = (manifest, cwd) => resolvePluginEntryCwd(manifest, cwd, 'command')

  const findPluginForService = (pluginId, { requireEnabled = true } = {}) => {
    const plugin = getPlugins().find((candidate) => candidate.manifest.id === pluginId)
    if (!plugin) throw new Error(`Plugin not found: ${pluginId}`)
    assertPluginAllowed(plugin.manifest)
    if (requireEnabled && !getEnabledMap()[pluginId]) throw new Error('Plugin is disabled')
    return plugin
  }

  const imGatewaySupport = createPluginImGatewaySupport({
    secretService,
    getPluginServiceRuntime,
    activeServiceStatuses: ACTIVE_SERVICE_STATUSES,
    getPluginConfig,
    appendLog
  })

  let creatorApprovalEpoch = 0
  const captureCreatorApprovalGuard = (pluginId) => {
    if (pluginId !== CREATOR_STUDIO_PLUGIN_ID) return undefined
    const approvalEpoch = creatorApprovalEpoch
    return () => {
      if (approvalEpoch !== creatorApprovalEpoch) {
        throw Object.assign(new Error(CREATOR_NATIVE_APPROVAL_REVOKED.reason), { code: CREATOR_NATIVE_APPROVAL_REVOKED.code })
      }
    }
  }

  let runCommandRef = null
  const bridgeImpl = createPluginBridgeHandlerImplementations({
    petService,
    actionService,
    petPackService,
    aiTalkService,
    imageGenerationModelService,
    videoGenerationModelService,
    getHatchPetAgentService: () => effectiveHatchPetAgentService,
    getPluginDefinition,
    onPetPackActivated,
    creatorAssetImportSupport,
    appendLog,
    runCommand: (...args) => runCommandRef(...args)
  })

  const createPluginPetBridgeHandlers = (plugin, commandId) => ({
    context: async () => bridgeImpl.context(plugin, commandId),
    petSay: async (payload = {}) => {
      assertPermission(plugin.manifest, 'pet:say')
      return bridgeImpl.petSay(plugin, commandId, payload)
    },
    petAction: async (payload = {}) => {
      assertPermission(plugin.manifest, 'pet:action')
      return bridgeImpl.petAction(plugin, commandId, payload)
    },
    petEvent: async (payload = {}) => {
      assertPermission(plugin.manifest, 'pet:event')
      return bridgeImpl.petEvent(plugin, commandId, payload)
    },
    petAttention: async (payload = {}) => {
      assertPermission(plugin.manifest, 'pet:attention')
      return bridgeImpl.petAttention(plugin, commandId, payload)
    }
  })

  const createPluginBridgeHandlers = (plugin, commandId, bridgeRunId = '', bridgeState = { importedActionIds: new Set() }) => ({
    ...createPluginPetBridgeHandlers(plugin, commandId),
    creatorActionsRead: async () => {
      assertPermission(plugin.manifest, 'actions:read')
      return bridgeImpl.creatorActionsRead(plugin, commandId)
    },
    creatorActionsValidate: async (payload = {}) => {
      assertPermission(plugin.manifest, 'actions:write')
      return bridgeImpl.creatorActionsValidate(plugin, commandId, payload)
    },
    creatorActionsApply: async (payload = {}) => {
      assertPermission(plugin.manifest, 'actions:write')
      return bridgeImpl.creatorActionsApply(plugin, commandId, payload)
    },
    creatorTriggerProposalSubmit: async (payload = {}) => {
      assertPermission(plugin.manifest, 'trigger-proposals:write')
      return bridgeImpl.creatorTriggerProposalSubmit(plugin, commandId, bridgeRunId, payload)
    },
    creatorPackManifestRead: async () => {
      assertPermission(plugin.manifest, 'pack-manifest:read')
      return bridgeImpl.creatorPackManifestRead(plugin, commandId)
    },
    creatorPackManifestValidate: async (payload = {}) => {
      assertPermission(plugin.manifest, 'pack-manifest:write')
      return bridgeImpl.creatorPackManifestValidate(plugin, commandId, payload)
    },
    creatorPackManifestApply: async (payload = {}) => {
      assertPermission(plugin.manifest, 'pack-manifest:write')
      return bridgeImpl.creatorPackManifestApply(plugin, commandId, payload)
    },
    creatorAssetsInspectFrames: async (payload = {}) => {
      assertPermission(plugin.manifest, 'assets:inspect')
      return bridgeImpl.creatorAssetsInspectFrames(plugin, commandId, payload)
    },
    creatorAssetsImportFrames: async (payload = {}) => {
      assertPermission(plugin.manifest, 'assets:generate')
      return bridgeImpl.creatorAssetsImportFrames(plugin, commandId, bridgeState, payload)
    },
    creatorAssetsPickFramesInspect: async (payload = {}) => {
      assertPermission(plugin.manifest, 'assets:inspect')
      return bridgeImpl.creatorAssetsPickFramesInspect(plugin, commandId, payload)
    },
    creatorAssetsPickFramesImport: async (payload = {}) => {
      assertPermission(plugin.manifest, 'assets:generate')
      return bridgeImpl.creatorAssetsPickFramesImport(plugin, commandId, bridgeState, payload)
    },
    creatorPetPackInspectOutput: async (payload = {}) => {
      assertPermission(plugin.manifest, 'pet-pack:import')
      return bridgeImpl.creatorPetPackInspectOutput(plugin, commandId, payload)
    },
    creatorPetPackImportOutput: async (payload = {}) => {
      assertPermission(plugin.manifest, 'pet-pack:import')
      return bridgeImpl.creatorPetPackImportOutput(plugin, commandId, payload)
    },
    creatorModelSettingsRead: async () => {
      assertPermission(plugin.manifest, 'model:image-generate')
      return bridgeImpl.creatorModelSettingsRead(plugin, commandId)
    },
    creatorModelHealthCheck: async () => {
      assertPermission(plugin.manifest, 'model:image-generate')
      return bridgeImpl.creatorModelHealthCheck(plugin, commandId)
    },
    creatorModelImageGenerate: async (payload = {}, options = {}) => {
      assertPermission(plugin.manifest, 'model:image-generate')
      return bridgeImpl.creatorModelImageGenerate(plugin, commandId, bridgeState, payload, options)
    },
    creatorModelVideoGenerate: async (payload = {}, options = {}) => {
      assertPermission(plugin.manifest, 'model:image-generate')
      return bridgeImpl.creatorModelVideoGenerate(plugin, commandId, payload, options)
    },
    creatorHatchPetPlan: async (payload = {}, options = {}) => {
      assertPermission(plugin.manifest, 'model:image-generate')
      return bridgeImpl.creatorHatchPetPlan(plugin, commandId, payload, options)
    },
    creatorHatchPetEvaluate: async (payload = {}, options = {}) => {
      assertPermission(plugin.manifest, 'model:image-generate')
      return bridgeImpl.creatorHatchPetEvaluate(plugin, commandId, bridgeState, payload, options)
    }
  })

  const createPluginServiceBridgeHandlers = (plugin, serviceId) => ({
    ...createPluginPetBridgeHandlers(plugin, `service:${serviceId}`),
    creatorRepair: async (payload = {}, options = {}) => {
      if (plugin.manifest.id !== CREATOR_STUDIO_PLUGIN_ID || serviceId !== 'studio') {
        throw new Error(`Plugin ${plugin.manifest.id} does not have Creator Studio repair ownership`)
      }
      assertPermission(plugin.manifest, 'model:image-generate')
      return bridgeImpl.creatorRepair(plugin, serviceId, payload, options)
    },
    aiChat: async (payload = {}, options = {}) => {
      assertPermission(plugin.manifest, 'ai:chat')
      return bridgeImpl.aiChat(plugin, serviceId, payload, options)
    }
  })

  let healthMonitor = null
  let stopAgentAwarenessAutostartRef = () => {}

  const serviceLifecycle = createPluginServiceLifecycle({
    getPlugins,
    findPluginForService,
    getServiceEntry,
    getEnabledMap,
    assertPluginAllowed,
    assertNativeExecutionAllowed,
    readCreatorNativeApproval,
    captureCreatorApprovalGuard,
    resolveServiceCwd,
    getPluginServiceRuntime,
    setServiceRuntime,
    serviceRuntimeRegistry,
    setupRuntimeRegistry,
    commandRuntimeRegistry,
    serviceBridgeRuntimes,
    commandBridgeRuntimes,
    serviceBridgeServer,
    commandBridgeServer,
    createPluginServiceBridgeHandlers,
    createImGatewayServiceEnv: imGatewaySupport.createImGatewayServiceEnv,
    scheduleServiceHealthCheck: (...args) => healthMonitor.scheduleServiceHealthCheck(...args),
    clearServiceHealthSchedule,
    clearServiceStopTimer,
    stopPluginServiceRuntime,
    stopPluginSetupRuntime,
    stopPluginCommandRuntime,
    ensureStopWaiter,
    resolveStopWaiter,
    createRuntimeView,
    spawnServiceProcess,
    petService,
    appendLog,
    flushLogStore,
    stopAgentAwarenessAutostartMonitor: () => stopAgentAwarenessAutostartRef(),
    serviceStopGracePeriodMs
  })

  healthMonitor = createPluginHealthMonitor({
    fetchImpl,
    healthCheckTimeoutMs,
    setServiceHealthTimer,
    clearServiceHealthTimer,
    findPluginForService,
    getServiceEntry,
    getPluginServiceRuntime,
    getOrCreateServiceRuntime: serviceLifecycle.getOrCreateServiceRuntime,
    getPluginServiceHealthPolicy,
    createRuntimeView,
    appendLog
  })

  const {
    maybeAutostartAgentAwareness,
    pollAgentAwarenessAutostart,
    ensureAgentAwarenessAutostartMonitor,
    stopAgentAwarenessAutostartMonitor
  } = createAgentAwarenessAutostart({
    probeAgentAwarenessActivity,
    setAgentAwarenessAutostartTimer,
    clearAgentAwarenessAutostartTimer,
    agentAwarenessAutostartIntervalMs,
    getPluginDefinition,
    getEnabledMap,
    isNativeExecutionApproved,
    getPluginConfig,
    getPluginServiceRuntime,
    startService: serviceLifecycle.startService,
    appendLog
  })
  stopAgentAwarenessAutostartRef = stopAgentAwarenessAutostartMonitor

  const { createSdk } = createPluginSdkFactory({
    storageStore,
    getPluginConfig,
    assertPermission,
    petService,
    aiService,
    resolveAddress,
    pluginNetworkConnect,
    pluginNetworkTimeoutMs
  })

  const { attachQueuedTriggerProposal } = createTriggerProposalSupport({ actionService, appendLog })

  const { runCommand } = createPluginCommandExecutor({
    projectRoot,
    getPlugins,
    getEnabledMap,
    assertPluginAllowed,
    getPluginConfig,
    createSdk,
    readCreatorNativeApproval,
    captureCreatorApprovalGuard,
    assertNativeExecutionAllowed,
    getCommandEntry,
    resolveCommandCwd,
    commandRuntimeRegistry,
    commandRuntimes,
    commandBridgeRuntimes,
    commandBridgeServer,
    createPluginBridgeHandlers,
    spawnCommandProcess,
    stopRuntimeProcessWithFallback: runtimeStopSupport.stopRuntimeProcessWithFallback,
    resolveStopWaiter,
    appendLog,
    commandProcessTimeoutMs,
    getHatchPetAgentService: () => effectiveHatchPetAgentService,
    videoGenerationModelService,
    attachQueuedTriggerProposal
  })
  runCommandRef = runCommand

  const { runSetup } = createPluginSetupRunner({
    findPluginForService,
    assertNativeExecutionAllowed,
    getSetupEntry,
    getPluginSetupRuntime,
    setSetupRuntime,
    resolveSetupCwd,
    spawnSetupProcess,
    stopRuntimeProcessWithFallback: runtimeStopSupport.stopRuntimeProcessWithFallback,
    resolveStopWaiter,
    createSetupRuntimeView,
    appendLog,
    setupTimeoutMs
  })

  const { openDashboard } = createPluginDashboardLauncher({
    getPluginDefinition,
    assertPluginAllowed,
    isPluginEnabled: (pluginId) => Boolean(getEnabledMap()[pluginId]),
    openExternal,
    getCreatorStudioRepairToken,
    appendLog
  })

  const revokeCreatorNativeExecution = () => {
    creatorApprovalEpoch += 1
    serviceLifecycle.stopPluginCommands(CREATOR_STUDIO_PLUGIN_ID, CREATOR_NATIVE_APPROVAL_REVOKED)
    serviceLifecycle.stopPluginServices(CREATOR_STUDIO_PLUGIN_ID)
    serviceLifecycle.stopPluginSetups(CREATOR_STUDIO_PLUGIN_ID)
  }

  const setEnabled = (pluginId, enabled) => {
    if (enabled) assertPluginAllowed(pluginId)
    if (!enabled) {
      serviceLifecycle.stopPluginCommands(pluginId)
      serviceLifecycle.stopPluginServices(pluginId)
      serviceLifecycle.stopPluginSetups(pluginId)
    }
    const settings = settingsService.get()
    settingsService.save({
      ...settings,
      plugins: {
        ...(settings.plugins || {}),
        enabled: {
          ...(settings.plugins?.enabled || {}),
          [pluginId]: Boolean(enabled)
        }
      }
    })
    appendLog({
      pluginId,
      level: 'info',
      message: enabled ? 'Plugin enabled' : 'Plugin disabled'
    })
    if (enabled && pluginId === AGENT_AWARENESS_PLUGIN_ID) {
      ensureAgentAwarenessAutostartMonitor()
      Promise.resolve().then(() => pollAgentAwarenessAutostart()).catch(() => {})
    }
    return listPlugins().find((plugin) => plugin.id === pluginId)
  }

  // Grant/revoke explicit approval for a plugin to spawn native OS processes
  // (entries.commands / services / setup). Revoking stops any running native
  // processes for that plugin immediately.
  const setNativeExecutionApproved = (pluginId, approved) => {
    if (approved) assertPluginAllowed(pluginId)
    if (!approved && pluginId === CREATOR_STUDIO_PLUGIN_ID) {
      revokeCreatorNativeExecution()
    } else if (!approved) {
      serviceLifecycle.stopPluginCommands(pluginId)
      serviceLifecycle.stopPluginServices(pluginId)
      serviceLifecycle.stopPluginSetups(pluginId)
    }
    const settings = settingsService.get()
    settingsService.save({
      ...settings,
      plugins: {
        ...(settings.plugins || {}),
        nativeExecutionApproved: {
          ...(settings.plugins?.nativeExecutionApproved || {}),
          [pluginId]: Boolean(approved)
        }
      }
    })
    appendLog({
      pluginId,
      level: 'info',
      message: approved ? 'Plugin native execution approved' : 'Plugin native execution revoked'
    })
    if (approved && pluginId === AGENT_AWARENESS_PLUGIN_ID) {
      Promise.resolve().then(() => pollAgentAwarenessAutostart()).catch(() => {})
    }
    return listPlugins().find((plugin) => plugin.id === pluginId)
  }

  const saveConfig = (pluginId, config = {}) => {
    const plugin = getPlugins().find((candidate) => candidate.manifest.id === pluginId)
    if (!plugin) throw new Error(`Plugin not found: ${pluginId}`)
    if (!plugin.configSchema) throw new Error('Plugin does not declare a config schema')
    if (pluginId === IM_GATEWAY_PLUGIN_ID) {
      imGatewaySupport.assertImGatewayRuntimeMutationAllowed('Stop IM Gateway before changing its configuration')
    }
    const normalizedConfig = normalizePluginConfig(plugin.configSchema, config)
    const settings = settingsService.get()
    settingsService.save({
      ...settings,
      plugins: {
        ...(settings.plugins || {}),
        config: {
          ...(settings.plugins?.config || {}),
          [pluginId]: normalizedConfig
        }
      }
    })
    appendLog({ pluginId, level: 'info', message: 'Plugin config saved' })
    if (pluginId === AGENT_AWARENESS_PLUGIN_ID && normalizedConfig.autoStartOnCodexSignal === true) {
      Promise.resolve().then(() => pollAgentAwarenessAutostart()).catch(() => {})
    }
    return listPlugins().find((candidate) => candidate.id === pluginId)
  }

  const saveServiceHealthPolicy = (pluginId, serviceId, policy = {}) => {
    const plugin = findPluginForService(pluginId)
    const serviceEntry = getServiceEntry(plugin, serviceId)
    if (!serviceEntry.health?.url) throw new Error('Plugin service health check is not configured')
    const normalizedPolicy = normalizeServiceHealthPolicy(policy)
    const settings = settingsService.get()
    settingsService.save({
      ...settings,
      plugins: {
        ...(settings.plugins || {}),
        serviceHealthPolicies: {
          ...(settings.plugins?.serviceHealthPolicies || {}),
          [pluginId]: {
            ...(settings.plugins?.serviceHealthPolicies?.[pluginId] || {}),
            [serviceId]: normalizedPolicy
          }
        }
      }
    })

    const runtime = getPluginServiceRuntime(pluginId, serviceId)
    if (runtime) {
      clearServiceHealthSchedule(runtime)
      healthMonitor.scheduleServiceHealthCheck(pluginId, serviceId, runtime, serviceEntry)
    }
    appendLog({
      pluginId,
      commandId: `service:${serviceId}`,
      level: 'info',
      message: normalizedPolicy.enabled ? 'Service health policy saved' : 'Service health policy cleared'
    })
    return listPlugins().find((candidate) => candidate.id === pluginId)
  }

  const getPluginCreatorDataDir = (pluginId) => {
    const plugin = getPluginDefinition(pluginId)
    if (!plugin) throw new Error(`Plugin not found: ${pluginId}`)
    return ensurePluginCreatorDirs(plugin.manifest).dataDir
  }

  const setHatchPetAgentService = (service) => {
    effectiveHatchPetAgentService = service || null
  }

  ensureAgentAwarenessAutostartMonitor()

  return {
    listPlugins,
    setEnabled,
    saveConfig,
    saveServiceHealthPolicy,
    clearStorage,
    runCommand,
    runSetup,
    openDashboard,
    startService: serviceLifecycle.startService,
    stopService: serviceLifecycle.stopService,
    stopPluginRuntime: serviceLifecycle.stopPluginRuntime,
    checkServiceHealth: healthMonitor.checkServiceHealth,
    stopAllServices: serviceLifecycle.stopAllServices,
    getLogs,
    getLogPage,
    exportLogs: exportLogEntries,
    clearLogs,
    setNativeExecutionApproved,
    revokeCreatorNativeExecution,
    maybeAutostartAgentAwareness,
    pollAgentAwarenessAutostart,
    getPluginDefinition,
    getPluginCreatorDataDir,
    setHatchPetAgentService,
    runCreatorSpriteEvaluation: bridgeImpl.runCreatorSpriteEvaluation,
    getImGatewaySecretState: imGatewaySupport.getImGatewaySecretState,
    saveImGatewayTelegramBotToken: imGatewaySupport.saveImGatewayTelegramBotToken,
    clearImGatewayTelegramBotToken: imGatewaySupport.clearImGatewayTelegramBotToken,
    saveImGatewayQqOfficialCredentials: imGatewaySupport.saveImGatewayQqOfficialCredentials,
    clearImGatewayQqOfficialCredentials: imGatewaySupport.clearImGatewayQqOfficialCredentials,
    saveImGatewayWecomCredentials: imGatewaySupport.saveImGatewayWecomCredentials,
    clearImGatewayWecomCredentials: imGatewaySupport.clearImGatewayWecomCredentials
  }
}

module.exports = { createPluginService, readLocalPluginManifests }
