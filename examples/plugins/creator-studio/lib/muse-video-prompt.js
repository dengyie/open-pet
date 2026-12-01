// This version describes provider prompting, not runtime sprite processing.
const { WAITING_MOTION_INSTRUCTION } = require('./waiting-motion-contract')
const { VIDEO_GEOMETRY_LOCK, JUMPING_INSTRUCTION, buildPhaseTiming } = require('./video-motion-contract')
const { describeChromaColor } = require('./chroma-color-policy')
const MUSE_PROMPT_VERSION = 'muse-i2v-v26'
const MUSE_VIDEO_SECONDS = 6

const compileRepairFeedback = ({ actionId, attemptKind, failureCodes }) => {
  if (attemptKind !== 'repair') return []
  const codes = new Set(failureCodes)
  const any = (...keys) => keys.some(key => codes.has(key))
  return [
    any('video_normalization_overflow') && actionId !== 'jumping' ? 'Repair silhouette: keep reference body dimensions and torso anchor fixed; only assigned limb joints change.' : '',
    any('body-scale-variance-high') ? 'Repair scale: retain exactly 100 percent of reference anatomical scale; no resize or body-root travel.' : '',
    any('video_source_clipped', 'frame-edge-contact') && actionId !== 'jumping' ? 'Repair framing: keep all body parts clear of every frame edge throughout; keep reference body scale and torso coordinates fixed.' : '',
    any('visual-defect-style-drift', 'visual-score-style-below-minimum') ? 'Repair style: preserve the reference rendering style and material, shading and outline thickness; no new texture or lighting.' : '',
    any('loop-seam-too-large') ? actionId === 'running-right' ? 'Repair loop: end on the starting reference-facing gait phase with unchanged root and scale.' : 'Repair loop: finish in the exact neutral pose before the end, with the same root and scale.' : '',
    any('visual-defect-small-scale-unreadable', 'visual-score-smallScale-below-minimum') ? 'Repair readability: crisp silhouette and clean edges at 32 pixels; no motion blur.' : '',
    any('mask-dropout', 'video-frame-empty') ? 'Repair visibility: keep the whole subject continuously visible against the requested flat chroma backdrop.' : '',
    any('detached-effect-contamination') ? 'Repair contamination: remove detached particles, duplicates, shadows and floating effects.' : '',
    any('motion-is-static') ? 'Repair motion: move only the assigned joints through distinct poses; keep camera and root fixed.' : ''
  ].filter(Boolean)
}

