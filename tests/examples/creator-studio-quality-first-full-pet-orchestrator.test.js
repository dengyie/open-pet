const test = require('node:test')
const assert = require('node:assert/strict')

const { createQualityFirstFullPetOrchestrator } = require('../../examples/plugins/creator-studio/lib/quality-first-full-pet-orchestrator')
const { finalizePackageWithRepair } = require('../../examples/plugins/creator-studio/lib/final-package-workflow')

const recommendedCanonical = ({ candidateId, sha256, score = 0, ...rest }) => ({
  candidateId,
  sha256,
  score,
  eligible: true,
  technicalEligible: true,
  recommended: true,
  ...rest
})

const packageRepairError = (repairTargets = [{ actionId: 'waving', failureCodes: ['visual-defect-style-drift'] }]) => Object.assign(new Error('final package needs repair'), {
  code: 'final_package_visual_gate_failed',
  gate: { ok: false, outcome: 'repair', failures: ['visual-defect-style-drift'] },
  boardSha256: 'd'.repeat(64),
  evidenceRelativePath: 'runs/run-1/evaluations/final-package/previous.json',
  repairTargets
})

const createHarness = ({ idleOk = true, actionError = null, finalizePackage = async () => ({ spritesheetRelativePath: 'runs/run-1/quality-first/package/spritesheet.webp', artifacts: { outputDir: '/data/runs/run-1/quality-first/package' } }) } = {}) => {
  const calls = { canonical: 0, actions: [], actionCanonicals: [], mirrors: 0, recovery: 0, events: [] }
  const orchestrator = createQualityFirstFullPetOrchestrator({
    generateCanonicalCandidatePool: async () => {
      calls.canonical += 1
      return {
        dispatchCount: 3,
        candidates: [
          recommendedCanonical({ candidateId: 'canonical-1', sha256: 'a'.repeat(64), score: 90 }),
          recommendedCanonical({ candidateId: 'canonical-2', sha256: 'b'.repeat(64), score: 92 }),
          recommendedCanonical({ candidateId: 'canonical-3', sha256: 'c'.repeat(64), score: 91 })
        ]
      }
    },
    runQualityFirstAction: async ({ actionId, canonical }) => {
      calls.actions.push(actionId)
      calls.actionCanonicals.push(canonical?.candidateId || '')
      if (actionId === 'waving' && actionError) throw actionError
      return { ok: actionId === 'idle' ? idleOk : actionId !== 'waving', actionId, selectedCandidateId: `${actionId}-candidate` }
    },
    createCharacterScaleProfile: async () => ({ hash: 'p'.repeat(64) }),
    mirrorRunningLeft: async () => {
      calls.mirrors += 1
      return { ok: true, actionId: 'running-left', mirroredFrom: 'running-right' }
    },
    createRecoveryBundle: async () => {
      calls.recovery += 1
      return { relativePath: 'runs/run-1/recovery/recovery.json' }
    },
    persistActionResult: async () => {},
    finalizePackage,
    recordEvent: (event) => calls.events.push(event),
    now: () => '2026-07-20T12:00:00.000Z'
  })
  return { orchestrator, calls }
}

test('default character creation publishes idle without dispatching the optional action catalog', async () => {
  const { orchestrator, calls } = createHarness()
  const plan = { hash: 'stable-catalog', actions: ['idle', 'waving', 'jumping', 'running-right'].map(actionId => ({ actionId })) }
  const result = await orchestrator.start({ run: { runId: 'run-1' }, plan })
  assert.equal(result.status, 'ready_for_review')
  assert.deepEqual(calls.actions, ['idle'])
  assert.equal(calls.mirrors, 0)
  assert.deepEqual(Object.keys(result.qualityFirst.actionResults), ['idle'])
  assert.equal(result.qualityFirst.planHash, plan.hash, 'keep the catalog binding for later single-action generation')
})

test('ordinary directional generation publishes right progress before a failing mirror', async () => {
  const snapshots = [], published = [], dispatched = []
  const failure = new Error('mirror unavailable')
  const orchestrator = createQualityFirstFullPetOrchestrator({
    generateCanonicalCandidatePool: async () => ({ dispatchCount: 1, candidates: [recommendedCanonical({ candidateId: 'c1', sha256: 'a'.repeat(64) })] }),
    runQualityFirstAction: async ({ actionId }) => { dispatched.push(actionId); return { ok: true, actionId, selectedCandidateId: `${actionId}-new` } },
    createCharacterScaleProfile: async () => ({ hash: 'p'.repeat(64) }),
    persistActionResult: async ({ actionId }) => published.push(actionId),
    mirrorRunningLeft: async () => {
      assert.equal(snapshots.at(-1).qualityFirst.actionResults['running-right']?.selectedCandidateId, 'running-right-new')
      throw failure
    },
    finalizePackage: async () => { throw new Error('must not package after mirror failure') }
  })
  await assert.rejects(orchestrator.start({ run: { runId: 'run-1' }, plan: { hash: 'plan' }, actions: ['idle', 'running-right', 'waving'],
    persistRunState: async value => snapshots.push(structuredClone(value)) }), actual => actual === failure)
  assert.deepEqual(dispatched, ['idle', 'running-right'])
  assert.deepEqual(published, ['idle', 'idle', 'running-right'])
  assert.equal(snapshots.at(-1).qualityFirst.actionResults['running-right'].ok, true)
})

