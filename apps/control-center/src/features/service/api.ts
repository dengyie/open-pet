import * as v from '../../../../desktop/src/shared/browser-validation.ts'
import { backendClient } from '../../api/backend-client.ts'
import { controlCenterAPI } from '../../api/control-center-api.ts'
import type { ApiClient } from '../../api/client.ts'
import type {
  ControlCenterApi,
  PaginatedLogsViewState,
  ServiceLogEntry,
  ServiceLogPageRequest,
  ServiceConfigSaveRequest,
  ServiceStatusViewState
} from '@openpet/shared/src/openpet-contracts.ts'

const jsonObject = v.record(v.string(), v.unknown())
const serviceStatus = v.custom<ServiceStatusViewState>((value): value is ServiceStatusViewState => Boolean(value) && typeof value === 'object' && !Array.isArray(value))
const serviceLogEntry = v.object({
  id: v.string(),
  timestamp: v.string(),
  method: v.string(),
  path: v.string(),
  statusCode: v.number(),
  authorized: v.boolean(),
  remoteAddress: v.string(),
  error: v.string(),
})
const serviceLogs = v.object({
  entries: v.array(serviceLogEntry),
  page: v.number(),
  pageSize: v.number(),
  total: v.number(),
  totalPages: v.number(),
})

export interface Live2dCoreStatus {
  configured: boolean
  fileName: string
  canceled?: boolean
}

export interface RigWorkerSettingsViewState {
  version: number
  seeThroughUrl: string
  timeoutMs: number
  hasToken: boolean
}

export interface RigWorkerTestResult {
  ok: boolean
  engine?: string
  device?: string
  vramMb?: number
  mode?: string
  message?: string
}

const live2dCoreSchema = v.looseObject({
  configured: v.boolean(),
  fileName: v.optional(v.string()),
  canceled: v.optional(v.boolean()),
})

const settingsEnvelopeLooseSchema = v.looseObject({
  version: v.number(),
  values: v.record(v.string(), v.unknown()),
})

const settingsPatchLooseSchema = v.looseObject({
  version: v.number(),
  changedPaths: v.optional(v.array(v.string())),
})

const rigWorkerTokenResultSchema = v.looseObject({
  ok: v.optional(v.boolean()),
  configured: v.optional(v.boolean()),
  hasToken: v.optional(v.boolean()),
})

const rigWorkerTestResultSchema = v.looseObject({
  ok: v.boolean(),
  engine: v.optional(v.string()),
  device: v.optional(v.string()),
  vramMb: v.optional(v.number()),
  mode: v.optional(v.string()),
  message: v.optional(v.string()),
})

const SERVICE_DEMO_STORAGE_KEY = 'openpet.controlCenter.demoState'

const readServiceDemoRoot = (): Record<string, any> => {
  if (typeof window === 'undefined') return {}
  try {
    const parsed = JSON.parse(window.sessionStorage.getItem(SERVICE_DEMO_STORAGE_KEY) || '{}')
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
  } catch {
    return {}
  }
}

const writeServiceDemoRoot = (patch: Record<string, unknown>) => {
  if (typeof window === 'undefined') return
  try {
    const next = { ...readServiceDemoRoot(), ...patch }
    window.sessionStorage.setItem(SERVICE_DEMO_STORAGE_KEY, JSON.stringify(next))
  } catch {}
}

const readDemoLive2dCore = (): Live2dCoreStatus => {
  const root = readServiceDemoRoot()
  const raw = root.live2dCore && typeof root.live2dCore === 'object' ? root.live2dCore : {}
  return {
    configured: Boolean(raw.configured),
    fileName: typeof raw.fileName === 'string' ? raw.fileName : '',
  }
}

