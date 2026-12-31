const DEFAULT_VERSION = '1.0.0'
const DEFAULT_SCHEMA_VERSION = 1
const SUPPORTED_SCHEMA_VERSIONS = new Set([1, 2])
const RENDER_MODES = new Set(['sprite-atlas', 'live2d-open', 'live2d-cubism', 'skeleton-spine'])
const DEFAULT_RENDER_MODE = 'sprite-atlas'
const SKELETON_FORMATS = new Set(['openpet-rig-v1', 'spine-json'])
const MIN_FRAME_MS = 16
const MAX_FRAME_MS = 5000
const SAFE_ID_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9_-]*$/
const SAFE_VERSION_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9+._-]{0,63}$/
const SAFE_TRIGGER_RULE_ID_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9:_-]*$/
const TRIGGER_RULE_TYPES = new Set(['random', 'state', 'event'])
const TRIGGER_RULE_STATUSES = new Set(['active', 'disabled'])
const PRESENTATION_SCHEMA_VERSION = 1
const PRESENTATION_STATUSES = new Set(['idle', 'thinking', 'working', 'waiting', 'blocked', 'completed', 'failed', 'compacting'])
const PRESENTATION_EXPRESSIONS = new Set(['normal', 'focused', 'busy', 'question', 'happy', 'concerned', 'neutral'])

const inferActionKind = (actionId) => {
  if (/idle|bai|stand/i.test(actionId)) return 'idle'
  if (/eat|click/i.test(actionId)) return 'click'
  if (/wave|hello|greet/i.test(actionId)) return 'greeting'
  if (/think|thinking/i.test(actionId)) return 'thinking'
  if (/work|working|run/i.test(actionId)) return 'working'
  if (/wait|waiting/i.test(actionId)) return 'waiting'
  if (/success|done|ok/i.test(actionId)) return 'success'
  if (/fail|error|broken/i.test(actionId)) return 'failure'
  return 'custom'
}

const assertNonEmptyString = (value, fieldName) => {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(`pet pack ${fieldName} must be a non-empty string`)
  }
}

const assertSafeId = (value, fieldName) => {
  assertNonEmptyString(value, fieldName)
  if (!SAFE_ID_PATTERN.test(value)) {
    throw new Error(`pet pack ${fieldName} must be a safe id`)
  }
}

const normalizeVersion = (value) => {
  const version = String(value ?? '').trim()
  if (!version) return DEFAULT_VERSION
  if (!SAFE_VERSION_PATTERN.test(version)) {
    throw new Error('pet pack version must be a filesystem-safe version string')
  }
  return version
}

const assertSafeRelativePath = (value, fieldName) => {
  assertNonEmptyString(value, fieldName)
  const normalized = value.replace(/\\/g, '/')
  if (
    normalized.startsWith('/') ||
    /^[a-zA-Z]:\//.test(normalized) ||
    normalized.includes('\0') ||
    normalized.split('/').includes('..')
  ) {
    throw new Error(`pet pack ${fieldName} must be a safe relative path`)
  }
  return normalized
}

const optionalString = (value) => (typeof value === 'string' ? value.trim() : '')

const assertPersonaString = (persona, fieldName) => {
  const value = persona?.[fieldName]
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(`pet pack persona.${fieldName} must be a non-empty string`)
  }
  return value.trim()
}

const assertPersonaStringList = (persona, fieldName) => {
  const value = persona?.[fieldName]
  if (!Array.isArray(value) || value.length === 0) {
    throw new Error(`pet pack persona.${fieldName} must be a non-empty string array`)
  }
  return value.map((item, index) => {
    if (typeof item !== 'string' || item.trim() === '') {
      throw new Error(`pet pack persona.${fieldName}[${index}] must be a non-empty string`)
    }
    return item.trim()
  })
}

