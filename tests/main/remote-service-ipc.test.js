const test = require('node:test')
const assert = require('node:assert/strict')
const { IPC } = require('../../apps/desktop/src/shared/ipc-channels')
const { registerServiceIpc } = require('../../apps/desktop/src/ipc/register-service-ipc')

function createHarness(initialSettings, { normalize = (_current, next) => ({ ..._current, ...next }), backendStatuses = [], initialBackendState = 'ready', backendStateAfterRestart = 'ready' } = {}) {
  const handlers = new Map()
  const requests = []
  const transitions = []
  let settings = initialSettings
  let backendIndex = 0
  let backendState = initialBackendState
  const secrets = new Map()
  const secretService = {
    getSecretValue: (id) => secrets.get(id) || '',
    setSecret: ({ id, value }) => secrets.set(id, value),
    deleteSecret: (id) => secrets.delete(id),
  }
  const coordinator = {
    getBackend: () => backendState === 'ready' ? ({ baseUrl: `http://127.0.0.1:${backendIndex + 3200}/api/v1`, sessionToken: `session-${backendIndex}` }) : null,
    getState: () => ({ status: backendState }),
    stop: async () => { transitions.push('stop'); backendState = 'stopped' },
    start: async () => { transitions.push('start'); backendIndex += 1; backendState = backendStateAfterRestart },
  }
  registerServiceIpc({
    ipcMainService: { handle: (channel, listener) => handlers.set(channel, listener) },
    petService: {
      getSettings: () => settings,
      saveSettings: (next) => { settings = next; return settings },
    },
    localHttpService: new Proxy({}, { get: () => () => { throw new Error('local HTTP service should not be called') } }),
    secretService,
    normalizeLocalHttpConfig: normalize,
    createLocalHttpToken: () => 'replacement-token',
    createServiceStatusView: (config, runtime) => ({ config, runtime }),
    sidecarRuntimeCoordinator: coordinator,
    fetchImpl: async (url, options) => {
      requests.push({ url, options })
      if (url.endsWith('/service/status')) {
        const status = backendStatuses[backendIndex] || { enabled: false, host: '127.0.0.1', port: 0, mcp: { activeSessions: 0, sessionTtlMs: 0 } }
        return { ok: true, status: 200, text: async () => JSON.stringify({ ok: true, data: status }) }
      }
      return { ok: true, status: 200, text: async () => JSON.stringify({ ok: true, data: {} }) }
    },
  })
  return { handlers, requests, transitions, getSettings: () => settings, secrets }
}

test('changing Backend target restarts first, reads status from the new Backend, and never PUTs remote fields', async () => {
  const harness = createHarness({ localHttp: { enabled: true, host: '127.0.0.1', port: 8341, token: 'local-token', backendMode: 'local', sshAlias: '', backendPort: 48330 } }, {
    backendStatuses: [
      { enabled: false, host: 'old-backend', port: 1, mcp: { activeSessions: 0, sessionTtlMs: 0 } },
      { enabled: true, host: '127.0.0.1', port: 8341, mcp: { activeSessions: 2, sessionTtlMs: 1000 } },
    ],
  })
  const result = await harness.handlers.get(IPC.SERVICE_SAVE_CONFIG)(null, {
    enabled: true, host: '127.0.0.1', port: 8341, token: 'local-token',
    backendMode: 'remote', sshAlias: 'resident-host', backendPort: 48330,
  })
  assert.deepEqual(harness.transitions, ['stop', 'start'])
  assert.equal(result.runtime.port, 8341)
  assert.equal(harness.requests.some(({ url }) => url.endsWith('/service/config')), false)
  assert.equal(harness.requests.at(-1).url.startsWith('http://127.0.0.1:3201/'), true)
  assert.equal(harness.getSettings().localHttp.backendMode, 'remote')
})
test('ordinary service edits send only Backend-owned HTTP settings', async () => {
  const harness = createHarness({ localHttp: { enabled: false, host: '127.0.0.1', port: 0, token: 'local-token', backendMode: 'remote', sshAlias: 'resident-host', backendPort: 48330 } })
  await harness.handlers.get(IPC.SERVICE_SAVE_CONFIG)(null, { enabled: true, port: 8342 })
  const configRequest = harness.requests.find(({ url }) => url.endsWith('/service/config'))
  assert.deepEqual(JSON.parse(configRequest.options.body), {
    enabled: true,
    host: '127.0.0.1',
    port: 8342,
    token: 'local-token',
  })
  assert.deepEqual(harness.transitions, [])
})

