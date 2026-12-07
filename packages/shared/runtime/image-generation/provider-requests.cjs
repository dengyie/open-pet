const { readBoundedResponseBuffer } = require('../bounded-response-body.cjs')
const { normalizeProviderResponseLimits } = require('../provider-response-limits.cjs')
const {
  assertResolvedAddressesSafe,
  connectPinnedHttps,
  isPrivateAddress
} = require('../plugin-network-client.cjs')
const {
  assertProviderBaseUrl,
  createProviderOperationDetails
} = require('../provider-owner-policy.cjs')
const {
  MAX_PROVIDER_IMAGE_URL_REDIRECTS,
  PROVIDER_GENERATION_TIMEOUT_MS,
  REQUESTED_PROVIDER_OUTPUT_COUNT,
  buildProviderEndpointUrl,
  classifyImageProviderHttpFailure,
  createAbortError,
  extractDiscoveredModels,
  extractProviderBusinessError,
  getProviderGenerationBackgroundMode,
  getProviderImageQuality,
  getSafeTransportCauseCode,
  getUrlHost,
  isAbortError,
  isOptionalModelsProbeStatus,
  isPlainObject,
  normalizeImageTraceContext,
  normalizeProviderOutputCount,
  normalizeTimeoutMs,
  resolveImageRuntimeConfig,
  sanitizeErrorMessage
} = require('./config-and-url.cjs')
const {
  buildProviderEditMultipartRequest,
  buildProviderGenerationJsonRequest,
  createConditioningSummary,
  persistDecodedOutputs
} = require('./reference-transport.cjs')

const cancelProviderResponseBody = (response) => {
  try {
    Promise.resolve(response?.body?.cancel?.()).catch(() => {})
  } catch (_) {
    // Releasing a failed Provider response must not replace the original retry outcome.
  }
}

const fetchWithTimeout = async ({
  fetchImpl,
  url,
  options = {},
  timeoutMs,
  timeoutMessage,
  signal,
  consumeResponse = async (response) => response
}) => {
  if (signal?.aborted) throw createAbortError(signal.reason)
  const controller = new AbortController()
  const effectiveTimeoutMs = normalizeTimeoutMs(timeoutMs, PROVIDER_GENERATION_TIMEOUT_MS)
  let timeoutHandle = null
  let externalAbortListener = null
  let rejectExternalAbort = null
  let timedOut = false
  if (signal) {
    externalAbortListener = () => {
      const error = createAbortError(signal.reason)
      controller.abort(error)
      rejectExternalAbort(error)
    }
    signal.addEventListener('abort', externalAbortListener, { once: true })
  }
  try {
    const aborted = signal
      ? new Promise((_, reject) => { rejectExternalAbort = reject })
      : null
    const request = (async () => {
      const response = await fetchImpl(url, {
        ...options,
        signal: controller.signal
      })
      return await consumeResponse(response, controller)
    })()
    const timed = new Promise((_, reject) => {
      timeoutHandle = setTimeout(() => {
        timedOut = true
        controller.abort(new Error(timeoutMessage))
        reject(new Error(timeoutMessage))
      }, effectiveTimeoutMs)
    })
    const pending = signal
      ? [request, timed, aborted]
      : [request, timed]
    return await Promise.race(pending)
  } catch (error) {
    if (error?.code === 'provider_response_too_large') throw error
    if (signal?.aborted) throw createAbortError(signal.reason)
    if (timedOut || isAbortError(error) || controller.signal.aborted) {
      const timeoutError = new Error(timeoutMessage)
      timeoutError.code = 'provider_timeout'
      throw timeoutError
    }
    throw error
  } finally {
    if (timeoutHandle) clearTimeout(timeoutHandle)
    if (externalAbortListener) signal.removeEventListener('abort', externalAbortListener)
  }
}

