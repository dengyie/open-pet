const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const {
  IM_GATEWAY_PLUGIN_ID,
  IM_GATEWAY_SERVICE_ID,
  IM_GATEWAY_TELEGRAM_BOT_TOKEN_SECRET_ID,
  IM_GATEWAY_QQ_APP_ID_SECRET_ID,
  IM_GATEWAY_QQ_CLIENT_SECRET_SECRET_ID,
  IM_GATEWAY_WECOM_CORP_SECRET_ID,
  IM_GATEWAY_WECOM_TOKEN_SECRET_ID,
  IM_GATEWAY_WECOM_ENCODING_AES_KEY_SECRET_ID,
  IM_GATEWAY_HEALTH_MESSAGES,
  isImGatewayHealthTarget,
  isImGatewayHealthBody,
  summarizeImGatewayHealthBody,
  formatImGatewayHealthLogDetail,
  readImGatewaySecretState,
  createPluginImGatewaySupport
} = require('../../apps/desktop/src/services/plugin-im-gateway-support')

const {
  MAX_PLUGIN_ASSET_IMPORT_FRAMES,
  MAX_PLUGIN_ASSET_IMPORT_FRAME_PIXELS,
  MAX_PLUGIN_ASSET_IMPORT_TOTAL_PIXELS,
  MAX_PLUGIN_ASSET_IMPORT_BYTES,
  assertCreatorAssetImportWithinLimits,
  ensurePluginCreatorDirs,
  resolvePluginAssetPath,
  resolvePluginDataPath,
  sanitizeCreatorModelReferenceImages,
  normalizeCreatorImageTraceContext,
  createCreatorAssetImportSupport
} = require('../../apps/desktop/src/services/plugin-creator-asset-import')

const {
  PLUGIN_SERVICE_HEALTH_TIMEOUT_MS,
  MIN_PLUGIN_SERVICE_HEALTH_INTERVAL_MS,
  DEFAULT_PLUGIN_SERVICE_HEALTH_INTERVAL_MS,
  MAX_PLUGIN_SERVICE_HEALTH_INTERVAL_MS,
  AGENT_AWARENESS_PLUGIN_ID,
  AGENT_AWARENESS_SERVICE_ID,
  sanitizePluginHealthDetailLabel,
  sanitizePluginHealthDetailValue,
  createServiceHealthView,
  summarizeAgentAwarenessHealthBody,
  createAgentAwarenessHealthDetails,
  formatServiceHealthLogMessage,
  normalizeServiceHealthUrl,
  probeServiceHealthEndpoint,
  createPluginHealthMonitor
} = require('../../apps/desktop/src/services/plugin-health-monitor')

const {
  STORAGE_KEY_PATTERN,
  MAX_PLUGIN_STORAGE_BYTES,
  MAX_PLUGIN_STORAGE_VALUE_BYTES,
  assertStorageKey,
  assertStorageValueSize,
  assertStorageSize,
  createPluginStorageStore
} = require('../../apps/desktop/src/services/plugin-storage-store')

const {
  CREATOR_STUDIO_PLUGIN_ID,
  isLoopbackDashboardHost,
  findPluginDashboardEntry,
  normalizeDashboardQuery,
  validateDashboardUrl,
  buildDashboardUrl,
  buildDashboardLaunchDescriptor,
  createPluginDashboardLauncher
} = require('../../apps/desktop/src/services/plugin-dashboard-launcher')

const createTempDir = (prefix) => fs.mkdtempSync(path.join(os.tmpdir(), prefix))

const createMemorySecretService = ({ failOnId = '' } = {}) => {
  const store = new Map()
  return {
    store,
    getSecretValue: (id) => store.get(id) || '',
    setSecret: ({ id, value }) => {
      if (failOnId && id === failOnId) {
        throw new Error(`Simulated failure writing ${id}`)
      }
      store.set(id, value)
    },
    deleteSecret: (id) => {
      if (failOnId && id === failOnId) {
        throw new Error(`Simulated failure deleting ${id}`)
      }
      store.delete(id)
    }
  }
}

