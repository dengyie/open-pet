import { createRequire } from 'node:module'
import {
  BEHAVIOR_TOOL_NAME,
  DISPLAY_MODES,
  LEGACY_BEHAVIOR_TOOL_NAME,
  StructuredToolArgumentsError,
  assertProviderByteLimit,
  createProviderResponseParseError,
  createProviderResponseTooLargeError,
  createTimeoutError,
  isPlainObject,
  raceWithLinkedAbort
} from './config-helpers.js'

const require = createRequire(import.meta.url)

const { readBoundedResponseBuffer, cancelResponseBodyQuietly } = require('../../../../../packages/shared/runtime/bounded-response-body.cjs')
const { normalizeProviderResponseLimits } = require('../../../../../packages/shared/runtime/provider-response-limits.cjs')
const { uniqueModelIds } = require('../../../../../packages/shared/runtime/provider-model-catalog.cjs')

const PROVIDER_RESPONSE_SNIFF_CHAR_LIMIT = 8192

const parseBehaviorToolArguments = (value) => {
  if (!value || typeof value !== 'string') return null
  try {
    const parsed = JSON.parse(value)
    if (!isPlainObject(parsed)) return null
    const intent = {
      intent: typeof parsed.intent === 'string' ? parsed.intent : '',
      actionId: typeof parsed.actionId === 'string' ? parsed.actionId : '',
      confidence: Number.isFinite(Number(parsed.confidence)) ? Number(parsed.confidence) : 0,
      bubbleText: typeof parsed.bubbleText === 'string' ? parsed.bubbleText : ''
    }
    if (typeof parsed.reason === 'string') intent.reason = parsed.reason
    if (DISPLAY_MODES.includes(parsed.displayMode)) intent.displayMode = parsed.displayMode
    return intent
  } catch (_) {
    return null
  }
}

const parseBehaviorIntent = (message = {}) => {
  const toolCalls = Array.isArray(message.tool_calls) ? message.tool_calls : []
  for (const toolCall of toolCalls) {
    if (![BEHAVIOR_TOOL_NAME, LEGACY_BEHAVIOR_TOOL_NAME].includes(toolCall?.function?.name)) continue
    const intent = parseBehaviorToolArguments(toolCall.function.arguments)
    if (intent) return intent
  }
  return null
}

const parseChatResult = (data) => {
  const message = data?.choices?.[0]?.message || {}
  const behaviorIntent = parseBehaviorIntent(message)
  const reply = typeof message.content === 'string' ? message.content.trim() : ''
  const fallbackReply = behaviorIntent?.bubbleText?.trim() || ''
  if (!reply && !fallbackReply) {
    throw new Error('AI provider returned an empty response')
  }
  return {
    reply: reply || fallbackReply,
    behaviorIntent
  }
}

const parseNamedToolCall = (data, toolName) => {
  const message = data?.choices?.[0]?.message || {}
  const calls = Array.isArray(message.tool_calls) ? message.tool_calls : []
  const match = calls.find((call) => call?.function?.name === toolName)
  if (!match) throw new StructuredToolArgumentsError(`AI provider did not return required tool call: ${toolName}`)
  try {
    const parsed = JSON.parse(String(match.function.arguments || ''))
    if (!isPlainObject(parsed)) throw new Error('arguments must be an object')
    return parsed
  } catch (_) {
    throw new StructuredToolArgumentsError(`AI provider returned invalid tool arguments for ${toolName}`)
  }
}

const validateStructuredToolDefinition = (tool) => {
  if (!isPlainObject(tool) || tool.type !== 'function' || !isPlainObject(tool.function)) {
    throw new Error('Structured AI completion requires one function tool')
  }
  const toolName = typeof tool.function.name === 'string' ? tool.function.name.trim() : ''
  if (!toolName || !/^[a-zA-Z0-9_-]{1,80}$/.test(toolName)) {
    throw new Error('Structured AI completion tool name is invalid')
  }
  return toolName
}

const getProviderResponseContentType = (response) => (
  String(response?.headers?.get?.('content-type') || '').trim().toLowerCase()
)

const hasReadableStreamBody = (body) => Boolean(
  body && (
    typeof body.getReader === 'function' ||
    typeof body[Symbol.asyncIterator] === 'function'
  )
)

const classifyProviderResponse = (response) => {
  const contentType = getProviderResponseContentType(response)
  if (contentType.includes('text/event-stream')) return 'sse'
  if (contentType || !hasReadableStreamBody(response?.body)) return 'json'
  return 'sse'
}