// parsed 用于区分"provider 返回了合法的空模型列表"与"响应体解析失败"。
// 两者都会得到空 body，但只有前者可以覆盖已保存的模型目录；解析失败时
// 必须保留旧目录，否则一次坏响应就会把用户已发现的模型清空。
const readOptionalJsonResponse = async (response, controller, maxBytes) => {
  if (!response?.ok) return { parsed: false, body: {} }
  try {
    const bytes = await readBoundedResponseBuffer(response, {
      maxBytes,
      sizeErrorMessage: 'Image Provider response exceeded the configured byte limit',
      controller
    })
    return { parsed: true, body: JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/, '')) }
  } catch (error) {
    if (error?.code === 'RESPONSE_BODY_TOO_LARGE') {
      const sizeError = new Error('Image Provider response exceeded the configured byte limit')
      sizeError.code = 'provider_response_too_large'
      throw sizeError
    }
    if (controller?.signal?.aborted) throw error
    return { parsed: false, body: {} }
  }
}

const decodeRequiredBase64Image = ({ value, fieldName, maxBytes = Infinity }) => {
  const encoded = String(value || '').trim()
  if (!encoded) {
    throw new Error(`Image Provider returned an output with missing image bytes (${fieldName})`)
  }
  if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(encoded)) {
    throw new Error(`Image Provider returned invalid image bytes (${fieldName})`)
  }
  const estimatedBytes = Math.max(0, Math.floor(encoded.length * 3 / 4) - (encoded.endsWith('==') ? 2 : encoded.endsWith('=') ? 1 : 0))
  if (estimatedBytes > maxBytes) {
    const error = new Error('Image Provider response exceeded the configured byte limit')
    error.code = 'provider_response_too_large'
    throw error
  }
  const bytes = Buffer.from(encoded, 'base64')
  if (!bytes.length) {
    throw new Error(`Image Provider returned an output with missing image bytes (${fieldName})`)
  }
  if (bytes.byteLength > maxBytes) {
    const error = new Error('Image Provider response exceeded the configured byte limit')
    error.code = 'provider_response_too_large'
    throw error
  }
  return bytes
}

const parseProviderImageUrl = (value) => {
  const raw = String(value || '').trim()
  if (!raw) return ''
  let parsed
  try {
    parsed = new URL(raw)
  } catch (_) {
    throw new Error('Image Provider returned an invalid image URL')
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) {
    throw new Error('Image Provider returned an invalid image URL')
  }
  return parsed.toString()
}

const isPublicImageAddress = (address) => {
  if (isPrivateAddress(address)) return false
  const normalized = String(address || '').replace(/^\[|]$/g, '')
  if (/^\d+\.\d+\.\d+\.\d+$/.test(normalized)) {
    const octets = normalized.split('.').map(Number)
    const ranges = [
      [[0, 0, 0, 0], 8],
      [[192, 0, 0, 0], 24],
      [[192, 0, 2, 0], 24],
      [[192, 88, 99, 0], 24],
      [[198, 18, 0, 0], 15],
      [[198, 51, 100, 0], 24],
      [[203, 0, 113, 0], 24]
    ]
    for (const [network, prefixLength] of ranges) {
      const fullOctets = Math.floor(prefixLength / 8)
      const partialBits = prefixLength % 8
      if (octets.slice(0, fullOctets).every((octet, index) => octet === network[index])) {
        if (!partialBits || (octets[fullOctets] >> (8 - partialBits)) === (network[fullOctets] >> (8 - partialBits))) return false
      }
    }
    return true
  }
  const firstWord = Number.parseInt(normalized.split(':')[0], 16)
  if (!Number.isInteger(firstWord) || firstWord < 0x2000 || firstWord > 0x3fff) return false
  const secondWord = Number.parseInt(normalized.split(':')[1] || '0', 16)
  if (firstWord === 0x2001 && (secondWord <= 0x01ff || secondWord === 0x0db8)) return false
  if (firstWord === 0x2002 || (firstWord === 0x3fff && secondWord <= 0x0fff)) return false
  return true
}