test('IM Gateway support maps adapter health priorities, warnings, and error codes', () => {
  assert.equal(IM_GATEWAY_PLUGIN_ID, 'openpet.im-gateway')
  assert.equal(IM_GATEWAY_SERVICE_ID, 'im-gateway')
  assert.equal(IM_GATEWAY_HEALTH_MESSAGES.get('missing-token'), 'Telegram token missing')
  assert.equal(isImGatewayHealthTarget({ pluginId: IM_GATEWAY_PLUGIN_ID, serviceId: IM_GATEWAY_SERVICE_ID }), true)
  assert.equal(isImGatewayHealthTarget({ pluginId: 'other.plugin', serviceId: IM_GATEWAY_SERVICE_ID }), false)
  assert.equal(isImGatewayHealthBody({ service: IM_GATEWAY_PLUGIN_ID, adapters: {} }), true)
  assert.equal(isImGatewayHealthBody({ service: 'other', adapters: {} }), false)

  assert.deepEqual(summarizeImGatewayHealthBody({
    service: IM_GATEWAY_PLUGIN_ID,
    adapters: {
      telegram: { enabled: true, status: 'connected' },
      'qq-official': { enabled: true, status: 'failed', lastErrorCode: 'missing-credentials' },
      wecom: { enabled: false, status: 'disabled' }
    }
  }), {
    healthy: false,
    logLevel: 'error',
    message: 'QQ Official credentials missing'
  })

  assert.deepEqual(summarizeImGatewayHealthBody({
    service: IM_GATEWAY_PLUGIN_ID,
    adapters: {
      telegram: { enabled: true, status: 'running', lastDiagnosticCode: 'allowlist-miss' }
    }
  }), {
    healthy: true,
    logLevel: 'warn',
    message: 'Recent Telegram message blocked by allowlist'
  })

  assert.deepEqual(summarizeImGatewayHealthBody({
    service: IM_GATEWAY_PLUGIN_ID,
    adapters: {
      wecom: { enabled: true, status: 'connected', lastErrorCode: 'handler-overloaded' }
    }
  }), {
    healthy: true,
    logLevel: 'warn',
    message: 'WeCom handler capacity exceeded'
  })

  assert.equal(formatImGatewayHealthLogDetail('HTTP 503'), 'HTTP 503')
  assert.equal(formatImGatewayHealthLogDetail('Telegram token missing'), 'Telegram token missing')
  const redacted = formatImGatewayHealthLogDetail('Bearer supersecretvalue123456')
  assert.doesNotMatch(redacted, /supersecretvalue123456/)
})

