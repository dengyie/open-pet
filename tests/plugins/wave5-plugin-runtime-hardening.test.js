const test = require('node:test')
const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const fs = require('node:fs')
const http = require('node:http')
const os = require('node:os')
const path = require('node:path')
const { PassThrough } = require('node:stream')

const { createPluginService } = require('../../apps/desktop/src/services/plugin-service')
const { readLocalPluginManifests, resolveLocalPluginFile } = require('../../apps/desktop/src/services/plugin-discovery')
const { runPluginCommandEntryProcess } = require('../../apps/desktop/src/services/plugin-command-runner')
const { createPluginBridgeKey } = require('../../apps/desktop/src/services/plugin-command-bridge-server')
const { createPluginRuntimeStopSupport } = require('../../apps/desktop/src/services/plugin-runtime-stop-support')
const { registerPluginIpc } = require('../../apps/desktop/src/ipc/register-plugin-ipc')
const { IPC } = require('../../apps/desktop/src/shared/ipc-channels')

const createSettingsService = (initial = {}) => {
  let state = {
    plugins: {
      enabled: {},
      config: {},
      storage: {},
      installed: {},
      logs: [],
      ...(initial.plugins || {})
    }
  }
  let saveCount = 0
  return {
    get: () => state,
    save: (next) => {
      saveCount += 1
      state = next
      return state
    },
    getSaveCount: () => saveCount
  }
}

const createFakeProcess = ({ pid = 4321 } = {}) => {
  const child = new EventEmitter()
  child.pid = pid
  child.stdout = new PassThrough()
  child.stderr = new PassThrough()
  child.stdin = new PassThrough()
  child.killCalls = []
  child.kill = (signal = 'SIGTERM') => {
    child.killCalls.push(signal)
    return true
  }
  return child
}

const createDeclarationPluginDir = ({
  id = 'demo-plugin',
  permissions = [],
  services = [],
  setup = [],
  commands = []
} = {}) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-wave5-plugin-'))
  const pluginDir = path.join(root, id)
  fs.mkdirSync(pluginDir, { recursive: true })
  fs.writeFileSync(path.join(pluginDir, 'plugin.json'), JSON.stringify({
    id,
    name: id,
    version: '1.0.0',
    permissions,
    entries: {
      ...(services.length ? { services } : {}),
      ...(setup.length ? { setup } : {}),
      ...(commands.length ? { commands } : {})
    }
  }, null, 2))
  return { root, pluginDir }
}

const requestJson = (url, { method = 'GET', token = '', body } = {}) => new Promise((resolve, reject) => {
  const parsed = new URL(url)
  const req = http.request({
    hostname: parsed.hostname,
    port: parsed.port,
    path: `${parsed.pathname}${parsed.search}`,
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {})
    }
  }, (res) => {
    let raw = ''
    res.on('data', (chunk) => { raw += chunk })
    res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(raw || '{}') }))
  })
  req.on('error', reject)
  if (body !== undefined) req.write(JSON.stringify(body))
  req.end()
})

test('stopAllServices allows graceful-shutdown bridge requests before expiring tokens in finally', async (t) => {
  const { root } = createDeclarationPluginDir({
    id: 'graceful-service',
    permissions: ['pet:say'],
    services: [{ id: 'worker', command: 'node worker.js', cwd: '.' }]
  })
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))

  const child = createFakeProcess({ pid: 5511 })
  const spawned = []
  const said = []
  const service = createPluginService({
    settingsService: createSettingsService({
      plugins: { enabled: { 'graceful-service': true }, nativeExecutionApproved: { 'graceful-service': true } }
    }),
    petService: { say: async (payload) => { said.push(payload); return payload } },
    officialPlugins: [],
    pluginDirs: [root],
    spawnServiceProcess: (file, args, options) => {
      spawned.push({ file, args, options })
      return child
    },
    killServiceProcess: () => true,
    signalServiceProcessTree: () => true
  })

  await service.startService('graceful-service', 'worker')
  const baseUrl = spawned[0].options.env.OPENPET_SERVICE_BRIDGE_URL
  const token = spawned[0].options.env.OPENPET_SERVICE_BRIDGE_TOKEN

  const stopPromise = service.stopAllServices()
  const flushDuringStop = await requestJson(`${baseUrl}/pet/say`, {
    method: 'POST',
    token,
    body: { text: 'flushing final state' }
  })
  assert.equal(flushDuringStop.status, 200)
  assert.deepEqual(said.map((item) => item.text), ['flushing final state'])

  child.emit('exit', 0, 'SIGTERM')
  await stopPromise

  await assert.rejects(
    () => requestJson(`${baseUrl}/context`, { method: 'GET', token }),
    /ECONNREFUSED|ECONNRESET|socket hang up/
  )
})

