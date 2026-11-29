const crypto = require('node:crypto')
const { resolveActionLoop } = require('./single-action-contract')

const normalizeText = (value) => String(value || '').trim()

const createMotionPreset = ({ actionId, id, phases }) => Object.freeze({
  actionId,
  id,
  frameCount: phases.length,
  phases: Object.freeze(phases.map((phase) => Object.freeze({ ...phase })))
})

const MOTION_PRESETS = Object.freeze({
  'idle-subtle-loop-v1': createMotionPreset({
    actionId: 'idle',
    id: 'idle-subtle-loop-v1',
    phases: [
      { id: 'canonical-neutral', prompt: 'match the accepted neutral pose and body root' },
      { id: 'blink-start', prompt: 'begin closing the eyelids while the entire body stays still in the reference resting pose' },
      { id: 'blink-closed', prompt: 'close the eyelids for one natural blink; keep the head outline, mouth or beak and all limbs unchanged' },
      { id: 'blink-open', prompt: 'reopen the eyes without moving or reshaping the body' },
      { id: 'neutral-hold', prompt: 'hold the accepted neutral pose with eyes fully open' },
      { id: 'canonical-return', prompt: 'return to the accepted neutral pose for a seamless loop' }
    ]
  }),
  'running-right-gait-v1': createMotionPreset({
    actionId: 'running-right',
    id: 'running-right-gait-v1',
    phases: [
      { id: 'contact', prompt: 'right-facing first contact pose with opposing locomotion limbs separated' },
      { id: 'down', prompt: 'right-facing down pose with readable weight absorption' },
      { id: 'passing', prompt: 'right-facing first passing pose with the support limb under the body' },
      { id: 'up', prompt: 'right-facing first up pose before the next contact' },
      { id: 'opposite-contact', prompt: 'right-facing opposite contact pose with limb positions reversed' },
      { id: 'opposite-down', prompt: 'right-facing opposite down pose with clear weight transfer' },
      { id: 'opposite-passing', prompt: 'right-facing opposite passing pose with exchanged limb roles' },
      { id: 'loop-close', prompt: 'right-facing loop-closing up pose that returns smoothly to frame 1' }
    ]
  }),
  'waving-four-phase-v1': createMotionPreset({
    actionId: 'waving',
    id: 'waving-four-phase-v1',
    phases: [
      { id: 'neutral', prompt: 'neutral anchored pose with the greeting limb down' },
      { id: 'lift', prompt: 'begin lifting the source-appropriate greeting limb' },
      { id: 'peak', prompt: 'readable raised-limb greeting peak beside the face' },
      { id: 'return', prompt: 'return the greeting limb toward the neutral pose' }
    ]
  }),
  'jumping-five-phase-v1': createMotionPreset({
    actionId: 'jumping',
    id: 'jumping-five-phase-v1',
    phases: [
      { id: 'anticipation', prompt: 'grounded anticipation at the original horizontal root' },
      { id: 'takeoff', prompt: 'clear takeoff with the body leaving the baseline' },
      { id: 'airborne-peak', prompt: 'highest airborne pose with preserved anatomical scale' },
      { id: 'landing', prompt: 'landing pose returning to the original horizontal root' },
      { id: 'grounded-recovery', prompt: 'grounded recovery that closes the loop' }
    ]
  }),
  'failed-eight-phase-v1': createMotionPreset({
    actionId: 'failed',
    id: 'failed-eight-phase-v1',
    phases: [
      { id: 'neutral', prompt: 'neutral anchored state' },
      { id: 'recognition', prompt: 'recognize the failed outcome with a readable local reaction' },
      { id: 'compression', prompt: 'compress the pose without changing anatomical scale' },
      { id: 'dejected-peak', prompt: 'clearest dejected failure pose' },
      { id: 'hold', prompt: 'briefly hold the failure pose' },
      { id: 'recovery-start', prompt: 'begin recovering while the root stays fixed' },
      { id: 'recovery', prompt: 'continue returning toward neutral' },
      { id: 'loop-close', prompt: 'close the loop at the original root and scale' }
    ]
  }),
  'waiting-six-phase-v1': createMotionPreset({
    actionId: 'waiting',
    id: 'waiting-six-phase-v1',
    phases: [
      { id: 'neutral', prompt: 'neutral patient pose' },
      { id: 'attention-shift', prompt: 'small source-appropriate attention shift' },
      { id: 'patient-hold', prompt: 'patient hold distinct from the quiet idle' },
      { id: 'secondary-motion', prompt: 'small waiting-specific secondary movement' },
      { id: 'settle', prompt: 'settle toward the neutral pose' },
      { id: 'neutral-return', prompt: 'return to neutral for a seamless loop' }
    ]
  }),
  'working-six-phase-v1': createMotionPreset({
    actionId: 'running',
    id: 'working-six-phase-v1',
    phases: [
      { id: 'neutral-work', prompt: 'neutral focused work pose' },
      { id: 'engage', prompt: 'engage in the in-place work motion' },
      { id: 'work-peak-a', prompt: 'first readable work peak' },
      { id: 'transition', prompt: 'transition to the complementary work pose' },
      { id: 'work-peak-b', prompt: 'second complementary work peak' },
      { id: 'loop-close', prompt: 'return toward the focused starting pose' }
    ]
  }),
  'review-six-phase-v1': createMotionPreset({
    actionId: 'review',
    id: 'review-six-phase-v1',
    phases: [
      { id: 'neutral', prompt: 'neutral anchored pose' },
      { id: 'inspect-start', prompt: 'begin a deliberate inspection motion' },
      { id: 'inspect-peak', prompt: 'clearest readable inspection pose' },
      { id: 'decision-beat', prompt: 'small decision or acknowledgement beat' },
      { id: 'settle', prompt: 'settle toward the starting pose' },
      { id: 'neutral-return', prompt: 'return to neutral for a seamless loop' }
    ]
  })
})

