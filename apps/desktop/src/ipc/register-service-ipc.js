const { IPC } = require('../shared/ipc-channels')
const { validateAlias } = require('../sidecar/remote-backend')
const { REMOTE_BACKEND_SESSION_SECRET_ID } = require('../services/secret-service')

const registerServiceIpc = ({
  ipcMainService,
  petService,
  localHttpService,
  normalizeLocalHttpConfig,
  createLocalHttpToken,
  createServiceStatusView,
  secretService = null,
  sidecarRuntimeCoordinator = null,
  fetchImpl = globalThis.fetch
}) => {
  const sidecarConfigured = sidecarRuntimeCoordinator !== null
  const getBackend = () => sidecarRuntimeCoordinator?.getBackend?.() || null

  const requestSidecar = async (path, method = 'GET', body) => {
    const backend = getBackend()
    if (!backend || typeof fetchImpl !== 'function') throw new Error('sidecar unavailable')
    const response = await fetchImpl(`${backend.baseUrl}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${backend.sessionToken}`,
        accept: 'application/json',
        ...(body === undefined ? {} : { 'content-type': 'application/json' })
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) })
    })
    const text = await response.text()
    let payload
    try { payload = JSON.parse(text) } catch { throw new Error(`sidecar returned invalid JSON (${response.status})`) }
    if (!response.ok || payload?.ok !== true) {
      throw new Error(payload?.error?.message || `sidecar request failed (${response.status})`)
    }
    return payload.data
  }

  const createServiceStatus = (config, runtime) => {
    const safeConfig = { ...(config || {}) }
    delete safeConfig.remoteSessionSecret
    delete safeConfig.clearRemoteSessionSecret
    delete safeConfig.hasRemoteSessionSecret
    if (secretService) safeConfig.hasRemoteSessionSecret = Boolean(secretService.getSecretValue?.(REMOTE_BACKEND_SESSION_SECRET_ID))
    const safeRuntime = { ...(runtime || {}) }
    const connectionStatus = sidecarRuntimeCoordinator?.getState?.()?.status
    if (['starting', 'ready', 'degraded', 'stopped'].includes(connectionStatus)) {
      safeRuntime.backendConnectionStatus = connectionStatus
    }
    return createServiceStatusView(safeConfig, safeRuntime)
  }

  const requestSidecarStatus = async () => {
    try {
      return await requestSidecar('/service/status')
    } catch (error) {
      if (sidecarRuntimeCoordinator?.getState?.()?.status === 'ready') throw error
      return null
    }
  }

  const createSidecarStatusView = async () => {
    const config = petService.getSettings().localHttp
    const runtime = await requestSidecarStatus()
    return createServiceStatus(config, runtime)
  }

  const getSidecarServiceConfig = (config) => ({
    enabled: Boolean(config.enabled),
    host: config.host,
    port: config.port,
    token: config.token
  })

  const backendTargetChanged = (current, next) => {
    const currentMode = current?.backendMode === 'remote' ? 'remote' : 'local'
    if (currentMode !== next.backendMode) return true
    return next.backendMode === 'remote' && (
      (typeof current?.sshAlias === 'string' ? current.sshAlias : '') !== next.sshAlias
      || (Number(current?.backendPort) || 48330) !== next.backendPort
    )
  }

  const getServiceStatusView = () => sidecarConfigured
    ? createSidecarStatusView()
    : createServiceStatus(petService.getSettings().localHttp, localHttpService.getStatus())

  ipcMainService.handle(IPC.SERVICE_GET_STATUS, getServiceStatusView)
  ipcMainService.handle(IPC.SERVICE_GET_LOGS, (_event, filters) => sidecarConfigured
    ? requestSidecar(`/service/logs?${new URLSearchParams(filters || {})}`)
    : localHttpService.getLogPage(filters))
  ipcMainService.handle(IPC.SERVICE_EXPORT_LOGS, (_event, filters) => sidecarConfigured
    ? requestSidecar(`/service/logs?operation=export&${new URLSearchParams(filters || {})}`)
    : localHttpService.exportLogs(filters))
  ipcMainService.handle(IPC.SERVICE_CLEAR_LOGS, () => sidecarConfigured
    ? requestSidecar('/service/logs', 'DELETE')
    : localHttpService.clearLogs())

  const saveLocalHttpSettings = (nextConfig) => (
    typeof petService.updateSettings === 'function'
      ? petService.updateSettings((latestSettings = {}) => ({ ...latestSettings, localHttp: nextConfig }))
      : petService.saveSettings({ ...petService.getSettings(), localHttp: nextConfig })
  )

  ipcMainService.handle(IPC.SERVICE_ROTATE_TOKEN, async () => {
    const currentSettings = petService.getSettings()
    const nextConfig = normalizeLocalHttpConfig(currentSettings.localHttp, {
      ...currentSettings.localHttp,
      token: createLocalHttpToken()
    })
    let runtime
    if (sidecarConfigured) {
      await requestSidecar('/service/token/rotate', 'POST', { token: nextConfig.token })
      runtime = await requestSidecarStatus()
    } else {
      runtime = nextConfig.enabled ? await localHttpService.start(nextConfig) : localHttpService.getStatus()
    }
    const savedSettings = saveLocalHttpSettings(nextConfig)
    return createServiceStatus(savedSettings.localHttp, sidecarConfigured ? runtime : (localHttpService.getStatus() || runtime))
  })

  // Serialize full sidecar restarts: overlapping SAVE_CONFIG calls (double-click
  // while the remote backend is reconnecting) would each run stop()→start(),
  // bumping the coordinator generation and killing the in-flight spawn — a
  // spawn/kill storm costing a remote health timeout per cycle.
  let sidecarRestartChain = Promise.resolve()
  const restartSidecarOnce = async () => {
    const previous = sidecarRestartChain
    let release
    sidecarRestartChain = new Promise((resolve) => { release = resolve })
    await previous.catch(() => {})
    try {
      await sidecarRuntimeCoordinator.stop()
      await sidecarRuntimeCoordinator.start()
    } finally {
      release()
    }
  }

  ipcMainService.handle(IPC.SERVICE_SAVE_CONFIG, async (_event, config) => {
    const currentSettings = petService.getSettings()
    const rawConfig = config && typeof config === 'object' && !Array.isArray(config) ? { ...config } : {}
    if (rawConfig.remoteSessionSecret !== undefined && typeof rawConfig.remoteSessionSecret !== 'string') {
      throw new TypeError('remote Backend session token must be a string')
    }
    if (rawConfig.clearRemoteSessionSecret !== undefined && typeof rawConfig.clearRemoteSessionSecret !== 'boolean') {
      throw new TypeError('clearRemoteSessionSecret must be a boolean')
    }
    const rawRemoteSessionSecret = rawConfig.remoteSessionSecret
    const remoteSessionSecret = typeof rawRemoteSessionSecret === 'string' ? rawRemoteSessionSecret : ''
    const clearRemoteSessionSecret = rawConfig.clearRemoteSessionSecret === true
    const hasRemoteSessionSecretInput = Object.hasOwn(rawConfig, 'remoteSessionSecret')
    delete rawConfig.remoteSessionSecret
    delete rawConfig.clearRemoteSessionSecret
    delete rawConfig.hasRemoteSessionSecret
    if (remoteSessionSecret && clearRemoteSessionSecret) throw new TypeError('set or clear the remote Backend session token, not both')
    if (hasRemoteSessionSecretInput && remoteSessionSecret.length > 0 && !remoteSessionSecret.trim()) {
      throw new TypeError('remote Backend session token cannot contain only whitespace')
    }
    if (remoteSessionSecret.length > 8192) throw new TypeError('remote Backend session token is too long')
    const nextConfig = normalizeLocalHttpConfig(currentSettings.localHttp, rawConfig)
    delete nextConfig.remoteSessionSecret
    delete nextConfig.clearRemoteSessionSecret
    delete nextConfig.hasRemoteSessionSecret
    nextConfig.backendMode = nextConfig.backendMode === 'remote' ? 'remote' : 'local'
    const configuredSshAlias = typeof rawConfig.sshAlias === 'string'
      ? rawConfig.sshAlias.trim()
      : (typeof currentSettings.localHttp?.sshAlias === 'string' ? currentSettings.localHttp.sshAlias.trim() : '')
    nextConfig.sshAlias = configuredSshAlias === 'gz-cvm' ? '' : configuredSshAlias
    if (nextConfig.backendMode === 'remote') {
      if (!nextConfig.sshAlias) throw new TypeError('remote Backend SSH alias is required')
      validateAlias(nextConfig.sshAlias)
    }
    const configuredBackendPort = nextConfig.backendPort === undefined || nextConfig.backendPort === null || nextConfig.backendPort === ''
      ? currentSettings.localHttp?.backendPort || 48330
      : Number(nextConfig.backendPort)
    const validBackendPort = Number.isInteger(configuredBackendPort) && configuredBackendPort >= 1 && configuredBackendPort <= 65535
    if (nextConfig.backendMode === 'remote' && !validBackendPort) {
      throw new TypeError('remote Backend host port must be between 1 and 65535')
    }
    nextConfig.backendPort = validBackendPort ? configuredBackendPort : 48330
    const previousRemoteSessionSecret = secretService?.getSecretValue?.(REMOTE_BACKEND_SESSION_SECRET_ID) || ''
    const remoteSessionSecretChanged = remoteSessionSecret
      ? remoteSessionSecret !== previousRemoteSessionSecret
      : clearRemoteSessionSecret && Boolean(previousRemoteSessionSecret)
    let remoteSessionSecretPersisted = false
    const persistRemoteSessionSecret = () => {
      if (remoteSessionSecretPersisted || !remoteSessionSecretChanged) return
      if (!secretService) throw new Error('Shell secret storage is unavailable for remote Backend credentials')
      if (remoteSessionSecret) {
        if (typeof secretService.setSecret !== 'function') throw new Error('Shell secret storage cannot save remote Backend credentials')
        secretService.setSecret({ id: REMOTE_BACKEND_SESSION_SECRET_ID, value: remoteSessionSecret, label: 'Resident Backend session' })
      } else if (typeof secretService.deleteSecret === 'function') {
        secretService.deleteSecret(REMOTE_BACKEND_SESSION_SECRET_ID)
      } else {
        throw new Error('Shell secret storage cannot clear remote Backend credentials')
      }
      remoteSessionSecretPersisted = true
    }
    let runtime
    if (sidecarConfigured) {
      const coordinatorState = sidecarRuntimeCoordinator.getState?.()
      const reconnectingUnavailableBackend = coordinatorState && coordinatorState.status !== 'ready'
      if (backendTargetChanged(currentSettings.localHttp, nextConfig) || reconnectingUnavailableBackend || (nextConfig.backendMode === 'remote' && remoteSessionSecretChanged)) {
        persistRemoteSessionSecret()
        const savedSettings = saveLocalHttpSettings(nextConfig)
        await restartSidecarOnce()
        runtime = await requestSidecarStatus()
        return createServiceStatus(savedSettings.localHttp, runtime)
      }
      await requestSidecar('/service/config', 'PUT', getSidecarServiceConfig(nextConfig))
      runtime = await requestSidecarStatus()
    } else {
      persistRemoteSessionSecret()
      runtime = nextConfig.enabled ? await localHttpService.start(nextConfig) : await localHttpService.stop()
    }
    const savedSettings = saveLocalHttpSettings(nextConfig)
    persistRemoteSessionSecret()
    return createServiceStatus(savedSettings.localHttp, sidecarConfigured ? runtime : (localHttpService.getStatus() || runtime))
  })
}

module.exports = { registerServiceIpc }
