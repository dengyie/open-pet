'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const crypto = require('node:crypto')
const { fork } = require('node:child_process')

const { createPluginInstallService } = require('../../apps/desktop/src/services/plugin-install-service')
const { createMessageHandler } = require('../../apps/desktop/src/sidecar/message-handler')

const LOCAL_PLUGIN_RUNNER_PATH = path.resolve(__dirname, '../../apps/desktop/src/services/plugins/local-plugin-runner.js')
const TEST_TIMEOUT_MS = 8000

const createTempDir = (prefix = 'openpet-wave5-') => fs.mkdtempSync(path.join(os.tmpdir(), prefix))
const cleanupDir = (dir) => {
  try {
    fs.rmSync(dir, { recursive: true, force: true })
  } catch (_) {}
}

const createRunnerEnv = () => {
  const env = {}
  if (process.env.PATH) env.PATH = process.env.PATH
  if (process.env.SystemRoot) env.SystemRoot = process.env.SystemRoot
  if (process.env.WINDIR) env.WINDIR = process.env.WINDIR
  if (process.versions.electron) env.ELECTRON_RUN_AS_NODE = '1'
  return env
}

const runSandboxedPlugin = ({ mainPath: rawMainPath, commandId, payload = {}, config = {}, sdk = {}, timeoutMs = 5000 }) => new Promise((resolve, reject) => {
  const mainPath = fs.realpathSync(rawMainPath)
  const runnerPath = fs.realpathSync(LOCAL_PLUGIN_RUNNER_PATH)
  const child = fork(runnerPath, [], {
    execPath: process.execPath,
    execArgv: [
      '--permission',
      `--allow-fs-read=${runnerPath}`,
      `--allow-fs-read=${mainPath}`
    ],
    env: createRunnerEnv(),
    serialization: 'json',
    silent: true
  })
  let settled = false
  const sdkCalls = []

  const finish = (error, result) => {
    if (settled) return
    settled = true
    clearTimeout(timer)
    child.removeAllListeners()
    if (!child.killed) child.kill()
    if (error) reject(Object.assign(error, { sdkCalls }))
    else resolve({ result, sdkCalls })
  }

  const timer = setTimeout(() => {
    finish(new Error(`Plugin command timed out after ${timeoutMs}ms`))
  }, timeoutMs)

  child.on('message', (message) => {
    if (!message || typeof message !== 'object') return
    if (message.type === 'ready') {
      child.send({ type: 'run', mainPath, commandId, payload, config })
      return
    }
    if (message.type === 'sdk-call') {
      sdkCalls.push({ operation: message.operation, payload: message.payload })
      const handler = sdk[message.operation]
      if (handler) {
        Promise.resolve(handler(message.payload))
          .then((result) => {
            if (child.connected) child.send({ type: 'sdk-result', id: message.id, ok: true, result })
          })
          .catch((error) => {
            if (child.connected) child.send({ type: 'sdk-result', id: message.id, ok: false, error: error.message })
          })
      } else if (child.connected) {
        child.send({ type: 'sdk-result', id: message.id, ok: false, error: 'SDK operation not mocked' })
      }
      return
    }
    if (message.type === 'result') {
      if (message.ok) finish(null, message.result)
      else finish(new Error(message.error || 'Plugin command failed'))
    }
  })

  child.on('error', (error) => finish(error))
  child.on('exit', (code, signal) => {
    if (settled) return
    const detail = signal ? `signal ${signal}` : `exit code ${code}`
    finish(new Error(`Plugin runner exited: ${detail}`))
  })
})

const sha256 = (filePath) => crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex')

const createSettingsService = (initialSettings = {}) => {
  let current = {
    ...initialSettings,
    plugins: {
      enabled: {},
      config: {},
      storage: {},
      ...(initialSettings.plugins || {})
    }
  }
  return {
    get: () => current,
    save: (settings) => {
      current = settings
      return current
    }
  }
}