test('saving the unchanged remote target reconnects when the coordinator is degraded', async () => {
  const harness = createHarness({ localHttp: { enabled: false, host: '127.0.0.1', port: 0, token: 'local-token', backendMode: 'remote', sshAlias: 'resident-host', backendPort: 48330 } }, {
    initialBackendState: 'degraded',
    backendStatuses: [
      { enabled: false, host: '127.0.0.1', port: 0, mcp: { activeSessions: 0, sessionTtlMs: 0 } },
    ],
  })
  await harness.handlers.get(IPC.SERVICE_SAVE_CONFIG)(null, {
    enabled: false, host: '127.0.0.1', port: 0, token: 'local-token',
    backendMode: 'remote', sshAlias: 'resident-host', backendPort: 48330,
  })
  assert.deepEqual(harness.transitions, ['stop', 'start'])
  assert.equal(harness.requests.some(({ url }) => url.endsWith('/service/config')), false)
  assert.equal(harness.requests.at(-1).url.startsWith('http://127.0.0.1:3201/'), true)
})

test('rejects invalid SSH alias and remote port before persisting settings', async () => {
  const harness = createHarness({ localHttp: { enabled: false, host: '127.0.0.1', port: 0, token: 'local-token', backendMode: 'local', sshAlias: 'gz-cvm', backendPort: 48330 } })
  await assert.rejects(harness.handlers.get(IPC.SERVICE_SAVE_CONFIG)(null, { backendMode: 'remote', sshAlias: 'gz-cvm; touch /tmp/x' }), /invalid SSH alias/)
  await assert.rejects(harness.handlers.get(IPC.SERVICE_SAVE_CONFIG)(null, { backendMode: 'remote', sshAlias: 'resident-host', backendPort: 0 }), /port must be between/)
  assert.equal(harness.getSettings().localHttp.backendMode, 'local')
  assert.deepEqual(harness.requests, [])
})

test('remote mode requires an explicit SSH alias', async () => {
  const harness = createHarness({ localHttp: { enabled: false, host: '127.0.0.1', port: 0, token: 'local-token', backendMode: 'local', sshAlias: '', backendPort: 48330 } })
  await assert.rejects(harness.handlers.get(IPC.SERVICE_SAVE_CONFIG)(null, { backendMode: 'remote', sshAlias: '' }), /remote Backend SSH alias is required/)
  assert.equal(harness.getSettings().localHttp.backendMode, 'local')
  assert.deepEqual(harness.transitions, [])
  assert.deepEqual(harness.requests, [])
})

test('omitted alias from a retired remote setting does not reconnect to the old host', async () => {
  const harness = createHarness({ localHttp: { enabled: false, host: '127.0.0.1', port: 0, token: 'local-token', backendMode: 'remote', sshAlias: 'gz-cvm', backendPort: 48330 } })
  await assert.rejects(harness.handlers.get(IPC.SERVICE_SAVE_CONFIG)(null, { backendMode: 'remote' }), /remote Backend SSH alias is required/)
  assert.deepEqual(harness.transitions, [])
  assert.deepEqual(harness.requests, [])
})