const DEFAULT_MOTION_PRESET_BY_ACTION = Object.freeze(Object.fromEntries(
  Object.values(MOTION_PRESETS).map((preset) => [preset.actionId, preset.id])
))

const getDefaultMotionPresetId = (actionId) => DEFAULT_MOTION_PRESET_BY_ACTION[normalizeText(actionId)] || ''

const getMotionPreset = (motionPresetId) => MOTION_PRESETS[normalizeText(motionPresetId)] || null

const expandMotionPreset = ({ actionId, motionPresetId, motionParameters = {}, frameCount } = {}) => {
  const normalizedActionId = normalizeText(actionId)
  const preset = MOTION_PRESETS[normalizeText(motionPresetId)]
  if (!preset || preset.actionId !== normalizedActionId) {
    throw new Error(`Unsupported motion preset for ${normalizedActionId || 'action'}`)
  }
  if (Number(frameCount) !== preset.frameCount) {
    throw new Error(`Motion preset ${preset.id} requires ${preset.frameCount} frames`)
  }
  const allowedParameters = new Set(['intensity', 'leadSide'])
  for (const key of Object.keys(motionParameters || {})) {
    if (!allowedParameters.has(key)) throw new Error(`Motion preset contains unknown motion parameter ${key}`)
  }
  const intensity = normalizeText(motionParameters.intensity || 'normal')
  const leadSide = normalizeText(motionParameters.leadSide || 'viewer-left')
  if (!new Set(['subtle', 'normal']).has(intensity)) throw new Error('Motion preset intensity is invalid')
  if (!new Set(['viewer-left', 'viewer-right']).has(leadSide)) throw new Error('Motion preset leadSide is invalid')
  const semanticChecks = preset.phases.map((phase) => phase.id)
  const framePlan = preset.phases.map((phase, index) => (
    `Frame ${index + 1}: ${phase.prompt}; use ${intensity} intensity and let ${leadSide} lead where a side is required.`
  ))
  const payload = {
    version: 1,
    actionId: normalizedActionId,
    motionPresetId: preset.id,
    motionParameters: { intensity, leadSide },
    framePlan,
    movingParts: [resolvePrimaryAnimatedPart({ actionId: normalizedActionId })],
    lockedParts: getDefaultLockedParts({ actionId: normalizedActionId }),
    semanticChecks
  }
  return Object.freeze({
    ...payload,
    hash: crypto.createHash('sha256').update(JSON.stringify(payload)).digest('hex')
  })
}