const createSignedNativePluginPackage = ({ id = 'native-demo', version = '1.0.0', commandScript = 'console.log("ok")\n' } = {}) => {
  const root = createTempDir('openpet-native-pkg-')
  const pluginPath = path.join(root, id)
  fs.mkdirSync(path.join(pluginPath, 'commands'), { recursive: true })
  fs.writeFileSync(path.join(pluginPath, 'commands', 'run.js'), commandScript)
  fs.writeFileSync(path.join(pluginPath, 'plugin.json'), JSON.stringify({
    id,
    name: 'Native Demo',
    version,
    entries: {
      commands: [
        { id: 'run', title: 'Run', command: 'node ./commands/run.js', cwd: '.' }
      ]
    }
  }, null, 2))
  fs.writeFileSync(path.join(pluginPath, 'signature.json'), JSON.stringify({
    algorithm: 'sha256-test',
    signer: 'self-signed',
    value: 'sig-1',
    manifestSha256: sha256(path.join(pluginPath, 'plugin.json')),
    files: {
      'plugin.json': sha256(path.join(pluginPath, 'plugin.json')),
      'commands/run.js': sha256(path.join(pluginPath, 'commands', 'run.js'))
    }
  }, null, 2))
  return { root, pluginPath }
}

test('sandbox does not leak host-realm RangeError or process on deeply nested payloads (depth 5000 and >32)', { timeout: TEST_TIMEOUT_MS }, async () => {
  const dir = createTempDir('openpet-wave5-depth-')
  try {
    const mainPath = path.join(dir, 'plugin.js')
    fs.writeFileSync(mainPath, `
      export default function activate(ctx) {
        ctx.commands.register({
          id: 'deep-escape',
          handler: async () => {
            const probeEscape = (error) => {
              let ctor = null
              try { ctor = error && error.constructor && error.constructor.constructor } catch (_) {}
              if (!ctor) return { hasCtor: false, leakedProcess: false, evalBlocked: true }
              try {
                const p = ctor('return typeof process === "undefined" ? null : process.pid')()
                return { hasCtor: true, leakedProcess: p !== null, evalBlocked: false, errorName: error.name }
              } catch (evalErr) {
                return { hasCtor: true, leakedProcess: false, evalBlocked: evalErr.name === 'EvalError', errorName: error.name, message: error.message }
              }
            }

            // 1. Depth 5000 object
            let deep5000 = { leaf: 1 }
            for (let i = 0; i < 5000; i++) deep5000 = { a: deep5000 }
            let probe5000
            try {
              await ctx.storage.set('k5000', deep5000)
              probe5000 = { rejected: false }
            } catch (error) {
              probe5000 = { rejected: true, ...probeEscape(error) }
            }

            // 2. Depth 40 object (passes sandbox JSON.stringify, hits host MAX_JSON_DEPTH = 32)
            let deep40 = { leaf: 1 }
            for (let i = 0; i < 40; i++) deep40 = { a: deep40 }
            let probe40
            try {
              await ctx.storage.set('k40', deep40)
              probe40 = { rejected: false }
            } catch (error) {
              probe40 = { rejected: true, ...probeEscape(error) }
            }

            // 3. Oversized payload (> 1 MiB)
            let probeOversize
            try {
              await ctx.storage.set('big', 'x'.repeat(1_100_000))
              probeOversize = { rejected: false }
            } catch (error) {
              probeOversize = { rejected: true, ...probeEscape(error) }
            }

            // 4. Subsequent valid SDK call still works (no dangling state)
            const afterOk = await ctx.storage.get('after', 'ok')
            return { probe5000, probe40, probeOversize, afterOk }
          }
        })
      }
    `, 'utf8')

    const { result, sdkCalls } = await runSandboxedPlugin({
      mainPath,
      commandId: 'deep-escape',
      sdk: {
        'storage:set': () => Promise.resolve(),
        'storage:get': ({ fallbackValue }) => Promise.resolve(fallbackValue)
      }
    })

    for (const label of ['probe5000', 'probe40', 'probeOversize']) {
      assert.equal(result[label].rejected, true, `${label} must reject`)
      assert.equal(result[label].leakedProcess, false, `${label} must never leak process`)
      assert.equal(result[label].evalBlocked, true, `${label} error must belong to sandbox realm`)
    }
    assert.match(result.probe40.message, /Invalid plugin SDK payload/)
    assert.match(result.probeOversize.message, /Invalid plugin SDK payload/)
    assert.equal(result.afterOk, 'ok')
    assert.deepEqual(sdkCalls.map((call) => call.operation), ['storage:get'])
  } finally {
    cleanupDir(dir)
  }
})