const normalizePersona = (persona) => {
  if (persona == null) return null
  if (!persona || typeof persona !== 'object' || Array.isArray(persona)) {
    throw new Error('pet pack persona must be an object')
  }
  return {
    name: assertPersonaString(persona, 'name'),
    identity: assertPersonaString(persona, 'identity'),
    tone: assertPersonaString(persona, 'tone'),
    coreTraits: assertPersonaStringList(persona, 'coreTraits'),
    speakingStyle: assertPersonaString(persona, 'speakingStyle'),
    relationshipToUser: assertPersonaString(persona, 'relationshipToUser'),
    actionStyle: assertPersonaString(persona, 'actionStyle'),
    boundaries: assertPersonaStringList(persona, 'boundaries')
  }
}

const normalizeProvenance = (manifest = {}) => {
  const nested = manifest.provenance && typeof manifest.provenance === 'object' && !Array.isArray(manifest.provenance)
    ? manifest.provenance
    : {}
  return {
    sourceUrl: optionalString(manifest.sourceUrl ?? nested.sourceUrl),
    assetAuthor: optionalString(manifest.assetAuthor ?? nested.assetAuthor),
    license: optionalString(manifest.license ?? nested.license),
    licenseUrl: optionalString(manifest.licenseUrl ?? nested.licenseUrl),
    importedAt: optionalString(manifest.importedAt ?? nested.importedAt),
    originalFormat: optionalString(manifest.originalFormat ?? nested.originalFormat)
  }
}

const toPositiveInteger = (value, fieldName, { min = 1, max = Number.MAX_SAFE_INTEGER } = {}) => {
  const number = Number(value)
  if (!Number.isInteger(number) || number < min || number > max) {
    throw new Error(`pet pack ${fieldName} must be an integer between ${min} and ${max}`)
  }
  return number
}

const normalizeAction = (action) => {
  assertSafeId(action?.id, 'action.id')
  const sprite = assertSafeRelativePath(action?.sprite, `action(${action.id}).sprite`)
  const frameCount = toPositiveInteger(action.frameCount, `action(${action.id}).frameCount`)
  const frameMs = toPositiveInteger(action.frameMs, `action(${action.id}).frameMs`, { min: MIN_FRAME_MS, max: MAX_FRAME_MS })
  const normalized = {
    id: action.id,
    label: action.label || action.id,
    kind: action.kind || inferActionKind(action.id),
    loop: Boolean(action.loop),
    frameCount,
    frameMs,
    frameWidth: toPositiveInteger(action.frameWidth, `action(${action.id}).frameWidth`),
    frameHeight: toPositiveInteger(action.frameHeight, `action(${action.id}).frameHeight`),
    sprite
  }

  if (action.frameRow != null) {
    normalized.frameRow = toPositiveInteger(action.frameRow, `action(${action.id}).frameRow`, { min: 0 })
  }
  if (action.frameColumn != null) {
    normalized.frameColumn = toPositiveInteger(action.frameColumn, `action(${action.id}).frameColumn`, { min: 0 })
  }
  if (Array.isArray(action.frameDurations)) {
    if (action.frameDurations.length !== frameCount) {
      throw new Error(`pet pack action(${action.id}).frameDurations must match frameCount`)
    }
    normalized.frameDurations = action.frameDurations.map((duration, index) => (
      toPositiveInteger(duration, `action(${action.id}).frameDurations[${index}]`, { min: MIN_FRAME_MS, max: MAX_FRAME_MS })
    ))
  }
  if (action.atlas && typeof action.atlas === 'object' && !Array.isArray(action.atlas)) {
    normalized.atlas = {
      columns: toPositiveInteger(action.atlas.columns, `action(${action.id}).atlas.columns`),
      rows: toPositiveInteger(action.atlas.rows, `action(${action.id}).atlas.rows`),
      width: toPositiveInteger(action.atlas.width, `action(${action.id}).atlas.width`),
      height: toPositiveInteger(action.atlas.height, `action(${action.id}).atlas.height`)
    }
    if ((normalized.frameRow || 0) * normalized.atlas.columns + (normalized.frameColumn || 0) + frameCount > normalized.atlas.columns * normalized.atlas.rows) {
      throw new Error(`pet pack action(${action.id}) frames exceed atlas bounds`)
    }
  }
  if (action.motion != null) {
    if (!['none', 'run', 'jump'].includes(action.motion?.type)) throw new Error(`pet pack action(${action.id}).motion.type is invalid`)
    normalized.motion = { type: action.motion.type }
    for (const field of ['speed', 'height']) {
      if (action.motion[field] != null) normalized.motion[field] = toPositiveInteger(action.motion[field], `action(${action.id}).motion.${field}`, { max: 1000 })
    }
    if (action.motion.direction != null) {
      if (![1, -1].includes(action.motion.direction)) throw new Error(`pet pack action(${action.id}).motion.direction is invalid`)
      normalized.motion.direction = action.motion.direction
    }
    if (action.motion.trajectory != null) {
      if (!Array.isArray(action.motion.trajectory) || action.motion.trajectory.length !== frameCount || action.motion.trajectory.some(value => !Number.isFinite(value) || value < 0 || value > 1)) {
        throw new Error(`pet pack action(${action.id}).motion.trajectory must match frameCount and contain values in [0,1]`)
      }
      normalized.motion.trajectory = action.motion.trajectory.slice()
    }
  }

  return normalized
}

