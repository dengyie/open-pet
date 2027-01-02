// @ts-check

/**
 * @typedef {import('../../../../apps/desktop/src/shared/openpet-contracts.ts').ActionFrameImportResult} ActionFrameImportResult
 * @typedef {import('../../../../apps/desktop/src/shared/openpet-contracts.ts').ActionFrameInfo} ActionFrameInfo
 * @typedef {import('../../../../apps/desktop/src/shared/openpet-contracts.ts').ActionFrameInspection} ActionFrameInspection
 * @typedef {import('../../../../apps/desktop/src/shared/openpet-contracts.ts').ActionFrameInspectionResult} ActionFrameInspectionResult
 * @typedef {import('../../../../apps/desktop/src/shared/openpet-contracts.ts').ActionTriggerProposalAcceptanceResult} ActionTriggerProposalAcceptanceResult
 * @typedef {import('../../../../apps/desktop/src/shared/openpet-contracts.ts').ActionTriggerProposalInboxItem} ActionTriggerProposalInboxItem
 * @typedef {import('../../../../apps/desktop/src/shared/openpet-contracts.ts').ActionTriggerProposalPreviewResult} ActionTriggerProposalPreviewResult
 * @typedef {import('../../../../apps/desktop/src/shared/openpet-contracts.ts').ActionTriggerRule} ActionTriggerRule
 * @typedef {import('../../../../apps/desktop/src/shared/openpet-contracts.ts').ActionTriggerRuleSpec} ActionTriggerRuleSpec
 * @typedef {import('../../../../apps/desktop/src/shared/openpet-contracts.ts').ActionsConfigViewState} ActionsConfigViewState
 * @typedef {import('../../../../apps/desktop/src/shared/openpet-contracts.ts').ActionsMutationResult} ActionsMutationResult
 * @typedef {import('../../../../apps/desktop/src/shared/openpet-contracts.ts').PetPackMutationResult} PetPackMutationResult
 * @typedef {import('../../../../apps/desktop/src/shared/openpet-contracts.ts').PetPackPreviewAction} PetPackPreviewAction
 * @typedef {import('../../../../apps/desktop/src/shared/openpet-contracts.ts').PetPackProvenance} PetPackProvenance
 * @typedef {import('../../../../apps/desktop/src/shared/openpet-contracts.ts').PetPackRenderMode} PetPackRenderMode
 * @typedef {import('../../../../apps/desktop/src/shared/openpet-contracts.ts').PetPackRigSummary} PetPackRigSummary
 * @typedef {import('../../../../apps/desktop/src/shared/openpet-contracts.ts').PetPackSummary} PetPackSummary
 * @typedef {import('../../../../apps/desktop/src/shared/openpet-contracts.ts').PetPackVersionConflict} PetPackVersionConflict
 * @typedef {import('../../../../apps/desktop/src/shared/openpet-contracts.ts').PetPacksViewState} PetPacksViewState
 * @typedef {import('../../../../apps/desktop/src/shared/openpet-contracts.ts').SpriteAtlas} SpriteAtlas
 */

const {
  toNonNegativeInteger,
  toRecord
} = require('./common.cjs')

const TRIGGER_PROPOSAL_TYPES = new Set(['manual', 'click', 'random', 'state', 'event', 'unbound'])
const TRIGGER_PROPOSAL_STATUSES = new Set(['pending', 'accepted', 'rejected', 'applied', 'pending-host-rule'])
const TRIGGER_PROPOSAL_RESULT_CODES = new Set(['applied', 'no_binding_required', 'pending_host_rule', 'rule_created'])
const TRIGGER_PROPOSAL_PREVIEW_CODES = new Set(['will_apply', 'no_binding_required', 'will_create_rule'])
const TRIGGER_RULE_TYPES = new Set(['random', 'state', 'event'])
const TRIGGER_RULE_STATUSES = new Set(['active', 'disabled'])
const MAX_TRIGGER_RULE_SPEC_TEXT_LENGTH = 240

/**
 * @param {unknown} value
 * @returns {'random' | 'state' | 'event' | ''}
 */
const toTriggerRuleType = (value) => (
  typeof value === 'string' && TRIGGER_RULE_TYPES.has(value)
    ? /** @type {'random' | 'state' | 'event'} */ (value)
    : ''
)

/**
 * @param {unknown} value
 * @param {string} [fallback]
 * @returns {string}
 */
const sanitizeTriggerRuleSpecText = (value, fallback = '') => String(typeof value === 'string' ? value : fallback)
  .replace(/\bsk-[A-Za-z0-9_-]{8,}\b/g, '[redacted-secret]')
  .replace(/\b[A-Za-z0-9_-]*token[A-Za-z0-9_-]*\b/gi, '[redacted-token]')
  .replace(/https?:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?(?:\/[^\s]*)?/gi, '[redacted-local-url]')
  .replace(/(?:\/Users|\/var|\/tmp|\/private|\/Volumes)\/[^\s,，。)]+/g, '[redacted-path]')
  .slice(0, MAX_TRIGGER_RULE_SPEC_TEXT_LENGTH)