const getActionText = (action = {}) => [
  action.actionId,
  action.name,
  action.motionPrompt
].map(normalizeText).filter(Boolean).join(' ')

const getActionIdentityText = (action = {}) => [
  action.actionId,
  action.name
].map(normalizeText).filter(Boolean).join(' ')

const getActionId = (action = {}) => normalizeText(action?.actionId).toLowerCase()

const ACTION_CLASS_BY_ID = Object.freeze({
  idle: 'grounded-subtle-loop',
  'running-right': 'grounded-locomotion',
  'running-left': 'grounded-locomotion',
  waving: 'grounded-gesture',
  jumping: 'airborne-arc',
  failed: 'grounded-state-loop',
  waiting: 'grounded-subtle-loop',
  running: 'grounded-work-loop',
  review: 'grounded-state-loop'
})

const getOfficialActionClass = (actionId) => Object.hasOwn(ACTION_CLASS_BY_ID, actionId)
  ? ACTION_CLASS_BY_ID[actionId]
  : undefined

const isWorkStateAction = (value = '') => (
  typeof value === 'object' && getOfficialActionClass(getActionId(value)) === 'grounded-work-loop'
)

const isIdleAction = (value = '') => /(^|\s)(idle|idling|resting-idle)(\s|$)|待机|空闲/i.test(
  typeof value === 'object' ? getActionText(value) : normalizeText(value)
)

const isWavingAction = (value = '') => /wave|waving|挥手|招手|挥爪|paw\s*wave/i.test(
  typeof value === 'object' ? getActionText(value) : normalizeText(value)
)

const isLocomotionAction = (value = '') => {
  if (typeof value === 'object') {
    const actionClass = getOfficialActionClass(getActionId(value))
    if (actionClass) return actionClass === 'grounded-locomotion'
  }
  return /walk|run|running|crawl|fly|flying|走|跑|奔跑|爬行|飞/i.test(
    typeof value === 'object' ? getActionText(value) : normalizeText(value)
  )
}

const isVerticalBounceAction = (value = '') => /jump|hop|bounce|cheer|蹦|跳|弹跳|欢呼/i.test(
  typeof value === 'object' ? getActionText(value) : normalizeText(value)
)

const isPoseTransitionAction = (value = '') => /sit|lie|sleep|wake|stand|fall|坐|躺|睡|醒|站|摔|倒/i.test(
  typeof value === 'object' ? getActionText(value) : normalizeText(value)
)

const isEmoteAction = (value = '') => /emote|emoji|sparkle|heart|expression|face\s*change|表情|爱心|星星/i.test(
  typeof value === 'object' ? getActionText(value) : normalizeText(value)
)

const isReactionAction = (value = '') => /reaction|react|clicked|tap|touch|surprised|startled|hit|被点|点击|触摸|摸|反应|惊讶|吓/i.test(
  typeof value === 'object' ? getActionText(value) : normalizeText(value)
)

const inferAnimationTypeFromText = (value = '') => {
  const text = normalizeText(value)
  if (!text) return ''
  if (isIdleAction(text)) return 'stationary_loop'
  if (isWavingAction(text)) return 'stationary_loop'
  if (isVerticalBounceAction(text)) return 'vertical_bounce'
  if (isLocomotionAction(text)) return 'locomotion_loop'
  if (isPoseTransitionAction(text)) return 'pose_transition'
  if (isReactionAction(text)) return 'reaction'
  if (isEmoteAction(text)) return 'emote'
  return ''
}

