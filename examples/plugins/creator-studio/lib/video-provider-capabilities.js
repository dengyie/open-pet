const dns = require('node:dns')
const http = require('node:http')
const https = require('node:https')
const net = require('node:net')
const { Readable } = require('node:stream')

const DEFAULT_REQUEST_TIMEOUT_MS = 30_000
const PROVIDER_USER_AGENT = 'OpenPet/1.0 (video-provider)'
const MAX_MODELS = 512
const MAX_REDIRECTS = 3
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308])
const LOOPBACK_HOSTNAMES = new Set(['127.0.0.1', 'localhost', '::1', '[::1]'])
const LOOPBACK_ADDRESSES = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1', '::ffff:7f00:1'])

const parseIpv6Words = (address) => {
  let value = String(address || '').toLowerCase().split('%')[0]
  const ipv4Tail = value.match(/(\d{1,3}(?:\.\d{1,3}){3})$/)?.[1]
  if (ipv4Tail) {
    const octets = ipv4Tail.split('.').map(Number)
    if (octets.some((octet) => !Number.isInteger(octet) || octet < 0 || octet > 255)) return null
    value = `${value.slice(0, -ipv4Tail.length)}${((octets[0] << 8) | octets[1]).toString(16)}:${((octets[2] << 8) | octets[3]).toString(16)}`
  }
  const halves = value.split('::')
  if (halves.length > 2) return null
  const left = halves[0] ? halves[0].split(':') : []
  const right = halves[1] ? halves[1].split(':') : []
  const missing = 8 - left.length - right.length
  if ((halves.length === 1 && missing !== 0) || missing < 0) return null
  const words = [...left, ...Array(missing).fill('0'), ...right]
  if (words.length !== 8 || words.some((word) => !/^[0-9a-f]{1,4}$/.test(word))) return null
  return words.map((word) => Number.parseInt(word, 16))
}

const isPrivateOrReservedIp = (ip) => {
  if (typeof ip !== 'string' || !ip) return true
  const bare = ip.replace(/^\[|]$/g, '')
  if (bare.includes(':')) {
    const words = parseIpv6Words(bare)
    if (!words) return true
    if (words.slice(0, 5).every((word) => word === 0) && words[5] === 0xffff) {
      return isPrivateOrReservedIp(`${words[6] >> 8}.${words[6] & 0xff}.${words[7] >> 8}.${words[7] & 0xff}`)
    }
    if (words.slice(0, 6).every((word) => word === 0)) return true
    if (words.slice(0, 4).every((word) => word === 0) && words[4] === 0xffff && words[5] === 0) return true
    if (words.every((word) => word === 0)) return true
    if (words.slice(0, 7).every((word) => word === 0) && words[7] === 1) return true
    if ((words[0] & 0xfe00) === 0xfc00) return true
    if ((words[0] & 0xffc0) === 0xfe80) return true
    if ((words[0] & 0xffc0) === 0xfec0) return true
    if ((words[0] & 0xff00) === 0xff00) return true
    if (words[0] === 0x0064 && words[1] === 0xff9b && words[2] === 0 && words[3] === 0 && words[4] === 0 && words[5] === 0) return true
    if (words[0] === 0x0064 && words[1] === 0xff9b && words[2] === 0x0001) return true
    if (words[0] === 0x0100 && words[1] === 0 && words[2] === 0 && words[3] === 0) return true
    if (words[0] === 0x2001 && words[1] === 0x0db8) return true
    if (words[0] === 0x2001 && words[1] === 0x0000) return true
    if (words[0] === 0x2002) return true
    return false
  }
  const parts = bare.split('.').map(Number)
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true
  const [a, b, c] = parts
  if (a === 0) return true
  if (a === 10) return true
  if (a === 100 && b >= 64 && b <= 127) return true
  if (a === 127) return true
  if (a === 169 && b === 254) return true
  if (a === 172 && b >= 16 && b <= 31) return true
  if (a === 192 && b === 0 && c === 0) return true
  if (a === 192 && b === 168) return true
  if (a === 198 && (b === 18 || b === 19)) return true
  if (a >= 224) return true
  return false
}

