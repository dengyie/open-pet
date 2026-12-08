const { createPluginBridgeKey, createPluginBridgeRunId, createPluginBridgeToken } = require('../plugin-command-bridge-server')
const { ensurePluginCreatorDirs } = require('../plugin-creator-asset-import')
const { AGENT_AWARENESS_PLUGIN_ID, createServiceHealthView, isAgentAwarenessHealthTarget } = require('../plugin-health-monitor')
const { createPluginProcessEnv, resolvePluginProcessLaunch } = require('../plugin-process-support')
const { sanitizePluginCommandText } = require('../plugin-runtime-safety')
const { createAgentAwarenessServiceEnv } = require('./agent-awareness-autostart')
const {
  ACTIVE_SERVICE_STATUSES,
  ACTIVE_SETUP_STATUSES,
  CREATOR_STUDIO_PLUGIN_ID,
  PLUGIN_SERVICE_STOP_GRACE_PERIOD_MS,
  PLUGIN_STOP_ALL_TIMEOUT_MS,
  createPluginServiceKey
} = require('./constants')

const resolveServiceRuntimeDeclaration = (serviceEntry) => {
  const override = serviceEntry.platforms?.[process.platform] || {}
  return {
    command: override.command || serviceEntry.command,
    cwd: override.cwd || serviceEntry.cwd || '.'
  }
}

const awaitShutdownWithTimeout = async (waiters, timeoutMs = PLUGIN_STOP_ALL_TIMEOUT_MS) => {
  const waitForShutdown = Promise.allSettled(waiters)
  await Promise.race([
    waitForShutdown,
    new Promise((resolve) => {
      const timeoutId = setTimeout(resolve, timeoutMs)
      timeoutId?.unref?.()
      waitForShutdown.finally(() => clearTimeout(timeoutId))
    })
  ])
}

/**
 * Create service/runtime lifecycle controllers (`startService`, `stopService`,
 * `stopPluginRuntime`, and `stopAllServices`).
 */