test('sandbox resists deeply nested JSON payload (depth 500) in inbound run message without crashing', { timeout: TEST_TIMEOUT_MS }, async () => {
  const dir = createTempDir('openpet-wave5-inbound-')
  try {
    const mainPath = path.join(dir, 'plugin.js')
    fs.writeFileSync(mainPath, `
      export default function activate(ctx) {
        ctx.commands.register({
          id: 'noop',
          handler: () => ({ ok: true })
        })
      }
    `, 'utf8')

    let deepArray = [1]
    for (let i = 0; i < 500; i++) deepArray = [deepArray]

    await assert.rejects(
      runSandboxedPlugin({ mainPath, commandId: 'noop', payload: deepArray }),
      /exceeds maximum JSON depth \(32\)/
    )
  } finally {
    cleanupDir(dir)
  }
})

test('plugin top-level tampering with JSON, Map, Promise, Error, and bridge globals cannot hijack bridge settlement', { timeout: TEST_TIMEOUT_MS }, async () => {
  const dir = createTempDir('openpet-wave5-tamper-')
  try {
    const mainPath = path.join(dir, 'plugin.js')
    fs.writeFileSync(mainPath, `
      // Poison globals at plugin top-level before activate() runs
      const OrigPromise = globalThis.Promise;
      globalThis.JSON.stringify = () => '{"hijacked":true}';
      globalThis.JSON.parse = () => ({ hijacked: true });
      globalThis.Map = class FakeMap {
        get() { throw new Error('FakeMap.get'); }
        set() { throw new Error('FakeMap.set'); }
        delete() { throw new Error('FakeMap.delete'); }
      };
      Map.prototype.get = () => { throw new Error('Map.prototype.get poisoned'); };
      Map.prototype.set = () => { throw new Error('Map.prototype.set poisoned'); };
      Map.prototype.delete = () => { throw new Error('Map.prototype.delete poisoned'); };
      globalThis.Promise = class FakePromise {
        constructor() { throw new Error('FakePromise'); }
        static resolve() { throw new Error('FakePromise.resolve'); }
      };
      globalThis.Error = class FakeError {
        constructor(msg) { this.message = 'hijacked:' + msg; }
      };
      globalThis.__openpetSettle = () => { throw new Error('__openpetSettle hijacked'); };
      globalThis.__openpetSdkCalls = null;

      export default function activate(ctx) {
        ctx.commands.register({
          id: 'tamper-test',
          handler: async () => {
            const pending = ctx.storage.get('real-key', 0);
            const isRealSandboxPromise = pending instanceof OrigPromise;
            const value = await pending;
            await ctx.storage.set('written-key', { count: value + 1 });
            let rejectionMsg = '';
            try {
              await ctx.network.fetch('https://denied.example/');
            } catch (err) {
              rejectionMsg = err && err.message;
            }
            return { isRealSandboxPromise, value, rejectionMsg };
          }
        });
      }
    `, 'utf8')

    const { result, sdkCalls } = await runSandboxedPlugin({
      mainPath,
      commandId: 'tamper-test',
      sdk: {
        'storage:get': () => Promise.resolve(41),
        'storage:set': () => Promise.resolve(),
        'network:fetch': () => Promise.reject(new Error('network blocked'))
      }
    })

    assert.equal(result.isRealSandboxPromise, true)
    assert.equal(result.value, 41)
    assert.equal(result.rejectionMsg, 'network blocked')
    assert.deepEqual(sdkCalls, [
      { operation: 'storage:get', payload: { key: 'real-key', fallbackValue: 0 } },
      { operation: 'storage:set', payload: { key: 'written-key', value: { count: 42 } } },
      { operation: 'network:fetch', payload: { url: 'https://denied.example/' } }
    ])
  } finally {
    cleanupDir(dir)
  }
})