test('appendLog updates getLogs synchronously while coalescing high-frequency stdout/stderr settings saves', async (t) => {
  const { root } = createDeclarationPluginDir({
    id: 'noisy-service',
    services: [{ id: 'worker', command: 'node worker.js', cwd: '.' }]
  })
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))

  const child = createFakeProcess({ pid: 5522 })
  child.kill = (signal = 'SIGTERM') => {
    child.killCalls.push(signal)
    child.emit('exit', 0, signal)
    return true
  }
  const settingsService = createSettingsService({
    plugins: { enabled: { 'noisy-service': true }, nativeExecutionApproved: { 'noisy-service': true } }
  })
  const service = createPluginService({
    settingsService,
    petService: { say: async () => {} },
    officialPlugins: [],
    pluginDirs: [root],
    logFlushDelayMs: 40,
    spawnServiceProcess: () => child
  })
  t.after(() => service.stopAllServices())

  await service.startService('noisy-service', 'worker')
  const savesAfterStart = settingsService.getSaveCount()

  for (let i = 0; i < 40; i += 1) {
    child.stdout.write(`line-${i}\n`)
  }
  await new Promise((resolve) => setImmediate(resolve))

  assert.equal(settingsService.getSaveCount(), savesAfterStart)
  const immediateLogs = service.getLogs()
  assert.equal(immediateLogs.some((entry) => entry.message.includes('line-39')), true)

  await new Promise((resolve) => setTimeout(resolve, 90))
  assert.equal(settingsService.getSaveCount(), savesAfterStart + 1)
  assert.equal(settingsService.get().plugins.logs.some((entry) => entry.message.includes('line-39')), true)
})

test('runSetup enforces setupTimeoutMs, terminates setup process tree, and rejects instead of hanging', async (t) => {
  const { root } = createDeclarationPluginDir({
    id: 'hung-setup',
    setup: [{ id: 'install', title: 'Install', command: 'node hang.js', cwd: '.' }]
  })
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))

  const child = createFakeProcess({ pid: 5533 })
  const treeSignals = []
  const service = createPluginService({
    settingsService: createSettingsService({
      plugins: { enabled: { 'hung-setup': true }, nativeExecutionApproved: { 'hung-setup': true } }
    }),
    petService: { say: async () => {} },
    officialPlugins: [],
    pluginDirs: [root],
    setupTimeoutMs: 25,
    spawnSetupProcess: () => child,
    signalServiceProcessTree: (pid, signal) => {
      treeSignals.push({ pid, signal })
      return true
    }
  })

  await assert.rejects(
    () => service.runSetup('hung-setup', 'install'),
    /Plugin setup timed out after 25ms/
  )
  assert.deepEqual(treeSignals, [{ pid: 5533, signal: 'SIGKILL' }])
  const setupRuntime = service.listPlugins()[0].entries.setup[0].runtime
  assert.equal(setupRuntime.status, 'failed')
  assert.match(setupRuntime.error, /timed out after 25ms/)
})