test('ordinary directional generation stops before mirroring if publishing run progress fails', async () => {
  const failure = new Error('run store unavailable')
  let mirrored = false
  const orchestrator = createQualityFirstFullPetOrchestrator({
    generateCanonicalCandidatePool: async () => ({ dispatchCount: 1, candidates: [recommendedCanonical({ candidateId: 'c1', sha256: 'a'.repeat(64) })] }),
    runQualityFirstAction: async ({ actionId }) => ({ ok: true, actionId }),
    createCharacterScaleProfile: async () => ({ hash: 'p'.repeat(64) }),
    mirrorRunningLeft: async () => { mirrored = true; return { ok: true, actionId: 'running-left' } },
    finalizePackage: async () => ({ artifacts: {} })
  })
  await assert.rejects(orchestrator.start({ run: { runId: 'run-1' }, plan: { hash: 'plan' }, actions: ['idle', 'running-right'],
    persistRunState: async value => {
      if (value.qualityFirst.actionResults?.['running-right']?.ok && !value.qualityFirst.actionResults?.['running-left']) throw failure
    } }), actual => actual === failure)
  assert.equal(mirrored, false)
})

test('optional prepared-pose rejection is persisted and later independent actions still run', async () => {
  const dispatched = [], persisted = [], events = [], snapshots = []
  const evidenceRelativePath = 'runs/run-1/references/jumping/rejected-verdict.json'
  const orchestrator = createQualityFirstFullPetOrchestrator({
    generateCanonicalCandidatePool: async () => ({ dispatchCount: 1, candidates: [recommendedCanonical({ candidateId: 'c1', sha256: 'a'.repeat(64) })] }),
    runQualityFirstAction: async ({ actionId }) => {
      dispatched.push(actionId)
      if (actionId === 'jumping') throw Object.assign(new Error('Prepared pose failed the canonical visual quality gate'), {
        code: 'action_pose_visual_gate_failed', evidenceRelativePath
      })
      return { ok: true, actionId, selectedCandidateId: `${actionId}-1` }
    },
    createCharacterScaleProfile: async () => ({ hash: 'p'.repeat(64) }),
    persistActionResult: async ({ actionId, result }) => persisted.push({ actionId, result }),
    recordEvent: event => events.push(event),
    finalizePackage: async ({ actionResults }) => {
      assert.equal(actionResults.jumping.ok, false)
      assert.equal(actionResults.review.ok, true)
      return { artifacts: { outputDir: '/data/partial' } }
    }
  })
  const result = await orchestrator.start({ run: { runId: 'run-1' }, plan: { hash: 'plan-hash' },
    actions: ['idle', 'jumping', 'failed', 'review'], persistRunState: async run => snapshots.push(structuredClone(run)) })
  assert.deepEqual(dispatched, ['idle', 'jumping', 'failed', 'review'])
  assert.equal(result.status, 'ready_for_review')
  assert.deepEqual(result.qualityFirst.omittedActionIds, ['jumping'])
  assert.equal(result.qualityFirst.actionResults.jumping.failureCode, 'action_pose_visual_gate_failed')
  assert.equal(result.qualityFirst.actionResults.jumping.failureEvidenceRelativePath, evidenceRelativePath)
  assert.equal(persisted.find(entry => entry.actionId === 'jumping').result.ok, false)
  assert.ok(snapshots.some(run => run.qualityFirst.actionResults?.jumping?.failureCode === 'action_pose_visual_gate_failed'))
  assert.equal(events.filter(event => event.actionId === 'jumping' && event.status === 'failed').length, 1)
})

for (const [actionId, code] of [
  ['idle', 'action_pose_visual_gate_failed'],
  ['jumping', 'budget_exceeded'],
  ['jumping', 'action_pose_source_changed'],
  ['jumping', 'unknown_provider_error']
]) {
  test(`${actionId} ${code} remains fatal and cannot trigger later paid actions`, async () => {
    const calls = []
    const failure = Object.assign(new Error(code), { code })
    const orchestrator = createQualityFirstFullPetOrchestrator({
      generateCanonicalCandidatePool: async () => ({ dispatchCount: 1, candidates: [recommendedCanonical({ candidateId: 'c1', sha256: 'a'.repeat(64) })] }),
      runQualityFirstAction: async ({ actionId: current }) => {
        calls.push(current)
        if (current === actionId) throw failure
        return { ok: true, actionId: current }
      },
      createCharacterScaleProfile: async () => ({ hash: 'p'.repeat(64) })
    })
    await assert.rejects(orchestrator.start({ run: { runId: 'run-1' }, plan: {}, actions: ['idle', 'jumping', 'review'] }), error => error === failure)
    assert.deepEqual(calls, actionId === 'idle' ? ['idle'] : ['idle', 'jumping'])
  })
}

for (const evidenceRelativePath of ['', '/private/rejected-verdict.json', 'runs/run-1/references/jumping/../../secret-verdict.json', 'runs/another-run/references/jumping/rejected-verdict.json']) {
  test(`pose refusal without in-run evidence remains fatal: ${evidenceRelativePath || 'missing'}`, async () => {
    const calls = []
    const failure = Object.assign(new Error('pose rejected'), { code: 'action_pose_visual_gate_failed', evidenceRelativePath })
    const orchestrator = createQualityFirstFullPetOrchestrator({
      generateCanonicalCandidatePool: async () => ({ dispatchCount: 1, candidates: [recommendedCanonical({ candidateId: 'c1', sha256: 'a'.repeat(64) })] }),
      runQualityFirstAction: async ({ actionId }) => {
        calls.push(actionId)
        if (actionId === 'jumping') throw failure
        return { ok: true, actionId }
      },
      createCharacterScaleProfile: async () => ({ hash: 'p'.repeat(64) })
    })
    await assert.rejects(orchestrator.start({ run: { runId: 'run-1' }, plan: {}, actions: ['idle', 'jumping', 'review'] }), error => error === failure)
    assert.deepEqual(calls, ['idle', 'jumping'])
  })
}

