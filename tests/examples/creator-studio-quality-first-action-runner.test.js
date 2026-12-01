const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const { runQualityFirstAction } = require('../../examples/plugins/creator-studio/lib/quality-first-action-runner')
const { writeCandidateRecord } = require('../../examples/plugins/creator-studio/lib/sprite-candidate-store')

const descriptors = (perceptualHash, offset = 0) => ({
  perceptualHash,
  identityDescriptor: [offset, offset + 0.1],
  alphaMaskDescriptor: [offset, offset + 0.2]
})

test('video start-frame failure keeps video model identity and separate image-model attempts', async () => {
  const saved = []
  const attempts = [{ model: 'gpt-image-2', ok: false, requestId: 'image-request' }]
  await runQualityFirstAction({ context: { actionId: 'review', generationKind: 'video', model: 'muse-video', provider: 'mango-api' },
    reserveCreativeDispatch: () => {}, generateCandidate: async () => { throw Object.assign(new Error('pose rejected'), { code: 'video_start_frame_rejected', modelAttempts: attempts }) },
    persistCandidate: c => saved.push(c), processCandidate: async () => assert.fail('no video'), evaluateCandidate: async () => assert.fail('no video') })
  assert.ok(saved.length)
  for (const candidate of saved) {
    assert.equal(candidate.model, 'muse-video')
    assert.equal(candidate.strategyId, 'video-muse-video')
    assert.equal(candidate.requestId, '', 'image request is not a video task identity')
    assert.deepEqual(candidate.modelAttempts, attempts)
  }
})

test('image candidate dispatches persist before the next generation starts', async () => {
  const saved = new Map()
  const events = []
  let calls = 0
  await runQualityFirstAction({
    context: { actionId: 'waving', generationKind: 'image' }, reserveCreativeDispatch: () => {},
    generateCandidate: async ({ candidateId }) => {
      calls += 1
      events.push(`generate-${calls}`)
      return { candidateId, descriptors: descriptors(calls === 1 ? '0000' : 'ffff', calls) }
    },
    persistCandidate: candidate => { events.push(`persist-${candidate.candidateId}`); saved.set(candidate.candidateId, { ...candidate }) },
    processCandidate: async () => ({ qa: { ok: true, failures: [] } }),
    evaluateCandidate: async () => ({ gate: { ok: true, outcome: 'pass', failures: [] } })
  })
  assert.equal(calls, 2)
  assert.ok(events.indexOf('persist-candidate-1') < events.indexOf('generate-2'), JSON.stringify(events))
  assert.equal(saved.get('candidate-1').evaluationState, 'completed')
})

test('candidate persistence failure stops before buying another candidate', async () => {
  let calls = 0
  const diskError = new Error('candidate store unavailable')
  await assert.rejects(runQualityFirstAction({
    context: { actionId: 'waving' }, reserveCreativeDispatch: () => {},
    generateCandidate: async () => ({ descriptors: descriptors(++calls === 1 ? '0000' : 'ffff', calls) }),
    persistCandidate: async () => { throw diskError },
    processCandidate: async () => ({ qa: { ok: true, failures: [] } }), evaluateCandidate: async () => ({ gate: { ok: true } })
  }), error => error === diskError)
  assert.equal(calls, 1)
})

for (const cancelledAt of [1, 2]) test(`image cancellation during dispatch ${cancelledAt} stops generation and preserves prior outcomes`, async () => {
  const saved = []
  let calls = 0
  const cancellation = Object.assign(new Error('cancelled'), { name: 'AbortError', code: 'ABORT_ERR' })
  await assert.rejects(runQualityFirstAction({
    context: { actionId: 'waving', generationKind: 'image' }, reserveCreativeDispatch: () => {},
    generateCandidate: async () => {
      if (++calls === cancelledAt) throw cancellation
      return { descriptors: descriptors('0000') }
    }, persistCandidate: candidate => saved.push(candidate.candidateId),
    processCandidate: async () => assert.fail('cancelled batch'), evaluateCandidate: async () => assert.fail('cancelled batch')
  }), error => error === cancellation)
  assert.equal(calls, cancelledAt)
  if (cancelledAt === 2) assert.ok(saved.includes('candidate-1'))
})

test('video generation failure is returned without blind artistic repair', async () => {
  const dispatches = []
  const persisted = []
  const result = await runQualityFirstAction({
    context: { actionId: 'jumping', generationKind: 'video' },
    reserveCreativeDispatch: () => {},
    generateCandidate: async ({ attemptKind, failureCodes }) => {
      dispatches.push({ attemptKind, failureCodes })
      throw Object.assign(new Error('source clipped'), {
        code: 'video_source_clipped', taskId: `paid-${dispatches.length}`,
        videoCandidateEvidence: { artifacts: [{ role: 'raw-video', path: '/fixture/video.mp4', sha256: 'a'.repeat(64) }], rawVideoPath: '/fixture/video.mp4' }
      })
    },
    processCandidate: async () => assert.fail('no usable frames'),
    evaluateCandidate: async () => assert.fail('no usable frames'),
    persistCandidate: candidate => persisted.push(candidate)
  })
  assert.equal(result.ok, false)
  assert.deepEqual(dispatches.map(d => d.attemptKind), ['initial'])
  assert.equal(persisted[0].requestId, 'paid-1')
  assert.equal(persisted[0].artifacts[0].role, 'raw-video')
})

