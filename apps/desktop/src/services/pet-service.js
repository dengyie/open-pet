const PET_SAY = 'pet:say'
const PET_ACTION = 'pet:action'
const PET_EVENT = 'pet:event'
const { createCompanionIntentBroker } = require('./companion-intent-broker-service')
const { STATUSES } = require('./companion-intent-policy')

const createPetRequestId = () => `pet-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`

const normalizeText = (value) => String(value || '').trim()

const normalizeSourceSurface = ({ sourceSurface, source }) => {
  const normalizedSurface = normalizeText(sourceSurface).slice(0, 120)
  if (normalizedSurface) return normalizedSurface
  return normalizeText(source).slice(0, 120)
}

const PET_ACTION_RUNTIME_OPTION_KEYS = [
  'autoBlink',
  'physicsEnabled',
  'lookAtEnabled',
  'lipSyncEnabled',
  'autonomousMicroLife',
  'debugOverlay'
]
const MAX_PARAMETER_OVERRIDE_ENTRIES = 32

const isPlainObject = (value) => Boolean(value && typeof value === 'object' && !Array.isArray(value))

const toFiniteScalar = (value) => {
  if (value === null || value === undefined || value === '' || typeof value === 'boolean' || typeof value === 'object') {
    return null
  }
  const numeric = Number(value)
  return Number.isFinite(numeric) ? numeric : null
}

const clampNumber = (value, min, max) => Math.max(min, Math.min(max, value))

const sanitizeBoundedVector = (raw, min, max) => {
  if (!isPlainObject(raw)) return null
  const x = toFiniteScalar(raw.x)
  const y = toFiniteScalar(raw.y)
  if (x === null || y === null) return null
  return { x: clampNumber(x, min, max), y: clampNumber(y, min, max) }
}

const sanitizePetActionPreviewOptions = (input = {}) => {
  if (!isPlainObject(input)) return {}
  const out = {}
  if (typeof input.expression === 'string') {
    const expr = normalizeText(input.expression).slice(0, 128)
    if (expr) out.expression = expr
  }
  const lookAt = sanitizeBoundedVector(input.lookAt, -1, 1)
  if (lookAt) out.lookAt = lookAt
  const facingNum = toFiniteScalar(input.facing)
  if (facingNum !== null && facingNum !== 0) {
    out.facing = facingNum < 0 ? -1 : 1
  }
  const physicsImpulse = sanitizeBoundedVector(input.physicsImpulse, -30, 30)
  if (physicsImpulse) out.physicsImpulse = physicsImpulse
  if (isPlainObject(input.motionState)) {
    const motionState = {}
    const landingImpact = toFiniteScalar(input.motionState.landingImpact)
    if (landingImpact !== null) motionState.landingImpact = clampNumber(landingImpact, 0, 1)
    const petting = toFiniteScalar(input.motionState.petting)
    if (petting !== null) motionState.petting = clampNumber(petting, 0, 1)
    const dizzy = toFiniteScalar(input.motionState.dizzy)
    if (dizzy !== null) motionState.dizzy = clampNumber(dizzy, 0, 1)
    if (typeof input.motionState.moving === 'boolean') {
      motionState.moving = input.motionState.moving
    }
    if (typeof input.motionState.airborne === 'boolean') {
      motionState.airborne = input.motionState.airborne
    }
    const velocityX = toFiniteScalar(input.motionState.velocityX)
    if (velocityX !== null) motionState.velocityX = clampNumber(velocityX, -3000, 3000)
    const velocityY = toFiniteScalar(input.motionState.velocityY)
    if (velocityY !== null) motionState.velocityY = clampNumber(velocityY, -3000, 3000)
    if (Object.keys(motionState).length > 0) out.motionState = motionState
  }
  if (isPlainObject(input.parameterOverrides)) {
    const parameterOverrides = {}
    let count = 0
    for (const [rawKey, rawValue] of Object.entries(input.parameterOverrides)) {
      if (count >= MAX_PARAMETER_OVERRIDE_ENTRIES) break
      const key = typeof rawKey === 'string' ? rawKey.trim().slice(0, 128) : ''
      if (!key || key === '__proto__' || key === 'constructor' || key === 'prototype') continue
      const num = toFiniteScalar(rawValue)
      if (num === null) continue
      parameterOverrides[key] = num
      count += 1
    }
    if (count > 0) out.parameterOverrides = parameterOverrides
  }
  if (input.resetOverrides === true) {
    out.resetOverrides = true
  }
  if (isPlainObject(input.runtimeOptions)) {
    const runtimeOptions = {}
    for (const key of PET_ACTION_RUNTIME_OPTION_KEYS) {
      if (typeof input.runtimeOptions[key] === 'boolean') {
        runtimeOptions[key] = input.runtimeOptions[key]
      }
    }
    if (Object.keys(runtimeOptions).length > 0) out.runtimeOptions = runtimeOptions
  }
  return out
}

