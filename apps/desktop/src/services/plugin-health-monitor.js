const { readLimitedResponseText } = require('./plugin-network-client')
const { sanitizePluginCommandText } = require('./plugin-runtime-safety')
const {
  isImGatewayHealthTarget,
  summarizeImGatewayHealthBody,
  formatImGatewayHealthLogDetail
} = require('./plugin-im-gateway-support')

const PLUGIN_SERVICE_HEALTH_TIMEOUT_MS = 3000
const MIN_PLUGIN_SERVICE_HEALTH_INTERVAL_MS = 15000
const DEFAULT_PLUGIN_SERVICE_HEALTH_INTERVAL_MS = 30000
const MAX_PLUGIN_SERVICE_HEALTH_INTERVAL_MS = 300000
const LOOPBACK_HEALTH_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]'])
const AGENT_AWARENESS_PLUGIN_ID = 'openpet.agent-awareness'
const AGENT_AWARENESS_SERVICE_ID = 'agent-awareness'

const isRecord = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value)

const sanitizePluginHealthDetailLabel = (value = '') => sanitizePluginCommandText(value, {
  maxLength: 80,
  redactStandaloneTokenWords: false
})

const sanitizePluginHealthDetailValue = (value = '') => sanitizePluginCommandText(value, { maxLength: 120 })

const createServiceHealthView = (health = {}, serviceEntry = {}) => {
  const hasConfiguredHealth = Boolean(serviceEntry.health?.url)
  const statusCode = health.statusCode == null || health.statusCode === ''
    ? null
    : Number(health.statusCode)
  const details = Array.isArray(health.details)
    ? health.details
      .filter((detail) => isRecord(detail))
      .filter((detail) => typeof detail.label === 'string' && typeof detail.value === 'string')
      .map((detail) => ({
        label: sanitizePluginHealthDetailLabel(detail.label),
        value: sanitizePluginHealthDetailValue(detail.value)
      }))
      .filter((detail) => detail.label && detail.value)
      .slice(0, 8)
    : []
  const view = {
    status: health.status || (hasConfiguredHealth ? 'unknown' : 'not-configured'),
    checkedAt: health.checkedAt || '',
    url: health.url || serviceEntry.health?.url || '',
    statusCode: Number.isFinite(statusCode) ? statusCode : null,
    message: health.message || ''
  }
  if (details.length) view.details = details
  return view
}

const formatCompactInteger = (value) => {
  const numeric = Number(value)
  if (!Number.isFinite(numeric)) return '0'
  return new Intl.NumberFormat('en-US').format(numeric)
}

const isAgentAwarenessHealthTarget = ({ pluginId = '', serviceId = '' } = {}) => (
  pluginId === AGENT_AWARENESS_PLUGIN_ID &&
  serviceId === AGENT_AWARENESS_SERVICE_ID
)

const isAgentAwarenessHealthBody = (body) => (
  isRecord(body) &&
  body.service === 'agent-awareness' &&
  body.ok === true &&
  isRecord(body.diagnostics)
)

const summarizeAgentAwarenessHealthBody = (body) => {
  if (!isAgentAwarenessHealthBody(body)) return ''
  const diagnostics = body.diagnostics
  const activeSessionCount = formatCompactInteger(diagnostics.activeSessionCount)
  const sessionCount = formatCompactInteger(diagnostics.sessionCount)
  const totalEvents = formatCompactInteger(diagnostics.totalEvents)
  return `${activeSessionCount} active · ${sessionCount} sessions · ${totalEvents} events`
}

const formatHealthCost = ({ amount, currency = 'USD' } = {}) => {
  if (amount == null || amount === '') return ''
  const numeric = Number(amount)
  if (!Number.isFinite(numeric)) return ''
  return `$${numeric.toFixed(6)} ${sanitizePluginCommandText(currency || 'USD', { maxLength: 8 })}`
}

const formatHealthPercent = (value) => {
  if (value == null || value === '') return ''
  const numeric = Number(value)
  return Number.isFinite(numeric) ? `${Math.round(numeric * 100) / 100}%` : ''
}