test('IM Gateway support manages credential state, runtime guards, rollback, and service env', () => {
  const secretService = createMemorySecretService()
  let runtimeStatus = 'stopped'
  const logs = []

  const support = createPluginImGatewaySupport({
    secretService,
    getPluginServiceRuntime: () => ({ status: runtimeStatus }),
    activeServiceStatuses: new Set(['starting', 'running', 'stopping']),
    getPluginConfig: () => ({ wecomCorpId: 'corp-123', allowedUsers: ['u1'] }),
    appendLog: (entry) => logs.push(entry)
  })

  assert.deepEqual(readImGatewaySecretState(secretService), {
    hasTelegramBotToken: false,
    hasQqOfficialAppId: false,
    hasQqOfficialClientSecret: false,
    hasQqOfficialCredentials: false,
    hasWecomCredentials: false
  })

  const afterSave = support.saveImGatewayTelegramBotToken('  bot-token-123  ')
  assert.equal(afterSave.hasTelegramBotToken, true)
  assert.equal(secretService.getSecretValue(IM_GATEWAY_TELEGRAM_BOT_TOKEN_SECRET_ID), 'bot-token-123')

  support.saveImGatewayQqOfficialCredentials({ appId: 'qq-app', clientSecret: 'qq-sec' })
  support.saveImGatewayWecomCredentials({
    corpSecret: 'wc-corp-sec',
    token: 'wc-token',
    encodingAesKey: 'wc-aes'
  })

  const env = support.createImGatewayServiceEnv({
    manifest: { id: IM_GATEWAY_PLUGIN_ID },
    configSchema: {}
  }, IM_GATEWAY_SERVICE_ID)
  assert.equal(env.OPENPET_IM_TELEGRAM_BOT_TOKEN, 'bot-token-123')
  assert.equal(env.OPENPET_IM_QQ_APP_ID, 'qq-app')
  assert.equal(env.OPENPET_IM_QQ_CLIENT_SECRET, 'qq-sec')
  assert.equal(env.OPENPET_IM_WECOM_CORP_ID, 'corp-123')
  assert.equal(env.OPENPET_IM_WECOM_CORP_SECRET, 'wc-corp-sec')
  assert.equal(env.OPENPET_IM_WECOM_TOKEN, 'wc-token')
  assert.equal(env.OPENPET_IM_WECOM_ENCODING_AES_KEY, 'wc-aes')
  assert.deepEqual(support.createImGatewayServiceEnv({ manifest: { id: 'other' } }, 'svc'), {})

  runtimeStatus = 'running'
  assert.throws(() => support.saveImGatewayTelegramBotToken('next'), /Stop IM Gateway/)
  assert.throws(() => support.clearImGatewayWecomCredentials(), /Stop IM Gateway/)

  // Verify rollback on partial credential write failure
  const failingSecrets = createMemorySecretService({ failOnId: IM_GATEWAY_QQ_CLIENT_SECRET_SECRET_ID })
  failingSecrets.setSecret({ id: IM_GATEWAY_QQ_APP_ID_SECRET_ID, value: 'prev-app' })
  const rollbackSupport = createPluginImGatewaySupport({
    secretService: failingSecrets,
    getPluginServiceRuntime: () => ({ status: 'stopped' }),
    activeServiceStatuses: new Set(['running']),
    getPluginConfig: () => ({}),
    appendLog: () => {}
  })
  assert.throws(() => {
    rollbackSupport.saveImGatewayQqOfficialCredentials({ appId: 'new-app', clientSecret: 'new-sec' })
  }, /Simulated failure/)
  assert.equal(failingSecrets.getSecretValue(IM_GATEWAY_QQ_APP_ID_SECRET_ID), 'prev-app')
  assert.equal(failingSecrets.getSecretValue(IM_GATEWAY_QQ_CLIENT_SECRET_SECRET_ID), '')
  assert.equal(logs.length, 3)

  // Ensure constants exported for WeCom token/AES keys remain non-empty
  assert.ok(IM_GATEWAY_WECOM_CORP_SECRET_ID)
  assert.ok(IM_GATEWAY_WECOM_TOKEN_SECRET_ID)
  assert.ok(IM_GATEWAY_WECOM_ENCODING_AES_KEY_SECRET_ID)
})