/**
 * @param {'random' | 'state' | 'event'} type
 * @param {string} actionId
 * @param {{ message?: string, preview?: string } & Record<string, any>} [rule]
 * @returns {ActionTriggerRuleSpec}
 */
const createTriggerRuleSpec = (type, actionId, rule = {}) => {
  const ruleSpec = rule.ruleSpec && typeof rule.ruleSpec === 'object' && !Array.isArray(rule.ruleSpec) ? rule.ruleSpec : {}
  const rawSummary = typeof ruleSpec.summary === 'string' && ruleSpec.summary
    ? ruleSpec.summary
    : typeof rule.message === 'string' && rule.message
    ? rule.message
    : (typeof rule.preview === 'string' && rule.preview ? rule.preview : `Trigger rule can play ${actionId}.`)
  const summary = sanitizeTriggerRuleSpecText(rawSummary)
  if (type === 'random') {
    const schedule = ruleSpec.schedule && typeof ruleSpec.schedule === 'object' && !Array.isArray(ruleSpec.schedule) ? ruleSpec.schedule : {}
    const mode = schedule.mode === 'interval' ? 'interval' : 'opportunistic'
    const intervalMs = Number(schedule.intervalMs)
    return {
      schemaVersion: 1,
      type,
      summary,
      schedule: {
        mode,
        ...(mode === 'interval' && Number.isFinite(intervalMs) && intervalMs > 0
          ? { intervalMs: Math.min(Math.round(intervalMs), 24 * 60 * 60 * 1000) }
          : {})
      }
    }
  }
  if (type === 'state') {
    const state = ruleSpec.state && typeof ruleSpec.state === 'object' && !Array.isArray(ruleSpec.state) ? ruleSpec.state : {}
    return {
      schemaVersion: 1,
      type,
      summary,
      state: {
        predicate: sanitizeTriggerRuleSpecText(state.predicate, 'host.state.available'),
        source: sanitizeTriggerRuleSpecText(state.source, 'host')
      }
    }
  }
  const event = ruleSpec.event && typeof ruleSpec.event === 'object' && !Array.isArray(ruleSpec.event) ? ruleSpec.event : {}
  return {
    schemaVersion: 1,
    type,
    summary,
    event: {
      name: sanitizeTriggerRuleSpecText(event.name, 'openpet.event'),
      source: sanitizeTriggerRuleSpecText(event.source, 'host')
    }
  }
}

/**
 * @param {unknown} blockStatus
 * @returns {PetPackSummary['blockStatus']}
 */
const createPetPackBlockStatusView = (blockStatus) => {
  if (!blockStatus || typeof blockStatus !== 'object' || Array.isArray(blockStatus)) return undefined
  const input = toRecord(blockStatus)
  return {
    blocked: Boolean(input.blocked),
    reasons: Array.isArray(input.reasons) ? input.reasons.filter((reason) => typeof reason === 'string' && reason) : []
  }
}

/**
 * @param {unknown} atlas
 * @returns {SpriteAtlas | undefined}
 */
const createSpriteAtlasView = (atlas) => {
  if (!atlas || typeof atlas !== 'object' || Array.isArray(atlas)) return undefined
  const input = toRecord(atlas)
  return {
    columns: toNonNegativeInteger(input.columns),
    rows: toNonNegativeInteger(input.rows),
    width: toNonNegativeInteger(input.width),
    height: toNonNegativeInteger(input.height)
  }
}

/**
 * @param {unknown} previewAction
 * @returns {PetPackPreviewAction | null}
 */
const createPetPackPreviewActionView = (previewAction) => {
  if (!previewAction || typeof previewAction !== 'object' || Array.isArray(previewAction)) return null
  const input = toRecord(previewAction)
  if (typeof input.id !== 'string' || !input.id) return null
  const atlas = createSpriteAtlasView(input.atlas)
  return {
    id: input.id,
    ...(typeof input.label === 'string' ? { label: input.label } : {}),
    ...(input.frameCount !== undefined ? { frameCount: toNonNegativeInteger(input.frameCount) } : {}),
    ...(input.frameWidth !== undefined ? { frameWidth: toNonNegativeInteger(input.frameWidth) } : {}),
    ...(input.frameHeight !== undefined ? { frameHeight: toNonNegativeInteger(input.frameHeight) } : {}),
    ...(input.frameMs !== undefined ? { frameMs: toNonNegativeInteger(input.frameMs) } : {}),
    ...(input.frameRow !== undefined ? { frameRow: toNonNegativeInteger(input.frameRow) } : {}),
    ...(input.frameColumn !== undefined ? { frameColumn: toNonNegativeInteger(input.frameColumn) } : {}),
    ...(atlas ? { atlas } : {}),
    ...(Array.isArray(input.frameDurations)
      ? { frameDurations: input.frameDurations.map((duration) => toNonNegativeInteger(duration)) }
      : {}),
    ...(input.loop !== undefined ? { loop: Boolean(input.loop) } : {})
  }
}

