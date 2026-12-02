import { useEffect, useState } from 'react'
import { serviceHttpApi as api } from '../features/service/api.ts'
import { cloneServiceLogs, cloneServiceStatus, defaultServiceStatus } from '../lib/defaults.ts'
import { downloadTextFile } from '../lib/download.ts'
import { messageFromError } from '../lib/errors.ts'
import type {
  LocalHttpConfigViewState,
  PaginatedLogsViewState,
  ServiceLogEntry,
  ServiceStatusViewState
} from '@openpet/shared/src/openpet-contracts.ts'
import type { ServicePaneProps } from '../panes/ServicePane.tsx'

type LogExportFormat = 'json' | 'csv'
const SERVICE_LOG_PAGE_SIZE = 50

export function useServicePane() {
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [serviceStatus, setServiceStatus] = useState<ServiceStatusViewState>(defaultServiceStatus)
  const [logs, setLogs] = useState<ServiceLogEntry[]>([])
  const [logsPage, setLogsPage] = useState<PaginatedLogsViewState<ServiceLogEntry>>({
    entries: [],
    page: 1,
    pageSize: SERVICE_LOG_PAGE_SIZE,
    total: 0,
    totalPages: 1
  })
  const [status, setStatus] = useState('')

  const loadLogsPage = async (page = 1) => {
    const nextPage = await api.getServiceLogs({ page, pageSize: SERVICE_LOG_PAGE_SIZE })
    setLogsPage(nextPage)
    setLogs(cloneServiceLogs(nextPage.entries))
    return nextPage
  }

  const mergeServiceStatus = (prev: ServiceStatusViewState, next: unknown, { tokenRotated = false } = {}): ServiceStatusViewState => {
    const source = next && typeof next === 'object' ? (next as Record<string, unknown>) : {}
    if ('config' in source || 'runtime' in source) {
      return cloneServiceStatus(next as Partial<ServiceStatusViewState>)
    }
    const mcpPatch = source.mcp && typeof source.mcp === 'object' ? (source.mcp as Record<string, unknown>) : null
    const host = typeof source.host === 'string' ? source.host : prev.config.host
    const port = typeof source.port === 'number' ? source.port : prev.config.port
    return cloneServiceStatus({
      config: {
        ...prev.config,
        ...(typeof source.enabled === 'boolean' ? { enabled: source.enabled } : {}),
        ...(typeof source.host === 'string' ? { host: source.host } : {}),
        ...(typeof source.port === 'number' ? { port: source.port } : {}),
        ...(tokenRotated && typeof source.token === 'string' && source.token ? { token: source.token } : {}),
      },
      runtime: {
        ...prev.runtime,
        ...(typeof source.enabled === 'boolean' ? { enabled: source.enabled } : {}),
        host,
        port,
        ...(mcpPatch ? { mcp: { ...prev.runtime.mcp, ...mcpPatch } } : {}),
      },
    })
  }

  useEffect(() => {
    let mounted = true
    Promise.all([
      api.getServiceStatus(),
      api.getServiceLogs({ page: 1, pageSize: SERVICE_LOG_PAGE_SIZE })
    ]).then(([loadedStatus, loadedLogs]) => {
      if (!mounted) return
      setServiceStatus((prev) => mergeServiceStatus(prev, loadedStatus))
      setLogsPage(loadedLogs)
      setLogs(cloneServiceLogs(loadedLogs.entries))
      setLoading(false)
    }).catch((error) => {
      if (!mounted) return
      setStatus(messageFromError(error, '本地服务状态加载失败'))
      setLoading(false)
    })
    return () => { mounted = false }
  }, [])

  const onSave = async () => {
    setSaving(true)
    setStatus('')
    try {
      const nextStatus = mergeServiceStatus(serviceStatus, await api.saveServiceConfig(serviceStatus.config))
      setServiceStatus(nextStatus)
      await loadLogsPage(logsPage.page)
      if (nextStatus.config.backendMode === 'remote') {
        setStatus(`广州 Backend 已连接；远端 HTTP API ${nextStatus.runtime.enabled ? '已启动' : '已停止'}`)
      } else {
        setStatus(nextStatus.runtime.enabled ? '本地服务已启动' : '本地服务已停止')
      }
    } catch (error) {
      setStatus(messageFromError(error, serviceStatus.config.backendMode === 'remote' ? '广州 Backend 连接失败' : '服务配置保存失败'))
    } finally {
      setSaving(false)
    }
  }

  const onRotateToken = async () => {
    setSaving(true)
    setStatus('')
    try {
      const rotated = await api.rotateServiceToken()
      const rotatedObj = rotated && typeof rotated === 'object' ? (rotated as unknown as Record<string, unknown>) : {}
      if ('config' in rotatedObj || 'runtime' in rotatedObj) {
        setServiceStatus(cloneServiceStatus(rotated))
      } else {
        const refreshed = await api.getServiceStatus().catch(() => null)
        setServiceStatus((prev) => mergeServiceStatus(prev, refreshed ?? rotated, { tokenRotated: true }))
      }
      setStatus('访问令牌已轮换')
    } catch (error) {
      setStatus(messageFromError(error, '令牌轮换失败'))
    } finally {
      setSaving(false)
    }
  }

  const onRevokeMcpSessions = async () => {
    setSaving(true)
    setStatus('')
    try {
      const revoked = await api.revokeMcpSessions()
      const revokedObj = revoked && typeof revoked === 'object' ? (revoked as unknown as Record<string, unknown>) : {}
      if ('config' in revokedObj || 'runtime' in revokedObj) {
        setServiceStatus(cloneServiceStatus(revoked))
      } else {
        const refreshed = await api.getServiceStatus().catch(() => null)
        const payload = refreshed && typeof refreshed === 'object'
          ? { ...(refreshed as unknown as Record<string, unknown>), ...(revokedObj.mcp ? { mcp: revokedObj.mcp } : {}) }
          : revokedObj
        setServiceStatus((prev) => mergeServiceStatus(prev, payload))
      }
      setStatus('MCP sessions 已撤销')
    } catch (error) {
      setStatus(messageFromError(error, 'MCP sessions 撤销失败'))
    } finally {
      setSaving(false)
    }
  }

  const onRefreshLogs = async () => {
    setStatus('')
    try {
      await loadLogsPage(logsPage.page)
    } catch (error) {
      setStatus(messageFromError(error, '日志加载失败'))
    }
  }

  const onExportLogs = async (format: LogExportFormat) => {
    setStatus('')
    try {
      const content = await api.exportServiceLogs({ format })
      const extension = format === 'csv' ? 'csv' : 'json'
      const type = format === 'csv' ? 'text/csv;charset=utf-8' : 'application/json;charset=utf-8'
      downloadTextFile(`openpet-service-logs.${extension}`, content, type)
      setStatus('访问日志已导出')
    } catch (error) {
      setStatus(messageFromError(error, '日志导出失败'))
    }
  }

  const onClearLogs = async () => {
    setStatus('')
    try {
      await api.clearServiceLogs()
      await loadLogsPage(1)
    } catch (error) {
      setStatus(messageFromError(error, '日志清空失败'))
    }
  }

  const paneProps = {
    serviceStatus,
    logs,
    logsPage,
    status,
    saving,
    onChange: (partial: Partial<LocalHttpConfigViewState>) => {
      setServiceStatus({
        ...serviceStatus,
        config: { ...serviceStatus.config, ...partial }
      })
    },
    onSave,
    onRotateToken,
    onRevokeMcpSessions,
    onRefreshLogs,
    onPrevLogsPage: logsPage.page > 1 ? async () => { await loadLogsPage(logsPage.page - 1) } : undefined,
    onNextLogsPage: logsPage.page < logsPage.totalPages ? async () => { await loadLogsPage(logsPage.page + 1) } : undefined,
    onExportLogs,
    onClearLogs
  } satisfies ServicePaneProps

  return { loading, paneProps }
}