test('video candidates do not dispatch duplicates for diversity scoring', async () => {
  const dispatches = []
  await runQualityFirstAction({
    context: { actionId: 'waving', generationKind: 'video' },
    reserveCreativeDispatch: () => {},
    generateCandidate: async ({ attemptKind }) => {
      dispatches.push(attemptKind)
      return { candidateId: 'candidate-1' }
    },
    processCandidate: async candidate => ({ ...candidate, qa: { ok: true, failures: [] } }),
    evaluateCandidate: async () => ({ gate: { ok: true, outcome: 'pass', failures: [] } })
  })
  assert.deepEqual(dispatches, ['initial'])
})

test('image candidates still require the visual evaluator recommendation', async () => {
  let evaluations = 0
  const result = await runQualityFirstAction({
    context: { actionId: 'waving', generationKind: 'image' }, reserveCreativeDispatch: () => {},
    generateCandidate: async ({ dispatchIndex }) => ({ descriptors: descriptors(`0${dispatchIndex}0${dispatchIndex}`, dispatchIndex) }),
    processCandidate: async () => ({ technicalEligible: true, qa: { ok: true, failures: [] } }),
    evaluateCandidate: async () => { evaluations++; return { gate: { ok: false, outcome: 'reject', failures: ['visual-defect-action-unreadable'] } } }
  })
  assert.equal(evaluations, 3)
  assert.equal(result.ok, false)
  assert.equal(result.failureCode, 'action_quality_gate_failed')
})

for (const passes of [true, false]) test(`local video reprocessing evaluates existing candidates without any paid dispatch (passes=${passes})`, async () => {
  const result = await runQualityFirstAction({
    context: { actionId: 'waving', noPaidGeneration: true },
    existingCandidates: [{ candidateId: 'reprocessed-repair', attemptKind: 'repair', dispatchIndex: 3, descriptors: descriptors('0000') }],
    reserveCreativeDispatch: async () => assert.fail('local reprocessing cannot buy video'),
    generateCandidate: async () => assert.fail('local reprocessing cannot buy video'),
    processCandidate: async candidate => ({ ...candidate, qa: { ok: true, failures: [] } }),
    evaluateCandidate: async () => ({ gate: { ok: passes, outcome: passes ? 'pass' : 'reject', failures: passes ? [] : ['visual-defect-style-drift'] } })
  })
  assert.equal(result.ok, passes)
  assert.equal(result.candidates.length, 1)
})

for (const passes of [true, false]) test(`interrupted repair evaluates its retained paid candidate without regeneration (passes=${passes})`, async () => {
  const result = await runQualityFirstAction({
    context: { actionId: 'waving', repairOnly: true, resumeEvaluation: true },
    existingCandidates: [{ candidateId: 'retained-repair', attemptKind: 'repair', dispatchIndex: 3, descriptors: descriptors('0000') }],
    reserveCreativeDispatch: async () => assert.fail('already paid'),
    generateCandidate: async () => assert.fail('already paid'),
    processCandidate: async candidate => ({ ...candidate, qa: { ok: true, failures: [] } }),
    evaluateCandidate: async () => ({ gate: { ok: passes, outcome: passes ? 'pass' : 'repair', failures: passes ? [] : ['visual-defect-style-drift'] } })
  })
  assert.equal(result.ok, passes)
  assert.equal(result.candidates.length, 1)
  assert.equal(result.candidates[0].candidateId, 'retained-repair')
})

for (const passes of [true, false]) test(`package repair generates exactly one reason-directed candidate (passes=${passes})`, async () => {
  const dispatches = [], stored = []
  const result = await runQualityFirstAction({
    context: { actionId: 'waving', repairOnly: true, failureCodes: ['visual-defect-style-drift'] },
    reserveCreativeDispatch: () => {},
    generateCandidate: async request => {
      dispatches.push(request)
      return { candidateId: request.candidateId, descriptors: descriptors('0000') }
    },
    processCandidate: async candidate => ({ ...candidate, qa: { ok: true, failures: [] } }),
    evaluateCandidate: async () => ({ gate: { ok: passes, outcome: passes ? 'pass' : 'repair', failures: passes ? [] : ['visual-defect-style-drift'] } }),
    persistCandidate: candidate => stored.push(candidate)
  })
  assert.equal(dispatches.length, 1)
  assert.equal(dispatches[0].attemptKind, 'repair')
  assert.deepEqual(dispatches[0].failureCodes, ['visual-defect-style-drift'])
  assert.equal(stored.length, 2, 'generation snapshot followed by evaluation snapshot')
  assert.equal(result.ok, passes)
  assert.equal(result.candidates.length, 1)
})

