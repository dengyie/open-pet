// Shared Creator identifiers and small value normalization helpers.


const CREATOR_STUDIO_PLUGIN_ID = 'openpet.creator-studio'

const CREATOR_STUDIO_SERVICE_ID = 'studio'

const CREATOR_STUDIO_DASHBOARD_ID = 'main'

const DEFAULT_CREATOR_STUDIO_COMMAND_ID = 'draft-task'

const LEGACY_CREATOR_STUDIO_COMMAND_ID = 'create-run'

const CREATOR_STUDIO_CONFIRM_COMMAND_ID = 'confirm-task'

const CREATOR_STUDIO_GENERATE_COMMAND_ID = 'run-step'

const CREATOR_STUDIO_ACCEPT_IDENTITY_COMMAND_ID = 'accept-identity'

const CREATOR_STUDIO_ACCEPT_ACTION_CANDIDATE_COMMAND_ID = 'accept-action-candidate'

const CREATOR_STUDIO_RETRY_ACTION_COMMAND_ID = 'retry-action'

const CREATOR_STUDIO_RETRY_IDENTITY_COMMAND_ID = 'retry-identity'

const EDITABLE_TARGET_TYPE = 'editable-action-host'

const EDITABLE_TARGET_ID = 'legacy-editable-host'

const EDITABLE_TARGET_NAME = 'Current Editable Character'

const SAFE_ID_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9:_-]*$/

const DEFAULT_PROVIDER_HEALTH_TIMEOUT_MS = 10000

const CREATOR_PROVIDER_HEALTH_CACHE_TTL_MS = 30000

const normalizeText = (value) => String(value || '').trim()

const createProviderHealthKey = (config = {}, revision = '') => JSON.stringify([
  normalizeText(config.provider),
  normalizeText(config.baseUrl).replace(/\/+$/, ''),
  normalizeText(config.model),
  normalizeText(config.apiKeyRef),
  normalizeText(config.organization),
  normalizeText(config.project),
  normalizeText(revision)
])

const withTimeout = async (promise, timeoutMs, message) => {
  const effectiveTimeoutMs = Math.max(1, Number(timeoutMs) || DEFAULT_PROVIDER_HEALTH_TIMEOUT_MS)
  let timeoutHandle = null
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => {
        timeoutHandle = setTimeout(() => {
          reject(new Error(message))
        }, effectiveTimeoutMs)
      })
    ])
  } finally {
    if (timeoutHandle) clearTimeout(timeoutHandle)
  }
}

const slugify = (value) => normalizeText(value)
  .toLowerCase()
  .replace(/[^a-z0-9]+/g, '-')
  .replace(/-{2,}/g, '-')
  .replace(/^-|-$/g, '')
  || 'pet'

const normalizeActionId = (value, fallback = 'custom-action') => {
  const slug = slugify(value || fallback)
  return SAFE_ID_PATTERN.test(slug) ? slug : fallback
}

const createUniqueTextList = (values) => {
  const seen = new Set()
  const items = []
  for (const value of Array.isArray(values) ? values : []) {
    const item = normalizeText(value)
    if (!item || seen.has(item)) continue
    seen.add(item)
    items.push(item)
  }
  return items
}

const isPlainObject = (value) => Boolean(value && typeof value === 'object' && !Array.isArray(value))

const OFFICIAL_PROGRESS_ACTION_IDS = [
  'idle',
  'running-right',
  'running-left',
  'waving',
  'jumping',
  'failed',
  'waiting',
  'running',
  'review'
]

const CREATOR_CREATION_MODES = new Set([
  'live2d-rig',
  'skeleton-spine',
  'video-sprite',
  'image-sprite'
])

const CREATOR_DECOMPOSE_BACKENDS = new Set([
  'hybrid-quality',
  'see-through-http',
  'api-multiscale',
  'psd-import',
  'fixture'
])

const RIG_CREATION_MODES = new Set(['live2d-rig', 'skeleton-spine'])
const LOCAL_RIG_DECOMPOSE_BACKENDS = new Set(['fixture', 'psd-import', 'see-through-http'])

module.exports = {
  DEFAULT_PROVIDER_HEALTH_TIMEOUT_MS,
  CREATOR_STUDIO_PLUGIN_ID,
  createProviderHealthKey,
  withTimeout,
  normalizeText,
  CREATOR_PROVIDER_HEALTH_CACHE_TTL_MS,
  EDITABLE_TARGET_TYPE,
  EDITABLE_TARGET_ID,
  DEFAULT_CREATOR_STUDIO_COMMAND_ID,
  LEGACY_CREATOR_STUDIO_COMMAND_ID,
  CREATOR_STUDIO_SERVICE_ID,
  CREATOR_STUDIO_CONFIRM_COMMAND_ID,
  CREATOR_STUDIO_GENERATE_COMMAND_ID,
  slugify,
  EDITABLE_TARGET_NAME,
  CREATOR_STUDIO_RETRY_ACTION_COMMAND_ID,
  CREATOR_STUDIO_RETRY_IDENTITY_COMMAND_ID,
  createUniqueTextList,
  SAFE_ID_PATTERN,
  CREATOR_STUDIO_ACCEPT_IDENTITY_COMMAND_ID,
  CREATOR_STUDIO_ACCEPT_ACTION_CANDIDATE_COMMAND_ID,
  isPlainObject,
  OFFICIAL_PROGRESS_ACTION_IDS,
  CREATOR_CREATION_MODES,
  CREATOR_DECOMPOSE_BACKENDS,
  RIG_CREATION_MODES,
  LOCAL_RIG_DECOMPOSE_BACKENDS,
  CREATOR_STUDIO_DASHBOARD_ID,
  normalizeActionId
}
