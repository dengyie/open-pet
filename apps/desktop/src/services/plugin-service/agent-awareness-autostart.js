const fs = require('fs')
const os = require('os')
const path = require('path')
const { AGENT_AWARENESS_PLUGIN_ID, AGENT_AWARENESS_SERVICE_ID } = require('../plugin-health-monitor')
const { sanitizePluginCommandText } = require('../plugin-runtime-safety')
const {
  ACTIVE_SERVICE_STATUSES,
  DEFAULT_AGENT_AWARENESS_AUTOSTART_INTERVAL_MS,
  DEFAULT_AGENT_AWARENESS_SIGNAL_WINDOW_MS,
  DEFAULT_AGENT_AWARENESS_SIGNAL_MAX_FILES,
  DEFAULT_AGENT_AWARENESS_SIGNAL_MAX_DEPTH
} = require('./constants')

const resolveCodexSignalHome = ({
  codexHome = process.env.OPENPET_CODEX_HOME || process.env.CODEX_HOME || path.join(os.homedir(), '.codex')
} = {}) => codexHome

/** Build Codex home env vars when launching the Agent Awareness service. */
const createAgentAwarenessServiceEnv = ({
  pluginId,
  serviceId,
  codexHome = resolveCodexSignalHome()
} = {}) => {
  if (pluginId !== AGENT_AWARENESS_PLUGIN_ID || serviceId !== AGENT_AWARENESS_SERVICE_ID) return {}
  return {
    OPENPET_CODEX_HOME: codexHome,
    CODEX_HOME: codexHome
  }
}

const listLatestCodexSignalFiles = ({
  codexHome = resolveCodexSignalHome(),
  maxFiles = DEFAULT_AGENT_AWARENESS_SIGNAL_MAX_FILES,
  maxDepth = DEFAULT_AGENT_AWARENESS_SIGNAL_MAX_DEPTH
} = {}) => {
  const roots = [
    path.join(codexHome, 'sessions'),
    path.join(codexHome, 'archived_sessions')
  ]
  const files = []
  const walk = (dirPath, depth) => {
    let entries = []
    try {
      entries = fs.readdirSync(dirPath, { withFileTypes: true })
    } catch (_) {
      return
    }
    for (const entry of entries) {
      const target = path.join(dirPath, entry.name)
      if (entry.isDirectory()) {
        if (depth < maxDepth) walk(target, depth + 1)
        continue
      }
      if (!entry.isFile() || !entry.name.endsWith('.jsonl')) continue
      try {
        const stat = fs.statSync(target)
        files.push({ filePath: target, mtimeMs: stat.mtimeMs })
      } catch (_) {}
    }
  }
  for (const root of roots) walk(root, 0)
  return files.sort((left, right) => right.mtimeMs - left.mtimeMs).slice(0, maxFiles)
}

const defaultProbeAgentAwarenessActivity = ({
  codexHome = resolveCodexSignalHome(),
  nowMs = () => Date.now(),
  recentWindowMs = DEFAULT_AGENT_AWARENESS_SIGNAL_WINDOW_MS
} = {}) => {
  const [latestFile] = listLatestCodexSignalFiles({ codexHome })
  if (!latestFile || !Number.isFinite(latestFile.mtimeMs)) {
    return { active: false, signalSource: 'codex-rollout', observedAt: '' }
  }
  const ageMs = Math.max(0, Number(nowMs()) - latestFile.mtimeMs)
  return {
    active: ageMs <= recentWindowMs,
    signalSource: 'codex-rollout',
    observedAt: new Date(latestFile.mtimeMs).toISOString()
  }
}

/**
 * Create the Agent Awareness Codex-signal autostart monitor and triggers.
 */