const readStreamTextChunks = async function * (body, linkedSignal = null, maxBytes = Infinity) {
  if (!body) return
  let totalBytes = 0
  if (typeof body.getReader === 'function') {
    const reader = body.getReader()
    const decoder = new TextDecoder()
    let reachedEnd = false
    try {
      while (true) {
        const { done, value } = await raceWithLinkedAbort(reader.read(), linkedSignal)
        if (done) {
          reachedEnd = true
          break
        }
        totalBytes += value?.byteLength || 0
        assertProviderByteLimit(totalBytes, maxBytes, linkedSignal)
        yield decoder.decode(value, { stream: true })
      }
      const tail = decoder.decode()
      if (tail) yield tail
    } finally {
      if (!reachedEnd) {
        try {
          Promise.resolve(reader.cancel()).catch(() => {})
        } catch (_) {
          // Preserve the original stream result or failure when cleanup is already complete.
        }
      }
      reader.releaseLock?.()
    }
    return
  }
  const iterator = body[Symbol.asyncIterator]?.()
  if (!iterator) return
  let reachedEnd = false
  // Hoisted decoder: a per-chunk TextDecoder/toString treats every chunk as a fresh
  // stream, so a multi-byte UTF-8 character split across two chunks mojibakes.
  const decoder = new TextDecoder()
  try {
    while (true) {
      const { done, value: chunk } = await raceWithLinkedAbort(iterator.next(), linkedSignal)
      if (done) {
        reachedEnd = true
        break
      }
      if (Buffer.isBuffer(chunk) || chunk instanceof Uint8Array) {
        totalBytes += chunk.byteLength
        assertProviderByteLimit(totalBytes, maxBytes, linkedSignal)
        yield decoder.decode(chunk, { stream: true })
      } else {
        const text = String(chunk || '')
        totalBytes += Buffer.byteLength(text, 'utf8')
        assertProviderByteLimit(totalBytes, maxBytes, linkedSignal)
        yield text
      }
    }
    const tail = decoder.decode()
    if (tail) yield tail
  } finally {
    if (!reachedEnd) {
      try {
        Promise.resolve(iterator.return?.()).catch(() => {})
      } catch (_) {
        // Preserve the original stream result or failure when cleanup is already complete.
      }
    }
  }
}

const parseOpenAiStreamLine = (line) => {
  const trimmed = String(line || '').trim()
  if (!trimmed || !trimmed.startsWith('data:')) return null
  const payload = trimmed.slice(5).trim()
  if (!payload || payload === '[DONE]') return { done: true }
  let parsed
  try {
    parsed = JSON.parse(payload)
  } catch (_) {
    // A malformed data frame means the streamed reply is incomplete. Treating
    // it as an ignorable line would let later frames finalize a reply with
    // silently missing content.
    throw createProviderResponseParseError()
  }
  const choice = Array.isArray(parsed.choices) ? parsed.choices[0] : null
  return {
    delta: typeof choice?.delta?.content === 'string' ? choice.delta.content : '',
    finishReason: typeof choice?.finish_reason === 'string' ? choice.finish_reason : ''
  }
}

const extractDiscoveredModelIds = (body, { secrets = [], sort = true } = {}) => {
  const entries = Array.isArray(body?.data) ? body.data : []
  return uniqueModelIds(
    entries.map((entry) => (typeof entry?.id === 'string' ? entry.id : '')),
    { secrets, sort }
  )
}

const readJsonBody = async (response, linkedSignal = null, maxBytes = Infinity) => {
  if (!response) {
    return { ok: false, body: {} }
  }
  try {
    const buffer = await raceWithLinkedAbort(readBoundedResponseBuffer(response, {
      maxBytes,
      sizeErrorMessage: 'AI provider response exceeded the configured byte limit',
      controller: linkedSignal
    }), linkedSignal)
    return { ok: true, body: JSON.parse(buffer.toString('utf8').replace(/^\uFEFF/, '')) }
  } catch (error) {
    if (
      error?.code === 'RESPONSE_BODY_TOO_LARGE' ||
      error?.providerCode === 'response_too_large' ||
      error?.name === 'ProviderResponseTooLargeError'
    ) {
      throw createProviderResponseTooLargeError()
    }
    if (error?.name === 'AbortError' || error?.name === 'TimeoutError') throw error
    return { ok: false, body: {} }
  } finally {
    // Bounded reads that end early leave the socket body unconsumed; cancel it
    // so the underlying connection is released instead of lingering.
    if (typeof response?.body?.cancel === 'function') cancelResponseBodyQuietly(response)
  }
}