for (const detail of [
  { code: 'video_generation_outcome_unknown', retryable: false },
  { code: 'video_provider_timeout', retryable: false, stage: 'submit' },
  { code: 'video_provider_network_error', retryable: false, stage: 'poll', taskId: 'paid-task-1' },
  { code: 'video_provider_retryable_http', retryable: false, stage: 'content', taskId: 'paid-task-1' }
]) test(`uncertain video ${detail.stage || 'bridge'} outcome stops creative replacement and retains evidence`, async () => {
  const failure = Object.assign(new Error('video outcome is unknown'), detail)
  let dispatches = 0
  const retained = []
  await assert.rejects(runQualityFirstAction({
    context: { actionId: 'idle', model: 'grok-imagine-video-1.5' },
    reserveCreativeDispatch: () => {},
    generateCandidate: async () => { dispatches++; throw failure },
    processCandidate: async () => assert.fail('no completed video'),
    evaluateCandidate: async () => assert.fail('no completed video'),
    persistCandidate: candidate => retained.push(candidate),
    archiveCandidateRevision: () => assert.fail('must not dispatch a repair')
  }), error => error === failure)
  assert.equal(dispatches, 1)
  assert.equal(retained.length, 1)
  assert.deepEqual(retained[0].failureCodes, [detail.code])
  if (detail.taskId) assert.equal(retained[0].requestId, detail.taskId)
})

for (const code of ['video_provider_rate_limited', 'video_provider_unavailable']) test(`${code} stops creative replacements while retaining task evidence`, async () => {
  const failure = Object.assign(new Error('Video channel unavailable'), { code, retryable: false, stage: 'poll', taskId: 'task-outage' })
  let dispatches = 0
  const retained = []
  await assert.rejects(runQualityFirstAction({
    context: { actionId: 'jumping', model: 'grok-imagine-video-1.5' },
    reserveCreativeDispatch: () => {},
    generateCandidate: async () => { dispatches++; throw failure },
    processCandidate: async () => assert.fail('No video to process'),
    evaluateCandidate: async () => assert.fail('No video to evaluate'),
    persistCandidate: candidate => retained.push(candidate)
  }), error => error === failure)
  assert.equal(dispatches, 1)
  assert.equal(retained.length, 1)
  assert.equal(retained[0].requestId, 'task-outage')
  assert.deepEqual(retained[0].failureCodes, [code])
})

const createHarness = ({ generated, qaById = {}, evaluationById = {} }) => {
  const calls = { generated: [], processed: [], evaluated: [], reserved: [], persisted: [], archives: [] }
  const queue = [...generated]
  return {
    calls,
    callbacks: {
      reserveCreativeDispatch: ({ attemptKind }) => calls.reserved.push(attemptKind),
      generateCandidate: async ({ attemptKind, failureCodes }) => {
        calls.generated.push({ attemptKind, failureCodes })
        return queue.shift()
      },
      processCandidate: async (candidate) => {
        calls.processed.push(candidate.candidateId)
        return { ...candidate, qa: qaById[candidate.candidateId] || { ok: true, failures: [] } }
      },
      evaluateCandidate: async (candidate) => {
        calls.evaluated.push(candidate.candidateId)
        return evaluationById[candidate.candidateId] || { evaluation: { scores: { overall: 90 } }, gate: { ok: true, outcome: 'pass', failures: [] } }
      },
      persistCandidate: (candidate) => { if (!calls.persisted.includes(candidate.candidateId)) calls.persisted.push(candidate.candidateId) },
      archiveCandidateRevision: (entry) => calls.archives.push(entry)
    }
  }
}

test('a confirmed failed video task still permits bounded fresh creative candidates', async () => {
  const h = createHarness({ generated: [] })
  let dispatches = 0
  const result = await runQualityFirstAction({
    context: { actionId: 'idle' }, ...h.callbacks,
    generateCandidate: async () => {
      dispatches++
      if (dispatches === 1) throw Object.assign(new Error('confirmed task failure'), {
        code: 'video_generation_failed', retryable: false, stage: 'poll', taskId: 'terminal-failed-task'
      })
      return { candidateId: `candidate-${dispatches}`, descriptors: descriptors(dispatches === 2 ? '0000' : 'ffff', dispatches) }
    }
  })
  assert.equal(result.ok, true)
  assert.equal(dispatches, 3)
  assert.equal(result.candidates[0].requestId, 'terminal-failed-task')
})

test('runner stops on exhausted evaluation budget, retaining generated evidence without a repair dispatch', async () => {
  const h = createHarness({ generated: [
    { candidateId: 'candidate-1', descriptors: descriptors('0000', 0) },
    { candidateId: 'candidate-2', descriptors: descriptors('ffff', 2) }
  ] })
  const failure = Object.assign(new Error('evaluation budget exhausted'), { code: 'hatch_pet_evaluator_call_budget_exhausted' })
  let evaluations = 0
  await assert.rejects(runQualityFirstAction({
    context: { actionId: 'failed' }, ...h.callbacks,
    evaluateCandidate: async () => {
      if (++evaluations === 2) throw failure
      return { gate: { ok: true, outcome: 'pass', failures: [] } }
    }
  }), error => error === failure)
  assert.deepEqual(h.calls.persisted, ['candidate-1', 'candidate-2'])
  assert.equal(h.calls.generated.length, 2)
  assert.equal(h.calls.archives.length, 0)
})

