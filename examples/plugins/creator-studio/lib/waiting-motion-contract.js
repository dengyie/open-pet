// One code-owned gesture for generation and both individual/package review.
// A low patient hold must not be judged against the old left/right head scan.
const WAITING_MOTION_INSTRUCTION = 'Patient waiting: keep the existing head facing the camera and body orientation fixed; hair and ornaments unchanged. For a quadruped, lift one existing forepaw only a paw-height above the floor, hold it low patiently, then tap once on the same ground spot; other three support paws stay planted. For a biped, keep feet planted and use one existing hand for the low patient hold and a small tap near the thigh. Return the appendage to its original place. No waving, turning, rearing or head nodding.'

const WAITING_PHASES = Object.freeze([
  Object.freeze({ start: 0, end: 1, timing: 'neutral', beat: 'neutral patient pose; original support stance and lowered forepaws or low hands; head and body orientation fixed' }),
  Object.freeze({ start: 1, end: 2, timing: 'low paw lift', beat: 'lift one existing forepaw only a paw-height above the floor; other three support paws stay planted; for a biped, lift one existing hand low while feet stay planted' }),
  Object.freeze({ start: 2, end: 3, timing: 'patient hold', beat: 'hold the same appendage low patiently; head facing the camera, eyes open, mouth unchanged; no greeting wave' }),
  Object.freeze({ start: 3, end: 4, timing: 'one gentle ground tap', beat: 'one gentle ground tap with that forepaw at the original spot, or a small low-hand tap near the thigh for a biped; body orientation fixed' }),
  Object.freeze({ start: 4, end: 5, timing: 'settle', beat: 'settle the same appendage back to its original position; remaining support limbs and head stay fixed' }),
  Object.freeze({ start: 5, end: 6, timing: 'exact neutral hold', beat: 'exact neutral return and hold as in frame 1, eyes open; same hair, ornaments, mouth and limb anatomy' })
])

module.exports = { WAITING_MOTION_INSTRUCTION, WAITING_PHASES }
