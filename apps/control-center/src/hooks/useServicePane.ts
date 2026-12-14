import { useEffect, useRef, useState } from 'react'
import {
  serviceHttpApi as api,
  type Live2dCoreStatus,
  type RigWorkerSettingsViewState,
  type RigWorkerTestResult
} from '../features/service/api.ts'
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
  const [remoteSessionSecretDraft, setRemoteSessionSecretDraft] = useState('')
  const [clearRemoteSessionSecret, setClearRemoteSessionSecret] = useState(false)
  const [live2dCoreStatus, setLive2dCoreStatus] = useState<Live2dCoreStatus>({ configured: false, fileName: '' })
  const [rigWorkerSettings, setRigWorkerSettings] = useState<RigWorkerSettingsViewState>({
    version: 0,
    seeThroughUrl: '',
    timeoutMs: 180000,
    hasToken: false
  })
  const [rigWorkerTokenDraft, setRigWorkerTokenDraft] = useState('')
  const [rigWorkerTestResult, setRigWorkerTestResult] = useState<RigWorkerTestResult | null>(null)
  const [rigWorkerBusy, setRigWorkerBusy] = useState(false)
  const mountedRef = useRef(true)
  const savingRef = useRef(false)
  const rigWorkerBusyRef = useRef(false)
  const logsLoadingRef = useRef(false)
  const exportingLogsRef = useRef(false)
  const clearingLogsRef = useRef(false)
  const logsSequenceRef = useRef(0)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  const loadLogsPage = async (page = 1) => {
    const sequence = ++logsSequenceRef.current
    const nextPage = await api.getServiceLogs({ page, pageSize: SERVICE_LOG_PAGE_SIZE })
    if (!mountedRef.current || sequence !== logsSequenceRef.current) return nextPage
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
    const logsSequence = ++logsSequenceRef.current
    Promise.all([
      api.getServiceStatus(),
      api.getServiceLogs({ page: 1, pageSize: SERVICE_LOG_PAGE_SIZE })
    ]).then(([loadedStatus, loadedLogs]) => {
      if (!mounted || !mountedRef.current) return
      setServiceStatus((prev) => mergeServiceStatus(prev, loadedStatus))
      if (logsSequence === logsSequenceRef.current) {
        setLogsPage(loadedLogs)
        setLogs(cloneServiceLogs(loadedLogs.entries))
      }
      setLoading(false)
    }).catch((error) => {
      if (!mounted || !mountedRef.current) return
      setStatus(messageFromError(error, '本地服务状态加载失败'))
      setLoading(false)
    })
    Promise.resolve((api as Partial<typeof api>).getLive2dCoreStatus?.())
      .then((coreStatus) => {
        if (!mounted || !mountedRef.current || !coreStatus) return
        setLive2dCoreStatus(coreStatus)
      })
      .catch(() => {})
    Promise.resolve((api as Partial<typeof api>).getRigWorkerSettings?.())
      .then((workerSettings) => {
        if (!mounted || !mountedRef.current || !workerSettings) return
        setRigWorkerSettings(workerSettings)
      })
      .catch(() => {})
    return () => { mounted = false }
  }, [])

  const onSave = async () => {
    if (savingRef.current) return
    savingRef.current = true
    if (mountedRef.current) {
      setSaving(true)
      setStatus('')
    }
    try {
      const nextStatus = mergeServiceStatus(serviceStatus, await api.saveServiceConfig({
        ...serviceStatus.config,
        ...(remoteSessionSecretDraft ? { remoteSessionSecret: remoteSessionSecretDraft } : {}),
        ...(clearRemoteSessionSecret ? { clearRemoteSessionSecret: true } : {})
      }))
      if (!mountedRef.current) return
      setServiceStatus(nextStatus)
      setRemoteSessionSecretDraft('')
      setClearRemoteSessionSecret(false)
      await loadLogsPage(logsPage.page)
      if (!mountedRef.current) return
      if (nextStatus.config.backendMode === 'remote') {
        if (nextStatus.runtime.backendConnectionStatus && nextStatus.runtime.backendConnectionStatus !== 'ready') {
          setStatus('广州 Backend 未连接。请检查 SSH alias 与 Resident session token 后重试。')
        } else {
          setStatus(`广州 Backend 已连接；远端 HTTP API ${nextStatus.runtime.enabled ? '已启动' : '已停止'}`)
        }
      } else {
        setStatus(nextStatus.runtime.enabled ? '本地服务已启动' : '本地服务已停止')
      }
    } catch (error) {
      if (!mountedRef.current) return
      setStatus(messageFromError(error, serviceStatus.config.backendMode === 'remote' ? '广州 Backend 连接失败' : '服务配置保存失败'))
    } finally {
      savingRef.current = false
      if (mountedRef.current) setSaving(false)
    }
  }

  const onRotateToken = async () => {
    if (savingRef.current) return
    savingRef.current = true
    if (mountedRef.current) {
      setSaving(true)
      setStatus('')
    }
    try {
      const rotated = await api.rotateServiceToken()
      if (!mountedRef.current) return
      const rotatedObj = rotated && typeof rotated === 'object' ? (rotated as unknown as Record<string, unknown>) : {}
      if ('config' in rotatedObj || 'runtime' in rotatedObj) {
        setServiceStatus(cloneServiceStatus(rotated))
      } else {
        const refreshed = await api.getServiceStatus().catch(() => null)
        if (!mountedRef.current) return
        setServiceStatus((prev) => mergeServiceStatus(prev, refreshed ?? rotated, { tokenRotated: true }))
      }
      setStatus('访问令牌已轮换')
    } catch (error) {
      if (!mountedRef.current) return
      setStatus(messageFromError(error, '令牌轮换失败'))
    } finally {
      savingRef.current = false
      if (mountedRef.current) setSaving(false)
    }
  }

  const onRevokeMcpSessions = async () => {
    if (savingRef.current) return
    savingRef.current = true
    if (mountedRef.current) {
      setSaving(true)
      setStatus('')
    }
    try {
      const revoked = await api.revokeMcpSessions()
      if (!mountedRef.current) return
      const revokedObj = revoked && typeof revoked === 'object' ? (revoked as unknown as Record<string, unknown>) : {}
      if ('config' in revokedObj || 'runtime' in revokedObj) {
        setServiceStatus(cloneServiceStatus(revoked))
      } else {
        const refreshed = await api.getServiceStatus().catch(() => null)
        if (!mountedRef.current) return
        const payload = refreshed && typeof refreshed === 'object'
          ? { ...(refreshed as unknown as Record<string, unknown>), ...(revokedObj.mcp ? { mcp: revokedObj.mcp } : {}) }
          : revokedObj
        setServiceStatus((prev) => mergeServiceStatus(prev, payload))
      }
      setStatus('MCP sessions 已撤销')
    } catch (error) {
      if (!mountedRef.current) return
      setStatus(messageFromError(error, 'MCP sessions 撤销失败'))
    } finally {
      savingRef.current = false
      if (mountedRef.current) setSaving(false)
    }
  }

  const onRefreshLogs = async () => {
    if (logsLoadingRef.current) return
    logsLoadingRef.current = true
    if (mountedRef.current) setStatus('')
    try {
      await loadLogsPage(logsPage.page)
    } catch (error) {
      if (!mountedRef.current) return
      setStatus(messageFromError(error, '日志加载失败'))
    } finally {
      logsLoadingRef.current = false
    }
  }

  const onLoadLogsPageAction = async (page: number) => {
    if (logsLoadingRef.current) return
    logsLoadingRef.current = true
    try {
      await loadLogsPage(page)
    } finally {
      logsLoadingRef.current = false
    }
  }

  const onExportLogs = async (format: LogExportFormat) => {
    if (exportingLogsRef.current) return
    exportingLogsRef.current = true
    if (mountedRef.current) setStatus('')
    try {
      const content = await api.exportServiceLogs({ format })
      if (!mountedRef.current) return
      const extension = format === 'csv' ? 'csv' : 'json'
      const type = format === 'csv' ? 'text/csv;charset=utf-8' : 'application/json;charset=utf-8'
      downloadTextFile(`openpet-service-logs.${extension}`, content, type)
      setStatus('访问日志已导出')
    } catch (error) {
      if (!mountedRef.current) return
      setStatus(messageFromError(error, '日志导出失败'))
    } finally {
      exportingLogsRef.current = false
    }
  }

  const onClearLogs = async () => {
    if (clearingLogsRef.current) return
    clearingLogsRef.current = true
    if (mountedRef.current) setStatus('')
    try {
      await api.clearServiceLogs()
      if (!mountedRef.current) return
      await loadLogsPage(1)
    } catch (error) {
      if (!mountedRef.current) return
      setStatus(messageFromError(error, '日志清空失败'))
    } finally {
      clearingLogsRef.current = false
    }
  }

  const onPickLive2dCore = async () => {
    if (rigWorkerBusyRef.current) return
    rigWorkerBusyRef.current = true
    if (mountedRef.current) {
      setRigWorkerBusy(true)
      setStatus('')
    }
    try {
      const next = await (api as Partial<typeof api>).updateLive2dCore?.('pick')
      if (!mountedRef.current || !next) return
      if (next.canceled) {
        setStatus('已取消选择 Live2D Cubism Core')
      } else {
        setLive2dCoreStatus(next)
        setStatus(next.configured ? `已配置 Live2D Cubism Core: ${next.fileName}` : '未配置 Live2D Cubism Core')
      }
    } catch (error) {
      if (!mountedRef.current) return
      setStatus(messageFromError(error, 'Live2D Cubism Core 选择失败'))
    } finally {
      rigWorkerBusyRef.current = false
      if (mountedRef.current) setRigWorkerBusy(false)
    }
  }

  const onClearLive2dCore = async () => {
    if (rigWorkerBusyRef.current) return
    rigWorkerBusyRef.current = true
    if (mountedRef.current) {
      setRigWorkerBusy(true)
      setStatus('')
    }
    try {
      const next = await (api as Partial<typeof api>).updateLive2dCore?.('clear')
      if (!mountedRef.current || !next) return
      setLive2dCoreStatus(next)
      setStatus('已清除 Live2D Cubism Core 配置')
    } catch (error) {
      if (!mountedRef.current) return
      setStatus(messageFromError(error, 'Live2D Cubism Core 清除失败'))
    } finally {
      rigWorkerBusyRef.current = false
      if (mountedRef.current) setRigWorkerBusy(false)
    }
  }

  const onSaveRigWorker = async () => {
    if (rigWorkerBusyRef.current) return
    rigWorkerBusyRef.current = true
    if (mountedRef.current) {
      setRigWorkerBusy(true)
      setStatus('')
    }
    try {
      const saved = await (api as Partial<typeof api>).saveRigWorkerSettings?.({
        version: rigWorkerSettings.version,
        seeThroughUrl: rigWorkerSettings.seeThroughUrl,
        timeoutMs: rigWorkerSettings.timeoutMs
      })
      let nextHasToken = rigWorkerSettings.hasToken
      if (rigWorkerTokenDraft.trim()) {
        const tokenRes = await (api as Partial<typeof api>).saveRigWorkerToken?.(rigWorkerTokenDraft.trim())
        if (tokenRes) nextHasToken = tokenRes.hasToken
      }
      if (!mountedRef.current) return
      if (saved) {
        setRigWorkerSettings({
          ...saved,
          hasToken: nextHasToken
        })
      }
      if (rigWorkerTokenDraft.trim()) setRigWorkerTokenDraft('')
      setStatus('Rig Worker 配置已保存')
    } catch (error) {
      if (!mountedRef.current) return
      setStatus(messageFromError(error, 'Rig Worker 配置保存失败'))
    } finally {
      rigWorkerBusyRef.current = false
      if (mountedRef.current) setRigWorkerBusy(false)
    }
  }

  const onClearRigWorkerToken = async () => {
    if (rigWorkerBusyRef.current) return
    rigWorkerBusyRef.current = true
    if (mountedRef.current) {
      setRigWorkerBusy(true)
      setStatus('')
    }
    try {
      const tokenRes = await (api as Partial<typeof api>).clearRigWorkerToken?.()
      if (!mountedRef.current) return
      setRigWorkerTokenDraft('')
      setRigWorkerSettings((prev) => ({ ...prev, hasToken: Boolean(tokenRes?.hasToken) }))
      setStatus('Rig Worker Token 已清除')
    } catch (error) {
      if (!mountedRef.current) return
      setStatus(messageFromError(error, 'Rig Worker Token 清除失败'))
    } finally {
      rigWorkerBusyRef.current = false
      if (mountedRef.current) setRigWorkerBusy(false)
    }
  }

  const onTestRigWorker = async () => {
    if (rigWorkerBusyRef.current) return
    rigWorkerBusyRef.current = true
    if (mountedRef.current) {
      setRigWorkerBusy(true)
      setRigWorkerTestResult(null)
      setStatus('')
    }
    try {
      const result = await (api as Partial<typeof api>).testRigWorkerConnection?.({
        seeThroughUrl: rigWorkerSettings.seeThroughUrl,
        timeoutMs: rigWorkerSettings.timeoutMs
      })
      if (!mountedRef.current || !result) return
      setRigWorkerTestResult(result)
      setStatus(result.ok
        ? (result.message || 'See-through Worker 连接成功')
        : (result.message || 'See-through Worker 连接失败'))
    } catch (error) {
      if (!mountedRef.current) return
      const msg = messageFromError(error, 'See-through Worker 连接测试失败')
      setRigWorkerTestResult({ ok: false, message: msg })
      setStatus(msg)
    } finally {
      rigWorkerBusyRef.current = false
      if (mountedRef.current) setRigWorkerBusy(false)
    }
  }

  const paneProps = {
    serviceStatus,
    logs,
    logsPage,
    status,
    saving,
    onChange: (partial: Partial<LocalHttpConfigViewState>) => {
      if (!mountedRef.current) return
      setServiceStatus((prev) => ({
        ...prev,
        config: { ...prev.config, ...partial }
      }))
    },
    onSave,
    onRotateToken,
    onRevokeMcpSessions,
    onRefreshLogs,
    onPrevLogsPage: logsPage.page > 1 ? () => onLoadLogsPageAction(logsPage.page - 1) : undefined,
    onNextLogsPage: logsPage.page < logsPage.totalPages ? () => onLoadLogsPageAction(logsPage.page + 1) : undefined,
    onExportLogs,
    onClearLogs,
    remoteSessionSecretDraft,
    hasRemoteSessionSecret: Boolean(serviceStatus.config.hasRemoteSessionSecret),
    onRemoteSessionSecretDraftChange: (value: string) => {
      setRemoteSessionSecretDraft(value)
      setClearRemoteSessionSecret(false)
    },
    onClearRemoteSessionSecret: () => {
      setRemoteSessionSecretDraft('')
      setClearRemoteSessionSecret(true)
    },
    live2dCoreStatus,
    rigWorkerSettings,
    rigWorkerTokenDraft,
    rigWorkerTestResult,
    rigWorkerBusy,
    onPickLive2dCore,
    onClearLive2dCore,
    onChangeRigWorkerSettings: (partial: Partial<RigWorkerSettingsViewState>) => {
      if (!mountedRef.current) return
      setRigWorkerSettings((prev) => ({ ...prev, ...partial }))
    },
    onChangeRigWorkerTokenDraft: setRigWorkerTokenDraft,
    onSaveRigWorker,
    onClearRigWorkerToken,
    onTestRigWorker
  } satisfies ServicePaneProps

  return { loading, paneProps }
}