const inferAnimationType = (action = {}) => {
  if (isWorkStateAction(action)) return 'stationary_loop'
  if (getOfficialActionClass(getActionId(action)) === 'grounded-locomotion') return 'locomotion_loop'
  if (isIdleAction(action)) return 'stationary_loop'
  const explicit = normalizeText(action.animationType)
  if (explicit) return explicit
  const identityType = inferAnimationTypeFromText(getActionIdentityText(action))
  if (identityType) return identityType
  const promptType = inferAnimationTypeFromText(action.motionPrompt)
  if (promptType) return promptType
  if (resolveActionLoop(action)) return 'stationary_loop'
  return 'reaction'
}

const getDefaultLockedParts = (action = {}) => {
  if (isIdleAction(action)) {
    return [
      'head outline and facial geometry except eyelids',
      'closed mouth or beak shape',
      'resting limbs and appendages',
      'identity markings',
      'body proportions',
      'character scale',
      'torso center',
      'foot baseline',
      'lower-center root',
      'horizontal cell placement'
    ]
  }
  if (isVerticalBounceAction(action) || inferAnimationType(action) === 'vertical_bounce') {
    return [
      'face',
      'eyes',
      'identity markings',
      'body proportions',
      'character scale',
      'horizontal root alignment',
      'silhouette volume'
    ]
  }
  return ['face', 'eyes', 'identity markings', 'body proportions', 'character scale']
}

const resolvePrimaryAnimatedPart = (action = {}) => {
  if (isWorkStateAction(action)) return 'visible attention features and one small identity-safe processing or scanning motion'
  if (isIdleAction(action)) return 'eyelids closing and reopening for one natural blink; the body stays still'
  const custom = Array.isArray(action.animatedParts)
    ? action.animatedParts.map(normalizeText).filter(Boolean)
    : []
  if (custom[0]) return custom[0]
  const animationType = inferAnimationType(action)
  if (isWavingAction(action)) return 'the selected visible waving appendage'
  if (animationType === 'locomotion_loop') return 'the visible locomotion appendages and supporting body motion'
  if (animationType === 'vertical_bounce') return 'the whole-body vertical pose and visible landing supports'
  if (animationType === 'pose_transition') return 'the visible body parts required by the pose transition'
  if (animationType === 'emote') return 'the visible expressive features'
  return 'the visible parts required to communicate the reaction'
}

const ACTION_PHASES = Object.freeze({
  idle: Object.freeze([
    'match the canonical identity pose, viewpoint, silhouette, scale, markings, accessories, and lower-center root',
    'begin closing the eyelids while the body remains still',
    'close the eyelids for one blink while preserving the canonical silhouette',
    'reopen the eyes without changing scale or viewpoint'
  ]),
  wave: Object.freeze([
    'neutral anchored pose with the selected waving appendage at rest',
    'begin lifting the selected waving appendage while the body root stays fixed',
    'raise the selected waving appendage into a clearly readable greeting pose',
    'tilt the raised appendage outward at the wave peak',
    'tilt the raised appendage inward while beginning to lower it',
    'return close to the neutral anchored starting pose'
  ]),
  work_state: Object.freeze([
    'neutral focused pose with the complete character anchored at the lower-center root',
    'begin one small readable processing or scanning motion using visible attention features',
    'reach the clearest focused work-state moment without changing viewpoint or body root',
    'shift the small processing or scanning motion to its complementary position',
    'return toward the neutral focused pose while preserving identity and scale'
  ]),
  locomotion_loop: Object.freeze([
    'first in-place contact pose with opposing visible locomotion appendages clearly separated',
    'down pose with readable weight absorption and the root kept in place',
    'first passing pose with supporting and moving appendages exchanging roles',
    'first up pose with a small body rise before the next contact',
    'opposite contact pose with the visible appendage pattern reversed',
    'opposite down pose with readable weight transfer',
    'opposite passing pose with supporting and moving appendages exchanged'
  ]),
  vertical_bounce: Object.freeze([
    'grounded neutral pose at the original baseline',
    'anticipation compression at the original baseline',
    'lift-off pose beginning clear upward movement',
    'airborne rise with the full character separated from the baseline',
    'highest airborne peak with stable horizontal alignment',
    'controlled descent toward the original baseline',
    'landing compression at the original baseline',
    'recovery pose returning to the starting alignment'
  ]),
  pose_transition: Object.freeze([
    'clear complete starting pose',
    'early transition away from the starting pose',
    'readable midpoint with stable identity and proportions',
    'late transition approaching the requested final pose',
    'clear complete final pose with the character centered and aligned'
  ]),
  emote: Object.freeze([
    'neutral readable expression with the character anchored',
    'expression begins using only the permitted visible expressive features',
    'expression rises toward the requested emotion',
    'clearest expression peak',
    'expression begins to recover while identity remains stable'
  ]),
  reaction: Object.freeze([
    'neutral or anticipation pose with the character fully visible and anchored',
    'reaction begins in the permitted visible parts',
    'reaction rises toward the requested state',
    'clearest readable reaction peak',
    'controlled recovery with the same root anchor and scale'
  ])
})

