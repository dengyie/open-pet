const { sanitizePluginCommandText } = require('./plugin-runtime-safety')

const IM_GATEWAY_PLUGIN_ID = 'openpet.im-gateway'
const IM_GATEWAY_SERVICE_ID = 'im-gateway'
const IM_GATEWAY_TELEGRAM_BOT_TOKEN_SECRET_ID = 'im.telegram.botToken'
const IM_GATEWAY_QQ_APP_ID_SECRET_ID = 'im.qq.appId'
const IM_GATEWAY_QQ_CLIENT_SECRET_SECRET_ID = 'im.qq.clientSecret'
const IM_GATEWAY_WECOM_CORP_SECRET_ID = 'im.wecom.corpSecret'
const IM_GATEWAY_WECOM_TOKEN_SECRET_ID = 'im.wecom.token'
const IM_GATEWAY_WECOM_ENCODING_AES_KEY_SECRET_ID = 'im.wecom.encodingAesKey'

const IM_GATEWAY_HEALTH_MESSAGES = new Map([
  ['missing-token', 'Telegram token missing'],
  ['telegram-polling-conflict', 'Telegram polling conflict'],
  ['telegram-polling-failed', 'Telegram polling failed'],
  ['telegram-update-state-failed', 'Telegram update state persistence failed'],
  ['telegram-handler-failed', 'Telegram message handler failed'],
  ['telegram-handler-overloaded', 'Telegram handler capacity exceeded'],
  ['allowlist-miss', 'Recent Telegram message blocked by allowlist'],
  ['qq-missing-credentials', 'QQ Official credentials missing'],
  ['qq-credentials-missing', 'QQ Official credentials missing'],
  ['qq-connection-failed', 'QQ Official connection failed'],
  ['qq-auth-failed', 'QQ Official authentication failed'],
  ['qq-request-timeout', 'QQ Official request timed out'],
  ['qq-websocket-error', 'QQ Official WebSocket error'],
  ['qq-transport-failed', 'QQ Official transport failed'],
  ['qq-handler-overloaded', 'QQ Official handler capacity exceeded'],
  ['qq-handler-failed', 'QQ Official message handler failed'],
  ['wecom-access-token-failed', 'WeCom access token failed'],
  ['access-token-failed', 'WeCom access token failed'],
  ['wecom-message-send-failed', 'WeCom message send failed'],
  ['message-send-failed', 'WeCom message send failed'],
  ['wecom-request-timeout', 'WeCom request timed out'],
  ['request-timeout', 'WeCom request timed out'],
  ['wecom-http-failed', 'WeCom HTTP request failed'],
  ['http-failed', 'WeCom HTTP request failed'],
  ['wecom-invalid-signature', 'WeCom callback signature invalid'],
  ['invalid-signature', 'WeCom callback signature invalid'],
  ['wecom-handler-failed', 'WeCom message handler failed'],
  ['handler-failed', 'WeCom message handler failed'],
  ['wecom-stop-timeout', 'WeCom adapter stop timed out'],
  ['stop-timeout', 'WeCom adapter stop timed out'],
  ['wecom-missing-credentials', 'WeCom credentials missing'],
  ['missing-credentials', 'WeCom credentials missing'],
  ['wecom-invalid-agent-id', 'WeCom Agent ID must be a positive integer'],
  ['invalid-agent-id', 'WeCom Agent ID must be a positive integer'],
  ['wecom-handler-overloaded', 'WeCom handler capacity exceeded'],
  ['handler-overloaded', 'WeCom handler capacity exceeded']
])

const IM_GATEWAY_SAFE_HEALTH_LOG_MESSAGES = new Set([
  ...IM_GATEWAY_HEALTH_MESSAGES.values(),
  'OK',
  'Health check timed out'
])

const IM_GATEWAY_OVERLOADED_CODES = new Set([
  'handler-overloaded',
  'qq-handler-overloaded',
  'wecom-handler-overloaded'
])

const IM_GATEWAY_ADAPTER_IDS = ['telegram', 'qq-official', 'wecom']
const IM_GATEWAY_UNAVAILABLE_STATUSES = new Set([
  'missing-token',
  'missing-credentials',
  'invalid-agent-id',
  'failed',
  'stopped'
])

const isRecord = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value)