test('failure checkpoint persistence errors stop generation instead of spending on later actions', async () => {
  const calls = []
  const storageError = new Error('disk unavailable')
  const orchestrator = createQualityFirstFullPetOrchestrator({
    generateCanonicalCandidatePool: async () => ({ dispatchCount: 1, candidates: [recommendedCanonical({ candidateId: 'c1', sha256: 'a'.repeat(64) })] }),
    runQualityFirstAction: async ({ actionId }) => {
      calls.push(actionId)
      if (actionId === 'running') throw Object.assign(new Error('pose rejected'), { code: 'action_pose_visual_gate_failed', evidenceRelativePath: 'runs/run-1/references/running/rejected-verdict.json' })
      return { ok: true, actionId }
    },
    persistActionResult: async ({ actionId, result }) => {
      if (actionId === 'running') { assert.equal(result.ok, false); throw storageError }
    },
    createCharacterScaleProfile: async () => ({ hash: 'p'.repeat(64) })
  })
  await assert.rejects(orchestrator.start({ run: { runId: 'run-1' }, plan: {}, actions: ['idle', 'running', 'review'] }), error => error === storageError)
  assert.deepEqual(calls, ['idle', 'running'])
})

test('prepared-pose refusal during final-package repair preserves the accepted action and stops the round', async () => {
  const calls = [], stored = []
  const failure = Object.assign(new Error('pose rejected'), { code: 'action_pose_visual_gate_failed', evidenceRelativePath: 'runs/run-1/references/jumping/rejected-verdict.json' })
  let packages = 0
  const orchestrator = createQualityFirstFullPetOrchestrator({
    generateCanonicalCandidatePool: async () => ({ dispatchCount: 1, candidates: [recommendedCanonical({ candidateId: 'c1', sha256: 'a'.repeat(64) })] }),
    runQualityFirstAction: async ({ actionId, reasonDirectedRepair }) => {
      calls.push([actionId, reasonDirectedRepair])
      if (reasonDirectedRepair) throw failure
      return { ok: true, actionId }
    },
    createCharacterScaleProfile: async () => ({ hash: 'p'.repeat(64) }),
    persistActionResult: async ({ actionId, result }) => stored.push([actionId, result.ok]),
    finalizePackage: async () => { packages++; throw packageRepairError([{ actionId: 'jumping', failureCodes: ['visual-defect-style-drift'] }]) }
  })
  await assert.rejects(orchestrator.start({ run: { runId: 'run-1' }, plan: {}, actions: ['idle', 'jumping'] }), error => error === failure)
  assert.equal(packages, 1)
  assert.deepEqual(calls, [['idle', false], ['jumping', false], ['jumping', true]])
  assert.deepEqual(stored, [['idle', true], ['idle', true], ['jumping', true]])
})

test('default start deterministically selects the best passing canonical and continues to final human review', async () => {
  const h = createHarness()
  const run = await h.orchestrator.start({
    run: { runId: 'run-1', status: 'generating' },
    plan: { hash: 'plan-hash' },
    sourceReference: { relativePath: 'inputs/ref.png' },
    actions: ['idle'],
    requireIdentityReviewBeforeActions: false
  })

  assert.equal(run.status, 'ready_for_review')
  assert.equal(run.qualityFirst.phase, 'ready_for_review')
  assert.equal(run.qualityFirst.acceptedCanonical.candidateId, 'canonical-2')
  assert.equal(run.qualityFirst.canonicalCandidates.find((candidate) => candidate.candidateId === 'canonical-2').disposition, 'selected-anchor')
  assert.deepEqual(h.calls.actions, ['idle'])
  assert.deepEqual(h.calls.actionCanonicals, ['canonical-2'])
})

test('final package defects trigger one bounded repair for the mapped action and a fresh package review', async () => {
  const calls = { actions: [], packages: 0 }
  const events = []
  const orchestrator = createQualityFirstFullPetOrchestrator({
    generateCanonicalCandidatePool: async () => ({
      dispatchCount: 1,
      candidates: [recommendedCanonical({ candidateId: 'canonical-1', sha256: 'a'.repeat(64), score: 95 })]
    }),
    runQualityFirstAction: async ({ actionId, reasonDirectedRepair, failureCodes }) => {
      calls.actions.push({ actionId, reasonDirectedRepair, failureCodes })
      return { ok: true, actionId, selectedCandidateId: `${actionId}-${calls.actions.length}` }
    },
    createCharacterScaleProfile: async () => ({ hash: 'p'.repeat(64) }),
    finalizePackage: async () => {
      calls.packages += 1
      if (calls.packages === 1) throw packageRepairError()
      return {
        visualEvaluation: { recommended: true },
        artifacts: { outputDir: `/data/package-${calls.packages}` }
      }
    },
    recordEvent: event => events.push(event)
  })

  const run = await orchestrator.start({
    run: { runId: 'run-1' },
    plan: { hash: 'plan-hash' },
    actions: ['idle', 'waving']
  })

  assert.equal(run.status, 'ready_for_review')
  assert.equal(calls.packages, 2)
  assert.deepEqual(calls.actions.map(({ actionId, reasonDirectedRepair }) => [actionId, reasonDirectedRepair]), [
    ['idle', false], ['waving', false], ['waving', true]
  ])
  assert.deepEqual(calls.actions.at(-1).failureCodes, ['visual-defect-style-drift'])
  assert.equal(run.qualityFirst.actionResults.waving.selectedCandidateId, 'waving-3')
  assert.equal(run.qualityFirst.package.visualEvaluation.recommended, true)
  assert.equal(events.filter(event => event.scope === 'action' && event.actionId === 'waving' && event.status === 'started').length, 2)
})