const readDemoRigWorker = (): RigWorkerSettingsViewState => {
  const root = readServiceDemoRoot()
  const raw = root.rigWorker && typeof root.rigWorker === 'object' ? root.rigWorker : {}
  const timeout = Number(raw.timeoutMs)
  return {
    version: Number.isInteger(Number(raw.version)) ? Number(raw.version) : 0,
    seeThroughUrl: typeof raw.seeThroughUrl === 'string' ? raw.seeThroughUrl : '',
    timeoutMs: Number.isFinite(timeout) && timeout >= 5000 ? Math.min(600000, Math.round(timeout)) : 180000,
    hasToken: Boolean(raw.hasToken),
  }
}

export function createServiceHttpApi(client: ApiClient = backendClient) {
  const send = <T>(method: string, path: string, responseSchema: v.GenericSchema<unknown, T>, body?: unknown, timeoutMs?: number) => body === undefined
    ? client.request({ method, path, responseSchema, retry: method === 'GET', ...(timeoutMs ? { timeoutMs } : {}) })
    : client.request({ method, path, requestSchema: jsonObject, body: body as Record<string, unknown>, responseSchema, retry: false, ...(timeoutMs ? { timeoutMs } : {}) })

  const readRigWorkerFromEnvelope = (envelope: { version: number; values: Record<string, unknown> }): RigWorkerSettingsViewState => {
    const values = envelope.values || {}
    const rigWorker = values.rigWorker && typeof values.rigWorker === 'object' ? (values.rigWorker as Record<string, unknown>) : {}
    const timeout = Number(rigWorker.timeoutMs)
    return {
      version: Number(envelope.version || 0),
      seeThroughUrl: typeof rigWorker.seeThroughUrl === 'string' ? rigWorker.seeThroughUrl : '',
      timeoutMs: Number.isFinite(timeout) && timeout >= 5000 ? Math.min(600000, Math.round(timeout)) : 180000,
      hasToken: Boolean(rigWorker.hasToken || rigWorker.tokenConfigured),
    }
  }

  return {
    getStatus: () => send('GET', '/service/status', serviceStatus),
    getLogs: (filters: ServiceLogPageRequest = {}) => {
      const params = new URLSearchParams(Object.entries(filters)
        .filter(([, value]) => value !== undefined && value !== null)
        .map(([key, value]) => [key, String(value)]))
      return send('GET', `/service/logs${params.size ? `?${params}` : ''}`, serviceLogs)
    },
    saveConfig: (config: ServiceConfigSaveRequest) => {
      const { remoteSessionSecret: _remoteSessionSecret, clearRemoteSessionSecret: _clearRemoteSessionSecret, hasRemoteSessionSecret: _hasRemoteSessionSecret, ...payload } = config
      if (payload.token === '') delete payload.token
      return send('PUT', '/service/config', serviceStatus, payload)
    },
    rotateToken: () => send('POST', '/service/token/rotate', serviceStatus, {}),
    revokeMcpSessions: () => send('POST', '/service/token/revoke-sessions', serviceStatus, {}),
    clearLogs: () => send('DELETE', '/service/logs', v.array(serviceLogEntry)),
    exportLogs: (filters: ServiceLogPageRequest = {}) => {
      const params = new URLSearchParams({
        operation: 'export',
        ...Object.fromEntries(Object.entries(filters)
          .filter(([, value]) => value !== undefined && value !== null)
          .map(([key, value]) => [key, String(value)]))
      })
      return send('GET', `/service/logs?${params}`, v.string())
    },
    getLive2dCoreStatus: async (): Promise<Live2dCoreStatus> => {
      const res = await send('GET', '/settings/live2d-core', live2dCoreSchema)
      return { configured: Boolean(res.configured), fileName: String(res.fileName || '') }
    },
    updateLive2dCore: async (operation: 'pick' | 'clear'): Promise<Live2dCoreStatus> => {
      const res = await send('POST', '/settings/live2d-core', live2dCoreSchema, { operation }, 180_000)
      return { configured: Boolean(res.configured), fileName: String(res.fileName || ''), ...(res.canceled ? { canceled: true } : {}) }
    },
    getRigWorkerSettings: async (): Promise<RigWorkerSettingsViewState> => {
      const envelope = await send('GET', '/settings', settingsEnvelopeLooseSchema)
      return readRigWorkerFromEnvelope(envelope)
    },
    saveRigWorkerSettings: async ({ version, seeThroughUrl, timeoutMs }: { version: number; seeThroughUrl: string; timeoutMs: number }): Promise<RigWorkerSettingsViewState> => {
      const patch = {
        'rigWorker.seeThroughUrl': seeThroughUrl.trim(),
        'rigWorker.timeoutMs': timeoutMs,
      }
      try {
        const res = await send('PATCH', '/settings', settingsPatchLooseSchema, { ifVersion: version, patch })
        return { version: Number(res.version ?? version), seeThroughUrl: seeThroughUrl.trim(), timeoutMs, hasToken: false }
      } catch (error) {
        const err = error as { code?: string; status?: number } | null
        if (err?.code !== 'CONFLICT' && err?.status !== 409) throw error
        const latest = await send('GET', '/settings', settingsEnvelopeLooseSchema)
        const res = await send('PATCH', '/settings', settingsPatchLooseSchema, { ifVersion: latest.version, patch })
        return { version: Number(res.version ?? latest.version), seeThroughUrl: seeThroughUrl.trim(), timeoutMs, hasToken: readRigWorkerFromEnvelope(latest).hasToken }
      }
    },
    saveRigWorkerToken: async (token: string): Promise<{ hasToken: boolean }> => {
      const res = await send('PUT', '/settings/rig-worker/token', rigWorkerTokenResultSchema, { token })
      return { hasToken: Boolean(res.hasToken ?? res.configured ?? true) }
    },
    clearRigWorkerToken: async (): Promise<{ hasToken: boolean }> => {
      const res = await send('DELETE', '/settings/rig-worker/token', rigWorkerTokenResultSchema, {})
      return { hasToken: Boolean(res.hasToken ?? res.configured ?? false) }
    },
    testRigWorkerConnection: async (payload: { seeThroughUrl?: string; timeoutMs?: number } = {}): Promise<RigWorkerTestResult> => {
      return send('POST', '/settings/rig-worker/test', rigWorkerTestResultSchema, payload, 30_000)
    },
  }
}