const isImGatewayHealthTarget = ({ pluginId = '', serviceId = '' } = {}) => (
  pluginId === IM_GATEWAY_PLUGIN_ID &&
  serviceId === IM_GATEWAY_SERVICE_ID
)

const isImGatewayHealthBody = (body) => (
  isRecord(body) &&
  body.service === IM_GATEWAY_PLUGIN_ID &&
  isRecord(body.adapters)
)

const getImGatewayAdapterLabel = (id) => (
  id === 'wecom' ? 'WeCom' : id === 'qq-official' ? 'QQ Official' : 'Telegram'
)

const resolveImGatewayErrorMessage = (id, errorCode) => {
  if (id === 'qq-official') {
    if (errorCode === 'handler-overloaded') return IM_GATEWAY_HEALTH_MESSAGES.get('qq-handler-overloaded')
    if (errorCode === 'handler-failed') return IM_GATEWAY_HEALTH_MESSAGES.get('qq-handler-failed')
    if (errorCode === 'missing-credentials') return IM_GATEWAY_HEALTH_MESSAGES.get('qq-credentials-missing')
  }
  return IM_GATEWAY_HEALTH_MESSAGES.get(errorCode) || ''
}

const isImGatewayWarningOnlyState = (id, value) => {
  const status = String(value?.status || '').trim()
  const errorCode = String(value?.lastErrorCode || '').trim()
  const diagnosticCode = String(value?.lastDiagnosticCode || '').trim()
  if ((errorCode === 'telegram-handler-failed' || errorCode === 'telegram-handler-overloaded') && (status === 'connected' || status === 'running')) {
    return true
  }
  if ((id === 'wecom' || id === 'qq-official') && IM_GATEWAY_OVERLOADED_CODES.has(errorCode) && (status === 'connected' || status === 'running')) {
    return true
  }
  return !errorCode && diagnosticCode === 'allowlist-miss' && (status === 'connected' || status === 'running')
}

const getImGatewayAdapterPriority = (id, value) => {
  if (!value || value.enabled !== true || value.status === 'disabled') return 0
  const status = String(value.status || '').trim()
  const errorCode = String(value.lastErrorCode || '').trim()
  if (isImGatewayWarningOnlyState(id, value)) return 3
  if (errorCode || IM_GATEWAY_UNAVAILABLE_STATUSES.has(status)) return 4
  if (status === 'connected' || status === 'running') return 1
  return 2
}

/**
 * Summarize an IM Gateway HTTP health body into a bounded operator status object.
 * @param {unknown} body
 */
const summarizeImGatewayHealthBody = (body) => {
  if (!isImGatewayHealthBody(body)) return null
  const adapter = IM_GATEWAY_ADAPTER_IDS
    .map((id) => ({ id, value: isRecord(body.adapters?.[id]) ? body.adapters[id] : null }))
    .filter(({ value }) => value)
    .sort((left, right) => (
      getImGatewayAdapterPriority(right.id, right.value) - getImGatewayAdapterPriority(left.id, left.value)
      || Number(right.value.enabled === true) - Number(left.value.enabled === true)
    ))[0]
  if (!adapter) return null
  const { id, value: telegram } = adapter
  const adapterLabel = getImGatewayAdapterLabel(id)

  const enabled = telegram.enabled === true
  const status = String(telegram.status || '').trim()
  const errorCode = String(telegram.lastErrorCode || '').trim()
  const diagnosticCode = String(telegram.lastDiagnosticCode || '').trim()

  if (!enabled || status === 'disabled') {
    return { healthy: true, logLevel: 'info', message: `${adapterLabel} disabled` }
  }
  if (
    (errorCode === 'telegram-handler-failed' || errorCode === 'telegram-handler-overloaded') &&
    (status === 'connected' || status === 'running')
  ) {
    return {
      healthy: true,
      logLevel: 'warn',
      message: IM_GATEWAY_HEALTH_MESSAGES.get(errorCode)
    }
  }
  if ((id === 'wecom' || id === 'qq-official') && IM_GATEWAY_OVERLOADED_CODES.has(errorCode) && (status === 'connected' || status === 'running')) {
    return {
      healthy: true,
      logLevel: 'warn',
      message: id === 'qq-official'
        ? IM_GATEWAY_HEALTH_MESSAGES.get('qq-handler-overloaded')
        : IM_GATEWAY_HEALTH_MESSAGES.get('wecom-handler-overloaded')
    }
  }
  if (errorCode || IM_GATEWAY_UNAVAILABLE_STATUSES.has(status)) {
    return {
      healthy: false,
      logLevel: 'error',
      message: resolveImGatewayErrorMessage(id, errorCode) || `${adapterLabel} unavailable`
    }
  }
  if (diagnosticCode === 'allowlist-miss') {
    return {
      healthy: true,
      logLevel: 'warn',
      message: IM_GATEWAY_HEALTH_MESSAGES.get(diagnosticCode)
    }
  }
  if (status === 'connected' || status === 'running') {
    return { healthy: true, logLevel: 'info', message: `${adapterLabel} connected` }
  }
  return { healthy: false, logLevel: 'error', message: `${adapterLabel} unavailable` }
}