test('checkServiceHealth refuses to probe loopback port when service runtime is not running', async (t) => {
  let serverHits = 0
  const server = http.createServer((_req, res) => {
    serverHits += 1
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ ok: true }))
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => new Promise((resolve) => server.close(resolve)))
  const { port } = server.address()

  const { root } = createDeclarationPluginDir({
    id: 'stopped-health-plugin',
    services: [{
      id: 'worker',
      command: 'node worker.js',
      cwd: '.',
      health: { type: 'http', url: `http://127.0.0.1:${port}/health` }
    }]
  })
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))

  const service = createPluginService({
    settingsService: createSettingsService({
      plugins: { enabled: { 'stopped-health-plugin': true } }
    }),
    petService: { say: async () => {} },
    officialPlugins: [],
    pluginDirs: [root]
  })

  const notStarted = await service.checkServiceHealth('stopped-health-plugin', 'worker')
  assert.equal(notStarted.health.status, 'unhealthy')
  assert.equal(notStarted.health.message, 'Service is not running')
  assert.equal(serverHits, 0)

  let mockedFetchHits = 0
  const child = createFakeProcess({ pid: 5544 })
  const serviceWithMockFetch = createPluginService({
    settingsService: createSettingsService({
      plugins: { enabled: { 'stopped-health-plugin': true }, nativeExecutionApproved: { 'stopped-health-plugin': true } }
    }),
    petService: { say: async () => {} },
    officialPlugins: [],
    pluginDirs: [root],
    spawnServiceProcess: () => child,
    killServiceProcess: () => true,
    fetchImpl: async () => {
      mockedFetchHits += 1
      return { ok: true, status: 200 }
    }
  })
  await serviceWithMockFetch.startService('stopped-health-plugin', 'worker')
  serviceWithMockFetch.stopService('stopped-health-plugin', 'worker')
  child.emit('exit', 0, 'SIGTERM')

  const afterStop = await serviceWithMockFetch.checkServiceHealth('stopped-health-plugin', 'worker')
  assert.equal(afterStop.health.status, 'unhealthy')
  assert.equal(afterStop.health.message, 'Service is not running')
  assert.equal(mockedFetchHits, 0)
})

test('creatorModelVideoGenerate allows empty referenceImages when resumeTask is provided', async (t) => {
  const { root } = createDeclarationPluginDir({
    id: 'openpet.creator-studio',
    permissions: ['model:image-generate'],
    commands: [{ id: 'create-run', title: 'Create Run', command: 'node run.js', cwd: '.' }]
  })
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))

  const child = createFakeProcess({ pid: 5555 })
  const spawned = []
  const videoCalls = []
  const service = createPluginService({
    settingsService: createSettingsService({
      plugins: { enabled: { 'openpet.creator-studio': true }, nativeExecutionApproved: { 'openpet.creator-studio': true } }
    }),
    petService: { say: async () => {} },
    videoGenerationModelService: {
      generateVideo: async (payload) => {
        videoCalls.push(payload)
        return { ok: true }
      }
    },
    officialPlugins: [],
    pluginDirs: [root],
    spawnCommandProcess: (file, args, options) => {
      spawned.push({ file, args, options })
      return child
    }
  })

  const commandRun = service.runCommand('openpet.creator-studio', 'create-run', {})
  await new Promise((resolve) => setImmediate(resolve))
  const baseUrl = spawned[0].options.env.OPENPET_BRIDGE_URL
  const token = spawned[0].options.env.OPENPET_BRIDGE_TOKEN

  const resumeResponse = await requestJson(`${baseUrl}/creator/model-video-generate`, {
    method: 'POST',
    token,
    body: {
      runId: 'resume-run',
      resumeTask: { taskId: 'task-99', receiptRelativePath: 'runs/resume-run/video.mp4.task.json' },
      prompt: 'resume video',
      referenceImages: []
    }
  })
  assert.equal(resumeResponse.status, 200)
  assert.deepEqual(videoCalls[0].referenceImages, [])

  const freshResponse = await requestJson(`${baseUrl}/creator/model-video-generate`, {
    method: 'POST',
    token,
    body: {
      runId: 'fresh-run',
      prompt: 'fresh video',
      referenceImages: []
    }
  })
  assert.equal(freshResponse.status, 400)
  assert.match(freshResponse.body.error, /reference image/i)

  child.stdout.write('{"ok":true}\n')
  child.emit('exit', 0, null)
  await commandRun
})

