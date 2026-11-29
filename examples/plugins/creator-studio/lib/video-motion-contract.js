const { WAITING_PHASES } = require('./waiting-motion-contract')

const VIDEO_MOTION_POLICY = 'fixed-anchor-runtime-v1'
const VIDEO_GEOMETRY_LOCK = 'Lock frame-1 torso coordinates; body size stays at 100 percent of reference anatomical scale. Keep body facing, camera angle, distance, perspective and framing unchanged. No camera movement or body-root rotation, translation, scaling or drift. Rotate only the joints required for the action. OpenPet calculates jump/run trajectories; do not move the video root.'
const JUMPING_INSTRUCTION = 'Jump pose cycle in place: flex existing support limbs, tuck and hold, extend for landing, then restore the exact starting stance. Keep torso anchor and anatomical size fixed; preserve body orientation, proportions and markings. Eyes open. No body lift, scaling, squash, stretch or reposing.'

const buildPhaseTiming = (actionId, seconds) => {
  const time = value => Number((value * seconds / 6).toFixed(2))
  const phases = {
    idle: [[0, 2, 'still, eyes open'], [2, 3, 'close eyelids'], [3, 4, 'open eyelids'], [4, 6, 'exact neutral hold']],
    waving: [[0, 2, 'lift greeting appendage'], [2, 4, 'one outward wave'], [4, 5, 'lower'], [5, 6, 'exact neutral hold']],
    running: [[0, 0.6, 'neutral screen contact'], [0.6, 1.8, 'lift working appendage and hold gap'], [1.8, 3, 'first tap'], [3, 4.2, 'lift and hold gap'], [4.2, 5.4, 'second tap'], [5.4, 6, 'exact neutral contact return']],
    review: [[0, 1, 'neutral'], [1, 2, 'small left head tilt hold'], [2, 3, 'small right head tilt hold'], [3, 4, 'small downward nod'], [4, 5, 'recover'], [5, 6, 'exact neutral hold']],
    waiting: WAITING_PHASES.map(phase => [phase.start, phase.end, phase.timing]),
    jumping: [[0, 1, 'neutral stance'], [1, 2, 'flex then tuck support limbs; torso fixed'], [2, 3.25, 'hold tucked airborne limb pose at fixed torso coordinates'], [3.25, 4.25, 'extend support limbs into landing pose; torso fixed'], [4.25, 6, 'exact neutral stance and hold']],
    failed: [[0, 1, 'neutral'], [1, 3, 'small disappointed head tilt'], [3, 4, 'hold'], [4, 5, 'recover'], [5, 6, 'exact neutral hold']]
  }
  if (['running-right', 'running-left'].includes(actionId)) return `Timing over ${seconds}s: 0s contact, ${time(0.75)}s limb flex, ${time(1.5)}s passing, ${time(2.25)}s limb extension, ${time(3)}s exchanged contact, ${time(3.75)}s limb flex, ${time(4.5)}s passing, ${time(5.25)}s limb extension, ${seconds}s starting contact; torso fixed through one complete gait cycle.`
  return `Timing over ${seconds}s: ${(phases[actionId] || [[0, 5, 'local joint action'], [5, 6, 'neutral hold']]).map(([a, b, beat]) => `${time(a)}-${time(b)}s ${beat}`).join('; ')}.`
}

// Match the provider's limb phases, using time rather than source silhouette
// bounds: moving a foot must never change the desktop jump trajectory.
const createRuntimeJumpTrajectory = durations => {
  const total = durations.reduce((sum, duration) => sum + duration, 0)
  let elapsed = 0
  const ease = t => (1 - Math.cos(Math.PI * t)) / 2
  const trajectory = durations.map(duration => {
    const phase = elapsed / total * 6
    elapsed += duration
    return Number((phase <= 1 ? 0 : phase < 2 ? ease(phase - 1) : phase <= 3.25 ? 1 : phase < 4.25 ? 1 - ease(phase - 3.25) : 0).toFixed(4))
  })
  trajectory[0] = 0
  trajectory[trajectory.length - 1] = 0
  return trajectory
}

module.exports = { VIDEO_MOTION_POLICY, VIDEO_GEOMETRY_LOCK, JUMPING_INSTRUCTION, buildPhaseTiming, createRuntimeJumpTrajectory }
