// Build action candidate prompts and immutable action task contracts.

const { createDirectionalGaitPlan } = require('../directional-gait-plan')
const { WAITING_PHASES } = require('../waiting-motion-contract')
const { inferAnimationType } = require('../action-semantics')
const { createProviderImageTask } = require('../provider-image-task')

const SOFT_IDENTITY_DESCRIPTOR_RETRY_BAND = Object.freeze({
  minExclusive: 70,
  maxInclusive: 80
})

const isSoftIdentityDescriptorRetryEligible = (quality = null) => {
  if (!quality || quality.ok === true) return false
  if (quality.safeComposition === false) return false
  const failures = Array.isArray(quality.failureConditions) ? quality.failureConditions : []
  if (!failures.includes('identity-descriptor-distance-high')) return false
  if (failures.includes('raw-score-below-minimum')) return false
  if (failures.includes('identity-color-distance-high')) return false
  const distance = Number(quality.identityDescriptorDistance)
  if (!Number.isFinite(distance)) return false
  return distance > SOFT_IDENTITY_DESCRIPTOR_RETRY_BAND.minExclusive &&
    distance <= SOFT_IDENTITY_DESCRIPTOR_RETRY_BAND.maxInclusive
}

const createSoftIdentityRetryRequestedChanges = ({
  action = {},
  keyframeRole = 'start',
  quality = null
} = {}) => {
  const actionLabel = String(action?.name || action?.actionId || 'the action').trim() || 'the action'
  const roleLabel = String(keyframeRole || 'start').trim().toLowerCase() === 'peak' ? 'peak' : 'start'
  const distance = Number(quality?.identityDescriptorDistance)
  const distanceHint = Number.isFinite(distance)
    ? ` The previous candidate was only mildly off identity (descriptor distance about ${distance.toFixed(1)}).`
    : ''
  return [
    `Retry the ${roleLabel} pose for ${actionLabel} with a stronger identity lock against the attached reference.`,
    'Preserve the exact face, eyes, markings, colors, accessories, silhouette volume, body proportions, and character scale from the identity reference.',
    'Keep the same lower-center root and foot baseline; stay in place with no cross-cell translation.',
    `Only adjust the requested ${roleLabel} pose mechanics; do not redesign the character.${distanceHint}`
  ]
}

const CANONICAL_DIVERSITY_PROFILES = Object.freeze([
  'identity-faithful-balanced-v1',
  'silhouette-readability-v1',
  'small-scale-detail-v1',
  'identity-safe-alternate-neutral-v1'
])

const createCanonicalRequestedChanges = (diversityProfileId) => {
  if (diversityProfileId === 'silhouette-readability-v1') {
    return ['preserve the exact source identity while keeping the full-body silhouette readable at small runtime size']
  }
  if (diversityProfileId === 'small-scale-detail-v1') {
    return ['preserve the source-authentic high-value markings and distinguishing details at small runtime size']
  }
  if (diversityProfileId === 'identity-safe-alternate-neutral-v1') {
    return [
      'preserve the exact referenced identity, proportions, markings, accessories, palette, rendering medium, and subject lighting while creating a visibly different calm neutral presentation with small source-compatible limb separation, a subtle natural head angle, and a clean readable silhouette; use no action gesture or redesigned expression, do not change the view or hide identity-bearing features, and do not change the rendering style'
    ]
  }
  return ['preserve the exact source identity and rendering style with balanced full-body framing']
}

const ACTION_CANDIDATE_PROMPT_STRATEGIES = Object.freeze({
  identityStrict: Object.freeze({
    id: 'identity-strict-motion-v1',
    requestedChanges: Object.freeze([
      'preserve the exact referenced identity, face, markings, proportions, palette, accessories, viewpoint, lighting, and rendering style while realizing every ordered motion beat'
    ])
  }),
  motionClarity: Object.freeze({
    id: 'motion-clarity-identity-locked-v1',
    requestedChanges: Object.freeze([
      'keep every referenced identity feature unchanged while making the ordered motion beats visibly distinct through clear silhouette separation and a stable lower-center body root'
    ])
  }),
  duplicateReplacement: Object.freeze({
    id: 'identity-safe-action-alternate-v1',
    requestedChanges: Object.freeze([
      'preserve the exact referenced identity, viewpoint, grid, proportions, palette, accessories, lighting, and rendering style while creating a visibly different action-correct realization through source-compatible limb phase and silhouette separation'
    ])
  })
})

