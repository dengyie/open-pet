/**
 * Structured tool definitions, sprite-plan proposal validation, and shadow snapshot
 * sanitization helpers for the Hatch-pet agent.
 */

const crypto = require('crypto')
const { VIEWER_SIDES } = require('../../../../../examples/plugins/creator-studio/lib/creator-visual-intent')
const {
  HATCH_PET_CAPABILITY_TOOL_NAME,
  HATCH_PET_DECISION_TOOL_NAME,
  HATCH_PET_SPRITE_PLAN_TOOL_NAME,
  SPRITE_PRESET_BY_ACTION
} = require('./constants')
const {
  createInvalidSpritePlanError,
  isPlainObject,
  normalizeText
} = require('./provider-errors')

const assertExactKeys = (value, keys, label) => {
  if (!isPlainObject(value) || Object.keys(value).sort().join('\n') !== keys.slice().sort().join('\n')) {
    throw createInvalidSpritePlanError(`${label} fields are invalid`)
  }
}

const validateSpritePlanProposal = (value) => {
  assertExactKeys(value, ['schemaVersion', 'assetClass', 'actions'], 'top-level')
  if (value.schemaVersion !== 1) {
    const receivedType = value.schemaVersion === null ? 'null' : Array.isArray(value.schemaVersion) ? 'array' : typeof value.schemaVersion
    throw createInvalidSpritePlanError(`schemaVersion must be 1 (received ${receivedType})`)
  }
  if (!['grounded-compact-character', 'grounded-elongated-character', 'floating-character'].includes(value.assetClass)) {
    throw createInvalidSpritePlanError('assetClass is invalid')
  }
  const requiredActionIds = Object.keys(SPRITE_PRESET_BY_ACTION)
  if (!Array.isArray(value.actions) || value.actions.length !== requiredActionIds.length) {
    throw createInvalidSpritePlanError('actions must contain all registered official actions')
  }
  const seen = new Set()
  const actions = value.actions.map((action) => {
    assertExactKeys(action, ['actionId', 'motionPresetId', 'motionParameters'], 'action')
    const actionId = String(action.actionId || '')
    if (!SPRITE_PRESET_BY_ACTION[actionId] || seen.has(actionId)) {
      throw createInvalidSpritePlanError('actionId is invalid or duplicated')
    }
    seen.add(actionId)
    const expectedMotionPresetId = SPRITE_PRESET_BY_ACTION[actionId]
    if (action.motionPresetId !== expectedMotionPresetId) {
      throw createInvalidSpritePlanError(`motionPresetId for ${actionId} must be ${expectedMotionPresetId}`)
    }
    assertExactKeys(action.motionParameters, ['intensity', 'leadSide'], 'motionParameters')
    if (!['subtle', 'normal'].includes(action.motionParameters.intensity)) {
      throw createInvalidSpritePlanError('motion intensity is invalid')
    }
    if (!VIEWER_SIDES.includes(action.motionParameters.leadSide)) {
      throw createInvalidSpritePlanError('motion leadSide is invalid')
    }
    return Object.freeze({ actionId, motionPresetId: action.motionPresetId, motionParameters: Object.freeze({ ...action.motionParameters }) })
  })
  if (!seen.has('idle')) throw createInvalidSpritePlanError('idle action is required')
  if (requiredActionIds.some((actionId) => !seen.has(actionId))) {
    throw createInvalidSpritePlanError('actions must contain all registered official actions')
  }
  return Object.freeze({ schemaVersion: 1, assetClass: value.assetClass, actions: Object.freeze(actions) })
}

const createSpritePlanTool = () => ({
  type: 'function',
  function: {
    name: HATCH_PET_SPRITE_PLAN_TOOL_NAME,
    description: 'Choose a registered character morphology and registered motion presets for the requested sprite set.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        schemaVersion: { type: 'integer', enum: [1] },
        assetClass: { type: 'string', enum: ['grounded-compact-character', 'grounded-elongated-character', 'floating-character'] },
        actions: {
          type: 'array',
          minItems: Object.keys(SPRITE_PRESET_BY_ACTION).length,
          maxItems: 8,
          items: {
            type: 'object',
            additionalProperties: false,
            properties: {
              actionId: { type: 'string', enum: Object.keys(SPRITE_PRESET_BY_ACTION) },
              motionPresetId: { type: 'string', enum: Object.values(SPRITE_PRESET_BY_ACTION) },
              motionParameters: {
                type: 'object',
                additionalProperties: false,
                properties: {
                  intensity: { type: 'string', enum: ['subtle', 'normal'] },
                  leadSide: { type: 'string', enum: [...VIEWER_SIDES] }
                },
                required: ['intensity', 'leadSide']
              }
            },
            required: ['actionId', 'motionPresetId', 'motionParameters']
          }
        }
      },
      required: ['schemaVersion', 'assetClass', 'actions']
    }
  }
})