test('Creator asset import enforces frame, pixel, and byte limits and validates paths', async (t) => {
  const tempRoot = createTempDir('openpet-creator-asset-mod-')
  t.after(() => fs.rmSync(tempRoot, { recursive: true, force: true }))

  assert.equal(MAX_PLUGIN_ASSET_IMPORT_FRAMES, 240)
  assert.equal(MAX_PLUGIN_ASSET_IMPORT_FRAME_PIXELS, 1024 * 1024)
  assert.equal(MAX_PLUGIN_ASSET_IMPORT_TOTAL_PIXELS, 48 * 1000 * 1000)
  assert.equal(MAX_PLUGIN_ASSET_IMPORT_BYTES, 50 * 1024 * 1024)

  const framesDir = path.join(tempRoot, 'plugin', 'assets', 'wave')
  fs.mkdirSync(framesDir, { recursive: true })
  fs.writeFileSync(path.join(framesDir, '01.png'), Buffer.alloc(16))

  assert.doesNotThrow(() => assertCreatorAssetImportWithinLimits({
    valid: true,
    frameCount: 2,
    maxWidth: 128,
    maxHeight: 128
  }, framesDir))

  assert.throws(() => assertCreatorAssetImportWithinLimits({
    valid: false,
    errors: ['bad frame']
  }), /bad frame/)

  assert.throws(() => assertCreatorAssetImportWithinLimits({
    valid: true,
    frameCount: MAX_PLUGIN_ASSET_IMPORT_FRAMES + 1,
    maxWidth: 32,
    maxHeight: 32
  }), /too many frames/)

  assert.throws(() => assertCreatorAssetImportWithinLimits({
    valid: true,
    frameCount: 1,
    maxWidth: 1025,
    maxHeight: 1024
  }), /Frame dimensions are too large/)

  assert.throws(() => assertCreatorAssetImportWithinLimits({
    valid: true,
    frameCount: 100,
    maxWidth: 1000,
    maxHeight: 500
  }), /too large to import: 50000000 pixels/)

  const pluginRoot = path.join(tempRoot, 'plugin')
  const manifest = { id: 'openpet.creator-studio', basePath: pluginRoot }
  const { dataDir } = ensurePluginCreatorDirs(manifest)
  const refPath = path.join(dataDir, 'ref.png')
  fs.writeFileSync(refPath, 'png')

  assert.equal(resolvePluginAssetPath(manifest, 'assets/wave'), fs.realpathSync(framesDir))
  assert.equal(resolvePluginDataPath(manifest, 'ref.png'), fs.realpathSync(refPath))
  assert.throws(() => resolvePluginAssetPath(manifest, '../escape'), /safe relative path/)
  assert.throws(() => resolvePluginDataPath(manifest, '/abs/path'), /safe relative path/)

  assert.throws(() => sanitizeCreatorModelReferenceImages(manifest, []), /requires exactly one reference image/)
  assert.deepEqual(sanitizeCreatorModelReferenceImages(manifest, [], { allowEmpty: true }), [])
  const sanitizedRefs = sanitizeCreatorModelReferenceImages(manifest, [{
    relativePath: 'ref.png',
    fileName: ' ref.png ',
    role: 'identity'
  }])
  assert.equal(sanitizedRefs.length, 1)
  assert.equal(sanitizedRefs[0].relativePath, 'ref.png')
  assert.equal(sanitizedRefs[0].fileName, 'ref.png')

  assert.deepEqual(normalizeCreatorImageTraceContext({
    runId: 'run-1',
    traceContext: { actionId: 'wave', stage: 'bad stage!', candidateId: 'cand_1' }
  }), {
    runId: 'run-1',
    actionId: 'wave',
    candidateId: 'cand_1'
  })

  let reloaded = 0
  const logs = []
  const support = createCreatorAssetImportSupport({
    actionImportService: {
      inspectActionFrames: async () => ({
        inspection: { valid: true, frameCount: 2, maxWidth: 64, maxHeight: 64 }
      }),
      importActionFrames: async ({ actionId }) => ({
        defaultAction: 'idle',
        importedAction: { id: actionId }
      })
    },
    actionService: { reload: () => { reloaded += 1 } },
    selectCreatorAssetFrameFolder: async () => ({ canceled: true }),
    appendLog: (entry) => logs.push(entry)
  })

  const bridgeState = { importedActionIds: new Set() }
  const imported = await support.importFrames({
    plugin: { manifest },
    commandId: 'run',
    payload: { relativePath: 'assets/wave', actionId: 'wave', loop: true },
    bridgeState
  })
  assert.equal(imported.ok, true)
  assert.equal(reloaded, 1)
  assert.equal(bridgeState.importedActionIds.has('wave'), true)
  assert.deepEqual(await support.pickFramesInspect({ plugin: { manifest }, commandId: 'run' }), {
    ok: true,
    canceled: true
  })
})

