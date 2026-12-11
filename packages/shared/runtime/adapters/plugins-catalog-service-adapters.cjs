// @ts-check

/**
 * @typedef {import('../../../../apps/desktop/src/shared/openpet-contracts.ts').AboutInfoViewState} AboutInfoViewState
 * @typedef {import('../../../../apps/desktop/src/shared/openpet-contracts.ts').AboutUpdateInfo} AboutUpdateInfo
 * @typedef {import('../../../../apps/desktop/src/shared/openpet-contracts.ts').BlocklistState} BlocklistState
 * @typedef {import('../../../../apps/desktop/src/shared/openpet-contracts.ts').CatalogBlocklistResult} CatalogBlocklistResult
 * @typedef {import('../../../../apps/desktop/src/shared/openpet-contracts.ts').CatalogPetPackEntry} CatalogPetPackEntry
 * @typedef {import('../../../../apps/desktop/src/shared/openpet-contracts.ts').CatalogPluginEntry} CatalogPluginEntry
 * @typedef {import('../../../../apps/desktop/src/shared/openpet-contracts.ts').CatalogReviewState} CatalogReviewState
 * @typedef {import('../../../../apps/desktop/src/shared/openpet-contracts.ts').CatalogState} CatalogState
 * @typedef {import('../../../../apps/desktop/src/shared/openpet-contracts.ts').LocalHttpConfigViewState} LocalHttpConfigViewState
 * @typedef {import('../../../../apps/desktop/src/shared/openpet-contracts.ts').LocalHttpRuntimeViewState} LocalHttpRuntimeViewState
 * @typedef {import('../../../../apps/desktop/src/shared/openpet-contracts.ts').PluginCommandEntryViewState} PluginCommandEntryViewState
 * @typedef {import('../../../../apps/desktop/src/shared/openpet-contracts.ts').PluginCommandRunResultViewState} PluginCommandRunResultViewState
 * @typedef {import('../../../../apps/desktop/src/shared/openpet-contracts.ts').PluginCommandViewState} PluginCommandViewState
 * @typedef {import('../../../../apps/desktop/src/shared/openpet-contracts.ts').PluginConfigFieldViewState} PluginConfigFieldViewState
 * @typedef {import('../../../../apps/desktop/src/shared/openpet-contracts.ts').PluginConfigSchemaViewState} PluginConfigSchemaViewState
 * @typedef {import('../../../../apps/desktop/src/shared/openpet-contracts.ts').PluginDashboardEntryViewState} PluginDashboardEntryViewState
 * @typedef {import('../../../../apps/desktop/src/shared/openpet-contracts.ts').PluginMutationResult} PluginMutationResult
 * @typedef {import('../../../../apps/desktop/src/shared/openpet-contracts.ts').PluginServiceControlResult} PluginServiceControlResult
 * @typedef {import('../../../../apps/desktop/src/shared/openpet-contracts.ts').PluginServiceEntryViewState} PluginServiceEntryViewState
 * @typedef {import('../../../../apps/desktop/src/shared/openpet-contracts.ts').PluginServiceHealthCheckResult} PluginServiceHealthCheckResult
 * @typedef {import('../../../../apps/desktop/src/shared/openpet-contracts.ts').PluginServiceHealthPolicyViewState} PluginServiceHealthPolicyViewState
 * @typedef {import('../../../../apps/desktop/src/shared/openpet-contracts.ts').PluginServiceHealthStatus} PluginServiceHealthStatus
 * @typedef {import('../../../../apps/desktop/src/shared/openpet-contracts.ts').PluginServiceHealthViewState} PluginServiceHealthViewState
 * @typedef {import('../../../../apps/desktop/src/shared/openpet-contracts.ts').PluginServiceRuntimeViewState} PluginServiceRuntimeViewState
 * @typedef {import('../../../../apps/desktop/src/shared/openpet-contracts.ts').PluginSetupEntryViewState} PluginSetupEntryViewState
 * @typedef {import('../../../../apps/desktop/src/shared/openpet-contracts.ts').PluginSetupRunResultViewState} PluginSetupRunResultViewState
 * @typedef {import('../../../../apps/desktop/src/shared/openpet-contracts.ts').PluginSetupRuntimeViewState} PluginSetupRuntimeViewState
 * @typedef {import('../../../../apps/desktop/src/shared/openpet-contracts.ts').PluginSignatureStatusViewState} PluginSignatureStatusViewState
 * @typedef {import('../../../../apps/desktop/src/shared/openpet-contracts.ts').PluginStorageViewState} PluginStorageViewState
 * @typedef {import('../../../../apps/desktop/src/shared/openpet-contracts.ts').PluginViewState} PluginViewState
 * @typedef {import('../../../../apps/desktop/src/shared/openpet-contracts.ts').ServiceLogEntry} ServiceLogEntry
 * @typedef {import('../../../../apps/desktop/src/shared/openpet-contracts.ts').ServiceStatusViewState} ServiceStatusViewState
 * @typedef {import('../../../../apps/desktop/src/shared/openpet-contracts.ts').UpdateAssetViewState} UpdateAssetViewState
 * @typedef {import('../../../../apps/desktop/src/shared/openpet-contracts.ts').UpdateCheckViewState} UpdateCheckViewState
 */