const createDecisionTool = () => ({
  type: 'function',
  function: {
    name: HATCH_PET_DECISION_TOOL_NAME,
    description: 'Choose one bounded next decision for the current OpenPet hatch-pet shadow-planning state.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        schemaVersion: { type: 'integer', enum: [1] },
        decision: {
          type: 'string',
          enum: [
            'generate-identity',
            'retry-identity',
            'generate-action',
            'retry-action',
            'switch-image-model',
            'accept-stage',
            'omit-optional-action',
            'request-user-input',
            'request-human-review',
            'stop-run'
          ]
        },
        scope: {
          type: 'object',
          additionalProperties: false,
          properties: {
            actionId: { type: 'string', pattern: '^[a-z0-9][a-z0-9-]{0,79}$' }
          }
        },
        imageModel: {
          type: 'object',
          additionalProperties: false,
          properties: {
            provider: { type: 'string', minLength: 1, maxLength: 160 },
            model: { type: 'string', minLength: 1, maxLength: 160 }
          },
          required: ['provider', 'model']
        },
        strategy: {
          type: 'object',
          additionalProperties: false,
          properties: {
            promptStrategyId: { type: 'string', minLength: 1, maxLength: 160 },
            referenceStrategyId: { type: 'string', minLength: 1, maxLength: 160 },
            requestedChanges: {
              type: 'array',
              maxItems: 8,
              items: { type: 'string', minLength: 1, maxLength: 240 }
            }
          },
          required: ['promptStrategyId', 'referenceStrategyId', 'requestedChanges']
        },
        reasonCodes: {
          type: 'array',
          maxItems: 12,
          items: { type: 'string', pattern: '^[a-z0-9][a-z0-9-]{0,79}$' }
        },
        confidence: { type: 'number', minimum: 0, maximum: 1 }
      },
      required: ['schemaVersion', 'decision', 'scope', 'reasonCodes', 'confidence']
    }
  }
})

const createCapabilityTool = () => ({
  type: 'function',
  function: {
    name: HATCH_PET_CAPABILITY_TOOL_NAME,
    description: 'Confirm that the configured model can return a forced structured tool call.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        supported: { type: 'boolean' },
        schemaVersion: { type: 'integer', enum: [1] }
      },
      required: ['supported', 'schemaVersion']
    }
  }
})

const createLegalDecisions = ({ mode, stage }) => {
  if (stage !== 'planning') return ['stop-run']
  if (mode === 'single-action') return ['generate-action', 'request-user-input', 'stop-run']
  return ['generate-identity', 'request-user-input', 'stop-run']
}

const sanitizeWorkflowEvidence = (value) => {
  const source = isPlainObject(value) ? value : {}
  const provider = isPlainObject(source.provider) ? source.provider : {}
  return {
    provider: {
      ready: provider.ready === true,
      code: normalizeText(provider.code, 80),
      message: normalizeText(provider.message, 240),
      provider: normalizeText(provider.provider, 160),
      model: normalizeText(provider.model, 160)
    }
  }
}

const sanitizeScope = (value) => {
  const source = isPlainObject(value) ? value : {}
  const actionId = normalizeText(source.actionId, 80)
  return actionId ? { actionId } : {}
}

const createSnapshotHash = (snapshot) => crypto
  .createHash('sha256')
  .update(JSON.stringify(snapshot))
  .digest('hex')

module.exports = {
  createCapabilityTool,
  createDecisionTool,
  createLegalDecisions,
  createSnapshotHash,
  createSpritePlanTool,
  sanitizeScope,
  sanitizeWorkflowEvidence,
  validateSpritePlanProposal
}