const FORBIDDEN_MAP_KEYS = new Set(['__proto__', 'constructor', 'prototype'])

const normalizeOptionalMap = (value, fieldName) => {
  if (value == null) return undefined
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`pet pack ${fieldName} must be a plain object`)
  }
  const out = {}
  for (const [k, v] of Object.entries(value)) {
    const key = String(k)
    if (!key || FORBIDDEN_MAP_KEYS.has(key)) continue
    out[key] = typeof v === 'string' ? v : JSON.parse(JSON.stringify(v))
  }
  return out
}

const normalizeModelDescriptor = (model, renderMode) => {
  if (renderMode === DEFAULT_RENDER_MODE) return null
  if (!model || typeof model !== 'object' || Array.isArray(model)) {
    throw new Error(`pet pack model descriptor is required for renderMode=${renderMode}`)
  }
  const canvasWidth = toPositiveInteger(model.canvasWidth ?? 512, 'model.canvasWidth', { min: 64, max: 4096 })
  const canvasHeight = toPositiveInteger(model.canvasHeight ?? 512, 'model.canvasHeight', { min: 64, max: 4096 })
  const preview = model.preview != null && String(model.preview).trim() !== ''
    ? assertSafeRelativePath(model.preview, 'model.preview')
    : undefined

  if (renderMode === 'live2d-open') {
    const entry = assertSafeRelativePath(model.entry, 'model.entry')
    return {
      entry,
      canvasWidth,
      canvasHeight,
      ...(preview ? { preview } : {})
    }
  }

  if (renderMode === 'skeleton-spine') {
    const format = optionalString(model.format) || 'openpet-rig-v1'
    if (!SKELETON_FORMATS.has(format)) {
      throw new Error(`pet pack model.format is unsupported: ${format}`)
    }
    const entry = assertSafeRelativePath(model.entry, 'model.entry')
    const atlas = model.atlas != null && String(model.atlas).trim() !== ''
      ? assertSafeRelativePath(model.atlas, 'model.atlas')
      : undefined
    if (format === 'spine-json' && !atlas) {
      throw new Error('pet pack model.atlas is required for skeleton-spine format=spine-json')
    }
    return {
      format,
      entry,
      canvasWidth,
      canvasHeight,
      ...(atlas ? { atlas } : {}),
      ...(preview ? { preview } : {})
    }
  }

  // live2d-cubism (Track 2 BYO proprietary Core at runtime)
  const modelJson = assertSafeRelativePath(model.modelJson, 'model.modelJson')
  const cubismVersion = model.cubismVersion != null
    ? toPositiveInteger(model.cubismVersion, 'model.cubismVersion', { min: 2, max: 5 })
    : undefined
  const parameterMap = normalizeOptionalMap(model.parameterMap, 'model.parameterMap')
  const expressionMap = normalizeOptionalMap(model.expressionMap, 'model.expressionMap')
  const motionMap = normalizeOptionalMap(model.motionMap, 'model.motionMap')
  const hitAreaMap = normalizeOptionalMap(model.hitAreaMap, 'model.hitAreaMap')
  const motionFadeMap = normalizeOptionalMap(model.motionFadeMap, 'model.motionFadeMap')
  const motionSoundMap = normalizeOptionalMap(model.motionSoundMap, 'model.motionSoundMap')
  const hitAreaMotionMap = normalizeOptionalMap(model.hitAreaMotionMap, 'model.hitAreaMotionMap')
  const userDataFile = model.userDataFile != null && String(model.userDataFile).trim() !== ''
    ? assertSafeRelativePath(model.userDataFile, 'model.userDataFile')
    : undefined
  return {
    modelJson,
    canvasWidth,
    canvasHeight,
    ...(cubismVersion != null ? { cubismVersion } : {}),
    ...(preview ? { preview } : {}),
    ...(parameterMap ? { parameterMap } : {}),
    ...(expressionMap ? { expressionMap } : {}),
    ...(motionMap ? { motionMap } : {}),
    ...(hitAreaMap ? { hitAreaMap } : {}),
    ...(motionFadeMap ? { motionFadeMap } : {}),
    ...(motionSoundMap ? { motionSoundMap } : {}),
    ...(userDataFile ? { userDataFile } : {}),
    ...(hitAreaMotionMap ? { hitAreaMotionMap } : {})
  }
}