const ACTION_REPAIR_REQUESTED_CHANGES = Object.freeze({
  'identity-descriptor-distance-high': 'restore the exact referenced face, head, markings, proportions, palette, accessories, and silhouette in every frame',
  'identity-drift': 'restore the exact referenced face, head, markings, proportions, palette, accessories, and silhouette in every frame',
  'body-scale-profile-drift': 'keep standing-equivalent anatomy and camera distance equal to the reference across every frame',
  'body-scale-variance-high': 'keep one consistent anatomical scale and camera distance across every frame',
  'anchor-baseline-drift': 'keep the grounded lower-center body root and contact line fixed across every frame',
  'cell-edge-contact': 'reduce pose extent without changing anatomical scale and leave clear cell padding around the complete body',
  'paste-clamped': 'reduce pose extent without changing anatomical scale and keep the complete body inside every cell',
  'empty-used-cell': 'place one complete full-body pose inside every required cell',
  'incomplete-subject': 'restore the complete body and every referenced anatomy or accessory in every frame',
  'action-semantic-missing': 'make every required ordered motion beat visibly readable without redesigning the character',
  'action-unreadable': 'make every required ordered motion beat visibly readable without redesigning the character',
  'cross-frame-inconsistent': 'preserve consistent anatomy, proportions, markings, and rendering across all ordered frames while changing only the required motion',
  'jumping-trajectory-missing': 'show the required readable airborne path and landing progression across the ordered frames',
  'loop-closure-drift': 'return the final pose naturally toward the first pose while keeping the intermediate motion distinct',
  'detached-effect-contamination': 'remove trails, particles, floor marks, shadows, props, and detached visual effects',
  'small-scale-unreadable': 'strengthen the referenced silhouette and identity-bearing details so every frame stays readable at small size',
  'style-drift': 'restore the exact referenced rendering medium, surface treatment, subject lighting, and rendering style',
  'visual-score-overall-below-minimum': 'strengthen identity fidelity, complete-body readability, and ordered action clarity without changing the design',
  'visual-confidence-low': 'make the complete identity-preserving action result visually unambiguous in every required frame'
})

const resolveActionCandidatePromptStrategy = ({ attemptKind = 'initial', dispatchIndex = 1, failureCodes = [] } = {}) => {
  if (attemptKind === 'duplicate-replacement') return ACTION_CANDIDATE_PROMPT_STRATEGIES.duplicateReplacement
  if (attemptKind === 'repair') {
    const scoreReasons = {
      'visual-score-identity-below-minimum': 'identity-drift',
      'visual-score-actionReadability-below-minimum': 'action-unreadable',
      'visual-score-crossFrame-below-minimum': 'cross-frame-inconsistent',
      'visual-score-smallScale-below-minimum': 'small-scale-unreadable',
      'visual-score-style-below-minimum': 'style-drift'
    }
    const codes = (Array.isArray(failureCodes) ? failureCodes : []).map((code) => String(code || ''))
    const requestedChange = [...codes.filter((code) => code !== 'visual-score-overall-below-minimum'), ...codes.filter((code) => code === 'visual-score-overall-below-minimum')]
      .map((code) => ACTION_REPAIR_REQUESTED_CHANGES[scoreReasons[code] || code.replace(/^visual-defect-/, '')])
      .find(Boolean)
    return Object.freeze({
      id: 'reason-directed-action-repair-v1',
      requestedChanges: Object.freeze([
        requestedChange || 'preserve every identity and layout constraint while correcting the visible action-sheet defect'
      ])
    })
  }
  return Number(dispatchIndex) === 1
    ? ACTION_CANDIDATE_PROMPT_STRATEGIES.identityStrict
    : ACTION_CANDIDATE_PROMPT_STRATEGIES.motionClarity
}