for (const failure of [
  Object.assign(new Error('AI provider authentication failed'), { providerStatus: 403, providerCode: 'insufficient_user_quota' }),
  Object.assign(new Error('AI provider request timed out'), { name: 'TimeoutError' }),
  Object.assign(new Error('Invalid sprite evaluation: schemaVersion must be 1'), { code: 'invalid_sprite_evaluation' })
]) test(`runner retains paid assets and stops creative repair after evaluator throws: ${failure.message}`, async () => {
  const h = createHarness({ generated: [
    { candidateId: 'candidate-1', descriptors: descriptors('0000', 0) },
    { candidateId: 'candidate-2', descriptors: descriptors('ffff', 2) }
  ] })
  const retainedStore = new Map()
  let evaluations = 0
  await assert.rejects(runQualityFirstAction({
    context: { actionId: 'running' }, ...h.callbacks,
    evaluateCandidate: async () => { evaluations++; throw failure },
    persistCandidate: async candidate => retainedStore.set(candidate.candidateId, { ...candidate })
  }), error => error === failure)
  const retained = [...retainedStore.values()]
  assert.equal(evaluations, 1)
  assert.equal(h.calls.generated.length, 2)
  assert.equal(h.calls.archives.length, 0)
  assert.deepEqual(retained.map(candidate => candidate.candidateId), ['candidate-1', 'candidate-2'])
  assert.equal(retained[0].gate.outcome, 'cannot-evaluate')
  assert.equal(retained[0].recommended, false)
  assert.ok(retained[0].qualityWarningCodes.includes('candidate-evaluation-failed'))
  assert.equal(retained[1].gate, undefined)
})

test('runner propagates Provider budget refusal without spending a replacement or repair dispatch', async () => {
  const failure = Object.assign(new Error('evaluation budget exhausted'), { code: 'hatch_pet_evaluator_call_budget_exhausted' })
  let dispatches = 0
  await assert.rejects(runQualityFirstAction({
    context: { actionId: 'failed' }, reserveCreativeDispatch: () => {},
    generateCandidate: async () => { dispatches++; throw failure },
    processCandidate: async () => { assert.fail('no generated asset') },
    evaluateCandidate: async () => { assert.fail('no generated asset') }
  }), error => error === failure)
  assert.equal(dispatches, 1)
})

test('runner retains a paid initial asset if the next dispatch loses budget admission', async () => {
  const failure = Object.assign(new Error('evaluation budget exhausted'), { code: 'hatch_pet_evaluator_call_budget_exhausted' })
  const h = createHarness({ generated: [] })
  let dispatches = 0
  await assert.rejects(runQualityFirstAction({
    context: { actionId: 'failed' }, ...h.callbacks,
    generateCandidate: async () => {
      if (++dispatches === 2) throw failure
      return { candidateId: 'candidate-1', descriptors: descriptors('0000', 0) }
    }
  }), error => error === failure)
  assert.deepEqual(h.calls.persisted, ['candidate-1'])
  assert.equal(h.calls.archives.length, 0)
})

test('runner retains prior paid assets when creative reservation refuses the next dispatch', async () => {
  const failure = Object.assign(new Error('Provider call budget exhausted'), { code: 'hatch_pet_provider_call_budget_exhausted' })
  const h = createHarness({ generated: [{ candidateId: 'candidate-1', descriptors: descriptors('0000', 0) }] })
  let reservations = 0
  await assert.rejects(runQualityFirstAction({
    context: { actionId: 'failed' }, ...h.callbacks,
    reserveCreativeDispatch: async () => { if (++reservations === 2) throw failure }
  }), error => error === failure)
  assert.deepEqual(h.calls.persisted, ['candidate-1'])
  assert.equal(h.calls.generated.length, 1)
  assert.equal(h.calls.archives.length, 0)
})

test('runner evaluates two distinct initial candidates and selects the best passing result', async () => {
  const h = createHarness({
    generated: [
      { candidateId: 'candidate-1', descriptors: descriptors('0000', 0), identityDistance: 0.2 },
      { candidateId: 'candidate-2', descriptors: descriptors('ffff', 2), identityDistance: 0.1 }
    ],
    evaluationById: {
      'candidate-1': { evaluation: { scores: { overall: 91 } }, gate: { ok: true, outcome: 'pass', failures: [] } },
      'candidate-2': { evaluation: { scores: { overall: 95 } }, gate: { ok: true, outcome: 'pass', failures: [] } }
    }
  })
  const result = await runQualityFirstAction({ context: { actionId: 'waving' }, ...h.callbacks })
  assert.equal(result.ok, true)
  assert.equal(result.selectedCandidateId, 'candidate-2')
  assert.deepEqual(h.calls.generated.map((call) => call.attemptKind), ['initial', 'initial'])
  assert.deepEqual(h.calls.evaluated, ['candidate-1', 'candidate-2'])
  assert.deepEqual(h.calls.persisted, ['candidate-1', 'candidate-2'])
})