test('final QA rejection during checkpoint reprocessing does not regenerate accepted actions', async () => {
  const failure = Object.assign(packageRepairError(), { reprocessedActionIds: ['idle', 'waving'] })
  await assert.rejects(finalizePackageWithRepair({
    run: { runId: 'run-1' },
    actionResults: { idle: { ok: true }, waving: { ok: true } },
    repairableActionIds: ['waving'],
    finalizePackage: async () => { throw failure },
    runAction: async () => assert.fail('must not regenerate an accepted action after failed reprocessing'),
    persistRunState: async () => assert.fail('must not enter an automatic repair round')
  }), error => error === failure)
})

test('final package rejection cannot cause an unbounded second action repair round', async () => {
  const calls = { actions: [], packages: 0 }
  const orchestrator = createQualityFirstFullPetOrchestrator({
    generateCanonicalCandidatePool: async () => ({
      dispatchCount: 1,
      candidates: [recommendedCanonical({ candidateId: 'canonical-1', sha256: 'a'.repeat(64), score: 95 })]
    }),
    runQualityFirstAction: async ({ actionId, reasonDirectedRepair }) => {
      calls.actions.push({ actionId, reasonDirectedRepair })
      return { ok: true, actionId, selectedCandidateId: `${actionId}-${calls.actions.length}` }
    },
    createCharacterScaleProfile: async () => ({ hash: 'p'.repeat(64) }),
    finalizePackage: async () => {
      calls.packages += 1
      throw packageRepairError()
    }
  })

  await assert.rejects(orchestrator.start({ run: { runId: 'run-1' }, plan: { hash: 'plan-hash' }, actions: ['idle', 'waving'] }), error => error.code === 'final_package_visual_gate_failed')
  assert.equal(calls.packages, 2)
  assert.equal(calls.actions.filter(action => action.actionId === 'waving' && action.reasonDirectedRepair).length, 1)
})

test('directional package repair preserves idle and remakes the mirror, reserving the round before dispatch', async () => {
  const snapshots = [], calls = [], stored = [], batches = []
  let packages = 0, mirrors = 0
  const orchestrator = createQualityFirstFullPetOrchestrator({
    generateCanonicalCandidatePool: async () => ({ dispatchCount: 1, candidates: [recommendedCanonical({ candidateId: 'c1', sha256: 'a'.repeat(64) })] }),
    runQualityFirstAction: async ({ actionId, reasonDirectedRepair }) => {
      if (reasonDirectedRepair) {
        assert.equal(snapshots.at(-1).qualityFirst.finalPackageRepair.attempted, true)
        assert.equal(snapshots.at(-1).currentStep, 'running-right')
      }
      calls.push([actionId, reasonDirectedRepair])
      return { ok: true, actionId, selectedCandidateId: `${actionId}-${calls.length}` }
    },
    persistActionResult: async ({ actionId }) => stored.push(actionId),
    persistActionResults: async ({ results }) => {
      batches.push(results.map(entry => entry.actionId))
      stored.push(...results.map(entry => entry.actionId))
    },
    mirrorRunningLeft: async () => ({ ok: true, actionId: 'running-left', selectedCandidateId: `mirror-${++mirrors}` }),
    createCharacterScaleProfile: async () => ({ hash: 'p'.repeat(64) }),
    finalizePackage: async () => {
      if (++packages === 1) throw packageRepairError([{ actionId: 'running-right', failureCodes: ['visual-defect-style-drift'] }])
      return { artifacts: { outputDir: '/data/repaired' } }
    }
  })
  const run = await orchestrator.start({ run: { runId: 'run-1' }, plan: { hash: 'plan-hash' }, actions: ['idle', 'running-right', 'review'],
    persistRunState: async value => snapshots.push(structuredClone(value)) })
  assert.deepEqual(calls, [['idle', false], ['running-right', false], ['review', false], ['running-right', true]])
  assert.equal(mirrors, 2)
  assert.equal(run.qualityFirst.actionResults['running-left'].selectedCandidateId, 'mirror-2')
  assert.equal(run.qualityFirst.finalPackageRepair.boardSha256, 'd'.repeat(64))
  assert.deepEqual(stored.slice(-2), ['running-right', 'running-left'])
  assert.deepEqual(batches, [['running-right', 'running-left']], 'directional repair must publish one complete checkpoint batch')
})

for (const throws of [false, true]) {
  test(`directional package repair preserves accepted checkpoints when mirror ${throws ? 'throws' : 'rejects'}`, async () => {
    const stored = []
    let mirrors = 0, packages = 0
    const failure = packageRepairError([{ actionId: 'running-right', failureCodes: ['visual-defect-style-drift'] }])
    const mirrorError = new Error('mirror failed')
    const orchestrator = createQualityFirstFullPetOrchestrator({
      generateCanonicalCandidatePool: async () => ({ dispatchCount: 1, candidates: [recommendedCanonical({ candidateId: 'c1', sha256: 'a'.repeat(64) })] }),
      runQualityFirstAction: async ({ actionId }) => ({ ok: true, actionId }),
      createCharacterScaleProfile: async () => ({ hash: 'p'.repeat(64) }),
      persistActionResult: async ({ actionId }) => stored.push(actionId),
      mirrorRunningLeft: async () => {
        if (++mirrors === 2) {
          if (throws) throw mirrorError
          return { ok: false, actionId: 'running-left' }
        }
        return { ok: true, actionId: 'running-left' }
      },
      finalizePackage: async () => { packages++; throw failure }
    })
    await assert.rejects(orchestrator.start({ run: { runId: 'run-1' }, plan: { hash: 'plan-hash' }, actions: ['idle', 'running-right'] }),
      error => error === (throws ? mirrorError : failure))
    assert.equal(packages, 1)
    assert.deepEqual(stored, ['idle', 'idle', 'running-right', 'running-left'], 'a failed mirror must not replace either accepted checkpoint')
  })
}