// The held-task realization must reach generation, individual review and final
// review with the same ordered gestures. Generic "work peak" labels omit the
// allowed tablet and leave both the model and evaluator to invent the motion.
const HELD_TASK_PHASES = Object.freeze({
  running: Object.freeze([
    'gaze down at screen; tip touches screen interior below the top rim; crosses far rim and presses lower dark screen bar',
    'lift lead appendage tip one paw-height above screen interior, still below chin; opposite appendage grips side',
    'first work tap: tip touches screen interior below the top rim; crosses far rim and presses lower dark screen bar',
    'lift lead appendage tip one paw-height above screen interior between taps, still below chin',
    'second work tap: tip touches screen interior below the top rim; crosses far rim and presses lower dark screen bar',
    'return to starting contact: tip touches screen interior below the top rim; crosses far rim and presses lower dark screen bar'
  ]),
  review: Object.freeze([
    'focused inspection gaze at the tablet center; both holding appendages still',
    'shift the head and gaze slightly toward the left side of the tablet for inspection',
    'shift the head and gaze slightly toward the right side of the tablet for inspection',
    'make one small downward acknowledgement nod after checking the tablet',
    'raise the head from the nod toward the original inspection pose',
    'return the head and gaze to the tablet center as in the first frame'
  ])
})

const resolveQualityFirstFramePlan = (action) => {
  if (action.actionId === 'jumping') {
    return [
      'grounded anticipation crouch with all supporting feet planted; both front appendages lowered',
      'push off: extend the original support joints to leave the baseline; front appendages reach downward, never wave',
      'airborne apex: fold existing feet below the belly; front appendages stay lowered; preserve the original head and torso dimensions',
      'land now: existing support tips firmly planted flat at the original baseline; flex the support joints and lower the torso onto planted supports to absorb impact; no hanging or hovering support tips',
      'recover the grounded crouch exactly as in frame 1 with the same feet planted and appendages lowered'
    ].map((phase, index) => `Frame ${index + 1}: ${phase}; ${index === 3 ? 'same skull width and torso length' : 'identical skull width and torso length in every cell; change joint angles and vertical placement only'}.`)
  }
  if (action.actionId === 'running-right' || action.actionId === 'running-left') {
    const facing = action.actionId === 'running-left' ? 'left' : 'right'
    return createDirectionalGaitPlan({ facing }).framePlan
  }
  if (action.actionId === 'waiting') {
    return WAITING_PHASES.map((phase, index) => `Frame ${index + 1}: ${phase.beat}.`)
  }
  const phases = HELD_TASK_PHASES[action.actionId]
  if (!phases) return action.framePlan
  const { intensity = 'normal', leadSide = 'viewer-left' } = action.motionParameters || {}
  return phases.map((phase, index) => `Frame ${index + 1}: ${phase}; same connected rigid tablet; ${intensity} intensity; ${leadSide} leads.`)
}

