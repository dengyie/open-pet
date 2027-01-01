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
  'debugOverlay',
  'soundEnabled'
]
const MAX_PARAMETER_OVERRIDE_ENTRIES = 32
const MAX_OVERLAY_MASK_ENTRIES = 32
const MOTION_POSTURES = new Set(['standing', 'sitting', 'sleeping', 'peeking'])
const MOTION_EDGE_SIDES = new Set(['left', 'right', 'bottom', ''])
const OVERLAY_BLEND_MODES = new Set(['override', 'additive'])
const SPEECH_TEST_VOWELS = new Set(['a', 'i', 'u', 'e', 'o', 'neutral'])
const FORBIDDEN_OBJECT_KEYS = new Set(['__proto__', 'constructor', 'prototype'])

const isPlainObject = (value) => Boolean(value && typeof value === 'object' && !Array.isArray(value))
const hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key)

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
  const x = hasOwn(raw, 'x') ? toFiniteScalar(raw.x) : null
  const y = hasOwn(raw, 'y') ? toFiniteScalar(raw.y) : null
  if (x === null || y === null) return null
  return { x: clampNumber(x, min, max), y: clampNumber(y, min, max) }
}

const sanitizeMaskList = (rawList) => {
  if (!Array.isArray(rawList)) return []
  const out = []
  for (const rawEntry of rawList) {
    if (out.length >= MAX_OVERLAY_MASK_ENTRIES) break
    if (typeof rawEntry !== 'string') continue
    const entry = normalizeText(rawEntry).slice(0, 128)
    if (!entry || FORBIDDEN_OBJECT_KEYS.has(entry)) continue
    out.push(entry)
  }
  return out
}

const sanitizeMotionState = (raw) => {
  if (!isPlainObject(raw)) return null
  const motionState = {}
  const landingImpact = hasOwn(raw, 'landingImpact') ? toFiniteScalar(raw.landingImpact) : null
  if (landingImpact !== null) motionState.landingImpact = clampNumber(landingImpact, 0, 1)
  const petting = hasOwn(raw, 'petting') ? toFiniteScalar(raw.petting) : null
  if (petting !== null) motionState.petting = clampNumber(petting, 0, 1)
  const dizzy = hasOwn(raw, 'dizzy') ? toFiniteScalar(raw.dizzy) : null
  if (dizzy !== null) motionState.dizzy = clampNumber(dizzy, 0, 1)
  if (hasOwn(raw, 'moving') && typeof raw.moving === 'boolean') {
    motionState.moving = raw.moving
  }
  if (hasOwn(raw, 'airborne') && typeof raw.airborne === 'boolean') {
    motionState.airborne = raw.airborne
  }
  const velocityX = hasOwn(raw, 'velocityX') ? toFiniteScalar(raw.velocityX) : null
  if (velocityX !== null) motionState.velocityX = clampNumber(velocityX, -3000, 3000)
  const velocityY = hasOwn(raw, 'velocityY') ? toFiniteScalar(raw.velocityY) : null
  if (velocityY !== null) motionState.velocityY = clampNumber(velocityY, -3000, 3000)
  if (hasOwn(raw, 'posture') && typeof raw.posture === 'string' && MOTION_POSTURES.has(raw.posture)) {
    motionState.posture = raw.posture
  }
  if (hasOwn(raw, 'edgeSide') && typeof raw.edgeSide === 'string' && MOTION_EDGE_SIDES.has(raw.edgeSide)) {
    motionState.edgeSide = raw.edgeSide
  }
  const moodEnergy = hasOwn(raw, 'moodEnergy') ? toFiniteScalar(raw.moodEnergy) : null
  if (moodEnergy !== null) motionState.moodEnergy = clampNumber(moodEnergy, -1, 1)
  return Object.keys(motionState).length > 0 ? motionState : null
}