const {
  createRuntimeView: buildPluginRuntimeView,
  createSetupRuntimeView: buildPluginSetupRuntimeView
} = require('../plugin-service-state.cjs')
const { sanitizePluginCommandText } = require('../plugin-runtime-safety.cjs')
const {
  DEFAULT_LOOPBACK_HOST,
  createJsonObjectView,
  createJsonValueView,
  toJsonValueArray,
  toNonNegativeInteger,
  toRecord
} = require('./common.cjs')

const PLUGIN_PROFILES = new Set(['runtime', 'creator-tools', 'hybrid'])
const PLUGIN_CONFIG_FIELD_TYPES = new Set(['string', 'number', 'boolean'])
const PLUGIN_SERVICE_HEALTH_STATUSES = new Set(['not-configured', 'unknown', 'checking', 'healthy', 'unhealthy'])

const sanitizePluginServiceHealthDetailLabel = (value = '') => sanitizePluginCommandText(value, {
  maxLength: 80,
  redactStandaloneTokenWords: false
})

const sanitizePluginServiceHealthDetailValue = (value = '') => sanitizePluginCommandText(value, { maxLength: 120 })

/**
 * @param {unknown} value
 * @returns {number}
 */
const toPort = (value) => {
  const port = Number(value ?? 0)
  return Number.isFinite(port) ? port : 0
}

/**
 * @param {Partial<ServiceLogEntry> | undefined} entry
 * @returns {ServiceLogEntry}
 */
const createServiceLogEntryView = (entry = {}) => {
  const statusCode = Number(entry.statusCode)
  const rawStatusCode = entry.statusCode
  const timestamp = typeof entry.timestamp === 'string' ? entry.timestamp : ''
  const method = typeof entry.method === 'string' ? entry.method : ''
  const path = typeof entry.path === 'string' ? entry.path : ''
  return {
    id: typeof entry.id === 'string' && entry.id ? entry.id : `${timestamp}-${method}-${path}-${rawStatusCode ?? ''}`,
    timestamp,
    method,
    path,
    statusCode: Number.isFinite(statusCode) ? Math.max(0, Math.round(statusCode)) : 0,
    authorized: Boolean(entry.authorized),
    remoteAddress: typeof entry.remoteAddress === 'string' ? entry.remoteAddress : '',
    error: typeof entry.error === 'string' ? entry.error : ''
  }
}

/**
 * @param {Partial<LocalHttpConfigViewState> | undefined} config
 * @returns {LocalHttpConfigViewState}
 */
const createLocalHttpConfigView = (config = {}) => ({
  enabled: Boolean(config.enabled),
  host: typeof config.host === 'string' && config.host ? config.host : DEFAULT_LOOPBACK_HOST,
  port: toPort(config.port),
  token: typeof config.token === 'string' ? config.token : '',
  logs: Array.isArray(config.logs)
    ? /** @type {ServiceLogEntry[]} */ (
      config.logs
        .filter((entry) => entry && typeof entry.path === 'string')
        .map((entry) => createServiceLogEntryView(entry || {}))
    )
    : /** @type {ServiceLogEntry[]} */ ([]),
  backendMode: config.backendMode === 'remote' ? 'remote' : 'local',
  sshAlias: typeof config.sshAlias === 'string' && config.sshAlias.trim() !== 'gz-cvm'
    ? config.sshAlias.trim()
    : '',
  backendPort: toPort(config.backendPort || 48330),
  ...(Object.hasOwn(config, 'hasRemoteSessionSecret') ? { hasRemoteSessionSecret: Boolean(config.hasRemoteSessionSecret) } : {})
})

