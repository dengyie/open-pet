// Positions are fractions of body width/height relative to each limb's own
// resting joint. The second half exchanges the original support groups;
// neither a new limb nor a duplicate of the first half supplies that contact.
const HALF_CYCLE = Object.freeze([
  { name: 'contact', supportX: 0.30, recoveryX: -0.30, lift: 0.12 },
  { name: 'down', supportX: 0.10, recoveryX: -0.10, lift: 0.18 },
  { name: 'passing', supportX: -0.10, recoveryX: 0.10, lift: 0.18 },
  { name: 'up', supportX: -0.30, recoveryX: 0.30, lift: 0.10 }
].map(phase => Object.freeze(phase)))

const createDirectionalGaitPlan = ({ facing = 'right' } = {}) => {
  if (!['right', 'left'].includes(facing)) throw new Error('Unsupported gait direction')
  const direction = facing === 'right' ? 1 : -1
  const phases = []
  const framePlan = []
  for (let index = 0; index < 8; index++) {
    const phase = HALF_CYCLE[index % 4]
    const supportSide = index < 4 ? 'near' : 'far'
    const recoverySide = index < 4 ? 'far' : 'near'
    const name = index < 4 ? phase.name : index === 7 ? 'loop-closing up' : `opposite ${phase.name}`
    const state = Object.freeze({
      name,
      [supportSide]: Object.freeze({ x: direction * phase.supportX, lift: 0, grounded: true }),
      [recoverySide]: Object.freeze({ x: direction * phase.recoveryX, lift: phase.lift, grounded: false })
    })
    phases.push(state)
    const stride = foot => `${Math.round(Math.abs(foot.x) * 100)}% ${foot.x * direction > 0 ? 'forward' : 'back'}`
    const support = supportSide === 'near' ? 'N' : 'F'
    const recovery = recoverySide === 'near' ? 'N' : 'F'
    framePlan.push(`Frame ${index + 1}: ${facing}-facing side view; ${name}; 2/4 legs: N=near foot/near fore+far hind; F=far foot/far fore+near hind; ${support} support ${stride(state[supportSide])} planted; ${recovery} recovery ${stride(state[recoverySide])} lifted, ground gap${Math.round(state[recoverySide].lift * 100)}%; head/root/scale fixed.`)
  }
  return Object.freeze({ phases: Object.freeze(phases), framePlan: Object.freeze(framePlan) })
}

module.exports = { createDirectionalGaitPlan }