const createQualityFirstActionCandidateTask = ({ action, attemptKind = 'initial', dispatchIndex = 1, failureCodes = [] } = {}) => {
  if (!action || typeof action !== 'object') throw new Error('Quality-first action candidate requires an action policy')
  const strategy = resolveActionCandidatePromptStrategy({ attemptKind, dispatchIndex, failureCodes })
  const taskState = action.actionId === 'running' || action.actionId === 'review'
  const framePlan = resolveQualityFirstFramePlan(action)
  const animationType = taskState ? 'stationary_loop' : inferAnimationType(action)
  const directionalGait = animationType === 'locomotion_loop'
  const viewDirection = directionalGait
    ? `strict ${action.actionId === 'running-left' ? 'left' : 'right'}-facing 90-degree side profile for both body and head throughout the cycle; gaze follows travel direction`
    : 'preserve the canonical viewpoint'
  return createProviderImageTask({
    taskType: 'action-frame-sheet',
    stage: attemptKind === 'repair' ? 'repair' : 'final',
    canvas: action.layout.canvas,
    sheet: { frameCount: action.frameCount, columns: action.layout.columns, rows: action.layout.rows, readingOrder: 'left-to-right-top-to-bottom' },
    referenceRole: 'action-reference-board',
    referenceInterpretation: {
      type: 'identity-comparison',
      primaryRegion: directionalGait ? 'the smaller prepared side-contact pose anchor grid on the right' : action.actionId === 'running' ? 'the prepared contact pose above and lift pose below on the right' : action.actionId === 'jumping' ? 'the prepared grounded crouch above and articulated airborne apex below on the right' : 'the canonical character anchor grid on the left',
      secondaryRegion: directionalGait || ['running', 'jumping'].includes(action.actionId) ? 'the full-resolution canonical identity view on the left' : 'the source-detail view on the right',
      ignorePresentationLayout: true
    },
    subject: { count: 1, framing: 'full-body', targetOccupancyPercent: 72, safePaddingPercent: 10, rootAnchor: 'lower-center' },
    action: {
      name: action.actionId === 'running' ? 'stationary focused task work' : action.actionId === 'review' ? 'deliberate task inspection' : action.actionId,
      animationType,
      viewDirection,
      moment: framePlan.join('; '),
      ...(taskState ? { heldObject: 'task-tablet-v1' } : {}),
      movingParts: taskState
        ? action.actionId === 'running'
          ? [
              'focused gaze down at tablet screen throughout; preserve eye shape, expression and head anatomy',
              'tablet screen faces up and stays visible to the viewer like a lap drawing board; lead appendage stays below the chin, its back toward the viewer and pads toward the screen; opposite appendage grips the tablet',
              'one existing lead tip makes two taps on tablet screen interior below the rim; lift one paw-height between taps, below chin; hover and press separation must be visible at 128px'
            ]
          : ['the head and gaze deliberately inspect the held tablet, pause to check it, then make one small acknowledgement nod; both holding appendages stay still']
        : action.actionId === 'waiting'
          ? WAITING_PHASES.slice(1, 5).map(phase => phase.beat)
        : directionalGait
          ? [
              'preserve the source limb count and original anatomy; for four-legged sources coordinate fore and hind pairs in opposition, and for two-legged sources use only their original pair',
              'exchange near-side and far-side support and recovery roles in the second half; keep overlapping feet separated and readable'
            ]
          : action.movingParts,
      ...(taskState ? { forbiddenMotion: ['foot-running gait', 'body translation across the canvas', 'camera or viewpoint change', 'tablet bending, scaling, or detaching from the holding appendages', 'blinking or winking', 'mouth or expression changes', 'motion lines or detached effects', ...(action.actionId === 'running' ? ['gaze toward the viewer instead of the task screen', 'palm or pads facing the viewer like a wave', 'lead appendage rising beside the face', 'tapping only the tablet frame or top rim'] : [])] } : {}),
      ...(action.actionId === 'waiting' ? { forbiddenMotion: ['greeting wave or appendage beside the face', 'blink or wink', 'nod or downward slouch', 'mouth or expression change', 'body translation or viewpoint change', 'held props', 'motion lines or detached effects'] } : {}),
      ...(action.actionId === 'jumping' ? { forbiddenMotion: ['no raised greeting appendage or paw pads facing the viewer', 'head or torso resizing between cells', 'stretching the body instead of extending its support joints', 'viewpoint or expression change'] } : {}),
      lockedParts: action.actionId === 'running' ? [...action.fixedParts.filter(part => !['head', 'eyes'].includes(part)), 'face design', 'skull width', 'prepared downward head angle', 'eye shape'] : action.fixedParts,
      loopIntent: 'closed loop',
      framePlan
    },
    strategyId: strategy.id,
    requestedChanges: strategy.requestedChanges.map((change) => directionalGait
      ? change.replace(/viewpoint/g, 'requested side-view direction across all frames')
      : change),
    actionClass: action.actionClass,
    anchorPolicy: action.anchorPolicy,
    componentPolicy: action.componentPolicy,
    effectPolicy: action.effectPolicy,
    motionPresetId: action.motionPresetId,
    framePlanVersion: action.framePlanVersion
  })
}

module.exports = {
  resolveQualityFirstFramePlan,
  isSoftIdentityDescriptorRetryEligible,
  createSoftIdentityRetryRequestedChanges,
  CANONICAL_DIVERSITY_PROFILES,
  createCanonicalRequestedChanges,
  createQualityFirstActionCandidateTask,
  SOFT_IDENTITY_DESCRIPTOR_RETRY_BAND
}