const normalizeRigAction = (action) => {
  assertSafeId(action?.id, 'action.id')
  const normalized = {
    id: action.id,
    label: action.label || action.id,
    kind: action.kind || inferActionKind(action.id),
    loop: Boolean(action.loop)
  }
  if (action.sprite != null && String(action.sprite).trim() !== '') {
    normalized.sprite = assertSafeRelativePath(action.sprite, `action(${action.id}).sprite`)
  }
  if (typeof action.clipId === 'string' && action.clipId.trim()) normalized.clipId = action.clipId.trim()
  if (typeof action.motionGroup === 'string' && action.motionGroup.trim()) normalized.motionGroup = action.motionGroup.trim()
  if (action.motionIndex != null) {
    normalized.motionIndex = toPositiveInteger(action.motionIndex, `action(${action.id}).motionIndex`, { min: 0 })
  }
  if (typeof action.expression === 'string' && action.expression.trim()) normalized.expression = action.expression.trim()
  if (action.durationMs != null) {
    normalized.durationMs = toPositiveInteger(action.durationMs, `action(${action.id}).durationMs`, { min: MIN_FRAME_MS, max: 60000 })
  }
  if (action.motion != null) {
    if (!['none', 'run', 'jump'].includes(action.motion?.type)) throw new Error(`pet pack action(${action.id}).motion.type is invalid`)
    normalized.motion = { type: action.motion.type }
    for (const field of ['speed', 'height']) {
      if (action.motion[field] != null) normalized.motion[field] = toPositiveInteger(action.motion[field], `action(${action.id}).motion.${field}`, { max: 1000 })
    }
    if (action.motion.direction != null) {
      if (![1, -1].includes(action.motion.direction)) throw new Error(`pet pack action(${action.id}).motion.direction is invalid`)
      normalized.motion.direction = action.motion.direction
    }
  }
  return normalized
}

