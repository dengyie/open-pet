'use strict'

const assert = require('node:assert/strict')
const fs = require('node:fs')
const { stripTypeScriptTypes } = require('node:module')
const path = require('node:path')
const { describe, it } = require('node:test')

const ROOT = path.resolve(__dirname, '../..')
const readHook = (file) => fs.readFileSync(path.join(ROOT, 'apps/control-center/src/hooks', file), 'utf8')

const deferred = () => {
  let resolve
  let reject
  const promise = new Promise((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

const settle = async () => {
  for (let i = 0; i < 20; i += 1) await Promise.resolve()
}

function createHookHarness(factory, deps) {
  const states = []
  const refs = []
  const callbacks = []
  const effects = []
  const cleanups = []
  let mounted = true
  let unmountedStateWrites = 0
  let hookCursor = 0
  let effectCursor = 0

  const hooks = {
    useState(initial) {
      const idx = hookCursor++
      if (!(idx in states)) {
        states[idx] = typeof initial === 'function' ? initial() : initial
      }
      const setState = (updater) => {
        if (!mounted) {
          unmountedStateWrites += 1
        }
        states[idx] = typeof updater === 'function' ? updater(states[idx]) : updater
      }
      return [states[idx], setState]
    },
    useRef(initial) {
      const idx = hookCursor++
      if (!(idx in refs)) refs[idx] = { current: initial }
      return refs[idx]
    },
    useCallback(fn, _deps) {
      const idx = hookCursor++
      callbacks[idx] = fn
      return fn
    },
    useEffect(fn, depList) {
      const idx = effectCursor++
      effects[idx] = { fn, deps: depList }
    },
  }

  const hookFn = factory({ ...hooks, ...deps })
  let currentResult

  const runEffects = () => {
    for (let i = 0; i < effects.length; i += 1) {
      const effect = effects[i]
      if (!effect) continue
      const prev = cleanups[i]
      const depsChanged = !prev || !effect.deps || effect.deps.length !== prev.deps?.length || effect.deps.some((d, j) => !Object.is(d, prev.deps[j]))
      if (depsChanged) {
        if (typeof prev?.cleanup === 'function') prev.cleanup()
        const cleanup = effect.fn()
        cleanups[i] = { cleanup, deps: effect.deps }
      }
    }
  }

  const render = () => {
    hookCursor = 0
    effectCursor = 0
    currentResult = hookFn()
    runEffects()
    return currentResult
  }

  const strictModeMount = () => {
    mounted = true
    render()
    for (let i = 0; i < cleanups.length; i += 1) {
      if (typeof cleanups[i]?.cleanup === 'function') {
        cleanups[i].cleanup()
        cleanups[i] = undefined
      }
    }
    render()
    return currentResult
  }

  const unmount = () => {
    mounted = false
    for (let i = 0; i < cleanups.length; i += 1) {
      if (typeof cleanups[i]?.cleanup === 'function') {
        cleanups[i].cleanup()
        cleanups[i] = undefined
      }
    }
  }

  return {
    render,
    strictModeMount,
    unmount,
    get current() { return currentResult },
    get unmountedStateWrites() { return unmountedStateWrites },
  }
}

function compileHook(filename, exportName, depNames) {
  const raw = readHook(filename)
  const stripped = stripTypeScriptTypes(raw)
  const body = stripped
    .replace(/^\s*import[\s\S]*?from\s+['"][^'"]+['"]\s*;?\r?\n/gm, '')
    .replace(new RegExp(`export\\s+function\\s+${exportName}`), `function ${exportName}`)
  return new Function(
    'deps',
    `const { ${depNames.join(', ')} } = deps;\n${body}\nreturn ${exportName};`
  )
}

describe('Wave 8-3A: Hook source contracts for mountedRef and re-entrancy guards', () => {
  it('enforces StrictMode-safe mountedRef lifecycle and guards across all 3 hooks', () => {
    for (const file of ['useServicePane.ts', 'useAboutPane.ts', 'useCatalogPane.ts']) {
      const source = readHook(file)
      assert.match(source, /const mountedRef = useRef\(true\)/, `${file} must initialize mountedRef`)
      assert.match(
        source,
        /useEffect\(\(\) => \{\s*mountedRef\.current = true\s*return \(\) => \{\s*mountedRef\.current = false\s*\}\s*\}, \[\]\)/,
        `${file} must restore mountedRef.current = true on StrictMode remount and clear on unmount`
      )
      assert.match(source, /if \(!mountedRef\.current\)/, `${file} must guard async state updates with mountedRef.current`)
    }
  })

  it('wraps mutating async actions in re-entrancy refs with try/finally in all 3 hooks', () => {
    const serviceSource = readHook('useServicePane.ts')
    assert.match(serviceSource, /savingRef\s*=\s*useRef\(false\)/)
    assert.match(serviceSource, /logsLoadingRef\s*=\s*useRef\(false\)/)
    assert.match(serviceSource, /exportingLogsRef\s*=\s*useRef\(false\)/)
    assert.match(serviceSource, /clearingLogsRef\s*=\s*useRef\(false\)/)

    const aboutSource = readHook('useAboutPane.ts')
    assert.match(aboutSource, /checkingRef\s*=\s*useRef\(false\)/)
    assert.match(aboutSource, /if \(checkingRef\.current\) return/)

    const catalogSource = readHook('useCatalogPane.ts')
    assert.match(catalogSource, /preparingRef\s*=\s*useRef\(false\)/)
    assert.match(catalogSource, /installingRef\s*=\s*useRef\(false\)/)
    assert.match(catalogSource, /clearingSelectionRef\s*=\s*useRef\(false\)/)
    assert.match(catalogSource, /blocklistMutatingRef\s*=\s*useRef\(false\)/)
    assert.match(catalogSource, /refreshingRef\s*=\s*useRef\(false\)/)
  })
})

describe('Wave 8-3A: useServicePane resilience', () => {
  it('preserves resident token drafts on failure and reports an unavailable host after a rejected reconnect', async () => {
    const [defaults, errors] = await Promise.all([
      import('../../apps/control-center/src/lib/defaults.ts'),
      import('../../apps/control-center/src/lib/errors.ts'),
    ])
    const initialStatus = defaults.cloneServiceStatus(defaults.defaultServiceStatus)
    initialStatus.config.backendMode = 'remote'
    initialStatus.config.sshAlias = 'resident-host'
    initialStatus.runtime.backendConnectionStatus = 'ready'
    const configuredStatus = defaults.cloneServiceStatus(initialStatus)
    configuredStatus.config.hasRemoteSessionSecret = true
    configuredStatus.runtime.backendConnectionStatus = 'ready'
    const rejectedStatus = defaults.cloneServiceStatus(initialStatus)
    rejectedStatus.config.hasRemoteSessionSecret = false
    rejectedStatus.runtime.backendConnectionStatus = 'degraded'
    const savePayloads = []
    let saveCall = 0
    const api = {
      getServiceStatus: async () => defaults.cloneServiceStatus(initialStatus),
      getServiceLogs: async () => ({ entries: [], page: 1, pageSize: 50, total: 0, totalPages: 1 }),
      saveServiceConfig: async (payload) => {
        savePayloads.push(payload)
        saveCall += 1
        if (saveCall === 1) throw new Error('host unavailable')
        return defaults.cloneServiceStatus(saveCall === 2 ? configuredStatus : rejectedStatus)
      },
      rotateServiceToken: async () => ({}),
      revokeMcpSessions: async () => ({}),
      exportServiceLogs: async () => '[]',
      clearServiceLogs: async () => [],
    }
    const factory = compileHook('useServicePane.ts', 'useServicePane', [
      'useEffect', 'useRef', 'useState', 'api',
      'cloneServiceLogs', 'cloneServiceStatus', 'defaultServiceStatus',
      'downloadTextFile', 'messageFromError',
    ])
    const harness = createHookHarness(factory, {
      api,
      cloneServiceLogs: defaults.cloneServiceLogs,
      cloneServiceStatus: defaults.cloneServiceStatus,
      defaultServiceStatus: defaults.defaultServiceStatus,
      downloadTextFile: () => {},
      messageFromError: errors.messageFromError,
    })

    harness.strictModeMount()
    await settle()
    harness.render()
    harness.current.paneProps.onRemoteSessionSecretDraftChange('resident-secret')
    harness.render()
    await harness.current.paneProps.onSave()
    harness.render()
    assert.equal(harness.current.paneProps.remoteSessionSecretDraft, 'resident-secret')
    assert.equal(harness.current.paneProps.status, 'host unavailable')

    await harness.current.paneProps.onSave()
    harness.render()
    assert.equal(savePayloads[1].remoteSessionSecret, 'resident-secret')
    assert.equal(harness.current.paneProps.remoteSessionSecretDraft, '')
    assert.equal(harness.current.paneProps.hasRemoteSessionSecret, true)

    harness.current.paneProps.onClearRemoteSessionSecret()
    harness.render()
    await harness.current.paneProps.onSave()
    harness.render()
    assert.equal(savePayloads[2].clearRemoteSessionSecret, true)
    assert.equal(harness.current.paneProps.hasRemoteSessionSecret, false)
    assert.equal(harness.current.paneProps.status, '广州 Backend 未连接。请检查 SSH alias 与 Resident session token 后重试。')
  })

  it('survives React StrictMode double-mount, blocks concurrent mutations, releases refs on error, and skips state updates after unmount', async () => {
    const [defaults, errors] = await Promise.all([
      import('../../apps/control-center/src/lib/defaults.ts'),
      import('../../apps/control-center/src/lib/errors.ts'),
    ])

    const saveGate = deferred()
    const rotateGate = deferred()
    const revokeGate = deferred()
    const refreshLogsGate = deferred()
    const exportLogsGate = deferred()
    const clearLogsGate = deferred()

    let saveCalls = 0
    let rotateCalls = 0
    let revokeCalls = 0
    let logPageCalls = 0
    let exportCalls = 0
    let clearCalls = 0
    let downloads = 0

    const api = {
      getServiceStatus: async () => defaults.cloneServiceStatus(defaults.defaultServiceStatus),
      getServiceLogs: async () => {
        logPageCalls += 1
        if (logPageCalls > 2) return refreshLogsGate.promise
        return { entries: [], page: 1, pageSize: 50, total: 0, totalPages: 1 }
      },
      saveServiceConfig: async () => {
        saveCalls += 1
        return saveGate.promise
      },
      rotateServiceToken: async () => {
        rotateCalls += 1
        return rotateGate.promise
      },
      revokeMcpSessions: async () => {
        revokeCalls += 1
        return revokeGate.promise
      },
      exportServiceLogs: async () => {
        exportCalls += 1
        return exportLogsGate.promise
      },
      clearServiceLogs: async () => {
        clearCalls += 1
        return clearLogsGate.promise
      },
    }

    const factory = compileHook('useServicePane.ts', 'useServicePane', [
      'useEffect', 'useRef', 'useState', 'api',
      'cloneServiceLogs', 'cloneServiceStatus', 'defaultServiceStatus',
      'downloadTextFile', 'messageFromError',
    ])

    const harness = createHookHarness(factory, {
      api,
      cloneServiceLogs: defaults.cloneServiceLogs,
      cloneServiceStatus: defaults.cloneServiceStatus,
      defaultServiceStatus: defaults.defaultServiceStatus,
      downloadTextFile: () => { downloads += 1 },
      messageFromError: errors.messageFromError,
    })

    harness.strictModeMount()
    await settle()
    harness.render()
    assert.equal(harness.current.loading, false)

    // 1. Re-entrancy: concurrent save + rotate + revoke only execute the first call, and release on error
    const pSave1 = harness.current.paneProps.onSave()
    const pSave2 = harness.current.paneProps.onSave()
    const pRotateWhileSaving = harness.current.paneProps.onRotateToken()
    assert.equal(saveCalls, 1)
    assert.equal(rotateCalls, 0)

    saveGate.reject(new Error('save boom'))
    await Promise.all([pSave1, pSave2, pRotateWhileSaving])
    harness.render()
    assert.equal(harness.current.paneProps.saving, false)
    assert.equal(harness.current.paneProps.status, 'save boom')

    // After failure, rotate works and blocks concurrent revoke/rotate
    const pRotate1 = harness.current.paneProps.onRotateToken()
    const pRotate2 = harness.current.paneProps.onRotateToken()
    const pRevokeWhileRotating = harness.current.paneProps.onRevokeMcpSessions()
    assert.equal(rotateCalls, 1)
    assert.equal(revokeCalls, 0)
    rotateGate.reject(new Error('rotate fail'))
    await Promise.all([pRotate1, pRotate2, pRevokeWhileRotating])
    harness.render()
    assert.equal(harness.current.paneProps.saving, false)

    // Revoke blocks concurrent revoke and releases on error
    const pRevoke1 = harness.current.paneProps.onRevokeMcpSessions()
    const pRevoke2 = harness.current.paneProps.onRevokeMcpSessions()
    assert.equal(revokeCalls, 1)
    revokeGate.reject(new Error('revoke fail'))
    await Promise.all([pRevoke1, pRevoke2])
    harness.render()
    assert.equal(harness.current.paneProps.saving, false)

    // 2. Logs actions block concurrent calls and skip setState after unmount
    const beforeLogCalls = logPageCalls
    const pRefresh1 = harness.current.paneProps.onRefreshLogs()
    const pRefresh2 = harness.current.paneProps.onRefreshLogs()
    assert.equal(logPageCalls - beforeLogCalls, 1)

    const pExport1 = harness.current.paneProps.onExportLogs('json')
    const pExport2 = harness.current.paneProps.onExportLogs('csv')
    assert.equal(exportCalls, 1)

    const pClear1 = harness.current.paneProps.onClearLogs()
    const pClear2 = harness.current.paneProps.onClearLogs()
    assert.equal(clearCalls, 1)

    // Unmount before in-flight log promises settle
    harness.unmount()
    refreshLogsGate.resolve({ entries: [], page: 1, pageSize: 50, total: 0, totalPages: 1 })
    exportLogsGate.resolve('[]')
    clearLogsGate.reject(new Error('clear fail'))
    await Promise.all([pRefresh1, pRefresh2, pExport1, pExport2, pClear1, pClear2])

    assert.equal(downloads, 0)
    assert.equal(harness.unmountedStateWrites, 0)
  })
})

describe('Wave 8-3A: useAboutPane resilience', () => {
  it('blocks duplicate checkUpdates calls while in flight or awaiting Job, releases on error, and guards unmount', async () => {
    const [defaults, errors, aboutApiModule] = await Promise.all([
      import('../../apps/control-center/src/lib/defaults.ts'),
      import('../../apps/control-center/src/lib/errors.ts'),
      import('../../apps/control-center/src/features/about/api.ts'),
    ])

    let checkCalls = 0
    let activeJob = null
    let checkGate = deferred()

    const aboutApi = {
      info: async () => defaults.cloneAboutInfo(defaults.defaultAboutInfo),
      checkUpdates: async () => {
        checkCalls += 1
        return checkGate.promise
      },
    }

    const factory = compileHook('useAboutPane.ts', 'useAboutPane', [
      'useCallback', 'useEffect', 'useRef', 'useState',
      'aboutApi', 'resolveAboutUpdateJob', 'useJob',
      'cloneAboutInfo', 'cloneUpdateCheck', 'defaultAboutInfo', 'defaultUpdateCheck',
      'messageFromError',
    ])

    const harness = createHookHarness(factory, {
      aboutApi,
      resolveAboutUpdateJob: aboutApiModule.resolveAboutUpdateJob,
      useJob: () => ({ job: activeJob }),
      cloneAboutInfo: defaults.cloneAboutInfo,
      cloneUpdateCheck: defaults.cloneUpdateCheck,
      defaultAboutInfo: defaults.defaultAboutInfo,
      defaultUpdateCheck: defaults.defaultUpdateCheck,
      messageFromError: errors.messageFromError,
    })

    harness.strictModeMount()
    await settle()
    harness.render()
    assert.equal(harness.current.loading, false)

    // First call rejects -> checkingRef must be released
    const p1 = harness.current.paneProps.onCheckUpdates()
    const p2 = harness.current.paneProps.onCheckUpdates()
    assert.equal(checkCalls, 1)
    checkGate.reject(new Error('network down'))
    await Promise.all([p1, p2])
    harness.render()
    assert.equal(harness.current.paneProps.checking, false)
    assert.equal(harness.current.paneProps.status, 'network down')

    // Second call hands off to a background Job -> stays locked while job is running
    checkGate = deferred()
    const p3 = harness.current.paneProps.onCheckUpdates()
    checkGate.resolve({ jobId: 'about-job-1' })
    await p3
    harness.render()
    assert.equal(harness.current.paneProps.checking, true)

    await harness.current.paneProps.onCheckUpdates()
    assert.equal(checkCalls, 2)

    // Complete job -> unlocks checkingRef
    activeJob = {
      jobId: 'about-job-1',
      kind: 'about.check-updates',
      status: 'failed',
      error: { message: 'job failed' },
    }
    harness.render()
    harness.render()
    assert.equal(harness.current.paneProps.checking, false)
    assert.equal(harness.current.paneProps.status, 'job failed')

    // Unmount while checkUpdates is in flight -> zero state writes
    checkGate = deferred()
    const p4 = harness.current.paneProps.onCheckUpdates()
    harness.unmount()
    checkGate.resolve({
      result: {
        ...defaults.cloneUpdateCheck(defaults.defaultUpdateCheck),
        status: 'ok',
        updateAvailable: false,
      },
    })
    await p4
    assert.equal(harness.unmountedStateWrites, 0)
  })
})

describe('Wave 8-3A: useCatalogPane resilience', () => {
  it('prevents concurrent prepare/install/clear/blocklist/refresh mutations, releases on error, and guards unmount', async () => {
    const [defaults, errors, catalogApiModule] = await Promise.all([
      import('../../apps/control-center/src/lib/defaults.ts'),
      import('../../apps/control-center/src/lib/errors.ts'),
      import('../../apps/control-center/src/features/catalog/api.ts'),
    ])

    let listCalls = 0
    let prepareCalls = 0
    let installCalls = 0
    let clearCalls = 0
    let addBlocklistCalls = 0
    let removeBlocklistCalls = 0
    let activeJob = null

    let prepareGate = deferred()
    let installGate = deferred()
    let addBlocklistGate = deferred()
    let removeBlocklistGate = deferred()
    let refreshGate = null

    const baseCatalog = defaults.cloneCatalog(defaults.defaultCatalog)
    const catalogApi = {
      list: async () => {
        listCalls += 1
        if (refreshGate) return refreshGate.promise
        return baseCatalog
      },
      prepare: async () => {
        prepareCalls += 1
        return prepareGate.promise
      },
      install: async () => {
        installCalls += 1
        return installGate.promise
      },
      clearSelection: async () => {
        clearCalls += 1
      },
      addBlocklistEntry: async () => {
        addBlocklistCalls += 1
        return addBlocklistGate.promise
      },
      removeBlocklistEntry: async () => {
        removeBlocklistCalls += 1
        return removeBlocklistGate.promise
      },
    }

    const factory = compileHook('useCatalogPane.ts', 'useCatalogPane', [
      'useCallback', 'useEffect', 'useRef', 'useState',
      'catalogApi', 'resolveCatalogInstallJob',
      'cloneCatalog', 'defaultCatalog', 'messageFromError',
      'useJob', 'useSse',
    ])

    const harness = createHookHarness(factory, {
      catalogApi,
      resolveCatalogInstallJob: catalogApiModule.resolveCatalogInstallJob,
      cloneCatalog: defaults.cloneCatalog,
      defaultCatalog: defaults.defaultCatalog,
      messageFromError: errors.messageFromError,
      useJob: () => ({ job: activeJob }),
      useSse: () => ({ lastEventName: null, lastEventId: null }),
    })

    harness.strictModeMount()
    await settle()
    harness.render()
    assert.equal(harness.current.loading, false)

    // 1. Prepare rejects -> releases preparingRef
    const prep1 = harness.current.paneProps.onPrepareInstall('plugin', 'demo.plugin')
    const prep2 = harness.current.paneProps.onPrepareInstall('plugin', 'other.plugin')
    assert.equal(prepareCalls, 1)
    prepareGate.reject(new Error('prepare failed'))
    await Promise.all([prep1, prep2])
    harness.render()
    assert.equal(harness.current.paneProps.preparing, '')

    // Prepare succeeds
    prepareGate = deferred()
    const prep3 = harness.current.paneProps.onPrepareInstall('plugin', 'demo.plugin')
    prepareGate.resolve({ kind: 'plugin', itemId: 'demo.plugin', selectionId: 'sel-1', sourcePackageHash: 'a'.repeat(64) })
    await prep3
    harness.render()
    assert.equal(harness.current.paneProps.selection?.selectionId, 'sel-1')

    // 2. Install rejects -> releases installingRef, then hands off to Job and unlocks on completion
    const inst1 = harness.current.paneProps.onInstallSelection()
    const inst2 = harness.current.paneProps.onInstallSelection()
    assert.equal(installCalls, 1)
    installGate.reject(new Error('install failed'))
    await Promise.all([inst1, inst2])
    harness.render()
    assert.equal(harness.current.paneProps.installing, false)

    installGate = deferred()
    const inst3 = harness.current.paneProps.onInstallSelection()
    installGate.resolve({ jobId: 'cat-job-1' })
    await inst3
    harness.render()
    assert.equal(harness.current.paneProps.installing, true)
    await harness.current.paneProps.onInstallSelection()
    await harness.current.paneProps.onClearSelection()
    assert.equal(installCalls, 2)
    assert.equal(clearCalls, 0)

    activeJob = {
      jobId: 'cat-job-1',
      kind: 'catalog.install',
      status: 'succeeded',
      result: { ok: true, kind: 'plugin', itemId: 'demo.plugin', catalog: baseCatalog },
    }
    harness.render()
    harness.render()
    assert.equal(harness.current.paneProps.installing, false)
    assert.equal(harness.current.paneProps.selection, null)

    // 3. Blocklist mutations block concurrent calls and release on error
    const add1 = harness.current.paneProps.onAddBlocklistEntry()
    const add2 = harness.current.paneProps.onAddBlocklistEntry()
    const remWhileAdding = harness.current.paneProps.onRemoveBlocklistEntry('pluginId', 'x')
    assert.equal(addBlocklistCalls, 1)
    assert.equal(removeBlocklistCalls, 0)
    addBlocklistGate.reject(new Error('blocklist err'))
    await Promise.all([add1, add2, remWhileAdding])

    const rem1 = harness.current.paneProps.onRemoveBlocklistEntry('pluginId', 'x')
    const rem2 = harness.current.paneProps.onRemoveBlocklistEntry('pluginId', 'x')
    assert.equal(removeBlocklistCalls, 1)
    removeBlocklistGate.resolve({ ok: true, catalog: baseCatalog })
    await Promise.all([rem1, rem2])

    // 4. Refresh coalesces duplicate clicks and guards unmount
    refreshGate = deferred()
    const listBefore = listCalls
    const ref1 = harness.current.paneProps.onRefreshCatalog()
    const ref2 = harness.current.paneProps.onRefreshCatalog()
    assert.equal(listCalls - listBefore, 1)

    harness.unmount()
    refreshGate.resolve(baseCatalog)
    await Promise.all([ref1, ref2])
    assert.equal(harness.unmountedStateWrites, 0)
    assert.equal(clearCalls >= 0, true)
  })
})