test('IM Gateway health summarization handles canonical and adapter-specific QQ/WeCom error codes', async () => {
  const cases = [
    {
      adapters: {
        telegram: { enabled: false, status: 'disabled' },
        'qq-official': { enabled: true, status: 'missing-credentials', lastErrorCode: 'qq-credentials-missing' }
      },
      healthy: false,
      level: 'error',
      message: 'QQ Official credentials missing'
    },
    {
      adapters: {
        telegram: { enabled: false, status: 'disabled' },
        'qq-official': { enabled: true, status: 'connected', lastErrorCode: 'qq-handler-overloaded' }
      },
      healthy: true,
      level: 'warn',
      message: 'QQ Official handler capacity exceeded'
    },
    {
      adapters: {
        telegram: { enabled: false, status: 'disabled' },
        wecom: { enabled: true, status: 'connected', lastErrorCode: 'handler-overloaded' }
      },
      healthy: true,
      level: 'warn',
      message: 'WeCom handler capacity exceeded'
    },
    {
      adapters: {
        telegram: { enabled: false, status: 'disabled' },
        wecom: { enabled: true, status: 'invalid-agent-id', lastErrorCode: 'invalid-agent-id' }
      },
      healthy: false,
      level: 'error',
      message: 'WeCom Agent ID must be a positive integer'
    },
    {
      adapters: {
        telegram: { enabled: false, status: 'disabled' },
        wecom: { enabled: true, status: 'missing-credentials', lastErrorCode: 'missing-credentials' }
      },
      healthy: false,
      level: 'error',
      message: 'WeCom credentials missing'
    }
  ]

  for (const scenario of cases) {
    const settingsService = createSettingsService({
      plugins: { enabled: { 'openpet.im-gateway': true } }
    })
    const service = createPluginService({
      settingsService,
      petService: { say: async () => {} },
      officialPlugins: [],
      pluginDirs: [path.resolve(__dirname, '../../examples/plugins')],
      fetchImpl: async () => ({
        ok: true,
        status: 200,
        headers: { get: () => 'application/json' },
        text: async () => JSON.stringify({
          ok: true,
          service: 'openpet.im-gateway',
          adapters: scenario.adapters
        })
      })
    })

    const result = await service.checkServiceHealth('openpet.im-gateway', 'im-gateway')
    assert.equal(result.health.status, scenario.healthy ? 'healthy' : 'unhealthy')
    assert.equal(result.health.message, scenario.message)
    assert.equal(service.getLogs()[0].level, scenario.level)
  }
})

test('plugin-discovery skips dot-prefixed directories and uses Win32 case-insensitive containment', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-wave5-discovery-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))

  const activeDir = path.join(root, 'valid-plugin')
  const stagingDir = path.join(root, '.staging-valid-plugin')
  for (const dir of [activeDir, stagingDir]) {
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(path.join(dir, 'plugin.json'), JSON.stringify({
      id: path.basename(dir) === 'valid-plugin' ? 'valid-plugin' : 'staged-duplicate',
      name: 'Valid Plugin',
      version: '1.0.0',
      main: 'index.js'
    }))
    fs.writeFileSync(path.join(dir, 'index.js'), 'module.exports = () => ({})\n')
  }

  const discovered = readLocalPluginManifests([root])
  assert.deepEqual(discovered.map((item) => item.manifest.id), ['valid-plugin'])

  if (process.platform === 'win32') {
    const mixedCaseBase = activeDir.toUpperCase()
    const resolved = resolveLocalPluginFile({ basePath: mixedCaseBase, main: 'index.js' }, 'main')
    assert.equal(resolved.toLowerCase(), path.join(activeDir, 'index.js').toLowerCase())
    assert.throws(
      () => resolveLocalPluginFile({ basePath: mixedCaseBase, main: '../outside.js' }, 'main'),
      /must stay inside the plugin directory/
    )
  }
})

