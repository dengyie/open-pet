const test = require('node:test')
const assert = require('node:assert/strict')
const { createDirectionalGaitPlan } = require('../../examples/plugins/creator-studio/lib/directional-gait-plan')

test('directional support schedule exchanges the original groups exactly halfway through one cycle', () => {
  const { phases } = createDirectionalGaitPlan({ facing: 'right' })
  assert.equal(phases.length, 8)
  for (let index = 0; index < 4; index++) {
    assert.deepEqual(phases[index].near, phases[index + 4].far)
    assert.deepEqual(phases[index].far, phases[index + 4].near)
    assert.equal(phases[index].near.grounded, true)
    assert.equal(phases[index].far.grounded, false)
  }
  for (const phase of phases) {
    const feet = [phase.near, phase.far]
    assert.equal(feet.filter(foot => foot.grounded).length, 1)
    assert.equal(feet.find(foot => foot.grounded).lift, 0)
    assert.ok(feet.find(foot => !foot.grounded).lift >= 0.1)
  }
})

test('passing and opposite contact have distinct grounded and swinging feet rather than hidden duplicates', () => {
  const { phases } = createDirectionalGaitPlan({ facing: 'right' })
  for (const index of [2, 6]) {
    const support = [phases[index].near, phases[index].far].find(foot => foot.grounded)
    const recovery = [phases[index].near, phases[index].far].find(foot => !foot.grounded)
    assert.ok(Math.abs(support.x) <= 0.1)
    assert.ok(recovery.x > support.x)
    assert.ok(recovery.lift >= 0.15)
  }
  assert.ok(phases[0].near.x > phases[0].far.x)
  assert.ok(phases[4].far.x > phases[4].near.x)
  assert.ok(phases[3].far.x > phases[3].near.x)
  assert.ok(phases[7].near.x > phases[7].far.x)
})

test('left motion mirrors horizontal placement while preserving support, height, bounded intents and immutable data', () => {
  const right = createDirectionalGaitPlan({ facing: 'right' })
  const left = createDirectionalGaitPlan({ facing: 'left' })
  assert.ok(Object.isFrozen(right) && Object.isFrozen(right.phases) && Object.isFrozen(right.framePlan))
  for (let index = 0; index < 8; index++) {
    assert.ok(Object.isFrozen(right.phases[index]))
    for (const group of ['near', 'far']) {
      assert.ok(Object.isFrozen(right.phases[index][group]))
      assert.equal(left.phases[index][group].x, -right.phases[index][group].x)
      assert.equal(left.phases[index][group].lift, right.phases[index][group].lift)
      assert.equal(left.phases[index][group].grounded, right.phases[index][group].grounded)
    }
    for (const [facing, plan] of [['right', right], ['left', left]]) {
      assert.match(plan.framePlan[index], new RegExp(`Frame ${index + 1}: ${facing}-facing side view`))
      assert.ok(plan.framePlan[index].length <= 240)
      assert.match(plan.framePlan[index], /near fore\+far hind/)
      assert.match(plan.framePlan[index], /far fore\+near hind/)
    }
  }
  assert.throws(() => createDirectionalGaitPlan({ facing: 'front' }), /direction/)
})