/**
 * @param {Partial<LocalHttpRuntimeViewState> | undefined} runtime
 * @returns {LocalHttpRuntimeViewState}
 */
const createLocalHttpRuntimeView = (runtime = {}) => ({
  enabled: Boolean(runtime.enabled),
  host: typeof runtime.host === 'string' && runtime.host ? runtime.host : DEFAULT_LOOPBACK_HOST,
  port: toPort(runtime.port),
  ...(typeof runtime.backendConnectionStatus === 'string' && ['starting', 'ready', 'degraded', 'stopped'].includes(runtime.backendConnectionStatus)
    ? { backendConnectionStatus: runtime.backendConnectionStatus }
    : {}),
  mcp: {
    activeSessions: toPort(runtime.mcp?.activeSessions),
    sessionTtlMs: toPort(runtime.mcp?.sessionTtlMs)
  }
})

/**
 * @param {Partial<LocalHttpConfigViewState> | undefined} config
 * @param {Partial<LocalHttpRuntimeViewState> | undefined} runtime
 * @returns {ServiceStatusViewState}
 */
const createServiceStatusView = (config, runtime) => ({
  config: createLocalHttpConfigView(config),
  runtime: createLocalHttpRuntimeView(runtime)
})

/**
 * @param {unknown} blocklist
 * @returns {BlocklistState}
 */
const createBlocklistStateView = (blocklist = {}) => {
  const input = toRecord(blocklist)
  return {
    pluginIds: Array.isArray(input.pluginIds) ? input.pluginIds.filter((item) => typeof item === 'string' && item) : [],
    packIds: Array.isArray(input.packIds) ? input.packIds.filter((item) => typeof item === 'string' && item) : [],
    sha256: Array.isArray(input.sha256) ? input.sha256.filter((item) => typeof item === 'string' && item) : []
  }
}

/**
 * @param {unknown} review
 * @returns {CatalogReviewState | undefined}
 */
const createCatalogReviewStateView = (review) => {
  if (!review || typeof review !== 'object' || Array.isArray(review)) return undefined
  const input = toRecord(review)
  return {
    blocked: Boolean(input.blocked),
    reasons: Array.isArray(input.reasons) ? input.reasons.filter((item) => typeof item === 'string' && item) : []
  }
}

/**
 * @param {unknown} plugin
 * @returns {CatalogPluginEntry}
 */
const createCatalogPluginEntryView = (plugin = {}) => {
  const input = toRecord(plugin)
  const blockStatus = createCatalogReviewStateView(input.blockStatus)
  return {
    id: typeof input.id === 'string' ? input.id : '',
    name: typeof input.name === 'string' ? input.name : '',
    version: typeof input.version === 'string' ? input.version : '',
    ...(typeof input.author === 'string' ? { author: input.author } : {}),
    ...(typeof input.description === 'string' ? { description: input.description } : {}),
    ...(typeof input.openpetApiVersion === 'string' ? { openpetApiVersion: input.openpetApiVersion } : {}),
    ...(Array.isArray(input.permissions)
      ? { permissions: input.permissions.filter((item) => typeof item === 'string' && item) }
      : {}),
    ...(input.downloadable !== undefined ? { downloadable: Boolean(input.downloadable) } : {}),
    ...(input.installed !== undefined ? { installed: Boolean(input.installed) } : {}),
    ...(typeof input.installedVersion === 'string' ? { installedVersion: input.installedVersion } : {}),
    ...(input.updateAvailable !== undefined ? { updateAvailable: Boolean(input.updateAvailable) } : {}),
    ...(typeof input.sha256 === 'string' ? { sha256: input.sha256 } : {}),
    ...(typeof input.reportUrl === 'string' ? { reportUrl: input.reportUrl } : {}),
    ...(blockStatus ? { blockStatus } : {})
  }
}

/**
 * @param {unknown} petPack
 * @returns {CatalogPetPackEntry}
 */