/**
 * @param {unknown} provenance
 * @returns {PetPackProvenance | undefined}
 */
const createPetPackProvenanceView = (provenance) => {
  if (!provenance || typeof provenance !== 'object' || Array.isArray(provenance)) return undefined
  const input = toRecord(provenance)
  return {
    ...(typeof input.sourceUrl === 'string' ? { sourceUrl: input.sourceUrl } : {}),
    ...(typeof input.assetAuthor === 'string' ? { assetAuthor: input.assetAuthor } : {}),
    ...(typeof input.license === 'string' ? { license: input.license } : {}),
    ...(typeof input.licenseUrl === 'string' ? { licenseUrl: input.licenseUrl } : {}),
    ...(typeof input.importedAt === 'string' ? { importedAt: input.importedAt } : {}),
    ...(typeof input.originalFormat === 'string' ? { originalFormat: input.originalFormat } : {})
  }
}

/**
 * @param {unknown} conflict
 * @returns {PetPackVersionConflict | undefined}
 */
const createPetPackVersionConflictView = (conflict) => {
  if (!conflict || typeof conflict !== 'object' || Array.isArray(conflict)) return undefined
  const input = toRecord(conflict)
  const validDecisions = new Set(['new-install', 'upgrade', 'downgrade', 'same-version'])
  return {
    installed: Boolean(input.installed),
    decision: typeof input.decision === 'string' && validDecisions.has(input.decision)
      ? /** @type {'new-install' | 'upgrade' | 'downgrade' | 'same-version'} */ (input.decision)
      : 'same-version',
    requiresReview: Boolean(input.requiresReview),
    installedVersion: typeof input.installedVersion === 'string' ? input.installedVersion : '',
    incomingVersion: typeof input.incomingVersion === 'string' ? input.incomingVersion : ''
  }
}

const PET_PACK_RENDER_MODES = new Set(['sprite-atlas', 'live2d-open', 'skeleton-spine', 'live2d-cubism'])

/**
 * @param {unknown} value
 * @returns {PetPackRenderMode | undefined}
 */
const toPetPackRenderMode = (value) => (
  typeof value === 'string' && PET_PACK_RENDER_MODES.has(value)
    ? /** @type {PetPackRenderMode} */ (value)
    : undefined
)

/**
 * @param {unknown} value
 * @param {number} maxLength
 * @returns {string}
 */