const createAgentAwarenessHealthDetails = (body) => {
  if (!isAgentAwarenessHealthBody(body)) return []
  const diagnostics = body.diagnostics
  const details = [
    { label: 'Active Sessions', value: formatCompactInteger(diagnostics.activeSessionCount) },
    { label: 'Tracked Sessions', value: formatCompactInteger(diagnostics.sessionCount) },
    { label: 'Observed Events', value: formatCompactInteger(diagnostics.totalEvents) }
  ]
  const usageTokens = Number(diagnostics.usageTotalTokens)
  if (Number.isFinite(usageTokens) && usageTokens > 0) {
    details.push({ label: 'Usage Tokens', value: formatCompactInteger(usageTokens) })
  }
  const estimatedCost = formatHealthCost({
    amount: diagnostics.usageEstimatedCostUsd,
    currency: diagnostics.usageCurrency
  })
  if (estimatedCost) details.push({ label: 'Estimated Cost', value: estimatedCost })
  const peakContext = formatHealthPercent(diagnostics.usagePeakContextUsedPercent)
  if (peakContext) details.push({ label: 'Peak Context', value: peakContext })
  return details
}

const formatServiceHealthLogMessage = ({
  pluginId = '',
  serviceId = '',
  status = '',
  message = ''
} = {}) => {
  const baseMessage = status === 'healthy' ? 'Service health healthy' : 'Service health unhealthy'
  if (!isImGatewayHealthTarget({ pluginId, serviceId })) return baseMessage
  const detail = formatImGatewayHealthLogDetail(message)
  return detail && detail !== 'OK' ? `${baseMessage}: ${detail}` : baseMessage
}

const normalizeServiceHealthUrl = (serviceEntry) => {
  const health = serviceEntry.health || {}
  const type = String(health.type || '').trim() || 'none'
  if (type === 'none' || !health.url) throw new Error('Plugin service health check is not configured')
  if (type !== 'http') throw new Error('Plugin service health type must be http')
  let healthUrl
  try {
    healthUrl = new URL(String(health.url || '').trim())
  } catch (_) {
    throw new Error('Plugin service health URL is invalid')
  }
  if (!['http:', 'https:'].includes(healthUrl.protocol)) {
    throw new Error('Plugin service health URL must use HTTP or HTTPS')
  }
  if (!LOOPBACK_HEALTH_HOSTS.has(healthUrl.hostname.toLowerCase())) {
    throw new Error('Plugin service health URL must use a loopback host')
  }
  return healthUrl.toString()
}

const readServiceHealthResponse = async (response, { pluginId = '', serviceId = '' } = {}) => {
  const fallbackMessage = response?.ok ? 'OK' : `HTTP ${Number.isFinite(Number(response?.status)) ? Number(response.status) : 'error'}`
  const invalidImGatewayResponse = isImGatewayHealthTarget({ pluginId, serviceId })
    ? { healthy: false, logLevel: 'error', message: 'Telegram health response invalid' }
    : null
  const contentType = String(response?.headers?.get?.('content-type') || '').toLowerCase()
  if (!contentType.includes('application/json')) return invalidImGatewayResponse || { message: fallbackMessage }
  try {
    const text = await readLimitedResponseText(response)
    const body = JSON.parse(text)
    if (isAgentAwarenessHealthTarget({ pluginId, serviceId })) {
      return {
        details: createAgentAwarenessHealthDetails(body),
        message: summarizeAgentAwarenessHealthBody(body) || fallbackMessage
      }
    }
    if (isImGatewayHealthTarget({ pluginId, serviceId })) {
      return summarizeImGatewayHealthBody(body) || invalidImGatewayResponse
    }
    return { message: fallbackMessage }
  } catch (_) {
    return invalidImGatewayResponse || { message: fallbackMessage }
  }
}

/**
 * Execute a bounded HTTP health probe against a loopback plugin service endpoint.
 */
