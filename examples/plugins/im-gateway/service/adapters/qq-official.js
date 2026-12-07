const { normalizeImMessage } = require('../core/normalize-message')

const DEFAULT_TOKEN_URL = 'https://bots.qq.com/app/getAppAccessToken'
const DEFAULT_GATEWAY_URL = 'wss://api.sgroup.qq.com/websocket'
const DEFAULT_API_BASE_URL = 'https://api.sgroup.qq.com'
const DEFAULT_INTENTS = (1 << 25) | (1 << 30)
const MAX_UPDATE_IDS = 512
const MAX_PENDING_HANDLERS = 128
const MAX_RECEIPT_LENGTH = 2000
const REQUEST_TIMEOUT_MS = 10000
const STOP_TIMEOUT_MS = 1000

const toText = (value) => {
  if (Buffer.isBuffer(value)) return value.toString('utf8')
  if (value instanceof ArrayBuffer) return Buffer.from(value).toString('utf8')
  if (ArrayBuffer.isView(value)) return Buffer.from(value.buffer, value.byteOffset, value.byteLength).toString('utf8')
  return String(value || '')
}

const boundedText = (value, maxLength = MAX_RECEIPT_LENGTH) => toText(value).trim().slice(0, maxLength)

const getSecret = (secrets, names) => {
  if (!secrets) return ''
  if (typeof secrets.get === 'function') {
    for (const name of names) {
      const value = secrets.get(name)
      if (value) return String(value)
    }
  }
  for (const name of names) {
    if (secrets[name]) return String(secrets[name])
  }
  return ''
}

const parseResponseBody = async (response) => {
  if (!response) return {}
  if (response.body && typeof response.body === 'object') return response.body
  if (typeof response.json === 'function') return response.json()
  if (typeof response.text === 'function') {
    const text = await response.text()
    try { return JSON.parse(text) } catch (_) { return {} }
  }
  return response
}

const requestJson = async (httpClient, url, options, timeoutMs = REQUEST_TIMEOUT_MS) => {
  if (!httpClient) throw new Error('QQ HTTP client unavailable')
  const request = typeof httpClient.request === 'function'
    ? httpClient.request.bind(httpClient)
    : typeof httpClient.fetch === 'function'
      ? httpClient.fetch.bind(httpClient)
      : typeof httpClient === 'function' ? httpClient : null
  if (!request) throw new Error('QQ HTTP client unavailable')
  let timer = null
  let timedOut = false
  const operation = Promise.resolve().then(() => request(url, options))
  const timeout = new Promise((resolve) => {
    timer = setTimeout(() => {
      timedOut = true
      resolve({ __timeout: true })
    }, timeoutMs)
    timer.unref?.()
  })
  const response = await Promise.race([operation, timeout])
  if (timer) clearTimeout(timer)
  if (timedOut || response?.__timeout) {
    operation.catch(() => {})
    const error = new Error('QQ HTTP request timed out')
    error.code = 'qq-request-timeout'
    throw error
  }
  const status = Number(response?.status)
  if (response?.ok === false || (Number.isFinite(status) && (status < 200 || status >= 300))) {
    const error = new Error('QQ HTTP request failed')
    error.code = 'qq-http-failed'
    if (Number.isFinite(status)) error.status = status
    throw error
  }
  return parseResponseBody(response)
}

const createFetchHttpClient = ({ fetchImpl = globalThis.fetch } = {}) => ({
  request: async (url, options = {}) => {
    if (typeof fetchImpl !== 'function') throw new Error('QQ HTTP client unavailable')
    const response = await fetchImpl(url, {
      ...options,
      body: options.body && typeof options.body === 'object' ? JSON.stringify(options.body) : options.body
    })
    return {
      ok: response.ok,
      status: response.status,
      headers: response.headers,
      json: typeof response.json === 'function' ? () => response.json() : undefined,
      text: () => response.text()
    }
  }
})

const createSocketListener = (socket, event, listener) => {
  if (typeof socket?.on === 'function') socket.on(event, listener)
  else if (socket) socket[`on${event}`] = listener
}