const formatImGatewayHealthLogDetail = (message = '') => {
  let detail = String(message || '').trim()
  if (!detail) return ''
  if (!IM_GATEWAY_SAFE_HEALTH_LOG_MESSAGES.has(detail) && !/^HTTP \d+$/.test(detail)) {
    detail = sanitizePluginCommandText(detail).trim()
  }
  return detail
}

const readImGatewaySecretState = (secretService) => ({
  hasTelegramBotToken: Boolean(secretService?.getSecretValue?.(IM_GATEWAY_TELEGRAM_BOT_TOKEN_SECRET_ID)),
  hasQqOfficialAppId: Boolean(secretService?.getSecretValue?.(IM_GATEWAY_QQ_APP_ID_SECRET_ID)),
  hasQqOfficialClientSecret: Boolean(secretService?.getSecretValue?.(IM_GATEWAY_QQ_CLIENT_SECRET_SECRET_ID)),
  hasQqOfficialCredentials: Boolean(
    secretService?.getSecretValue?.(IM_GATEWAY_QQ_APP_ID_SECRET_ID) &&
    secretService?.getSecretValue?.(IM_GATEWAY_QQ_CLIENT_SECRET_SECRET_ID)
  ),
  hasWecomCredentials: Boolean(
    secretService?.getSecretValue?.(IM_GATEWAY_WECOM_CORP_SECRET_ID) &&
    secretService?.getSecretValue?.(IM_GATEWAY_WECOM_TOKEN_SECRET_ID) &&
    secretService?.getSecretValue?.(IM_GATEWAY_WECOM_ENCODING_AES_KEY_SECRET_ID)
  )
})

const buildImGatewayServiceEnv = ({
  plugin,
  serviceId,
  secretService,
  getPluginConfig
}) => {
  if (plugin?.manifest?.id !== IM_GATEWAY_PLUGIN_ID || serviceId !== IM_GATEWAY_SERVICE_ID) return {}
  const pluginConfig = getPluginConfig(plugin.manifest.id, plugin.configSchema)
  const env = {
    OPENPET_IM_GATEWAY_CONFIG_JSON: JSON.stringify(pluginConfig)
  }
  const token = secretService?.getSecretValue?.(IM_GATEWAY_TELEGRAM_BOT_TOKEN_SECRET_ID)
  if (token) env.OPENPET_IM_TELEGRAM_BOT_TOKEN = token
  const qqAppId = secretService?.getSecretValue?.(IM_GATEWAY_QQ_APP_ID_SECRET_ID)
  const qqClientSecret = secretService?.getSecretValue?.(IM_GATEWAY_QQ_CLIENT_SECRET_SECRET_ID)
  if (qqAppId) env.OPENPET_IM_QQ_APP_ID = qqAppId
  if (qqClientSecret) env.OPENPET_IM_QQ_CLIENT_SECRET = qqClientSecret
  const corpSecret = secretService?.getSecretValue?.(IM_GATEWAY_WECOM_CORP_SECRET_ID)
  const callbackToken = secretService?.getSecretValue?.(IM_GATEWAY_WECOM_TOKEN_SECRET_ID)
  const encodingAesKey = secretService?.getSecretValue?.(IM_GATEWAY_WECOM_ENCODING_AES_KEY_SECRET_ID)
  if (pluginConfig.wecomCorpId) env.OPENPET_IM_WECOM_CORP_ID = pluginConfig.wecomCorpId
  if (corpSecret) env.OPENPET_IM_WECOM_CORP_SECRET = corpSecret
  if (callbackToken) env.OPENPET_IM_WECOM_TOKEN = callbackToken
  if (encodingAesKey) env.OPENPET_IM_WECOM_ENCODING_AES_KEY = encodingAesKey
  return env
}

