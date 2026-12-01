const test = require('node:test')
const assert = require('node:assert/strict')
const { resolveFinalPackageRepairTargets } = require('../../examples/plugins/creator-studio/lib/final-package-repair')

const regions = ['idle', 'waving', 'running-right', 'running-left', 'review'].map(actionId => ({
  regionId: `sequence-${actionId}`, role: 'final-action-sequence'
}))
const defect = (regionId, code = 'style-drift', severity = 'major') => ({ code, severity, regionId })
const resolve = (defects, gate = { ok: false, outcome: 'repair', failures: ['visual-defect-style-drift'] }) =>
  resolveFinalPackageRepairTargets({ evaluation: { defects }, gate, regions })

test('Pip final style defect maps to waving only, ignoring minor diagnostic defects', () => {
  assert.deepEqual(resolve([defect('sequence-waving'), defect('sequence-review', 'action-unreadable', 'minor')]), [
    { actionId: 'waving', failureCodes: ['visual-defect-style-drift'] }
  ])
})

test('left and right defects share one right-facing repair with distinct reasons', () => {
  assert.deepEqual(resolve([
    defect('sequence-running-left'), defect('sequence-running-right', 'cross-frame-inconsistent'), defect('sequence-running-left')
  ]), [
    { actionId: 'running-right', failureCodes: ['visual-defect-style-drift', 'visual-defect-cross-frame-inconsistent'] }
  ])
})

test('ambiguous, global, idle, unknown and blocking feedback never dispatches automatic action repair', () => {
  for (const defects of [
    [], [defect('atlas')], [defect('sequence-idle')], [defect('sequence-missing')],
    [defect('sequence-waving', 'unknown')], [defect('sequence-waving', 'board-unreadable')],
    [defect('sequence-waving', 'identity-drift', 'blocking')],
    [defect('sequence-waving'), defect('canonical', 'identity-drift')]
  ]) assert.deepEqual(resolve(defects), [])
  for (const gate of [undefined, { ok: true, outcome: 'pass' }, { ok: false, outcome: 'reject' }, { ok: false, outcome: 'cannot-evaluate' }]) {
    assert.deepEqual(resolveFinalPackageRepairTargets({ evaluation: { defects: [defect('sequence-waving')] }, gate, regions }), [])
  }
})