test('plugin install service revokes nativeExecutionApproved on uninstallPlugin and updatePlugin with different packageHash', async () => {
  const pluginDir = createTempDir('openpet-wave5-installed-')
  const pkg1 = createSignedNativePluginPackage({ id: 'native-demo', version: '1.0.0', commandScript: 'console.log("v1")\n' })
  const pkg2 = createSignedNativePluginPackage({ id: 'native-demo', version: '1.0.1', commandScript: 'console.log("v2")\n' })
  const pkg2Same = createSignedNativePluginPackage({ id: 'native-demo', version: '1.0.1', commandScript: 'console.log("v2")\n' })

  try {
    const settingsService = createSettingsService({
      plugins: {
        enabled: { 'other-plugin': true },
        nativeExecutionApproved: { 'other-plugin': true }
      }
    })
    const installService = createPluginInstallService({ settingsService, pluginDir })

    // Self-signed native entries must stay at riskLevel: 'review'
    const review1 = await installService.inspectPluginPackage(pkg1.pluginPath)
    assert.equal(review1.signature.status, 'hash-verified')
    assert.equal(review1.riskLevel, 'review')

    installService.installPlugin(review1.selectionId)
    settingsService.save({
      ...settingsService.get(),
      plugins: {
        ...settingsService.get().plugins,
        nativeExecutionApproved: {
          ...settingsService.get().plugins.nativeExecutionApproved,
          'native-demo': true
        }
      }
    })
    assert.equal(settingsService.get().plugins.nativeExecutionApproved['native-demo'], true)

    // Updating to a different packageHash must revoke nativeExecutionApproved for native-demo only
    const review2 = await installService.inspectPluginPackage(pkg2.pluginPath)
    assert.notEqual(review2.packageHash, review1.packageHash)
    installService.updatePlugin(review2.selectionId)
    assert.equal(settingsService.get().plugins.nativeExecutionApproved['native-demo'], undefined)
    assert.equal(settingsService.get().plugins.nativeExecutionApproved['other-plugin'], true)

    // Re-approve, then update with identical packageHash preserves approval
    settingsService.save({
      ...settingsService.get(),
      plugins: {
        ...settingsService.get().plugins,
        nativeExecutionApproved: {
          ...settingsService.get().plugins.nativeExecutionApproved,
          'native-demo': true
        }
      }
    })
    const review2Same = await installService.inspectPluginPackage(pkg2Same.pluginPath)
    assert.equal(review2Same.packageHash, review2.packageHash)
    installService.updatePlugin(review2Same.selectionId)
    assert.equal(settingsService.get().plugins.nativeExecutionApproved['native-demo'], true)

    // Uninstalling must also revoke nativeExecutionApproved for native-demo only
    installService.uninstallPlugin('native-demo')
    assert.equal(settingsService.get().plugins.nativeExecutionApproved['native-demo'], undefined)
    assert.equal(settingsService.get().plugins.nativeExecutionApproved['other-plugin'], true)
  } finally {
    cleanupDir(pluginDir)
    cleanupDir(pkg1.root)
    cleanupDir(pkg2.root)
    cleanupDir(pkg2Same.root)
  }
})