const normalizeTriggerRule = (rule, actionIds) => {
  assertNonEmptyString(rule?.id, 'triggerRule.id')
  if (!SAFE_TRIGGER_RULE_ID_PATTERN.test(rule.id)) {
    throw new Error('pet pack triggerRule.id must be a safe id')
  }
  const actionId = optionalString(rule.actionId)
  if (!actionIds.has(actionId)) {
    throw new Error(`pet pack trigger rule action does not exist: ${actionId || 'unknown'}`)
  }
  const type = optionalString(rule.type)
  if (!TRIGGER_RULE_TYPES.has(type)) {
    throw new Error(`pet pack trigger rule type is unsupported: ${type || 'unknown'}`)
  }
  const status = optionalString(rule.status) || 'active'
  if (!TRIGGER_RULE_STATUSES.has(status)) {
    throw new Error(`pet pack trigger rule status is unsupported: ${status}`)
  }
  const normalized = {
    id: rule.id,
    actionId,
    type,
    status,
    sourceProposalId: optionalString(rule.sourceProposalId),
    sourcePluginId: optionalString(rule.sourcePluginId),
    sourceRunId: optionalString(rule.sourceRunId),
    sourceCommandId: optionalString(rule.sourceCommandId),
    message: optionalString(rule.message),
    preview: optionalString(rule.preview),
    createdAt: optionalString(rule.createdAt),
    updatedAt: optionalString(rule.updatedAt)
  }
  if (rule.ruleSpec && typeof rule.ruleSpec === 'object' && !Array.isArray(rule.ruleSpec)) {
    normalized.ruleSpec = { ...rule.ruleSpec }
  }
  return normalized
}

const normalizePresentationTarget = (target, { fieldName, actionIds }) => {
  if (!target || typeof target !== 'object' || Array.isArray(target)) {
    throw new Error(`pet pack ${fieldName} must be an object`)
  }
  const actionId = optionalString(target.actionId)
  if (!actionIds.has(actionId)) {
    throw new Error(`pet pack ${fieldName}.actionId does not exist: ${actionId || 'unknown'}`)
  }
  const expression = optionalString(target.expression) || 'normal'
  if (!PRESENTATION_EXPRESSIONS.has(expression)) {
    throw new Error(`pet pack ${fieldName}.expression is unsupported: ${expression}`)
  }
  return { actionId, expression }
}

const normalizePresentation = (presentation, { actionIds, defaultAction }) => {
  if (presentation == null) return null
  if (!presentation || typeof presentation !== 'object' || Array.isArray(presentation)) {
    throw new Error('pet pack presentation must be an object')
  }
  const schemaVersion = Number(presentation.schemaVersion || PRESENTATION_SCHEMA_VERSION)
  if (schemaVersion !== PRESENTATION_SCHEMA_VERSION) {
    throw new Error(`pet pack presentation.schemaVersion is unsupported: ${presentation.schemaVersion}`)
  }
  const states = presentation.states
  if (states != null && (!states || typeof states !== 'object' || Array.isArray(states))) {
    throw new Error('pet pack presentation.states must be an object')
  }
  const normalizedStates = {}
  for (const [status, target] of Object.entries(states || {})) {
    if (!PRESENTATION_STATUSES.has(status)) {
      throw new Error(`pet pack presentation state is unsupported: ${status}`)
    }
    normalizedStates[status] = normalizePresentationTarget(target, {
      fieldName: `presentation.states.${status}`,
      actionIds
    })
  }
  const fallback = presentation.fallback == null
    ? { actionId: defaultAction, expression: 'normal' }
    : normalizePresentationTarget(presentation.fallback, {
      fieldName: 'presentation.fallback',
      actionIds
    })
  return {
    schemaVersion,
    states: normalizedStates,
    fallback
  }
}

const resolvePresentation = (manifest, status) => {
  const presentation = manifest?.presentation
  if (!presentation) return { actionId: manifest?.defaultAction || '', expression: 'normal', mapped: false }
  const normalizedStatus = PRESENTATION_STATUSES.has(status) ? status : 'idle'
  const target = presentation.states?.[normalizedStatus] || presentation.fallback
  return {
    actionId: target?.actionId || manifest?.defaultAction || '',
    expression: target?.expression || 'normal',
    mapped: Boolean(presentation.states?.[normalizedStatus])
  }
}

