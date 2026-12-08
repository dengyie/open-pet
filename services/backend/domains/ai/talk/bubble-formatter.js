import { normalizeString } from './prompt-compiler.js'

const MAX_BUBBLE_SEGMENTS = 4
const MAX_BUBBLE_SEGMENT_CHARS = 72

const normalizeProviderText = (value) => (typeof value === 'string' ? value : '')

const sanitizeProviderBaseUrl = (value) => normalizeString(value).slice(0, 500)

const normalizeBubbleDisplayMode = (value) => normalizeString(value).slice(0, 40)

const sanitizeDiagnosticText = (value) => String(value || '')
  .replace(/\bsk-[A-Za-z0-9_-]{8,}\b/g, '[redacted-secret]')
  .slice(0, 240)

const splitReplyIntoBubbleSegments = (reply) => {
  const text = normalizeString(reply).replace(/\s+/g, ' ')
  if (!text) return []
  const sentences = text
    .split(/(?<=[.!?。！？；;])\s*/u)
    .map((segment) => segment.trim())
    .filter(Boolean)
  const sourceSegments = sentences.length ? sentences : [text]
  const segments = []
  for (const source of sourceSegments) {
    if (segments.length >= MAX_BUBBLE_SEGMENTS) break
    if (source.length <= MAX_BUBBLE_SEGMENT_CHARS) {
      segments.push(source)
      continue
    }
    segments.push(`${source.slice(0, MAX_BUBBLE_SEGMENT_CHARS - 3)}...`)
  }
  return segments
}

const createReplyBubble = ({ reply, behaviorIntent } = {}) => {
  if (behaviorIntent?.displayMode === 'none') {
    return { text: '', segments: [], displayMode: 'none', source: 'behavior-intent' }
  }
  const preferred = normalizeString(behaviorIntent?.bubbleText)
  const source = preferred ? 'behavior-intent' : 'assistant-reply'
  const segments = preferred
    ? splitReplyIntoBubbleSegments(preferred)
    : splitReplyIntoBubbleSegments(reply)
  return {
    text: segments[0] || '',
    segments,
    displayMode: behaviorIntent?.displayMode || 'bubble',
    source
  }
}

const splitLongBubbleChunk = (value, maxChars = MAX_BUBBLE_SEGMENT_CHARS) => {
  const text = normalizeString(value).replace(/\s+/g, ' ')
  if (!text) return []
  if (text.length <= maxChars) return [text]
  const segments = []
  let remaining = text
  while (remaining.length > maxChars && segments.length < MAX_BUBBLE_SEGMENTS) {
    const window = remaining.slice(0, maxChars + 1)
    const preferredBreak = Math.max(
      window.lastIndexOf('，'),
      window.lastIndexOf(','),
      window.lastIndexOf('、'),
      window.lastIndexOf(' '),
      window.lastIndexOf('：'),
      window.lastIndexOf(':')
    )
    const breakIndex = preferredBreak >= Math.floor(maxChars * 0.5) ? preferredBreak + 1 : maxChars
    const piece = normalizeString(remaining.slice(0, breakIndex))
    if (piece) segments.push(piece)
    remaining = normalizeString(remaining.slice(breakIndex))
  }
  if (remaining && segments.length < MAX_BUBBLE_SEGMENTS) segments.push(remaining)
  if (remaining && segments.length >= MAX_BUBBLE_SEGMENTS) {
    segments[MAX_BUBBLE_SEGMENTS - 1] = normalizeString(`${segments[MAX_BUBBLE_SEGMENTS - 1].slice(0, Math.max(0, maxChars - 3))}...`)
  }
  return segments.filter(Boolean)
}

const createBubbleSegments = (reply, maxSegments = MAX_BUBBLE_SEGMENTS, maxChars = MAX_BUBBLE_SEGMENT_CHARS) => {
  const normalized = normalizeString(reply).replace(/\s+/g, ' ')
  if (!normalized) return []
  const sentenceCandidates = normalized.match(/[^。！？!?;\n]+[。！？!?;]?/g) || [normalized]
  const segments = []
  let current = ''
  const flushCurrent = () => {
    const piece = normalizeString(current)
    if (piece) segments.push(piece)
    current = ''
  }
  for (const rawCandidate of sentenceCandidates) {
    const candidate = normalizeString(rawCandidate)
    if (!candidate) continue
    const next = current ? `${current} ${candidate}` : candidate
    if (next.length <= maxChars) {
      current = next
      continue
    }
    if (current) flushCurrent()
    if (candidate.length <= maxChars) {
      current = candidate
      continue
    }
    const splitCandidates = splitLongBubbleChunk(candidate, maxChars)
    for (const piece of splitCandidates) {
      if (segments.length >= maxSegments) break
      segments.push(piece)
    }
    if (segments.length >= maxSegments) break
  }
  if (segments.length < maxSegments && current) flushCurrent()
  const limited = segments.filter(Boolean).slice(0, maxSegments)
  if (!limited.length) return [normalized.slice(0, maxChars)]
  if (segments.length > maxSegments) {
    limited[maxSegments - 1] = normalizeString(`${limited[maxSegments - 1].slice(0, Math.max(0, maxChars - 3))}...`)
  }
  return limited
}

const summarizeBehavior = (value = {}) => ({
  intent: normalizeString(value?.intent),
  actionId: normalizeString(value?.actionId),
  confidence: Number.isFinite(Number(value?.confidence)) ? Number(value.confidence) : 0,
  matched: Boolean(value?.matched),
  type: normalizeString(value?.type),
  ruleId: normalizeString(value?.ruleId),
  reason: sanitizeDiagnosticText(value?.reason || ''),
  displayMode: normalizeBubbleDisplayMode(value?.displayMode)
})

export {
  MAX_BUBBLE_SEGMENTS,
  MAX_BUBBLE_SEGMENT_CHARS,
  createBubbleSegments,
  createReplyBubble,
  normalizeBubbleDisplayMode,
  normalizeProviderText,
  sanitizeDiagnosticText,
  sanitizeProviderBaseUrl,
  splitLongBubbleChunk,
  splitReplyIntoBubbleSegments,
  summarizeBehavior
}
