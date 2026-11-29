const test = require('node:test')
const assert = require('node:assert/strict')
const { finalizePackageWithRepair } = require('../../examples/plugins/creator-studio/lib/final-package-workflow')

const repairError = (targets = [{ actionId: 'waving', failureCodes: ['visual-defect-style-drift'] }]) => Object.assign(new Error('package refused'), {
  code: 'final_package_visual_gate_failed', gate: { ok: false, outcome: 'repair' },
  boardSha256: 'a'.repeat(64), repairTargets: targets
})
const harness = () => {
  const calls = { actions: [], packages: 0, writes: [], batches: [], snapshots: [] }
  const failure = repairError()
  const args = {
    run: { runId: 'run-1', status: 'generating', generationLease: { leaseId: 'active' }, qualityFirst: {} },
    canonical: {}, profile: {}, repairableActionIds: ['waving', 'running-right'],
    actionResults: { idle: { ok: true }, waving: { ok: true }, 'running-right': { ok: true }, 'running-left': { ok: true } },
    finalizePackage: async () => { if (++calls.packages === 1) throw failure; return { artifacts: {} } },
    runAction: async args => { calls.actions.push(args); return { ok: true, actionId: args.actionId } },
    mirrorRunningLeft: async () => ({ ok: true, actionId: 'running-left' }),
    persistActionResult: async entry => calls.writes.push(entry),
    persistActionResults: async batch => calls.batches.push(batch),
    persistRunState: async run => calls.snapshots.push(structuredClone(run)),
    serializeActionResult: result => ({ ok: result.ok, actionId: result.actionId })
  }
  return { args, calls, failure }
}

test('direct-use package success does no repair work or extra persistence', async () => {
  const { args, calls } = harness()
  const packageResult = { artifacts: {}, visualEvaluation: { gate: { policy: 'video-direct-use-v1' } } }
  args.finalizePackage = async () => { calls.packages++; return packageResult }
  const result = await finalizePackageWithRepair(args)
  assert.equal(result.packageResult, packageResult)
  assert.equal(calls.packages, 1)
  assert.deepEqual(calls.actions, [])
  assert.deepEqual(calls.snapshots, [])
})

for (const scenario of ['null-target', 'duplicate', 'idle', 'left', 'unknown', 'empty-codes', 'invalid-code', 'unaccepted', 'no-mirror', 'reserved', 'invalid-hash']) {
  test(`package workflow refuses ${scenario} before repair dispatch`, async () => {
    const { args, calls, failure } = harness()
    if (scenario === 'null-target') failure.repairTargets = [null]
    if (scenario === 'duplicate') failure.repairTargets.push(failure.repairTargets[0])
    if (['idle', 'left', 'unknown', 'no-mirror'].includes(scenario)) failure.repairTargets[0].actionId = {
      idle: 'idle', left: 'running-left', unknown: 'unknown', 'no-mirror': 'running-right'
    }[scenario]
    if (scenario === 'empty-codes') failure.repairTargets[0].failureCodes = []
    if (scenario === 'invalid-code') failure.repairTargets[0].failureCodes = ['arbitrary-error']
    if (scenario === 'unaccepted') args.actionResults.waving.ok = false
    if (scenario === 'no-mirror') args.mirrorRunningLeft = null
    if (scenario === 'reserved') args.run.qualityFirst.finalPackageRepair = { attempted: true }
    if (scenario === 'invalid-hash') failure.boardSha256 = 'invalid'
    await assert.rejects(finalizePackageWithRepair(args), error => error === failure)
    assert.equal(calls.packages, 1)
    assert.deepEqual(calls.actions, [])
    assert.deepEqual(calls.snapshots, [])
  })
}

test('package workflow stops before spending when reservation persistence fails', async () => {
  const { args, calls } = harness()
  const failure = new Error('disk unavailable')
  args.persistRunState = async () => { throw failure }
  await assert.rejects(finalizePackageWithRepair(args), error => error === failure)
  assert.deepEqual(calls.actions, [])
  assert.equal(calls.packages, 1)
})

test('package workflow does not publish repaired state or repackage after checkpoint batch failure', async () => {
  const { args, calls, failure } = harness()
  failure.repairTargets[0].actionId = 'running-right'
  const diskError = new Error('checkpoint batch failed')
  args.persistActionResults = async () => { throw diskError }
  await assert.rejects(finalizePackageWithRepair(args), error => error === diskError)
  assert.equal(calls.packages, 1)
  assert.deepEqual(calls.writes, [])
  assert.equal(calls.snapshots.at(-1).qualityFirst.actionResults['running-left'].actionId, undefined)
  assert.equal(args.run.qualityFirst.finalPackageRepair, undefined, 'workflow must not mutate its entry snapshot')
})

test('package workflow preserves lease and forwards explicit new-batch repair intent', async () => {
  const { args, calls } = harness()
  const output = await finalizePackageWithRepair(args)
  assert.equal(calls.packages, 2)
  assert.equal(calls.actions.length, 1)
  assert.equal(calls.actions[0].forceNewVideoBatch, true)
  assert.equal(calls.actions[0].reasonDirectedRepair, true)
  assert.equal(output.run.qualityFirst.finalPackageRepair.attempted, true)
  assert(calls.snapshots.every(run => run.status === 'generating' && run.generationLease.leaseId === 'active'))
})

test('second package rejection propagates without a second repair round', async () => {
  const { args, calls, failure } = harness()
  args.finalizePackage = async () => { calls.packages++; throw failure }
  await assert.rejects(finalizePackageWithRepair(args), error => error === failure)
  assert.equal(calls.packages, 2)
  assert.equal(calls.actions.length, 1)
})
