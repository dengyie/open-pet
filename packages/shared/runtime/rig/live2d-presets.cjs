'use strict'

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype'])
const VALID_PACK_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/
const VALID_POSTURES = new Set(['standing', 'sitting', 'sleeping', 'peeking'])
const RUNTIME_OPTION_KEYS = ['autoBlink', 'physicsEnabled', 'lookAtEnabled', 'autonomousMicroLife', 'soundEnabled']

const MAX_PACK_PRESETS = 32
const MAX_POSE_PARTS = 16
const MAX_PART_OPACITY_OVERRIDES = 32
const MAX_PARAMETER_OVERRIDES = 32
const MAX_TEXT_LENGTH = 64

const isPlainObject = (value) => Boolean(value && typeof value === 'object' && !Array.isArray(value))
const hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key)

const toFiniteScalar = (value) => {
  if (value === null || value === undefined || value === '' || typeof value === 'boolean' || typeof value === 'object') {
    return null
  }
  const num = Number(value)
  return Number.isFinite(num) ? num : null
}

const clamp = (value, min, max) => (value < min ? min : value > max ? max : value)

const sanitizeKey = (raw, maxLen = MAX_TEXT_LENGTH) => {
  if (typeof raw !== 'string') return ''
  const trimmed = raw.trim().slice(0, maxLen)
  if (!trimmed || FORBIDDEN_KEYS.has(trimmed)) return ''
  return trimmed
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
    out[i] = Number(clamp(num, 0, 1).toFixed(4))
  }
  return out
}

const sanitizeStageTint = (raw) => {
  if (!isPlainObject(raw)) return null
  const tint = {}
  const opacity = hasOwn(raw, 'opacity') ? toFiniteScalar(raw.opacity) : null
  if (opacity !== null) tint.opacity = Number(clamp(opacity, 0.1, 1).toFixed(4))
  const mul = hasOwn(raw, 'multiplyColor') ? sanitizeRgb3(raw.multiplyColor) : null
  if (mul) tint.multiplyColor = mul
  const scr = hasOwn(raw, 'screenColor') ? sanitizeRgb3(raw.screenColor) : null
  if (scr) tint.screenColor = scr
  return Object.keys(tint).length > 0 ? tint : null
}

const isValidLive2dPackId = (packId) => (
  typeof packId === 'string' && VALID_PACK_ID_RE.test(packId) && !FORBIDDEN_KEYS.has(packId)
)