const normalizePetPackManifest = (manifest) => {
  assertSafeId(manifest?.id, 'id')
  const schemaVersion = Number(manifest.schemaVersion || DEFAULT_SCHEMA_VERSION)
  if (!SUPPORTED_SCHEMA_VERSIONS.has(schemaVersion)) {
    throw new Error(`pet pack schemaVersion is unsupported: ${manifest.schemaVersion}`)
  }
  const hasExplicitRenderMode = manifest.renderMode !== undefined
  const renderMode = optionalString(manifest.renderMode) || DEFAULT_RENDER_MODE
  if (!RENDER_MODES.has(renderMode)) {
    throw new Error(`pet pack renderMode is unsupported: ${renderMode}`)
  }
  if (renderMode !== DEFAULT_RENDER_MODE && schemaVersion < 2) {
    throw new Error(`pet pack renderMode=${renderMode} requires schemaVersion >= 2`)
  }

  const actions = Array.isArray(manifest.actions)
    ? manifest.actions.map(renderMode === DEFAULT_RENDER_MODE ? normalizeAction : normalizeRigAction)
    : []
  if (!actions.length) throw new Error('pet pack must include at least one action')

  const defaultAction = manifest.defaultAction || actions[0].id
  const clickAction = manifest.clickAction || defaultAction
  if (!actions.some((action) => action.id === defaultAction)) {
    throw new Error(`pet pack defaultAction does not exist: ${defaultAction}`)
  }
  if (!actions.some((action) => action.id === clickAction)) {
    throw new Error(`pet pack clickAction does not exist: ${clickAction}`)
  }

  const model = normalizeModelDescriptor(manifest.model, renderMode)

  const normalized = {
    schemaVersion,
    ...(hasExplicitRenderMode || schemaVersion >= 2 ? { renderMode } : {}),
    id: manifest.id,
    displayName: manifest.displayName || manifest.id,
    version: normalizeVersion(manifest.version || DEFAULT_VERSION),
    provenance: normalizeProvenance(manifest),
    persona: normalizePersona(manifest.persona),
    ...(model ? { model } : {}),
    defaultAction,
    clickAction,
    actions
  }
  const actionIds = new Set(actions.map((action) => action.id))
  if (manifest.presentation !== undefined) {
    normalized.presentation = normalizePresentation(manifest.presentation, { actionIds, defaultAction })
  }
  for (const field of ['requiredActionIds', 'availableActionIds', 'degradedActionIds', 'omittedActionIds']) {
    if (Array.isArray(manifest[field])) {
      normalized[field] = [...new Set(manifest[field].map((value) => optionalString(value)).filter(Boolean))]
    }
  }
  if (manifest.actionAvailability && typeof manifest.actionAvailability === 'object' && !Array.isArray(manifest.actionAvailability)) {
    normalized.actionAvailability = Object.fromEntries(Object.entries(manifest.actionAvailability)
      .filter(([actionId, value]) => actionId && value && typeof value === 'object' && !Array.isArray(value))
      .map(([actionId, value]) => [actionId, {
        available: value.available === true,
        ...(optionalString(value.quality) ? { quality: optionalString(value.quality) } : {}),
        ...(optionalString(value.reason) ? { reason: optionalString(value.reason).slice(0, 160) } : {})
      }]))
  }
  if (Array.isArray(manifest.triggerProposalInbox)) {
    normalized.triggerProposalInbox = manifest.triggerProposalInbox.map((proposal) => ({ ...proposal }))
  }
  if (Array.isArray(manifest.triggerRules)) {
    normalized.triggerRules = manifest.triggerRules.map((rule) => normalizeTriggerRule(rule, actionIds))
  }
  return normalized
}

module.exports = {
  DEFAULT_RENDER_MODE,
  PRESENTATION_EXPRESSIONS,
  PRESENTATION_SCHEMA_VERSION,
  PRESENTATION_STATUSES,
  RENDER_MODES,
  SKELETON_FORMATS,
  SUPPORTED_SCHEMA_VERSIONS,
  inferActionKind,
  normalizeAction,
  normalizeModelDescriptor,
  normalizePersona,
  normalizePetPackManifest,
  normalizePresentation,
  normalizeProvenance,
  normalizeRigAction,
  resolvePresentation
}