const probeServiceHealthEndpoint = async ({
  url,
  fetchImpl = globalThis.fetch,
  timeoutMs = PLUGIN_SERVICE_HEALTH_TIMEOUT_MS,
  pluginId = '',
  serviceId = ''
}) => {
  const effectiveTimeoutMs = Number.isFinite(Number(timeoutMs))
    ? Math.max(0, Number(timeoutMs))
    : PLUGIN_SERVICE_HEALTH_TIMEOUT_MS
  const abortController = effectiveTimeoutMs > 0 && typeof AbortController === 'function'
    ? new AbortController()
    : null
  let timedOut = false
  const timeoutId = abortController
    ? setTimeout(() => {
        timedOut = true
        abortController.abort()
      }, effectiveTimeoutMs)
    : null
  timeoutId?.unref?.()

  try {
    const response = await fetchImpl(url, {
      method: 'GET',
      ...(abortController ? { signal: abortController.signal } : {})
    })
    const statusCode = Number(response?.status)
    const hasStatusCode = Number.isFinite(statusCode)
    const httpHealthy = hasStatusCode ? statusCode >= 200 && statusCode < 300 : Boolean(response?.ok)
    const healthResponse = await readServiceHealthResponse(response, { pluginId, serviceId })
    const healthy = httpHealthy && healthResponse.healthy !== false
    const health = {
      status: healthy ? 'healthy' : 'unhealthy',
      checkedAt: new Date().toISOString(),
      url,
      statusCode: hasStatusCode ? statusCode : null,
      message: healthResponse.message || ''
    }
    if (Array.isArray(healthResponse.details) && healthResponse.details.length) {
      health.details = healthResponse.details
    }
    return {
      health,
      logLevel: healthResponse.logLevel || (healthy ? 'info' : 'error')
    }
  } catch (error) {
    return {
      health: {
        status: 'unhealthy',
        checkedAt: new Date().toISOString(),
        url,
        statusCode: null,
        message: timedOut ? 'Health check timed out' : (error?.message || 'Health check failed')
      },
      logLevel: 'error'
    }
  } finally {
    if (timeoutId) clearTimeout(timeoutId)
  }
}

const clearRuntimeHealthSchedule = (runtime, clearServiceHealthTimer = clearTimeout) => {
  if (!runtime?.healthTimer) return
  clearServiceHealthTimer(runtime.healthTimer)
  runtime.healthTimer = null
}

/**
 * Create periodic scheduling and probe execution helpers for plugin service health checks.
 */