const getAllowedLocalOrigin = (baseUrl) => {
  if (!baseUrl) return ''
  try {
    const base = new URL(String(baseUrl))
    if (base.protocol === 'http:' && LOOPBACK_HOSTNAMES.has(base.hostname.toLowerCase())) {
      return base.origin
    }
  } catch {}
  return ''
}

const validateTargetUrl = (value, { baseUrl = '', allowHash = false } = {}) => {
  let url
  try {
    url = new URL(String(value || ''))
  } catch {
    return ''
  }
  const allowedLocalOrigin = getAllowedLocalOrigin(baseUrl)
  const allowLocalHttp = Boolean(
    allowedLocalOrigin &&
    url.protocol === 'http:' &&
    url.origin === allowedLocalOrigin &&
    LOOPBACK_HOSTNAMES.has(url.hostname.toLowerCase())
  )
  if ((url.protocol !== 'https:' && !allowLocalHttp) || url.username || url.password || (!allowHash && url.hash)) {
    return ''
  }
  if (allowLocalHttp) return url.toString()
  const rawHost = url.hostname.toLowerCase()
  const hostname = (rawHost.startsWith('[') && rawHost.endsWith(']') ? rawHost.slice(1, -1) : rawHost).replace(/\.+$/, '')
  if (
    !hostname ||
    hostname === 'localhost' ||
    hostname.endsWith('.localhost') ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal')
  ) {
    return ''
  }
  if (net.isIP(hostname)) {
    return isPrivateOrReservedIp(hostname) ? '' : url.toString()
  }
  if (!hostname.includes('.')) return ''
  return url.toString()
}

const defaultResolveAddress = async (hostname) => {
  const bare = String(hostname || '').replace(/^\[|]$/g, '')
  const directFamily = net.isIP(bare)
  if (directFamily) return [{ address: bare, family: directFamily }]
  const records = await dns.promises.lookup(bare, { all: true })
  return records.map((record) => ({
    address: record.address,
    family: record.family || net.isIP(record.address)
  }))
}

const resolveSafeAddresses = async (hostname, resolveAddress = defaultResolveAddress, { allowLoopback = false } = {}) => {
  let records
  try {
    records = await resolveAddress(hostname)
  } catch {
    throw providerCapabilityError('video provider host could not be resolved', 'video_provider_network_error', { retryable: true })
  }
  const list = (Array.isArray(records) ? records : [records])
    .map((entry) => typeof entry === 'string'
      ? { address: entry, family: net.isIP(entry) }
      : { address: String(entry?.address || ''), family: Number(entry?.family) || net.isIP(String(entry?.address || '')) })
    .filter((entry) => entry.address && (entry.family === 4 || entry.family === 6))
  if (!list.length) {
    throw providerCapabilityError('video provider host could not be resolved', 'video_provider_network_error', { retryable: true })
  }
  for (const record of list) {
    if (allowLoopback) {
      if (!LOOPBACK_ADDRESSES.has(record.address.toLowerCase())) {
        throw providerCapabilityError('video provider local host resolved to a non-loopback address', 'video_provider_invalid_response', { retryable: false })
      }
    } else if (isPrivateOrReservedIp(record.address)) {
      throw providerCapabilityError('video provider host resolved to a non-public address', 'video_provider_invalid_response', { retryable: false })
    }
  }
  return list
}

