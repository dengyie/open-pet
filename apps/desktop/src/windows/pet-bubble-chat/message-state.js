'use strict'

const { clamp } = require('./layout-geometry')
const { isWithinQuietHours, normalizeCompanionSettings } = require('../../services/companion-settings')

const MIN_TTL_MS = 6000
const MAX_TTL_MS = 30000
const MANUAL_OPEN_PROMPT = '想聊点什么？'
const MAX_DIALOGUE_ITEMS = 8
const MAX_NOTICE_ITEMS = 3
const MAX_NOTICE_BUFFER_ITEMS = 20
const DEFAULT_HISTORY_TTL_MS = 8000
const MIN_HISTORY_TTL_MS = 6000
const MAX_HISTORY_TTL_MS = 30000
const MAX_STREAM_PREVIEW_CHARS = 600
const MAX_DIALOGUE_VISIBILITY_ENTRIES = 600

const escapeHtml = (value) => String(value ?? '')
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')
  .replace(/'/g, '&#39;')

const normalizeBubbleChatSettings = (settings = {}) => ({
  enabled: settings.enabled !== false,
  autoPopup: settings.autoPopup !== false,
  autoHide: settings.autoHide !== false,
  pinOnInteraction: settings.pinOnInteraction !== false
})

const calculateBubbleTtlMs = ({ text = '', ttlMs = 0, source = '' } = {}) => {
  const requested = Number(ttlMs)
  if (Number.isFinite(requested) && requested > 0) return clamp(Math.round(requested), MIN_TTL_MS, MAX_TTL_MS)
  const isDialogue = String(source || '').trim() === 'ai'
  const base = isDialogue ? 8600 : 5200
  const perChar = isDialogue ? 95 : 85
  const min = isDialogue ? 9000 : MIN_TTL_MS
  const max = isDialogue ? 24000 : 18000
  return clamp(base + Math.min(String(text || '').length, 180) * perChar, min, max)
}

const normalizeMessagePayload = (payload = {}) => {
  const text = String(payload.text || '').trim().replace(/\s+/g, ' ')
  if (!text) return null
  return {
    text: text.slice(0, 1000),
    source: String(payload.source || '').trim().slice(0, 120),
    sourceSurface: String(payload.sourceSurface || payload.source || '').trim().slice(0, 120),
    ttlMs: calculateBubbleTtlMs({ text, ttlMs: payload.ttlMs, source: payload.source }),
    petPackId: String(payload.petPackId || '').trim(),
    createdAt: typeof payload.createdAt === 'string' && payload.createdAt ? payload.createdAt : new Date().toISOString()
  }
}

const classifyBubbleChatKind = ({ source } = {}) => {
  const normalizedSource = String(source || '').trim()
  if (
    normalizedSource === 'ai' ||
    normalizedSource.startsWith('ai:') ||
    normalizedSource === 'pet' ||
    normalizedSource.startsWith('pet-') ||
    normalizedSource.startsWith('pet:')
  ) {
    return 'dialogue'
  }
  return 'notice'
}

const createBubbleItemId = ({ kind, source, createdAt, text }) => {
  const seed = `${kind}:${source || ''}:${createdAt || ''}:${text || ''}`
  let hash = 0
  for (let index = 0; index < seed.length; index += 1) {
    hash = ((hash << 5) - hash + seed.charCodeAt(index)) | 0
  }
  return `bubble:${kind}:${Math.abs(hash).toString(36)}`
}

const normalizeSourceLabel = ({ source = '' } = {}) => {
  const normalizedSource = String(source || '').trim()
  if (normalizedSource.startsWith('plugin:openpet.agent-awareness')) return 'Codex'
  return ''
}

const createBubbleRequestId = () => `chat-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`

const normalizeBubbleChatItem = (payload = {}) => {
  const message = normalizeMessagePayload(payload)
  if (!message) return null
  const kind = payload.kind === 'dialogue' || payload.kind === 'notice'
    ? payload.kind
    : classifyBubbleChatKind({ source: message.source })
  const role = ['user', 'pet', 'system'].includes(payload.role)
    ? payload.role
    : (kind === 'dialogue' ? 'pet' : 'system')
  const createdAt = message.createdAt
  return {
    id: typeof payload.id === 'string' && payload.id ? payload.id : createBubbleItemId({ kind, source: message.source, createdAt, text: message.text }),
    kind,
    role,
    text: message.text,
    source: message.source || (kind === 'dialogue' ? 'ai' : 'pet'),
    sourceLabel: normalizeSourceLabel({ source: message.source }),
    sourceSurface: message.sourceSurface || message.source || (kind === 'dialogue' ? 'ai' : 'pet'),
    createdAt,
    conversationId: typeof payload.conversationId === 'string' ? payload.conversationId : '',
    messageId: typeof payload.messageId === 'string' ? payload.messageId : '',
    requestId: typeof payload.requestId === 'string' ? payload.requestId.slice(0, 120) : '',
    status: ['sending', 'sent', 'failed'].includes(payload.status) ? payload.status : 'sent',
    ttlMs: message.ttlMs,
    petPackId: message.petPackId
  }
}

const normalizeConversationMessage = (message = {}, index = 0) => {
  if (!['user', 'assistant'].includes(message?.role)) return null
  const text = String(message.content || '').trim().replace(/\s+/g, ' ')
  if (!text) return null
  const createdAt = typeof message.createdAt === 'string' && message.createdAt ? message.createdAt : new Date().toISOString()
  return {
    id: `dialogue:${message.id || index}`,
    kind: 'dialogue',
    role: message.role === 'user' ? 'user' : 'pet',
    text: text.slice(0, 1000),
    source: message.role === 'user' ? 'user' : 'ai',
    createdAt,
    conversationId: typeof message.conversationId === 'string' ? message.conversationId : '',
    messageId: typeof message.id === 'string' ? message.id : '',
    requestId: typeof message.requestId === 'string' ? message.requestId.slice(0, 120) : '',
    status: 'sent'
  }
}

const createDialogueItemsFromMessages = (messages = []) => (
  (Array.isArray(messages) ? messages : [])
    .map((message, index) => normalizeConversationMessage(message, index))
    .filter(Boolean)
    .slice(-MAX_DIALOGUE_ITEMS)
)

const sortBubbleItems = (items = []) => [...items].sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')))
const getLatestBubbleItem = (items = [], fallback = null) => items.at(-1) || fallback || null
const getCurrentDialogueItems = (items = []) => (
  (Array.isArray(items) ? items : [])
    .filter((item) => item?.kind === 'dialogue' && item.text)
    .slice(-MAX_DIALOGUE_ITEMS)
)

const createPendingUserItemId = () => `pending-user:${Date.now().toString(36)}:${Math.random().toString(36).slice(2, 10)}`

const normalizePendingUserMessage = (payload = {}) => {
  const text = String(payload.text || '').trim().replace(/\s+/g, ' ')
  if (!text) return null
  return {
    id: typeof payload.id === 'string' && payload.id ? payload.id : createPendingUserItemId(),
    text: text.slice(0, 1000),
    createdAt: typeof payload.createdAt === 'string' && payload.createdAt ? payload.createdAt : new Date().toISOString(),
    requestId: typeof payload.requestId === 'string' ? payload.requestId.slice(0, 120) : '',
    status: ['queued', 'sending', 'pending-merge'].includes(payload.status) ? payload.status : 'queued'
  }
}

const normalizeStreamState = (payload = {}) => {
  const status = ['started', 'streaming', 'completed', 'canceled', 'failed'].includes(payload.status)
    ? payload.status
    : 'streaming'
  const fullPartialReply = String(payload.partialReply || '')
  const partialReply = fullPartialReply.slice(-MAX_STREAM_PREVIEW_CHARS)
  return {
    requestId: typeof payload.requestId === 'string' ? payload.requestId.slice(0, 120) : '',
    conversationId: typeof payload.conversationId === 'string' ? payload.conversationId.slice(0, 240) : '',
    petPackId: typeof payload.petPackId === 'string' ? payload.petPackId.slice(0, 160) : '',
    entrypoint: typeof payload.entrypoint === 'string' ? payload.entrypoint.slice(0, 80) : '',
    status,
    partialReply,
    partialReplyChars: Number.isFinite(Number(payload.partialReplyChars)) ? Number(payload.partialReplyChars) : fullPartialReply.length,
    chunkCount: Number.isFinite(Number(payload.chunkCount)) ? Number(payload.chunkCount) : 0,
    canCancel: payload.canCancel === true && (status === 'started' || status === 'streaming'),
    errorMessage: typeof payload.errorMessage === 'string' ? payload.errorMessage.slice(0, 240) : ''
  }
}

const isActiveStreamState = (streaming = {}) => (
  streaming?.status === 'started' || streaming?.status === 'streaming'
)

const createPendingBubbleItem = (pendingMessage = {}) => ({
  id: pendingMessage.id,
  kind: 'dialogue',
  role: 'user',
  text: pendingMessage.text,
  source: 'user',
  sourceSurface: 'bubble-chat',
  createdAt: pendingMessage.createdAt,
  conversationId: '',
  messageId: '',
  requestId: pendingMessage.requestId || '',
  status: pendingMessage.status === 'pending-merge'
    ? 'failed'
    : (pendingMessage.status === 'sending' ? 'sending' : 'sent'),
  flowState: pendingMessage.status
})

const normalizeNoticeItems = (noticeItems = []) => (
  (Array.isArray(noticeItems) ? noticeItems : [])
    .map((item) => normalizeBubbleChatItem({ ...item, kind: 'notice', role: item.role || 'system' }))
    .filter(Boolean)
    .slice(-MAX_NOTICE_BUFFER_ITEMS)
)

const appendNoticeItem = (noticeItems = [], item) => {
  const base = Array.isArray(noticeItems) ? noticeItems : []
  const normalized = item?.kind === 'notice'
    ? item
    : normalizeBubbleChatItem({ ...item, kind: 'notice', role: item?.role || 'system' })
  if (!normalized) return base.slice(-MAX_NOTICE_BUFFER_ITEMS)
  return [...base, normalized].slice(-MAX_NOTICE_BUFFER_ITEMS)
}

const normalizeTransientDialogueItems = (transientDialogueItems = []) => (
  (Array.isArray(transientDialogueItems) ? transientDialogueItems : [])
    .map((item) => normalizeBubbleChatItem({ ...item, kind: 'dialogue', role: item.role || 'pet' }))
    .filter(Boolean)
    .slice(-MAX_DIALOGUE_ITEMS)
)

const upsertTransientDialogueItem = (transientDialogueItems = [], item) => {
  const base = Array.isArray(transientDialogueItems) ? transientDialogueItems : []
  const normalized = item?.kind === 'dialogue'
    ? item
    : normalizeBubbleChatItem({ ...item, kind: 'dialogue', role: item?.role || 'pet' })
  if (!normalized) return base.slice(-MAX_DIALOGUE_ITEMS)
  return [
    ...base.filter((existing) => existing.id !== normalized.id),
    normalized
  ].slice(-MAX_DIALOGUE_ITEMS)
}

const buildBubbleChatItems = ({ conversationMessages = [], noticeItems = [] } = {}) => {
  const dialogueItems = createDialogueItemsFromMessages(conversationMessages)
  const notices = (Array.isArray(noticeItems) ? noticeItems : [])
    .map((item) => normalizeBubbleChatItem({ ...item, kind: 'notice', role: item.role || 'system' }))
    .filter(Boolean)
    .slice(-MAX_NOTICE_ITEMS)
  return sortBubbleItems([...dialogueItems, ...notices])
}

const createManualOpenMessage = () => ({
  kind: 'dialogue',
  role: 'pet',
  text: MANUAL_OPEN_PROMPT,
  source: 'Pet',
  ttlMs: 0,
  petPackId: '',
  createdAt: new Date().toISOString()
})

const getDialogueVisibilityKey = (item = {}) => item.messageId || item.id || `${item.role}:${item.createdAt}:${item.text}`

const normalizeLastUserMessage = (lastUserMessage, fallback = null) => (
  lastUserMessage && typeof lastUserMessage === 'object'
    ? {
        text: String(lastUserMessage.text || '').trim().slice(0, 1000),
        createdAt: typeof lastUserMessage.createdAt === 'string' && lastUserMessage.createdAt ? lastUserMessage.createdAt : new Date().toISOString()
      }
    : fallback
)

const normalizeVoiceUtterancePayload = ({ message, rawRequestId = '', companionSettings, now = new Date() } = {}) => {
  if (!message || message.role === 'user' || !message.text) return null
  const currentTime = now instanceof Date ? now : new Date()
  const companion = normalizeCompanionSettings(companionSettings)
  if (!companion.enabled || !companion.voice?.enabled || isWithinQuietHours(companion, currentTime)) return null
  const text = String(message.text || '').trim().slice(0, 240)
  if (!text) return null
  const timestamp = currentTime.getTime()
  const rawId = String(rawRequestId || message.id || `${timestamp}`).replace(/[^a-zA-Z0-9:_-]/g, '-').slice(0, 110)
  const signalId = `voice:${rawId || timestamp}`
  const safeSource = String(message.source || 'pet-speech').replace(/[^a-zA-Z0-9:_-]/g, '-').slice(0, 63) || 'pet-speech'
  const durationMs = clamp(Math.max(2000, text.length * 160), 2000, 30000)
  return {
    utterance: {
      id: signalId,
      text,
      language: companion.voice.language,
      volume: companion.voice.volume
    },
    leaseRequest: {
      ownerId: 'pet-bubble-chat',
      role: 'desktop-pet',
      source: safeSource,
      clipId: 'tts-utterance',
      signalId,
      durationMs
    }
  }
}

module.exports = {
  MIN_TTL_MS,
  MAX_TTL_MS,
  MANUAL_OPEN_PROMPT,
  MAX_DIALOGUE_ITEMS,
  MAX_NOTICE_ITEMS,
  MAX_NOTICE_BUFFER_ITEMS,
  DEFAULT_HISTORY_TTL_MS,
  MIN_HISTORY_TTL_MS,
  MAX_HISTORY_TTL_MS,
  MAX_STREAM_PREVIEW_CHARS,
  MAX_DIALOGUE_VISIBILITY_ENTRIES,
  escapeHtml,
  normalizeBubbleChatSettings,
  calculateBubbleTtlMs,
  normalizeMessagePayload,
  classifyBubbleChatKind,
  createBubbleItemId,
  normalizeSourceLabel,
  createBubbleRequestId,
  normalizeBubbleChatItem,
  normalizeConversationMessage,
  createDialogueItemsFromMessages,
  sortBubbleItems,
  getLatestBubbleItem,
  getCurrentDialogueItems,
  createPendingUserItemId,
  normalizePendingUserMessage,
  normalizeStreamState,
  isActiveStreamState,
  createPendingBubbleItem,
  normalizeNoticeItems,
  appendNoticeItem,
  normalizeTransientDialogueItems,
  upsertTransientDialogueItem,
  buildBubbleChatItems,
  createManualOpenMessage,
  getDialogueVisibilityKey,
  normalizeLastUserMessage,
  normalizeVoiceUtterancePayload
}