const createPluginHealthMonitor = ({
  fetchImpl = globalThis.fetch,
  healthCheckTimeoutMs = PLUGIN_SERVICE_HEALTH_TIMEOUT_MS,
  setServiceHealthTimer = setTimeout,
  clearServiceHealthTimer = clearTimeout,
  findPluginForService,
  getServiceEntry,
  getPluginServiceRuntime,
  getOrCreateServiceRuntime,
  getPluginServiceHealthPolicy,
  createRuntimeView,
  appendLog
}) => {
  const clearServiceHealthSchedule = (runtime) => clearRuntimeHealthSchedule(runtime, clearServiceHealthTimer)

  const scheduleServiceHealthCheck = (pluginId, serviceId, runtime, serviceEntry) => {
    clearServiceHealthSchedule(runtime)
    if (!runtime || runtime.status !== 'running') return
    if (!serviceEntry?.health?.url) return
    const policy = getPluginServiceHealthPolicy(pluginId, serviceId)
    if (!policy.enabled) return
    runtime.healthTimer = setServiceHealthTimer(async () => {
      runtime.healthTimer = null
      if (runtime.status !== 'running') return
      if (runtime.healthChecking || runtime.health?.status === 'checking') {
        scheduleServiceHealthCheck(pluginId, serviceId, runtime, serviceEntry)
        return
      }
      runtime.healthChecking = true
      try {
        await checkServiceHealth(pluginId, serviceId, { reschedule: false })
      } catch (_) {
        // checkServiceHealth already records a bounded runtime health result or log.
      } finally {
        runtime.healthChecking = false
        scheduleServiceHealthCheck(pluginId, serviceId, runtime, serviceEntry)
      }
    }, policy.intervalMs)
    runtime.healthTimer?.unref?.()
  }

  const checkServiceHealth = async (pluginId, serviceId, { reschedule = true } = {}) => {
    const commandId = `service:${serviceId || ''}`
    try {
      const plugin = findPluginForService(pluginId)
      const serviceEntry = getServiceEntry(plugin, serviceId)
      const healthUrl = normalizeServiceHealthUrl(serviceEntry)
      const hasCustomFetchImpl = fetchImpl !== globalThis.fetch
      const existingRuntime = getPluginServiceRuntime(pluginId, serviceId)
      const runtime = getOrCreateServiceRuntime(pluginId, serviceId, serviceEntry)
      const canProbeWithoutTrackedRuntime = hasCustomFetchImpl && !existingRuntime
      if (runtime.status !== 'running' && !canProbeWithoutTrackedRuntime) {
        runtime.health = {
          status: 'unhealthy',
          checkedAt: new Date().toISOString(),
          url: healthUrl,
          statusCode: null,
          message: 'Service is not running'
        }
        appendLog({
          pluginId,
          commandId,
          level: 'error',
          message: formatServiceHealthLogMessage({
            pluginId,
            serviceId,
            status: runtime.health.status,
            message: runtime.health.message
          })
        })
        return {
          ok: true,
          pluginId,
          serviceId,
          health: createServiceHealthView(runtime.health, serviceEntry),
          runtime: createRuntimeView(runtime, serviceEntry)
        }
      }

      runtime.health = {
        ...createServiceHealthView(runtime.health || {}, serviceEntry),
        status: 'checking',
        url: healthUrl,
        checkedAt: new Date().toISOString(),
        message: ''
      }

      const { health, logLevel } = await probeServiceHealthEndpoint({
        url: healthUrl,
        fetchImpl,
        timeoutMs: healthCheckTimeoutMs,
        pluginId,
        serviceId
      })
      runtime.health = health

      appendLog({
        pluginId,
        commandId,
        level: runtime.health.status === 'healthy' && logLevel === 'warn'
          ? 'warn'
          : (runtime.health.status === 'healthy' ? 'info' : 'error'),
        message: runtime.health.status === 'healthy' && logLevel === 'warn'
          ? `IM Gateway diagnostic: ${runtime.health.message}`
          : formatServiceHealthLogMessage({
              pluginId,
              serviceId,
              status: runtime.health.status,
              message: runtime.health.message
            })
      })

      if (reschedule) scheduleServiceHealthCheck(pluginId, serviceId, runtime, serviceEntry)

      return {
        ok: true,
        pluginId,
        serviceId,
        health: createServiceHealthView(runtime.health, serviceEntry),
        runtime: createRuntimeView(runtime, serviceEntry)
      }
    } catch (error) {
      appendLog({ pluginId, commandId, level: 'error', message: error.message || 'Service health check failed' })
      throw error
    }
  }

  return {
    clearServiceHealthSchedule,
    scheduleServiceHealthCheck,
    checkServiceHealth
  }
}

module.exports = {
  PLUGIN_SERVICE_HEALTH_TIMEOUT_MS,
  MIN_PLUGIN_SERVICE_HEALTH_INTERVAL_MS,
  DEFAULT_PLUGIN_SERVICE_HEALTH_INTERVAL_MS,
  MAX_PLUGIN_SERVICE_HEALTH_INTERVAL_MS,
  LOOPBACK_HEALTH_HOSTS,
  AGENT_AWARENESS_PLUGIN_ID,
  AGENT_AWARENESS_SERVICE_ID,
  sanitizePluginHealthDetailLabel,
  sanitizePluginHealthDetailValue,
  createServiceHealthView,
  formatCompactInteger,
  isAgentAwarenessHealthTarget,
  isAgentAwarenessHealthBody,
  summarizeAgentAwarenessHealthBody,
  formatHealthCost,
  formatHealthPercent,
  createAgentAwarenessHealthDetails,
  formatServiceHealthLogMessage,
  normalizeServiceHealthUrl,
  readServiceHealthResponse,
  probeServiceHealthEndpoint,
  clearRuntimeHealthSchedule,
  createPluginHealthMonitor
}