for (const scenario of ['consumed-round', 'unmapped', 'hard-reject', 'idle', 'failed-repair', 'budget-refusal', 'persist-refusal']) {
  test(`package repair stops safely for ${scenario}`, async () => {
    const calls = [], stored = []
    let packages = 0
    const failure = packageRepairError(scenario === 'unmapped' ? [] : scenario === 'idle'
      ? [{ actionId: 'idle', failureCodes: ['visual-defect-style-drift'] }]
      : undefined)
    if (scenario === 'hard-reject') failure.gate.outcome = 'reject'
    const budgetError = Object.assign(new Error('budget exhausted'), { code: 'hatch_pet_provider_call_budget_exhausted' })
    const orchestrator = createQualityFirstFullPetOrchestrator({
      generateCanonicalCandidatePool: async () => ({ dispatchCount: 1, candidates: [recommendedCanonical({ candidateId: 'c1', sha256: 'a'.repeat(64) })] }),
      runQualityFirstAction: async ({ actionId, reasonDirectedRepair }) => {
        calls.push([actionId, reasonDirectedRepair])
        if (reasonDirectedRepair && scenario === 'budget-refusal') throw budgetError
        return { ok: !(reasonDirectedRepair && scenario === 'failed-repair'), actionId }
      },
      persistActionResult: async ({ actionId }) => stored.push(actionId),
      createCharacterScaleProfile: async () => ({ hash: 'p'.repeat(64) }),
      finalizePackage: async () => { packages++; throw failure }
    })
    await assert.rejects(orchestrator.start({
      run: { runId: 'run-1', qualityFirst: scenario === 'consumed-round' ? { finalPackageRepair: { attempted: true } } : {} },
      plan: { hash: 'plan-hash' }, actions: ['idle', 'waving'],
      persistRunState: async value => { if (scenario === 'persist-refusal' && value.qualityFirst.finalPackageRepair?.attempted) throw new Error('disk unavailable') }
    }), error => scenario === 'budget-refusal' ? error === budgetError : scenario === 'persist-refusal' ? error.message === 'disk unavailable' : error === failure)
    assert.equal(packages, 1)
    assert.equal(calls.filter(([, repair]) => repair).length, ['failed-repair', 'budget-refusal'].includes(scenario) ? 1 : 0)
    assert.deepEqual(stored, ['idle', 'idle', 'waving'], 'no rejected repair replaces the accepted checkpoint')
  })
}

test('start generates canonical candidates and blocks all action generation until identity acceptance', async () => {
  const h = createHarness()
  const run = await h.orchestrator.start({ run: { runId: 'run-1', status: 'generating' }, plan: { hash: 'plan-hash' }, sourceReference: { relativePath: 'inputs/ref.png' }, requireIdentityReviewBeforeActions: true })
  assert.equal(run.status, 'awaiting_identity_review')
  assert.equal(run.qualityFirst.phase, 'awaiting_identity_review')
  assert.equal(h.calls.canonical, 1)
  assert.deepEqual(h.calls.actions, [])
})

test('canonical quality failures pause rather than being auto-accepted', async () => {
  const actionCanonicals = []
  const orchestrator = createQualityFirstFullPetOrchestrator({
    generateCanonicalCandidatePool: async () => ({
      dispatchCount: 2,
      candidates: [{
        candidateId: 'canonical-4',
        sha256: 'f'.repeat(64),
        technicalEligible: true,
        recommended: false,
        eligible: false,
        score: 68,
        qualityWarningCodes: ['visual-defect-identity-drift', 'visual-score-overall-below-minimum'],
        gate: { ok: false, outcome: 'reject', failures: ['visual-defect-identity-drift', 'visual-score-overall-below-minimum'] }
      }]
    }),
    runQualityFirstAction: async ({ actionId, canonical }) => {
      actionCanonicals.push(canonical.candidateId)
      return { ok: true, actionId, selectedCandidateId: `${actionId}-candidate` }
    },
    createCharacterScaleProfile: async () => ({ hash: 'p'.repeat(64) }),
    finalizePackage: async () => ({ artifacts: { outputDir: '/data/package' } }),
    now: () => '2026-07-28T00:00:00.000Z'
  })

  const pending = await orchestrator.start({
    run: { runId: 'run-1' },
    plan: { hash: 'plan-hash' },
    actions: ['idle'],
    requireIdentityReviewBeforeActions: false
  })

  assert.equal(pending.status, 'awaiting_identity_review')
  assert.equal(pending.qualityFirst.passingCandidateCount, 0)
  assert.equal(pending.qualityFirst.selectedCanonical, null)
  assert.equal(pending.qualityFirst.canonicalCandidates[0].technicalEligible, true)
  assert.equal(pending.qualityFirst.canonicalCandidates[0].recommended, false)
  assert.equal(pending.qualityFirst.canonicalCandidates[0].disposition, 'selectable-with-warning')
  assert.deepEqual(actionCanonicals, [])

  assert.deepEqual(actionCanonicals, [])
})

test('canonical acceptance runs idle first, locks scale profile, continues optional actions, and mirrors running-left', async () => {
  const h = createHarness()
  const pending = await h.orchestrator.start({ run: { runId: 'run-1' }, plan: { hash: 'plan-hash' }, requireIdentityReviewBeforeActions: true })
  const run = await h.orchestrator.acceptCanonicalIdentity({
    run: pending,
    candidateId: 'canonical-2',
    sha256: 'b'.repeat(64),
    plan: { hash: 'plan-hash' },
    actions: ['idle', 'running-right', 'running-left', 'waving']
  })
  assert.equal(run.status, 'ready_for_review')
  assert.equal(run.qualityFirst.phase, 'ready_for_review')
  assert.deepEqual(h.calls.actions, ['idle', 'running-right', 'waving'])
  assert.equal(h.calls.mirrors, 1)
  assert.deepEqual(run.qualityFirst.omittedActionIds, ['waving'])
  assert.equal(run.qualityFirst.scaleProfileHash, 'p'.repeat(64))
  assert.deepEqual(h.calls.events.filter((entry) => entry.scope === 'action').map((entry) => [entry.actionId, entry.status]), [
    ['idle', 'started'],
    ['idle', 'completed'],
    ['running-right', 'started'],
    ['running-right', 'completed'],
    ['waving', 'started'],
    ['waving', 'failed']
  ])
})