const connectPinnedRequest = ({ url, method = 'GET', headers = {}, body, address, family, signal }) => new Promise((resolve, reject) => {
  const target = new URL(url)
  const isHttps = target.protocol === 'https:'
  const transport = isHttps ? https : http
  const bareHost = target.hostname.replace(/^\[|]$/g, '')
  const requestOptions = {
    protocol: target.protocol,
    hostname: address,
    family,
    port: Number(target.port) || (isHttps ? 443 : 80),
    path: `${target.pathname}${target.search}`,
    method,
    headers: { ...headers, host: target.host },
    ...(isHttps ? {
      servername: net.isIP(bareHost) ? undefined : bareHost,
      rejectUnauthorized: true
    } : {}),
    signal
  }
  const outgoing = transport.request(requestOptions, (incoming) => {
    const responseHeaders = Object.fromEntries(
      Object.entries(incoming.headers).map(([key, value]) => [
        key.toLowerCase(),
        Array.isArray(value) ? value.join(', ') : String(value || '')
      ])
    )
    const webBody = Readable.toWeb(incoming)
    resolve({
      ok: incoming.statusCode >= 200 && incoming.statusCode < 300,
      status: incoming.statusCode || 0,
      url: target.toString(),
      headers: { get: (name) => responseHeaders[String(name).toLowerCase()] || '' },
      body: webBody,
      json: async () => {
        let text = ''
        for await (const chunk of incoming) text += String(chunk)
        return JSON.parse(text)
      },
      arrayBuffer: async () => {
        const chunks = []
        for await (const chunk of incoming) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
        return Buffer.concat(chunks)
      }
    })
  })
  outgoing.once('error', reject)
  if (body !== undefined) outgoing.write(body)
  outgoing.end()
})

const cancelResponseBody = async (response) => {
  if (typeof response?.body?.cancel === 'function') {
    await response.body.cancel().catch(() => {})
    return
  }
  if (typeof response?.body?.getReader === 'function') {
    const reader = response.body.getReader()
    await reader.cancel().catch(() => {})
    reader.releaseLock?.()
    return
  }
  if (typeof response?.body?.destroy === 'function') {
    response.body.destroy()
  }
}

const toBuffer = (value) => {
  if (Buffer.isBuffer(value)) return value
  if (value instanceof Uint8Array) return Buffer.from(value.buffer, value.byteOffset, value.byteLength)
  return Buffer.from(String(value ?? ''))
}

const readWithAbort = async (operation, signal, timedOut) => {
  const pending = Promise.resolve(operation)
  if (!signal) return await pending
  if (signal.aborted) {
    pending.catch(() => {})
    if (timedOut?.()) throw providerCapabilityError('video provider request timed out', 'video_provider_timeout', { retryable: true })
    throw signal.reason || providerCapabilityError('video provider request canceled', 'video_provider_canceled')
  }
  let onAbort
  const aborted = new Promise((_, reject) => {
    onAbort = () => {
      if (timedOut?.()) reject(providerCapabilityError('video provider request timed out', 'video_provider_timeout', { retryable: true }))
      else reject(signal.reason || providerCapabilityError('video provider request canceled', 'video_provider_canceled'))
    }
    signal.addEventListener('abort', onAbort, { once: true })
  })
  try {
    return await Promise.race([pending, aborted])
  } finally {
    signal.removeEventListener('abort', onAbort)
  }
}

const readStreamedResponseBytes = async (response, { maxBytes, signal, timedOut }) => {
  const rawContentLength = String(response.headers?.get?.('content-length') || '').trim()
  if (/^\d+$/.test(rawContentLength) && Number(rawContentLength) > maxBytes) {
    await cancelResponseBody(response)
    throw providerCapabilityError('video provider response is too large', 'video_content_too_large')
  }
  const body = response?.body
  if (typeof body?.getReader === 'function') {
    const reader = body.getReader()
    const chunks = []
    let totalBytes = 0
    let completed = false
    try {
      while (true) {
        const { done, value } = await readWithAbort(reader.read(), signal, timedOut)
        if (done) {
          completed = true
          break
        }
        const chunk = toBuffer(value)
        totalBytes += chunk.byteLength
        if (totalBytes > maxBytes) {
          await reader.cancel().catch(() => {})
          throw providerCapabilityError('video provider response is too large', 'video_content_too_large')
        }
        chunks.push(chunk)
      }
      return Buffer.concat(chunks, totalBytes)
    } finally {
      if (!completed) await reader.cancel().catch(() => {})
      reader.releaseLock?.()
    }
  }
  const iterator = body?.[Symbol.asyncIterator]?.()
  if (iterator) {
    const chunks = []
    let totalBytes = 0
    let completed = false
    try {
      while (true) {
        const { done, value } = await readWithAbort(iterator.next(), signal, timedOut)
        if (done) {
          completed = true
          break
        }
        const chunk = toBuffer(value)
        totalBytes += chunk.byteLength
        if (totalBytes > maxBytes) {
          await iterator.return?.().catch?.(() => {})
          body.destroy?.()
          throw providerCapabilityError('video provider response is too large', 'video_content_too_large')
        }
        chunks.push(chunk)
      }
      return Buffer.concat(chunks, totalBytes)
    } finally {
      if (!completed) {
        await iterator.return?.().catch?.(() => {})
        body.destroy?.()
      }
    }
  }
  const bytes = Buffer.from(await readWithAbort(response.arrayBuffer(), signal, timedOut))
  if (bytes.length > maxBytes) throw providerCapabilityError('video provider response is too large', 'video_content_too_large')
  return bytes
}

