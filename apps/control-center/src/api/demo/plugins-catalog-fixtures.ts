import { cloneCatalog, cloneServiceStatus, defaultServiceStatus } from '../../lib/defaults.ts'
import type {
  CatalogPetPackEntry,
  CatalogPluginEntry,
  CatalogState,
  JsonObject,
  PluginConfigSchemaViewState,
  PluginLogFilters,
  PluginPackageReviewViewState,
  PluginSignatureStatusViewState,
  PluginStorageViewState,
  PluginViewState,
  ServiceLogFilters,
  ServiceStatusViewState
} from '@openpet/shared/src/openpet-contracts.ts'

export interface DemoPluginLogEntry {
  id: string
  timestamp: string
  level: string
  pluginId: string
  commandId: string
  message: string
}

export const demoCatalogHash = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef'
export const demoLoopbackHealthHosts = new Set(['localhost', '127.0.0.1', '::1', '[::1]'])
export const demoManualPluginSelectionId = 'demo-manual-plugin-selection'

export const createDemoManualPluginConfigSchema = (): PluginConfigSchemaViewState => ({
  title: 'Demo Manual Review Settings',
  description: 'Demo configuration used to exercise renderer config flows.',
  properties: [
    {
      key: 'city',
      title: 'City',
      description: 'City name shown by the demo plugin.',
      type: 'string',
      required: true
    },
    {
      key: 'units',
      title: 'Units',
      description: 'Preferred weather units.',
      type: 'string',
      enum: ['metric', 'imperial']
    }
  ]
})

export const createDemoCatalog = (): CatalogState => cloneCatalog({
  schemaVersion: 1,
  updatedAt: '2026-06-15T00:00:00.000Z',
  feedbackUrl: 'https://github.com/dengyie/OpenPet/issues',
  localBlocklist: {
    pluginIds: [],
    packIds: [],
    sha256: []
  },
  catalogBlocklist: {
    pluginIds: [],
    packIds: [],
    sha256: []
  },
  blocklist: {
    pluginIds: [],
    packIds: [],
    sha256: []
  },
  plugins: [
    {
      id: 'openpet.demo.weather',
      name: 'Demo Weather',
      version: '1.0.0',
      author: 'OpenPet',
      description: 'Shows a tiny weather companion message.',
      openpetApiVersion: '1.0',
      permissions: ['pet:say', 'network'],
      downloadable: true,
      installed: false,
      updateAvailable: false,
      sha256: demoCatalogHash,
      reportUrl: 'https://github.com/dengyie/OpenPet/issues',
      blockStatus: { blocked: false, reasons: [] }
    },
    {
      id: 'openpet.demo.pomodoro',
      name: 'Demo Pomodoro',
      version: '1.1.0',
      installedVersion: '1.0.0',
      author: 'OpenPet',
      description: 'A focus timer plugin with a catalog update available.',
      openpetApiVersion: '1.0',
      permissions: ['pet:say', 'storage'],
      downloadable: true,
      installed: true,
      updateAvailable: true,
      sha256: demoCatalogHash.replace('0', '1'),
      reportUrl: 'https://github.com/dengyie/OpenPet/issues',
      blockStatus: { blocked: false, reasons: [] }
    }
  ],
  petPacks: [
    {
      id: 'openpet.demo.pixel-cat',
      displayName: 'Demo Pixel Cat',
      version: '1.0.0',
      author: 'OpenPet',
      description: 'A small catalog pet pack sample for UI regression.',
      actionCount: 3,
      downloadable: true,
      installed: false,
      updateAvailable: false,
      sha256: demoCatalogHash.replace('1', '2'),
      blockStatus: { blocked: false, reasons: [] }
    }
  ]
})