test('Health monitor sanitizes health details, validates URLs, probes endpoints, and schedules checks', async () => {
  assert.equal(PLUGIN_SERVICE_HEALTH_TIMEOUT_MS, 3000)
  assert.equal(MIN_PLUGIN_SERVICE_HEALTH_INTERVAL_MS, 15000)
  assert.equal(DEFAULT_PLUGIN_SERVICE_HEALTH_INTERVAL_MS, 30000)
  assert.equal(MAX_PLUGIN_SERVICE_HEALTH_INTERVAL_MS, 300000)

  const longLabel = 'x'.repeat(120)
  assert.equal(sanitizePluginHealthDetailLabel(longLabel).length, 80)
  const sanitizedValue = sanitizePluginHealthDetailValue('Bearer secret_token_123456 ' + 'a'.repeat(150))
  assert.ok(sanitizedValue.length <= 120)
  assert.doesNotMatch(sanitizedValue, /secret_token_123456/)

  const view = createServiceHealthView({
    status: 'healthy',
    statusCode: '200',
    details: Array.from({ length: 10 }, (_, idx) => ({ label: `L${idx}`, value: `V${idx}` }))
  }, { health: { url: 'http://127.0.0.1:9000/health' } })
  assert.equal(view.statusCode, 200)
  assert.equal(view.details.length, 8)

  const awarenessBody = {
    service: 'agent-awareness',
    ok: true,
    diagnostics: {
      activeSessionCount: 2,
      sessionCount: 5,
      totalEvents: 1200,
      usageTotalTokens: 4500,
      usageEstimatedCostUsd: 0.123456,
      usagePeakContextUsedPercent: 42.345
    }
  }
  assert.equal(summarizeAgentAwarenessHealthBody(awarenessBody), '2 active · 5 sessions · 1,200 events')
  assert.equal(createAgentAwarenessHealthDetails(awarenessBody).length, 6)

  assert.equal(formatServiceHealthLogMessage({
    pluginId: AGENT_AWARENESS_PLUGIN_ID,
    serviceId: AGENT_AWARENESS_SERVICE_ID,
    status: 'healthy',
    message: 'raw detail'
  }), 'Service health healthy')

  assert.equal(normalizeServiceHealthUrl({ health: { type: 'http', url: 'http://127.0.0.1:8080/health' } }), 'http://127.0.0.1:8080/health')
  assert.throws(() => normalizeServiceHealthUrl({ health: { type: 'http', url: 'https://example.com/health' } }), /loopback host/)
  assert.throws(() => normalizeServiceHealthUrl({ health: { type: 'http', url: 'ftp://127.0.0.1/health' } }), /HTTP or HTTPS/)

  const imProbe = await probeServiceHealthEndpoint({
    url: 'http://127.0.0.1:8080/health',
    pluginId: IM_GATEWAY_PLUGIN_ID,
    serviceId: IM_GATEWAY_SERVICE_ID,
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      headers: { get: () => 'application/json' },
      text: async () => JSON.stringify({
        service: IM_GATEWAY_PLUGIN_ID,
        adapters: { telegram: { enabled: true, status: 'connected' } }
      })
    })
  })
  assert.equal(imProbe.health.status, 'healthy')
  assert.equal(imProbe.health.message, 'Telegram connected')

  const timeoutProbe = await probeServiceHealthEndpoint({
    url: 'http://127.0.0.1:8080/health',
    timeoutMs: 10,
    fetchImpl: (_url, { signal }) => new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(new Error('Aborted')))
    })
  })
  assert.equal(timeoutProbe.health.status, 'unhealthy')
  assert.equal(timeoutProbe.health.message, 'Health check timed out')

  const runtime = { status: 'stopped', healthTimer: null, health: null }
  const logs = []
  const monitor = createPluginHealthMonitor({
    fetchImpl: globalThis.fetch,
    findPluginForService: () => ({ manifest: { id: 'p1', entries: { services: [{ id: 's1', health: { type: 'http', url: 'http://127.0.0.1:8080/health' } }] } } }),
    getServiceEntry: (plugin, serviceId) => plugin.manifest.entries.services.find((s) => s.id === serviceId),
    getPluginServiceRuntime: () => runtime,
    getOrCreateServiceRuntime: () => runtime,
    getPluginServiceHealthPolicy: () => ({ enabled: false, intervalMs: 30000 }),
    createRuntimeView: (r, entry) => ({ status: r.status, health: createServiceHealthView(r.health, entry) }),
    appendLog: (entry) => logs.push(entry)
  })
  const stoppedCheck = await monitor.checkServiceHealth('p1', 's1')
  assert.equal(stoppedCheck.health.status, 'unhealthy')
  assert.equal(stoppedCheck.health.message, 'Service is not running')
  assert.equal(logs[0].level, 'error')
})