const sanitizeOverlayAction = (raw) => {
  if (!isPlainObject(raw)) return null
  const actionId = hasOwn(raw, 'actionId') && typeof raw.actionId === 'string'
    ? normalizeText(raw.actionId).slice(0, 128)
    : ''
  if (!actionId || FORBIDDEN_OBJECT_KEYS.has(actionId)) return null
  const overlayAction = { actionId }
  const weight = hasOwn(raw, 'weight') ? toFiniteScalar(raw.weight) : null
  if (weight !== null) overlayAction.weight = clampNumber(weight, 0, 1)
  if (hasOwn(raw, 'blendMode') && typeof raw.blendMode === 'string' && OVERLAY_BLEND_MODES.has(raw.blendMode)) {
    overlayAction.blendMode = raw.blendMode
  }
  const durationMs = hasOwn(raw, 'durationMs') ? toFiniteScalar(raw.durationMs) : null
  if (durationMs !== null) overlayAction.durationMs = clampNumber(durationMs, 50, 30000)
  if (hasOwn(raw, 'boneMask')) {
    const boneMask = sanitizeMaskList(raw.boneMask)
    if (boneMask.length > 0) overlayAction.boneMask = boneMask
  }
  if (hasOwn(raw, 'paramMask')) {
    const paramMask = sanitizeMaskList(raw.paramMask)
    if (paramMask.length > 0) overlayAction.paramMask = paramMask
  }
  return overlayAction
}

const sanitizePhysicsTuning = (raw) => {
  if (!isPlainObject(raw)) return null
  const physicsTuning = {}
  if (hasOwn(raw, 'reset') && raw.reset === true) {
    physicsTuning.reset = true
  }
  const stiffnessScale = hasOwn(raw, 'stiffnessScale') ? toFiniteScalar(raw.stiffnessScale) : null
  if (stiffnessScale !== null) physicsTuning.stiffnessScale = clampNumber(stiffnessScale, 0.25, 3)
  const dampingScale = hasOwn(raw, 'dampingScale') ? toFiniteScalar(raw.dampingScale) : null
  if (dampingScale !== null) physicsTuning.dampingScale = clampNumber(dampingScale, 0.25, 3)
  const gravityScale = hasOwn(raw, 'gravityScale') ? toFiniteScalar(raw.gravityScale) : null
  if (gravityScale !== null) physicsTuning.gravityScale = clampNumber(gravityScale, 0, 2.5)
  const windStrength = hasOwn(raw, 'windStrength') ? toFiniteScalar(raw.windStrength) : null
  if (windStrength !== null) physicsTuning.windStrength = clampNumber(windStrength, -2, 2)
  return Object.keys(physicsTuning).length > 0 ? physicsTuning : null
}