const createAgentAwarenessAutostart = ({
  probeAgentAwarenessActivity = defaultProbeAgentAwarenessActivity,
  setAgentAwarenessAutostartTimer = setInterval,
  clearAgentAwarenessAutostartTimer = clearInterval,
  agentAwarenessAutostartIntervalMs = DEFAULT_AGENT_AWARENESS_AUTOSTART_INTERVAL_MS,
  getPluginDefinition,
  getEnabledMap,
  isNativeExecutionApproved,
  getPluginConfig,
  getPluginServiceRuntime,
  startService,
  appendLog
}) => {
  let agentAwarenessAutostartTimer = null
  let lastAgentAwarenessSignalKey = ''

  const maybeAutostartAgentAwareness = async ({
    pluginId = AGENT_AWARENESS_PLUGIN_ID,
    serviceId = AGENT_AWARENESS_SERVICE_ID,
    signalSource = 'codex-rollout',
    observedAt = ''
  } = {}) => {
    if (pluginId !== AGENT_AWARENESS_PLUGIN_ID || serviceId !== AGENT_AWARENESS_SERVICE_ID) {
      return { started: false, reason: 'not-agent-awareness', signalSource, observedAt }
    }
    const plugin = getPluginDefinition(pluginId)
    if (!plugin) return { started: false, reason: 'plugin-not-found', signalSource, observedAt }
    if (!getEnabledMap()[pluginId]) return { started: false, reason: 'plugin-disabled', signalSource, observedAt }
    if (!isNativeExecutionApproved(pluginId)) {
      return { started: false, reason: 'native-execution-not-approved', signalSource, observedAt }
    }
    const config = getPluginConfig(pluginId, plugin.configSchema)
    if (config.autoStartOnCodexSignal !== true) {
      return { started: false, reason: 'opt-in-disabled', signalSource, observedAt }
    }
    if (ACTIVE_SERVICE_STATUSES.has(getPluginServiceRuntime(pluginId, serviceId)?.status)) {
      return { started: false, reason: 'already-active', signalSource, observedAt }
    }
    await startService(pluginId, serviceId)
    appendLog({
      pluginId,
      commandId: `service:${serviceId}`,
      level: 'info',
      message: `Agent Awareness auto-started from ${signalSource}`
    })
    return { started: true, reason: 'started', signalSource, observedAt }
  }

  const pollAgentAwarenessAutostart = async () => {
    const signal = await Promise.resolve(probeAgentAwarenessActivity({
      codexHome: resolveCodexSignalHome(),
      nowMs: () => Date.now()
    }))
    if (!signal?.active) {
      return { started: false, reason: 'no-signal', signalSource: signal?.signalSource || 'codex-rollout', observedAt: signal?.observedAt || '' }
    }
    const signalSource = String(signal.signalSource || 'codex-rollout')
    const observedAt = String(signal.observedAt || '')
    const signalKey = `${signalSource}:${observedAt}`
    if (signalKey && signalKey === lastAgentAwarenessSignalKey) {
      return { started: false, reason: 'signal-already-handled', signalSource, observedAt }
    }
    const result = await maybeAutostartAgentAwareness({
      pluginId: AGENT_AWARENESS_PLUGIN_ID,
      serviceId: AGENT_AWARENESS_SERVICE_ID,
      signalSource,
      observedAt
    })
    if (signalKey && (result.started || result.reason === 'already-active')) {
      lastAgentAwarenessSignalKey = signalKey
    }
    return result
  }

  const ensureAgentAwarenessAutostartMonitor = () => {
    if (agentAwarenessAutostartTimer || typeof setAgentAwarenessAutostartTimer !== 'function') return
    agentAwarenessAutostartTimer = setAgentAwarenessAutostartTimer(() => {
      pollAgentAwarenessAutostart().catch((error) => {
        appendLog({
          pluginId: AGENT_AWARENESS_PLUGIN_ID,
          commandId: `service:${AGENT_AWARENESS_SERVICE_ID}`,
          level: 'error',
          message: sanitizePluginCommandText(error?.message || 'Agent Awareness auto-start check failed')
        })
      })
    }, Math.max(1000, Number(agentAwarenessAutostartIntervalMs) || DEFAULT_AGENT_AWARENESS_AUTOSTART_INTERVAL_MS))
    agentAwarenessAutostartTimer?.unref?.()
  }

  const stopAgentAwarenessAutostartMonitor = () => {
    if (!agentAwarenessAutostartTimer) return
    clearAgentAwarenessAutostartTimer(agentAwarenessAutostartTimer)
    agentAwarenessAutostartTimer = null
  }

  return {
    maybeAutostartAgentAwareness,
    pollAgentAwarenessAutostart,
    ensureAgentAwarenessAutostartMonitor,
    stopAgentAwarenessAutostartMonitor
  }
}

module.exports = {
  createAgentAwarenessServiceEnv,
  defaultProbeAgentAwarenessActivity,
  createAgentAwarenessAutostart
}