test('plugin-command-runner terminates full process tree on timeout and plugin-runtime-stop-support invokes signalProcessTree on POSIX', async () => {
  const posixSignals = []
  const posixTreeSignals = []
  const posixSupport = createPluginRuntimeStopSupport({
    platform: 'linux',
    killProcess: (pid, signal) => {
      posixSignals.push({ pid, signal })
      return true
    },
    signalProcessTree: (pid, signal) => {
      posixTreeSignals.push({ pid, signal })
      return true
    }
  })
  const posixRuntime = { pid: 7788, child: { kill: () => {} } }
  posixSupport.stopDetachedProcess(posixRuntime, 'SIGTERM')
  assert.deepEqual(posixSignals, [{ pid: -7788, signal: 'SIGTERM' }])
  assert.deepEqual(posixTreeSignals, [{ pid: 7788, signal: 'SIGTERM' }])

  const child = createFakeProcess({ pid: 9911 })
  const stopCalls = []
  const commandRuntimes = new Map()
  const commandBridgeRuntimes = new Map()
  await assert.rejects(
    () => runPluginCommandEntryProcess({
      plugin: { manifest: { id: 'timeout-runner' } },
      commandEntry: { command: 'node worker.js', cwd: '.', timeoutMs: 15 },
      commandId: 'run',
      payload: {},
      config: {},
      runtimeKey: 'timeout-runner:run',
      commandRuntimes,
      commandBridgeRuntimes,
      commandBridgeServer: {
        ensureStarted: async () => 8317,
        createBridgeBaseUrl: () => 'http://127.0.0.1:8317/plugins/bridge/timeout-runner/run/r1',
        unrefWhenIdle: () => {}
      },
      createPluginBridgeRunId: () => 'r1',
      createPluginBridgeToken: () => 'tok',
      createPluginBridgeKey,
      createPluginBridgeHandlers: () => ({}),
      createPluginCreatorDirs: () => ({ dataDir: os.tmpdir(), cacheDir: os.tmpdir(), logDir: os.tmpdir() }),
      cloneJsonValue: (v) => JSON.parse(JSON.stringify(v)),
      resolveCommandCwd: () => os.tmpdir(),
      spawnCommandProcess: () => child,
      stopRuntimeProcessWithFallback: (runtime, signal) => {
        stopCalls.push({ pid: runtime.pid, signal })
      },
      resolveStopWaiter: () => {},
      appendLog: () => {}
    }),
    /Plugin command timed out after 15ms/
  )
  assert.deepEqual(stopCalls, [{ pid: 9911, signal: 'SIGTERM' }])
})