const compileMuseVideoPrompt = ({ driver, characterBrief = '', attemptKind = 'initial', failureCodes = [], seconds = MUSE_VIDEO_SECONDS, backgroundColor = '#12ff4d' }) => {
  if (!Number.isInteger(seconds) || seconds < 6 || seconds > 30) throw new Error('Muse duration must be an integer from 6 to 30 seconds')
  failureCodes = Array.isArray(failureCodes) ? failureCodes : []
  const actionId = driver.actionId
  const actionLabel = actionId === 'running' ? 'focused work' : actionId === 'review' ? 'deliberate inspection' : actionId
  const isRunningGait = actionId === 'running-right'
  const motionBoundary = 'No Python, FFmpeg, SVG, static transforms, whole-image translation, camera pan/zoom, slideshows or code animation.'
  const museRepair = attemptKind === 'repair' && failureCodes.some(code => /action-unreadable|actionReadability/.test(code))
    ? ({
        'running-right': 'Run in place in the exact reference viewpoint. Quadrupeds alternate diagonal paw pairs through planted support and bent recovery; bipeds alternate feet; torso fixed.',
        running: '',
        review: 'Inspect with small left/right head tilts and acknowledgement nod; hold each one second. Preserve reference viewpoint; no yaw. Tablet and torso fixed; eyes open, mouth unchanged.',
        waiting: ''
      }[actionId] || '') : ''
  const jumpRepair = attemptKind === 'repair' && actionId === 'jumping' &&
    failureCodes.some(code => /identity-drift|cross.frame|action-unreadable|actionReadability/i.test(code))
    ? 'Repair posture: keep the exact reference torso posture and anchor; articulate only existing support limbs, with no body lift or resize.'
    : ''
  const consistencyRepair = attemptKind === 'repair' && actionId !== 'jumping' && failureCodes.some(code => /cross-frame|crossFrame|identity/.test(code))
    ? 'Keep face geometry and limb lengths identical; rotate existing joints without morphing.' : ''
  // Keep user anatomy as bounded reference data, separate from action/tool
  // instructions. Bound its serialized form too, so escapes cannot displace
  // the required native-generation and unavailable-tool rules.
  const identityLimit = 400
  let identityText = typeof characterBrief === 'string'
    ? characterBrief.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, identityLimit)
    : ''
  while (JSON.stringify(identityText).length > identityLimit + 2) identityText = identityText.slice(0, -1)
  const museActions = {
    idle: 'One natural eyelid blink, then eyes open; all other parts stay still.',
    'running-right': 'Run in place in the exact reference viewpoint. Cycle existing limbs through contact, flex, passing and extension; quadrupeds coordinate front/hind paws, bipeds feet; torso fixed.',
    waving: `Lift only the existing ${driver.motionParameters.leadSide} greeting appendage, wave once beside the face, lower it; other limbs stay still.`,
    jumping: JUMPING_INSTRUCTION,
    failed: 'Small disappointed head tilt, pause, then recover; torso, shoulders and support limbs fixed.',
    waiting: WAITING_MOTION_INSTRUCTION,
    running: `Existing ${driver.motionParameters.leadSide} working appendage: lift a paw-height above held tablet, tap screen twice with a held gap between taps. Opposite appendage holds tablet fixed; no face touching or paw swaps.`,
    review: 'Inspect the held tablet: small left/right head tilts and acknowledgement nod, then neutral; no yaw or facial-viewpoint change. Tablet, torso, legs and support paws fixed; eyes open and mouth unchanged.'
  }
  const text = [
    `Native image-to-video (I2V) only. Animate the exact first-frame character: ${actionLabel}.`,
    VIDEO_GEOMETRY_LOCK,
    identityText ? `Identity lock: ${JSON.stringify(identityText)}. Never change anatomy, limbs, posture or silhouette.` : '',
    actionId === 'jumping' ? JUMPING_INSTRUCTION : museRepair || museActions[actionId] || 'Follow the requested action with visibly distinct natural poses.',
    isRunningGait ? 'One slow complete gait cycle; no repeated fast strides.' : '',
    ['running', 'review', 'waiting'].includes(actionId) ? 'Keep eyes open and mouth unchanged; no speech or blinking.' : '',
    actionId === 'jumping' ? '' : 'Keep identity, anatomy and proportions; natural joint motion only.',
    `Full body, one subject; flat chroma ${describeChromaColor(backgroundColor).name} ${backgroundColor} background. Preserve original colors and clear margins.`,
    `${motionBoundary} If native I2V is unavailable, return a generation error instead of a substitute.`,
    consistencyRepair,
    jumpRepair,
    attemptKind === 'repair' && actionId === 'jumping' && failureCodes.some(code => /action-unreadable|actionReadability/i.test(code))
      ? 'Make tucked and landing limb poses distinct without moving or resizing the torso.' : '',
    buildPhaseTiming(driver.actionId, seconds),
    ...compileRepairFeedback({ actionId, attemptKind, failureCodes }),
    attemptKind === 'repair' && actionId !== 'jumping' ? 'Repair: distinct poses; retain identity and style; stay in frame.' : ''
  ].filter(Boolean).join(' ')
  return Object.freeze({ version: MUSE_PROMPT_VERSION, seconds, text })
}

module.exports = { MUSE_PROMPT_VERSION, MUSE_VIDEO_SECONDS, compileMuseVideoPrompt }