const providerCapabilityError = (message, code = 'video_provider_capability_invalid', details = {}) => {
  const error = Object.assign(new Error(message), { code })
  if (details.status !== undefined) error.status = details.status
  if (details.retryable !== undefined) error.retryable = details.retryable
  if (typeof details.upstreamCode === 'string' && /^[A-Za-z0-9_.:-]{1,120}$/.test(details.upstreamCode)) error.upstreamCode = details.upstreamCode
  if (typeof details.providerRequestId === 'string' && /^[A-Za-z0-9_.:-]{1,160}$/.test(details.providerRequestId)) error.providerRequestId = details.providerRequestId
  return error
}

const scrubProviderText = (value, secret = '') => String(value || '')
  .replace(secret ? new RegExp(secret.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g') : /$^/, '[redacted]')
  .replace(/[\u0000-\u001f\u007f]/g, ' ')
  .replace(/Bearer\s+\S+/gi, 'Bearer [redacted]')
  .replace(/data:[^,\s]+,[A-Za-z0-9+/=]{24,}/gi, 'data:[redacted]')
  .replace(/\b(?:api[\s_-]*key|secret|credential|token)\b/gi, '[redacted]')
  .replace(/\b(?:sk|key)-[A-Za-z0-9_-]{12,}\b/gi, '[redacted]')
  .replace(/https?:\/\/\S+/gi, '[url]')
  .trim()
  .slice(0, 240)

const providerErrorDetail = (payload, secret) => {
  if (!payload || typeof payload !== 'object') return ''
  const nested = payload.error && typeof payload.error === 'object' ? payload.error : payload
  const code = scrubProviderText(nested.code || payload.code, secret)
  const message = scrubProviderText(nested.message || payload.message || (typeof payload.error === 'string' ? payload.error : ''), secret)
  if (!code && !message) return ''
  return [code, message].filter(Boolean).join(': ')
}

const normalizeBaseUrl = (value) => {
  let parsed
  try {
    parsed = new URL(String(value || '').trim())
  } catch {
    throw providerCapabilityError('video provider base URL is invalid')
  }
  if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw providerCapabilityError('video provider base URL is invalid')
  }
  return parsed.toString().replace(/\/$/, '')
}

const normalizeApiKey = (value) => {
  const key = String(value || '').trim()
  if (!key || key.length > 4096 || /[\u0000-\u001f\u007f]/.test(key)) {
    throw providerCapabilityError('video provider API key is invalid')
  }
  return key
}

const requestError = (message, response, payload, apiKey) => {
  const status = Number(response?.status) || 0
  const retryable = status === 408 || status >= 500
  const code = status === 401 || status === 403
    ? 'video_provider_unauthorized'
    : status === 429
      ? 'video_provider_rate_limited'
    : status === 404
      ? 'video_provider_not_found'
      : retryable
        ? 'video_provider_retryable_http'
        : 'video_provider_http_error'
  const detail = providerErrorDetail(payload, apiKey)
  const nested = payload?.error && typeof payload.error === 'object' ? payload.error : payload
  const upstreamCode = [nested?.code, payload?.code].find(value => typeof value === 'string' && /^[A-Za-z0-9_.:-]{1,120}$/.test(value))
  const requestId = ['x-request-id', 'request-id', 'openai-request-id']
    .map(name => response?.headers?.get?.(name))
    .find(value => typeof value === 'string' && /^[A-Za-z0-9_.:-]{1,160}$/.test(value))
  return providerCapabilityError(detail ? `${message}: ${detail}` : message, code, { status, retryable, upstreamCode, providerRequestId: requestId })
}

const combineAbortSignals = (signal, timeoutMs) => {
  const controller = new AbortController()
  let timedOut = false
  const timeout = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, timeoutMs)
  const forwardAbort = () => controller.abort(signal.reason)
  if (signal) {
    if (signal.aborted) forwardAbort()
    else signal.addEventListener('abort', forwardAbort, { once: true })
  }
  return {
    signal: controller.signal,
    timedOut: () => timedOut,
    dispose: () => {
      clearTimeout(timeout)
      signal?.removeEventListener('abort', forwardAbort)
    }
  }
}