const httpApi = createServiceHttpApi()
const useDemoApi = () => import.meta.env?.DEV === true && !Boolean((globalThis as { openpetBackend?: unknown }).openpetBackend)
const useDesktopIpc = () => typeof (globalThis as { window?: { controlCenterAPI?: { getServiceStatus?: unknown } } }).window?.controlCenterAPI?.getServiceStatus === 'function'
const useShellServiceApi = () => useDemoApi() || useDesktopIpc()

const baseServiceHttpApi = {
  getServiceStatus: () => useShellServiceApi() ? controlCenterAPI.getServiceStatus() : httpApi.getStatus(),
  getServiceLogs: (filters?: ServiceLogPageRequest) => useDemoApi() ? controlCenterAPI.getServiceLogs(filters) : httpApi.getLogs(filters),
  saveServiceConfig: (config: ServiceConfigSaveRequest) => useShellServiceApi() ? controlCenterAPI.saveServiceConfig(config) : httpApi.saveConfig(config),
  rotateServiceToken: () => useShellServiceApi() ? controlCenterAPI.rotateServiceToken() : httpApi.rotateToken(),
  revokeMcpSessions: () => useDemoApi() ? controlCenterAPI.revokeMcpSessions() : httpApi.revokeMcpSessions(),
  clearServiceLogs: () => useDemoApi() ? controlCenterAPI.clearServiceLogs() : httpApi.clearLogs(),
  exportServiceLogs: (filters?: ServiceLogPageRequest) => useDemoApi() ? controlCenterAPI.exportServiceLogs(filters) : httpApi.exportLogs(filters),
} satisfies Pick<ControlCenterApi, 'getServiceStatus' | 'getServiceLogs' | 'saveServiceConfig' | 'rotateServiceToken' | 'revokeMcpSessions' | 'clearServiceLogs' | 'exportServiceLogs'>