const sniffProviderResponseBody = async (body, linkedSignal, fallbackMode, maxBytes) => {
  const iterator = readStreamTextChunks(body, linkedSignal, maxBytes)[Symbol.asyncIterator]()
  const prefetchedChunks = []
  let prefix = ''
  let reachedEnd = false

  while (prefix.length < PROVIDER_RESPONSE_SNIFF_CHAR_LIMIT) {
    const next = await iterator.next()
    if (next.done) {
      reachedEnd = true
      break
    }
    const chunk = String(next.value || '')
    prefetchedChunks.push(chunk)
    prefix += chunk
    const firstContent = prefix.replace(/^\uFEFF/, '').trimStart()
    if (firstContent) {
      let mode = fallbackMode
      if (firstContent.startsWith('{') || firstContent.startsWith('[')) mode = 'json'
      else if (/^(?::|(?:data|event|id|retry)\s*:)/i.test(firstContent)) mode = 'sse'
      return {
        mode,
        prefetchedChunks,
        iterator,
        reachedEnd
      }
    }
  }

  return { mode: fallbackMode, prefetchedChunks, iterator, reachedEnd }
}

const readSniffedJsonBody = async ({ prefetchedChunks, iterator, reachedEnd }, linkedSignal) => {
  let text = prefetchedChunks.join('')
  try {
    while (!reachedEnd) {
      const next = await raceWithLinkedAbort(iterator.next(), linkedSignal)
      if (next.done) {
        reachedEnd = true
        break
      }
      text += String(next.value || '')
    }
    return JSON.parse(text.replace(/^\uFEFF/, ''))
  } catch (error) {
    if (error?.name === 'ProviderResponseTooLargeError') throw error
    if (error?.name === 'AbortError' || error?.name === 'TimeoutError') throw error
    throw createProviderResponseParseError()
  }
}

const replayPrefetchedTextChunks = async function * ({ prefetchedChunks, iterator, reachedEnd }) {
  let exhausted = reachedEnd
  try {
    for (const chunk of prefetchedChunks) yield chunk
    while (!exhausted) {
      const next = await iterator.next()
      if (next.done) {
        exhausted = true
        break
      }
      yield next.value
    }
  } finally {
    if (!exhausted) {
      try {
        await iterator.return?.()
      } catch (_) {
        // Preserve the original stream result or failure during cleanup.
      }
    }
  }
}

const consumeOpenAiSseStream = async ({
  streamChunks,
  linkedSignal = null,
  replyBytesLimit = Infinity,
  onDelta = null,
  state = null
} = {}) => {
  const streamState = state || { reply: '', replyBytes: 0, chunkCount: 0, finishReason: '' }
  let buffer = ''
  let done = false
  const consumeLine = (line) => {
    const event = parseOpenAiStreamLine(line)
    if (!event) return false
    if (event.done) return true
    if (event.finishReason) streamState.finishReason = event.finishReason
    if (!event.delta) return false
    const deltaBytes = Buffer.byteLength(event.delta, 'utf8')
    assertProviderByteLimit(streamState.replyBytes + deltaBytes, replyBytesLimit, linkedSignal)
    streamState.replyBytes += deltaBytes
    streamState.chunkCount += 1
    streamState.reply += event.delta
    if (typeof onDelta === 'function') onDelta(event.delta)
    return false
  }
  for await (const textChunk of streamChunks) {
    if (linkedSignal?.signal?.aborted) {
      if (linkedSignal.isTimeout?.()) throw createTimeoutError()
      const abortError = new Error('AI provider stream aborted')
      abortError.name = 'AbortError'
      throw abortError
    }
    buffer += textChunk
    const lines = buffer.split(/\r?\n/)
    buffer = lines.pop() || ''
    for (const line of lines) {
      if (consumeLine(line)) {
        done = true
        break
      }
    }
    if (done) break
  }
  if (!done && buffer) consumeLine(buffer)
  if (!streamState.reply.trim()) throw new Error('AI provider returned an empty response')
  return {
    reply: streamState.reply,
    chunkCount: streamState.chunkCount,
    finishReason: streamState.finishReason
  }
}

export {
  PROVIDER_RESPONSE_SNIFF_CHAR_LIMIT,
  StructuredToolArgumentsError,
  classifyProviderResponse,
  consumeOpenAiSseStream,
  extractDiscoveredModelIds,
  getProviderResponseContentType,
  hasReadableStreamBody,
  normalizeProviderResponseLimits,
  parseBehaviorIntent,
  parseBehaviorToolArguments,
  parseChatResult,
  parseNamedToolCall,
  parseOpenAiStreamLine,
  readJsonBody,
  readSniffedJsonBody,
  readStreamTextChunks,
  replayPrefetchedTextChunks,
  sniffProviderResponseBody,
  validateStructuredToolDefinition
}