const createCatalogPetPackEntryView = (petPack = {}) => {
  const input = toRecord(petPack)
  const blockStatus = createCatalogReviewStateView(input.blockStatus)
  return {
    id: typeof input.id === 'string' ? input.id : '',
    displayName: typeof input.displayName === 'string' ? input.displayName : '',
    version: typeof input.version === 'string' ? input.version : '',
    ...(typeof input.author === 'string' ? { author: input.author } : {}),
    ...(typeof input.description === 'string' ? { description: input.description } : {}),
    ...(typeof input.previewImage === 'string' ? { previewImage: input.previewImage } : {}),
    ...(input.actionCount !== undefined ? { actionCount: toNonNegativeInteger(input.actionCount) } : {}),
    ...(input.downloadable !== undefined ? { downloadable: Boolean(input.downloadable) } : {}),
    ...(input.installed !== undefined ? { installed: Boolean(input.installed) } : {}),
    ...(typeof input.installedVersion === 'string' ? { installedVersion: input.installedVersion } : {}),
    ...(input.updateAvailable !== undefined ? { updateAvailable: Boolean(input.updateAvailable) } : {}),
    ...(typeof input.sha256 === 'string' ? { sha256: input.sha256 } : {}),
    ...(typeof input.reportUrl === 'string' ? { reportUrl: input.reportUrl } : {}),
    ...(blockStatus ? { blockStatus } : {})
  }
}

/**
 * @param {unknown} catalog
 * @returns {CatalogState}
 */
const createCatalogView = (catalog = {}) => {
  const input = toRecord(catalog)
  return {
    schemaVersion: toNonNegativeInteger(input.schemaVersion) || 1,
    updatedAt: typeof input.updatedAt === 'string' ? input.updatedAt : '',
    feedbackUrl: typeof input.feedbackUrl === 'string' ? input.feedbackUrl : '',
    localBlocklist: createBlocklistStateView(input.localBlocklist),
    catalogBlocklist: createBlocklistStateView(input.catalogBlocklist),
    blocklist: createBlocklistStateView(input.blocklist),
    plugins: Array.isArray(input.plugins) ? input.plugins.map((plugin) => createCatalogPluginEntryView(plugin)) : [],
    petPacks: Array.isArray(input.petPacks) ? input.petPacks.map((petPack) => createCatalogPetPackEntryView(petPack)) : []
  }
}

/**
 * @param {CatalogState} catalog
 * @param {BlocklistState} blocklist
 * @returns {CatalogBlocklistResult}
 */
const createCatalogBlocklistResult = (catalog, blocklist) => ({
  catalog: createCatalogView(catalog),
  blocklist: createBlocklistStateView(blocklist)
})

/**
 * @param {unknown} field
 * @returns {PluginConfigFieldViewState | null}
 */
const createPluginConfigFieldView = (field) => {
  const input = toRecord(field)
  if (typeof input.key !== 'string' || !input.key) return null
  return {
    key: input.key,
    ...(typeof input.title === 'string' ? { title: input.title } : {}),
    ...(typeof input.description === 'string' ? { description: input.description } : {}),
    ...(typeof input.type === 'string' && PLUGIN_CONFIG_FIELD_TYPES.has(input.type)
      ? { type: /** @type {'string' | 'number' | 'boolean'} */ (input.type) }
      : {}),
    ...(Array.isArray(input.enum) ? { enum: toJsonValueArray(input.enum) } : {}),
    ...(input.required !== undefined ? { required: Boolean(input.required) } : {})
  }
}

/**
 * @param {PluginConfigFieldViewState | null} field
 * @returns {field is PluginConfigFieldViewState}
 */
const isPluginConfigFieldView = (field) => Boolean(field)

/**
 * @param {unknown} schema
 * @returns {PluginConfigSchemaViewState}
 */
const createPluginConfigSchemaView = (schema = {}) => {
  const input = toRecord(schema)
  return {
    ...(typeof input.title === 'string' ? { title: input.title } : {}),
    ...(typeof input.description === 'string' ? { description: input.description } : {}),
    properties: Array.isArray(input.properties)
      ? input.properties
        .map((field) => createPluginConfigFieldView(field))
        .filter(isPluginConfigFieldView)
      : []
  }
}

/**
 * @param {unknown} command
 * @returns {PluginCommandViewState | null}
 */
const createPluginCommandView = (command) => {
  const input = toRecord(command)
  if (typeof input.id !== 'string' || !input.id) return null
  return {
    id: input.id,
    title: typeof input.title === 'string' ? input.title : ''
  }
}

/**
 * @param {PluginCommandViewState | null} command
 * @returns {command is PluginCommandViewState}
 */