const ACTION_LOOP_ENDINGS = Object.freeze({
  idle: 'settle back into the canonical starting pose for a seamless quiet loop',
  work_state: 'settle into the starting focused pose for a seamless stationary loop',
  locomotion_loop: 'loop-closing up-to-contact transition that returns smoothly to the first pose',
  emote: 'loop-compatible return toward the neutral expression',
  reaction: 'settled ending pose compatible with the requested loop or stop'
})

const stripFramePrefix = (value) => normalizeText(value).replace(/^Frame\s+\d+\s*:\s*/i, '').replace(/[.。]+$/, '')

const getCustomFramePoses = (action) => Array.isArray(action.framePlan)
  ? action.framePlan.map(stripFramePrefix).filter(Boolean)
  : []

const describeCustomOneShotPlayback = ({ action, frameCount }) => {
  if (frameCount <= 0 || resolveActionLoop(action) !== false || !getCustomFramePoses(action).length) return ''
  return 'use each cell description as a visual pose only; hold the last requested pose as the settled ending, without restarting the motion'
}

const hasExplicitFacing = (action) => ['viewer-left', 'viewer-right'].includes(action.actionContract?.facing)

const getIdlePhases = (action) => hasExplicitFacing(action)
  ? [
      'match the quiet reference pose from the specified facing, with the same scale, markings, accessories, and lower-center root',
      ACTION_PHASES.idle[1],
      'close the eyelids for one blink while preserving the silhouette in the specified facing',
      ACTION_PHASES.idle[3]
    ]
  : ACTION_PHASES.idle

const expandPhases = (phases, count) => {
  const normalized = phases.map(stripFramePrefix).filter(Boolean)
  if (!normalized.length) return ACTION_PHASES.reaction.slice(0, Math.min(count, ACTION_PHASES.reaction.length))
  if (count === 1) return [normalized[0]]
  return Array.from({ length: count }, (_, index) => {
    const position = (index * (normalized.length - 1)) / (count - 1)
    const lowerIndex = Math.floor(position)
    const upperIndex = Math.ceil(position)
    if (lowerIndex === upperIndex) return normalized[lowerIndex]
    const fraction = position - lowerIndex
    if (fraction < 0.34) return normalized[lowerIndex]
    if (fraction > 0.66) return normalized[upperIndex]
    return `controlled in-between pose from ${normalized[lowerIndex]} toward ${normalized[upperIndex]}`
  })
}