const sendRequestWithRedirects = async ({
  fetchImpl = globalThis.fetch,
  url,
  baseUrl = '',
  method = 'GET',
  headers = {},
  body,
  signal,
  timedOut,
  allowRedirects = false,
  resolveAddress = defaultResolveAddress,
  connectImpl = connectPinnedRequest
}) => {
  const useCustomFetch = fetchImpl !== globalThis.fetch
  const allowedLocalOrigin = getAllowedLocalOrigin(baseUrl)
  const hopHeaders = { ...headers }
  let currentUrl = String(url || '')

  for (let redirectCount = 0; redirectCount <= MAX_REDIRECTS; redirectCount += 1) {
    let parsedUrl
    if (!useCustomFetch || redirectCount > 0) {
      const safeUrl = validateTargetUrl(currentUrl, { baseUrl })
      if (!safeUrl) {
        throw providerCapabilityError('video provider URL is unsafe', 'video_provider_invalid_response', { retryable: false })
      }
      parsedUrl = new URL(safeUrl)
    } else {
      parsedUrl = new URL(currentUrl)
    }

    let response
    if (useCustomFetch) {
      response = await fetchImpl(parsedUrl.toString(), {
        method,
        headers: { ...hopHeaders },
        redirect: 'manual',
        ...(body === undefined ? {} : { body }),
        signal
      })
    } else {
      const allowLoopback = Boolean(allowedLocalOrigin && parsedUrl.protocol === 'http:' && parsedUrl.origin === allowedLocalOrigin)
      const addresses = await resolveSafeAddresses(parsedUrl.hostname, resolveAddress, { allowLoopback })
      if (signal?.aborted) {
        if (timedOut?.()) throw providerCapabilityError('video provider request timed out', 'video_provider_timeout', { retryable: true })
        throw signal.reason || providerCapabilityError('video provider request canceled', 'video_provider_canceled')
      }
      const selected = addresses[0]
      response = await connectImpl({
        url: parsedUrl.toString(),
        method,
        headers: { ...hopHeaders },
        body,
        address: selected.address,
        family: selected.family,
        signal
      })
    }

    if (!allowRedirects || !REDIRECT_STATUSES.has(Number(response?.status))) {
      return response
    }

    await cancelResponseBody(response)
    const location = response?.headers?.get?.('location') || ''
    if (!location) {
      throw providerCapabilityError('video provider redirect location is missing', 'video_provider_invalid_response', { retryable: false })
    }
    if (redirectCount === MAX_REDIRECTS) {
      throw providerCapabilityError('video provider download exceeded redirect limit', 'video_provider_invalid_response', { retryable: false })
    }
    let nextUrl
    try {
      nextUrl = new URL(location, parsedUrl)
    } catch {
      throw providerCapabilityError('video provider redirect URL is invalid', 'video_provider_invalid_response', { retryable: false })
    }
    if (nextUrl.origin !== parsedUrl.origin) {
      delete hopHeaders.Authorization
      delete hopHeaders.authorization
    }
    currentUrl = nextUrl.toString()
  }
  throw providerCapabilityError('video provider download exceeded redirect limit', 'video_provider_invalid_response', { retryable: false })
}