const createPetIntentDispatcher = ({ eventBus, now = Date.now, resolveAttentionPresentation = () => null } = {}) => (intent, decision = {}) => {
  if (intent.lane === 'dialogue') {
    eventBus?.emit(PET_SAY, intent.payload)
    return
  }
  if (intent.lane === 'action') {
    eventBus?.emit(PET_ACTION, intent.payload)
    return
  }
  if (intent.lane === 'attention') {
    const status = decision.selectedStatus || intent.status || 'idle'
    const presentation = resolveAttentionPresentation(status)
    if (presentation?.actionId) {
      eventBus?.emit(PET_ACTION, {
        actionId: presentation.actionId,
        expression: presentation.expression,
        presentationStatus: status,
        source: 'attention:agent-awareness',
        sessionKey: intent.sessionKey
      })
    }
    eventBus?.emit(PET_EVENT, {
      type: `agent:${status}`,
      message: typeof intent.payload?.message === 'string' ? intent.payload.message : '',
      ttlMs: Math.max(0, Number(decision.selectedExpiresAt || 0) - now()),
      source: 'agent-awareness'
    })
    return
  }
  eventBus?.emit(PET_EVENT, intent.payload)
}

const createPetService = ({
  eventBus,
  settingsService,
  actionService,
  appLogService = null,
  requestIdFactory = createPetRequestId,
  now = Date.now,
  companionIntentBroker: injectedBroker = null,
  createCompanionIntentBroker: brokerFactory = createCompanionIntentBroker,
  companionAudioLeaseService = null
}) => {
  const attentionSequences = new Map()
  const companionIntentBroker = injectedBroker || brokerFactory({
    now,
    dispatch: createPetIntentDispatcher({
      eventBus,
      now,
      resolveAttentionPresentation: (status) => actionService.resolvePresentation?.(status)
    })
  })

  const getSnapshot = () => ({
    settings: settingsService.get(),
    actions: actionService.getConfig()
  })

  const recordLog = (entry) => {
    try {
      appLogService?.record?.({
        actor: 'system',
        scope: 'pet',
        ...entry
      })
    } catch (_) {
      // Pet diagnostics must never break runtime mutations.
    }
  }

  const getAnimations = () => actionService.getConfig()

  const getPreviewAnimations = () => actionService.getPreviewConfig?.() || actionService.getConfig()

  const reloadAnimations = () => actionService.reload?.() || actionService.getConfig()

  const getSettings = () => settingsService.get()

  const saveSettings = (settings) => settingsService.save(settings)

  const applySettings = (settings) => settingsService.applyInMemory(settings)

  // 原子读改写：updater 在保存时刻拿到最新快照，避免并发写互相覆盖。
  const updateSettings = (updater) => settingsService.update(updater)

  const previewSettings = (settings) => settingsService.preview(settings)

  const getAction = (actionId) => actionService.getAction(actionId)

  const say = ({ text, ttlMs, source, requestId, sourceSurface } = {}) => {
    const normalizedRequestId = normalizeText(requestId).slice(0, 120) || requestIdFactory()
    const payload = {
      text: String(text || ''),
      ttlMs,
      source,
      sourceSurface: normalizeSourceSurface({ sourceSurface, source }),
      requestId: normalizedRequestId
    }
    recordLog({
      level: 'info',
      event: 'pet.say.ingress',
      message: 'Pet say ingress received',
      details: {
        requestId: normalizedRequestId,
        source: normalizeText(source).slice(0, 120),
        sourceSurface: payload.sourceSurface,
        textChars: payload.text.length,
        hasTtl: Number.isFinite(Number(ttlMs)),
        ttlMs: Number.isFinite(Number(ttlMs)) ? Number(ttlMs) : 0
      }
    })
    companionIntentBroker.submit({
      lane: 'dialogue',
      source: normalizeText(source).slice(0, 120) || 'pet-service',
      sourceSurface: payload.sourceSurface,
      requestId: normalizedRequestId,
      ttlMs,
      payload
    })
    return payload
  }

  const onSay = (listener) => eventBus?.on(PET_SAY, listener)

  const playAction = (input = {}) => {
    const { actionId, source } = input || {}
    const previewOptions = sanitizePetActionPreviewOptions(input)
    const hasPreviewOptions = Object.keys(previewOptions).length > 0
    const normalizedActionId = typeof actionId === 'string' ? actionId.trim() : ''

    if (!normalizedActionId && hasPreviewOptions) {
      const payload = { actionId: '', ...previewOptions, source }
      companionIntentBroker.submit({
        lane: 'action',
        source: normalizeText(source).slice(0, 120) || 'pet-service',
        sourceSurface: 'pet-action',
        type: 'manual',
        dedupeKey: '',
        payload,
        ttlMs: 12000
      })
      return payload
    }

    const requestedAction = actionService.getAction(actionId)
    const fallbackAction = requestedAction ? null : actionService.getAction('idle')
    if (!requestedAction && !fallbackAction) throw new Error(`Unknown action: ${actionId}`)
    const payload = requestedAction
      ? { actionId, ...previewOptions, source }
      : { actionId: 'idle', requestedActionId: actionId, fallback: true, ...previewOptions, source }
    const actionType = normalizeText(source).toLowerCase() === 'control-center:create-preview' ? 'manual' : ['manual', 'click', 'user'].includes(normalizeText(source).toLowerCase())
      ? normalizeText(source).toLowerCase()
      : 'autonomous'
    companionIntentBroker.submit({
      lane: 'action',
      source: normalizeText(source).slice(0, 120) || 'pet-service',
      sourceSurface: 'pet-action',
      type: actionType,
      dedupeKey: actionType === 'autonomous' ? normalizeText(actionId).slice(0, 128) : '',
      payload,
      ttlMs: 12000
    })
    return payload
  }

  const setEvent = ({ type, message, ttlMs, source, eventId } = {}) => {
    const payload = { type, message, ttlMs, source }
    companionIntentBroker.submit({
      lane: 'notice',
      source: normalizeText(source).slice(0, 120) || 'pet-service',
      sourceSurface: normalizeSourceSurface({ source }),
      type,
      dedupeKey: normalizeText(eventId).slice(0, 128),
      ttlMs,
      payload
    })
    return payload
  }

  const submitAttentionState = ({ sessionKey, status, eventId, ttlMs, activeTurn = undefined } = {}) => {
    const normalizedSessionKey = normalizeText(sessionKey).slice(0, 64)
    const normalizedStatus = normalizeText(status).toLowerCase()
    if (!/^[a-f0-9]{12}$/.test(normalizedSessionKey)) throw new TypeError('Agent attention sessionKey must be a pseudonymous 12 character hash')
    if (!STATUSES.includes(normalizedStatus)) throw new TypeError('Agent attention status is unsupported')
    const sequence = (attentionSequences.get(normalizedSessionKey) || 0) + 1
    attentionSequences.set(normalizedSessionKey, sequence)
    if (attentionSequences.size > 40) attentionSequences.delete(attentionSequences.keys().next().value)
    return companionIntentBroker.submit({
      lane: 'attention',
      source: 'agent-awareness',
      sourceSurface: 'agent-awareness',
      sessionKey: normalizedSessionKey,
      sourceSequence: sequence,
      status: normalizedStatus,
      dedupeKey: normalizeText(eventId).slice(0, 128),
      ttlMs,
      payload: {
        ...(typeof activeTurn === 'boolean' ? { activeTurn } : {})
      }
    })
  }

  const getCompanionSnapshot = () => ({
    ...companionIntentBroker.getSnapshot(),
    audioLease: companionAudioLeaseService?.getSnapshot?.() || {
      active: false,
      ownerId: '',
      role: '',
      source: '',
      clipId: '',
      signalId: '',
      expiresAt: 0
    }
  })
  const setFocusedSession = (sessionKey) => companionIntentBroker.setFocusedSession(sessionKey)
  const clearIntentSource = (source) => companionIntentBroker.clearSource(source)
  const dispose = () => {
    companionIntentBroker.dispose()
    companionAudioLeaseService?.dispose?.()
  }

  const onAction = (listener) => eventBus?.on(PET_ACTION, listener)

  const onEvent = (listener) => eventBus?.on(PET_EVENT, listener)

  return {
    getSnapshot,
    getAnimations,
    getPreviewAnimations,
    reloadAnimations,
    getSettings,
    saveSettings,
    applySettings,
    updateSettings,
    previewSettings,
    getAction,
    say,
    onSay,
    playAction,
    onAction,
    setEvent,
    onEvent,
    submitAttentionState,
    setFocusedSession,
    getCompanionSnapshot,
    clearIntentSource,
    requestAudioLease: (payload) => companionAudioLeaseService?.request?.(payload) || { granted: false, reason: 'unavailable' },
    releaseAudioLease: (payload) => companionAudioLeaseService?.release?.(payload) || { released: false, reason: 'unavailable' },
    heartbeatAudioLease: (payload) => companionAudioLeaseService?.heartbeat?.(payload) || { renewed: false, reason: 'unavailable' },
    dispose
  }
}

module.exports = {
  PET_SAY,
  PET_ACTION,
  PET_EVENT,
  createPetIntentDispatcher,
  createPetRequestId,
  createPetService,
  sanitizePetActionPreviewOptions
}