test('registerPluginIpc registers only retained native/credential handlers and backend plugins domain stops active runtimes before update/uninstall', async () => {
  const handlers = new Map()
  const credentialCalls = []

  registerPluginIpc({
    ipcMainService: { handle: (channel, fn) => handlers.set(channel, fn) },
    dialogService: { showOpenDialog: async () => ({ canceled: true, filePaths: [] }) },
    pluginService: {
      saveImGatewayQqOfficialCredentials: (payload) => { credentialCalls.push(['qq-save', payload]); return { ok: true } },
      clearImGatewayQqOfficialCredentials: () => { credentialCalls.push(['qq-clear']); return { ok: true } },
      saveImGatewayWecomCredentials: (payload) => { credentialCalls.push(['wecom-save', payload]); return { ok: true } },
      clearImGatewayWecomCredentials: () => { credentialCalls.push(['wecom-clear']); return { ok: true } },
      openDashboard: (pluginId, dashboardId, options) => ({ pluginId, dashboardId, options })
    },
    pluginInstallService: { inspectPluginPackage: () => ({ ok: true }) }
  })

  assert.equal(handlers.has('plugins:update'), false)
  assert.equal(handlers.has('plugins:uninstall'), false)
  assert.equal(handlers.has('plugins:set-enabled'), false)
  assert.deepEqual(await handlers.get(IPC.PLUGINS_SAVE_IM_GATEWAY_QQ_CREDENTIALS)(null, null), { ok: true })
  assert.deepEqual(await handlers.get(IPC.PLUGINS_OPEN_DASHBOARD)(null, null), { pluginId: undefined, dashboardId: undefined, options: {} })
  assert.deepEqual(credentialCalls, [['qq-save', {}]])

  const { createPluginService } = await import('../../services/backend/domains/plugins/index.js')
  const tmpPluginDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-wave9-backend-plugin-'))
  try {
    const installedDir = path.join(tmpPluginDir, 'plugins', 'focus-timer')
    fs.mkdirSync(installedDir, { recursive: true })
    fs.writeFileSync(path.join(installedDir, 'plugin.json'), JSON.stringify({
      id: 'focus-timer',
      name: 'Focus Timer',
      version: '1.0.0',
      description: 'Focus timer fixture',
      permissions: [],
      commands: []
    }))
    const events = []
    let stopResolved = false
    const domain = createPluginService({
      root: tmpPluginDir,
      userDataDir: tmpPluginDir,
      lifecycle: {
        status: () => ({ status: 'running', pid: 4321 }),
        stop: async (pluginId) => {
          events.push(['stop-start', pluginId])
          await new Promise((resolve) => setTimeout(resolve, 15))
          stopResolved = true
          events.push(['stop-done', pluginId])
          return { ok: true }
        },
        stopAll: async () => ({ ok: true })
      },
      installer: {
        getPendingSelectionPluginId: () => 'focus-timer',
        updatePlugin: (selectionId) => {
          events.push(['update', selectionId, stopResolved])
          return { ok: true, pluginId: 'focus-timer' }
        },
        uninstallPlugin: (pluginId) => {
          events.push(['uninstall', pluginId, stopResolved])
          return { ok: true, pluginId }
        }
      }
    })

    await domain.commitUpdate('sel-1')
    stopResolved = false
    await domain.remove('focus-timer')
    assert.deepEqual(events, [
      ['stop-start', 'focus-timer'],
      ['stop-done', 'focus-timer'],
      ['update', 'sel-1', true],
      ['stop-start', 'focus-timer'],
      ['stop-done', 'focus-timer'],
      ['uninstall', 'focus-timer', true]
    ])
  } finally {
    fs.rmSync(tmpPluginDir, { recursive: true, force: true })
  }
})

test('backend process-runtime prevents immediate-exit zombies, sanitizes pipes, and waits briefly after SIGKILL', async (t) => {
  const { createPluginProcessRuntime } = await import('../../services/backend/domains/plugins/process-runtime.js')
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-wave5-proc-runtime-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))

  const logs = []
  const bridgeCloses = []
  let childCount = 0
  let secondChild = null
  const runtime = createPluginProcessRuntime({
    platform: 'linux',
    execPath: '/usr/bin/node',
    electronVersion: undefined,
    processEnv: { PATH: '/usr/bin' },
    stopGraceMs: 10,
    postKillWaitMs: 60,
    logger: {
      info: (_msg, meta) => logs.push({ level: 'info', meta }),
      warn: (_msg, meta) => logs.push({ level: 'warn', meta }),
      error: () => {}
    },
    bridgeServer: {
      listen: async ({ token }) => ({ url: 'http://127.0.0.1:43210', token }),
      closePlugin: async (pluginId) => { bridgeCloses.push(pluginId) }
    },
    spawnProcess: () => {
      childCount += 1
      const child = createFakeProcess({ pid: 8000 + childCount })
      if (childCount === 1) {
        queueMicrotask(() => {
          child.stdout.write('sk-testSecret_12345678 /Users/mango/private/file.txt\n')
          child.emit('exit', 1, null)
        })
      } else {
        secondChild = child
      }
      return child
    },
    signalProcessTree: (_pid, signal) => {
      if (signal === 'SIGKILL' && secondChild) {
        setTimeout(() => secondChild.emit('exit', null, 'SIGKILL'), 15)
      }
      return true
    }
  })

  const definition = {
    manifest: {
      id: 'immediate-exit-plugin',
      basePath: root,
      entries: { services: [{ id: 's1', command: 'node s1.js', cwd: '.' }] }
    }
  }

  await runtime.start({ plugin: { id: 'immediate-exit-plugin' }, definition })
  await new Promise((resolve) => setTimeout(resolve, 20))

  const stopAlready = await runtime.stop({ plugin: { id: 'immediate-exit-plugin' } })
  assert.equal(stopAlready.alreadyStopped, true)
  assert.equal(logs.some((entry) => entry.meta?.text?.includes('sk-testSecret_12345678')), false)
  assert.equal(logs.some((entry) => entry.meta?.text?.includes('/Users/mango/private')), false)
  assert.equal(bridgeCloses.includes('immediate-exit-plugin'), true)

  await runtime.start({ plugin: { id: 'immediate-exit-plugin' }, definition })
  let exitObserved = false
  secondChild.once('exit', () => { exitObserved = true })
  await runtime.stop({ plugin: { id: 'immediate-exit-plugin' } })
  assert.equal(exitObserved, true)
})