const isPluginCommandView = (command) => Boolean(command)

/**
 * @param {unknown} command
 * @returns {PluginCommandEntryViewState | null}
 */
const createPluginCommandEntryView = (command) => {
  const base = createPluginCommandView(command)
  if (!base) return null
  const input = toRecord(command)
  return {
    ...base,
    command: typeof input.command === 'string' ? input.command : '',
    cwd: typeof input.cwd === 'string' ? input.cwd : '',
    ...(input.timeoutMs !== undefined ? { timeoutMs: toNonNegativeInteger(input.timeoutMs) } : {})
  }
}

/**
 * @param {PluginCommandEntryViewState | null} command
 * @returns {command is PluginCommandEntryViewState}
 */
const isPluginCommandEntryView = (command) => Boolean(command)

/**
 * @param {unknown} runtime
 * @returns {PluginSetupRuntimeViewState}
 */
const createPluginSetupRuntimeView = (runtime = {}) => {
  return buildPluginSetupRuntimeView(toRecord(runtime))
}

/**
 * @param {unknown} setup
 * @returns {PluginSetupEntryViewState | null}
 */
const createPluginSetupEntryView = (setup) => {
  const input = toRecord(setup)
  if (typeof input.id !== 'string' || !input.id) return null
  return {
    id: input.id,
    title: typeof input.title === 'string' ? input.title : '',
    command: typeof input.command === 'string' ? input.command : '',
    cwd: typeof input.cwd === 'string' ? input.cwd : '',
    ...(input.runtime !== undefined ? { runtime: createPluginSetupRuntimeView(input.runtime) } : {})
  }
}

/**
 * @param {PluginSetupEntryViewState | null} setup
 * @returns {setup is PluginSetupEntryViewState}
 */
const isPluginSetupEntryView = (setup) => Boolean(setup)

/**
 * @param {unknown} health
 * @param {{ defaultStatus?: PluginServiceHealthStatus }} [options]
 * @returns {PluginServiceHealthViewState}
 */
const createPluginServiceHealthView = (health = {}, options = {}) => {
  const input = toRecord(health)
  const defaultStatus = options.defaultStatus || 'not-configured'
  const details = Array.isArray(input.details)
    ? input.details
      .map(toRecord)
      .filter((detail) => typeof detail.label === 'string' && typeof detail.value === 'string')
      .map((detail) => ({
        label: sanitizePluginServiceHealthDetailLabel(detail.label),
        value: sanitizePluginServiceHealthDetailValue(detail.value)
      }))
      .filter((detail) => detail.label && detail.value)
      .slice(0, 8)
    : []
  /** @type {PluginServiceHealthViewState} */
  const view = {
    status: typeof input.status === 'string' && PLUGIN_SERVICE_HEALTH_STATUSES.has(input.status)
      ? /** @type {PluginServiceHealthStatus} */ (input.status)
      : defaultStatus,
    checkedAt: typeof input.checkedAt === 'string' ? input.checkedAt : '',
    url: typeof input.url === 'string' ? input.url : '',
    statusCode: Number.isFinite(Number(input.statusCode)) ? Number(input.statusCode) : null,
    message: typeof input.message === 'string' ? input.message : ''
  }
  if (details.length) view.details = details
  return view
}

/**
 * @param {unknown} policy
 * @returns {PluginServiceHealthPolicyViewState}
 */
const createPluginServiceHealthPolicyView = (policy = {}) => {
  const input = toRecord(policy)
  return {
    enabled: Boolean(input.enabled),
    intervalMs: toNonNegativeInteger(input.intervalMs)
  }
}

/**
 * @param {unknown} runtime
 * @returns {PluginServiceRuntimeViewState}
 */
const createPluginServiceRuntimeView = (runtime = {}) => {
  return buildPluginRuntimeView(toRecord(runtime), {}, createPluginServiceHealthView)
}

/**
 * @param {unknown} health
 * @returns {{ type: string, url?: string } | null | undefined}
 */
const createPluginServiceConfigHealthView = (health) => {
  if (health === null) return null
  const input = toRecord(health)
  if (typeof input.type !== 'string' || !input.type) return undefined
  return {
    type: input.type,
    ...(typeof input.url === 'string' ? { url: input.url } : {})
  }
}

/**
 * @param {unknown} platforms
 * @returns {Record<string, { command: string, cwd: string }> | undefined}
 */