test('runner assigns stable unique candidate ids before dispatching to the host generator', async () => {
  const received = []
  const queue = [
    { descriptors: descriptors('0000', 0) },
    { descriptors: descriptors('ffff', 2) },
    { descriptors: descriptors('0f0f', 4) }
  ]
  const result = await runQualityFirstAction({
    context: { actionId: 'waving' },
    reserveCreativeDispatch: () => {},
    generateCandidate: async (input) => {
      received.push({ candidateId: input.candidateId, attemptKind: input.attemptKind })
      return queue.shift()
    },
    processCandidate: async () => ({ qa: { ok: false, failures: ['quality-failed'] } }),
    evaluateCandidate: async () => ({ gate: { ok: false, outcome: 'reject', failures: ['quality-failed'] } }),
    persistCandidate: () => {}
  })
  assert.equal(result.ok, false)
  assert.deepEqual(received, [
    { candidateId: 'candidate-1', attemptKind: 'initial' },
    { candidateId: 'candidate-2', attemptKind: 'initial' },
    { candidateId: 'candidate-3', attemptKind: 'repair' }
  ])
  assert.equal(new Set(received.map((entry) => entry.candidateId)).size, 3)
})

test('runner evaluates retained duplicates and accepts the best passing singleton pool with degraded diversity evidence', async () => {
  const h = createHarness({ generated: [
    { candidateId: 'candidate-1', descriptors: descriptors('0000', 0) },
    { candidateId: 'candidate-2', descriptors: descriptors('0000', 0) },
    { candidateId: 'candidate-3', descriptors: descriptors('0000', 0) }
  ] })
  const result = await runQualityFirstAction({ context: { actionId: 'waving' }, ...h.callbacks })
  assert.equal(result.ok, true)
  assert.equal(result.selectedCandidateId, 'candidate-1')
  assert.equal(result.diversityStatus, 'degraded')
  assert.deepEqual(result.warningCodes, ['action_candidate_diversity_insufficient'])
  assert.equal(result.distinctCandidateCount, 1)
  assert.equal(result.evaluatedCandidateCount, 3)
  assert.deepEqual(h.calls.generated.map((call) => call.attemptKind), ['initial', 'initial', 'duplicate-replacement'])
  assert.deepEqual(h.calls.processed, ['candidate-1', 'candidate-2', 'candidate-3'])
  assert.deepEqual(h.calls.evaluated, ['candidate-1', 'candidate-2', 'candidate-3'])
  assert.deepEqual(h.calls.persisted, ['candidate-1', 'candidate-2', 'candidate-3'])
})

test('runner reuses retained paid candidates after a completed duplicate replacement attempt', async () => {
  const generated = []
  const processed = []
  const evaluated = []
  const result = await runQualityFirstAction({
    context: { actionId: 'idle' },
    existingCandidates: [
      { candidateId: 'candidate-1', attemptKind: 'initial', dispatchIndex: 1, descriptors: descriptors('0000', 0) },
      { candidateId: 'candidate-2', attemptKind: 'initial', dispatchIndex: 2, descriptors: descriptors('0000', 0) },
      { candidateId: 'candidate-3', attemptKind: 'duplicate-replacement', dispatchIndex: 3, failureCodes: ['provider-generation-failed'] }
    ],
    reserveCreativeDispatch: () => {},
    generateCandidate: async (input) => {
      generated.push(input)
      throw new Error('retained candidates should be evaluated before another paid image request')
    },
    processCandidate: async (candidate) => {
      processed.push(candidate.candidateId)
      return { qa: { ok: true, failures: [] } }
    },
    evaluateCandidate: async (candidate) => {
      evaluated.push(candidate.candidateId)
      return { evaluation: { scores: { overall: candidate.candidateId === 'candidate-1' ? 95 : 90 } }, gate: { ok: true, outcome: 'pass', failures: [] } }
    },
    persistCandidate: () => {}
  })

  assert.equal(result.ok, true)
  assert.equal(result.selectedCandidateId, 'candidate-1')
  assert.deepEqual(generated, [])
  assert.deepEqual(processed, ['candidate-1', 'candidate-2'])
  assert.deepEqual(evaluated, ['candidate-1', 'candidate-2'])
  assert.equal(result.diversityStatus, 'degraded')
})

test('runner performs at most one reason-directed repair after both initial candidates fail', async () => {
  const h = createHarness({
    generated: [
      { candidateId: 'candidate-1', descriptors: descriptors('0000', 0) },
      { candidateId: 'candidate-2', descriptors: descriptors('ffff', 2) },
      { candidateId: 'candidate-3', descriptors: descriptors('0f0f', 4) }
    ],
    qaById: {
      'candidate-1': { ok: false, failures: ['cell-edge-contact'] },
      'candidate-2': { ok: true, failures: [] }
    },
    evaluationById: {
      'candidate-2': { evaluation: { scores: { overall: 70 } }, gate: { ok: false, outcome: 'repair', failures: ['visual-score-overall-below-minimum'] } },
      'candidate-3': { evaluation: { scores: { overall: 95 } }, gate: { ok: true, outcome: 'pass', failures: [] } }
    }
  })
  const result = await runQualityFirstAction({ context: { actionId: 'idle' }, ...h.callbacks })
  assert.equal(result.ok, true)
  assert.equal(result.selectedCandidateId, 'candidate-3')
  assert.equal(h.calls.generated.length, 3)
  assert.deepEqual(h.calls.generated[2], {
    attemptKind: 'repair',
    failureCodes: ['cell-edge-contact', 'visual-score-overall-below-minimum']
  })
  assert.deepEqual(h.calls.evaluated, ['candidate-2', 'candidate-3'])
  assert.deepEqual(h.calls.archives, [{ actionId: 'idle', reasonCodes: ['cell-edge-contact', 'visual-score-overall-below-minimum'] }])
})

