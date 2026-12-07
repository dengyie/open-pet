import { useEffect, useState } from 'react'
import { controlCenterAPI as api } from '../api/control-center-api.ts'
import { pluginHttpApi, shouldUsePluginDemoApi } from '../features/plugins/api.ts'
import type { ImGatewaySecretState, PaginatedLogsViewState, PluginLogEntry, PluginLogFilters, PluginViewState } from '@openpet/shared/src/openpet-contracts.ts'

export const LOG_PAGE_SIZE = 50
export const EMPTY_SECRET: ImGatewaySecretState = { hasTelegramBotToken: false, hasQqOfficialAppId: false, hasQqOfficialClientSecret: false, hasQqOfficialCredentials: false, hasWecomCredentials: false }

function getLogTimestampMs(entry: { at?: unknown; timestamp?: unknown } | null | undefined): number {
  const raw = entry?.at ?? entry?.timestamp
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : 0
  if (typeof raw === 'string' && raw) {
    const parsed = Date.parse(raw)
    if (Number.isFinite(parsed)) return parsed
    const numeric = Number(raw)
    return Number.isFinite(numeric) ? numeric : 0
  }
  return 0
}

/** Return the targeted plugin IDs for log loading without fanning out when a single plugin is selected. */
export function selectLogTargetPluginIds(nextFilters: PluginLogFilters, plugins: Pick<PluginViewState, 'id'>[]): string[] {
  const selectedPluginId = typeof nextFilters.pluginId === 'string' ? nextFilters.pluginId.trim() : ''
  if (selectedPluginId) return [selectedPluginId]
  return plugins.map((plugin) => plugin.id)
}

/** Flatten paginated log responses from one or more plugins and sort newest-first before slicing. */
export function mergeAndSortPluginLogEntries(responses: any[], sortDescending = responses.length > 1): PluginLogEntry[] {
  const entries = responses.flatMap((result: any) => result?.items || result?.entries || []) as PluginLogEntry[]
  if (!sortDescending) return entries
  return [...entries].sort((a, b) => getLogTimestampMs(b as any) - getLogTimestampMs(a as any))
}