const sanitizeRgb3 = (raw) => {
  if (typeof raw === 'string') {
    const cleaned = raw.trim().replace(/^#/, '')
    if (/^[0-9a-fA-F]{6}$/.test(cleaned)) {
      return [
        Number((parseInt(cleaned.slice(0, 2), 16) / 255).toFixed(4)),
        Number((parseInt(cleaned.slice(2, 4), 16) / 255).toFixed(4)),
        Number((parseInt(cleaned.slice(4, 6), 16) / 255).toFixed(4))
      ]
    }
    return null
  }
  if (!Array.isArray(raw) || raw.length !== 3) return null
  const out = new Array(3)
  for (let i = 0; i < 3; i += 1) {
    const num = toFiniteScalar(raw[i])
    if (num === null) return null
    out[i] = Number(clampNumber(num, 0, 1).toFixed(4))
  }
  return out
}

const sanitizeStageTint = (raw) => {
  if (!isPlainObject(raw)) return null
  const stageTint = {}
  if (hasOwn(raw, 'reset') && raw.reset === true) {
    stageTint.reset = true
  }
  const opacity = hasOwn(raw, 'opacity') ? toFiniteScalar(raw.opacity) : null
  if (opacity !== null) stageTint.opacity = Number(clampNumber(opacity, 0.1, 1).toFixed(4))
  const mul = hasOwn(raw, 'multiplyColor') ? sanitizeRgb3(raw.multiplyColor) : null
  if (mul) stageTint.multiplyColor = mul
  const scr = hasOwn(raw, 'screenColor') ? sanitizeRgb3(raw.screenColor) : null
  if (scr) stageTint.screenColor = scr
  return Object.keys(stageTint).length > 0 ? stageTint : null
}

const sanitizeSpeechTest = (raw) => {
  if (!isPlainObject(raw)) return null
  const speechTest = {}
  if (hasOwn(raw, 'text') && typeof raw.text === 'string') {
    const text = normalizeText(raw.text).slice(0, 160)
    if (text) speechTest.text = text
  }
  if (hasOwn(raw, 'vowel') && typeof raw.vowel === 'string') {
    const vowel = raw.vowel.trim().toLowerCase()
    if (SPEECH_TEST_VOWELS.has(vowel)) speechTest.vowel = vowel
  }
  const level = hasOwn(raw, 'level') ? toFiniteScalar(raw.level) : null
  if (level !== null) speechTest.level = clampNumber(level, 0, 1)
  const durationMs = hasOwn(raw, 'durationMs') ? toFiniteScalar(raw.durationMs) : null
  if (durationMs !== null) speechTest.durationMs = Math.round(clampNumber(durationMs, 120, 6000))
  return Object.keys(speechTest).length > 0 ? speechTest : null
}

const sanitizePetActionPreviewOptions = (input = {}) => {
  if (!isPlainObject(input)) return {}
  const out = {}
  if (hasOwn(input, 'expression') && typeof input.expression === 'string') {
    const expr = normalizeText(input.expression).slice(0, 128)
    if (expr) out.expression = expr
  }
  const lookAt = hasOwn(input, 'lookAt') ? sanitizeBoundedVector(input.lookAt, -1, 1) : null
  if (lookAt) out.lookAt = lookAt
  const facingNum = hasOwn(input, 'facing') ? toFiniteScalar(input.facing) : null
  if (facingNum !== null && facingNum !== 0) {
    out.facing = facingNum < 0 ? -1 : 1
  }
  const physicsImpulse = hasOwn(input, 'physicsImpulse') ? sanitizeBoundedVector(input.physicsImpulse, -30, 30) : null
  if (physicsImpulse) out.physicsImpulse = physicsImpulse
  const motionState = hasOwn(input, 'motionState') ? sanitizeMotionState(input.motionState) : null
  if (motionState) out.motionState = motionState
  if (hasOwn(input, 'overlayAction')) {
    if (input.overlayAction === null) {
      out.overlayAction = null
    } else {
      const overlayAction = sanitizeOverlayAction(input.overlayAction)
      if (overlayAction) out.overlayAction = overlayAction
    }
  }
  if (hasOwn(input, 'clearOverlayAction')) {
    if (input.clearOverlayAction === true) {
      out.clearOverlayAction = true
    } else if (typeof input.clearOverlayAction === 'string') {
      const cleared = normalizeText(input.clearOverlayAction).slice(0, 128)
      if (cleared && !FORBIDDEN_OBJECT_KEYS.has(cleared)) {
        out.clearOverlayAction = cleared
      }
    }
  }
  const physicsTuning = hasOwn(input, 'physicsTuning') ? sanitizePhysicsTuning(input.physicsTuning) : null
  if (physicsTuning) out.physicsTuning = physicsTuning
  if (hasOwn(input, 'parameterOverrides') && isPlainObject(input.parameterOverrides)) {
    const parameterOverrides = {}
    let count = 0
    for (const [rawKey, rawValue] of Object.entries(input.parameterOverrides)) {
      if (count >= MAX_PARAMETER_OVERRIDE_ENTRIES) break
      const key = typeof rawKey === 'string' ? rawKey.trim().slice(0, 128) : ''
      if (!key || FORBIDDEN_OBJECT_KEYS.has(key)) continue
      const num = toFiniteScalar(rawValue)
      if (num === null) continue
      parameterOverrides[key] = num
      count += 1
    }
    if (count > 0) out.parameterOverrides = parameterOverrides
  }
  if (hasOwn(input, 'resetOverrides') && input.resetOverrides === true) {
    out.resetOverrides = true
  }
  if (hasOwn(input, 'runtimeOptions') && isPlainObject(input.runtimeOptions)) {
    const runtimeOptions = {}
    for (const key of PET_ACTION_RUNTIME_OPTION_KEYS) {
      if (hasOwn(input.runtimeOptions, key) && typeof input.runtimeOptions[key] === 'boolean') {
        runtimeOptions[key] = input.runtimeOptions[key]
      }
    }
    if (Object.keys(runtimeOptions).length > 0) out.runtimeOptions = runtimeOptions
  }
  if (hasOwn(input, 'speechTest')) {
    if (input.speechTest === null) {
      out.speechTest = null
    } else {
      const speechTest = sanitizeSpeechTest(input.speechTest)
      if (speechTest) out.speechTest = speechTest
    }
  }
  if (hasOwn(input, 'camera') && isPlainObject(input.camera)) {
    const camera = {}
    if (hasOwn(input.camera, 'reset') && input.camera.reset === true) {
      camera.reset = true
    }
    if (hasOwn(input.camera, 'autoFrame') && (input.camera.autoFrame === 'full' || input.camera.autoFrame === 'portrait')) {
      camera.autoFrame = input.camera.autoFrame
    }
    const zoom = hasOwn(input.camera, 'zoom') ? toFiniteScalar(input.camera.zoom) : null
    if (zoom !== null) camera.zoom = clampNumber(zoom, 0.5, 2.5)
    const offsetX = hasOwn(input.camera, 'offsetX') ? toFiniteScalar(input.camera.offsetX) : null
    if (offsetX !== null) camera.offsetX = clampNumber(offsetX, -1, 1)
    const offsetY = hasOwn(input.camera, 'offsetY') ? toFiniteScalar(input.camera.offsetY) : null
    if (offsetY !== null) camera.offsetY = clampNumber(offsetY, -1, 1)
    if (Object.keys(camera).length > 0) out.camera = camera
  }
  if (hasOwn(input, 'posePart')) {
    if (typeof input.posePart === 'string') {
      const partId = normalizeText(input.posePart).slice(0, 128)
      if (partId && !FORBIDDEN_OBJECT_KEYS.has(partId)) out.posePart = partId
    } else if (isPlainObject(input.posePart)) {
      const partId = hasOwn(input.posePart, 'partId') && typeof input.posePart.partId === 'string'
        ? normalizeText(input.posePart.partId).slice(0, 128)
        : ''
      if (partId && !FORBIDDEN_OBJECT_KEYS.has(partId)) {
        const posePart = { partId }
        if (hasOwn(input.posePart, 'groupId') && typeof input.posePart.groupId === 'string') {
          const groupId = normalizeText(input.posePart.groupId).slice(0, 128)
          if (groupId && !FORBIDDEN_OBJECT_KEYS.has(groupId)) posePart.groupId = groupId
        }
        out.posePart = posePart
      }
    }
  }
  if (hasOwn(input, 'partOpacityOverrides') && isPlainObject(input.partOpacityOverrides)) {
    const partOpacityOverrides = {}
    let count = 0
    for (const [rawKey, rawValue] of Object.entries(input.partOpacityOverrides)) {
      if (count >= MAX_PARAMETER_OVERRIDE_ENTRIES) break
      const key = typeof rawKey === 'string' ? rawKey.trim().slice(0, 128) : ''
      if (!key || FORBIDDEN_OBJECT_KEYS.has(key)) continue
      const num = toFiniteScalar(rawValue)
      if (num === null) continue
      partOpacityOverrides[key] = clampNumber(num, 0, 1)
      count += 1
    }
    if (count > 0) out.partOpacityOverrides = partOpacityOverrides
  }
  if (hasOwn(input, 'resetPartOpacities') && input.resetPartOpacities === true) {
    out.resetPartOpacities = true
  }
  if (hasOwn(input, 'expressionIntensity')) {
    const intensity = toFiniteScalar(input.expressionIntensity)
    if (intensity !== null) out.expressionIntensity = clampNumber(intensity, 0, 1)
  }
  if (hasOwn(input, 'hitAreaTest') && typeof input.hitAreaTest === 'string') {
    const areaId = normalizeText(input.hitAreaTest).slice(0, 64)
    if (areaId && !FORBIDDEN_OBJECT_KEYS.has(areaId)) out.hitAreaTest = areaId
  }
  if (hasOwn(input, 'priority')) {
    if (typeof input.priority === 'string') {
      const normalized = input.priority.trim().toLowerCase()
      if (normalized === 'none') out.priority = 0
      else if (normalized === 'idle') out.priority = 1
      else if (normalized === 'normal') out.priority = 2
      else if (normalized === 'force') out.priority = 3
    } else {
      const num = toFiniteScalar(input.priority)
      if (num !== null) out.priority = Math.round(clampNumber(num, 0, 3))
    }
  }
  if (hasOwn(input, 'queueIfBusy') && typeof input.queueIfBusy === 'boolean') {
    out.queueIfBusy = input.queueIfBusy
  }
  if (hasOwn(input, 'motionGroup') && typeof input.motionGroup === 'string') {
    const group = normalizeText(input.motionGroup).slice(0, 64)
    if (group && !FORBIDDEN_OBJECT_KEYS.has(group)) out.motionGroup = group
  }
  if (hasOwn(input, 'motionIndex')) {
    const idx = toFiniteScalar(input.motionIndex)
    if (idx !== null) out.motionIndex = Math.round(clampNumber(idx, 0, 64))
  }
  if (hasOwn(input, 'skin') && typeof input.skin === 'string') {
    const skin = normalizeText(input.skin).slice(0, 64)
    if (skin && !FORBIDDEN_OBJECT_KEYS.has(skin)) out.skin = skin
  }
  if (hasOwn(input, 'skins') && Array.isArray(input.skins)) {
    const seen = new Set()
    const skins = []
    for (const rawItem of input.skins) {
      if (skins.length >= 16) break
      if (typeof rawItem !== 'string') continue
      const item = normalizeText(rawItem).slice(0, 64)
      if (!item || FORBIDDEN_OBJECT_KEYS.has(item) || seen.has(item)) continue
      seen.add(item)
      skins.push(item)
    }
    if (skins.length > 0) out.skins = skins
  }
  if (hasOwn(input, 'overlayExpressions') && Array.isArray(input.overlayExpressions)) {
    const seen = new Set()
    const overlayExpressions = []
    for (const rawItem of input.overlayExpressions) {
      if (overlayExpressions.length >= 8) break
      if (typeof rawItem !== 'string') continue
      const item = normalizeText(rawItem).slice(0, 64)
      if (!item || FORBIDDEN_OBJECT_KEYS.has(item) || seen.has(item)) continue
      seen.add(item)
      overlayExpressions.push(item)
    }
    out.overlayExpressions = overlayExpressions
  }
  if (hasOwn(input, 'soundVolume')) {
    const volume = toFiniteScalar(input.soundVolume)
    if (volume !== null) out.soundVolume = clampNumber(volume, 0, 1)
  }
  if (hasOwn(input, 'timeScale')) {
    const scale = toFiniteScalar(input.timeScale)
    if (scale !== null) out.timeScale = clampNumber(scale, 0.1, 4)
  }
  if (hasOwn(input, 'paused') && typeof input.paused === 'boolean') {
    out.paused = input.paused
  }
  if (hasOwn(input, 'seekMotionMs')) {
    const ms = toFiniteScalar(input.seekMotionMs)
    if (ms !== null) out.seekMotionMs = clampNumber(ms, 0, 600000)
  }
  const stageTint = hasOwn(input, 'stageTint') ? sanitizeStageTint(input.stageTint) : null
  if (stageTint) out.stageTint = stageTint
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