test('canonical acceptance publishes finalized package artifacts for the existing approval and import contract', async () => {
  const artifacts = {
    outputDir: '/data/runs/run-1/quality-first/package',
    petJson: '/data/runs/run-1/quality-first/package/pet.json',
    spritesheet: '/data/runs/run-1/quality-first/package/spritesheet.webp',
    bundle: '/data/runs/run-1/quality-first/package/pet.codex-pet.zip',
    qa: '/data/runs/run-1/quality-first/qa/atlas-validation.json',
    sourceImageQa: '/data/runs/run-1/quality-first/qa/source-image-validation.json',
    generatedImage: { outputs: [{ dataRelativePath: 'runs/run-1/candidates/canonical/canonical-1/raw.png' }] }
  }
  const h = createHarness()
  h.orchestrator = createQualityFirstFullPetOrchestrator({
    generateCanonicalCandidatePool: async () => ({
      dispatchCount: 3,
      candidates: [
        recommendedCanonical({ candidateId: 'canonical-1', sha256: 'a'.repeat(64) }),
        recommendedCanonical({ candidateId: 'canonical-2', sha256: 'b'.repeat(64) }),
        recommendedCanonical({ candidateId: 'canonical-3', sha256: 'c'.repeat(64) })
      ]
    }),
    runQualityFirstAction: async ({ actionId }) => ({ ok: true, actionId, selectedCandidateId: `${actionId}-candidate` }),
    createCharacterScaleProfile: async () => ({ hash: 'p'.repeat(64) }),
    finalizePackage: async () => ({
      spritesheetRelativePath: 'runs/run-1/quality-first/package/spritesheet.webp',
      atlasQaRelativePath: 'runs/run-1/quality-first/qa/atlas-validation.json',
      artifacts
    })
  })
  const pending = await h.orchestrator.start({ run: { runId: 'run-1', artifacts: { retained: true } }, plan: { hash: 'plan-hash' }, requireIdentityReviewBeforeActions: true })
  const run = await h.orchestrator.acceptCanonicalIdentity({
    run: pending,
    candidateId: 'canonical-1',
    sha256: 'a'.repeat(64),
    plan: { hash: 'plan-hash' },
    actions: ['idle']
  })

  assert.deepEqual(run.artifacts, { retained: true, ...artifacts })
  assert.equal(run.qualityFirst.package.spritesheetRelativePath, 'runs/run-1/quality-first/package/spritesheet.webp')
  assert.equal(Object.hasOwn(run.qualityFirst.package, 'artifacts'), false)
})

test('idle failure produces recovery-required state and never runs optional actions', async () => {
  const h = createHarness({ idleOk: false })
  const pending = await h.orchestrator.start({ run: { runId: 'run-1' }, plan: { hash: 'plan-hash' }, requireIdentityReviewBeforeActions: true })
  const run = await h.orchestrator.acceptCanonicalIdentity({ run: pending, candidateId: 'canonical-1', sha256: 'a'.repeat(64), actions: ['idle', 'waving'] })
  assert.equal(run.status, 'recovery-required')
  assert.equal(run.qualityFirst.nextAction, 'export-recovery-bundle')
  assert.deepEqual(h.calls.actions, ['idle'])
  assert.equal(h.calls.recovery, 1)
})

test('identity acceptance requires a technically eligible candidate and exact hash', async () => {
  const h = createHarness()
  const pending = await h.orchestrator.start({ run: { runId: 'run-1' }, plan: { hash: 'plan-hash' }, requireIdentityReviewBeforeActions: true })
  await assert.rejects(() => h.orchestrator.acceptCanonicalIdentity({ run: pending, candidateId: 'canonical-2', sha256: 'wrong' }), /not eligible or hash/i)
})