const sendSocketJson = (socket, value) => {
  if (typeof socket?.send !== 'function') return
  socket.send(JSON.stringify(value))
}

const classifyError = (error, fallback = 'qq-transport-failed') => {
  const code = String(error?.code || '')
  if (code === 'qq-request-timeout') return code
  if (code === 'qq-missing-credentials') return code
  if (code === 'qq-auth-failed') return code
  if (code === 'qq-connection-failed') return code
  return fallback
}

const createQqOfficialAdapter = ({
  adapterId = 'qq-official',
  config = {},
  secrets = {},
  bridge: _bridge,
  httpClient = createFetchHttpClient(),
  websocketFactory = (url) => new WebSocket(url),
  clock = {},
  now = clock.now || (() => new Date().toISOString()),
  nowMs = typeof clock.nowMs === 'function' ? clock.nowMs : (() => Date.now()),
  maxUpdateIds = MAX_UPDATE_IDS,
  requestTimeoutMs = REQUEST_TIMEOUT_MS,
  stopTimeoutMs = STOP_TIMEOUT_MS,
  reconnectBaseDelayMs = 1000,
  reconnectMaxDelayMs = 30000,
  maxReconnectAttempts = 10,
  logEvent = () => {}
} = {}) => {
  if (adapterId !== 'qq-official') throw new Error('Unsupported QQ adapter; official route only')

  let handler = null
  let socket = null
  let status = 'stopped'
  let lastErrorCode = ''
  let accessToken = ''
  let accessTokenExpiresAt = 0
  let accessTokenRefreshAt = 0
  let tokenRefreshPromise = null
  let heartbeatTimer = null
  let reconnectTimer = null
  let reconnectAttempt = 0
  let stopped = false
  let acceptingUpdates = false
  let duplicateUpdateCount = 0
  let droppedHandlerCount = 0
  let sequence = null
  const updateIds = new Set()
  const boundedMaxUpdateIds = Math.min(4096, Math.max(32, Math.floor(Number(maxUpdateIds) || MAX_UPDATE_IDS)))
  const boundedReconnectBaseDelayMs = Math.min(60000, Math.max(1, Math.floor(Number(reconnectBaseDelayMs) || 1000)))
  const boundedReconnectMaxDelayMs = Math.min(300000, Math.max(boundedReconnectBaseDelayMs, Math.floor(Number(reconnectMaxDelayMs) || 30000)))
  const boundedMaxReconnectAttempts = Math.min(100, Math.max(0, Number.isFinite(Number(maxReconnectAttempts)) ? Math.floor(Number(maxReconnectAttempts)) : 10))
  const appId = getSecret(secrets, ['appId', 'app_id', 'qqAppId'])
  const clientSecret = getSecret(secrets, ['clientSecret', 'client_secret', 'qqClientSecret'])
  const gatewayUrl = DEFAULT_GATEWAY_URL
  const apiBaseUrl = DEFAULT_API_BASE_URL
  const tokenUrl = DEFAULT_TOKEN_URL
  const intents = Number.isInteger(Number(config.qqIntents)) ? Number(config.qqIntents) : DEFAULT_INTENTS
  const handlerTasks = new Map()
  let handlerSequence = 0

  const emitError = (code, event = 'qq.transport.failed') => {
    lastErrorCode = code
    try { logEvent({ level: 'error', event, code }) } catch (_) {}
  }

  const clearHeartbeat = () => {
    if (!heartbeatTimer) return
    const clear = clock.clearTimeout || clearTimeout
    clear(heartbeatTimer)
    heartbeatTimer = null
  }

  const clearReconnect = () => {
    if (!reconnectTimer) return
    const clear = clock.clearTimeout || clearTimeout
    clear(reconnectTimer)
    reconnectTimer = null
  }

  const invalidateAccessToken = () => {
    accessToken = ''
    accessTokenExpiresAt = 0
    accessTokenRefreshAt = 0
  }

  const ensureAccessToken = async ({ forceRefresh = false } = {}) => {
    const currentMs = Number(nowMs()) || 0
    if (!forceRefresh && accessToken && currentMs < accessTokenRefreshAt) {
      return accessToken
    }
    if (tokenRefreshPromise && !forceRefresh) return tokenRefreshPromise
    const pendingRefresh = (async () => {
      const tokenResult = await requestJson(httpClient, tokenUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: { app_id: appId, client_secret: clientSecret }
      }, requestTimeoutMs)
      const nextToken = boundedText(tokenResult?.access_token || tokenResult?.accessToken, 512)
      if (!nextToken) {
        const error = new Error('QQ authentication failed')
        error.code = 'qq-auth-failed'
        throw error
      }
      const rawExpiresIn = Number(tokenResult?.expires_in ?? tokenResult?.expiresIn)
      const ttlMs = Number.isFinite(rawExpiresIn) && rawExpiresIn > 0 ? rawExpiresIn * 1000 : 7200 * 1000
      const marginMs = Math.min(60000, Math.floor(ttlMs / 2))
      const issuedAt = Number(nowMs()) || 0
      accessToken = nextToken
      accessTokenExpiresAt = issuedAt + ttlMs
      accessTokenRefreshAt = issuedAt + Math.max(0, ttlMs - marginMs)
      return accessToken
    })()
    tokenRefreshPromise = pendingRefresh
    try {
      return await pendingRefresh
    } finally {
      if (tokenRefreshPromise === pendingRefresh) tokenRefreshPromise = null
    }
  }

  const sendHeartbeat = (interval) => {
    clearHeartbeat()
    const numeric = Number(interval)
    if (!Number.isFinite(numeric) || numeric <= 0 || !socket) return
    const set = clock.setTimeout || setTimeout
    const tick = () => {
      if (!socket || !acceptingUpdates) return
      sendSocketJson(socket, { op: 1, d: sequence })
      heartbeatTimer = set(tick, Math.min(60000, Math.max(1000, numeric)))
      heartbeatTimer?.unref?.()
    }
    heartbeatTimer = set(tick, Math.min(60000, Math.max(1000, numeric)))
    heartbeatTimer?.unref?.()
  }

  const sendMessage = async (message, text) => {
    const safeText = boundedText(text)
    const chatType = String(message?.chatType || '').toLowerCase()
    const peerId = boundedText(message?.chatId, 256)
    const messageId = boundedText(message?.messageId, 256)
    if (!safeText || !peerId || !messageId) throw new Error('QQ receipt target unavailable')
    const path = chatType === 'private' ? `/v2/users/${encodeURIComponent(peerId)}/messages` : `/v2/groups/${encodeURIComponent(peerId)}/messages`
    const postMessage = async (token) => requestJson(httpClient, `${apiBaseUrl}${path}`, {
      method: 'POST',
      headers: { Authorization: `QQBot ${token}`, 'Content-Type': 'application/json' },
      body: { content: safeText, msg_type: 0, msg_id: messageId }
    }, requestTimeoutMs)

    let token = await ensureAccessToken()
    try {
      await postMessage(token)
    } catch (error) {
      if (error?.status !== 401) throw error
      invalidateAccessToken()
      token = await ensureAccessToken({ forceRefresh: true })
      await postMessage(token)
    }
  }

  const normalizeUpdate = (update) => {
    const event = String(update?.t || '').trim()
    const data = update?.d && typeof update.d === 'object' ? update.d : {}
    if (event !== 'C2C_MESSAGE_CREATE' && event !== 'GROUP_AT_MESSAGE_CREATE') return null
    const privateMessage = event === 'C2C_MESSAGE_CREATE'
    const author = data.author && typeof data.author === 'object' ? data.author : {}
    const chatId = privateMessage ? author.user_openid : data.group_openid
    const userId = privateMessage ? author.user_openid : (author.member_openid || author.user_openid)
    const normalized = normalizeImMessage({
      platform: 'qq-official',
      adapterId: 'qq-official',
      chatType: privateMessage ? 'private' : 'group',
      chatId,
      userId,
      messageId: data.id,
      text: data.content,
      isMention: !privateMessage
    }, { platform: 'qq-official', adapterId: 'qq-official', now })
    Object.defineProperty(normalized, 'reply', {
      enumerable: false,
      value: (text) => sendMessage(normalized, text)
    })
    return normalized
  }

  const scheduleReconnect = ({ forceTokenRefresh = false } = {}) => {
    if (stopped || status === 'disabled' || config.qqEnabled !== true) return
    if (reconnectTimer) return
    if (reconnectAttempt >= boundedMaxReconnectAttempts) {
      status = 'failed'
      emitError('qq-connection-failed', 'qq.gateway.reconnect-exhausted')
      return
    }
    const delayMs = Math.min(
      boundedReconnectMaxDelayMs,
      boundedReconnectBaseDelayMs * (2 ** Math.min(reconnectAttempt, 20))
    )
    reconnectAttempt += 1
    const set = clock.setTimeout || setTimeout
    reconnectTimer = set(() => {
      reconnectTimer = null
      if (stopped || status === 'disabled') return
      connectSocket({ forceTokenRefresh }).catch((error) => {
        if (stopped) return
        acceptingUpdates = false
        socket = null
        status = 'failed'
        emitError(classifyError(error, 'qq-connection-failed'), 'qq.gateway.reconnect-failed')
        scheduleReconnect({ forceTokenRefresh })
      })
    }, delayMs)
    reconnectTimer?.unref?.()
  }

  const closeCurrentSocket = () => {
    const activeSocket = socket
    socket = null
    try { activeSocket?.close?.() } catch (_) { emitError('qq-websocket-close-failed') }
  }

  const handleSocketMessage = (payload) => {
    const data = payload && typeof payload === 'object' && 'data' in payload ? payload.data : payload
    let update
    try {
      update = typeof data === 'string' || Buffer.isBuffer(data) || data instanceof ArrayBuffer || ArrayBuffer.isView(data)
        ? JSON.parse(toText(data))
        : data
    } catch (_) {
      emitError('qq-payload-invalid', 'qq.update.invalid')
      return
    }
    if (!update || typeof update !== 'object') return
    if (update.s !== undefined && update.s !== null) sequence = update.s
    if (Number(update.op) === 7) {
      acceptingUpdates = false
      clearHeartbeat()
      status = 'disconnected'
      emitError('qq-reconnect-required', 'qq.gateway.reconnect')
      closeCurrentSocket()
      scheduleReconnect({ forceTokenRefresh: false })
      return
    }
    if (Number(update.op) === 9) {
      acceptingUpdates = false
      clearHeartbeat()
      sequence = null
      status = 'disconnected'
      emitError('qq-invalid-session', 'qq.gateway.invalid-session')
      closeCurrentSocket()
      scheduleReconnect({ forceTokenRefresh: true })
      return
    }
    if (Number(update.op) === 10) {
      sendSocketJson(socket, { op: 2, d: { token: `QQBot ${accessToken}`, intents, shard: [0, 1] } })
      sendHeartbeat(update.d?.heartbeat_interval)
      status = 'connected'
      lastErrorCode = ''
      reconnectAttempt = 0
      return
    }
    if (Number(update.op) === 11) return
    if (Number(update.op) === 1) {
      sendSocketJson(socket, { op: 11, d: null })
      return
    }
    if (Number(update.op) === 0) {
      const message = normalizeUpdate(update)
      if (!message || !acceptingUpdates) return
      const updateId = boundedText(update.d?.id, 256)
      if (!updateId) return
      if (updateIds.has(updateId)) {
        duplicateUpdateCount += 1
        return
      }
      updateIds.add(updateId)
      if (updateIds.size > boundedMaxUpdateIds) updateIds.delete(updateIds.values().next().value)
      if (typeof handler !== 'function') return
      if (handlerTasks.size >= MAX_PENDING_HANDLERS) {
        droppedHandlerCount += 1
        emitError('handler-overloaded', 'qq.handler.overloaded')
        return
      }
      const controller = new AbortController()
      const taskId = ++handlerSequence
      const task = Promise.resolve().then(() => handler(message, { signal: controller.signal }))
      handlerTasks.set(taskId, { controller, task })
      task.catch(() => {
        if (!controller.signal.aborted) emitError('qq-handler-failed', 'qq.handler.failed')
      }).finally(() => handlerTasks.delete(taskId))
    }
  }

  const connectSocket = async ({ forceTokenRefresh = false } = {}) => {
    status = 'authenticating'
    await ensureAccessToken({ forceRefresh: forceTokenRefresh })
    if (stopped) return
    if (typeof websocketFactory !== 'function') throw new Error('QQ WebSocket factory unavailable')
    const ws = websocketFactory(gatewayUrl)
    socket = ws
    acceptingUpdates = true
    createSocketListener(ws, 'open', () => {
      if (ws !== socket || stopped) return
      status = 'connecting'
    })
    createSocketListener(ws, 'message', (payload) => {
      if (ws !== socket || stopped) return
      handleSocketMessage(payload)
    })
    createSocketListener(ws, 'error', () => {
      if (ws !== socket || stopped) return
      emitError('qq-websocket-error')
    })
    createSocketListener(ws, 'close', () => {
      if (ws !== socket) return
      acceptingUpdates = false
      clearHeartbeat()
      socket = null
      if (stopped || status === 'stopped' || status === 'disabled') return
      status = 'disconnected'
      scheduleReconnect({ forceTokenRefresh: false })
    })
    status = 'connecting'
  }

  const start = async () => {
    if (config.qqEnabled !== true) {
      status = 'disabled'
      return
    }
    if (!appId || !clientSecret) {
      status = 'missing-credentials'
      const error = new Error('QQ credentials missing')
      error.code = 'qq-missing-credentials'
      emitError(error.code, 'qq.auth.missing')
      return
    }
    stopped = false
    reconnectAttempt = 0
    clearReconnect()
    clearHeartbeat()
    try {
      await connectSocket({ forceTokenRefresh: false })
      lastErrorCode = ''
    } catch (error) {
      acceptingUpdates = false
      socket = null
      status = 'failed'
      emitError(classifyError(error, 'qq-auth-failed'), 'qq.start.failed')
    }
  }

  const stop = async () => {
    stopped = true
    acceptingUpdates = false
    clearHeartbeat()
    clearReconnect()
    const activeSocket = socket
    socket = null
    invalidateAccessToken()
    tokenRefreshPromise = null
    const stopError = new Error('QQ adapter stopped')
    stopError.name = 'AbortError'
    for (const { controller } of handlerTasks.values()) controller.abort(stopError)
    const pending = Promise.allSettled([...handlerTasks.values()].map(({ task }) => task))
    let stopTimer = null
    await Promise.race([pending, new Promise((resolve) => {
      stopTimer = setTimeout(resolve, Math.max(0, Number(stopTimeoutMs) || STOP_TIMEOUT_MS))
      stopTimer.unref?.()
    })])
    if (stopTimer) clearTimeout(stopTimer)
    handlerTasks.clear()
    try { activeSocket?.close?.() } catch (_) { emitError('qq-websocket-close-failed') }
    status = status === 'disabled' ? 'disabled' : 'stopped'
  }

  return {
    id: 'qq-official',
    platform: 'qq-official',
    onMessage: (nextHandler) => { handler = nextHandler },
    handleUpdate: async (update) => handleSocketMessage(update),
    start,
    stop,
    sendReceipt: sendMessage,
    health: () => ({ enabled: config.qqEnabled === true, status, mode: 'official-websocket', lastErrorCode, duplicateUpdateCount }),
    getStatus: () => ({
      enabled: config.qqEnabled === true,
      status,
      mode: 'official-websocket',
      lastErrorCode,
      pendingHandlerCount: handlerTasks.size,
      droppedHandlerCount,
      duplicateUpdateCount
    })
  }
}

module.exports = {
  DEFAULT_API_BASE_URL,
  DEFAULT_GATEWAY_URL,
  DEFAULT_INTENTS,
  DEFAULT_TOKEN_URL,
  createQqHttpClient: createFetchHttpClient,
  createQqOfficialAdapter
}