const sanitizeLive2dStagePreset = (raw) => {
  if (!isPlainObject(raw)) return null
  const preset = {}

  if (hasOwn(raw, 'camera') && isPlainObject(raw.camera)) {
    const camera = {}
    const zoom = hasOwn(raw.camera, 'zoom') ? toFiniteScalar(raw.camera.zoom) : null
    if (zoom !== null) camera.zoom = Number(clamp(zoom, 0.5, 2.5).toFixed(4))
    const offsetX = hasOwn(raw.camera, 'offsetX') ? toFiniteScalar(raw.camera.offsetX) : null
    if (offsetX !== null) camera.offsetX = Number(clamp(offsetX, -1, 1).toFixed(4))
    const offsetY = hasOwn(raw.camera, 'offsetY') ? toFiniteScalar(raw.camera.offsetY) : null
    if (offsetY !== null) camera.offsetY = Number(clamp(offsetY, -1, 1).toFixed(4))
    if (Object.keys(camera).length > 0) preset.camera = camera
  }

  if (hasOwn(raw, 'expression') && typeof raw.expression === 'string') {
    const expr = raw.expression.trim().slice(0, MAX_TEXT_LENGTH)
    if (expr) preset.expression = expr
  }

  if (hasOwn(raw, 'overlayExpressions') && Array.isArray(raw.overlayExpressions)) {
    const seen = new Set()
    const nextOverlayExprs = []
    for (const rawItem of raw.overlayExpressions) {
      if (nextOverlayExprs.length >= 8) break
      const item = sanitizeKey(rawItem)
      if (!item || seen.has(item)) continue
      seen.add(item)
      nextOverlayExprs.push(item)
    }
    if (nextOverlayExprs.length > 0) preset.overlayExpressions = nextOverlayExprs
  }

  if (hasOwn(raw, 'expressionIntensity')) {
    const intensity = toFiniteScalar(raw.expressionIntensity)
    if (intensity !== null) preset.expressionIntensity = Number(clamp(intensity, 0, 1).toFixed(4))
  }

  if (hasOwn(raw, 'skin')) {
    const skin = sanitizeKey(raw.skin)
    if (skin) preset.skin = skin
  }

  if (hasOwn(raw, 'skins') && Array.isArray(raw.skins)) {
    const seen = new Set()
    const nextSkins = []
    for (const rawItem of raw.skins) {
      if (nextSkins.length >= 16) break
      const item = sanitizeKey(rawItem)
      if (!item || seen.has(item)) continue
      seen.add(item)
      nextSkins.push(item)
    }
    if (nextSkins.length > 0) preset.skins = nextSkins
  }

  if (hasOwn(raw, 'soundVolume')) {
    const volume = toFiniteScalar(raw.soundVolume)
    if (volume !== null) preset.soundVolume = Number(clamp(volume, 0, 1).toFixed(4))
  }

  if (hasOwn(raw, 'timeScale')) {
    const scale = toFiniteScalar(raw.timeScale)
    if (scale !== null) preset.timeScale = Number(clamp(scale, 0.1, 4).toFixed(4))
  }

  if (hasOwn(raw, 'stageTint')) {
    const stageTint = sanitizeStageTint(raw.stageTint)
    if (stageTint) preset.stageTint = stageTint
  }

  if (hasOwn(raw, 'facing')) {
    const facing = toFiniteScalar(raw.facing)
    if (facing === -1 || facing === 1) preset.facing = facing
  }

  if (hasOwn(raw, 'posture') && typeof raw.posture === 'string') {
    const posture = raw.posture.trim().toLowerCase()
    if (VALID_POSTURES.has(posture)) preset.posture = posture
  }

  if (hasOwn(raw, 'poseParts') && isPlainObject(raw.poseParts)) {
    const poseParts = {}
    let count = 0
    for (const [rawKey, rawVal] of Object.entries(raw.poseParts)) {
      if (count >= MAX_POSE_PARTS) break
      const key = sanitizeKey(rawKey)
      const val = sanitizeKey(rawVal)
      if (!key || !val) continue
      poseParts[key] = val
      count += 1
    }
    if (count > 0) preset.poseParts = poseParts
  }

  if (hasOwn(raw, 'partOpacityOverrides') && isPlainObject(raw.partOpacityOverrides)) {
    const partOpacityOverrides = {}
    let count = 0
    for (const [rawKey, rawVal] of Object.entries(raw.partOpacityOverrides)) {
      if (count >= MAX_PART_OPACITY_OVERRIDES) break
      const key = sanitizeKey(rawKey)
      const val = toFiniteScalar(rawVal)
      if (!key || val === null) continue
      partOpacityOverrides[key] = Number(clamp(val, 0, 1).toFixed(4))
      count += 1
    }
    if (count > 0) preset.partOpacityOverrides = partOpacityOverrides
  }

  if (hasOwn(raw, 'physicsTuning') && isPlainObject(raw.physicsTuning)) {
    const physicsTuning = {}
    const stiffnessScale = hasOwn(raw.physicsTuning, 'stiffnessScale') ? toFiniteScalar(raw.physicsTuning.stiffnessScale) : null
    if (stiffnessScale !== null) physicsTuning.stiffnessScale = Number(clamp(stiffnessScale, 0.25, 3).toFixed(4))
    const dampingScale = hasOwn(raw.physicsTuning, 'dampingScale') ? toFiniteScalar(raw.physicsTuning.dampingScale) : null
    if (dampingScale !== null) physicsTuning.dampingScale = Number(clamp(dampingScale, 0.25, 3).toFixed(4))
    const gravityScale = hasOwn(raw.physicsTuning, 'gravityScale') ? toFiniteScalar(raw.physicsTuning.gravityScale) : null
    if (gravityScale !== null) physicsTuning.gravityScale = Number(clamp(gravityScale, 0, 2.5).toFixed(4))
    const windStrength = hasOwn(raw.physicsTuning, 'windStrength') ? toFiniteScalar(raw.physicsTuning.windStrength) : null
    if (windStrength !== null) physicsTuning.windStrength = Number(clamp(windStrength, -2, 2).toFixed(4))
    if (Object.keys(physicsTuning).length > 0) preset.physicsTuning = physicsTuning
  }

  if (hasOwn(raw, 'parameterOverrides') && isPlainObject(raw.parameterOverrides)) {
    const parameterOverrides = {}
    let count = 0
    for (const [rawKey, rawVal] of Object.entries(raw.parameterOverrides)) {
      if (count >= MAX_PARAMETER_OVERRIDES) break
      const key = sanitizeKey(rawKey)
      const val = toFiniteScalar(rawVal)
      if (!key || val === null) continue
      parameterOverrides[key] = Number(clamp(val, -1000, 1000).toFixed(4))
      count += 1
    }
    if (count > 0) preset.parameterOverrides = parameterOverrides
  }

  if (hasOwn(raw, 'runtimeOptions') && isPlainObject(raw.runtimeOptions)) {
    const runtimeOptions = {}
    for (const key of RUNTIME_OPTION_KEYS) {
      if (hasOwn(raw.runtimeOptions, key) && typeof raw.runtimeOptions[key] === 'boolean') {
        runtimeOptions[key] = raw.runtimeOptions[key]
      }
    }
    if (Object.keys(runtimeOptions).length > 0) preset.runtimeOptions = runtimeOptions
  }

  return Object.keys(preset).length > 0 ? preset : null
}