const sanitizeQaSummaryText = (value, maxLength) => String(typeof value === 'string' ? value : '')
  .slice(0, 1024)
  .replace(/file:\/\/\/?[^\s,;"')\]}]+/gi, '[redacted-path]')
  .replace(/[A-Za-z]:[\\/][^\s,;"')\]}]*/g, '[redacted-path]')
  .replace(/\\\\[^\s,;"')\]}]+/g, '[redacted-path]')
  .replace(/(^|[\s(:="'\[])\/(?:Users|home|opt|var|tmp|private|etc|usr|Volumes|root|srv|mnt|media|app|workspace)(?:\/[^\s,;"')\]}]*)?/gi, '$1[redacted-path]')
  .replace(/(^|[\s(:="'\[])(?:\/[A-Za-z0-9._-]+){2,}\/?/g, '$1[redacted-path]')
  .replace(/\\+/g, ' ')
  .trim()
  .slice(0, maxLength)

/**
 * @param {unknown} qaSummary
 * @returns {PetPackRigSummary['qaSummary']}
 */
const createPetPackQaSummaryView = (qaSummary) => {
  if (!qaSummary || typeof qaSummary !== 'object' || Array.isArray(qaSummary)) return undefined
  const input = toRecord(qaSummary)
  if (!Array.isArray(input.gates) || input.gates.length === 0) {
    if (typeof input.ok !== 'boolean' && input.totalCount === undefined && input.passedCount === undefined) {
      return undefined
    }
    return {
      ok: Boolean(input.ok),
      passedCount: toNonNegativeInteger(input.passedCount),
      totalCount: toNonNegativeInteger(input.totalCount),
      gates: []
    }
  }
  const gates = input.gates
    .filter((gate) => Boolean(gate && typeof gate === 'object' && !Array.isArray(gate)))
    .slice(0, 24)
    .map((gate) => {
      const item = toRecord(gate)
      return {
        id: sanitizeQaSummaryText(typeof item.id === 'string' || typeof item.id === 'number' ? String(item.id) : '', 64),
        ok: Boolean(item.ok),
        detail: typeof item.detail === 'string' ? sanitizeQaSummaryText(item.detail, 160) : ''
      }
    })
  if (gates.length === 0) return undefined
  return {
    ok: Boolean(input.ok),
    passedCount: gates.filter((gate) => gate.ok).length,
    totalCount: gates.length,
    gates
  }
}

const FORBIDDEN_RIG_SUMMARY_KEYS = new Set(['__proto__', 'constructor', 'prototype'])

/**
 * @param {unknown} rawList
 * @param {number} maxCount
 * @returns {string[]}
 */
const sanitizeSummaryStringList = (rawList, maxCount) => {
  if (!Array.isArray(rawList)) return []
  const out = []
  for (const item of rawList) {
    if (out.length >= maxCount) break
    if (typeof item !== 'string') continue
    const trimmed = item.trim()
    if (!trimmed || FORBIDDEN_RIG_SUMMARY_KEYS.has(trimmed)) continue
    const sanitized = sanitizeQaSummaryText(trimmed, 64)
    if (sanitized) out.push(sanitized)
  }
  return out
}

/**
 * @param {unknown} rawGroups
 * @returns {NonNullable<PetPackRigSummary['poseGroups']>}
 */
const createPetPackPoseGroupsView = (rawGroups) => {
  if (!Array.isArray(rawGroups)) return []
  const groups = []
  for (const item of rawGroups) {
    if (groups.length >= 16) break
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue
    const group = toRecord(item)
    const rawId = typeof group.id === 'string' ? group.id.trim() : ''
    if (!rawId || FORBIDDEN_RIG_SUMMARY_KEYS.has(rawId)) continue
    const id = sanitizeQaSummaryText(rawId, 64)
    if (!id) continue
    const partIds = sanitizeSummaryStringList(group.partIds, 16)
    if (partIds.length < 2) continue
    const label = typeof group.label === 'string' ? sanitizeQaSummaryText(group.label, 64) : ''
    /** @type {Record<string, string>} */
    const partLabels = {}
    if (group.partLabels && typeof group.partLabels === 'object' && !Array.isArray(group.partLabels)) {
      for (const [pk, pv] of Object.entries(group.partLabels)) {
        if (FORBIDDEN_RIG_SUMMARY_KEYS.has(pk) || typeof pv !== 'string') continue
        const safeKey = sanitizeQaSummaryText(pk, 64)
        const safeVal = sanitizeQaSummaryText(pv, 64)
        if (safeKey && safeVal) partLabels[safeKey] = safeVal
      }
    }
    groups.push({
      id,
      ...(label ? { label } : {}),
      partIds,
      ...(Object.keys(partLabels).length > 0 ? { partLabels } : {})
    })
  }
  return groups
}

/**
 * @param {unknown} rawAreas
 * @returns {NonNullable<PetPackRigSummary['hitAreas']>}
 */
const createPetPackHitAreasView = (rawAreas) => {
  if (!Array.isArray(rawAreas)) return []
  const areas = []
  for (const item of rawAreas) {
    if (areas.length >= 16) break
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue
    const area = toRecord(item)
    const rawId = typeof area.id === 'string' ? area.id.trim() : ''
    if (!rawId || FORBIDDEN_RIG_SUMMARY_KEYS.has(rawId)) continue
    const id = sanitizeQaSummaryText(rawId, 64)
    if (!id) continue
    const label = typeof area.label === 'string' ? sanitizeQaSummaryText(area.label, 64) : ''
    areas.push({ id, ...(label ? { label } : {}) })
  }
  return areas
}

/**
 * @param {unknown} rawParams
 * @returns {NonNullable<PetPackRigSummary['parameters']>}
 */
const createPetPackParametersView = (rawParams) => {
  if (!Array.isArray(rawParams)) return []
  const params = []
  for (const item of rawParams) {
    if (params.length >= 64) break
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue
    const param = toRecord(item)
    const rawId = typeof param.id === 'string' ? param.id.trim() : ''
    if (!rawId || FORBIDDEN_RIG_SUMMARY_KEYS.has(rawId)) continue
    const id = sanitizeQaSummaryText(rawId, 64)
    if (!id) continue
    const label = typeof param.label === 'string' ? sanitizeQaSummaryText(param.label, 64) : ''
    const rawGroupId = typeof param.groupId === 'string' ? param.groupId.trim() : ''
    const groupId = rawGroupId && !FORBIDDEN_RIG_SUMMARY_KEYS.has(rawGroupId) ? sanitizeQaSummaryText(rawGroupId, 64) : ''
    const groupLabel = typeof param.groupLabel === 'string' ? sanitizeQaSummaryText(param.groupLabel, 64) : ''
    const min = Number(param.min)
    const def = Number(param.default)
    const max = Number(param.max)
    params.push({
      id,
      ...(label ? { label } : {}),
      ...(groupId ? { groupId } : {}),
      ...(groupLabel ? { groupLabel } : {}),
      ...(param.min !== undefined && param.min !== null && param.min !== '' && typeof param.min !== 'boolean' && Number.isFinite(min) ? { min } : {}),
      ...(param.default !== undefined && param.default !== null && param.default !== '' && typeof param.default !== 'boolean' && Number.isFinite(def) ? { default: def } : {}),
      ...(param.max !== undefined && param.max !== null && param.max !== '' && typeof param.max !== 'boolean' && Number.isFinite(max) ? { max } : {})
    })
  }
  return params
}

/**
 * @param {unknown} rawParts
 * @returns {NonNullable<PetPackRigSummary['parts']>}
 */
const createPetPackPartsView = (rawParts) => {
  if (!Array.isArray(rawParts)) return []
  const parts = []
  for (const item of rawParts) {
    if (parts.length >= 48) break
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue
    const part = toRecord(item)
    const rawId = typeof part.id === 'string' ? part.id.trim() : ''
    if (!rawId || FORBIDDEN_RIG_SUMMARY_KEYS.has(rawId)) continue
    const id = sanitizeQaSummaryText(rawId, 64)
    if (!id) continue
    const label = typeof part.label === 'string' ? sanitizeQaSummaryText(part.label, 64) : ''
    parts.push({ id, ...(label ? { label } : {}) })
  }
  return parts
}

/**
 * @param {unknown} rigSummary
 * @returns {PetPackRigSummary | null | undefined}
 */
const createPetPackRigSummaryView = (rigSummary) => {
  if (rigSummary === null) return null
  if (!rigSummary || typeof rigSummary !== 'object' || Array.isArray(rigSummary)) return undefined
  const input = toRecord(rigSummary)
  const rawInterop = input.interopReport && typeof input.interopReport === 'object' && !Array.isArray(input.interopReport)
    ? toRecord(input.interopReport)
    : null
  const qaSummary = createPetPackQaSummaryView(input.qaSummary)
  const expressions = sanitizeSummaryStringList(input.expressions, 32)
  const motionGroups = sanitizeSummaryStringList(input.motionGroups, 32)
  const poseGroups = createPetPackPoseGroupsView(input.poseGroups)
  const hitAreas = createPetPackHitAreasView(input.hitAreas)
  const parameters = createPetPackParametersView(input.parameters)
  const parts = createPetPackPartsView(input.parts)
  const skins = sanitizeSummaryStringList(input.skins, 32)
  const expressionCount = toNonNegativeInteger(input.expressionCount)
  const parameterCount = toNonNegativeInteger(input.parameterCount)
  const hitAreaCount = toNonNegativeInteger(input.hitAreaCount)
  const userDataCount = toNonNegativeInteger(input.userDataCount)
  const rawCubismVersion = Number(input.cubismVersion)
  return {
    partCount: toNonNegativeInteger(input.partCount),
    boneCount: toNonNegativeInteger(input.boneCount),
    ikCount: toNonNegativeInteger(input.ikCount),
    animationCount: toNonNegativeInteger(input.animationCount),
    requiresCubismCore: Boolean(input.requiresCubismCore),
    ...(input.coreAvailable !== undefined ? { coreAvailable: Boolean(input.coreAvailable) } : {}),
    ...(rawInterop ? { interopReport: rawInterop } : {}),
    ...(input.expressionCount !== undefined && expressionCount > 0 ? { expressionCount } : {}),
    ...(expressions.length > 0 ? { expressions } : {}),
    ...(motionGroups.length > 0 ? { motionGroups } : {}),
    ...(input.parameterCount !== undefined && parameterCount > 0 ? { parameterCount } : {}),
    ...(parameters.length > 0 ? { parameters } : {}),
    ...(input.hitAreaCount !== undefined && hitAreaCount > 0 ? { hitAreaCount } : {}),
    ...(hitAreas.length > 0 ? { hitAreas } : {}),
    ...(poseGroups.length > 0 ? { poseGroups } : {}),
    ...(parts.length > 0 ? { parts } : {}),
    ...(skins.length > 0 ? { skins } : {}),
    ...(input.hasPhysics === true ? { hasPhysics: true } : {}),
    ...(input.hasPose === true ? { hasPose: true } : {}),
    ...(input.hasDisplayInfo === true ? { hasDisplayInfo: true } : {}),
    ...(input.hasUserData === true ? { hasUserData: true } : {}),
    ...(input.userDataCount !== undefined && userDataCount > 0 ? { userDataCount } : {}),
    ...(Number.isFinite(rawCubismVersion) && rawCubismVersion > 0 ? { cubismVersion: rawCubismVersion } : {}),
    ...(qaSummary ? { qaSummary } : {})
  }
}

/**
 * @param {unknown} pack
 * @returns {PetPackSummary}
 */
const createPetPackSummaryView = (pack = {}) => {
  const input = toRecord(pack)
  const renderMode = toPetPackRenderMode(input.renderMode)
  const rigSummary = createPetPackRigSummaryView(input.rigSummary)
  const previewAction = createPetPackPreviewActionView(input.previewAction)
  const provenance = createPetPackProvenanceView(input.provenance)
  const blockStatus = createPetPackBlockStatusView(input.blockStatus)
  const conflict = createPetPackVersionConflictView(input.conflict)
  return {
    id: typeof input.id === 'string' ? input.id : '',
    displayName: typeof input.displayName === 'string' ? input.displayName : '',
    version: typeof input.version === 'string' ? input.version : '',
    source: typeof input.source === 'string' ? input.source : '',
    rootPath: typeof input.rootPath === 'string' ? input.rootPath : '',
    ...(input.schemaVersion !== undefined ? { schemaVersion: toNonNegativeInteger(input.schemaVersion) } : {}),
    ...(renderMode ? { renderMode } : {}),
    ...(rigSummary !== undefined ? { rigSummary } : {}),
    ...(input.active !== undefined ? { active: Boolean(input.active) } : {}),
    ...(typeof input.installedAt === 'string' ? { installedAt: input.installedAt } : {}),
    ...(typeof input.updatedAt === 'string' ? { updatedAt: input.updatedAt } : {}),
    ...(typeof input.packageHash === 'string' ? { packageHash: input.packageHash } : {}),
    ...(typeof input.sourcePackageHash === 'string' ? { sourcePackageHash: input.sourcePackageHash } : {}),
    ...(provenance ? { provenance } : {}),
    ...(input.actionCount !== undefined ? { actionCount: toNonNegativeInteger(input.actionCount) } : {}),
    ...(typeof input.defaultAction === 'string' ? { defaultAction: input.defaultAction } : {}),
    ...(typeof input.clickAction === 'string' ? { clickAction: input.clickAction } : {}),
    ...(typeof input.previewSprite === 'string' ? { previewSprite: input.previewSprite } : {}),
    ...(previewAction ? { previewAction } : {}),
    ...(input.valid !== undefined ? { valid: Boolean(input.valid) } : {}),
    ...(typeof input.error === 'string' ? { error: input.error } : {}),
    ...(blockStatus ? { blockStatus } : {}),
    ...(conflict ? { conflict } : {})
  }
}

/**
 * @param {unknown} petPacks
 * @returns {PetPacksViewState}
 */
const createPetPacksView = (petPacks = {}) => {
  const input = toRecord(petPacks)
  return {
    activePackId: typeof input.activePackId === 'string' ? input.activePackId : '',
    packs: Array.isArray(input.packs) ? input.packs.map((pack) => createPetPackSummaryView(pack)) : []
  }
}

/**
 * @param {Partial<PetPackMutationResult>} result
 * @param {PetPacksViewState} petPacks
 * @param {ActionsConfigViewState | undefined} [animations]
 * @returns {PetPackMutationResult}
 */
const createPetPackMutationResult = (result, petPacks, animations) => ({
  ...(result.pack !== undefined ? { pack: createPetPackSummaryView(result.pack) } : {}),
  ...(result.activePackId !== undefined ? { activePackId: typeof result.activePackId === 'string' ? result.activePackId : '' } : {}),
  petPacks: createPetPacksView(petPacks),
  ...(animations !== undefined ? { animations } : {})
})

/**
 * @param {unknown} frame
 * @returns {ActionFrameInfo | null}
 */
const createActionFrameInfoView = (frame) => {
  const input = toRecord(frame)
  if (typeof input.fileName !== 'string' || !input.fileName) return null
  return {
    fileName: input.fileName,
    width: toNonNegativeInteger(input.width),
    height: toNonNegativeInteger(input.height),
    hasAlpha: Boolean(input.hasAlpha)
  }
}

/**
 * @param {ActionFrameInfo | null} frame
 * @returns {frame is ActionFrameInfo}
 */
const isActionFrameInfoView = (frame) => Boolean(frame)

/**
 * @param {unknown} inspection
 * @returns {ActionFrameInspection}
 */
const createActionFrameInspectionView = (inspection = {}) => {
  const input = toRecord(inspection)
  return {
    valid: Boolean(input.valid),
    frameCount: toNonNegativeInteger(input.frameCount),
    maxWidth: toNonNegativeInteger(input.maxWidth),
    maxHeight: toNonNegativeInteger(input.maxHeight),
    frames: Array.isArray(input.frames)
      ? input.frames
        .map((frame) => createActionFrameInfoView(frame))
        .filter(isActionFrameInfoView)
      : [],
    skippedFiles: Array.isArray(input.skippedFiles) ? input.skippedFiles.filter((item) => typeof item === 'string' && item) : [],
    errors: Array.isArray(input.errors) ? input.errors.filter((item) => typeof item === 'string' && item) : [],
    warnings: Array.isArray(input.warnings) ? input.warnings.filter((item) => typeof item === 'string' && item) : []
  }
}

/**
 * @param {unknown} inspectionResult
 * @returns {ActionFrameInspectionResult}
 */
const createActionFrameInspectionResultView = (inspectionResult = {}) => {
  const input = toRecord(inspectionResult)
  if (Boolean(input.canceled)) {
    return {
      canceled: true,
      ...(typeof input.selectionId === 'string' && input.selectionId ? { selectionId: input.selectionId } : {})
    }
  }
  return {
    canceled: false,
    selectionId: typeof input.selectionId === 'string' ? input.selectionId : '',
    folderName: typeof input.folderName === 'string' ? input.folderName : '',
    actionId: typeof input.actionId === 'string' ? input.actionId : '',
    inspection: createActionFrameInspectionView(input.inspection)
  }
}

/**
 * @param {Partial<ActionFrameImportResult>} result
 * @param {ActionsConfigViewState | undefined} [animations]
 * @returns {ActionFrameImportResult}
 */
const createActionFrameImportResult = (result, animations) => ({
  ...(result.ok !== undefined ? { ok: Boolean(result.ok) } : {}),
  ...(result.canceled !== undefined ? { canceled: Boolean(result.canceled) } : {}),
  ...(result.result?.importedAction !== undefined ? { result: { importedAction: result.result.importedAction } } : {}),
  ...(animations !== undefined ? { animations } : {}),
  ...(result.inspectionResult !== undefined ? { inspectionResult: createActionFrameInspectionResultView(result.inspectionResult) } : {})
})

/**
 * @param {Partial<ActionTriggerProposalAcceptanceResult>} proposal
 * @returns {ActionTriggerProposalAcceptanceResult}
 */
const createTriggerProposalAcceptanceResult = (proposal = {}) => ({
  ok: Boolean(proposal.ok),
  applied: Boolean(proposal.applied),
  actionId: typeof proposal.actionId === 'string' ? proposal.actionId : '',
  type: typeof proposal.type === 'string' && TRIGGER_PROPOSAL_TYPES.has(proposal.type) ? proposal.type : 'unbound',
  binding: typeof proposal.binding === 'string' ? proposal.binding : '',
  code: typeof proposal.code === 'string' && TRIGGER_PROPOSAL_RESULT_CODES.has(proposal.code) ? proposal.code : 'pending_host_rule',
  message: typeof proposal.message === 'string' ? proposal.message : '',
  acceptedAt: typeof proposal.acceptedAt === 'string' ? proposal.acceptedAt : '',
  ...(proposal.triggerRule !== undefined ? { triggerRule: createTriggerRuleItem(proposal.triggerRule) } : {}),
  ...(typeof proposal.triggerRuleId === 'string' ? { triggerRuleId: proposal.triggerRuleId } : {}),
  ...(typeof proposal.preview === 'string' ? { preview: proposal.preview } : {}),
  ...(typeof proposal.sourcePluginId === 'string' ? { sourcePluginId: proposal.sourcePluginId } : {}),
  ...(typeof proposal.sourceRunId === 'string' ? { sourceRunId: proposal.sourceRunId } : {}),
  ...(typeof proposal.sourceCommandId === 'string' ? { sourceCommandId: proposal.sourceCommandId } : {})
})

/**
 * @param {Partial<ActionTriggerRule>} rule
 * @returns {ActionTriggerRule}
 */
const createTriggerRuleItem = (rule = {}) => ({
  id: typeof rule.id === 'string' ? rule.id : '',
  actionId: typeof rule.actionId === 'string' ? rule.actionId : '',
  type: typeof rule.type === 'string' && TRIGGER_RULE_TYPES.has(rule.type) ? rule.type : 'random',
  status: typeof rule.status === 'string' && TRIGGER_RULE_STATUSES.has(rule.status) ? rule.status : 'active',
  sourceProposalId: typeof rule.sourceProposalId === 'string' ? rule.sourceProposalId : '',
  sourcePluginId: typeof rule.sourcePluginId === 'string' ? rule.sourcePluginId : '',
  sourceRunId: typeof rule.sourceRunId === 'string' ? rule.sourceRunId : '',
  sourceCommandId: typeof rule.sourceCommandId === 'string' ? rule.sourceCommandId : '',
  message: typeof rule.message === 'string' ? rule.message : '',
  preview: typeof rule.preview === 'string' ? rule.preview : '',
  ruleSpec: createTriggerRuleSpec(
    toTriggerRuleType(rule.type) || 'random',
    typeof rule.actionId === 'string' ? rule.actionId : '',
    rule
  ),
  createdAt: typeof rule.createdAt === 'string' ? rule.createdAt : '',
  updatedAt: typeof rule.updatedAt === 'string' ? rule.updatedAt : ''
})

/**
 * @param {Partial<ActionTriggerProposalInboxItem>} proposal
 * @returns {ActionTriggerProposalInboxItem}
 */
const createTriggerProposalInboxItem = (proposal = {}) => {
  const proposalType = typeof proposal.type === 'string' && TRIGGER_PROPOSAL_TYPES.has(proposal.type) ? proposal.type : 'unbound'
  /** @type {'random' | 'state' | 'event' | null} */
  const hostRuleType = proposalType === 'random' || proposalType === 'state' || proposalType === 'event'
    ? proposalType
    : null
  const actionId = typeof proposal.actionId === 'string' ? proposal.actionId : ''
  return {
    id: typeof proposal.id === 'string' ? proposal.id : '',
    actionId,
    type: proposalType,
    binding: typeof proposal.binding === 'string' ? proposal.binding : '',
    sourcePluginId: typeof proposal.sourcePluginId === 'string' ? proposal.sourcePluginId : '',
    sourceRunId: typeof proposal.sourceRunId === 'string' ? proposal.sourceRunId : '',
    sourceCommandId: typeof proposal.sourceCommandId === 'string' ? proposal.sourceCommandId : '',
    message: typeof proposal.message === 'string' ? proposal.message : '',
    status: typeof proposal.status === 'string' && TRIGGER_PROPOSAL_STATUSES.has(proposal.status) ? proposal.status : 'pending',
    triggerRuleId: typeof proposal.triggerRuleId === 'string' ? proposal.triggerRuleId : '',
    preview: typeof proposal.preview === 'string' ? proposal.preview : '',
    ...(hostRuleType
      ? { ruleSpec: createTriggerRuleSpec(hostRuleType, actionId, proposal) }
      : {}),
    resultCode: typeof proposal.resultCode === 'string' ? proposal.resultCode : '',
    resultMessage: typeof proposal.resultMessage === 'string' ? proposal.resultMessage : '',
    rejectionReason: typeof proposal.rejectionReason === 'string' ? proposal.rejectionReason : '',
    createdAt: typeof proposal.createdAt === 'string' ? proposal.createdAt : '',
    updatedAt: typeof proposal.updatedAt === 'string' ? proposal.updatedAt : '',
    acceptedAt: typeof proposal.acceptedAt === 'string' ? proposal.acceptedAt : '',
    rejectedAt: typeof proposal.rejectedAt === 'string' ? proposal.rejectedAt : ''
  }
}

/**
 * @param {Partial<ActionTriggerProposalPreviewResult>} proposal
 * @returns {ActionTriggerProposalPreviewResult}
 */
const createActionTriggerProposalPreviewResult = (proposal = {}) => ({
  ok: Boolean(proposal.ok),
  applied: Boolean(proposal.applied),
  actionId: typeof proposal.actionId === 'string' ? proposal.actionId : '',
  type: typeof proposal.type === 'string' && TRIGGER_PROPOSAL_TYPES.has(proposal.type) ? proposal.type : 'unbound',
  binding: typeof proposal.binding === 'string' ? proposal.binding : '',
  code: typeof proposal.code === 'string' && TRIGGER_PROPOSAL_PREVIEW_CODES.has(proposal.code) ? proposal.code : 'no_binding_required',
  message: typeof proposal.message === 'string' ? proposal.message : '',
  ...(proposal.triggerRule !== undefined ? { triggerRule: createTriggerRuleItem(proposal.triggerRule) } : {}),
  ...(typeof proposal.triggerRuleId === 'string' ? { triggerRuleId: proposal.triggerRuleId } : {}),
  ...(typeof proposal.preview === 'string' ? { preview: proposal.preview } : {}),
  ...(typeof proposal.sourcePluginId === 'string' ? { sourcePluginId: proposal.sourcePluginId } : {}),
  ...(typeof proposal.sourceRunId === 'string' ? { sourceRunId: proposal.sourceRunId } : {}),
  ...(typeof proposal.sourceCommandId === 'string' ? { sourceCommandId: proposal.sourceCommandId } : {})
})

/**
 * @param {ActionsConfigViewState} animations
 * @param {Partial<{
 *   proposal: Partial<ActionTriggerProposalInboxItem>,
 *   triggerProposal: Partial<ActionTriggerProposalAcceptanceResult>
 * }> | undefined} [result]
 * @returns {ActionsMutationResult}
 */
const createActionsMutationResult = (animations, result) => ({
  animations,
  ...(result?.proposal !== undefined ? { proposal: createTriggerProposalInboxItem(result.proposal) } : {}),
  ...(result?.triggerProposal !== undefined ? { triggerProposal: createTriggerProposalAcceptanceResult(result.triggerProposal) } : {})
})

module.exports = {
  createActionFrameImportResult,
  createActionTriggerProposalPreviewResult,
  createActionsMutationResult,
  createPetPackMutationResult
}