export const createDemoPluginReview = (item: CatalogPluginEntry): PluginPackageReviewViewState => ({
  installMode: item.installed ? 'update' : 'install',
  existingVersion: item.installedVersion || '',
  riskLevel: item.installed ? 'review' : 'info',
  plugin: {
    id: item.id,
    name: item.name,
    version: item.version,
    permissions: item.permissions || [],
    commands: [{ id: 'demo', title: 'Demo command' }],
    entries: {
      setup: [{ id: 'install-deps', title: 'Install Dependencies', command: 'npm install', cwd: '.' }],
      commands: [{ id: 'weather-report', title: 'Weather Report', command: 'node ./commands/weather-report.js', cwd: '.' }],
      services: [{
        id: 'weather-companion',
        title: 'Weather Companion',
        command: 'npm run companion',
        cwd: '.',
        health: { type: 'http', url: 'http://127.0.0.1:8787/health' }
      }],
      dashboards: [{ id: 'weather-dashboard', title: 'Weather Dashboard', url: 'http://127.0.0.1:8787' }]
    },
    config: 'config.schema.json',
    configSchema: 'config.schema.json',
    manifest: {
      dataLocations: [{ path: 'OPENPET_DATA_DIR', description: 'Demo weather report history.' }]
    },
    assets: ['assets/weather-card.html']
  },
  permissionDiff: {
    permissions: {
      added: item.installed ? ['storage'] : item.permissions || [],
      removed: [],
      unchanged: item.installed ? ['pet:say'] : []
    },
    networkAllowlist: {
      added: item.permissions?.includes('network') ? ['api.weather.example'] : [],
      removed: [],
      unchanged: []
    }
  },
  signature: {
    label: 'Unsigned local demo',
    errors: []
  },
  blockStatus: item.blockStatus || { blocked: false, reasons: [] },
  fileCount: 4,
  byteSize: item.installed ? 18432 : 12288,
  packageHash: item.sha256 || demoCatalogHash
})

export const createDemoPetPackReview = (item: CatalogPetPackEntry) => ({
  pack: {
    id: item.id,
    displayName: item.displayName,
    version: item.version,
    actionCount: item.actionCount || 0,
    defaultAction: 'idle',
    clickAction: 'wave',
    packageHash: item.sha256 || demoCatalogHash,
    blockStatus: item.blockStatus || { blocked: false, reasons: [] }
  }
})

export const createDemoServiceLogEntry = (
  partial: Partial<{
    method: string
    path: string
    statusCode: number
    authorized: boolean
    remoteAddress: string
    error: string
  }> = {},
  sequence = 1
) => ({
  id: `demo-service-log-${Date.now()}-${sequence}`,
  timestamp: new Date().toISOString(),
  method: partial.method || 'POST',
  path: partial.path || '/openpet/demo',
  statusCode: Number.isFinite(Number(partial.statusCode)) ? Number(partial.statusCode) : 200,
  authorized: partial.authorized ?? true,
  remoteAddress: partial.remoteAddress || '127.0.0.1',
  error: partial.error || ''
})