const normalizeCapabilityCatchError = (error, { combined, signal }) => {
  if (error?.code === 'video_content_too_large') return error
  if (typeof error?.code === 'string' && error.code.startsWith('video_provider_')) return error
  if (combined.timedOut()) return providerCapabilityError('video provider request timed out', 'video_provider_timeout', { retryable: true })
  if (signal?.aborted) return signal.reason || providerCapabilityError('video provider request canceled', 'video_provider_canceled')
  return providerCapabilityError('video provider request failed', 'video_provider_network_error', { retryable: true })
}

const fetchJson = async ({
  fetchImpl = globalThis.fetch,
  url,
  baseUrl = '',
  apiKey,
  method = 'GET',
  body,
  idempotencyKey,
  signal,
  timeoutMs = DEFAULT_REQUEST_TIMEOUT_MS,
  retainResponseOnAbort = false,
  resolveAddress = defaultResolveAddress,
  connectImpl = connectPinnedRequest
} = {}) => {
  if (typeof fetchImpl !== 'function') throw providerCapabilityError('video provider fetch implementation is required')
  if (idempotencyKey !== undefined && (method !== 'POST' || typeof idempotencyKey !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(idempotencyKey))) {
    throw providerCapabilityError('video submission identity is invalid')
  }
  const normalizedTimeout = Number(timeoutMs)
  if (!Number.isInteger(normalizedTimeout) || normalizedTimeout < 100 || normalizedTimeout > 600_000) {
    throw providerCapabilityError('video provider timeout is invalid')
  }
  const combined = combineAbortSignals(signal, normalizedTimeout)
  try {
    let response
    try {
      response = await sendRequestWithRedirects({
        fetchImpl,
        url,
        baseUrl,
        method,
        headers: {
          Accept: 'application/json',
          Authorization: `Bearer ${apiKey}`,
          'User-Agent': PROVIDER_USER_AGENT,
          ...(idempotencyKey === undefined ? {} : { 'Idempotency-Key': idempotencyKey }),
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' })
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: combined.signal,
        timedOut: combined.timedOut,
        allowRedirects: method === 'GET',
        resolveAddress,
        connectImpl
      })
    } catch (error) {
      throw normalizeCapabilityCatchError(error, { combined, signal })
    }
    // A completed submission response may contain the only paid task ID.
    // Its caller persists that ID before honoring cancellation. Read-only
    // requests keep the ordinary immediate-cancellation behavior.
    if (signal?.aborted && !retainResponseOnAbort) throw signal.reason || providerCapabilityError('video provider request canceled', 'video_provider_canceled')
    let parsed
    try {
      parsed = await response.json()
    } catch {
      parsed = null
    }
    if (!response.ok) throw requestError(`video provider request returned HTTP ${response.status}`, response, parsed, apiKey)
    return parsed
  } finally {
    combined.dispose()
  }
}

const fetchBytes = async ({
  fetchImpl = globalThis.fetch,
  url,
  baseUrl = '',
  apiKey,
  signal,
  timeoutMs = DEFAULT_REQUEST_TIMEOUT_MS,
  accept = 'application/octet-stream',
  maxBytes = 256 * 1024 * 1024,
  resolveAddress = defaultResolveAddress,
  connectImpl = connectPinnedRequest
} = {}) => {
  if (typeof fetchImpl !== 'function') throw providerCapabilityError('video provider fetch implementation is required')
  const normalizedTimeout = Number(timeoutMs)
  if (!Number.isInteger(normalizedTimeout) || normalizedTimeout < 100 || normalizedTimeout > 600_000) {
    throw providerCapabilityError('video provider timeout is invalid')
  }
  const normalizedMaxBytes = Number(maxBytes)
  if (!Number.isInteger(normalizedMaxBytes) || normalizedMaxBytes < 1 || normalizedMaxBytes > 2 * 1024 * 1024 * 1024) {
    throw providerCapabilityError('video provider output size limit is invalid')
  }
  const combined = combineAbortSignals(signal, normalizedTimeout)
  try {
    let response
    try {
      response = await sendRequestWithRedirects({
        fetchImpl,
        url,
        baseUrl,
        method: 'GET',
        headers: {
          Accept: accept,
          'User-Agent': PROVIDER_USER_AGENT,
          ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {})
        },
        signal: combined.signal,
        timedOut: combined.timedOut,
        allowRedirects: true,
        resolveAddress,
        connectImpl
      })
    } catch (error) {
      throw normalizeCapabilityCatchError(error, { combined, signal })
    }
    if (signal?.aborted) throw signal.reason || providerCapabilityError('video provider request canceled', 'video_provider_canceled')
    if (!response.ok) {
      await cancelResponseBody(response)
      throw requestError(`video provider request returned HTTP ${response.status}`, response)
    }
    let bytes
    try {
      bytes = await readStreamedResponseBytes(response, {
        maxBytes: normalizedMaxBytes,
        signal: combined.signal,
        timedOut: combined.timedOut
      })
    } catch (error) {
      throw normalizeCapabilityCatchError(error, { combined, signal })
    }
    return { response, bytes }
  } finally {
    combined.dispose()
  }
}