test('backend process-ledger skips PowerShell on dead PIDs and escalates SIGTERM to SIGKILL on sweep', async (t) => {
  const { createProcessLedger } = await import('../../services/backend/domains/plugins/process-ledger.js')
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-wave5-ledger-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))

  let inspectCalls = 0
  const deadLedger = createProcessLedger({
    userDataDir: root,
    platform: 'win32',
    killProcess: () => {
      const err = new Error('ESRCH')
      err.code = 'ESRCH'
      throw err
    },
    execFileSyncImpl: () => {
      inspectCalls += 1
      return ''
    }
  })
  deadLedger.register(999999, { processName: 'node.exe', startedAt: 100 })
  assert.deepEqual(deadLedger.sweep(), { checked: 1, killed: 0 })
  assert.equal(inspectCalls, 0)

  const root2 = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-wave5-ledger-kill-'))
  t.after(() => fs.rmSync(root2, { recursive: true, force: true }))
  let aliveFlag = true
  const signals = []
  const stubbornLedger = createProcessLedger({
    userDataDir: root2,
    sweepGraceMs: 10,
    postKillWaitMs: 10,
    isAlive: (entry) => (aliveFlag ? { pid: entry.pid, processName: 'node', startedAt: 500 } : false),
    kill: (pid, signal) => {
      signals.push({ pid, signal })
      if (signal === 'SIGKILL') aliveFlag = false
    }
  })
  stubbornLedger.register(4242, { processName: 'node', startedAt: 500 })
  assert.deepEqual(stubbornLedger.sweep(), { checked: 1, killed: 1 })
  assert.deepEqual(signals, [
    { pid: 4242, signal: 'SIGTERM' },
    { pid: 4242, signal: 'SIGKILL' }
  ])
})

test('backend registry.list reads plugin directory once instead of O(N^2) scans and index exports clean surface', async (t) => {
  const { createPluginRegistry } = await import('../../services/backend/domains/plugins/registry.js')
  const { createPluginService: createBackendPluginService } = await import('../../services/backend/domains/plugins/index.js')
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-wave5-registry-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))

  const pluginsDir = path.join(root, 'plugins')
  for (let i = 0; i < 6; i += 1) {
    const dir = path.join(pluginsDir, `plugin-${i}`)
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(path.join(dir, 'plugin.json'), JSON.stringify({
      id: `plugin-${i}`,
      name: `Plugin ${i}`,
      version: '1.0.0'
    }))
  }

  let settingsReads = 0
  const settings = {
    read: () => {
      settingsReads += 1
      return { version: 1, values: { plugins: { enabled: {}, config: {} } } }
    },
    patch: () => {}
  }

  const origReaddirSync = fs.readdirSync
  let pluginDirScans = 0
  fs.readdirSync = (target, options) => {
    if (path.resolve(String(target)) === path.resolve(pluginsDir)) pluginDirScans += 1
    return origReaddirSync(target, options)
  }
  t.after(() => { fs.readdirSync = origReaddirSync })

  const registry = createPluginRegistry({ userDataDir: root, settings })
  settingsReads = 0
  pluginDirScans = 0
  const listed = registry.list()
  assert.equal(listed.length, 6)
  assert.equal(pluginDirScans, 1)
  assert.equal(settingsReads, 1)

  const backendIndexSource = fs.readFileSync(
    path.resolve(__dirname, '../../services/backend/domains/plugins/index.js'),
    'utf8'
  )
  assert.equal(backendIndexSource.match(/clearInstallSelection:/g)?.length ?? 0, 1)
  assert.equal(typeof createBackendPluginService, 'function')
})