test('legacy retired alias is cleared when saving a local service config', async () => {
  const harness = createHarness({ localHttp: { enabled: false, host: '127.0.0.1', port: 0, token: 'local-token', backendMode: 'local', sshAlias: 'gz-cvm', backendPort: 48330 } })
  await harness.handlers.get(IPC.SERVICE_SAVE_CONFIG)(null, { enabled: false, backendMode: 'local' })
  assert.equal(harness.getSettings().localHttp.sshAlias, '')
  assert.equal(harness.getSettings().localHttp.backendPort, 48330)
})

test('a configured live SSH alias remains selected for remote mode', async () => {
  const harness = createHarness({ localHttp: { enabled: false, host: '127.0.0.1', port: 0, token: 'local-token', backendMode: 'local', sshAlias: '', backendPort: 48330 } })
  await harness.handlers.get(IPC.SERVICE_SAVE_CONFIG)(null, { backendMode: 'remote', sshAlias: 'resident-host', backendPort: 48330 })
  assert.equal(harness.getSettings().localHttp.sshAlias, 'resident-host')
  assert.deepEqual(harness.transitions, ['stop', 'start'])
})

test('stores the resident credential in Shell secret storage and reconnects without echoing it', async () => {
  const harness = createHarness({ localHttp: { enabled: false, host: '127.0.0.1', port: 0, token: 'local-token', backendMode: 'remote', sshAlias: 'resident-host', backendPort: 48330, remoteSessionSecret: 'stale-settings-secret', hasRemoteSessionSecret: true } })
  const secret = ' resident-host-secret-value '
  const saved = await harness.handlers.get(IPC.SERVICE_SAVE_CONFIG)(null, {
    backendMode: 'remote', sshAlias: 'resident-host', backendPort: 48330, remoteSessionSecret: secret,
  })
  assert.deepEqual(harness.transitions, ['stop', 'start'])
  assert.equal(harness.secrets.get('remote-backend.session'), secret)
  assert.equal(harness.getSettings().localHttp.remoteSessionSecret, undefined)
  assert.equal(harness.getSettings().localHttp.hasRemoteSessionSecret, undefined)
  assert.equal(saved.config.hasRemoteSessionSecret, true)
  assert.equal(JSON.stringify(saved).includes(secret), false)
  assert.equal(harness.requests.some(({ options }) => String(options?.body || '').includes(secret)), false)
})

test('clears the resident credential from Shell secret storage and reconnects', async () => {
  const harness = createHarness({ localHttp: { enabled: false, host: '127.0.0.1', port: 0, token: 'local-token', backendMode: 'remote', sshAlias: 'resident-host', backendPort: 48330 } })
  harness.secrets.set('remote-backend.session', 'resident-host-secret-value')
  const saved = await harness.handlers.get(IPC.SERVICE_SAVE_CONFIG)(null, {
    backendMode: 'remote', sshAlias: 'resident-host', backendPort: 48330, clearRemoteSessionSecret: true,
  })
  assert.deepEqual(harness.transitions, ['stop', 'start'])
  assert.equal(harness.secrets.has('remote-backend.session'), false)
  assert.equal(saved.config.hasRemoteSessionSecret, false)
})

test('returns the cleared credential state when the resident host rejects the reconnect', async () => {
  const harness = createHarness({ localHttp: { enabled: false, host: '127.0.0.1', port: 0, token: 'local-token', backendMode: 'remote', sshAlias: 'resident-host', backendPort: 48330 } }, {
    backendStateAfterRestart: 'degraded',
  })
  harness.secrets.set('remote-backend.session', 'previous-secret')
  const saved = await harness.handlers.get(IPC.SERVICE_SAVE_CONFIG)(null, {
    backendMode: 'remote', sshAlias: 'resident-host', backendPort: 48330, clearRemoteSessionSecret: true,
  })
  assert.equal(harness.secrets.has('remote-backend.session'), false)
  assert.equal(saved.config.hasRemoteSessionSecret, false)
  assert.equal(saved.runtime.backendConnectionStatus, 'degraded')
})