test('one passing canonical continues even when the other paid candidates are duplicates or unusable', async () => {
  const orchestrator = createQualityFirstFullPetOrchestrator({
    generateCanonicalCandidatePool: async () => ({
      dispatchCount: 4,
      candidates: [
        recommendedCanonical({
          candidateId: 'canonical-1',
          sha256: 'a'.repeat(64),
          score: 95,
          relativePath: 'runs/run-1/candidates/canonical/canonical-1/raw/0001.png',
          attemptKind: 'initial',
          diversityProfileId: 'identity-faithful-balanced-v1',
          promptText: 'secret prompt must not escape'
        }),
        recommendedCanonical({
          candidateId: 'canonical-2',
          sha256: 'b'.repeat(64),
          score: 94,
          relativePath: 'runs/run-1/candidates/canonical/canonical-2/raw/0001.png',
          attemptKind: 'duplicate-replacement',
          diversityProfileId: 'identity-safe-alternate-neutral-v1',
          duplicateOfCandidateId: 'canonical-1',
          previewDataUrl: 'data:image/png;base64,secret'
        }),
        {
          candidateId: 'canonical-3',
          eligible: false,
          sha256: 'c'.repeat(64),
          relativePath: '/Users/mango/private.png',
          failureCodes: ['identity-gate-failed']
        }
      ]
    }),
    runQualityFirstAction: async ({ actionId, canonical }) => ({ ok: true, actionId, selectedCandidateId: `${canonical.candidateId}-${actionId}` }),
    createCharacterScaleProfile: async () => ({ hash: 'hash' }),
    finalizePackage: async () => ({ artifacts: { outputDir: '/data/package' } })
  })

  const run = await orchestrator.start({
    run: { runId: 'run-1' },
    plan: { hash: 'plan-hash' },
    actions: ['idle'],
    requireIdentityReviewBeforeActions: false
  })

  assert.equal(run.status, 'ready_for_review')
  assert.equal(run.qualityFirst.acceptedCanonical.candidateId, 'canonical-1')
  assert.equal(run.qualityFirst.canonicalCandidates[0].disposition, 'selected-anchor')
  assert.equal(run.qualityFirst.canonicalCandidates[1].eligible, true)
  assert.equal(run.qualityFirst.canonicalCandidates[1].disposition, 'duplicate-alternate')
  assert.equal(run.qualityFirst.canonicalCandidates[1].duplicateOfCandidateId, 'canonical-1')
  assert.equal(run.qualityFirst.canonicalCandidates[2].disposition, 'unusable')
  assert.equal(run.qualityFirst.canonicalCandidates[2].relativePath, undefined)
  assert.equal(Object.hasOwn(run.qualityFirst.canonicalCandidates[0], 'promptText'), false)
  assert.doesNotMatch(JSON.stringify(run.qualityFirst), /\/Users\/|data:image|secret prompt/i)
})

test('successful action results retain degraded diversity evidence without becoming failures', async () => {
  const events = []
  const orchestrator = createQualityFirstFullPetOrchestrator({
    generateCanonicalCandidatePool: async () => ({
      dispatchCount: 1,
      candidates: [recommendedCanonical({ candidateId: 'canonical-1', sha256: 'a'.repeat(64), score: 95 })]
    }),
    runQualityFirstAction: async ({ actionId }) => ({
      ok: true,
      actionId,
      disposition: 'accepted',
      selectedCandidateId: 'candidate-1',
      diversityStatus: 'degraded',
      warningCodes: ['action_candidate_diversity_insufficient'],
      distinctCandidateCount: 1,
      evaluatedCandidateCount: 2,
      candidates: []
    }),
    createCharacterScaleProfile: async () => ({ hash: 'hash' }),
    finalizePackage: async () => ({ artifacts: { outputDir: '/data/package' } }),
    recordEvent: (event) => events.push(event)
  })

  const run = await orchestrator.start({
    run: { runId: 'run-1' },
    plan: { hash: 'plan-hash' },
    actions: ['idle'],
    requireIdentityReviewBeforeActions: false
  })

  assert.equal(run.status, 'ready_for_review')
  assert.equal(run.qualityFirst.actionResults.idle.ok, true)
  assert.equal(run.qualityFirst.actionResults.idle.diversityStatus, 'degraded')
  assert.deepEqual(run.qualityFirst.actionResults.idle.warningCodes, ['action_candidate_diversity_insufficient'])
  assert.equal(run.qualityFirst.actionResults.idle.distinctCandidateCount, 1)
  assert.equal(run.qualityFirst.actionResults.idle.evaluatedCandidateCount, 2)
  assert.deepEqual(events.find((event) => event.scope === 'action' && event.status === 'completed'), {
    scope: 'action',
    status: 'completed',
    runId: 'run-1',
    actionId: 'idle',
    candidateCount: 0,
    diversityStatus: 'degraded',
    warningCodes: ['action_candidate_diversity_insufficient'],
    distinctCandidateCount: 1,
    evaluatedCandidateCount: 2
  })
})

test('action result candidates retain the bounded host decision contract needed for later selection', async () => {
  const warnings = ['visual-score-overall-below-minimum']
  const orchestrator = createQualityFirstFullPetOrchestrator({
    generateCanonicalCandidatePool: async () => ({
      dispatchCount: 1,
      candidates: [recommendedCanonical({ candidateId: 'canonical-1', sha256: 'a'.repeat(64), score: 95 })]
    }),
    runQualityFirstAction: async ({ actionId }) => ({
      ok: true,
      actionId,
      selectedCandidateId: `${actionId}-candidate-1`,
      candidates: [{
        candidateId: `${actionId}-candidate-1`,
        sha256: 'b'.repeat(64),
        technicalEligible: true,
        recommended: false,
        technicalFailureCodes: [],
        qualityWarningCodes: warnings,
        attemptKind: 'quality-retry',
        candidateRecordRelativePath: `runs/run-1/candidates/action-${actionId}/${actionId}-candidate-1/candidate.json`,
        qa: { ok: true, failures: [] },
        gate: { ok: false, failures: warnings },
        evaluation: { scores: { overall: 73 } },
        artifacts: [{ role: 'raw-sheet', path: '/Users/private/raw.png' }],
        promptText: 'secret prompt',
        privateProviderResponse: { data: 'must not cross boundary' }
      }]
    }),
    createCharacterScaleProfile: async () => ({ hash: 'c'.repeat(64) }),
    finalizePackage: async () => ({ artifacts: { outputDir: '/data/package' } })
  })

  const run = await orchestrator.start({
    run: { runId: 'run-1' },
    plan: { hash: 'plan-hash' },
    actions: ['idle']
  })
  const candidate = run.qualityFirst.actionResults.idle.candidates[0]

  assert.deepEqual(candidate, {
    candidateId: 'idle-candidate-1',
    attemptKind: 'quality-retry',
    ok: false,
    sha256: 'b'.repeat(64),
    technicalEligible: true,
    recommended: false,
    technicalFailureCodes: [],
    qualityWarningCodes: warnings,
    failureCodes: warnings,
    score: 73,
    candidateRecordRelativePath: 'runs/run-1/candidates/action-idle/idle-candidate-1/candidate.json'
  })
  assert.doesNotMatch(JSON.stringify(run.qualityFirst.actionResults), /\/Users\/private|secret prompt|must not cross boundary/)
})