const modelId = (entry) => {
  if (typeof entry === 'string') return entry.trim()
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return ''
  return String(entry.id || entry.name || entry.model || '').trim()
}

const normalizeModelList = (payload) => {
  const source = Array.isArray(payload)
    ? payload
    : Array.isArray(payload?.data)
      ? payload.data
      : Array.isArray(payload?.models)
        ? payload.models
        : []
  const models = [...new Set(source.map(modelId).filter(Boolean))].slice(0, MAX_MODELS)
  return Object.freeze(models)
}

const isGrokVideoModel = (value) => /^grok-imagine-video(?:[-.]|$)/i.test(String(value || '').trim())
const isMuseVideoModel = (value) => /^muse-video$/i.test(String(value || '').trim())
const isSupportedVideoModel = (value) => isGrokVideoModel(value) || isMuseVideoModel(value)
const usesCreatorVideoActionPipeline = (config) => config?.hasApiKey === true && isSupportedVideoModel(config.model)

const discoverVideoModels = async ({ baseUrl, apiKey, fetchImpl = globalThis.fetch, signal, timeoutMs, resolveAddress, connectImpl } = {}) => {
  const normalizedBaseUrl = normalizeBaseUrl(baseUrl)
  const normalizedApiKey = normalizeApiKey(apiKey)
  const payload = await fetchJson({
    fetchImpl,
    baseUrl: normalizedBaseUrl,
    url: `${normalizedBaseUrl}/models`,
    apiKey: normalizedApiKey,
    signal,
    timeoutMs,
    resolveAddress,
    connectImpl
  })
  const models = normalizeModelList(payload)
  return Object.freeze({
    provider: 'mango-api',
    baseUrl: normalizedBaseUrl,
    models,
    videoModels: Object.freeze(models.filter(isSupportedVideoModel))
  })
}

module.exports = {
  DEFAULT_REQUEST_TIMEOUT_MS,
  connectPinnedRequest,
  discoverVideoModels,
  fetchBytes,
  fetchJson,
  isGrokVideoModel,
  isMuseVideoModel,
  isPrivateOrReservedIp,
  isSupportedVideoModel,
  normalizeApiKey,
  normalizeBaseUrl,
  normalizeModelList,
  providerCapabilityError,
  resolveSafeAddresses,
  usesCreatorVideoActionPipeline,
  validateTargetUrl
}