test('backend plugin-command-server decodes URI route params and honors platform command overrides', async (t) => {
  const { createPluginCommandServer } = await import('../../services/backend/bridge/plugin-command-server.js')
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-wave5-cmd-server-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))

  fs.writeFileSync(path.join(root, 'override.js'), [
    ";(async () => {",
    "  const res = await fetch(process.env.OPENPET_BRIDGE_URL + '/pet/say', {",
    "    method: 'POST',",
    "    headers: { authorization: 'Bearer ' + process.env.OPENPET_BRIDGE_TOKEN, 'content-type': 'application/json' },",
    "    body: JSON.stringify({ text: 'from platform override' })",
    "  })",
    "  console.log(JSON.stringify(await res.json()))",
    "})().catch((err) => { console.error(err); process.exitCode = 1 })"
  ].join('\n'))

  const calls = []
  const definition = {
    manifest: {
      id: '@scope/plugin',
      basePath: root,
      entries: {
        commands: [{
          id: 'cmd:say',
          command: 'node missing-default.js',
          cwd: '.',
          platforms: {
            [process.platform]: { command: 'node override.js', cwd: '.' }
          }
        }]
      }
    }
  }
  const server = createPluginCommandServer({
    plugins: {
      definition: () => definition,
      config: () => ({}),
      runtimeDirs: () => ({ dataDir: root, cacheDir: root, logDir: root }),
      handleCommandCapability: async (pluginId, capability, payload) => {
        calls.push({ pluginId, capability, payload })
        return { ok: true, decoded: pluginId }
      }
    },
    jobs: { insert: (input) => input }
  })
  t.after(() => server.close())

  const output = await server.execute('@scope/plugin', 'cmd:say', {})
  assert.deepEqual(output.result, { ok: true, decoded: '@scope/plugin' })
  assert.deepEqual(calls, [{
    pluginId: '@scope/plugin',
    capability: 'pet:say',
    payload: { text: 'from platform override' }
  }])
})

test('backend plugin-runtime-server supports get/plain response headers and restricts settings:read', async () => {
  const { createPluginRuntimeServer } = await import('../../services/backend/bridge/plugin-runtime-server.js')
  const server = createPluginRuntimeServer({
    plugins: {
      get: () => ({ id: 'demo', permissions: ['network', 'settings:read'] })
    },
    settings: {
      read: () => ({
        version: 7,
        values: {
          pet: { name: 'Mimi', nestedToken: 'secret-value' },
          ai: { apiKey: 'sk-secret', conversations: { main: [] } },
          localHttp: { token: 'local-bearer' },
          models: { imageGeneration: { apiKeyRef: 'secret:1' } },
          plugins: { storage: { other: { secret: 42 } } }
        }
      })
    },
    network: {
      fetch: async (_plugin, payload) => {
        if (payload.mode === 'get') {
          return {
            ok: true,
            status: 200,
            headers: { get: (name) => (name === 'content-type' ? 'application/json' : '') },
            text: async () => '{"via":"get"}'
          }
        }
        return {
          ok: true,
          status: 200,
          headers: { 'Content-Type': 'text/plain', 'X-Custom': ['a', 'b'] },
          text: async () => 'plain'
        }
      }
    }
  })

  const viaGet = await server.handleCapability('demo', 'network:fetch', { url: 'https://example.com', mode: 'get' })
  assert.equal(viaGet.headers['content-type'], 'application/json')

  const viaPlain = await server.handleCapability('demo', 'network:fetch', { url: 'https://example.com', mode: 'plain' })
  assert.deepEqual(viaPlain.headers, { 'content-type': 'text/plain', 'x-custom': 'a, b' })

  const settingsView = await server.handleCapability('demo', 'settings:read', {})
  assert.deepEqual(settingsView, {
    version: 7,
    values: {
      pet: { name: 'Mimi' }
    }
  })
})