test('canonical generation fails only when no candidate is technically usable', async () => {
  const orchestrator = createQualityFirstFullPetOrchestrator({
    generateCanonicalCandidatePool: async () => ({
      dispatchCount: 4,
      candidates: [
        { candidateId: 'canonical-1', technicalEligible: false, recommended: false, eligible: false, sha256: 'a'.repeat(64), failureCodes: ['identity-gate-failed'], relativePath: 'runs/run-1/candidates/canonical/canonical-1/raw.png' },
        { candidateId: 'canonical-2', technicalEligible: false, recommended: false, eligible: false, sha256: 'b'.repeat(64), failureCodes: ['incomplete-subject'], relativePath: '/Users/mango/private.png', promptText: 'secret' }
      ]
    }),
    runQualityFirstAction: async () => ({ ok: true }),
    createCharacterScaleProfile: async () => ({ hash: 'hash' })
  })

  await assert.rejects(
    () => orchestrator.start({ run: { runId: 'run-1' }, plan: { hash: 'plan-hash' }, requireIdentityReviewBeforeActions: false }),
    (error) => {
      assert.equal(error.code, 'canonical_identity_candidates_unusable')
      assert.equal(error.canonicalPool.dispatchCount, 4)
      assert.equal(error.canonicalPool.passingCandidateCount, 0)
      assert.equal(error.canonicalPool.candidates.length, 2)
      assert.equal(error.canonicalPool.candidates[0].relativePath, 'runs/run-1/candidates/canonical/canonical-1/raw.png')
      assert.equal(error.canonicalPool.candidates[1].relativePath, undefined)
      assert.doesNotMatch(JSON.stringify(error.canonicalPool), /\/Users\/|secret/i)
      return true
    }
  )
})

test('canonical acceptance fails closed when final package artifacts are missing', async () => {
  const h = createHarness({ finalizePackage: async () => null })
  const pending = await h.orchestrator.start({ run: { runId: 'run-1' }, plan: { hash: 'plan-hash' }, requireIdentityReviewBeforeActions: true })
  await assert.rejects(() => h.orchestrator.acceptCanonicalIdentity({
    run: pending,
    candidateId: 'canonical-1',
    sha256: 'a'.repeat(64),
    plan: { hash: 'plan-hash' },
    actions: ['idle']
  }), (error) => {
    assert.equal(error.code, 'quality_first_final_package_missing')
    return true
  })
})

test('canonical acceptance durably publishes completed actions and finalizes a partial package after an optional throw', async () => {
  const snapshots = []
  const events = []
  const orchestrator = createQualityFirstFullPetOrchestrator({
    generateCanonicalCandidatePool: async () => ({
      dispatchCount: 3,
      candidates: [
        recommendedCanonical({ candidateId: 'canonical-1', sha256: 'a'.repeat(64) }),
        recommendedCanonical({ candidateId: 'canonical-2', sha256: 'b'.repeat(64) }),
        recommendedCanonical({ candidateId: 'canonical-3', sha256: 'c'.repeat(64) })
      ]
    }),
    runQualityFirstAction: async ({ actionId }) => {
      if (actionId === 'waving') throw new Error('waving provider failed')
      return { ok: true, actionId, selectedCandidateId: `${actionId}-candidate` }
    },
    createCharacterScaleProfile: async () => ({ hash: 'p'.repeat(64) }),
    mirrorRunningLeft: async () => { throw Object.assign(new Error('Mirroring failed'), { code: 'mirror_failed' }) },
    finalizePackage: async ({ actionResults }) => {
      assert.equal(actionResults.idle.ok, true)
      assert.equal(actionResults['running-right'].ok, true)
      assert.equal(actionResults.waving.ok, false)
      assert.equal(actionResults['running-left'].failureCode, 'mirror_failed')
      return { artifacts: { outputDir: '/data/package' } }
    },
    recordEvent: (event) => events.push(event)
  })
  const pending = await orchestrator.start({ run: { runId: 'run-1' }, plan: { hash: 'plan-hash' }, requireIdentityReviewBeforeActions: true })

  const result = await orchestrator.acceptCanonicalIdentity({
    run: pending,
    candidateId: 'canonical-1',
    sha256: 'a'.repeat(64),
    plan: { hash: 'plan-hash' },
    actions: ['idle', 'running-right', 'waving'],
    persistRunState: async (value) => snapshots.push(structuredClone(value))
  })

  assert.equal(result.status, 'ready_for_review')
  assert.equal(result.artifacts.outputDir, '/data/package')
  assert.deepEqual(result.qualityFirst.omittedActionIds, ['running-left', 'waving'])
  assert.equal(snapshots[0].qualityFirst.acceptedCanonical.candidateId, 'canonical-1')
  assert.equal(snapshots.some((entry) => entry.qualityFirst.scaleProfileHash === 'p'.repeat(64)), true)
  const latest = snapshots.at(-1)
  assert.equal(latest.qualityFirst.phase, 'generating-actions')
  assert.equal(latest.qualityFirst.actionResults.idle.ok, true)
  assert.equal(latest.qualityFirst.actionResults['running-right'].ok, true)
  assert.equal(latest.qualityFirst.actionResults.waving.failureCode, 'action_generation_error')
  assert.equal(latest.qualityFirst.nextAction, 'finalize-package')
  assert.deepEqual(events.at(-1), {
    scope: 'action',
    status: 'failed',
    runId: 'run-1',
    actionId: 'waving',
    failureCode: 'action_generation_error',
    message: 'waving provider failed'
  })
})