const createPluginServicePlatformsView = (platforms) => {
  const input = toRecord(platforms)
  const entries = Object.entries(input).filter(([, value]) => {
    const declaration = toRecord(value)
    return typeof declaration.command === 'string' && typeof declaration.cwd === 'string'
  }).map(([platform, value]) => {
    const declaration = toRecord(value)
    return [platform, { command: declaration.command, cwd: declaration.cwd }]
  })
  return entries.length ? Object.fromEntries(entries) : undefined
}

/**
 * @param {unknown} service
 * @returns {PluginServiceEntryViewState | null}
 */
const createPluginServiceEntryView = (service) => {
  const input = toRecord(service)
  if (typeof input.id !== 'string' || !input.id) return null
  const platforms = createPluginServicePlatformsView(input.platforms)
  const health = createPluginServiceConfigHealthView(input.health)
  return {
    id: input.id,
    title: typeof input.title === 'string' ? input.title : '',
    command: typeof input.command === 'string' ? input.command : '',
    cwd: typeof input.cwd === 'string' ? input.cwd : '',
    ...(platforms ? { platforms } : {}),
    ...(input.health === null ? { health: null } : (health ? { health } : {})),
    ...(input.healthPolicy !== undefined ? { healthPolicy: createPluginServiceHealthPolicyView(input.healthPolicy) } : {}),
    ...(input.runtime !== undefined ? { runtime: createPluginServiceRuntimeView(input.runtime) } : {})
  }
}

/**
 * @param {PluginServiceEntryViewState | null} service
 * @returns {service is PluginServiceEntryViewState}
 */
const isPluginServiceEntryView = (service) => Boolean(service)

/**
 * @param {unknown} dashboard
 * @returns {PluginDashboardEntryViewState | null}
 */
const createPluginDashboardEntryView = (dashboard) => {
  const input = toRecord(dashboard)
  if (typeof input.id !== 'string' || !input.id) return null
  return {
    id: input.id,
    title: typeof input.title === 'string' ? input.title : '',
    url: typeof input.url === 'string' ? input.url : ''
  }
}

/**
 * @param {PluginDashboardEntryViewState | null} dashboard
 * @returns {dashboard is PluginDashboardEntryViewState}
 */
const isPluginDashboardEntryView = (dashboard) => Boolean(dashboard)

/**
 * @param {unknown} storage
 * @returns {PluginStorageViewState}
 */
const createPluginStorageView = (storage = {}) => {
  const input = toRecord(storage)
  return {
    keyCount: toNonNegativeInteger(input.keyCount),
    byteSize: toNonNegativeInteger(input.byteSize),
    ...(input.valid !== undefined ? { valid: Boolean(input.valid) } : {})
  }
}

/**
 * @param {unknown} signatureStatus
 * @returns {PluginSignatureStatusViewState}
 */
const createPluginSignatureStatusView = (signatureStatus = {}) => {
  const input = toRecord(signatureStatus)
  const label = typeof input.label === 'string' && input.label ? input.label : 'Signature unknown'
  return {
    status: typeof input.status === 'string' ? input.status : '',
    label,
    signer: typeof input.signer === 'string' ? input.signer : '',
    algorithm: typeof input.algorithm === 'string' ? input.algorithm : '',
    verified: Boolean(input.verified),
    errors: Array.isArray(input.errors) ? input.errors.filter((error) => typeof error === 'string' && error) : []
  }
}

/**
 * @param {unknown} blockStatus
 * @returns {CatalogReviewState | undefined}
 */
const createPluginBlockStatusView = (blockStatus) => {
  if (!blockStatus || typeof blockStatus !== 'object' || Array.isArray(blockStatus)) return undefined
  const input = /** @type {Record<string, any>} */ (blockStatus)
  return {
    blocked: Boolean(input.blocked),
    reasons: Array.isArray(input.reasons) ? input.reasons.filter((reason) => typeof reason === 'string') : []
  }
}

/**
 * @param {unknown} plugin
 * @returns {PluginViewState}
 */