const applySecretMutationWithRollback = (secretService, entries, mode) => {
  const previousEntries = entries.map((entry) => ({
    ...entry,
    previousValue: secretService.getSecretValue?.(entry.id) || ''
  }))
  try {
    for (const entry of previousEntries) {
      if (mode === 'delete') {
        secretService.deleteSecret?.(entry.id)
      } else {
        secretService.setSecret({ id: entry.id, value: entry.nextValue, label: entry.label })
      }
    }
  } catch (error) {
    try {
      for (const entry of previousEntries) {
        if (entry.previousValue) {
          secretService.setSecret({ id: entry.id, value: entry.previousValue, label: entry.label })
        } else if (mode === 'set') {
          secretService.deleteSecret?.(entry.id)
        }
      }
    } catch (_) {}
    throw error
  }
}

/**
 * Create stateful IM Gateway credential, runtime guard, and service env helpers.
 */
const createPluginImGatewaySupport = ({
  secretService,
  getPluginServiceRuntime,
  activeServiceStatuses,
  getPluginConfig,
  appendLog
}) => {
  const getImGatewaySecretState = () => readImGatewaySecretState(secretService)

  const assertImGatewayRuntimeMutationAllowed = (message) => {
    const runtime = getPluginServiceRuntime(IM_GATEWAY_PLUGIN_ID, IM_GATEWAY_SERVICE_ID)
    if (activeServiceStatuses.has(runtime?.status)) throw new Error(message)
  }

  const assertImGatewaySecretService = () => {
    if (!secretService) throw new Error('Secret service is not available')
  }

  const saveImGatewayTelegramBotToken = (token) => {
    assertImGatewaySecretService()
    assertImGatewayRuntimeMutationAllowed('Stop IM Gateway before changing Telegram credentials')
    const value = String(token || '').trim()
    if (!value) throw new Error('Telegram bot token is required')
    secretService.setSecret({
      id: IM_GATEWAY_TELEGRAM_BOT_TOKEN_SECRET_ID,
      value,
      label: 'Telegram Bot Token'
    })
    appendLog({ pluginId: IM_GATEWAY_PLUGIN_ID, level: 'info', message: 'IM Gateway Telegram token saved' })
    return getImGatewaySecretState()
  }

  const clearImGatewayTelegramBotToken = () => {
    assertImGatewaySecretService()
    assertImGatewayRuntimeMutationAllowed('Stop IM Gateway before changing Telegram credentials')
    secretService.deleteSecret?.(IM_GATEWAY_TELEGRAM_BOT_TOKEN_SECRET_ID)
    appendLog({ pluginId: IM_GATEWAY_PLUGIN_ID, level: 'info', message: 'IM Gateway Telegram token cleared' })
    return getImGatewaySecretState()
  }

  const saveImGatewayQqOfficialCredentials = ({ appId, clientSecret } = {}) => {
    assertImGatewaySecretService()
    assertImGatewayRuntimeMutationAllowed('Stop IM Gateway before changing QQ credentials')
    const normalizedAppId = String(appId || '').trim()
    const normalizedClientSecret = String(clientSecret || '').trim()
    if (!normalizedAppId || !normalizedClientSecret) throw new Error('QQ appId and clientSecret are required')
    applySecretMutationWithRollback(secretService, [
      { id: IM_GATEWAY_QQ_APP_ID_SECRET_ID, nextValue: normalizedAppId, label: 'QQ Official App ID' },
      { id: IM_GATEWAY_QQ_CLIENT_SECRET_SECRET_ID, nextValue: normalizedClientSecret, label: 'QQ Official Client Secret' }
    ], 'set')
    appendLog({ pluginId: IM_GATEWAY_PLUGIN_ID, level: 'info', message: 'IM Gateway QQ official credentials saved' })
    return getImGatewaySecretState()
  }

  const clearImGatewayQqOfficialCredentials = () => {
    assertImGatewaySecretService()
    assertImGatewayRuntimeMutationAllowed('Stop IM Gateway before changing QQ credentials')
    applySecretMutationWithRollback(secretService, [
      { id: IM_GATEWAY_QQ_APP_ID_SECRET_ID, label: 'QQ Official App ID' },
      { id: IM_GATEWAY_QQ_CLIENT_SECRET_SECRET_ID, label: 'QQ Official Client Secret' }
    ], 'delete')
    appendLog({ pluginId: IM_GATEWAY_PLUGIN_ID, level: 'info', message: 'IM Gateway QQ official credentials cleared' })
    return getImGatewaySecretState()
  }

  const saveImGatewayWecomCredentials = (credentials = {}) => {
    assertImGatewaySecretService()
    assertImGatewayRuntimeMutationAllowed('Stop IM Gateway before changing WeCom credentials')
    const corpSecret = String(credentials.corpSecret || '').trim()
    const token = String(credentials.token || '').trim()
    const encodingAesKey = String(credentials.encodingAesKey || '').trim()
    if (!corpSecret || !token || !encodingAesKey) throw new Error('WeCom credentials are required')
    applySecretMutationWithRollback(secretService, [
      { id: IM_GATEWAY_WECOM_CORP_SECRET_ID, nextValue: corpSecret, label: 'WeCom Corp Secret' },
      { id: IM_GATEWAY_WECOM_TOKEN_SECRET_ID, nextValue: token, label: 'WeCom Callback Token' },
      { id: IM_GATEWAY_WECOM_ENCODING_AES_KEY_SECRET_ID, nextValue: encodingAesKey, label: 'WeCom Encoding AES Key' }
    ], 'set')
    appendLog({ pluginId: IM_GATEWAY_PLUGIN_ID, level: 'info', message: 'IM Gateway WeCom credentials saved' })
    return getImGatewaySecretState()
  }

  const clearImGatewayWecomCredentials = () => {
    assertImGatewaySecretService()
    assertImGatewayRuntimeMutationAllowed('Stop IM Gateway before changing WeCom credentials')
    applySecretMutationWithRollback(secretService, [
      { id: IM_GATEWAY_WECOM_CORP_SECRET_ID, label: 'WeCom Corp Secret' },
      { id: IM_GATEWAY_WECOM_TOKEN_SECRET_ID, label: 'WeCom Callback Token' },
      { id: IM_GATEWAY_WECOM_ENCODING_AES_KEY_SECRET_ID, label: 'WeCom Encoding AES Key' }
    ], 'delete')
    appendLog({ pluginId: IM_GATEWAY_PLUGIN_ID, level: 'info', message: 'IM Gateway WeCom credentials cleared' })
    return getImGatewaySecretState()
  }

  const createImGatewayServiceEnv = (plugin, serviceId) => buildImGatewayServiceEnv({
    plugin,
    serviceId,
    secretService,
    getPluginConfig
  })

  return {
    getImGatewaySecretState,
    assertImGatewayRuntimeMutationAllowed,
    saveImGatewayTelegramBotToken,
    clearImGatewayTelegramBotToken,
    saveImGatewayQqOfficialCredentials,
    clearImGatewayQqOfficialCredentials,
    saveImGatewayWecomCredentials,
    clearImGatewayWecomCredentials,
    createImGatewayServiceEnv
  }
}

module.exports = {
  IM_GATEWAY_PLUGIN_ID,
  IM_GATEWAY_SERVICE_ID,
  IM_GATEWAY_TELEGRAM_BOT_TOKEN_SECRET_ID,
  IM_GATEWAY_QQ_APP_ID_SECRET_ID,
  IM_GATEWAY_QQ_CLIENT_SECRET_SECRET_ID,
  IM_GATEWAY_WECOM_CORP_SECRET_ID,
  IM_GATEWAY_WECOM_TOKEN_SECRET_ID,
  IM_GATEWAY_WECOM_ENCODING_AES_KEY_SECRET_ID,
  IM_GATEWAY_HEALTH_MESSAGES,
  IM_GATEWAY_SAFE_HEALTH_LOG_MESSAGES,
  IM_GATEWAY_OVERLOADED_CODES,
  isImGatewayHealthTarget,
  isImGatewayHealthBody,
  getImGatewayAdapterLabel,
  resolveImGatewayErrorMessage,
  isImGatewayWarningOnlyState,
  getImGatewayAdapterPriority,
  summarizeImGatewayHealthBody,
  formatImGatewayHealthLogDetail,
  readImGatewaySecretState,
  buildImGatewayServiceEnv,
  createPluginImGatewaySupport
}