const fetchProviderImageUrl = async ({ url, signal, resolveAddress, connect = connectPinnedHttps }) => {
  let currentUrl = new URL(url)
  for (let redirectCount = 0; redirectCount <= MAX_PROVIDER_IMAGE_URL_REDIRECTS; redirectCount += 1) {
    if (currentUrl.protocol !== 'https:' || currentUrl.username || currentUrl.password) {
      throw new Error('Image Provider returned an unsafe image URL')
    }
    const addresses = await assertResolvedAddressesSafe(currentUrl.hostname, resolveAddress)
    if (signal?.aborted) throw signal.reason || new Error('Image URL download aborted')
    const nonPublicAddresses = addresses
      .map(({ address }) => String(address || '').slice(0, 64))
      .filter((address) => !isPublicImageAddress(address))
    if (nonPublicAddresses.length) {
      const host = currentUrl.hostname.slice(0, 253)
      throw new Error(`Image Provider image URL host ${host} resolves to a non-public address (${nonPublicAddresses.join(', ')})`)
    }
    const selected = addresses[0]
    const response = await connect({
      url: currentUrl.toString(),
      request: { method: 'GET', headers: {} },
      address: selected.address,
      family: selected.family,
      servername: currentUrl.hostname,
      hostHeader: currentUrl.host,
      port: Number(currentUrl.port) || 443,
      signal
    })
    const location = response.headers?.get?.('location') || ''
    if (![301, 302, 303, 307, 308].includes(Number(response.status)) || !location) return response
    cancelProviderResponseBody(response)
    if (redirectCount === MAX_PROVIDER_IMAGE_URL_REDIRECTS) throw new Error('Image Provider image URL exceeded the redirect limit')
    currentUrl = new URL(location, currentUrl)
  }
  throw new Error('Image Provider image URL exceeded the redirect limit')
}

const downloadProviderImageUrl = async ({ url, timeoutMs, signal, maxBytes, resolveAddress, connect = connectPinnedHttps }) => {
  const response = await fetchWithTimeout({
    fetchImpl: (_url, options) => fetchProviderImageUrl({
      url,
      signal: options.signal,
      resolveAddress,
      connect
    }),
    url,
    timeoutMs,
    timeoutMessage: `Image Provider image URL download timed out after ${timeoutMs}ms`,
    signal,
    options: { method: 'GET' },
    consumeResponse: async (nextResponse, controller) => {
      if (!nextResponse?.ok) {
        cancelProviderResponseBody(nextResponse)
        throw new Error(`Image Provider image URL returned HTTP ${nextResponse?.status || 'error'}`)
      }
      return readBoundedResponseBuffer(nextResponse, {
        maxBytes,
        sizeErrorMessage: 'Image Provider image URL exceeded the configured byte limit',
        controller
      })
    }
  })
  return Buffer.isBuffer(response) ? response : Buffer.from(response)
}