const createPluginViewState = (plugin = {}) => {
  const input = toRecord(plugin)
  const blockStatus = createPluginBlockStatusView(input.blockStatus)
  return {
    id: typeof input.id === 'string' ? input.id : '',
    name: typeof input.name === 'string' ? input.name : '',
    version: typeof input.version === 'string' ? input.version : '',
    ...(typeof input.profile === 'string' && PLUGIN_PROFILES.has(input.profile)
      ? { profile: /** @type {'runtime' | 'creator-tools' | 'hybrid'} */ (input.profile) }
      : {}),
    source: typeof input.source === 'string' ? input.source : '',
    enabled: Boolean(input.enabled),
    runnable: Boolean(input.runnable),
    ...(input.requiresNativeExecution !== undefined ? { requiresNativeExecution: Boolean(input.requiresNativeExecution) } : {}),
    ...(input.nativeExecutionApproved !== undefined ? { nativeExecutionApproved: Boolean(input.nativeExecutionApproved) } : {}),
    permissions: Array.isArray(input.permissions) ? input.permissions.filter((permission) => typeof permission === 'string') : [],
    commands: Array.isArray(input.commands)
      ? input.commands
        .map(createPluginCommandView)
        .filter(isPluginCommandView)
      : [],
    entries: {
      setup: Array.isArray(input.entries?.setup)
        ? input.entries.setup
          .map(createPluginSetupEntryView)
          .filter(isPluginSetupEntryView)
        : [],
      commands: Array.isArray(input.entries?.commands)
        ? input.entries.commands
          .map(createPluginCommandEntryView)
          .filter(isPluginCommandEntryView)
        : [],
      services: Array.isArray(input.entries?.services)
        ? input.entries.services
          .map(createPluginServiceEntryView)
          .filter(isPluginServiceEntryView)
        : [],
      dashboards: Array.isArray(input.entries?.dashboards)
        ? input.entries.dashboards
          .map(createPluginDashboardEntryView)
          .filter(isPluginDashboardEntryView)
        : []
    },
    configSchema: createPluginConfigSchemaView(input.configSchema),
    config: createJsonObjectView(input.config),
    storage: createPluginStorageView(input.storage),
    signatureStatus: createPluginSignatureStatusView(input.signatureStatus),
    ...(blockStatus !== undefined ? { blockStatus } : {})
  }
}

/**
 * @param {unknown} plugins
 * @returns {PluginViewState[]}
 */
const createPluginListView = (plugins) => (
  Array.isArray(plugins) ? plugins.map((plugin) => createPluginViewState(plugin)) : []
)

/**
 * @param {Partial<PluginMutationResult>} result
 * @param {unknown[]} plugins
 * @returns {PluginMutationResult}
 */
const createPluginMutationResult = (result, plugins) => ({
  ok: Boolean(result.ok),
  ...(result.pluginId !== undefined ? { pluginId: result.pluginId } : {}),
  ...(result.installMode !== undefined ? { installMode: result.installMode } : {}),
  ...(result.disabled !== undefined ? { disabled: Boolean(result.disabled) } : {}),
  ...(result.storageRemoved !== undefined ? { storageRemoved: Boolean(result.storageRemoved) } : {}),
  plugins: createPluginListView(plugins)
})

/**
 * @param {Partial<PluginCommandRunResultViewState>} result
 * @returns {PluginCommandRunResultViewState}
 */
const createPluginCommandRunResult = (result = {}) => ({
  ok: Boolean(result.ok),
  ...(result.pluginId !== undefined ? { pluginId: typeof result.pluginId === 'string' ? result.pluginId : '' } : {}),
  ...(result.commandId !== undefined ? { commandId: typeof result.commandId === 'string' ? result.commandId : '' } : {}),
  ...(result.exitCode !== undefined ? { exitCode: Number.isFinite(Number(result.exitCode)) ? Number(result.exitCode) : null } : {}),
  ...(result.stdout !== undefined ? { stdout: typeof result.stdout === 'string' ? result.stdout : '' } : {}),
  ...(result.stderr !== undefined ? { stderr: typeof result.stderr === 'string' ? result.stderr : '' } : {}),
  ...(() => {
    const normalizedResult = createJsonValueView(result.result)
    return result.result !== undefined && normalizedResult !== undefined ? { result: normalizedResult } : {}
  })()
})

/**
 * @param {Partial<PluginSetupRunResultViewState>} result
 * @returns {PluginSetupRunResultViewState}
 */
const createPluginSetupRunResult = (result = {}) => ({
  ok: Boolean(result.ok),
  pluginId: typeof result.pluginId === 'string' ? result.pluginId : '',
  setupId: typeof result.setupId === 'string' ? result.setupId : '',
  runtime: createPluginSetupRuntimeView(result.runtime)
})