export function usePluginsPaneData() {
  const [loading, setLoading] = useState(true)
  const [plugins, setPlugins] = useState<PluginViewState[]>([])
  const [logs, setLogs] = useState<PluginLogEntry[]>([])
  const [logsPage, setLogsPage] = useState<PaginatedLogsViewState<PluginLogEntry>>({ entries: [], page: 1, pageSize: LOG_PAGE_SIZE, total: 0, totalPages: 1 })
  const [filters, setFilters] = useState<PluginLogFilters>({ pluginId: '', level: '', query: '' })
  const [status, setStatus] = useState('')
  const [commandPayloadDrafts, setCommandPayloadDrafts] = useState<Record<string, string>>({})
  const [creatorStudioPromptDraft, setCreatorStudioPromptDraft] = useState('')
  const [creatorStudioLastRunId, setCreatorStudioLastRunId] = useState('')
  const [lastCommandResult, setLastCommandResult] = useState<any>(null)
  const [imGatewaySecretState, setImGatewaySecretState] = useState<ImGatewaySecretState>(EMPTY_SECRET)
  const [imGatewayTelegramTokenDraft, setImGatewayTelegramTokenDraft] = useState('')
  const [imGatewayQqAppIdDraft, setImGatewayQqAppIdDraft] = useState('')
  const [imGatewayQqClientSecretDraft, setImGatewayQqClientSecretDraft] = useState('')
  const [imGatewayWecomCredentialsDraft, setImGatewayWecomCredentialsDraft] = useState({ corpSecret: '', token: '', encodingAesKey: '' })
  const [busy, setBusy] = useState({ runningCommand: '', runningSetup: '', openingDashboard: '', changingService: '', checkingServiceHealth: '', savingServiceHealthPolicy: '', savingConfig: '', clearingStorage: '', inspectingPlugin: false, installingPlugin: false, uninstallingPlugin: '', inspectingGithubPlugin: false, runningCreatorStudioDefaultFlow: false, savingImGatewayTelegramToken: false, clearingImGatewayTelegramToken: false, savingImGatewayQqCredentials: false, clearingImGatewayQqCredentials: false, savingImGatewayWecomCredentials: false, clearingImGatewayWecomCredentials: false })
  const [pluginReview, setPluginReview] = useState<any>(null)
  const [githubRepositoryUrl, setGithubRepositoryUrl] = useState('')

  const useDemoApi = () => shouldUsePluginDemoApi(import.meta.env?.DEV === true, Boolean((globalThis as any).openpetBackend))
  const getPlugins = async () => (await (useDemoApi() ? api.getPlugins() : pluginHttpApi.list())) as PluginViewState[]
  const loadLogsPage = async (nextFilters = filters, page = 1) => {
    const selectedPluginId = typeof nextFilters.pluginId === 'string' ? nextFilters.pluginId.trim() : ''
    const targetPluginIds = selectedPluginId
      ? selectLogTargetPluginIds(nextFilters, [])
      : selectLogTargetPluginIds(nextFilters, plugins.length ? plugins : await getPlugins())
    const responses = await Promise.all(targetPluginIds.map((pluginId) => useDemoApi()
      ? api.getPluginLogs({ ...nextFilters, pluginId, page: 1, pageSize: 1000 })
      : pluginHttpApi.logs(pluginId, { ...nextFilters, page: 1, pageSize: 1000 })))
    const entries = mergeAndSortPluginLogEntries(responses, targetPluginIds.length > 1)
    const result = { entries: entries.slice((page - 1) * LOG_PAGE_SIZE, page * LOG_PAGE_SIZE), total: entries.length, page, pageSize: LOG_PAGE_SIZE, totalPages: Math.max(1, Math.ceil(entries.length / LOG_PAGE_SIZE)) }
    setLogsPage(result); setLogs(result.entries); return result
  }
  const refreshPlugins = async () => setPlugins(await getPlugins())
  const refreshLogs = async () => { await loadLogsPage(filters, logsPage.page) }

  useEffect(() => { let active = true; Promise.all([getPlugins(), useDemoApi() ? api.getImGatewaySecretState() : pluginHttpApi.imSecret('state')]).then(([items, secret]) => { if (!active) return; setPlugins(items); setImGatewaySecretState(secret || EMPTY_SECRET); setLoading(false) }).catch((error) => { if (active) { setStatus(error?.message || '插件列表加载失败'); setLoading(false) } }); return () => { active = false } }, [])
  useEffect(() => { let active = true; loadLogsPage(filters, 1).then((result) => { if (active) { setLogsPage(result); setLogs(result.entries) } }).catch((error) => { if (active) setStatus(error?.message || '日志加载失败') }); return () => { active = false } }, [filters])
  return { loading, plugins, setPlugins, logs, setLogs, logsPage, setLogsPage, filters, setFilters, status, setStatus, commandPayloadDrafts, setCommandPayloadDrafts, creatorStudioPromptDraft, setCreatorStudioPromptDraft, creatorStudioLastRunId, setCreatorStudioLastRunId, lastCommandResult, setLastCommandResult, imGatewaySecretState, setImGatewaySecretState, imGatewayTelegramTokenDraft, setImGatewayTelegramTokenDraft, imGatewayQqAppIdDraft, setImGatewayQqAppIdDraft, imGatewayQqClientSecretDraft, setImGatewayQqClientSecretDraft, imGatewayWecomCredentialsDraft, setImGatewayWecomCredentialsDraft, busy, setBusy, pluginReview, setPluginReview, githubRepositoryUrl, setGithubRepositoryUrl, getPlugins, loadLogsPage, refreshPlugins, refreshLogs }
}