const probeProviderModels = async ({
  fetchImpl = globalThis.fetch,
  baseUrl,
  apiKey,
  timeoutMs,
  timeoutMessage,
  signal,
  maxJsonBytes
}) => {
  const effectiveLimits = normalizeProviderResponseLimits({ imageJsonBytes: maxJsonBytes })
  const { response, body, bodyParsed } = await fetchWithTimeout({
    fetchImpl,
    url: buildProviderEndpointUrl(baseUrl, '/models'),
    timeoutMs,
    timeoutMessage,
    signal,
    options: {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${apiKey}`
      }
    },
    consumeResponse: async (nextResponse, controller) => {
      const { parsed, body: parsedBody } = await readOptionalJsonResponse(nextResponse, controller, effectiveLimits.imageJsonBytes)
      return { response: nextResponse, body: parsedBody, bodyParsed: parsed }
    }
  })
  const status = response?.status || 'error'
  if (!response?.ok) {
    if (isOptionalModelsProbeStatus(status)) {
      return { kind: 'unavailable', status, reason: 'http_status' }
    }
    return {
      kind: 'http_error',
      status,
      classifiedError: classifyImageProviderHttpFailure(status)
    }
  }
  if (!bodyParsed || !isPlainObject(body) || (!Array.isArray(body.data) && !Array.isArray(body.models))) {
    return { kind: 'unavailable', status, reason: 'invalid_body' }
  }
  const models = extractDiscoveredModels(body, { secrets: [apiKey] })
  return { kind: 'ok', status, models }
}

const decodeProviderOutputImages = async ({
  items,
  requestedOutputCount,
  requestDeadlineMs,
  signal,
  responseLimits,
  resolveImageUrlAddress,
  connectImageUrl
}) => {
  const decodedImages = []
  for (const item of items.slice(0, requestedOutputCount)) {
    if (String(item?.b64_json || '').trim()) {
      decodedImages.push(decodeRequiredBase64Image({
        value: item.b64_json,
        fieldName: 'b64_json',
        maxBytes: responseLimits.imageBytes
      }))
      continue
    }
    const imageUrl = parseProviderImageUrl(item?.url)
    if (!imageUrl) throw new Error('Image Provider returned an output with missing image bytes (b64_json or url)')
    decodedImages.push(await downloadProviderImageUrl({
      url: imageUrl,
      timeoutMs: Math.max(1, requestDeadlineMs - Date.now()),
      signal,
      maxBytes: responseLimits.imageBytes,
      resolveAddress: resolveImageUrlAddress,
      connect: connectImageUrl
    }))
  }
  return decodedImages
}

const executeProviderImageRequest = async ({
  config,
  prompt,
  promptCompiler = null,
  targetDir,
  relativeDir,
  constraints,
  requestId,
  timeoutMs: timeoutOverrideMs,
  defaultTimeoutMs = PROVIDER_GENERATION_TIMEOUT_MS,
  referenceImages = [],
  textToImage = false,
  outputCount = REQUESTED_PROVIDER_OUTPUT_COUNT,
  traceContext = null,
  signal,
  secretService,
  fetchImpl = globalThis.fetch,
  resolveImageUrlAddress,
  connectImageUrl = connectPinnedHttps,
  now = () => new Date(),
  nowMs = () => Date.now(),
  responseLimits = {},
  recordLog = () => {}
}) => {
  const requestedOutputCount = normalizeProviderOutputCount(outputCount)
  if (textToImage ? referenceImages.length !== 0 : referenceImages.length !== 1) {
    throw new Error(textToImage ? 'Text-to-image requests cannot contain reference images' : 'Image edits require exactly one reference image')
  }
  const effectiveLimits = normalizeProviderResponseLimits(responseLimits)
  const normalizedTraceContext = normalizeImageTraceContext(traceContext)
  const recordProviderLog = (entry) => recordLog({
    ...entry,
    details: {
      ...(entry.details || {}),
      traceContext: normalizedTraceContext
    }
  })
  const runtimeConfig = resolveImageRuntimeConfig(config)
  const apiKey = secretService.getSecretValue(runtimeConfig.apiKeyRef)
  if (!apiKey) throw new Error('Image generation API key is missing')
  const baseUrl = assertProviderBaseUrl(runtimeConfig.baseUrl, 'Image Provider')
  const providerStartMs = nowMs()
  const timeoutMs = normalizeTimeoutMs(timeoutOverrideMs, defaultTimeoutMs)
  const backgroundMode = textToImage ? 'omitted' : getProviderGenerationBackgroundMode({ model: runtimeConfig.model, constraints })
  const normalizedReferenceImages = referenceImages
  const endpoint = textToImage ? '/images/generations' : '/images/edits'
  const quality = getProviderImageQuality({ model: runtimeConfig.model, constraints })
  const conditioning = createConditioningSummary({
    endpoint,
    referenceImages: normalizedReferenceImages,
    constraints,
    model: runtimeConfig.model,
    promptCompiler,
    textToImage,
    outputCount: requestedOutputCount
  })

  const buildOperationDetails = (outcome) => ({
    ...createProviderOperationDetails({
      capability: 'image',
      operation: 'provider-generate',
      config: runtimeConfig,
      configSource: 'image',
      requestId,
      outcome
    }),
    requestId,
    provider: runtimeConfig.provider,
    model: runtimeConfig.model,
    baseUrlHost: getUrlHost(baseUrl),
    endpoint,
    requestMode: conditioning.mode,
    referenceImageCount: normalizedReferenceImages.length
  })

  recordProviderLog({
    level: 'info',
    event: 'imageGeneration.provider.request.started',
    message: 'Image Provider request started',
    details: {
      ...buildOperationDetails('started'),
      ...(promptCompiler || {}),
      width: constraints.width,
      height: constraints.height,
      requestedTransparent: Boolean(constraints.transparent),
      backgroundMode,
      quality,
      ...(!textToImage ? { multipartImageField: 'image' } : {}),
      requestedOutputCount,
      timeoutMs
    }
  })

  let response
  let responseBody = {}
  const requestDeadlineMs = Date.now() + timeoutMs
  try {
    const providerRequest = textToImage
      ? buildProviderGenerationJsonRequest({ model: runtimeConfig.model, prompt, constraints, outputCount: requestedOutputCount })
      : buildProviderEditMultipartRequest({ model: runtimeConfig.model, prompt, constraints, referenceImages: normalizedReferenceImages, outputCount: requestedOutputCount })
    const headers = {
      Authorization: `Bearer ${apiKey}`,
      ...providerRequest.headers
    }
    const providerResponse = await fetchWithTimeout({
      fetchImpl,
      url: buildProviderEndpointUrl(baseUrl, endpoint),
      timeoutMs,
      timeoutMessage: `Image Provider generation timed out after ${timeoutMs}ms`,
      signal,
      options: {
        method: 'POST',
        headers,
        body: providerRequest.body
      },
      consumeResponse: async (nextResponse, controller) => ({
        response: nextResponse,
        body: nextResponse?.ok
          ? (await readOptionalJsonResponse(nextResponse, controller, effectiveLimits.imageJsonBytes)).body
          : {}
      })
    })
    response = providerResponse.response
    responseBody = providerResponse.body
  } catch (error) {
    if (signal?.aborted) throw createAbortError(signal.reason)
    if (error?.code === 'provider_response_too_large') {
      const providerError = new Error('Image Provider response exceeded the configured byte limit')
      providerError.code = 'provider_response_too_large'
      throw providerError
    }
    const isTimeout = /timed out/i.test(String(error?.message || ''))
    recordProviderLog({
      level: 'error',
      event: 'imageGeneration.provider.request.failed',
      message: 'Image Provider request failed',
      details: {
        ...buildOperationDetails('failed'),
        durationMs: nowMs() - providerStartMs,
        timeoutMs,
        errorCode: isTimeout ? 'provider_timeout' : 'provider_request_error',
        errorCauseCode: getSafeTransportCauseCode(error),
        errorMessage: sanitizeErrorMessage(error)
      }
    })
    const providerError = new Error(isTimeout
      ? `Image Provider generation timed out after ${timeoutMs}ms`
      : 'Image Provider request failed')
    providerError.code = isTimeout ? 'provider_timeout' : 'provider_request_error'
    providerError.cause = error
    throw providerError
  }

  if (!response?.ok) {
    // 非重试的失败响应同样要释放响应体，否则连接会一直挂在这里泄漏。
    cancelProviderResponseBody(response)
    const status = response?.status || 'error'
    const classifiedError = classifyImageProviderHttpFailure(status)
    const errorMessage = 'Image Provider returned an error response'
    recordProviderLog({
      level: 'error',
      event: 'imageGeneration.provider.request.failed',
      message: 'Image Provider request failed',
      details: {
        ...buildOperationDetails('failed'),
        status,
        durationMs: nowMs() - providerStartMs,
        errorCode: classifiedError.code === 'auth_failed' ? classifiedError.code : 'provider_http_error',
        errorMessage: sanitizeErrorMessage(errorMessage)
      }
    })
    const providerError = new Error(classifiedError.code === 'auth_failed'
      ? classifiedError.message
      : `Image Provider generation failed with HTTP ${status}`)
    providerError.code = classifiedError.code === 'auth_failed' ? classifiedError.code : 'provider_http_error'
    providerError.httpStatus = Number(response?.status) || 0
    throw providerError
  }

  const items = Array.isArray(responseBody?.data) ? responseBody.data : []
  if (!items.length) {
    const businessError = extractProviderBusinessError(responseBody)
    if (businessError) {
      const errorMessage = 'Image Provider returned a business error'
      recordProviderLog({
        level: 'error',
        event: 'imageGeneration.provider.request.failed',
        message: 'Image Provider returned a business error',
        details: {
          ...buildOperationDetails('failed'),
          status: response.status || 200,
          durationMs: nowMs() - providerStartMs,
          outputCount: 0,
          errorCode: 'provider_business_error',
          errorMessage
        }
      })
      throw new Error(errorMessage)
    }
    recordProviderLog({
      level: 'error',
      event: 'imageGeneration.provider.request.failed',
      message: 'Image Provider returned no outputs',
      details: {
        ...buildOperationDetails('failed'),
        status: response.status || 200,
        durationMs: nowMs() - providerStartMs,
        outputCount: 0,
        errorCode: 'provider_invalid_response',
        errorMessage: sanitizeErrorMessage('Image Provider generation returned no outputs')
      }
    })
    throw new Error('Image Provider generation returned no outputs')
  }

  let outputs
  try {
    const decodedImages = await decodeProviderOutputImages({
      items,
      requestedOutputCount,
      requestDeadlineMs,
      signal,
      responseLimits: effectiveLimits,
      resolveImageUrlAddress,
      connectImageUrl
    })
    outputs = persistDecodedOutputs({ decodedImages, targetDir, relativeDir })
  } catch (error) {
    recordProviderLog({
      level: 'error',
      event: 'imageGeneration.provider.request.failed',
      message: 'Image Provider returned invalid image bytes',
      details: {
        ...buildOperationDetails('failed'),
        status: response.status || 200,
        durationMs: nowMs() - providerStartMs,
        outputCount: 0,
        errorCode: 'provider_invalid_response',
        errorMessage: sanitizeErrorMessage(error)
      }
    })
    throw error
  }

  recordProviderLog({
    level: 'info',
    event: 'imageGeneration.provider.request.completed',
    message: 'Image Provider request completed',
    details: {
      ...buildOperationDetails('completed'),
      status: response.status || 200,
      durationMs: nowMs() - providerStartMs,
      outputCount: outputs.length
    }
  })

  return {
    ok: true,
    requestId,
    traceContext: normalizedTraceContext,
    provider: runtimeConfig.provider,
    model: runtimeConfig.model,
    generatedAt: now().toISOString(),
    conditioning,
    outputs,
    usage: {
      estimatedCostUsd: 0
    }
  }
}

module.exports = {
  cancelProviderResponseBody,
  fetchWithTimeout,
  readOptionalJsonResponse,
  decodeRequiredBase64Image,
  parseProviderImageUrl,
  isPublicImageAddress,
  fetchProviderImageUrl,
  downloadProviderImageUrl,
  probeProviderModels,
  decodeProviderOutputImages,
  executeProviderImageRequest
}
