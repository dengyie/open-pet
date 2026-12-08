const { ACTIVE_PLUGIN_RUNTIME_STATUSES } = require('../plugin-runtime-status')

const SDK_REGISTERED_COMMANDS = Symbol('openpet.registeredCommands')
const PLUGIN_SERVICE_STOP_GRACE_PERIOD_MS = 1500
const PLUGIN_SETUP_TIMEOUT_MS = 120000
const DEFAULT_PLUGIN_LOG_FLUSH_DELAY_MS = 50
// Needs to cover a single runtime's stop grace period (1500ms SIGTERM->SIGKILL) plus flush headroom.
const PLUGIN_STOP_ALL_TIMEOUT_MS = 5000
const CREATOR_STUDIO_PLUGIN_ID = 'openpet.creator-studio'
const CREATOR_NATIVE_APPROVAL_REVOKED = {
  reason: 'Creator Studio native execution approval was revoked',
  code: 'CREATOR_NATIVE_APPROVAL_REVOKED',
  signal: 'SIGKILL'
}
const TRIGGER_PROPOSAL_TYPES = new Set(['manual', 'click', 'random', 'state', 'event', 'unbound'])
const ACTIVE_SERVICE_STATUSES = ACTIVE_PLUGIN_RUNTIME_STATUSES
const ACTIVE_SETUP_STATUSES = ACTIVE_PLUGIN_RUNTIME_STATUSES

const DEFAULT_AGENT_AWARENESS_AUTOSTART_INTERVAL_MS = 5000
const DEFAULT_AGENT_AWARENESS_SIGNAL_WINDOW_MS = 15 * 60 * 1000
const DEFAULT_AGENT_AWARENESS_SIGNAL_MAX_FILES = 24
const DEFAULT_AGENT_AWARENESS_SIGNAL_MAX_DEPTH = 5

const SERVICE_BRIDGE_ROUTE_PATTERN = /^\/plugins\/bridge\/([^/]+)\/([^/]+)\/([^/]+)(\/context|\/pet\/say|\/pet\/action|\/pet\/event|\/pet\/attention|\/ai\/chat|\/creator\/repair)$/
const SERVICE_BRIDGE_READ_ONLY_ROUTES = new Map([
  ['/context', 'context']
])
const SERVICE_BRIDGE_JSON_ROUTES = new Map([
  ['/pet/say', 'petSay'],
  ['/pet/action', 'petAction'],
  ['/pet/event', 'petEvent'],
  ['/pet/attention', 'petAttention'],
  ['/ai/chat', 'aiChat'],
  ['/creator/repair', 'creatorRepair']
])

/** Build a composite key identifying a plugin's service/setup/command runtime. */
const createPluginServiceKey = (pluginId, serviceId) => `${pluginId}:${serviceId}`

/** Parse a composite runtime key back into `{ pluginId, runtimeId }`. */
const parsePluginServiceKey = (key) => {
  const [pluginId = '', runtimeId = ''] = String(key || '').split(':')
  return { pluginId, runtimeId }
}

/** Check whether a value is a plain non-array object. */
const isRecord = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value)

module.exports = {
  SDK_REGISTERED_COMMANDS,
  PLUGIN_SERVICE_STOP_GRACE_PERIOD_MS,
  PLUGIN_SETUP_TIMEOUT_MS,
  DEFAULT_PLUGIN_LOG_FLUSH_DELAY_MS,
  PLUGIN_STOP_ALL_TIMEOUT_MS,
  CREATOR_STUDIO_PLUGIN_ID,
  CREATOR_NATIVE_APPROVAL_REVOKED,
  TRIGGER_PROPOSAL_TYPES,
  ACTIVE_SERVICE_STATUSES,
  ACTIVE_SETUP_STATUSES,
  DEFAULT_AGENT_AWARENESS_AUTOSTART_INTERVAL_MS,
  DEFAULT_AGENT_AWARENESS_SIGNAL_WINDOW_MS,
  DEFAULT_AGENT_AWARENESS_SIGNAL_MAX_FILES,
  DEFAULT_AGENT_AWARENESS_SIGNAL_MAX_DEPTH,
  SERVICE_BRIDGE_ROUTE_PATTERN,
  SERVICE_BRIDGE_READ_ONLY_ROUTES,
  SERVICE_BRIDGE_JSON_ROUTES,
  createPluginServiceKey,
  parsePluginServiceKey,
  isRecord
}