test('Plugin storage store validates keys, enforces 16KB value and 64KB total quotas, and reports stats/clear', async () => {
  assert.equal(MAX_PLUGIN_STORAGE_BYTES, 64 * 1024)
  assert.equal(MAX_PLUGIN_STORAGE_VALUE_BYTES, 16 * 1024)
  assert.equal(STORAGE_KEY_PATTERN.test('valid_key.1:2-3'), true)

  assert.doesNotThrow(() => assertStorageKey('valid_key.1:2-3'))
  assert.throws(() => assertStorageKey(''), /Plugin storage key must be/)
  assert.throws(() => assertStorageKey('../bad'), /Plugin storage key must be/)
  assert.throws(() => assertStorageKey('a'.repeat(129)), /Plugin storage key must be/)
  assert.throws(() => assertStorageKey(123), /Plugin storage key must be/)

  assert.throws(() => assertStorageValueSize('x'.repeat(MAX_PLUGIN_STORAGE_VALUE_BYTES + 1)), /Plugin storage value exceeds/)
  assert.throws(() => assertStorageSize({ blob: 'x'.repeat(MAX_PLUGIN_STORAGE_BYTES + 1) }), /Plugin storage exceeds/)

  let persistedSettings = { plugins: { storage: { 'plugin.a': { count: 1 } } } }
  const settingsService = {
    get: () => persistedSettings,
    save: (next) => { persistedSettings = next }
  }
  const logs = []
  const store = createPluginStorageStore({
    settingsService,
    getPluginDefinition: (id) => (id === 'plugin.a' ? { manifest: { id } } : null),
    listPlugins: () => [{ id: 'plugin.a', storage: store.getPluginStorageStats('plugin.a') }],
    appendLog: (entry) => logs.push(entry)
  })

  assert.equal(store.getStorageValue('plugin.a', 'count'), 1)
  assert.equal(store.getStorageValue('plugin.a', 'missing', 'fallback'), 'fallback')
  assert.deepEqual(store.setStorageValue('plugin.a', 'meta', { ok: true }), { ok: true })
  assert.equal(store.getPluginStorageStats('plugin.a').keyCount, 2)
  assert.equal(store.getPluginStorageStats('plugin.a').valid, true)

  assert.throws(() => store.setStorageValue('plugin.a', 'tooBig', 'x'.repeat(17 * 1024)), /Plugin storage value exceeds/)

  // Fill close to 64KB using valid <=16KB chunks, then verify next write exceeds quota without mutating state
  for (let idx = 0; idx < 4; idx += 1) {
    store.setStorageValue('plugin.a', `chunk_${idx}`, 'a'.repeat(15 * 1024))
  }
  assert.throws(() => store.setStorageValue('plugin.a', 'chunk_overflow', 'a'.repeat(8 * 1024)), /Plugin storage exceeds/)

  assert.equal(store.removeStorageValue('plugin.a', 'count'), true)
  assert.equal(store.getStorageValue('plugin.a', 'count', 'gone'), 'gone')

  const sdkStorage = store.createSdkStorage(
    { id: 'plugin.a', permissions: ['storage'] },
    (manifest, perm) => {
      if (!manifest.permissions.includes(perm)) throw new Error(`Missing ${perm}`)
    }
  )
  await sdkStorage.set('sdkKey', 'hello')
  assert.equal(await sdkStorage.get('sdkKey'), 'hello')
  await sdkStorage.clear()
  assert.deepEqual(await sdkStorage.get(), {})

  store.setStorageValue('plugin.a', 'beforeClear', 42)
  const clearedPlugin = store.clearStorage('plugin.a')
  assert.deepEqual(clearedPlugin.storage, { keyCount: 0, byteSize: 2, valid: true })
  assert.equal(logs.at(-1).message, 'Plugin storage cleared')
  assert.throws(() => store.clearStorage('missing.plugin'), /Plugin not found: missing\.plugin/)

  const cyclic = {}
  cyclic.self = cyclic
  persistedSettings = { plugins: { storage: { 'plugin.a': cyclic } } }
  assert.equal(store.getPluginStorageStats('plugin.a').valid, false)
  assert.match(store.getPluginStorageStats('plugin.a').error, /JSON serializable/)
})

