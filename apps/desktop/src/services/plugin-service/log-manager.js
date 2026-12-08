const { MAX_PLUGIN_LOG_ENTRIES, normalizePluginLog, filterLogs, exportLogs } = require('../plugin-log-store')
const { DEFAULT_PLUGIN_LOG_FLUSH_DELAY_MS } = require('./constants')

const normalizePageNumber = (value) => {
  const numeric = Number(value)
  return Number.isInteger(numeric) && numeric > 0 ? numeric : 1
}

const normalizePageSize = (value, fallback = 50) => {
  const numeric = Number(value)
  return Number.isInteger(numeric) && numeric > 0 ? Math.min(numeric, 200) : fallback
}

/**
 * Paginate normalized plugin log entries for Control Center queries.
 * @param {Array<object>} entries
 * @param {{ page?: number, pageSize?: number }} [request]
 */
const paginateLogs = (entries, request = {}) => {
  const pageSize = normalizePageSize(request.pageSize)
  const page = normalizePageNumber(request.page)
  const total = entries.length
  const totalPages = Math.max(1, Math.ceil(total / pageSize))
  const safePage = Math.min(page, totalPages)
  const start = (safePage - 1) * pageSize
  return {
    entries: entries.slice(start, start + pageSize),
    page: safePage,
    pageSize,
    total,
    totalPages
  }
}

/**
 * Create a buffered plugin log manager backed by `settingsService`.
 * Supports synchronous reads while coalescing high-frequency `deferSave` writes.
 */
const createPluginLogManager = ({ settingsService, logFlushDelayMs = DEFAULT_PLUGIN_LOG_FLUSH_DELAY_MS }) => {
  let logFlushTimer = null
  let logFlushPending = false
  let logStoreCache = null

  const readPersistedLogStore = () => {
    const logs = settingsService.get().plugins?.logs
    return Array.isArray(logs) ? logs.map(normalizePluginLog) : []
  }

  const getLogStore = () => {
    if (logFlushPending && Array.isArray(logStoreCache)) {
      return logStoreCache.map((entry) => ({ ...entry }))
    }
    return readPersistedLogStore()
  }

  const saveLogStore = (logs) => {
    const settings = settingsService.get()
    settingsService.save({
      ...settings,
      plugins: {
        ...(settings.plugins || {}),
        logs: logs.slice(0, MAX_PLUGIN_LOG_ENTRIES).map((entry, index) => normalizePluginLog(entry, index))
      }
    })
  }

  const clearFlushTimer = () => {
    if (!logFlushTimer) return
    clearTimeout(logFlushTimer)
    logFlushTimer = null
  }

  const flushLogStore = () => {
    clearFlushTimer()
    if (!logFlushPending || !Array.isArray(logStoreCache)) return
    const pending = logStoreCache
    logFlushPending = false
    logStoreCache = null
    saveLogStore(pending)
  }

  const scheduleLogFlush = () => {
    if (logFlushTimer) return
    const delayMs = Number.isFinite(Number(logFlushDelayMs))
      ? Math.max(0, Number(logFlushDelayMs))
      : DEFAULT_PLUGIN_LOG_FLUSH_DELAY_MS
    logFlushTimer = setTimeout(() => {
      logFlushTimer = null
      try {
        flushLogStore()
      } catch (_) {}
    }, delayMs)
    logFlushTimer?.unref?.()
  }

  const appendLog = ({ level = 'info', pluginId = '', commandId = '', message = '', deferSave = false } = {}) => {
    const logs = logFlushPending && Array.isArray(logStoreCache) ? logStoreCache : readPersistedLogStore()
    const maxLogId = logs.reduce((maxId, entry) => Math.max(maxId, entry.id), 0)
    const entry = {
      id: maxLogId + 1,
      timestamp: new Date().toISOString(),
      level: ['error', 'warn'].includes(level) ? level : 'info',
      pluginId,
      commandId,
      message: String(message || '')
    }
    logs.unshift(entry)
    if (logs.length > MAX_PLUGIN_LOG_ENTRIES) logs.length = MAX_PLUGIN_LOG_ENTRIES
    if (deferSave) {
      logStoreCache = logs
      logFlushPending = true
      scheduleLogFlush()
    } else {
      clearFlushTimer()
      logFlushPending = false
      logStoreCache = null
      saveLogStore(logs)
    }
    return entry
  }

  const getLogs = (filters = {}) => filterLogs(getLogStore(), filters).map((entry) => ({ ...entry }))
  const getLogPage = (filters = {}) => paginateLogs(getLogs(filters), filters)
  const exportLogEntries = ({ format = 'json', ...filters } = {}) => exportLogs(getLogs(filters), format)

  const clearLogs = () => {
    clearFlushTimer()
    logFlushPending = false
    logStoreCache = null
    saveLogStore([])
    return getLogs()
  }

  return {
    appendLog,
    getLogs,
    getLogPage,
    exportLogs: exportLogEntries,
    clearLogs,
    flushLogStore
  }
}

module.exports = {
  createPluginLogManager,
  paginateLogs
}