test('rejected repair preflight leaves previous candidate records in place', async () => {
  const h = createHarness({
    generated: [
      { descriptors: descriptors('0000', 0) },
      { descriptors: descriptors('ffff', 2) }
    ],
    evaluationById: {
      'candidate-1': { gate: { ok: false, failures: ['motion-is-static'] } },
      'candidate-2': { gate: { ok: false, failures: ['motion-is-static'] } }
    }
  })
  await assert.rejects(runQualityFirstAction({
    context: { actionId: 'running-right' },
    ...h.callbacks,
    prepareRepair: async ({ failureCodes }) => {
      assert.deepEqual(failureCodes, ['motion-is-static'])
      throw Object.assign(new Error('Rejected start frame'), { code: 'video_start_frame_rejected' })
    },
    archiveCandidateRevision: async () => assert.fail('candidate records must not move on preflight failure')
  }), { code: 'video_start_frame_rejected' })
  assert.equal(h.calls.generated.length, 2)
  assert.deepEqual(h.calls.persisted, ['candidate-1', 'candidate-2'])
})

test('runner keeps processed quality failures technically selectable but excludes them from automatic selection', async () => {
  const h = createHarness({
    generated: [
      { candidateId: 'candidate-1', descriptors: descriptors('0000', 0) },
      { candidateId: 'candidate-2', descriptors: descriptors('ffff', 2) },
      { candidateId: 'candidate-3', descriptors: descriptors('0f0f', 4) }
    ],
    evaluationById: {
      'candidate-1': { evaluation: { scores: { overall: 68 } }, gate: { ok: false, outcome: 'reject', failures: ['visual-score-overall-below-minimum'] } },
      'candidate-2': { evaluation: { scores: { overall: 70 } }, gate: { ok: false, outcome: 'reject', failures: ['visual-defect-motion-unreadable'] } },
      'candidate-3': { evaluation: { scores: { overall: 72 } }, gate: { ok: false, outcome: 'reject', failures: ['visual-defect-identity-drift'] } }
    }
  })

  const result = await runQualityFirstAction({ context: { actionId: 'waving' }, ...h.callbacks })

  assert.equal(result.ok, false)
  assert.equal(result.selectedCandidateId, '')
  assert.equal(result.candidates.length, 3)
  for (const candidate of result.candidates) {
    assert.equal(candidate.technicalEligible, true)
    assert.equal(candidate.recommended, false)
    assert.deepEqual(candidate.technicalFailureCodes, [])
    assert.equal(candidate.qualityWarningCodes.length, 1)
  }
})

test('runner marks processing failures technically unusable', async () => {
  const h = createHarness({
    generated: [
      { candidateId: 'candidate-1', descriptors: descriptors('0000', 0) },
      { candidateId: 'candidate-2', descriptors: descriptors('ffff', 2) },
      { candidateId: 'candidate-3', descriptors: descriptors('0f0f', 4) }
    ]
  })
  h.callbacks.processCandidate = async () => { throw new Error('processor failed') }

  const result = await runQualityFirstAction({ context: { actionId: 'waving' }, ...h.callbacks })

  assert.equal(result.ok, false)
  assert.equal(result.candidates.every((candidate) => candidate.technicalEligible === false), true)
  assert.equal(result.candidates.every((candidate) => candidate.recommended === false), true)
  assert.equal(result.candidates.every((candidate) => candidate.technicalFailureCodes.includes('candidate-processing-failed')), true)
})

test('runner rewrites archived candidate record links after reason-directed repair', async () => {
  const generated = [
    { candidateId: 'candidate-1', descriptors: descriptors('0000', 0) },
    { candidateId: 'candidate-2', descriptors: descriptors('ffff', 2) },
    { candidateId: 'candidate-3', descriptors: descriptors('0f0f', 4) }
  ]
  const result = await runQualityFirstAction({
    context: { actionId: 'waving' },
    reserveCreativeDispatch: () => {},
    generateCandidate: async () => generated.shift(),
    processCandidate: async (candidate) => ({ qa: { ok: true, failures: [] }, candidateId: candidate.candidateId }),
    evaluateCandidate: async (candidate) => candidate.candidateId === 'candidate-3'
      ? { evaluation: { scores: { overall: 95 } }, gate: { ok: true, outcome: 'pass', failures: [] } }
      : { evaluation: { scores: { overall: 70 } }, gate: { ok: false, outcome: 'repair', failures: ['visual-score-overall-below-minimum'] } },
    persistCandidate: (candidate) => {
      candidate.candidateRecordRelativePath = `runs/run-1/candidates/action-waving/${candidate.candidateId}/candidate.json`
    },
    archiveCandidateRevision: () => 'runs/run-1/candidate-archives/action-waving/revision-1'
  })

  assert.equal(result.ok, true)
  assert.equal(result.candidates[0].candidateRecordRelativePath, 'runs/run-1/candidate-archives/action-waving/revision-1/candidate-1/candidate.json')
  assert.equal(result.candidates[1].candidateRecordRelativePath, 'runs/run-1/candidate-archives/action-waving/revision-1/candidate-2/candidate.json')
  assert.equal(result.candidates[2].candidateRecordRelativePath, 'runs/run-1/candidates/action-waving/candidate-3/candidate.json')
})