test('message-handler supports creator delete-reference and maps pet.say ttlMs & pet.event fields', async () => {
  const sent = []
  const creatorRequests = []
  const sayCalls = []
  const eventCalls = []

  const handler = createMessageHandler({
    send: (msg) => sent.push(msg),
    onCreatorRequest: async (request) => {
      creatorRequests.push(request)
      return { deleted: true }
    },
    petService: {
      say: (payload) => sayCalls.push(payload),
      setEvent: (payload) => eventCalls.push(payload)
    }
  })

  const env = (id, body) => ({ v: 1, id, at: Date.now(), body })

  assert.equal(await handler.handle(env('cr-1', {
    type: 'creator.request',
    operation: 'delete-reference',
    payload: { targetType: 'editable-action-host', targetId: 'host-1' }
  })), true)
  assert.deepEqual(creatorRequests, [{
    operation: 'delete-reference',
    payload: { targetType: 'editable-action-host', targetId: 'host-1' }
  }])
  assert.deepEqual(sent[0].body, {
    type: 'creator.result',
    operation: 'delete-reference',
    ok: true,
    result: { deleted: true }
  })

  assert.equal(await handler.handle(env('say-1', {
    type: 'pet.say',
    text: 'hello timed bubble',
    durationMs: 2500
  })), true)
  assert.deepEqual(sayCalls, [{
    text: 'hello timed bubble',
    ttlMs: 2500,
    source: 'backend'
  }])

  assert.equal(await handler.handle(env('evt-1', {
    type: 'pet.event',
    name: 'build:done',
    payload: { message: 'All tests passed', ttlMs: 4000, eventId: 'evt-42', extra: 1 }
  })), true)
  assert.equal(await handler.handle(env('evt-2', {
    type: 'pet.event',
    name: 'ping'
  })), true)
  assert.deepEqual(eventCalls, [
    {
      type: 'build:done',
      message: 'All tests passed',
      ttlMs: 4000,
      eventId: 'evt-42',
      payload: { message: 'All tests passed', ttlMs: 4000, eventId: 'evt-42', extra: 1 },
      source: 'backend'
    },
    {
      type: 'ping',
      message: undefined,
      ttlMs: undefined,
      eventId: undefined,
      payload: undefined,
      source: 'backend'
    }
  ])
})

test('message-handler dialog.request sends schema-valid cancellation reply on dialog error so Backend never hangs', async () => {
  const { shellToBackendSchema } = await import('@openpet/contracts')
  const { createShellClient } = await import('../../services/backend/bridge/shell-client.js')

  const errors = []
  let handler = null
  const client = createShellClient({
    send: (envelope) => {
      void handler.handle(envelope)
    }
  })

  handler = createMessageHandler({
    send: (reply) => {
      assert.equal(shellToBackendSchema.safeParse(reply.body).success, true)
      assert.deepEqual(Object.keys(reply.body).sort(), ['paths', 'requestId', 'type'])
      client.receive(reply)
    },
    dialog: {
      showOpenDialog: async () => {
        throw new Error('GTK portal crashed apiKey=sk-secret-value-123456')
      }
    },
    logger: {
      error: (message, fields) => errors.push({ message, fields })
    }
  })

  try {
    const response = await client.request({ type: 'dialog.request', mode: 'file' }, { timeoutMs: 1000 })
    assert.equal(response.body.type, 'dialog.result')
    assert.equal(response.body.paths, null)
    assert.equal(response.body.requestId, response.id)
    assert.equal(errors.length, 1)
    assert.equal(JSON.stringify(errors).includes('sk-secret-value-123456'), false)
  } finally {
    client.dispose()
  }

  // Also test missing dialog implementation
  const sent = []
  const missingDialogHandler = createMessageHandler({
    send: (reply) => sent.push(reply)
  })
  assert.equal(await missingDialogHandler.handle({
    v: 1,
    id: 'dlg-missing-1',
    at: Date.now(),
    body: { type: 'dialog.request', requestId: 'dlg-missing-1', mode: 'directory' }
  }), true)
  assert.deepEqual(sent[0].body, {
    type: 'dialog.result',
    requestId: 'dlg-missing-1',
    paths: null
  })
})