const groupOneShotCustomPoses = (poses, count) => {
  const groups = Array.from({ length: count }, () => [])
  if (poses.length >= count) {
    return groups.map((_, index) => poses.slice(
      Math.floor(index * poses.length / count),
      Math.floor((index + 1) * poses.length / count)
    ))
  }
  poses.forEach((pose, index) => {
    const cell = poses.length === 1 ? count - 1 : Math.floor(index * (count - 1) / (poses.length - 1))
    groups[cell].push(pose)
  })
  return groups
}

const describeFramePoseGroup = (poses) => `progress through these poses in order and show the last one: ${poses.join('; ')}`

const buildActionFrameBeats = ({ action = {}, frameCount = 6 } = {}) => {
  const count = Math.max(1, Math.floor(Number(frameCount)) || 1)
  const custom = getCustomFramePoses(action)
  const oneShot = resolveActionLoop(action) === false
  if (oneShot && custom.length) {
    return groupOneShotCustomPoses(custom, count).map((poses, index) => poses.length > 1
      ? { frame: index + 1, poses }
      : { frame: index + 1, beat: poses[0] || 'controlled in-between pose approaching the next specified pose' })
  }
  const animationType = inferAnimationType(action)
  const phaseType = isWorkStateAction(action) ? 'work_state'
    : isIdleAction(action) ? 'idle'
      : isWavingAction(action) ? 'wave'
        : Object.hasOwn(ACTION_PHASES, animationType) ? animationType : 'reaction'
  const phases = phaseType === 'idle' ? getIdlePhases(action) : ACTION_PHASES[phaseType]
  const loopEnding = phaseType === 'idle' && hasExplicitFacing(action)
    ? 'settle back into the starting pose in the specified facing for a seamless quiet loop'
    : ACTION_LOOP_ENDINGS[phaseType]
  const oneShotEnding = animationType === 'locomotion_loop'
    ? 'finish the in-place gait in a settled, supported stopping pose'
    : 'finish the action in a settled pose without restarting the motion'
  const ending = oneShot && loopEnding ? oneShotEnding : loopEnding
  const beats = expandPhases(custom.length >= 2 ? custom : ending ? [...phases, ending] : phases, count)
  if (count > 1 && action.actionContract?.loop && ['pose_transition', 'reaction', 'emote'].includes(animationType)) {
    beats[count - 1] = 'recover toward the first pose in a smooth wraparound transition'
  }
  return beats.map((beat, index) => ({ frame: index + 1, beat }))
}

const buildActionFramePlan = (options) => buildActionFrameBeats(options).map(({ frame, beat, poses }) =>
  `Frame ${frame}: ${poses ? describeFramePoseGroup(poses) : beat}.`)