export const escapeDemoCsvCell = (value: unknown) => {
  const cell = String(value ?? '')
  return /[",\n\r]/.test(cell) ? `"${cell.replace(/"/g, '""')}"` : cell
}

export const exportDemoPluginLogs = (logs: DemoPluginLogEntry[], format: PluginLogFilters['format'] = 'json') => {
  if (format === 'csv') {
    const rows = [
      ['timestamp', 'level', 'pluginId', 'commandId', 'message'],
      ...logs.map((entry) => [entry.timestamp, entry.level, entry.pluginId, entry.commandId, entry.message])
    ]
    return rows.map((row) => row.map(escapeDemoCsvCell).join(',')).join('\n')
  }
  return JSON.stringify(logs, null, 2)
}

export const exportDemoServiceLogs = (
  logs: ServiceStatusViewState['config']['logs'],
  format: ServiceLogFilters['format'] = 'json'
) => {
  if (format === 'csv') {
    const header = ['timestamp', 'method', 'path', 'statusCode', 'authorized', 'remoteAddress', 'error']
    const rows = logs.map((log) => header.map((key) => escapeDemoCsvCell(log[key as keyof typeof log])).join(','))
    return [header.join(','), ...rows].join('\n')
  }
  return JSON.stringify(logs, null, 2)
}

export const createDemoLocalHttpToken = () => `demo-token-${Date.now().toString(36)}`

export const normalizeDemoServiceConfig = (
  currentConfig: ServiceStatusViewState['config'],
  nextConfig: Partial<ServiceStatusViewState['config']> = {}
) => {
  const enabled = Boolean(nextConfig.enabled)
  const port = Number(nextConfig.port ?? currentConfig.port ?? 0)
  const normalizedPort = Number.isFinite(port) ? port : Number(currentConfig.port || 0)
  const token = nextConfig.token || currentConfig.token || (enabled ? createDemoLocalHttpToken() : '')
  return {
    ...currentConfig,
    ...nextConfig,
    host: '127.0.0.1',
    port: normalizedPort,
    enabled,
    token
  }
}

export const filterDemoServiceLogs = (
  logs: ServiceStatusViewState['config']['logs'],
  filters: ServiceLogFilters = {}
) => {
  const query = String(filters.query || '').trim().toLowerCase()
  const status = String(filters.status || '').trim()
  return logs.filter((log) => {
    if (status && String(log.statusCode) !== status) return false
    if (!query) return true
    return [log.method, log.path, log.statusCode, log.remoteAddress, log.error]
      .some((value) => String(value || '').toLowerCase().includes(query))
  })
}

export const createDemoServiceStatus = (logSequence = 1): ServiceStatusViewState => cloneServiceStatus({
  ...defaultServiceStatus,
  config: {
    ...defaultServiceStatus.config,
    enabled: true,
    port: 4317,
    token: 'demo-token',
    logs: [
      createDemoServiceLogEntry({
        method: 'GET',
        path: '/health',
        statusCode: 200
      }, logSequence)
    ]
  },
  runtime: {
    ...defaultServiceStatus.runtime,
    enabled: true,
    port: 4317,
    mcp: {
      activeSessions: 2,
      sessionTtlMs: 300000
    }
  }
})

export const clonePluginEntries = (entries: PluginViewState['entries']): PluginViewState['entries'] => ({
  setup: Array.isArray(entries?.setup)
    ? entries.setup.map((setup) => ({
        ...setup,
        runtime: setup.runtime ? { ...setup.runtime } : setup.runtime
      }))
    : [],
  commands: Array.isArray(entries?.commands) ? entries.commands.map((command) => ({ ...command })) : [],
  services: Array.isArray(entries?.services)
    ? entries.services.map((service) => ({
        ...service,
        healthPolicy: service.healthPolicy ? { ...service.healthPolicy } : service.healthPolicy,
        platforms: service.platforms
          ? Object.fromEntries(Object.entries(service.platforms).map(([platform, override]) => [platform, { ...override }]))
          : undefined,
        health: service.health ? { ...service.health } : service.health,
        runtime: service.runtime
          ? {
              ...service.runtime,
              health: service.runtime.health ? { ...service.runtime.health } : service.runtime.health
            }
          : service.runtime
      }))
    : [],
  dashboards: Array.isArray(entries?.dashboards) ? entries.dashboards.map((dashboard) => ({ ...dashboard })) : []
})

export const cleanupDemoPluginRuntimeEntries = (entries: PluginViewState['entries']): PluginViewState['entries'] => ({
  ...entries,
  setup: Array.isArray(entries?.setup)
    ? entries.setup.map((setup) => ({
        ...setup,
        runtime: setup.runtime?.status === 'running'
          ? {
              ...setup.runtime,
              status: 'failed',
              lastRunAt: new Date().toISOString(),
              error: 'Setup stopped'
            }
          : setup.runtime
      }))
    : [],
  services: Array.isArray(entries?.services)
    ? entries.services.map((service) => ({
        ...service,
        runtime: service.runtime?.status === 'running'
          ? { ...service.runtime, status: 'stopped', stoppedAt: new Date().toISOString() }
          : service.runtime
      }))
    : []
})

const createDemoManualPluginReviewBase = (): PluginPackageReviewViewState => ({
  canceled: false,
  selectionId: demoManualPluginSelectionId,
  sourceType: 'zip',
  installMode: 'install',
  existingVersion: '',
  riskLevel: 'review',
  plugin: {
    id: 'openpet.demo.manual-review',
    name: 'Demo Manual Review',
    version: '1.0.0',
    description: 'A local package sample for plugin install review automation.',
    permissions: ['pet:say', 'storage'],
    network: { allowlist: [] },
    commands: [{ id: 'hello', title: 'Say hello' }],
    entries: {
      setup: [{ id: 'install-deps', title: 'Install Dependencies', command: 'npm install', cwd: '.' }],
      commands: [{ id: 'hello', title: 'Say hello', command: 'node ./index.js', cwd: '.' }],
      services: [{
        id: 'manual-companion',
        title: 'Manual Companion',
        command: 'npm run companion',
        cwd: '.',
        health: { type: 'http', url: 'http://127.0.0.1:8787/health' }
      }],
      dashboards: [{ id: 'manual-dashboard', title: 'Manual Dashboard', url: 'http://127.0.0.1:8787' }]
    },
    main: 'index.js',
    config: 'config.schema.json',
    configSchema: 'config.schema.json',
    manifest: {
      dataLocations: [{ path: 'OPENPET_DATA_DIR', description: 'Demo local data disclosure.' }]
    },
    assets: ['assets/manual-card.html']
  },
  permissionDiff: {
    permissions: {
      added: ['pet:say', 'storage'],
      removed: [],
      unchanged: []
    },
    networkAllowlist: {
      added: [],
      removed: [],
      unchanged: []
    }
  },
  signature: {
    status: 'unsigned',
    label: 'Unsigned plugin',
    signer: '',
    algorithm: '',
    verified: false,
    errors: []
  },
  blockStatus: { blocked: false, reasons: [] },
  packageHash: demoCatalogHash.replace('2', '3'),
  fileCount: 3,
  byteSize: 9216,
  requiresReview: false
})

export const demoManualPluginId = 'openpet.demo.manual-review'

export const createDemoManualPluginReviewState = (
  installedPlugin: PluginViewState | null
): PluginPackageReviewViewState => {
  const baseReview = createDemoManualPluginReviewBase()
  const permissions = installedPlugin
    ? [...baseReview.plugin.permissions, 'network']
    : [...baseReview.plugin.permissions]
  const networkAllowlist = installedPlugin ? ['api.manual.example'] : []
  return {
    ...baseReview,
    installMode: installedPlugin ? 'update' : 'install',
    existingVersion: installedPlugin?.version || '',
    plugin: {
      ...baseReview.plugin,
      version: installedPlugin ? '1.1.0' : baseReview.plugin.version,
      permissions,
      network: { allowlist: networkAllowlist },
      commands: baseReview.plugin.commands.map((command) => ({ ...command })),
      entries: clonePluginEntries(baseReview.plugin.entries)
    },
    permissionDiff: installedPlugin
      ? {
          permissions: {
            added: permissions.filter((permission) => !installedPlugin.permissions.includes(permission)),
            removed: installedPlugin.permissions.filter((permission) => !permissions.includes(permission)),
            unchanged: permissions.filter((permission) => installedPlugin.permissions.includes(permission))
          },
          networkAllowlist: {
            added: [...networkAllowlist],
            removed: [],
            unchanged: []
          }
        }
      : {
          permissions: { ...baseReview.permissionDiff.permissions },
          networkAllowlist: { ...baseReview.permissionDiff.networkAllowlist }
        },
    requiresReview: Boolean(installedPlugin)
  }
}

export const cloneDemoPluginPackageReview = (
  review: PluginPackageReviewViewState
): PluginPackageReviewViewState => ({
  ...review,
  plugin: {
    ...review.plugin,
    commands: review.plugin.commands.map((command) => ({ ...command })),
    entries: clonePluginEntries(review.plugin.entries)
  },
  permissionDiff: {
    permissions: { ...review.permissionDiff.permissions },
    networkAllowlist: { ...review.permissionDiff.networkAllowlist }
  },
  signature: { ...review.signature },
  blockStatus: { ...review.blockStatus }
})

export const validateDemoGithubRepositoryUrl = (repositoryUrl: string) => {
  let parsed
  try {
    parsed = new URL(String(repositoryUrl || '').trim())
  } catch (_) {
    throw new Error('Please enter a GitHub repository homepage URL')
  }

  const pathname = parsed.pathname.endsWith('/')
    ? parsed.pathname.slice(0, -1)
    : parsed.pathname
  const segments = pathname.split('/').filter(Boolean)

  if (
    parsed.protocol !== 'https:' ||
    parsed.hostname !== 'github.com' ||
    parsed.search ||
    parsed.hash ||
    segments.length !== 2
  ) {
    throw new Error('Please enter a GitHub repository homepage URL')
  }

  return `https://github.com/${segments[0]}/${segments[1]}`
}

export const createDemoManualPlugin = (
  review: PluginPackageReviewViewState,
  existingPlugin: PluginViewState | null = null
): PluginViewState => {
  const schema = createDemoManualPluginConfigSchema()
  return {
    id: review.plugin.id,
    name: review.plugin.name,
    version: review.plugin.version,
    source: 'local',
    enabled: false,
    runnable: true,
    requiresNativeExecution: Boolean(
      review.plugin.entries?.setup?.length ||
      review.plugin.entries?.commands?.length ||
      review.plugin.entries?.services?.length
    ),
    nativeExecutionApproved: Boolean(existingPlugin?.nativeExecutionApproved),
    permissions: [...review.plugin.permissions],
    commands: review.plugin.commands.map((command) => ({ ...command })),
    entries: {
      ...review.plugin.entries,
      setup: review.plugin.entries.setup.map((setup) => ({
        ...setup,
        runtime: { status: 'not-run' }
      }))
    },
    configSchema: {
      title: schema.title,
      description: schema.description,
      properties: schema.properties.map((field) => ({ ...field }))
    },
    config: { ...(existingPlugin?.config || {}) },
    storage: existingPlugin
      ? { ...(existingPlugin.storage || {}) }
      : { keyCount: 0, byteSize: 2, valid: true },
    signatureStatus: {
      status: review.signature.status || '',
      label: review.signature.label,
      signer: review.signature.signer || '',
      algorithm: review.signature.algorithm || '',
      verified: Boolean(review.signature.verified),
      errors: [...(review.signature.errors || [])]
    },
    ...(existingPlugin?.blockStatus ? { blockStatus: { ...existingPlugin.blockStatus } } : {})
  }
}

export const createDemoPluginLog = (
  pluginId: string,
  message: string,
  commandId = '',
  level = 'info',
  sequence = 1
): DemoPluginLogEntry => ({
  id: `${pluginId}-${message}-${Date.now()}-${sequence}`,
  timestamp: new Date().toISOString(),
  level,
  pluginId,
  commandId,
  message
})

export const normalizeDemoHttpUrl = (
  input: string,
  invalidMessage: string,
  protocolMessage: string
) => {
  let parsed: URL
  try {
    parsed = new URL(input)
  } catch (_) {
    throw new Error(invalidMessage)
  }
  if (!['http:', 'https:'].includes(parsed.protocol)) {
    throw new Error(protocolMessage)
  }
  return parsed.toString()
}

export const normalizeDemoPluginServiceHealthUrl = (health: { type?: string; url?: string } = {}) => {
  const type = String(health.type || '').trim() || 'none'
  const url = String(health.url || '').trim()
  if (type === 'none' || !url) throw new Error('Plugin service health check is not configured')
  if (type !== 'http') throw new Error('Plugin service health type must be http')
  const normalizedUrl = normalizeDemoHttpUrl(
    url,
    'Plugin service health URL is invalid',
    'Plugin service health URL must use HTTP or HTTPS'
  )
  const parsed = new URL(normalizedUrl)
  if (!demoLoopbackHealthHosts.has(parsed.hostname.toLowerCase())) {
    throw new Error('Plugin service health URL must use a loopback host')
  }
  return normalizedUrl
}

export const normalizeDemoPluginConfigValue = (
  value: unknown,
  field: PluginViewState['configSchema']['properties'][number]
): string | number | boolean | undefined => {
  if (value == null || value === '') {
    if (field.required) throw new Error(`Plugin config ${field.key} is required`)
    if (field.type === 'boolean') return false
    if (field.type === 'string') return ''
    return undefined
  }

  let normalized: string | number | boolean
  if (field.type === 'string') normalized = String(value)
  else if (field.type === 'number') {
    normalized = Number(value)
    if (!Number.isFinite(normalized)) throw new Error(`Plugin config ${field.key} must be a number`)
  } else if (field.type === 'boolean') {
    normalized = value === true || value === 'true' || value === 1 || value === '1'
  } else {
    normalized = String(value)
  }
  if (field.enum?.length && !field.enum.includes(normalized)) {
    throw new Error(`Plugin config ${field.key} must be one of: ${field.enum.join(', ')}`)
  }
  return normalized
}

export const normalizeDemoPluginConfig = (plugin: PluginViewState, config: JsonObject = {}) => {
  const properties = Array.isArray(plugin.configSchema?.properties) ? plugin.configSchema.properties : []
  if (!properties.length) throw new Error('Plugin does not declare a config schema')
  return properties.reduce<JsonObject>((result, field) => {
    const normalizedValue = normalizeDemoPluginConfigValue(config[field.key], field)
    if (normalizedValue !== undefined) result[field.key] = normalizedValue
    return result
  }, {})
}

export const normalizeDemoPluginViewState = (plugin: Partial<PluginViewState>): PluginViewState => {
  const entries = clonePluginEntries(plugin.entries || { setup: [], commands: [], services: [], dashboards: [] })
  const requiresNativeExecution = Boolean(entries.setup.length || entries.commands.length || entries.services.length)
  const storage: PluginStorageViewState = {
    keyCount: Number.isFinite(Number(plugin.storage?.keyCount)) ? Number(plugin.storage?.keyCount) : 0,
    byteSize: Number.isFinite(Number(plugin.storage?.byteSize)) ? Number(plugin.storage?.byteSize) : 0,
    ...(plugin.storage?.valid != null ? { valid: Boolean(plugin.storage.valid) } : { valid: true })
  }
  const signatureStatus: PluginSignatureStatusViewState = {
    status: String(plugin.signatureStatus?.status || ''),
    label: String(plugin.signatureStatus?.label || ''),
    signer: String(plugin.signatureStatus?.signer || ''),
    algorithm: String(plugin.signatureStatus?.algorithm || ''),
    verified: Boolean(plugin.signatureStatus?.verified),
    errors: Array.isArray(plugin.signatureStatus?.errors) ? plugin.signatureStatus.errors.map((error) => String(error || '')) : []
  }
  return {
    id: String(plugin.id || ''),
    name: String(plugin.name || ''),
    version: String(plugin.version || ''),
    source: String(plugin.source || ''),
    profile: plugin.profile,
    enabled: Boolean(plugin.enabled),
    runnable: Boolean(plugin.runnable),
    permissions: Array.isArray(plugin.permissions) ? [...plugin.permissions] : [],
    commands: Array.isArray(plugin.commands) ? plugin.commands.map((command) => ({ ...command })) : [],
    entries,
    configSchema: {
      ...(plugin.configSchema || {}),
      properties: Array.isArray(plugin.configSchema?.properties) ? plugin.configSchema.properties.map((field) => ({ ...field })) : []
    },
    config: { ...(plugin.config || {}) },
    storage,
    signatureStatus,
    requiresNativeExecution,
    nativeExecutionApproved: requiresNativeExecution ? Boolean(plugin.nativeExecutionApproved) : false,
    ...(plugin.blockStatus ? { blockStatus: { ...plugin.blockStatus } } : {})
  }
}

export const paginateEntries = <T,>(entries: T[], request: { page?: number; pageSize?: number } = {}) => {
  const pageSize = Number.isInteger(Number(request.pageSize)) && Number(request.pageSize) > 0
    ? Math.min(Number(request.pageSize), 200)
    : 50
  const page = Number.isInteger(Number(request.page)) && Number(request.page) > 0
    ? Number(request.page)
    : 1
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

export const filterDemoPluginLogs = (
  pluginLogs: DemoPluginLogEntry[],
  filters: PluginLogFilters = {}
): DemoPluginLogEntry[] => pluginLogs.filter((log) => {
  if (filters.pluginId && log.pluginId !== filters.pluginId) return false
  if (filters.level && log.level !== filters.level) return false
  if (filters.query && !`${log.pluginId} ${log.commandId} ${log.message}`.toLowerCase().includes(String(filters.query).toLowerCase())) return false
  return true
}).map((log) => ({ ...log }))

export const createDemoInstalledCatalogPlugin = (
  item: CatalogPluginEntry,
  existingPlugin: PluginViewState | null = null
): PluginViewState => {
  const review = createDemoPluginReview(item)
  return {
    id: review.plugin.id,
    name: review.plugin.name,
    version: review.plugin.version,
    source: 'catalog',
    enabled: false,
    runnable: true,
    requiresNativeExecution: Boolean(
      review.plugin.entries?.setup?.length ||
      review.plugin.entries?.commands?.length ||
      review.plugin.entries?.services?.length
    ),
    nativeExecutionApproved: Boolean(existingPlugin?.nativeExecutionApproved),
    permissions: [...review.plugin.permissions],
    commands: review.plugin.commands.map((command) => ({ ...command })),
    entries: {
      ...review.plugin.entries,
      setup: review.plugin.entries.setup.map((setup) => ({
        ...setup,
        runtime: { status: 'not-run' }
      }))
    },
    configSchema: { properties: [] },
    config: { ...(existingPlugin?.config || {}) },
    storage: existingPlugin
      ? { ...(existingPlugin.storage || {}) }
      : { keyCount: 0, byteSize: 0, valid: true },
    signatureStatus: {
      status: review.signature.status || '',
      label: review.signature.label,
      signer: review.signature.signer || '',
      algorithm: review.signature.algorithm || '',
      verified: Boolean(review.signature.verified),
      errors: [...(review.signature.errors || [])]
    },
    blockStatus: item.blockStatus ? { ...item.blockStatus } : undefined
  }
}