const sanitizeLive2dPackPresets = (raw) => {
  if (!isPlainObject(raw)) return {}
  const out = {}
  let count = 0
  for (const [packId, rawPreset] of Object.entries(raw)) {
    if (count >= MAX_PACK_PRESETS) break
    if (!isValidLive2dPackId(packId)) continue
    if (rawPreset === null) continue
    const preset = sanitizeLive2dStagePreset(rawPreset)
    if (!preset) continue
    out[packId] = preset
    count += 1
  }
  return out
}

const validateLive2dPackPresetsInput = (raw) => {
  if (!isPlainObject(raw)) {
    return { ok: false, error: 'live2d.packPresets 必须是对象', value: null }
  }
  const entries = Object.entries(raw)
  if (entries.length > MAX_PACK_PRESETS) {
    return { ok: false, error: `live2d.packPresets 最多支持 ${MAX_PACK_PRESETS} 个模型预设`, value: null }
  }
  const value = {}
  for (const [packId, rawPreset] of entries) {
    if (!isValidLive2dPackId(packId)) {
      return { ok: false, error: `无效的 Live2D 模型 packId: ${String(packId).slice(0, 64)}`, value: null }
    }
    if (rawPreset === null) {
      // null entry expresses deletion semantics; omit from persisted map
      continue
    }
    if (!isPlainObject(rawPreset)) {
      return { ok: false, error: `模型预设 ${packId} 必须是对象或 null`, value: null }
    }
    const preset = sanitizeLive2dStagePreset(rawPreset)
    if (preset) {
      value[packId] = preset
    }
  }
  return { ok: true, error: '', value }
}

module.exports = {
  FORBIDDEN_KEYS,
  MAX_PACK_PRESETS,
  isValidLive2dPackId,
  sanitizeLive2dStagePreset,
  sanitizeLive2dPackPresets,
  validateLive2dPackPresetsInput
}