const getKeyframePoseInstruction = ({ action = {}, keyframeRole = 'start' } = {}) => {
  const isStart = /start|first|neutral/i.test(normalizeText(keyframeRole))
  const animationType = inferAnimationType(action)
  const changesFacing = hasExplicitFacing(action)
  if (isWorkStateAction(action) || getActionId(action) === 'review') {
    const leadSide = action.motionParameters?.leadSide === 'viewer-right' ? 'viewer-right' : 'viewer-left'
    if (isStart && getActionId(action) === 'running' && action.name === 'stationary focused work with downward head') return `Pose: existing ${leadSide} tip crosses far rim and presses lower dark screen bar. Other appendage grips side only; no third tip on rim. Tilt head down; pupils aim at screen, not viewer. Feet planted. Screen up like a lap drawing board.`
    if (isStart && getActionId(action) === 'running') return `Pose: existing ${leadSide} appendage tip touches the screen interior, pads toward screen. Opposite appendage grips tablet side. Gaze down at screen; feet planted. Screen faces up, visible to viewer like a lap drawing board.`
    if (!isStart && getActionId(action) === 'running' && action.name === 'articulated focused work lift') return `Pose: keep exact white paw outline and pixel texture. No toe beads or pad dots. Wrist/arm stay still. Raise only leading tip edge four pixels above lower bar. Other tip grips side; gaze down; feet planted.`
    if (!isStart && getActionId(action) === 'running') return `Pose: lift existing ${leadSide} tip one paw-height above screen interior, below chin; show a clear air gap. Pads down toward screen, back toward viewer. Other appendage grips rigid tablet. Gaze down at screen; feet planted.`
    return isStart
      ? `Pose: the existing ${leadSide} appendage tip rests over a held tablet, ready to tap. The opposite appendage grips the tablet side. Both feet planted; head, open eyes, closed beak and viewpoint unchanged.`
      : 'Pose: clearest processing, focus, or scanning moment using only a small identity-safe local motion while the body root, scale, and viewpoint remain fixed.'
  }
  if (isIdleAction(action)) {
    return isStart
      ? changesFacing
        ? 'Pose: retain the quiet reference pose as seen from the specified viewpoint; do not change limb placement merely to neutralize the pose.'
        : 'Pose: match the canonical reference pose and viewpoint as closely as possible; do not force a new front-facing view or change limb placement merely to neutralize the pose.'
      : `Pose: preserve the quiet pose and silhouette ${changesFacing ? 'in the specified facing' : 'from the reference'} with only one subtle identity-safe local change; no action extreme, large appendage movement, or body-root motion.`
  }
  if (isStart) {
    if (animationType === 'locomotion_loop') return 'Pose: side-profile first contact, full body visible. Preserve source limb count and anatomy. Keep locomotion limbs and feet readable and separated, one foot planted under the body, opposing limbs extended, near/far limbs staggered.'
    if (animationType === 'vertical_bounce' && action.name === 'grounded jump anticipation') return 'Pose: bend existing support joints deeply; lower chest and pelvis toward planted feet without shrinking head or torso. For a quadruped, bend front elbows and rear hocks, not straight forelegs or an upright seated chest.'
    if (animationType === 'vertical_bounce') return 'Pose: grounded anticipation pose at the original baseline, full body visible and ready to jump.'
    return 'Pose: full-body neutral pose with the body anchored and visible motion appendages at rest unless the source image clearly uses a different neutral stance.'
  }
  if (animationType === 'locomotion_loop') return 'Pose: opposite contact or passing pose of the gait cycle, with the source character\'s existing locomotion limbs and feet readable and reversed from the start while original anatomy, identity, scale, and root remain stable.'
  if (animationType === 'vertical_bounce' && action.name === 'articulated airborne jump apex') return 'Pose: edit only existing limb joints: flex front elbows with tips below chest, fold support feet under belly. Preserve head, torso and tail pixels, positions and scale. Do not redraw the face or move the whole body.'
  if (animationType === 'vertical_bounce') return 'Pose: airborne peak with the full body clearly above the starting baseline; preserve identity, scale, and horizontal root alignment so the final sequence can return to the same baseline.'
  if (isWavingAction(action)) return 'Pose: full-body action pose with the selected visible waving appendage clearly changed from neutral and fully raised into a readable greeting while the rest of the identity, scale, and lower-center root remain stable.'
  return `Pose: full-body action peak with the ${resolvePrimaryAnimatedPart(action)} clearly changed from neutral while identity, scale, and lower-center root remain stable.`
}

module.exports = {
  ACTION_CLASS_BY_ID,
  MOTION_PRESETS,
  buildActionFrameBeats,
  buildActionFramePlan,
  describeCustomOneShotPlayback,
  describeFramePoseGroup,
  expandMotionPreset,
  getActionText,
  getMotionPreset,
  getDefaultMotionPresetId,
  getDefaultLockedParts,
  getOfficialActionClass,
  getKeyframePoseInstruction,
  inferAnimationType,
  isEmoteAction,
  isIdleAction,
  isLocomotionAction,
  isPoseTransitionAction,
  isReactionAction,
  isVerticalBounceAction,
  isWavingAction,
  isWorkStateAction,
  resolvePrimaryAnimatedPart
}