const createPluginServiceLifecycle = ({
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
  createImGatewayServiceEnv,
  scheduleServiceHealthCheck,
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
  stopAgentAwarenessAutostartMonitor,
  serviceStopGracePeriodMs
}) => {
  const pendingServiceStarts = new Set()

  const getOrCreateServiceRuntime = (pluginId, serviceId, serviceEntry) => {
    const existingRuntime = getPluginServiceRuntime(pluginId, serviceId)
    if (existingRuntime) return existingRuntime
    return setServiceRuntime(pluginId, serviceId, {
      pluginId,
      serviceId,
      status: 'stopped',
      pid: 0,
      startedAt: '',
      stoppedAt: '',
      command: '',
      cwd: '',
      exitCode: null,
      signal: '',
      error: '',
      child: null,
      stopTimer: null,
      healthTimer: null,
      healthChecking: false,
      stopGracePeriodMs: Number.isFinite(Number(serviceStopGracePeriodMs)) ? Math.max(0, Number(serviceStopGracePeriodMs)) : PLUGIN_SERVICE_STOP_GRACE_PERIOD_MS,
      health: createServiceHealthView({}, serviceEntry)
    })
  }

  const expireServiceBridgeRuntime = (runtime) => {
    if (!runtime?.bridgeRuntimeKey) return
    serviceBridgeRuntimes.delete(runtime.bridgeRuntimeKey)
    runtime.bridgeRuntimeKey = ''
    serviceBridgeServer.unrefWhenIdle()
  }

  const expirePluginServiceBridgeRuntimes = (pluginId) => {
    for (const runtime of serviceRuntimeRegistry.listRuntimes()) {
      if (runtime?.pluginId === pluginId) expireServiceBridgeRuntime(runtime)
    }
  }

  const stopPluginServices = (pluginId, options = {}) => {
    expirePluginServiceBridgeRuntimes(pluginId)
    serviceRuntimeRegistry.stopPlugin(pluginId, options)
    if (pluginId === AGENT_AWARENESS_PLUGIN_ID) petService.clearIntentSource?.('agent-awareness')
  }

  const stopPluginSetups = (pluginId, options = {}) => {
    setupRuntimeRegistry.stopPlugin(pluginId, options)
  }

  const stopPluginCommands = (pluginId, options = {}) => {
    commandRuntimeRegistry.stopPlugin(pluginId, options)
  }

  const stopPluginRuntime = async (pluginId, options = {}) => {
    if (!pluginId) return { ok: true }
    const setupWaiters = setupRuntimeRegistry.listRuntimes()
      .filter((runtime) => runtime?.pluginId === pluginId && ACTIVE_SETUP_STATUSES.has(runtime?.status))
      .map((runtime) => ensureStopWaiter(runtime))
      .filter(Boolean)
    const commandWaiters = commandRuntimeRegistry.listRuntimes()
      .filter((runtime) => runtime?.pluginId === pluginId && ACTIVE_SETUP_STATUSES.has(runtime?.status))
      .map((runtime) => ensureStopWaiter(runtime))
      .filter(Boolean)
    const serviceWaiters = serviceRuntimeRegistry.listRuntimes()
      .filter((runtime) => runtime?.pluginId === pluginId && ACTIVE_SERVICE_STATUSES.has(runtime?.status))
      .map((runtime) => ensureStopWaiter(runtime))
      .filter(Boolean)

    stopPluginCommands(pluginId, options)
    stopPluginServices(pluginId, options)
    stopPluginSetups(pluginId, options)

    await awaitShutdownWithTimeout([...serviceWaiters, ...setupWaiters, ...commandWaiters])
    return { ok: true }
  }

  const startService = (pluginId, serviceId) => {
    const commandId = `service:${serviceId || ''}`
    const serviceStartKey = createPluginServiceKey(pluginId, serviceId)
    const readLiveApproval = pluginId === CREATOR_STUDIO_PLUGIN_ID && readCreatorNativeApproval
    const assertCreatorApprovalCurrent = captureCreatorApprovalGuard(pluginId)
    let plugin
    let serviceEntry
    let declaration
    let file
    let args
    let runAsNode = false
    let cwd
    let existingRuntime
    try {
      plugin = findPluginForService(pluginId)
      if (!readLiveApproval) assertNativeExecutionAllowed(plugin.manifest)
      serviceEntry = getServiceEntry(plugin, serviceId)
      existingRuntime = getPluginServiceRuntime(pluginId, serviceId)
      if (ACTIVE_SERVICE_STATUSES.has(existingRuntime?.status)) throw new Error('Plugin service is already running')
      if (pendingServiceStarts.has(serviceStartKey)) throw new Error('Plugin service is already running')
      declaration = resolveServiceRuntimeDeclaration(serviceEntry)
      ;({ file, args, runAsNode } = resolvePluginProcessLaunch(declaration.command))
      cwd = resolveServiceCwd(plugin.manifest, declaration.cwd)
    } catch (error) {
      appendLog({ pluginId, commandId, level: 'error', message: sanitizePluginCommandText(error?.message || 'Service start failed') })
      throw error
    }

    pendingServiceStarts.add(serviceStartKey)
    return (async () => {
      let bridgeRuntimeKey = ''
      try {
        const approved = readLiveApproval ? (await readLiveApproval(pluginId)) === true : undefined
        assertCreatorApprovalCurrent?.()
        if (readLiveApproval) assertNativeExecutionAllowed(plugin.manifest, approved)
        await serviceBridgeServer.ensureStarted()
        assertCreatorApprovalCurrent?.()
        assertPluginAllowed(plugin.manifest)
        assertNativeExecutionAllowed(plugin.manifest, approved)
        if (!getEnabledMap()[pluginId]) throw new Error('Plugin is disabled')
        if (ACTIVE_SERVICE_STATUSES.has(getPluginServiceRuntime(pluginId, serviceId)?.status)) {
          throw new Error('Plugin service is already running')
        }
        const bridgeRunId = createPluginBridgeRunId()
        const bridgeToken = createPluginBridgeToken()
        bridgeRuntimeKey = createPluginBridgeKey(pluginId, serviceId, bridgeRunId)
        const bridgeBaseUrl = serviceBridgeServer.createBridgeBaseUrl({
          pluginId,
          runtimeId: serviceId,
          runId: bridgeRunId
        })
        const bridgeHandlers = createPluginServiceBridgeHandlers(plugin, serviceId, bridgeRunId)
        serviceBridgeRuntimes.set(bridgeRuntimeKey, {
          pluginId,
          serviceId,
          runId: bridgeRunId,
          token: bridgeToken,
          status: 'running',
          logCommandId: commandId,
          handlers: bridgeHandlers
        })
        const serviceDirs = ensurePluginCreatorDirs(plugin.manifest)
        const child = spawnServiceProcess(file, args, {
          cwd,
          detached: true,
          env: {
            ...createPluginProcessEnv({ runAsNode }),
            OPENPET_DATA_DIR: serviceDirs.dataDir,
            OPENPET_CACHE_DIR: serviceDirs.cacheDir,
            OPENPET_LOG_DIR: serviceDirs.logDir,
            ...createAgentAwarenessServiceEnv({ pluginId, serviceId }),
            OPENPET_SERVICE_BRIDGE_URL: bridgeBaseUrl,
            OPENPET_SERVICE_BRIDGE_TOKEN: bridgeToken,
            ...createImGatewayServiceEnv(plugin, serviceId)
          },
          shell: false,
          stdio: ['ignore', 'pipe', 'pipe'],
          windowsHide: true
        })
        const runtime = setServiceRuntime(pluginId, serviceId, {
          pluginId,
          serviceId,
          status: 'running',
          pid: Number(child.pid) || 0,
          startedAt: new Date().toISOString(),
          stoppedAt: '',
          command: declaration.command,
          cwd,
          exitCode: null,
          signal: '',
          error: '',
          child,
          stopTimer: null,
          stopCompleted: null,
          resolveStopCompleted: null,
          healthTimer: null,
          healthChecking: false,
          bridgeRuntimeKey,
          stopGracePeriodMs: Number.isFinite(Number(serviceStopGracePeriodMs)) ? Math.max(0, Number(serviceStopGracePeriodMs)) : PLUGIN_SERVICE_STOP_GRACE_PERIOD_MS,
          health: existingRuntime?.health || createServiceHealthView({}, serviceEntry)
        })

        child.stdout?.on?.('data', (chunk) => {
          const message = sanitizePluginCommandText(chunk)
          if (message) appendLog({ pluginId, commandId, level: 'info', message: `Service stdout: ${message}`.slice(0, 500), deferSave: true })
        })
        child.stderr?.on?.('data', (chunk) => {
          const message = sanitizePluginCommandText(chunk)
          if (message) appendLog({ pluginId, commandId, level: 'error', message: `Service stderr: ${message}`.slice(0, 500), deferSave: true })
        })
        child.on?.('error', (error) => {
          expireServiceBridgeRuntime(runtime)
          clearServiceHealthSchedule(runtime)
          runtime.status = 'failed'
          runtime.error = sanitizePluginCommandText(error?.message || 'Plugin service failed')
          runtime.stoppedAt = new Date().toISOString()
          resolveStopWaiter(runtime)
          appendLog({ pluginId, commandId, level: 'error', message: runtime.error })
        })
        child.on?.('exit', (code, signal) => {
          expireServiceBridgeRuntime(runtime)
          clearServiceStopTimer(runtime)
          clearServiceHealthSchedule(runtime)
          const stoppedByRequest = runtime.status === 'stopping'
          let forcedStop = false
          if (runtime.status === 'stopping') {
            forcedStop = /force kill/i.test(String(runtime.error || ''))
            const windowsTaskkillExit = process.platform === 'win32' && Number(code) === 1 && !signal
            runtime.status = forcedStop
              ? 'failed'
              : (Number.isFinite(Number(code)) && Number(code) !== 0 && !signal && !windowsTaskkillExit ? 'failed' : 'stopped')
          } else if (runtime.status === 'running') {
            runtime.status = code === 0 && !signal ? 'exited' : 'failed'
          }
          runtime.exitCode = Number.isFinite(Number(code)) ? Number(code) : null
          runtime.signal = signal || ''
          runtime.child = null
          runtime.stoppedAt = runtime.stoppedAt || new Date().toISOString()
          resolveStopWaiter(runtime)
          if (stoppedByRequest) {
            appendLog({
              pluginId,
              commandId,
              level: runtime.status === 'failed' ? 'error' : 'info',
              message: runtime.status === 'stopped'
                ? 'Service stopped'
                : (forcedStop ? 'Service exited after force stop' : 'Service exited')
            })
          } else {
            appendLog({
              pluginId,
              commandId,
              level: runtime.status === 'failed' ? 'error' : 'info',
              message: 'Service exited'
            })
          }
        })

        appendLog({ pluginId, commandId, level: 'info', message: 'Service started' })
        scheduleServiceHealthCheck(pluginId, serviceId, runtime, serviceEntry)
        return {
          ok: true,
          pluginId,
          serviceId,
          runtime: createRuntimeView(runtime, serviceEntry)
        }
      } catch (error) {
        if (typeof bridgeRuntimeKey === 'string' && bridgeRuntimeKey) {
          serviceBridgeRuntimes.delete(bridgeRuntimeKey)
        }
        appendLog({ pluginId, commandId, level: 'error', message: sanitizePluginCommandText(error?.message || 'Service start failed') })
        throw error
      } finally {
        pendingServiceStarts.delete(serviceStartKey)
      }
    })()
  }

  const stopService = (pluginId, serviceId) => {
    const plugin = getPlugins().find((candidate) => candidate.manifest.id === pluginId)
    if (!plugin) throw new Error(`Plugin not found: ${pluginId}`)
    const serviceEntry = getServiceEntry(plugin, serviceId)
    const runtime = getPluginServiceRuntime(pluginId, serviceId)
    if (!runtime || runtime.status !== 'running') throw new Error('Plugin service is not running')
    expireServiceBridgeRuntime(runtime)
    stopPluginServiceRuntime(pluginId, serviceId, runtime)
    if (isAgentAwarenessHealthTarget({ pluginId, serviceId })) petService.clearIntentSource?.('agent-awareness')
    return {
      ok: true,
      pluginId,
      serviceId,
      runtime: createRuntimeView(runtime, serviceEntry)
    }
  }

  const stopAllServices = async () => {
    stopAgentAwarenessAutostartMonitor()
    try {
      const setupWaiters = setupRuntimeRegistry.listRuntimes()
        .filter((runtime) => runtime?.status === 'running')
        .map((runtime) => ensureStopWaiter(runtime))
        .filter(Boolean)
      const commandWaiters = commandRuntimeRegistry.listRuntimes()
        .filter((runtime) => runtime?.status === 'running')
        .map((runtime) => ensureStopWaiter(runtime))
        .filter(Boolean)

      for (const runtime of serviceRuntimeRegistry.listRuntimes()) {
        stopPluginServiceRuntime(runtime.pluginId, runtime.serviceId, runtime, { log: false })
      }
      for (const runtime of setupRuntimeRegistry.listRuntimes()) {
        stopPluginSetupRuntime(runtime.pluginId, runtime.setupId, runtime, { log: false })
      }
      for (const runtime of commandRuntimeRegistry.listRuntimes()) {
        stopPluginCommandRuntime(runtime.pluginId, runtime.commandId, runtime, { log: false })
      }

      const serviceWaiters = serviceRuntimeRegistry.listRuntimes()
        .filter((runtime) => runtime?.status === 'stopping' && runtime.stopCompleted instanceof Promise)
        .map((runtime) => runtime.stopCompleted)

      // Wait for runtimes to exit before closing bridge servers so gracefully stopping
      // plugins can still flush final state without getting rejected or 401.
      await awaitShutdownWithTimeout([...serviceWaiters, ...setupWaiters, ...commandWaiters])
    } finally {
      for (const runtime of serviceRuntimeRegistry.listRuntimes()) {
        expireServiceBridgeRuntime(runtime)
      }
      flushLogStore()
      commandBridgeRuntimes.clear()
      serviceBridgeRuntimes.clear()
      commandBridgeServer.close()
      serviceBridgeServer.close()
    }

    return { ok: true }
  }

  return {
    getOrCreateServiceRuntime,
    expireServiceBridgeRuntime,
    expirePluginServiceBridgeRuntimes,
    startService,
    stopService,
    stopPluginServices,
    stopPluginSetups,
    stopPluginCommands,
    stopPluginRuntime,
    stopAllServices
  }
}

module.exports = {
  resolveServiceRuntimeDeclaration,
  createPluginServiceLifecycle
}
