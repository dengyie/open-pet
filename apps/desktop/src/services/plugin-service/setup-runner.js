const { createPluginProcessEnv, resolvePluginProcessLaunch } = require('../plugin-process-support')
const { sanitizePluginCommandText } = require('../plugin-runtime-safety')
const { ACTIVE_SETUP_STATUSES, PLUGIN_SETUP_TIMEOUT_MS } = require('./constants')

/**
 * Create the runner for declarative `entries.setup` native processes.
 */
const createPluginSetupRunner = ({
  findPluginForService,
  assertNativeExecutionAllowed,
  getSetupEntry,
  getPluginSetupRuntime,
  setSetupRuntime,
  resolveSetupCwd,
  spawnSetupProcess,
  stopRuntimeProcessWithFallback,
  resolveStopWaiter,
  createSetupRuntimeView,
  appendLog,
  setupTimeoutMs
}) => {
  const runSetup = (pluginId, setupId) => {
    const commandId = `setup:${setupId || ''}`
    try {
      const plugin = findPluginForService(pluginId)
      assertNativeExecutionAllowed(plugin.manifest)
      const setupEntry = getSetupEntry(plugin, setupId)
      const existingRuntime = getPluginSetupRuntime(pluginId, setupId)
      if (ACTIVE_SETUP_STATUSES.has(existingRuntime?.status)) throw new Error('Plugin setup is already running')
      const { file, args, runAsNode } = resolvePluginProcessLaunch(setupEntry.command)
      const cwd = resolveSetupCwd(plugin.manifest, setupEntry.cwd)
      const child = spawnSetupProcess(file, args, {
        cwd,
        detached: false,
        env: createPluginProcessEnv({ runAsNode }),
        shell: false,
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true
      })
      const runtime = setSetupRuntime(pluginId, setupId, {
        pluginId,
        setupId,
        status: 'running',
        pid: Number(child.pid) || 0,
        lastRunAt: new Date().toISOString(),
        exitCode: null,
        error: '',
        child,
        failStop: null,
        stopCompleted: null,
        resolveStopCompleted: null
      })

      appendLog({ pluginId, commandId, level: 'info', message: 'Setup started' })

      return new Promise((resolve, reject) => {
        let settled = false
        let timeoutId = null
        const settle = (callback) => {
          if (settled) return
          settled = true
          if (timeoutId) {
            clearTimeout(timeoutId)
            timeoutId = null
          }
          callback()
        }
        runtime.failStop = (error) => {
          settle(() => {
            resolveStopWaiter(runtime)
            reject(error)
          })
        }

        const effectiveTimeoutMs = Number.isFinite(Number(setupEntry?.timeoutMs))
          ? Math.max(0, Number(setupEntry.timeoutMs))
          : Number.isFinite(Number(setupTimeoutMs))
            ? Math.max(0, Number(setupTimeoutMs))
            : PLUGIN_SETUP_TIMEOUT_MS
        if (effectiveTimeoutMs > 0) {
          timeoutId = setTimeout(() => {
            settle(() => {
              try {
                stopRuntimeProcessWithFallback(runtime, 'SIGKILL')
              } catch (_) {}
              const timeoutMessage = `Plugin setup timed out after ${effectiveTimeoutMs}ms`
              runtime.status = 'failed'
              runtime.error = timeoutMessage
              runtime.exitCode = null
              runtime.lastRunAt = new Date().toISOString()
              resolveStopWaiter(runtime)
              appendLog({ pluginId, commandId, level: 'error', message: timeoutMessage })
              reject(new Error(timeoutMessage))
            })
          }, effectiveTimeoutMs)
          timeoutId?.unref?.()
        }

        child.stdout?.on?.('data', (chunk) => {
          const message = sanitizePluginCommandText(chunk)
          if (message) appendLog({ pluginId, commandId, level: 'info', message: `Setup stdout: ${message}`.slice(0, 500), deferSave: true })
        })
        child.stderr?.on?.('data', (chunk) => {
          const message = sanitizePluginCommandText(chunk)
          if (message) appendLog({ pluginId, commandId, level: 'error', message: `Setup stderr: ${message}`.slice(0, 500), deferSave: true })
        })
        child.on?.('error', (error) => {
          settle(() => {
            const sanitizedError = sanitizePluginCommandText(error?.message || 'Plugin setup failed')
            runtime.status = 'failed'
            runtime.error = sanitizedError
            runtime.exitCode = null
            runtime.lastRunAt = new Date().toISOString()
            resolveStopWaiter(runtime)
            appendLog({ pluginId, commandId, level: 'error', message: sanitizedError })
            reject(new Error(sanitizedError))
          })
        })
        child.on?.('exit', (code, signal) => {
          settle(() => {
            const exitCode = Number.isFinite(Number(code)) ? Number(code) : null
            const stopRequested = runtime.status === 'stopping'
            runtime.status = stopRequested
              ? 'failed'
              : (exitCode === 0 && !signal ? 'succeeded' : 'failed')
            runtime.exitCode = exitCode
            runtime.error = stopRequested
              ? 'Setup stopped'
              : (runtime.status === 'failed' ? (signal ? `Setup exited with signal ${signal}` : `Setup exited with code ${exitCode ?? 'unknown'}`) : '')
            runtime.lastRunAt = new Date().toISOString()
            resolveStopWaiter(runtime)
            appendLog({
              pluginId,
              commandId,
              level: runtime.status === 'failed' ? 'error' : 'info',
              message: stopRequested ? 'Setup stopped' : (runtime.status === 'failed' ? 'Setup failed' : 'Setup completed')
            })
            resolve({
              ok: true,
              pluginId,
              setupId,
              runtime: createSetupRuntimeView(runtime)
            })
          })
        })
      })
    } catch (error) {
      appendLog({ pluginId, commandId, level: 'error', message: sanitizePluginCommandText(error?.message || 'Setup failed') })
      throw error
    }
  }

  return { runSetup }
}

module.exports = {
  createPluginSetupRunner
}