/**
 * @param {Partial<PluginServiceControlResult>} result
 * @returns {PluginServiceControlResult}
 */
const createPluginServiceControlResult = (result = {}) => ({
  ok: Boolean(result.ok),
  pluginId: typeof result.pluginId === 'string' ? result.pluginId : '',
  serviceId: typeof result.serviceId === 'string' ? result.serviceId : '',
  runtime: createPluginServiceRuntimeView(result.runtime)
})

/**
 * @param {Partial<PluginServiceHealthCheckResult>} result
 * @returns {PluginServiceHealthCheckResult}
 */
const createPluginServiceHealthCheckResult = (result = {}) => ({
  ok: Boolean(result.ok),
  pluginId: typeof result.pluginId === 'string' ? result.pluginId : '',
  serviceId: typeof result.serviceId === 'string' ? result.serviceId : '',
  health: createPluginServiceHealthView(result.health, { defaultStatus: 'unknown' }),
  runtime: createPluginServiceRuntimeView(result.runtime)
})

/**
 * @param {Partial<AboutUpdateInfo> | undefined} update
 * @returns {AboutUpdateInfo}
 */
const createAboutUpdateInfo = (update = {}) => ({
  configured: Boolean(update.configured),
  provider: typeof update.provider === 'string' ? update.provider : '',
  ...(typeof update.owner === 'string' ? { owner: update.owner } : {}),
  ...(typeof update.repo === 'string' ? { repo: update.repo } : {}),
  channel: typeof update.channel === 'string' ? update.channel : '',
  url: typeof update.url === 'string' ? update.url : ''
})

/**
 * @param {Partial<AboutInfoViewState> | undefined} info
 * @returns {AboutInfoViewState}
 */
const createAboutInfoView = (info = {}) => ({
  name: typeof info.name === 'string' && info.name ? info.name : 'openpet',
  productName: typeof info.productName === 'string' && info.productName ? info.productName : 'OpenPet',
  version: typeof info.version === 'string' && info.version ? info.version : '0.0.0',
  packaged: Boolean(info.packaged),
  platform: typeof info.platform === 'string' ? info.platform : '',
  arch: typeof info.arch === 'string' ? info.arch : '',
  update: createAboutUpdateInfo(info.update)
})

/**
 * @param {Partial<UpdateAssetViewState> | undefined} asset
 * @returns {UpdateAssetViewState}
 */
const createUpdateAssetView = (asset = {}) => ({
  name: typeof asset.name === 'string' ? asset.name : '',
  url: typeof asset.url === 'string' ? asset.url : '',
  size: Number.isFinite(Number(asset.size)) ? Math.max(0, Math.round(Number(asset.size))) : 0,
  contentType: typeof asset.contentType === 'string' ? asset.contentType : ''
})

/**
 * @param {Partial<UpdateCheckViewState> | undefined} result
 * @returns {UpdateCheckViewState}
 */
const createUpdateCheckView = (result = {}) => ({
  status: typeof result.status === 'string' && result.status ? result.status : 'idle',
  configured: Boolean(result.configured),
  currentVersion: typeof result.currentVersion === 'string' ? result.currentVersion : '',
  latestVersion: typeof result.latestVersion === 'string' ? result.latestVersion : '',
  updateAvailable: Boolean(result.updateAvailable),
  prerelease: Boolean(result.prerelease),
  releaseUrl: typeof result.releaseUrl === 'string' ? result.releaseUrl : '',
  assets: Array.isArray(result.assets)
    ? /** @type {UpdateAssetViewState[]} */ (result.assets.map((asset) => createUpdateAssetView(asset || {})))
    : [],
  checkedAt: typeof result.checkedAt === 'string' ? result.checkedAt : '',
  message: typeof result.message === 'string' ? result.message : ''
})

module.exports = {
  createAboutInfoView,
  createAboutUpdateInfo,
  createCatalogBlocklistResult,
  createCatalogView,
  createLocalHttpConfigView,
  createLocalHttpRuntimeView,
  createPluginCommandRunResult,
  createPluginListView,
  createPluginMutationResult,
  createPluginServiceControlResult,
  createPluginServiceHealthCheckResult,
  createPluginSetupRunResult,
  createPluginViewState,
  createServiceStatusView,
  createUpdateCheckView
}