test('Plugin dashboard launcher resolves entries, builds safe loopback URLs, and rejects unsafe targets', async () => {
  const plugin = {
    manifest: {
      id: 'weather.plugin',
      entries: {
        dashboards: [{ id: 'main', title: 'Main', url: 'http://127.0.0.1:8787' }]
      }
    }
  }
  assert.equal(findPluginDashboardEntry(plugin, 'main').url, 'http://127.0.0.1:8787')
  assert.throws(() => findPluginDashboardEntry(plugin, 'missing'), /Plugin dashboard not found: missing/)

  assert.equal(isLoopbackDashboardHost('127.0.0.1'), true)
  assert.equal(isLoopbackDashboardHost('localhost'), true)
  assert.equal(isLoopbackDashboardHost('::1'), true)
  assert.equal(isLoopbackDashboardHost('[::1]'), true)
  assert.equal(isLoopbackDashboardHost('example.com'), false)

  assert.deepEqual(normalizeDashboardQuery({ runId: ' run 1 ', empty: '   ', tab: 'review' }), [
    ['runId', 'run 1'],
    ['tab', 'review']
  ])
  assert.equal(
    buildDashboardUrl('http://127.0.0.1:8787', { query: { runId: 'run 1', tab: 'review' } }).toString(),
    'http://127.0.0.1:8787/?runId=run+1&tab=review'
  )

  assert.throws(() => validateDashboardUrl('not-a-url'), /Plugin dashboard URL is invalid/)
  assert.throws(() => validateDashboardUrl('file:///tmp/index.html'), /Plugin dashboard URL must use HTTP or HTTPS/)
  assert.throws(() => validateDashboardUrl('javascript:alert(1)'), /Plugin dashboard URL must use HTTP or HTTPS/)
  assert.throws(() => validateDashboardUrl('http://user:pass@127.0.0.1:8787'), /must not include credentials/)
  assert.throws(() => validateDashboardUrl('https://example.com/dashboard'), /must use a loopback host/)

  const descriptor = buildDashboardLaunchDescriptor({
    pluginId: CREATOR_STUDIO_PLUGIN_ID,
    dashboardId: 'main',
    dashboard: { id: 'main', url: 'http://127.0.0.1:8794' },
    options: { query: { runId: 'run-42' } },
    getCreatorStudioRepairToken: () => 'secret-repair-token'
  })
  assert.equal(descriptor.publicUrl, 'http://127.0.0.1:8794/?runId=run-42')
  assert.equal(descriptor.launchUrl, 'http://127.0.0.1:8794/?runId=run-42#openpet-repair-token=secret-repair-token')
  assert.equal(descriptor.isCreatorStudioRepair, true)

  const opened = []
  const logs = []
  let failOpen = false
  const launcher = createPluginDashboardLauncher({
    getPluginDefinition: (id) => {
      if (id === 'weather.plugin') return plugin
      if (id === 'remote.plugin') {
        return {
          manifest: {
            id: 'remote.plugin',
            entries: { dashboards: [{ id: 'main', url: 'https://evil.example.com/dash' }] }
          }
        }
      }
      if (id === CREATOR_STUDIO_PLUGIN_ID) {
        return {
          manifest: {
            id: CREATOR_STUDIO_PLUGIN_ID,
            entries: { dashboards: [{ id: 'main', url: 'http://127.0.0.1:8794' }] }
          }
        }
      }
      return null
    },
    isPluginEnabled: (id) => id !== 'disabled.plugin',
    openExternal: async (url) => {
      if (failOpen) throw new Error('openExternal failed with secret')
      opened.push(url)
    },
    getCreatorStudioRepairToken: () => 'tok-123',
    appendLog: (entry) => logs.push(entry)
  })

  const launch = await launcher.openDashboard('weather.plugin', 'main', { query: { tab: 'overview' } })
  assert.equal(launch.url, 'http://127.0.0.1:8787/?tab=overview')
  assert.deepEqual(opened, ['http://127.0.0.1:8787/?tab=overview'])
  assert.equal(logs.at(-1).message, 'Dashboard opened')

  await assert.rejects(() => launcher.openDashboard('remote.plugin', 'main'), /must use a loopback host/)

  failOpen = true
  await assert.rejects(
    () => launcher.openDashboard(CREATOR_STUDIO_PLUGIN_ID, 'main'),
    /Creator Studio dashboard could not be opened/
  )
})