export const serviceHttpApi = {
  ...baseServiceHttpApi,
  getLive2dCoreStatus: async (): Promise<Live2dCoreStatus> => {
    if (useDemoApi()) return readDemoLive2dCore()
    return httpApi.getLive2dCoreStatus()
  },
  updateLive2dCore: async (operation: 'pick' | 'clear'): Promise<Live2dCoreStatus> => {
    if (useDemoApi()) {
      if (operation === 'clear') {
        const next = { configured: false, fileName: '' }
        writeServiceDemoRoot({ live2dCore: next })
        return next
      }
      const root = readServiceDemoRoot()
      if (root.live2dCorePickerCanceled) return { ...readDemoLive2dCore(), canceled: true }
      const fileName = typeof root.live2dCorePickerFileName === 'string' && root.live2dCorePickerFileName.trim()
        ? root.live2dCorePickerFileName.trim()
        : 'live2dcubismcore.min.js'
      const next = { configured: true, fileName }
      writeServiceDemoRoot({ live2dCore: next })
      return next
    }
    return httpApi.updateLive2dCore(operation)
  },
  getRigWorkerSettings: async (): Promise<RigWorkerSettingsViewState> => {
    if (useDemoApi()) return readDemoRigWorker()
    return httpApi.getRigWorkerSettings()
  },
  saveRigWorkerSettings: async (payload: { version: number; seeThroughUrl: string; timeoutMs: number }): Promise<RigWorkerSettingsViewState> => {
    if (useDemoApi()) {
      const current = readDemoRigWorker()
      const nextUrl = payload.seeThroughUrl.trim()
      if (nextUrl && !/^https?:\/\//i.test(nextUrl)) {
        throw new Error('See-through Worker URL 必须以 http:// 或 https:// 开头')
      }
      const timeoutMs = Number.isFinite(Number(payload.timeoutMs))
        ? Math.max(5000, Math.min(600000, Math.round(Number(payload.timeoutMs))))
        : current.timeoutMs
      const next: RigWorkerSettingsViewState = {
        version: current.version + 1,
        seeThroughUrl: nextUrl,
        timeoutMs,
        hasToken: current.hasToken,
      }
      writeServiceDemoRoot({ rigWorker: next })
      return next
    }
    return httpApi.saveRigWorkerSettings(payload)
  },
  saveRigWorkerToken: async (token: string): Promise<{ hasToken: boolean }> => {
    if (useDemoApi()) {
      const current = readDemoRigWorker()
      const hasToken = Boolean(token.trim())
      writeServiceDemoRoot({ rigWorker: { ...current, hasToken } })
      return { hasToken }
    }
    return httpApi.saveRigWorkerToken(token)
  },
  clearRigWorkerToken: async (): Promise<{ hasToken: boolean }> => {
    if (useDemoApi()) {
      const current = readDemoRigWorker()
      writeServiceDemoRoot({ rigWorker: { ...current, hasToken: false } })
      return { hasToken: false }
    }
    return httpApi.clearRigWorkerToken()
  },
  testRigWorkerConnection: async (payload: { seeThroughUrl?: string; timeoutMs?: number } = {}): Promise<RigWorkerTestResult> => {
    if (useDemoApi()) {
      const current = readDemoRigWorker()
      const targetUrl = (payload.seeThroughUrl ?? current.seeThroughUrl).trim()
      if (!targetUrl || !/^https?:\/\//i.test(targetUrl)) {
        return { ok: false, message: '请先填写有效的 http:// 或 https:// See-through Worker URL' }
      }
      return {
        ok: true,
        engine: 'see-through',
        device: 'cuda',
        vramMb: 8192,
        mode: 'low-vram-rtx-8gb',
        message: `See-through Worker 连接正常（${targetUrl}）`,
      }
    }
    return httpApi.testRigWorkerConnection(payload)
  },
}