test('runner blocks idle and omits optional actions when the single repair still fails', async () => {
  for (const [actionId, disposition] of [['idle', 'blocked'], ['waiting', 'omitted']]) {
    const h = createHarness({
      generated: [
        { candidateId: `${actionId}-1`, descriptors: descriptors('0000', 0) },
        { candidateId: `${actionId}-2`, descriptors: descriptors('ffff', 2) },
        { candidateId: `${actionId}-3`, descriptors: descriptors('0f0f', 4) }
      ],
      qaById: {
        [`${actionId}-1`]: { ok: false, failures: ['cell-edge-contact'] },
        [`${actionId}-2`]: { ok: false, failures: ['body-scale-profile-drift'] },
        [`${actionId}-3`]: { ok: false, failures: ['cell-edge-contact'] }
      }
    })
    const result = await runQualityFirstAction({ context: { actionId }, ...h.callbacks })
    assert.equal(result.ok, false)
    assert.equal(result.disposition, disposition)
    assert.equal(h.calls.generated.length, 3)
  }
})

test('runner retains a candidate when processing throws and continues comparing the other candidate', async () => {
  const persisted = []
  const evaluated = []
  const result = await runQualityFirstAction({
    context: { actionId: 'waving' },
    reserveCreativeDispatch: () => {},
    generateCandidate: async ({ attemptKind }) => attemptKind === 'initial' && !evaluated.length
      ? { candidateId: 'broken', descriptors: descriptors('0000', 0) }
      : { candidateId: 'healthy', descriptors: descriptors('ffff', 2) },
    processCandidate: async (candidate) => {
      if (candidate.candidateId.startsWith('broken')) throw new Error('processor failed')
      return { qa: { ok: true, failures: [] } }
    },
    evaluateCandidate: async (candidate) => {
      evaluated.push(candidate.candidateId)
      return { evaluation: { scores: { overall: 95 } }, gate: { ok: true, outcome: 'pass', failures: [] } }
    },
    persistCandidate: (candidate) => persisted.push(candidate)
  })
  assert.equal(result.selectedCandidateId, 'healthy')
  assert.equal(persisted.find((candidate) => candidate.candidateId === 'broken').qa.failures.includes('candidate-processing-failed'), true)
  assert.deepEqual(evaluated, ['healthy'])
})

test('runner retains a failed Provider dispatch with request evidence and continues bounded generation', async () => {
  const persisted = []
  let dispatchCount = 0
  const result = await runQualityFirstAction({
    context: { actionId: 'waving', provider: 'openai-compatible', model: 'gpt-image-2' },
    reserveCreativeDispatch: () => {},
    generateCandidate: async () => {
      dispatchCount += 1
      if (dispatchCount === 1) {
        const error = new Error('Provider transport failed')
        error.code = 'provider_transport_failed'
        error.modelAttempts = [{ model: 'gpt-image-2', ok: false, requestId: 'provider-request-failed-1' }]
        throw error
      }
      return { candidateId: `candidate-${dispatchCount}`, descriptors: descriptors(dispatchCount === 2 ? 'ffff' : '0f0f', dispatchCount) }
    },
    processCandidate: async () => ({ qa: { ok: true, failures: [] } }),
    evaluateCandidate: async () => ({ evaluation: { scores: { overall: 95 } }, gate: { ok: true, outcome: 'pass', failures: [] } }),
    persistCandidate: (candidate) => persisted.push(candidate)
  })
  assert.equal(result.ok, true)
  const failed = persisted.find((candidate) => candidate.candidateId === 'candidate-1')
  assert.equal(failed.provider, 'openai-compatible')
  assert.equal(failed.model, 'gpt-image-2')
  assert.equal(failed.technicalEligible, false)
  assert.equal(failed.recommended, false)
  assert.deepEqual(failed.technicalFailureCodes, ['provider_transport_failed'])
  assert.equal(failed.failureCodes.includes('provider_transport_failed'), true)
  assert.equal(failed.requestId, 'provider-request-failed-1')
  assert.deepEqual(failed.modelAttempts, [{ model: 'gpt-image-2', ok: false, requestId: 'provider-request-failed-1' }])
  assert.equal(dispatchCount, 3)
})


test('action revisions use distinct candidate IDs for outputs and failed records', async () => {
  const ids = []
  for (const candidateIdPrefix of ['video-revision-a', 'video-revision-b']) {
    const result = await runQualityFirstAction({
      context: { actionId: 'idle', candidateIdPrefix },
      reserveCreativeDispatch: () => {},
      generateCandidate: async ({ candidateId }) => {
        ids.push(candidateId)
        throw Object.assign(new Error('provider unavailable'), { code: 'video_generation_failed' })
      },
      processCandidate: async (candidate) => candidate,
      evaluateCandidate: async () => ({})
    })
    assert.equal(result.failureCode, 'video_generation_failed')
    assert.equal(result.candidates.length, 2)
    assert.ok(result.candidates.every((candidate) => candidate.candidateId.startsWith(candidateIdPrefix + '-')))
  }
  assert.equal(new Set(ids).size, ids.length)
})

test('runner stops after a repeated transient Provider failure instead of spending a quality repair', async () => {
  let dispatches = 0
  const result = await runQualityFirstAction({
    context: { actionId: 'waving' }, reserveCreativeDispatch: () => {},
    generateCandidate: async () => {
      dispatches++
      throw Object.assign(new Error('Provider transport failed'), { code: 'provider_transport_failed', retryable: true })
    },
    processCandidate: async () => assert.fail('no generated asset'),
    evaluateCandidate: async () => assert.fail('no generated asset'),
    archiveCandidateRevision: async () => assert.fail('not a quality failure')
  })
  assert.equal(result.failureCode, 'provider_transport_failed')
  assert.equal(dispatches, 2)
})

for (const code of ['auth_failed', 'provider_rate_limited', 'candidate_asset_missing']) {
  test(`runner stops on ${code} even if the provider marks it retryable`, async () => {
    let dispatches = 0
    const result = await runQualityFirstAction({
      context: { actionId: 'waving' }, reserveCreativeDispatch: () => {},
      generateCandidate: async () => {
        dispatches++
        throw Object.assign(new Error(code), { code, retryable: true })
      },
      processCandidate: async () => assert.fail('no generated asset'),
      evaluateCandidate: async () => assert.fail('no generated asset'),
      archiveCandidateRevision: async () => assert.fail('not a quality failure')
    })
    assert.equal(dispatches, 1)
    assert.equal(result.failureCode, code)
  })
}

test('an evaluator outage retains paid assets without requesting a new candidate', async () => {
  const generated = []
  const persisted = []
  const result = await runQualityFirstAction({
    context: { actionId: 'waving' }, reserveCreativeDispatch: () => {},
    generateCandidate: async ({ candidateId, dispatchIndex }) => {
      generated.push(candidateId)
      return { descriptors: descriptors(dispatchIndex === 1 ? 'ffff' : '0f0f', dispatchIndex) }
    },
    processCandidate: async () => ({ qa: { ok: true, failures: [] } }),
    evaluateCandidate: async () => { throw Object.assign(new Error('Evaluator unavailable'), { code: 'evaluator_unavailable' }) },
    persistCandidate: (candidate) => persisted.push(candidate.candidateId),
    archiveCandidateRevision: async () => assert.fail('not a quality failure')
  })
  assert.equal(result.failureCode, 'evaluator_unavailable')
  assert.deepEqual(generated, ['candidate-1', 'candidate-2'])
  assert.deepEqual([...new Set(persisted)], generated)
  assert.deepEqual(persisted, [...generated, generated[0]], 'retain raw assets first, then save the evaluator failure')
  assert.equal(result.candidates[0].gate.outcome, 'cannot-evaluate')
})

test('cannot-evaluate persists the completion classification without extra diagnostic fields', async (t) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-candidate-evaluation-'))
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }))
  const result = await runQualityFirstAction({
    context: { actionId: 'waving' }, reserveCreativeDispatch: () => {},
    generateCandidate: async ({ dispatchIndex }) => ({ descriptors: descriptors(dispatchIndex === 1 ? 'ffff' : '0f0f', dispatchIndex) }),
    processCandidate: async () => ({ qa: { ok: true, failures: [] } }),
    evaluateCandidate: async () => {
      throw Object.assign(new Error('后端内部错误'), {
        completionError: { category: 'provider_http', upstreamStatus: 503, raw: 'private provider payload' }
      })
    },
    persistCandidate: (candidate) => writeCandidateRecord({ dataDir, runId: 'test-run', scope: 'action-waving', candidate }),
  })
  const stored = JSON.parse(fs.readFileSync(path.join(dataDir, 'runs/test-run/candidates/action-waving/candidate-1/candidate.json'), 'utf8'))
  assert.equal(result.failureCode, 'candidate-evaluation-failed')
  assert.equal(stored.candidate.gate.outcome, 'cannot-evaluate')
  assert.deepEqual(stored.candidate.gate.completionError, { category: 'provider_http', upstreamStatus: 503 })
})

test('an invalid evaluation on one idle board does not discard another paid candidate', async () => {
  const evaluated = []
  const result = await runQualityFirstAction({
    context: { actionId: 'idle' }, reserveCreativeDispatch: () => {},
    generateCandidate: async ({ dispatchIndex }) => ({ descriptors: descriptors(dispatchIndex === 1 ? 'ffff' : '0f0f', dispatchIndex) }),
    processCandidate: async () => ({ qa: { ok: true, failures: [] } }),
    evaluateCandidate: async (candidate) => {
      evaluated.push(candidate.candidateId)
      if (candidate.dispatchIndex === 1) {
        throw Object.assign(new Error('Invalid sprite evaluation'), { code: 'invalid_sprite_evaluation' })
      }
      return { gate: { ok: true, failures: [] } }
    },
    archiveCandidateRevision: async () => assert.fail('not a quality failure')
  })
  assert.deepEqual(evaluated, ['candidate-1', 'candidate-2'])
  assert.equal(result.selectedCandidateId, 'candidate-2')
  assert.deepEqual(result.candidates[0].gate.failures, ['invalid_sprite_evaluation'])
})
