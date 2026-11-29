const fs = require('node:fs')
const crypto = require('node:crypto')
const os = require('node:os')
const path = require('node:path')
const test = require('node:test')
const assert = require('node:assert/strict')

const {
  acceptQualityFirstActionCandidate,
  acceptQualityFirstCanonicalIdentity,
  runQualityFirstActionRepair,
  runQualityFirstIdentityRetry,
  runQualityFirstIdentityStage,
  shouldRestartIdentityPlanning,
  runGenerationStep
} = require('../../examples/plugins/creator-studio/lib/backend-runner')
const backendRunnerModule = require('../../examples/plugins/creator-studio/lib/backend-runner')
const { createQualityFirstFullPetOrchestrator } = require('../../examples/plugins/creator-studio/lib/quality-first-full-pet-orchestrator')
const { createRun, readRun, readRunLogs, settleGeneratingRunAfterCommandTermination, writeRun } = require('../../examples/plugins/creator-studio/lib/run-store')
const { writeCandidateRecord } = require('../../examples/plugins/creator-studio/lib/sprite-candidate-store')
const { getQualityFirstQualityProfile } = require('../../examples/plugins/creator-studio/lib/pet-generation-quality-profile')
const { readCreatorWorkflowDiagnostics } = require('../../apps/desktop/src/services/creator-workflow-service')
const { createBudgetLedger, openActionEvaluatorRetry, reserveEvaluatorCall } = require('../../apps/desktop/src/services/hatch-pet-agent-budget-ledger')

const createDataDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-quality-first-backend-'))
const LEGACY_PNG_BYTES = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M/wHwAF/gL+Xn9pAAAAAElFTkSuQmCC', 'base64')
const LEGACY_GIF_BYTES = Buffer.from('R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==', 'base64')
const writePngFixture = (filePath) => {
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  fs.writeFileSync(filePath, LEGACY_PNG_BYTES)
  return crypto.createHash('sha256').update(LEGACY_PNG_BYTES).digest('hex')
}
const createHashBoundValue = (base) => ({
  ...base,
  hash: crypto.createHash('sha256').update(JSON.stringify(base)).digest('hex')
})
const createCandidateBindings = ({ planHash, canonicalHash, profileHash = '' }) => ({
  planHash,
  canonicalHash,
  profileHash,
  processorVersion: 1,
  qualityProfileHash: getQualityFirstQualityProfile().hash
})

test('identity retry restarts planning only when the first planning attempt failed before writing a plan', () => {
  const run = { status: 'failed', generationTask: { mode: 'full-pet', pipeline: 'quality-first-v1' } }
  assert.equal(shouldRestartIdentityPlanning({ run, hasPlan: false }), true)
  assert.equal(shouldRestartIdentityPlanning({ run, hasPlan: true }), false)
  assert.equal(shouldRestartIdentityPlanning({ run: { ...run, qualityFirst: { phase: 'identity-generation-failed' } }, hasPlan: false }), false)
  assert.equal(shouldRestartIdentityPlanning({ run: { ...run, status: 'ready_for_review' }, hasPlan: false }), false)
  assert.equal(shouldRestartIdentityPlanning({ run: { ...run, generationTask: { mode: 'full-pet', pipeline: 'legacy' } }, hasPlan: false }), false)
})

const writeLegacyActionCandidateRecord = ({ dataDir, runId, actionId, candidateId, complete = true, eligible = true, bindings }) => {
  const roles = complete ? ['raw-sheet', 'processed-sheet', 'contact-sheet', 'gif'] : ['raw-sheet']
  const artifacts = roles.map((role) => {
    const extension = role === 'gif' ? 'gif' : 'png'
    const relativePath = `runs/${runId}/candidates/${actionId}/${candidateId}/legacy/${role}.${extension}`
    const absolutePath = path.join(dataDir, relativePath)
    const bytes = role === 'gif' ? LEGACY_GIF_BYTES : LEGACY_PNG_BYTES
    fs.mkdirSync(path.dirname(absolutePath), { recursive: true })
    fs.writeFileSync(absolutePath, bytes)
    return {
      role,
      relativePath,
      sha256: crypto.createHash('sha256').update(bytes).digest('hex')
    }
  })
  const rawHash = artifacts.find((artifact) => artifact.role === 'raw-sheet').sha256
  const recordRelativePath = `runs/${runId}/candidates/action-${actionId}/${candidateId}/candidate.json`
  const recordPath = path.join(dataDir, recordRelativePath)
  fs.mkdirSync(path.dirname(recordPath), { recursive: true })
  fs.writeFileSync(recordPath, `${JSON.stringify({
    version: 1,
    runId,
    scope: `action-${actionId}`,
    candidate: {
      candidateId,
      sha256: rawHash,
      eligible,
      ...(bindings ? { bindings } : {}),
      artifacts,
      qa: { ok: true, failures: [] },
      gate: { ok: false, outcome: 'reject', failures: ['visual-score-overall-below-minimum'] }
    }
  }, null, 2)}\n`)
  return { rawHash, recordRelativePath }
}

test('backend persists awaiting identity review and resumes only after exact acceptance', async () => {
  const dataDir = createDataDir()
  const created = createRun({
    dataDir,
    input: { petName: 'Quality Pet', backend: 'provider', generationTask: { mode: 'full-pet', actions: [{ actionId: 'idle', name: 'Idle', motionPrompt: 'idle', frameCount: 6, transparentBackground: true }], questions: [] } },
    now: () => '2026-07-20T10:00:00.000Z'
  })
  writeRun({ dataDir, run: { ...created, status: 'confirmed', taskStatus: 'confirmed' } })
  const candidateRelativePath = `runs/${created.runId}/candidates/canonical/c1/raw/0001.png`
  const candidatePath = path.join(dataDir, candidateRelativePath)
  const candidateHash = writePngFixture(candidatePath)
  const calls = []
  const orchestrator = {
    start: async ({ run }) => ({ ...run, status: 'awaiting_identity_review', currentStep: 'identity-review', qualityFirst: { phase: 'awaiting_identity_review', canonicalCandidates: [{ candidateId: 'c1', eligible: true, technicalEligible: true, recommended: true, sha256: candidateHash, relativePath: candidateRelativePath }] } }),
    acceptCanonicalIdentity: async ({ run, candidateId, sha256 }) => {
      calls.push({ candidateId, sha256 })
      return { ...run, status: 'ready_for_review', currentStep: 'review', qualityFirst: { ...run.qualityFirst, phase: 'ready_for_review' } }
    }
  }
  const pending = await runQualityFirstIdentityStage({ dataDir, runId: created.runId, orchestrator, plan: { hash: 'plan' }, requireIdentityReviewBeforeActions: true })
  assert.equal(pending.run.status, 'awaiting_identity_review')
  assert.equal(readRun({ dataDir, runId: created.runId }).qualityFirst.phase, 'awaiting_identity_review')
  const accepted = await acceptQualityFirstCanonicalIdentity({ dataDir, runId: created.runId, candidateId: 'c1', expectedHash: candidateHash, orchestrator, plan: { hash: 'plan' }, actions: ['idle'] })
  assert.equal(accepted.run.status, 'ready_for_review')
  assert.deepEqual(calls, [{ candidateId: 'c1', sha256: candidateHash }])
  assert.deepEqual(readRunLogs({ dataDir, runId: created.runId }).map((entry) => entry.event), [
    'quality-first.identity.started',
    'quality-first.identity.completed',
    'quality-first.identity.awaiting-review',
    'quality-first.identity.accepted'
  ])
})

test('planning failure persists a failed run with retryable planning state before any image generation', async () => {
  const dataDir = createDataDir()
  const created = createRun({
    dataDir,
    input: { petName: 'Planner Retry', backend: 'provider', generationTask: { mode: 'full-pet', pipeline: 'quality-first-v1', actions: [{ actionId: 'idle' }], questions: [] } }
  })
  const upstream = Object.assign(new Error('AI provider is temporarily unavailable'), { providerStatus: 503, code: 'provider_unavailable', budgetLedger: { usage: { plannerCalls: 2 } } })

  await assert.rejects(runGenerationStep({ dataDir, runId: created.runId, createRuntime: async () => { throw upstream } }), /temporarily unavailable/)

  const failed = readRun({ dataDir, runId: created.runId })
  assert.equal(failed.status, 'failed')
  assert.equal(failed.currentStep, 'planning')
  assert.equal(failed.error, 'AI provider is temporarily unavailable')
  assert.equal(failed.qualityFirst, undefined)
  assert.equal(fs.existsSync(path.join(dataDir, 'runs', created.runId, 'sprite-plan.json')), false)
  const log = readRunLogs({ dataDir, runId: created.runId }).find(entry => entry.event === 'quality-first.planning.failed')
  assert.deepEqual(log.data, { failureCode: 'provider_unavailable', providerStatus: 503, plannerCalls: 2 })
})

test('identity candidate failure is not overwritten as a planning failure', async () => {
  const dataDir = createDataDir()
  const created = createRun({
    dataDir,
    input: { petName: 'Identity Candidate Failure', backend: 'provider', generationTask: { mode: 'full-pet', pipeline: 'quality-first-v1', actions: [{ actionId: 'idle' }], questions: [] } }
  })
  const identityError = Object.assign(new Error('Canonical identity provider failed'), { code: 'canonical_provider_failed' })

  await assert.rejects(runGenerationStep({
    dataDir,
    runId: created.runId,
    createRuntime: async () => ({
      plan: { hash: 'plan' },
      orchestrator: { start: async () => { throw identityError } }
    })
  }), error => error === identityError)

  const failed = readRun({ dataDir, runId: created.runId })
  assert.equal(failed.status, 'failed')
  assert.equal(failed.currentStep, 'canonical-candidates')
  assert.equal(failed.qualityFirst?.phase, undefined)
  const events = readRunLogs({ dataDir, runId: created.runId }).map(entry => entry.event)
  assert.ok(events.includes('quality-first.identity.failed'))
  assert.ok(!events.includes('quality-first.planning.failed'))
})

test('backend forwards a hash-bound quality override for a technical non-recommended canonical', async () => {
  const dataDir = createDataDir()
  const created = createRun({
    dataDir,
    input: { petName: 'Preferred Pet', backend: 'provider', generationTask: { mode: 'full-pet', actions: [{ actionId: 'idle' }], questions: [] } }
  })
  const warnings = ['visual-defect-identity-drift', 'visual-score-overall-below-minimum']
  const relativePath = `runs/${created.runId}/candidates/canonical/canonical-4/raw/0001.png`
  const absolutePath = path.join(dataDir, relativePath)
  const candidateHash = writePngFixture(absolutePath)
  writeRun({ dataDir, run: {
    ...created,
    status: 'awaiting_identity_review',
    currentStep: 'identity-review',
    qualityFirst: {
      phase: 'awaiting_identity_review',
      canonicalCandidates: [{
        candidateId: 'canonical-4',
        sha256: candidateHash,
        relativePath,
        technicalEligible: true,
        recommended: false,
        eligible: false,
        qualityWarningCodes: warnings
      }]
    }
  } })
  const calls = []
  const orchestrator = {
    acceptCanonicalIdentity: async (payload) => {
      calls.push({
        candidateId: payload.candidateId,
        sha256: payload.sha256,
        qualityOverride: payload.qualityOverride,
        acknowledgedWarningCodes: payload.acknowledgedWarningCodes
      })
      return {
        ...payload.run,
        status: 'ready_for_review',
        currentStep: 'review',
        qualityFirst: { ...payload.run.qualityFirst, phase: 'ready_for_review' }
      }
    }
  }

  const accepted = await acceptQualityFirstCanonicalIdentity({
    dataDir,
    runId: created.runId,
    candidateId: 'canonical-4',
    expectedHash: candidateHash,
    qualityOverride: true,
    acknowledgedWarningCodes: warnings.slice().reverse(),
    orchestrator,
    plan: { hash: 'plan-hash' },
    actions: ['idle']
  })

  assert.equal(accepted.run.status, 'ready_for_review')
  assert.deepEqual(calls, [{
    candidateId: 'canonical-4',
    sha256: candidateHash,
    qualityOverride: true,
    acknowledgedWarningCodes: warnings.slice().reverse()
  }])
})

test('backend rejects a canonical file changed after review before changing run state', async () => {
  const dataDir = createDataDir()
  const created = createRun({
    dataDir,
    input: { petName: 'Hash Bound Pet', backend: 'provider', generationTask: { mode: 'full-pet', actions: [{ actionId: 'idle' }], questions: [] } }
  })
  const relativePath = `runs/${created.runId}/candidates/canonical/canonical-4/raw/0001.png`
  const absolutePath = path.join(dataDir, relativePath)
  fs.mkdirSync(path.dirname(absolutePath), { recursive: true })
  fs.writeFileSync(absolutePath, 'original-canonical')
  const originalHash = crypto.createHash('sha256').update('original-canonical').digest('hex')
  const warnings = ['visual-score-overall-below-minimum']
  writeRun({ dataDir, run: {
    ...created,
    status: 'awaiting_identity_review',
    currentStep: 'identity-review',
    qualityFirst: {
      phase: 'awaiting_identity_review',
      canonicalCandidates: [{
        candidateId: 'canonical-4',
        sha256: originalHash,
        relativePath,
        technicalEligible: true,
        recommended: false,
        eligible: false,
        qualityWarningCodes: warnings
      }]
    }
  } })
  fs.writeFileSync(absolutePath, 'changed-after-review')

  await assert.rejects(() => acceptQualityFirstCanonicalIdentity({
    dataDir,
    runId: created.runId,
    candidateId: 'canonical-4',
    expectedHash: originalHash,
    qualityOverride: true,
    acknowledgedWarningCodes: warnings,
    orchestrator: { acceptCanonicalIdentity: async () => { throw new Error('must not run') } },
    plan: { hash: 'plan-hash' },
    actions: ['idle']
  }), (error) => error?.code === 'candidate_hash_mismatch')

  assert.equal(readRun({ dataDir, runId: created.runId }).status, 'awaiting_identity_review')
})

test('backend rejects missing canonical warning acknowledgement before changing run state', async () => {
  const dataDir = createDataDir()
  const created = createRun({
    dataDir,
    input: { petName: 'Protected Review Pet', backend: 'provider', generationTask: { mode: 'full-pet', actions: [{ actionId: 'idle' }], questions: [] } }
  })
  writeRun({ dataDir, run: {
    ...created,
    status: 'awaiting_identity_review',
    currentStep: 'identity-review',
    qualityFirst: {
      phase: 'awaiting_identity_review',
      canonicalCandidates: [{
        candidateId: 'canonical-4',
        sha256: 'f'.repeat(64),
        technicalEligible: true,
        recommended: false,
        eligible: false,
        qualityWarningCodes: ['visual-score-overall-below-minimum']
      }]
    }
  } })

  await assert.rejects(() => acceptQualityFirstCanonicalIdentity({
    dataDir,
    runId: created.runId,
    candidateId: 'canonical-4',
    expectedHash: 'f'.repeat(64),
    qualityOverride: false,
    acknowledgedWarningCodes: [],
    orchestrator: { acceptCanonicalIdentity: async () => { throw new Error('must not run') } },
    plan: { hash: 'plan-hash' },
    actions: ['idle']
  }), (error) => error?.code === 'quality_override_acknowledgement_required')

  const unchanged = readRun({ dataDir, runId: created.runId })
  assert.equal(unchanged.status, 'awaiting_identity_review')
  assert.equal(unchanged.currentStep, 'identity-review')
  assert.equal(Object.hasOwn(unchanged, 'generationLease'), false)
})

test('backend reconstructs technical eligibility for a legacy warned canonical from its current retained file', async () => {
  const dataDir = createDataDir()
  const created = createRun({
    dataDir,
    input: { petName: 'Legacy Canonical Pet', backend: 'provider', generationTask: { mode: 'full-pet', actions: [{ actionId: 'idle' }], questions: [] } }
  })
  const relativePath = `runs/${created.runId}/candidates/canonical/canonical-legacy/raw/0001.png`
  const absolutePath = path.join(dataDir, relativePath)
  fs.mkdirSync(path.dirname(absolutePath), { recursive: true })
  await require('sharp')({ create: { width: 16, height: 16, channels: 4, background: '#8844cc' } }).png().toFile(absolutePath)
  const sha256 = crypto.createHash('sha256').update(fs.readFileSync(absolutePath)).digest('hex')
  const warnings = ['visual-score-overall-below-minimum']
  writeRun({ dataDir, run: {
    ...created,
    status: 'awaiting_identity_review',
    currentStep: 'identity-review',
    qualityFirst: {
      phase: 'awaiting_identity_review',
      canonicalCandidates: [{
        candidateId: 'canonical-legacy',
        sha256,
        relativePath,
        eligible: false,
        gate: { ok: false, outcome: 'reject', failures: warnings }
      }]
    }
  } })
  let called = false
  const output = await acceptQualityFirstCanonicalIdentity({
    dataDir,
    runId: created.runId,
    candidateId: 'canonical-legacy',
    expectedHash: sha256,
    qualityOverride: true,
    acknowledgedWarningCodes: warnings,
    orchestrator: {
      acceptCanonicalIdentity: async ({ run }) => {
        called = true
        return { ...run, status: 'ready_for_review', currentStep: 'review', qualityFirst: { ...run.qualityFirst, phase: 'ready_for_review' } }
      }
    },
    plan: { hash: 'plan-hash' },
    actions: ['idle']
  })

  assert.equal(called, true)
  assert.equal(output.run.status, 'ready_for_review')
})

test('backend does not reconstruct legacy canonical eligibility from hash-matched non-image bytes', async () => {
  const dataDir = createDataDir()
  const created = createRun({
    dataDir,
    input: { petName: 'Broken Legacy Canonical', backend: 'provider', generationTask: { mode: 'full-pet', actions: [{ actionId: 'idle' }], questions: [] } }
  })
  const relativePath = `runs/${created.runId}/candidates/canonical/canonical-broken/raw/0001.png`
  const absolutePath = path.join(dataDir, relativePath)
  fs.mkdirSync(path.dirname(absolutePath), { recursive: true })
  fs.writeFileSync(absolutePath, 'not-an-image')
  const sha256 = crypto.createHash('sha256').update('not-an-image').digest('hex')
  writeRun({ dataDir, run: {
    ...created,
    status: 'awaiting_identity_review',
    qualityFirst: {
      phase: 'awaiting_identity_review',
      canonicalCandidates: [{ candidateId: 'canonical-broken', sha256, relativePath, eligible: false, gate: { ok: false, failures: ['visual-score-overall-below-minimum'] } }]
    }
  } })

  await assert.rejects(() => acceptQualityFirstCanonicalIdentity({
    dataDir,
    runId: created.runId,
    candidateId: 'canonical-broken',
    expectedHash: sha256,
    qualityOverride: true,
    acknowledgedWarningCodes: ['visual-score-overall-below-minimum'],
    orchestrator: { acceptCanonicalIdentity: async () => { throw new Error('must not continue') } }
  }), (error) => error?.code === 'candidate_decode_failed')
  assert.equal(readRun({ dataDir, runId: created.runId }).status, 'awaiting_identity_review')
})

test('backend rejects a stored technical canonical when its current asset cannot be decoded', async () => {
  const dataDir = createDataDir()
  const created = createRun({
    dataDir,
    input: { petName: 'Broken Stored Canonical', backend: 'provider', generationTask: { mode: 'full-pet', actions: [{ actionId: 'idle' }], questions: [] } }
  })
  const relativePath = `runs/${created.runId}/candidates/canonical/canonical-broken/raw/0001.png`
  const absolutePath = path.join(dataDir, relativePath)
  const bytes = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('truncated')])
  fs.mkdirSync(path.dirname(absolutePath), { recursive: true })
  fs.writeFileSync(absolutePath, bytes)
  const sha256 = crypto.createHash('sha256').update(bytes).digest('hex')
  writeRun({ dataDir, run: {
    ...created,
    status: 'awaiting_identity_review',
    currentStep: 'identity-review',
    qualityFirst: {
      phase: 'awaiting_identity_review',
      canonicalCandidates: [{ candidateId: 'canonical-broken', sha256, relativePath, technicalEligible: true, recommended: true }]
    }
  } })

  await assert.rejects(() => acceptQualityFirstCanonicalIdentity({
    dataDir,
    runId: created.runId,
    candidateId: 'canonical-broken',
    expectedHash: sha256,
    orchestrator: { acceptCanonicalIdentity: async () => { throw new Error('must not continue') } }
  }), (error) => error?.code === 'candidate_decode_failed')
  assert.equal(readRun({ dataDir, runId: created.runId }).status, 'awaiting_identity_review')
})

test('backend rejects a changed sprite plan before accepting canonical identity', async () => {
  const dataDir = createDataDir()
  const created = createRun({
    dataDir,
    input: { petName: 'Canonical Plan Binding Pet', backend: 'provider', generationTask: { mode: 'full-pet', actions: [{ actionId: 'idle' }], questions: [] } }
  })
  const relativePath = `runs/${created.runId}/candidates/canonical/canonical-1/raw/0001.png`
  const absolutePath = path.join(dataDir, relativePath)
  fs.mkdirSync(path.dirname(absolutePath), { recursive: true })
  fs.writeFileSync(absolutePath, LEGACY_PNG_BYTES)
  const sha256 = crypto.createHash('sha256').update(LEGACY_PNG_BYTES).digest('hex')
  const currentPlan = createHashBoundValue({ version: 1, actions: ['idle'] })
  const stalePlan = createHashBoundValue({ version: 1, actions: ['jumping'] })
  writeRun({ dataDir, run: {
    ...created,
    status: 'awaiting_identity_review',
    currentStep: 'identity-review',
    qualityFirst: {
      phase: 'awaiting_identity_review',
      planHash: currentPlan.hash,
      canonicalCandidates: [{ candidateId: 'canonical-1', sha256, relativePath, technicalEligible: true, recommended: true }]
    }
  } })

  await assert.rejects(() => acceptQualityFirstCanonicalIdentity({
    dataDir,
    runId: created.runId,
    candidateId: 'canonical-1',
    expectedHash: sha256,
    orchestrator: { acceptCanonicalIdentity: async () => { throw new Error('must not continue') } },
    plan: stalePlan
  }), (error) => error?.code === 'candidate_binding_stale')
  assert.equal(readRun({ dataDir, runId: created.runId }).status, 'awaiting_identity_review')
})

test('backend defaults to the selected canonical and completes actions without a mid-run identity pause', async () => {
  const dataDir = createDataDir()
  const created = createRun({
    dataDir,
    input: { petName: 'Automatic Identity Pet', backend: 'provider', generationTask: { mode: 'full-pet', pipeline: 'quality-first-v1', actions: [{ actionId: 'idle', name: 'Idle', frameCount: 6 }], questions: [] } }
  })
  writeRun({ dataDir, run: { ...created, status: 'confirmed', taskStatus: 'confirmed' } })
  const calls = []
  const orchestrator = {
    start: async ({ run, actions, requireIdentityReviewBeforeActions, persistRunState }) => {
      calls.push({ actions, requireIdentityReviewBeforeActions })
      const generating = {
        ...run,
        status: 'generating',
        currentStep: 'idle',
        qualityFirst: {
          phase: 'generating-idle',
          requireIdentityReviewBeforeActions: false,
          acceptedCanonical: { candidateId: 'canonical-1', sha256: 'a'.repeat(64) },
          canonicalCandidates: [{ candidateId: 'canonical-1', eligible: true, disposition: 'selected-anchor', sha256: 'a'.repeat(64) }]
        }
      }
      await persistRunState(generating)
      return {
        ...generating,
        status: 'ready_for_review',
        currentStep: 'review',
        qualityFirst: { ...generating.qualityFirst, phase: 'ready_for_review', nextAction: 'human-review' }
      }
    }
  }

  const output = await runQualityFirstIdentityStage({
    dataDir,
    runId: created.runId,
    orchestrator,
    plan: { hash: 'plan', actions: [{ actionId: 'idle' }] },
    actions: ['idle'],
    requireIdentityReviewBeforeActions: false
  })

  assert.equal(output.run.status, 'ready_for_review')
  assert.equal(output.run.backendStatus.state, 'ready')
  assert.deepEqual(calls, [{ actions: ['idle'], requireIdentityReviewBeforeActions: false }])
  assert.equal(readRun({ dataDir, runId: created.runId }).qualityFirst.acceptedCanonical.candidateId, 'canonical-1')
  assert.deepEqual(readRunLogs({ dataDir, runId: created.runId }).map((entry) => entry.event), [
    'quality-first.identity.started',
    'quality-first.identity.completed',
    'quality-first.identity.selected'
  ])
})

test('backend classifies an automatic post-selection failure as an action failure and preserves the selected anchor', async () => {
  const dataDir = createDataDir()
  const created = createRun({
    dataDir,
    input: { petName: 'Automatic Failure Pet', backend: 'provider', generationTask: { mode: 'full-pet', pipeline: 'quality-first-v1', actions: [{ actionId: 'idle', name: 'Idle', frameCount: 6 }], questions: [] } }
  })
  writeRun({ dataDir, run: { ...created, status: 'confirmed', taskStatus: 'confirmed' } })
  const canonical = { candidateId: 'canonical-1', eligible: true, disposition: 'selected-anchor', sha256: 'a'.repeat(64) }
  const error = new Error('waving provider failed')
  error.code = 'action_generation_error'
  const orchestrator = {
    start: async ({ run, persistRunState }) => {
      await persistRunState({
        ...run,
        status: 'generating',
        currentStep: 'waving',
        qualityFirst: {
          phase: 'generating-actions',
          canonicalCandidates: [canonical],
          acceptedCanonical: canonical,
          actionResults: { idle: { ok: true } },
          nextAction: 'waving'
        }
      })
      throw error
    }
  }

  await assert.rejects(() => runQualityFirstIdentityStage({
    dataDir,
    runId: created.runId,
    orchestrator,
    plan: { hash: 'plan', actions: [{ actionId: 'idle' }] },
    requireIdentityReviewBeforeActions: false
  }), /waving provider failed/)

  const failed = readRun({ dataDir, runId: created.runId })
  assert.equal(failed.status, 'failed')
  assert.equal(failed.qualityFirst.phase, 'generating-actions')
  assert.equal(failed.qualityFirst.acceptedCanonical.candidateId, 'canonical-1')
  assert.equal(readRunLogs({ dataDir, runId: created.runId }).at(-1).event, 'quality-first.actions.failed')
})

test('backend records identity failure with a bounded reason code', async () => {
  const dataDir = createDataDir()
  const created = createRun({
    dataDir,
    input: { petName: 'Failed Identity Pet', backend: 'provider', generationTask: { mode: 'full-pet', pipeline: 'quality-first-v1', actions: [{ actionId: 'idle', name: 'Idle', frameCount: 6 }], questions: [] } }
  })
  writeRun({ dataDir, run: { ...created, status: 'confirmed', taskStatus: 'confirmed' } })
  const error = new Error('private provider detail /Users/mango/source.png')
  error.code = 'canonical_pool_failed'

  await assert.rejects(() => runQualityFirstIdentityStage({
    dataDir,
    runId: created.runId,
    orchestrator: { start: async () => { throw error } },
    plan: { hash: 'plan' }
  }), /private provider detail/)

  const events = readRunLogs({ dataDir, runId: created.runId })
  assert.deepEqual(events.map((entry) => entry.event), [
    'quality-first.identity.started',
    'quality-first.identity.failed'
  ])
  assert.deepEqual(events[1].data, { failureCode: 'canonical_pool_failed' })
  assert.doesNotMatch(JSON.stringify(events[1]), /\/Users\/|private provider detail/)
})

test('identity stage preserves an unusable canonical pool for review and retry', async () => {
  const dataDir = createDataDir()
  const created = createRun({
    dataDir,
    input: { petName: 'Retained Identity Pet', backend: 'provider', generationTask: { mode: 'full-pet', pipeline: 'quality-first-v1', actions: [{ actionId: 'idle', name: 'Idle', frameCount: 6 }], questions: [] } }
  })
  writeRun({ dataDir, run: { ...created, status: 'confirmed', taskStatus: 'confirmed' } })
  const error = new Error('canonical_identity_candidates_unusable')
  error.code = 'canonical_identity_candidates_unusable'
  error.canonicalPool = {
    dispatchCount: 4,
    passingCandidateCount: 0,
    candidates: [{
      candidateId: 'canonical-1',
      eligible: false,
      sha256: 'a'.repeat(64),
      relativePath: `runs/${created.runId}/candidates/canonical/canonical-1/raw/0001.png`,
      attemptKind: 'initial',
      diversityProfileId: 'identity-faithful-balanced-v1',
      disposition: 'unusable',
      failureCodes: ['identity-gate-failed']
    }, {
      candidateId: 'canonical-2',
      eligible: false,
      sha256: 'b'.repeat(64),
      attemptKind: 'duplicate-replacement',
      diversityProfileId: 'identity-safe-alternate-neutral-v1',
      duplicateOfCandidateId: 'canonical-1',
      disposition: 'unusable',
      failureCodes: ['incomplete-subject']
    }]
  }

  await assert.rejects(() => runQualityFirstIdentityStage({
    dataDir,
    runId: created.runId,
    orchestrator: { start: async () => { throw error } },
    plan: { hash: 'plan-hash' }
  }), /canonical_identity_candidates_unusable/)

  const failed = readRun({ dataDir, runId: created.runId })
  assert.equal(failed.status, 'failed')
  assert.equal(failed.currentStep, 'canonical-candidates')
  assert.equal(Object.hasOwn(failed, 'generationLease'), false)
  assert.equal(failed.qualityFirst.phase, 'identity-generation-failed')
  assert.equal(failed.qualityFirst.planHash, 'plan-hash')
  assert.equal(failed.qualityFirst.failureCode, 'canonical_identity_candidates_unusable')
  assert.equal(failed.qualityFirst.nextAction, 'retry-identity')
  assert.equal(failed.qualityFirst.passingCandidateCount, 0)
  assert.equal(failed.qualityFirst.canonicalCandidates.length, 2)
  assert.equal(failed.qualityFirst.canonicalCandidates[1].duplicateOfCandidateId, 'canonical-1')
})

test('backend preserves the latest accepted identity state when action generation fails', async () => {
  const dataDir = createDataDir()
  const created = createRun({
    dataDir,
    input: { petName: 'Durable Pet', backend: 'provider', generationTask: { mode: 'full-pet', pipeline: 'quality-first-v1', actions: [{ actionId: 'idle', name: 'Idle', motionPrompt: 'idle', frameCount: 6, transparentBackground: true }], questions: [] } }
  })
  const canonicalRelativePath = `runs/${created.runId}/candidates/canonical/canonical-1/raw/0001.png`
  const canonicalPath = path.join(dataDir, canonicalRelativePath)
  const canonicalHash = writePngFixture(canonicalPath)
  const canonical = {
    candidateId: 'canonical-1',
    eligible: true,
    technicalEligible: true,
    recommended: true,
    sha256: canonicalHash,
    relativePath: canonicalRelativePath
  }
  writeRun({ dataDir, run: {
    ...created,
    status: 'awaiting_identity_review',
    taskStatus: 'confirmed',
    qualityFirst: { phase: 'awaiting_identity_review', canonicalCandidates: [canonical], acceptedCanonical: null, actionResults: {} }
  } })
  const orchestrator = {
    acceptCanonicalIdentity: async ({ run, persistRunState }) => {
      await persistRunState({
        ...run,
        status: 'generating',
        currentStep: 'waving',
        qualityFirst: {
          ...run.qualityFirst,
          phase: 'generating-actions',
          acceptedCanonical: canonical,
          scaleProfileHash: 'p'.repeat(64),
          actionResults: { idle: { ok: true, actionId: 'idle' } },
          nextAction: 'waving'
        }
      })
      throw new Error('waving provider failed')
    }
  }

  await assert.rejects(() => acceptQualityFirstCanonicalIdentity({
    dataDir,
    runId: created.runId,
    candidateId: canonical.candidateId,
    expectedHash: canonical.sha256,
    orchestrator,
    plan: { hash: 'plan' },
    actions: ['idle', 'waving']
  }), /waving provider failed/)

  const failed = readRun({ dataDir, runId: created.runId })
  assert.equal(failed.status, 'failed')
  assert.equal(failed.qualityFirst.phase, 'generating-actions')
  assert.equal(failed.qualityFirst.acceptedCanonical.candidateId, canonical.candidateId)
  assert.equal(failed.qualityFirst.scaleProfileHash, 'p'.repeat(64))
  assert.equal(failed.qualityFirst.actionResults.idle.ok, true)
  const failureEvent = readRunLogs({ dataDir, runId: created.runId }).at(-1)
  assert.equal(failureEvent.event, 'quality-first.actions.failed')
  assert.equal(failureEvent.data.failureCode, 'action_generation_error')
  assert.doesNotMatch(JSON.stringify(failureEvent), /\/Users\/|provider prompt|api[_-]?key/i)
})

for (const throws of [false, true]) test(`failed replacement preserves the accepted action and checkpoint (${throws ? 'provider error' : 'unusable result'})`, async t => {
  const dataDir = createDataDir()
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }))
  const created = createRun({ dataDir, input: { petName: 'Progressive Pet', backend: 'provider', generationTask: {
    mode: 'full-pet', pipeline: 'quality-first-v1', actions: [{ actionId: 'idle' }, { actionId: 'waving' }], questions: []
  } } })
  const oldAction = { ok: true, disposition: 'accepted', selectedCandidateId: 'old-waving' }
  const oldCheckpoint = { ok: true, actionId: 'waving', row: { frames: [] } }
  const checkpointFile = path.join(dataDir, 'runs', created.runId, 'full-pet-action-checkpoints.json')
  fs.writeFileSync(checkpointFile, JSON.stringify({ actions: { waving: oldCheckpoint } }))
  const oldRun = { ...created, status: 'imported', qualityFirst: { phase: 'ready_for_review', acceptedCanonical: {
    candidateId: 'canonical', sha256: 'a'.repeat(64)
  }, actionResults: { idle: { ok: true }, waving: oldAction }, package: { retained: true } } }
  writeRun({ dataDir, run: oldRun })
  const execute = () => runQualityFirstActionRepair({ dataDir, runId: created.runId, actionId: 'waving',
    profile: { hash: 'profile' }, plan: { hash: 'plan' }, runtime: {
      runAction: async ({ forceNewVideoBatch }) => {
        assert.equal(forceNewVideoBatch, true, 'replacement must request a new batch instead of reusing the accepted checkpoint')
        assert.deepEqual(JSON.parse(fs.readFileSync(checkpointFile)).actions.waving, oldCheckpoint)
        if (throws) throw Object.assign(new Error('Provider unavailable'), { code: 'video_provider_unavailable' })
        return { ok: false, actionId: 'waving', failureCode: 'video_decode_failed' }
      },
      persistActionResult: async () => assert.fail('failed replacement must not publish a rejected checkpoint'),
      finalizePackage: async () => assert.fail('unchanged accepted actions must retain the published package')
    } })
  if (throws) await assert.rejects(execute, /Provider unavailable/)
  else await execute()
  const after = readRun({ dataDir, runId: created.runId })
  assert.equal(after.status, 'imported')
  assert.deepEqual(after.qualityFirst.actionResults.waving, oldAction)
  assert.deepEqual(after.qualityFirst.package, oldRun.qualityFirst.package)
  assert.deepEqual(JSON.parse(fs.readFileSync(checkpointFile)).actions.waving, oldCheckpoint)
  assert.equal(after.qualityFirst.lastActionAttempt.actionId, 'waving')
  assert.equal(after.qualityFirst.lastActionAttempt.ok, false)
})

test('package failure during a replacement restores the previous action checkpoint and published package', async t => {
  const dataDir = createDataDir()
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }))
  const created = createRun({ dataDir, input: { petName: 'Packaged Pet', backend: 'provider', generationTask: {
    mode: 'full-pet', pipeline: 'quality-first-v1', actions: [{ actionId: 'idle' }, { actionId: 'waving' }], questions: []
  } } })
  const checkpointFile = path.join(dataDir, 'runs', created.runId, 'full-pet-action-checkpoints.json')
  const checkpointBytes = Buffer.from(JSON.stringify({ actions: { waving: { ok: true, actionId: 'waving', row: { frames: [] } } } }))
  fs.writeFileSync(checkpointFile, checkpointBytes)
  const accepted = { ok: true, selectedCandidateId: 'previous-waving' }
  const oldRun = { ...created, status: 'imported', qualityFirst: { phase: 'ready_for_review', acceptedCanonical: {
    candidateId: 'canonical', sha256: 'a'.repeat(64)
  }, actionResults: { idle: { ok: true }, waving: accepted }, package: { bundleSha256: 'b'.repeat(64) } } }
  writeRun({ dataDir, run: oldRun })
  await assert.rejects(runQualityFirstActionRepair({ dataDir, runId: created.runId, actionId: 'waving', profile: { hash: 'profile' },
    plan: { hash: 'plan' }, runtime: {
      runAction: async ({ forceNewVideoBatch }) => {
        assert.equal(forceNewVideoBatch, true)
        return { ok: true, selectedCandidateId: 'replacement-waving', candidates: [] }
      },
      persistActionResult: async () => {},
      finalizePackage: async () => { throw new Error('package serialization failed') }
    } }), /package serialization failed/)
  const after = readRun({ dataDir, runId: created.runId })
  assert.equal(after.status, 'imported')
  assert.deepEqual(after.qualityFirst.actionResults.waving, accepted)
  assert.deepEqual(after.qualityFirst.package, oldRun.qualityFirst.package)
  assert.equal(fs.readFileSync(checkpointFile).equals(checkpointBytes), true)
})

for (const retainedCandidateId of [undefined, 'video-01234567-1234-4567-89ab-0123456789ab-1']) test(`quality-first ${retainedCandidateId ? 'local video review' : 'action repair'} reruns only the requested action and preserves accepted identity`, async () => {
  const dataDir = createDataDir()
  const created = createRun({
    dataDir,
    input: { petName: 'Quality Pet', backend: 'provider', generationTask: { mode: 'full-pet', pipeline: 'quality-first-v1', actions: [{ actionId: 'idle', name: 'Idle', motionPrompt: 'idle', frameCount: 6, transparentBackground: true }], questions: [] } }
  })
  const canonical = { candidateId: 'canonical-1', eligible: true, sha256: 'a'.repeat(64), relativePath: `runs/${created.runId}/canonical.png` }
  writeRun({ dataDir, run: {
    ...created,
    status: 'ready_for_review',
    error: 'stale final package evaluation failure',
    taskStatus: 'confirmed',
    generationTask: { ...created.generationTask, pipeline: 'quality-first-v1' },
    qualityFirst: {
      phase: 'ready_for_review',
      acceptedCanonical: canonical,
      actionResults: { idle: { ok: true }, waving: { ok: false, failureCode: 'old-failure', failureCodes: ['visual-score-overall-below-minimum'], candidates: [
        { failureCodes: ['visual-defect-identity-drift'], qualityWarningCodes: ['visual-defect-cross-frame-inconsistent', 'style drift with unsafe spaces'] }
      ] } }
    }
  } })
  const profile = createHashBoundValue({ version: 1 })
  fs.writeFileSync(path.join(dataDir, 'runs', created.runId, 'character-scale-profile.json'), `${JSON.stringify(profile)}\n`)
  const paidCandidatePath = path.join(dataDir, 'runs', created.runId, 'candidates', 'waving', 'candidate-old', 'raw', 'sheet.png')
  const paidPromptPath = path.join(dataDir, 'runs', created.runId, 'prompts', 'quality-first', 'waving-candidate-old.txt')
  fs.mkdirSync(path.dirname(paidCandidatePath), { recursive: true })
  fs.mkdirSync(path.dirname(paidPromptPath), { recursive: true })
  fs.writeFileSync(paidCandidatePath, 'paid-provider-output')
  fs.writeFileSync(paidPromptPath, 'provider-neutral prompt')
  const calls = []
  const runtime = {
    runAction: async ({ actionId, canonical: actualCanonical, profile: actualProfile, retainedCandidateId: actualCandidateId, failureCodes, reasonDirectedRepair }) => {
      calls.push({ actionId, canonical: actualCanonical.candidateId, profile: actualProfile.hash, retainedCandidateId: actualCandidateId, failureCodes, reasonDirectedRepair })
      return { ok: true, actionId, selectedCandidateId: 'waving-new', candidates: [] }
    },
    persistActionResult: async () => {},
    finalizePackage: async () => ({
      spritesheetRelativePath: `runs/${created.runId}/quality-first/package/spritesheet.webp`,
      basicActions: { omittedActionIds: ['review'] },
      artifacts: {
        outputDir: path.join(dataDir, 'runs', created.runId, 'quality-first', 'package'),
        petJson: path.join(dataDir, 'runs', created.runId, 'quality-first', 'package', 'pet.json'),
        spritesheet: path.join(dataDir, 'runs', created.runId, 'quality-first', 'package', 'spritesheet.webp')
      }
    })
  }
  const result = await runQualityFirstActionRepair({
    dataDir,
    runId: created.runId,
    actionId: 'waving',
    retainedCandidateId,
    runtime,
    plan: { hash: 'plan' },
    profile
  })
  assert.deepEqual(calls, [{ actionId: 'waving', canonical: 'canonical-1', profile: profile.hash, retainedCandidateId, reasonDirectedRepair: retainedCandidateId === undefined, failureCodes: [
    'visual-score-overall-below-minimum', 'visual-defect-identity-drift', 'visual-defect-cross-frame-inconsistent'
  ] }])
  assert.equal(result.run.status, 'ready_for_review')
  assert.equal(result.run.error, '')
  assert.equal(result.run.qualityFirst.actionResults.waving.ok, true)
  assert.equal(result.run.qualityFirst.actionResults.idle.ok, true)
  assert.deepEqual(result.run.qualityFirst.omittedActionIds, ['review'])
  assert.equal(result.run.qualityFirst.package.spritesheetRelativePath.endsWith('spritesheet.webp'), true)
  assert.equal(result.run.artifacts.spritesheet.endsWith('spritesheet.webp'), true)
  assert.equal(Object.hasOwn(result.run.qualityFirst.package, 'artifacts'), false)
  assert.equal(fs.existsSync(path.join(dataDir, result.repair.evidenceArchive, 'candidates', 'waving', 'candidate-old', 'raw', 'sheet.png')), !retainedCandidateId)
  assert.equal(fs.existsSync(path.join(dataDir, result.repair.evidenceArchive, 'prompts', 'quality-first', 'waving-candidate-old.txt')), !retainedCandidateId)
  assert.equal(fs.existsSync(paidCandidatePath), true, 'local reviews keep the original source without recopying it')
  assert.deepEqual(readRunLogs({ dataDir, runId: created.runId }).map((entry) => entry.event), [
    'quality-first.action.repair-started',
    'quality-first.action.repaired'
  ])
})

for (const actionId of ['waving', 'running-right']) test(`rejected ${actionId} retry preserves the partial package without claiming repair`, async () => {
  const dataDir = createDataDir()
  const created = createRun({ dataDir, input: {
    petName: 'Rejected Retry Pet', backend: 'provider',
    generationTask: { mode: 'full-pet', pipeline: 'quality-first-v1', actions: [{ actionId }], questions: [] }
  } })
  const canonical = { candidateId: 'canonical-1', sha256: 'a'.repeat(64) }
  writeRun({ dataDir, run: {
    ...created, status: 'ready_for_review', currentStep: 'review',
    qualityFirst: {
      phase: 'ready_for_review', acceptedCanonical: canonical,
      actionResults: { idle: { ok: true }, 'running-left': { ok: true, selectedCandidateId: 'stale-mirror' } }
    }
  } })
  let finalizedResults
  const output = await runQualityFirstActionRepair({
    dataDir, runId: created.runId, actionId, profile: { hash: 'profile' }, plan: { hash: 'plan' },
    runtime: {
      runAction: async () => ({ ok: false, actionId, disposition: 'omitted', failureCode: 'action_quality_gate_failed', candidates: [] }),
      persistActionResult: async () => {},
      finalizePackage: async ({ actionResults }) => {
        finalizedResults = actionResults
        return { basicActions: { omittedActionIds: [actionId] }, artifacts: { outputDir: 'partial-package' } }
      }
    }
  })
  assert.equal(output.run.status, 'ready_for_review', 'the accepted idle package remains reviewable')
  assert.equal(output.run.qualityFirst.actionResults[actionId].ok, false)
  if (actionId === 'running-right') {
    assert.equal(finalizedResults['running-left'].ok, false, 'a rejected source cannot retain its old accepted mirror')
    assert.equal(finalizedResults['running-left'].selectedCandidateId, '')
    assert.equal(finalizedResults['running-left'].failureCode, 'source_action_rejected')
  } else {
    assert.equal(finalizedResults['running-left'].selectedCandidateId, 'stale-mirror', 'unrelated actions stay intact')
  }
  assert.match(output.run.backendStatus.message, new RegExp(`Action ${actionId}.*quality review`))
  assert.doesNotMatch(output.run.backendStatus.message, /repaired/i)
  const event = readRunLogs({ dataDir, runId: created.runId }).at(-1)
  assert.equal(event.event, 'quality-first.action.repair-rejected')
  assert.equal(event.level, 'warn')
  assert.equal(event.data.failureCode, 'action_quality_gate_failed')
})

for (const tampered of [false, true]) test(`rejected missing action retains an unchanged partial package only when its assets match (${tampered})`, async () => {
  const dataDir = createDataDir()
  const created = createRun({ dataDir, input: { petName: 'Unchanged Package', backend: 'provider', generationTask: { mode: 'full-pet', pipeline: 'quality-first-v1', actions: [{ actionId: 'review' }], questions: [] } } })
  const base = `runs/${created.runId}/quality-first/package`
  const sheetPath = path.join(dataDir, base, 'spritesheet.webp')
  const bundlePath = path.join(dataDir, base, 'pet.zip')
  fs.mkdirSync(path.dirname(sheetPath), { recursive: true })
  fs.writeFileSync(sheetPath, 'retained-sheet')
  fs.writeFileSync(bundlePath, 'retained-bundle')
  const hash = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
  const retainedPackage = {
    spritesheetRelativePath: `${base}/spritesheet.webp`, spritesheetSha256: hash(sheetPath),
    bundleRelativePath: `${base}/pet.zip`, bundleSha256: hash(bundlePath),
    basicActions: { availableActionIds: ['idle'], omittedActionIds: ['review'] },
    visualEvaluation: { gate: { ok: false, outcome: 'repair', failures: ['visual-score-actionDistinctness-below-minimum'] }, evidenceRelativePath: 'retained-negative-evidence.json' }
  }
  writeRun({ dataDir, run: { ...created, status: 'ready_for_review', qualityFirst: {
    acceptedCanonical: { candidateId: 'canonical-1', sha256: 'a'.repeat(64) },
    actionResults: { idle: { ok: true }, review: { ok: false } }, package: retainedPackage
  }, artifacts: { spritesheet: sheetPath, bundle: bundlePath } } })
  if (tampered) fs.writeFileSync(sheetPath, 'altered-sheet')
  let finalizations = 0
  const output = await runQualityFirstActionRepair({
    dataDir, runId: created.runId, actionId: 'review', profile: { hash: 'profile' }, plan: { hash: 'plan' },
    runtime: {
      runAction: async () => ({ ok: false, actionId: 'review', failureCode: 'action_quality_gate_failed', candidates: [] }),
      persistActionResult: async () => {},
      finalizePackage: async () => { finalizations += 1; return { basicActions: { omittedActionIds: ['review'] }, artifacts: {} } }
    }
  })
  assert.equal(finalizations, tampered ? 1 : 0)
  assert.equal(output.run.qualityFirst.actionResults.review.ok, false)
  if (!tampered) {
    assert.deepEqual(output.run.qualityFirst.package, retainedPackage)
    assert.equal(output.run.artifacts.bundle, bundlePath)
    assert.equal(output.run.qualityFirst.package.visualEvaluation.gate.ok, false)
  }
})

for (const actionId of ['idle', 'waving']) test(`quality-first ${actionId} retry publishes its active phase before Provider work`, async () => {
  const dataDir = createDataDir()
  const created = createRun({ dataDir, input: {
    petName: 'Retry Pet', backend: 'provider',
    generationTask: { mode: 'full-pet', pipeline: 'quality-first-v1', actions: [{ actionId }], questions: [] }
  } })
  const canonical = { candidateId: 'canonical-1', sha256: 'a'.repeat(64) }
  const previousFailure = { ok: false, failureCode: 'action_quality_gate_failed' }
  writeRun({ dataDir, run: {
    ...created, status: 'recovery-required', currentStep: 'recovery',
    qualityFirst: { phase: 'recovery-required', acceptedCanonical: canonical, actionResults: { [actionId]: previousFailure } }
  } })
  const runtime = {
    runAction: async () => {
      const active = readRun({ dataDir, runId: created.runId })
      assert.equal(active.status, 'generating')
      assert.equal(active.currentStep, actionId)
      assert.equal(active.qualityFirst.phase, actionId === 'idle' ? 'generating-idle' : 'generating-actions')
      const diagnostics = readCreatorWorkflowDiagnostics({ pluginDataDir: dataDir, runId: created.runId })
      assert.equal(diagnostics.progress.qualityFirst.phase, active.qualityFirst.phase)
      assert.notEqual(diagnostics.progress.phaseLabel, '资产恢复')
      assert.deepEqual(active.qualityFirst.actionResults[actionId], previousFailure)
      assert.deepEqual(active.qualityFirst.acceptedCanonical, canonical)
      throw new Error('Provider failure during retry')
    },
    persistActionResult: async () => {},
    finalizePackage: async () => ({ artifacts: {} })
  }
  await assert.rejects(runQualityFirstActionRepair({
    dataDir, runId: created.runId, actionId, runtime, plan: { hash: 'plan' }, profile: { hash: 'profile' }
  }), /Provider failure during retry/)
  const failed = readRun({ dataDir, runId: created.runId })
  assert.equal(failed.status, 'failed')
  assert.deepEqual(failed.qualityFirst.actionResults[actionId], previousFailure)
})

for (const processorVersion of [1, 2, 3, 4, 13]) test(`manual action selection reuses processor ${processorVersion} retained candidates without Provider generation`, async () => {
  const dataDir = createDataDir()
  const created = createRun({
    dataDir,
    input: { petName: 'Chosen Action Pet', backend: 'provider', generationTask: { mode: 'full-pet', pipeline: 'quality-first-v1', actions: [{ actionId: 'idle' }, { actionId: 'waving' }], questions: [] } }
  })
  const rawPath = path.join(dataDir, 'runs', created.runId, 'candidates', 'waving', 'candidate-2', 'raw', 'sheet.png')
  const candidateHash = writePngFixture(rawPath)
  const warnings = ['visual-defect-motion-unreadable']
  const canonical = { candidateId: 'canonical-1', sha256: 'a'.repeat(64) }
  const profile = createHashBoundValue({ version: 1 })
  const plan = createHashBoundValue({ version: 1, actions: [{ actionId: 'idle' }, { actionId: 'waving' }] })
  const record = writeCandidateRecord({
    dataDir,
    runId: created.runId,
    scope: 'action-waving',
    candidate: {
      candidateId: 'candidate-2',
      sha256: candidateHash,
      technicalEligible: true,
      recommended: false,
      technicalFailureCodes: [],
      qualityWarningCodes: warnings,
      bindings: { ...createCandidateBindings({ planHash: plan.hash, canonicalHash: canonical.sha256, profileHash: profile.hash }), processorVersion },
      artifacts: [{ role: 'raw-sheet', path: rawPath, sha256: candidateHash }],
      qa: { ok: true, failures: [] },
      gate: { ok: false, outcome: 'reject', failures: warnings }
    }
  })
  writeRun({ dataDir, run: {
    ...created,
    status: 'ready_for_review',
    currentStep: 'review',
    qualityFirst: {
      phase: 'ready_for_review',
      planHash: plan.hash,
      acceptedCanonical: canonical,
      scaleProfileHash: profile.hash,
      actionResults: {
        idle: { ok: true, actionId: 'idle', selectedCandidateId: 'idle-candidate' },
        waving: {
          ok: false,
          actionId: 'waving',
          failureCode: 'action_quality_gate_failed',
          candidates: [{
            candidateId: 'candidate-1',
            sha256: 'b'.repeat(64),
            technicalEligible: false,
            recommended: false,
            technicalFailureCodes: ['candidate-processing-failed']
          }, {
            candidateId: 'candidate-2',
            sha256: candidateHash,
            technicalEligible: true,
            recommended: false,
            qualityWarningCodes: warnings,
            candidateRecordRelativePath: record.relativePath
          }]
        }
      }
    }
  } })
  const calls = []
  const runtime = {
    actionProcessorVersion: 99,
    processorVersionForAction: (actionId) => { assert.equal(actionId, 'waving'); return processorVersion },
    runAction: async () => { throw new Error('manual selection must not call Provider generation') },
    materializeActionCandidate: async ({ actionId, candidate }) => {
      calls.push(['materialize', actionId, candidate.candidateId, candidate.selection.selectionAuthority])
      return {
        ok: true,
        actionId,
        disposition: 'accepted-by-human',
        selectedCandidateId: candidate.candidateId,
        selectedCandidate: candidate,
        candidates: [candidate]
      }
    },
    persistActionResult: async ({ actionId, result }) => calls.push(['persist', actionId, result.selectedCandidateId]),
    finalizePackage: async () => ({
      spritesheetRelativePath: `runs/${created.runId}/quality-first/package/spritesheet.webp`,
      artifacts: { outputDir: path.join(dataDir, 'runs', created.runId, 'quality-first', 'package') }
    })
  }

  const output = await acceptQualityFirstActionCandidate({
    dataDir,
    runId: created.runId,
    actionId: 'waving',
    candidateId: 'candidate-2',
    expectedHash: candidateHash,
    qualityOverride: true,
    acknowledgedWarningCodes: warnings,
    runtime,
    plan,
    profile,
    now: () => '2026-07-28T01:00:00.000Z'
  })

  assert.deepEqual(calls, [
    ['materialize', 'waving', 'candidate-2', 'human-override'],
    ['persist', 'waving', 'candidate-2']
  ])
  assert.equal(output.run.status, 'ready_for_review')
  assert.equal(output.run.qualityFirst.actionResults.waving.ok, true)
  assert.equal(output.run.qualityFirst.actionResults.waving.selectedCandidateId, 'candidate-2')
  assert.equal(output.run.qualityFirst.actionResults.waving.selection.selectionAuthority, 'human-override')
  assert.equal(output.run.qualityFirst.actionResults.waving.selection.qualityOverride, true)
  assert.equal(output.run.qualityFirst.actionResults.idle.ok, true)
  assert.deepEqual(output.run.qualityFirst.actionResults.waving.candidates.map((candidate) => candidate.candidateId), ['candidate-1', 'candidate-2'])
  assert.equal(output.run.qualityFirst.actionResults.waving.candidates[0].technicalEligible, false)
})

test('a real orchestrator action result round-trips through run.json into manual acceptance', async () => {
  const dataDir = createDataDir()
  const created = createRun({
    dataDir,
    input: { petName: 'Round Trip Pet', backend: 'provider', generationTask: { mode: 'full-pet', pipeline: 'quality-first-v1', actions: [{ actionId: 'idle' }, { actionId: 'waving' }], questions: [] } }
  })
  const canonical = { candidateId: 'canonical-1', sha256: 'a'.repeat(64), technicalEligible: true, recommended: true }
  const plan = createHashBoundValue({ version: 1, actions: [{ actionId: 'idle' }, { actionId: 'waving' }] })
  const profile = createHashBoundValue({ version: 1, maxBodyScaleCv: 0.08 })
  const candidateId = 'waving-candidate-2'
  const rawPath = path.join(dataDir, 'runs', created.runId, 'candidates', 'waving', candidateId, 'raw', 'sheet.png')
  const candidateHash = writePngFixture(rawPath)
  const record = writeCandidateRecord({
    dataDir,
    runId: created.runId,
    scope: 'action-waving',
    candidate: {
      candidateId,
      sha256: candidateHash,
      technicalEligible: true,
      recommended: true,
      technicalFailureCodes: [],
      qualityWarningCodes: [],
      bindings: createCandidateBindings({ planHash: plan.hash, canonicalHash: canonical.sha256, profileHash: profile.hash }),
      artifacts: [{ role: 'raw-sheet', path: rawPath, sha256: candidateHash }],
      qa: { ok: true, failures: [] },
      gate: { ok: true, outcome: 'pass', failures: [] }
    }
  })
  const generatedCandidate = {
    candidateId,
    sha256: candidateHash,
    technicalEligible: true,
    recommended: true,
    technicalFailureCodes: [],
    qualityWarningCodes: [],
    candidateRecordRelativePath: record.relativePath,
    qa: { ok: true, failures: [] },
    gate: { ok: true, outcome: 'pass', failures: [] }
  }
  const orchestrator = createQualityFirstFullPetOrchestrator({
    generateCanonicalCandidatePool: async () => ({ dispatchCount: 1, candidates: [canonical] }),
    runQualityFirstAction: async ({ actionId }) => actionId === 'idle'
      ? { ok: true, actionId, selectedCandidateId: 'idle-candidate', candidates: [] }
      : { ok: false, actionId, failureCode: 'action_candidate_diversity_insufficient', candidates: [generatedCandidate] },
    createCharacterScaleProfile: async () => profile,
    finalizePackage: async () => ({ artifacts: { outputDir: path.join(dataDir, 'runs', created.runId, 'quality-first', 'package') } })
  })
  const generatedRun = await orchestrator.start({
    run: { ...created, status: 'generating' },
    plan,
    actions: ['idle', 'waving']
  })
  writeRun({ dataDir, run: generatedRun })
  const calls = []

  const output = await acceptQualityFirstActionCandidate({
    dataDir,
    runId: created.runId,
    actionId: 'waving',
    candidateId,
    expectedHash: candidateHash,
    runtime: {
      materializeActionCandidate: async ({ candidate }) => {
        calls.push(['materialize', candidate.candidateId])
        return { ok: true, actionId: 'waving', selectedCandidateId: candidate.candidateId, selectedCandidate: candidate, candidates: [candidate] }
      },
      persistActionResult: async ({ actionId, result }) => calls.push(['persist', actionId, result.selectedCandidateId]),
      finalizePackage: async () => ({ artifacts: { outputDir: path.join(dataDir, 'runs', created.runId, 'quality-first', 'package') } })
    },
    plan,
    profile
  })

  assert.deepEqual(calls, [['materialize', candidateId], ['persist', 'waving', candidateId]])
  assert.equal(output.run.qualityFirst.actionResults.waving.ok, true)
  assert.equal(output.run.qualityFirst.actionResults.waving.selectedCandidateId, candidateId)
})

test('manual action selection reconstructs a legacy candidate only from a complete verified artifact set', async () => {
  const dataDir = createDataDir()
  const created = createRun({
    dataDir,
    input: { petName: 'Legacy Action Pet', backend: 'provider', generationTask: { mode: 'full-pet', pipeline: 'quality-first-v1', actions: [{ actionId: 'idle' }, { actionId: 'waving' }], questions: [] } }
  })
  const warnings = ['visual-score-overall-below-minimum']
  const canonical = { candidateId: 'canonical-1', sha256: 'a'.repeat(64) }
  const profile = createHashBoundValue({ version: 1 })
  const plan = createHashBoundValue({ version: 1, actions: [{ actionId: 'idle' }, { actionId: 'waving' }] })
  const legacy = writeLegacyActionCandidateRecord({
    dataDir,
    runId: created.runId,
    actionId: 'waving',
    candidateId: 'candidate-legacy',
    bindings: createCandidateBindings({ planHash: plan.hash, canonicalHash: canonical.sha256, profileHash: profile.hash })
  })
  writeRun({ dataDir, run: {
    ...created,
    status: 'ready_for_review',
    currentStep: 'review',
    qualityFirst: {
      phase: 'ready_for_review',
      planHash: plan.hash,
      acceptedCanonical: canonical,
      scaleProfileHash: profile.hash,
      actionResults: {
        idle: { ok: true, selectedCandidateId: 'idle-candidate' },
        waving: {
          ok: false,
          candidates: [{
            candidateId: 'candidate-legacy',
            sha256: legacy.rawHash,
            eligible: false,
            qualityWarningCodes: warnings,
            candidateRecordRelativePath: legacy.recordRelativePath
          }]
        }
      }
    }
  } })
  const calls = []
  const output = await acceptQualityFirstActionCandidate({
    dataDir,
    runId: created.runId,
    actionId: 'waving',
    candidateId: 'candidate-legacy',
    expectedHash: legacy.rawHash,
    qualityOverride: true,
    acknowledgedWarningCodes: warnings,
    runtime: {
      materializeActionCandidate: async ({ candidate }) => {
        calls.push(candidate.candidateId)
        return { ok: true, actionId: 'waving', selectedCandidateId: candidate.candidateId, selectedCandidate: candidate, candidates: [candidate] }
      },
      persistActionResult: async () => {},
      finalizePackage: async () => ({ artifacts: { outputDir: path.join(dataDir, 'runs', created.runId, 'quality-first', 'package') } })
    },
    plan,
    profile
  })

  assert.deepEqual(calls, ['candidate-legacy'])
  assert.equal(output.run.qualityFirst.actionResults.waving.selection.qualityOverride, true)
})

test('manual action selection never authorizes legacy eligible alone without processed artifacts', async () => {
  const dataDir = createDataDir()
  const created = createRun({
    dataDir,
    input: { petName: 'Incomplete Legacy Pet', backend: 'provider', generationTask: { mode: 'full-pet', pipeline: 'quality-first-v1', actions: [{ actionId: 'idle' }, { actionId: 'waving' }], questions: [] } }
  })
  const legacy = writeLegacyActionCandidateRecord({ dataDir, runId: created.runId, actionId: 'waving', candidateId: 'candidate-incomplete', complete: false, eligible: true })
  const profile = createHashBoundValue({ version: 1 })
  writeRun({ dataDir, run: {
    ...created,
    status: 'ready_for_review',
    qualityFirst: {
      phase: 'ready_for_review',
      acceptedCanonical: { candidateId: 'canonical-1', sha256: 'a'.repeat(64) },
      scaleProfileHash: profile.hash,
      actionResults: {
        idle: { ok: true },
        waving: { ok: false, candidates: [{ candidateId: 'candidate-incomplete', sha256: legacy.rawHash, eligible: true, candidateRecordRelativePath: legacy.recordRelativePath }] }
      }
    }
  } })

  await assert.rejects(() => acceptQualityFirstActionCandidate({
    dataDir,
    runId: created.runId,
    actionId: 'waving',
    candidateId: 'candidate-incomplete',
    expectedHash: legacy.rawHash,
    runtime: { materializeActionCandidate: async () => { throw new Error('must not materialize') }, persistActionResult: async () => {}, finalizePackage: async () => ({}) },
    plan: { hash: 'plan-hash', actions: [{ actionId: 'idle' }, { actionId: 'waving' }] },
    profile
  }), (error) => error?.code === 'candidate_technically_unusable')

  assert.equal(readRun({ dataDir, runId: created.runId }).status, 'ready_for_review')
})

test('manual action selection rejects a scale profile that does not match the run binding', async () => {
  const dataDir = createDataDir()
  const created = createRun({
    dataDir,
    input: { petName: 'Stale Profile Pet', backend: 'provider', generationTask: { mode: 'full-pet', pipeline: 'quality-first-v1', actions: [{ actionId: 'idle' }, { actionId: 'waving' }], questions: [] } }
  })
  const rawPath = path.join(dataDir, 'runs', created.runId, 'candidates', 'waving', 'candidate-2', 'raw', 'sheet.png')
  fs.mkdirSync(path.dirname(rawPath), { recursive: true })
  fs.writeFileSync(rawPath, 'stale-profile-candidate')
  const sha256 = crypto.createHash('sha256').update('stale-profile-candidate').digest('hex')
  const record = writeCandidateRecord({
    dataDir,
    runId: created.runId,
    scope: 'action-waving',
    candidate: { candidateId: 'candidate-2', sha256, technicalEligible: true, recommended: true, artifacts: [{ role: 'raw-sheet', path: rawPath, sha256 }] }
  })
  writeRun({ dataDir, run: {
    ...created,
    status: 'ready_for_review',
    qualityFirst: {
      phase: 'ready_for_review',
      acceptedCanonical: { candidateId: 'canonical-1', sha256: 'a'.repeat(64) },
      scaleProfileHash: 'p'.repeat(64),
      actionResults: { idle: { ok: true }, waving: { ok: false, candidates: [{ candidateId: 'candidate-2', sha256, technicalEligible: true, recommended: true, candidateRecordRelativePath: record.relativePath }] } }
    }
  } })

  await assert.rejects(() => acceptQualityFirstActionCandidate({
    dataDir,
    runId: created.runId,
    actionId: 'waving',
    candidateId: 'candidate-2',
    expectedHash: sha256,
    runtime: { materializeActionCandidate: async () => { throw new Error('must not materialize') }, persistActionResult: async () => {}, finalizePackage: async () => ({}) },
    profile: { version: 1, hash: 'q'.repeat(64) },
    plan: { hash: 'plan-hash', actions: [{ actionId: 'idle' }, { actionId: 'waving' }] }
  }), (error) => error?.code === 'candidate_binding_stale')
  assert.equal(readRun({ dataDir, runId: created.runId }).status, 'ready_for_review')
})

test('manual action selection rejects a corrupt scale profile before changing run state', async () => {
  const dataDir = createDataDir()
  const created = createRun({
    dataDir,
    input: { petName: 'Corrupt Profile Pet', backend: 'provider', generationTask: { mode: 'full-pet', pipeline: 'quality-first-v1', actions: [{ actionId: 'idle' }, { actionId: 'waving' }], questions: [] } }
  })
  const rawPath = path.join(dataDir, 'runs', created.runId, 'candidates', 'waving', 'candidate-2', 'raw', 'sheet.png')
  fs.mkdirSync(path.dirname(rawPath), { recursive: true })
  fs.writeFileSync(rawPath, 'corrupt-profile-candidate')
  const sha256 = crypto.createHash('sha256').update('corrupt-profile-candidate').digest('hex')
  const record = writeCandidateRecord({
    dataDir,
    runId: created.runId,
    scope: 'action-waving',
    candidate: { candidateId: 'candidate-2', sha256, technicalEligible: true, recommended: true, artifacts: [{ role: 'raw-sheet', path: rawPath, sha256 }] }
  })
  const validProfile = createHashBoundValue({ version: 1, maxBodyScaleCv: 0.08 })
  const corruptProfile = { ...validProfile, maxBodyScaleCv: 999 }
  writeRun({ dataDir, run: {
    ...created,
    status: 'ready_for_review',
    qualityFirst: {
      phase: 'ready_for_review',
      acceptedCanonical: { candidateId: 'canonical-1', sha256: 'a'.repeat(64) },
      scaleProfileHash: validProfile.hash,
      actionResults: { idle: { ok: true }, waving: { ok: false, candidates: [{ candidateId: 'candidate-2', sha256, technicalEligible: true, recommended: true, candidateRecordRelativePath: record.relativePath }] } }
    }
  } })

  await assert.rejects(() => acceptQualityFirstActionCandidate({
    dataDir,
    runId: created.runId,
    actionId: 'waving',
    candidateId: 'candidate-2',
    expectedHash: sha256,
    runtime: { materializeActionCandidate: async () => { throw new Error('must not materialize') }, persistActionResult: async () => {}, finalizePackage: async () => ({}) },
    profile: corruptProfile,
    plan: { hash: 'plan-hash', actions: [{ actionId: 'idle' }, { actionId: 'waving' }] }
  }), (error) => error?.code === 'candidate_binding_stale')

  const unchanged = readRun({ dataDir, runId: created.runId })
  assert.equal(unchanged.status, 'ready_for_review')
  assert.equal(Object.hasOwn(unchanged, 'generationLease'), false)
  assert.equal(unchanged.qualityFirst.actionResults.waving.selectedCandidateId, undefined)
})

test('manual action selection rejects an undecodable retained image before changing run state', async () => {
  const dataDir = createDataDir()
  const created = createRun({
    dataDir,
    input: { petName: 'Broken Action Image Pet', backend: 'provider', generationTask: { mode: 'full-pet', pipeline: 'quality-first-v1', actions: [{ actionId: 'idle' }, { actionId: 'waving' }], questions: [] } }
  })
  const rawPath = path.join(dataDir, 'runs', created.runId, 'candidates', 'waving', 'candidate-2', 'raw', 'sheet.png')
  const bytes = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('truncated')])
  fs.mkdirSync(path.dirname(rawPath), { recursive: true })
  fs.writeFileSync(rawPath, bytes)
  const sha256 = crypto.createHash('sha256').update(bytes).digest('hex')
  const canonical = { candidateId: 'canonical-1', sha256: 'a'.repeat(64) }
  const profile = createHashBoundValue({ version: 1 })
  const plan = createHashBoundValue({ version: 1, actions: [{ actionId: 'idle' }, { actionId: 'waving' }] })
  const record = writeCandidateRecord({
    dataDir,
    runId: created.runId,
    scope: 'action-waving',
    candidate: {
      candidateId: 'candidate-2',
      sha256,
      technicalEligible: true,
      recommended: true,
      bindings: createCandidateBindings({ planHash: plan.hash, canonicalHash: canonical.sha256, profileHash: profile.hash }),
      artifacts: [{ role: 'raw-sheet', path: rawPath, sha256 }]
    }
  })
  writeRun({ dataDir, run: {
    ...created,
    status: 'ready_for_review',
    qualityFirst: {
      phase: 'ready_for_review',
      planHash: plan.hash,
      acceptedCanonical: canonical,
      scaleProfileHash: profile.hash,
      actionResults: { idle: { ok: true }, waving: { ok: false, candidates: [{ candidateId: 'candidate-2', sha256, technicalEligible: true, recommended: true, candidateRecordRelativePath: record.relativePath }] } }
    }
  } })

  await assert.rejects(() => acceptQualityFirstActionCandidate({
    dataDir,
    runId: created.runId,
    actionId: 'waving',
    candidateId: 'candidate-2',
    expectedHash: sha256,
    runtime: { materializeActionCandidate: async () => { throw new Error('must not materialize') }, persistActionResult: async () => {}, finalizePackage: async () => ({}) },
    profile,
    plan
  }), (error) => error?.code === 'candidate_decode_failed')
  assert.equal(readRun({ dataDir, runId: created.runId }).status, 'ready_for_review')
})

test('manual action selection rejects a sprite plan that does not match the run binding', async () => {
  const dataDir = createDataDir()
  const created = createRun({
    dataDir,
    input: { petName: 'Stale Plan Pet', backend: 'provider', generationTask: { mode: 'full-pet', pipeline: 'quality-first-v1', actions: [{ actionId: 'idle' }, { actionId: 'waving' }], questions: [] } }
  })
  const rawPath = path.join(dataDir, 'runs', created.runId, 'candidates', 'waving', 'candidate-2', 'raw', 'sheet.png')
  fs.mkdirSync(path.dirname(rawPath), { recursive: true })
  fs.writeFileSync(rawPath, 'stale-plan-candidate')
  const sha256 = crypto.createHash('sha256').update('stale-plan-candidate').digest('hex')
  const record = writeCandidateRecord({
    dataDir,
    runId: created.runId,
    scope: 'action-waving',
    candidate: { candidateId: 'candidate-2', sha256, technicalEligible: true, recommended: true, artifacts: [{ role: 'raw-sheet', path: rawPath, sha256 }] }
  })
  const profile = createHashBoundValue({ version: 1, maxBodyScaleCv: 0.08 })
  const currentPlan = createHashBoundValue({ version: 1, actions: ['idle', 'waving'] })
  const stalePlan = createHashBoundValue({ version: 1, actions: ['idle', 'jumping'] })
  writeRun({ dataDir, run: {
    ...created,
    status: 'ready_for_review',
    qualityFirst: {
      phase: 'ready_for_review',
      planHash: currentPlan.hash,
      acceptedCanonical: { candidateId: 'canonical-1', sha256: 'b'.repeat(64) },
      scaleProfileHash: profile.hash,
      actionResults: { idle: { ok: true }, waving: { ok: false, candidates: [{ candidateId: 'candidate-2', sha256, technicalEligible: true, recommended: true, candidateRecordRelativePath: record.relativePath }] } }
    }
  } })

  await assert.rejects(() => acceptQualityFirstActionCandidate({
    dataDir,
    runId: created.runId,
    actionId: 'waving',
    candidateId: 'candidate-2',
    expectedHash: sha256,
    runtime: { materializeActionCandidate: async () => { throw new Error('must not materialize') }, persistActionResult: async () => {}, finalizePackage: async () => ({}) },
    profile,
    plan: { ...stalePlan, actions: [{ actionId: 'idle' }, { actionId: 'waving' }] }
  }), (error) => error?.code === 'candidate_binding_stale')
  assert.equal(readRun({ dataDir, runId: created.runId }).status, 'ready_for_review')
})

test('manual action selection preserves the exact human choice when checkpoint rebuild fails', async () => {
  const dataDir = createDataDir()
  const created = createRun({
    dataDir,
    input: { petName: 'Durable Choice Pet', backend: 'provider', generationTask: { mode: 'full-pet', pipeline: 'quality-first-v1', actions: [{ actionId: 'idle' }, { actionId: 'waving' }], questions: [] } }
  })
  const rawPath = path.join(dataDir, 'runs', created.runId, 'candidates', 'waving', 'candidate-2', 'raw', 'sheet.png')
  const sha256 = writePngFixture(rawPath)
  const warnings = ['visual-score-overall-below-minimum']
  const canonical = { candidateId: 'canonical-1', sha256: 'a'.repeat(64) }
  const profile = createHashBoundValue({ version: 1 })
  const plan = createHashBoundValue({ version: 1, actions: [{ actionId: 'idle' }, { actionId: 'waving' }] })
  const record = writeCandidateRecord({
    dataDir,
    runId: created.runId,
    scope: 'action-waving',
    candidate: {
      candidateId: 'candidate-2',
      sha256,
      technicalEligible: true,
      recommended: false,
      qualityWarningCodes: warnings,
      bindings: createCandidateBindings({ planHash: plan.hash, canonicalHash: canonical.sha256, profileHash: profile.hash }),
      artifacts: [{ role: 'raw-sheet', path: rawPath, sha256 }]
    }
  })
  const candidateView = { candidateId: 'candidate-2', sha256, technicalEligible: true, recommended: false, qualityWarningCodes: warnings, candidateRecordRelativePath: record.relativePath }
  writeRun({ dataDir, run: {
    ...created,
    status: 'ready_for_review',
    qualityFirst: {
      phase: 'ready_for_review',
      planHash: plan.hash,
      acceptedCanonical: canonical,
      scaleProfileHash: profile.hash,
      actionResults: { idle: { ok: true }, waving: { ok: false, candidates: [candidateView] } }
    }
  } })

  await assert.rejects(() => acceptQualityFirstActionCandidate({
    dataDir,
    runId: created.runId,
    actionId: 'waving',
    candidateId: 'candidate-2',
    expectedHash: sha256,
    qualityOverride: true,
    acknowledgedWarningCodes: warnings,
    runtime: {
      materializeActionCandidate: async () => { throw Object.assign(new Error('local rebuild failed'), { code: 'override_checkpoint_rebuild_failed' }) },
      persistActionResult: async () => {},
      finalizePackage: async () => ({})
    },
    plan,
    profile,
    now: () => '2026-07-28T04:00:00.000Z'
  }), /local rebuild failed/)

  const failed = readRun({ dataDir, runId: created.runId })
  assert.equal(failed.status, 'recovery-required')
  assert.equal(failed.qualityFirst.actionResults.waving.selectedCandidateId, 'candidate-2')
  assert.equal(failed.qualityFirst.actionResults.waving.selection.selectionAuthority, 'human-override')
  assert.equal(failed.qualityFirst.actionResults.waving.candidates[0].selection.sha256, sha256)
})

for (const [actionId, failureStage] of [['waving', 'package'], ['idle', 'package'], ['running-right', 'mirror'], ['running-right', 'package']]) {
  test(`manual ${actionId} selection retains published progress after ${failureStage} fails`, async () => {
    const { writeActionCheckpoint, readActionCheckpoints } = require('../../examples/plugins/creator-studio/lib/full-pet-action-checkpoints')
    const dataDir = createDataDir()
    const actions = [...new Set(['idle', actionId])].map(actionId => ({ actionId }))
    const created = createRun({ dataDir, input: { petName: 'Published Choice', backend: 'provider',
      generationTask: { mode: 'full-pet', pipeline: 'quality-first-v1', actions, questions: [] } } })
    const candidateId = 'chosen-candidate'
    const rawPath = path.join(dataDir, 'runs', created.runId, 'candidates', actionId, candidateId, 'raw.png')
    const sha256 = writePngFixture(rawPath)
    const canonical = { candidateId: 'canonical', sha256: 'a'.repeat(64) }
    const profile = createHashBoundValue({ version: 1 })
    const rebuiltProfile = createHashBoundValue({ version: 2 })
    const plan = createHashBoundValue({ version: 1, actions })
    const record = writeCandidateRecord({ dataDir, runId: created.runId, scope: `action-${actionId}`, candidate: {
      candidateId, sha256, technicalEligible: true, recommended: true,
      bindings: createCandidateBindings({ planHash: plan.hash, canonicalHash: canonical.sha256, profileHash: actionId === 'idle' ? '' : profile.hash }),
      artifacts: [{ role: 'raw-sheet', path: rawPath, sha256 }]
    } })
    writeRun({ dataDir, run: { ...created, status: 'ready_for_review',
      artifacts: { bundle: '/old/package.zip', spritesheet: '/old/sheet.webp', generatedImage: { keep: true } },
      qualityFirst: { phase: 'ready_for_review', planHash: plan.hash, acceptedCanonical: canonical, scaleProfileHash: profile.hash,
        package: { bundleRelativePath: 'old.zip' }, actionResults: {
          idle: { ok: true }, 'running-left': { ok: true, selectedCandidateId: 'old-mirror' },
          [actionId]: { ok: false, candidates: [{ candidateId, sha256, technicalEligible: true, recommended: true, candidateRecordRelativePath: record.relativePath }] }
        } }
    } })
    const failure = Object.assign(new Error(`${failureStage} unavailable`), { code: 'local_dependency_failure' })
    const assertPublished = (mirrorPublished = false) => {
      const stored = readRun({ dataDir, runId: created.runId })
      assert.equal(stored.qualityFirst.actionResults[actionId].ok, true)
      assert.equal(stored.qualityFirst.actionResults[actionId].selectedCandidateId, candidateId)
      assert.equal(stored.qualityFirst.actionResults[actionId].selection.selectionAuthority, 'human-override')
      assert.equal(stored.qualityFirst.scaleProfileHash, actionId === 'idle' ? rebuiltProfile.hash : profile.hash)
      assert.equal(readActionCheckpoints({ dataDir, runId: created.runId }).actions[actionId].ok, true)
      assert.equal(stored.qualityFirst.package, undefined)
      assert.equal(stored.artifacts.bundle, undefined)
      assert.equal(stored.artifacts.spritesheet, undefined)
      assert.deepEqual(stored.artifacts.generatedImage, { keep: true })
      assert.equal(stored.qualityFirst.omittedActionIds.includes(actionId), false)
      if (actionId === 'running-right') assert.equal(stored.qualityFirst.actionResults['running-left']?.ok === true, mirrorPublished)
      return stored
    }
    await assert.rejects(acceptQualityFirstActionCandidate({ dataDir, runId: created.runId, actionId, candidateId, expectedHash: sha256, plan, profile,
      runtime: {
        materializeActionCandidate: async ({ candidate }) => ({ ok: true, actionId, selectedCandidateId: candidateId, selectedCandidate: candidate, candidates: [candidate] }),
        createCharacterScaleProfile: async () => rebuiltProfile,
        persistScaleProfile: async () => {},
        persistActionResult: async ({ actionId: publishedAction, result }) => writeActionCheckpoint({ dataDir, runId: created.runId,
          result: { actionId: publishedAction, ok: result.ok, row: { frames: [{ path: rawPath, frameIndex: 0 }] } } }),
        mirrorRunningLeft: async () => {
          assertPublished()
          if (failureStage === 'mirror') throw failure
          return { ok: true, actionId: 'running-left', selectedCandidateId: 'new-mirror', candidates: [] }
        },
        finalizePackage: async () => { assertPublished(actionId === 'running-right'); throw failure }
      }
    }), actual => actual === failure)
    const stored = assertPublished(actionId === 'running-right' && failureStage === 'package')
    assert.equal(stored.status, 'recovery-required')
    assert.equal(stored.qualityFirst.failureCode, failure.code)
    assert.equal(Object.hasOwn(stored, 'generationLease'), false)
  })
}

for (const scenario of [
  { actionId: 'idle', expectedActionIds: ['idle', 'running-left', 'running-right', 'waving'], expectedCheckpointActionIds: [] },
  { actionId: 'running-right', expectedActionIds: ['idle', 'running-right', 'waving'], expectedCheckpointActionIds: ['idle', 'waving'] }
]) {
  test(`failed ${scenario.actionId} selection removes run-state checkpoints bound to the replaced candidate`, async () => {
    const dataDir = createDataDir()
    const created = createRun({
      dataDir,
      input: { petName: 'Dependency Pet', backend: 'provider', generationTask: { mode: 'full-pet', pipeline: 'quality-first-v1', actions: [{ actionId: 'idle' }, { actionId: 'running-right' }, { actionId: 'waving' }], questions: [] } }
    })
    const candidateId = 'candidate-replacement'
    const rawPath = path.join(dataDir, 'runs', created.runId, 'candidates', scenario.actionId, candidateId, 'raw', 'sheet.png')
    const sha256 = writePngFixture(rawPath)
    const canonical = { candidateId: 'canonical-1', sha256: 'a'.repeat(64) }
    const profile = createHashBoundValue({ version: 1 })
    const plan = createHashBoundValue({ version: 1, actions: [{ actionId: 'idle' }, { actionId: 'running-right' }, { actionId: 'waving' }] })
    const record = writeCandidateRecord({
      dataDir,
      runId: created.runId,
      scope: `action-${scenario.actionId}`,
      candidate: {
        candidateId,
        sha256,
        technicalEligible: true,
        recommended: true,
        bindings: createCandidateBindings({ planHash: plan.hash, canonicalHash: canonical.sha256, profileHash: scenario.actionId === 'idle' ? '' : profile.hash }),
        artifacts: [{ role: 'raw-sheet', path: rawPath, sha256 }]
      }
    })
    const candidateView = { candidateId, sha256, technicalEligible: true, recommended: true, candidateRecordRelativePath: record.relativePath }
    const oldSelection = { candidateId: 'old-candidate', sha256: 'd'.repeat(64), selectionAuthority: 'human-override', qualityOverride: false, acknowledgedWarningCodes: [] }
    writeRun({ dataDir, run: {
      ...created,
      status: 'ready_for_review',
      artifacts: { generatedImage: { evidence: 'keep' }, outputDir: '/old/package', bundle: '/old/package.zip', spritesheet: '/old/spritesheet.webp' },
      qualityFirst: {
        phase: 'ready_for_review',
        planHash: plan.hash,
        acceptedCanonical: canonical,
        scaleProfileHash: profile.hash,
        package: { bundleRelativePath: `runs/${created.runId}/quality-first/package/old.zip` },
        actionResults: {
          idle: scenario.actionId === 'idle' ? { ok: true, candidates: [candidateView] } : { ok: true },
          'running-right': scenario.actionId === 'running-right'
            ? { ok: true, candidates: [candidateView] }
            : { ok: true, selectedCandidateId: 'old-running', selection: oldSelection, candidates: [{ candidateId: 'old-running', selection: oldSelection, evidence: 'paid-running' }] },
          'running-left': { ok: true, mirroredFrom: 'running-right', evidence: 'derived-running' },
          waving: { ok: true, selectedCandidateId: 'old-waving', selection: oldSelection, candidates: [{ candidateId: 'old-waving', selection: oldSelection, evidence: 'paid-waving' }] }
        }
      }
    } })
    fs.writeFileSync(path.join(dataDir, 'runs', created.runId, 'full-pet-action-checkpoints.json'), `${JSON.stringify({
      version: 1,
      runId: created.runId,
      actions: {
        idle: { actionId: 'idle', ok: true },
        'running-right': { actionId: 'running-right', ok: true },
        'running-left': { actionId: 'running-left', ok: true },
        waving: { actionId: 'waving', ok: true }
      },
      invalidations: []
    }, null, 2)}\n`)

    await assert.rejects(() => acceptQualityFirstActionCandidate({
      dataDir,
      runId: created.runId,
      actionId: scenario.actionId,
      candidateId,
      expectedHash: sha256,
      runtime: {
        materializeActionCandidate: async () => { throw Object.assign(new Error('rebuild failed'), { code: 'override_checkpoint_rebuild_failed' }) },
        persistActionResult: async () => {},
        finalizePackage: async () => ({})
      },
      plan,
      profile: scenario.actionId === 'idle' ? null : profile
    }), /rebuild failed/)

    const failed = readRun({ dataDir, runId: created.runId })
    assert.deepEqual(Object.keys(failed.qualityFirst.actionResults).sort(), scenario.expectedActionIds.slice().sort())
    const checkpoints = JSON.parse(fs.readFileSync(path.join(dataDir, 'runs', created.runId, 'full-pet-action-checkpoints.json'), 'utf8'))
    assert.deepEqual(Object.keys(checkpoints.actions).sort(), scenario.expectedCheckpointActionIds.slice().sort())
    assert.equal(failed.qualityFirst.scaleProfileHash, scenario.actionId === 'idle' ? '' : profile.hash)
    if (scenario.actionId === 'idle') {
      for (const actionId of ['running-right', 'running-left', 'waving']) {
        assert.equal(failed.qualityFirst.actionResults[actionId].ok, false)
        assert.equal(failed.qualityFirst.actionResults[actionId].disposition, 'invalidated')
        assert.equal(failed.qualityFirst.actionResults[actionId].failureCode, 'candidate-binding-stale')
        assert.equal(failed.qualityFirst.actionResults[actionId].selectedCandidateId, '')
        assert.equal(failed.qualityFirst.actionResults[actionId].selection, undefined)
      }
      assert.equal(failed.qualityFirst.actionResults.waving.candidates[0].evidence, 'paid-waving')
      assert.equal(failed.qualityFirst.actionResults.waving.candidates[0].selection, null)
      assert.equal(failed.qualityFirst.package, undefined)
      assert.equal(failed.artifacts.bundle, undefined)
      assert.deepEqual(failed.artifacts.generatedImage, { evidence: 'keep' })
    }
  })
}

test('manual idle selection rebuilds the scale profile and preserves old-profile action evidence as stale', async () => {
  const dataDir = createDataDir()
  const created = createRun({
    dataDir,
    input: { petName: 'New Idle Pet', backend: 'provider', generationTask: { mode: 'full-pet', pipeline: 'quality-first-v1', actions: [{ actionId: 'idle' }, { actionId: 'waving' }], questions: [] } }
  })
  const rawPath = path.join(dataDir, 'runs', created.runId, 'candidates', 'idle', 'candidate-2', 'raw', 'sheet.png')
  const candidateHash = writePngFixture(rawPath)
  const warnings = ['visual-score-overall-below-minimum']
  const canonical = { candidateId: 'canonical-1', sha256: 'a'.repeat(64) }
  const plan = createHashBoundValue({ version: 1, actions: [{ actionId: 'idle' }, { actionId: 'waving' }] })
  const record = writeCandidateRecord({
    dataDir,
    runId: created.runId,
    scope: 'action-idle',
    candidate: {
      candidateId: 'candidate-2',
      sha256: candidateHash,
      technicalEligible: true,
      recommended: false,
      qualityWarningCodes: warnings,
      bindings: createCandidateBindings({ planHash: plan.hash, canonicalHash: canonical.sha256, profileHash: '' }),
      artifacts: [{ role: 'raw-sheet', path: rawPath, sha256: candidateHash }]
    }
  })
  const oldSelection = { candidateId: 'old-waving', sha256: 'd'.repeat(64), selectionAuthority: 'human-override', qualityOverride: false, acknowledgedWarningCodes: [] }
  writeRun({ dataDir, run: {
    ...created,
    status: 'recovery-required',
    currentStep: 'recovery',
    artifacts: { generatedImage: { evidence: 'keep' }, outputDir: '/old/package', bundle: '/old/package.zip', spritesheet: '/old/spritesheet.webp' },
    qualityFirst: {
      phase: 'recovery-required',
      planHash: plan.hash,
      acceptedCanonical: canonical,
      scaleProfileHash: 'o'.repeat(64),
      package: { bundleRelativePath: `runs/${created.runId}/quality-first/package/old.zip` },
      actionResults: {
        idle: { ok: false, candidates: [{ candidateId: 'candidate-2', sha256: candidateHash, technicalEligible: true, recommended: false, qualityWarningCodes: warnings, candidateRecordRelativePath: record.relativePath }] },
        waving: {
          ok: true,
          selectedCandidateId: 'old-waving',
          selection: oldSelection,
          candidates: [{ candidateId: 'old-waving', evidence: 'paid-waving', selection: oldSelection }]
        }
      }
    }
  } })
  const rebuiltProfile = { version: 1, hash: 'n'.repeat(64) }
  const calls = []
  const runtime = {
    materializeActionCandidate: async ({ candidate }) => ({ ok: true, actionId: 'idle', selectedCandidateId: candidate.candidateId, selectedCandidate: candidate, candidates: [candidate] }),
    createCharacterScaleProfile: async ({ idle }) => {
      calls.push(['create-profile', idle.selectedCandidateId])
      return rebuiltProfile
    },
    persistScaleProfile: async ({ profile }) => calls.push(['persist-profile', profile.hash]),
    persistActionResult: async ({ actionId, profile }) => calls.push(['persist-action', actionId, profile.hash]),
    finalizePackage: async ({ profile, actionResults }) => {
      calls.push(['package', profile.hash, Object.keys(actionResults).sort().join(','), actionResults.waving?.ok, actionResults.waving?.failureCode])
      return { artifacts: { outputDir: path.join(dataDir, 'runs', created.runId, 'quality-first', 'package') } }
    }
  }

  const output = await acceptQualityFirstActionCandidate({
    dataDir,
    runId: created.runId,
    actionId: 'idle',
    candidateId: 'candidate-2',
    expectedHash: candidateHash,
    qualityOverride: true,
    acknowledgedWarningCodes: warnings,
    runtime,
    plan,
    profile: null,
    now: () => '2026-07-28T02:00:00.000Z'
  })

  assert.deepEqual(calls, [
    ['create-profile', 'candidate-2'],
    ['persist-profile', rebuiltProfile.hash],
    ['persist-action', 'idle', rebuiltProfile.hash],
    ['package', rebuiltProfile.hash, 'idle,waving', false, 'candidate-binding-stale']
  ])
  assert.equal(output.run.qualityFirst.scaleProfileHash, rebuiltProfile.hash)
  assert.deepEqual(Object.keys(output.run.qualityFirst.actionResults), ['waving', 'idle'])
  assert.equal(output.run.qualityFirst.actionResults.waving.ok, false)
  assert.equal(output.run.qualityFirst.actionResults.waving.disposition, 'invalidated')
  assert.equal(output.run.qualityFirst.actionResults.waving.failureCode, 'candidate-binding-stale')
  assert.equal(output.run.qualityFirst.actionResults.waving.selectedCandidateId, '')
  assert.equal(output.run.qualityFirst.actionResults.waving.selection, undefined)
  assert.equal(output.run.qualityFirst.actionResults.waving.candidates[0].evidence, 'paid-waving')
  assert.equal(output.run.qualityFirst.actionResults.waving.candidates[0].selection, null)
  assert.equal(output.run.qualityFirst.package.bundleRelativePath, undefined)
  assert.equal(output.run.artifacts.bundle, undefined)
  assert.deepEqual(output.run.artifacts.generatedImage, { evidence: 'keep' })
})

test('manual running-right selection rebuilds the derived running-left action', async () => {
  const dataDir = createDataDir()
  const created = createRun({
    dataDir,
    input: { petName: 'Direction Pet', backend: 'provider', generationTask: { mode: 'full-pet', pipeline: 'quality-first-v1', actions: [{ actionId: 'idle' }, { actionId: 'running-right' }], questions: [] } }
  })
  const rawPath = path.join(dataDir, 'runs', created.runId, 'candidates', 'running-right', 'candidate-2', 'raw', 'sheet.png')
  const candidateHash = writePngFixture(rawPath)
  const warnings = ['visual-defect-motion-unreadable']
  const canonical = { candidateId: 'canonical-1', sha256: 'a'.repeat(64) }
  const profile = createHashBoundValue({ version: 1 })
  const plan = createHashBoundValue({ version: 1, actions: [{ actionId: 'idle' }, { actionId: 'running-right' }] })
  const record = writeCandidateRecord({
    dataDir,
    runId: created.runId,
    scope: 'action-running-right',
    candidate: {
      candidateId: 'candidate-2',
      sha256: candidateHash,
      technicalEligible: true,
      recommended: false,
      qualityWarningCodes: warnings,
      bindings: createCandidateBindings({ planHash: plan.hash, canonicalHash: canonical.sha256, profileHash: profile.hash }),
      artifacts: [{ role: 'raw-sheet', path: rawPath, sha256: candidateHash }]
    }
  })
  writeRun({ dataDir, run: {
    ...created,
    status: 'ready_for_review',
    currentStep: 'review',
    qualityFirst: {
      phase: 'ready_for_review',
      planHash: plan.hash,
      acceptedCanonical: canonical,
      scaleProfileHash: profile.hash,
      actionResults: {
        idle: { ok: true, selectedCandidateId: 'idle-candidate' },
        'running-right': { ok: false, candidates: [{ candidateId: 'candidate-2', sha256: candidateHash, technicalEligible: true, recommended: false, qualityWarningCodes: warnings, candidateRecordRelativePath: record.relativePath }] },
        'running-left': { ok: true, selectedCandidateId: 'old-mirror' }
      }
    }
  } })
  const calls = []
  const runtime = {
    materializeActionCandidate: async ({ candidate }) => ({ ok: true, actionId: 'running-right', selectedCandidateId: candidate.candidateId, selectedCandidate: candidate, candidates: [candidate] }),
    mirrorRunningLeft: async ({ source }) => {
      calls.push(['mirror', source.selectedCandidateId])
      return { ok: true, actionId: 'running-left', selectedCandidateId: 'candidate-2-mirror', selectedCandidate: { candidateId: 'candidate-2-mirror' }, candidates: [] }
    },
    persistActionResult: async ({ actionId }) => calls.push(['persist', actionId]),
    finalizePackage: async () => ({ artifacts: { outputDir: path.join(dataDir, 'runs', created.runId, 'quality-first', 'package') } })
  }

  const output = await acceptQualityFirstActionCandidate({
    dataDir,
    runId: created.runId,
    actionId: 'running-right',
    candidateId: 'candidate-2',
    expectedHash: candidateHash,
    qualityOverride: true,
    acknowledgedWarningCodes: warnings,
    runtime,
    plan,
    profile,
    now: () => '2026-07-28T03:00:00.000Z'
  })

  assert.deepEqual(calls, [
    ['persist', 'running-right'],
    ['mirror', 'candidate-2'],
    ['persist', 'running-left']
  ])
  assert.equal(output.run.qualityFirst.actionResults['running-right'].selectedCandidateId, 'candidate-2')
  assert.equal(output.run.qualityFirst.actionResults['running-left'].selectedCandidateId, 'candidate-2-mirror')
})

test('quality-first idle recovery can rebuild the missing scale profile from a retained passing candidate', async () => {
  const dataDir = createDataDir()
  const created = createRun({
    dataDir,
    input: { petName: 'Recovered Pet', backend: 'provider', generationTask: { mode: 'full-pet', pipeline: 'quality-first-v1', actions: [{ actionId: 'idle', name: 'Idle', frameCount: 6 }], questions: [] } }
  })
  const canonical = { candidateId: 'canonical-1', eligible: true, sha256: 'a'.repeat(64), relativePath: `runs/${created.runId}/canonical.png` }
  writeRun({ dataDir, run: {
    ...created,
    status: 'recovery-required',
    taskStatus: 'confirmed',
    generationTask: { ...created.generationTask, pipeline: 'quality-first-v1' },
    qualityFirst: {
      phase: 'recovery-required',
      acceptedCanonical: canonical,
      actionResults: { idle: { ok: false, failureCode: 'action_candidate_diversity_insufficient' } }
    }
  } })
  const calls = []
  const rebuiltProfile = { version: 1, hash: 'p'.repeat(64) }
  const runtime = {
    runAction: async ({ actionId, profile }) => {
      calls.push(['run', actionId, profile])
      return { ok: true, actionId, selectedCandidateId: 'candidate-1', selectedCandidate: { processed: { metrics: { frames: [] } } }, candidates: [] }
    },
    createCharacterScaleProfile: async ({ canonical: actualCanonical, idle }) => {
      calls.push(['create-profile', actualCanonical.candidateId, idle.selectedCandidateId])
      return rebuiltProfile
    },
    persistScaleProfile: async ({ profile }) => calls.push(['persist-profile', profile.hash]),
    persistActionResult: async ({ profile }) => calls.push(['persist-action', profile.hash]),
    orchestrator: { continueWithCanonicalIdentity: async () => assert.fail('idle recovery must not schedule a second generation') },
    finalizePackage: async ({ actionResults, profile }) => {
      calls.push(['publish-default', Object.keys(actionResults).join(','), profile.hash])
      return { basicActions: { availableActionIds: ['idle'], omittedActionIds: ['waving'] }, artifacts: { outputDir: 'default-idle' } }
    }
  }

  const result = await runQualityFirstActionRepair({
    dataDir,
    runId: created.runId,
    actionId: 'idle',
    runtime,
    plan: { hash: 'plan', actions: [{ actionId: 'idle' }, { actionId: 'waving' }] },
    profile: null
  })

  assert.equal(result.run.status, 'ready_for_review')
  assert.deepEqual(calls, [
    ['run', 'idle', null],
    ['create-profile', 'canonical-1', 'candidate-1'],
    ['persist-profile', rebuiltProfile.hash],
    ['persist-action', rebuiltProfile.hash],
    ['publish-default', 'idle', rebuiltProfile.hash]
  ])
  assert.equal(result.run.qualityFirst.actionResults.waving, undefined)
})

test('quality-first idle retry uses its evaluator allowance for final package QA after resuming generation', async () => {
  const dataDir = createDataDir()
  const plan = { hash: 'plan', actions: [{ actionId: 'idle' }, { actionId: 'waving' }] }
  const created = createRun({
    dataDir,
    input: { petName: 'Idle Retry Pet', backend: 'provider', generationTask: { mode: 'full-pet', pipeline: 'quality-first-v1', actions: plan.actions, questions: [] } }
  })
  const canonical = { candidateId: 'canonical-1', sha256: 'a'.repeat(64) }
  writeRun({ dataDir, run: {
    ...created,
    status: 'recovery-required',
    qualityFirst: { phase: 'recovery-required', acceptedCanonical: canonical, actionResults: { idle: { ok: false } } }
  } })
  const retry = { runId: created.runId, actionId: 'idle', retryId: 'retry-idle' }
  let ledger = createBudgetLedger()
  for (let call = 0; call < ledger.limits.maxEvaluatorCalls; call++) ledger = reserveEvaluatorCall(ledger)
  ledger = openActionEvaluatorRetry(ledger, retry)
  const runQualityFirstAction = async ({ actionId }) => {
    if (actionId !== 'idle') ledger = reserveEvaluatorCall(ledger)
    return { ok: true, actionId, selectedCandidateId: 'idle-candidate', candidates: [] }
  }
  const finalizePackage = async ({ run, finalPackageActionId }) => {
    ledger = reserveEvaluatorCall(ledger, {
      actionEvaluatorRetry: run.runId === retry.runId && finalPackageActionId === retry.actionId ? retry : undefined
    })
    return { artifacts: {}, visualEvaluation: { gate: { ok: true } } }
  }
  const profile = { hash: 'profile' }
  const orchestrator = createQualityFirstFullPetOrchestrator({
    generateCanonicalCandidatePool: async () => { throw new Error('idle retry must reuse the canonical identity') },
    runQualityFirstAction,
    createCharacterScaleProfile: async () => profile,
    finalizePackage
  })
  ledger = reserveEvaluatorCall(ledger, { actionEvaluatorRetry: retry })
  const result = await runQualityFirstActionRepair({
    dataDir, runId: created.runId, actionId: 'idle', plan, profile,
    runtime: { runAction: runQualityFirstAction, persistActionResult: async () => {}, finalizePackage, orchestrator }
  })
  assert.equal(result.run.status, 'ready_for_review')
  assert.equal(result.run.qualityFirst.actionResults.waving, undefined, 'idle recovery publishes only the default action; optional actions are scheduled separately')
  assert.equal(result.run.qualityFirst.package.visualEvaluation.gate.ok, true)
  assert.equal(ledger.actionEvaluatorRetries[retry.retryId].usedCalls, 2)
})

test('quality-first identity retry archives paid candidates and the published package revision', async () => {
  const dataDir = createDataDir()
  const created = createRun({
    dataDir,
    input: { petName: 'Quality Pet', backend: 'provider', generationTask: { mode: 'full-pet', pipeline: 'quality-first-v1', actions: [{ actionId: 'idle', name: 'Idle', frameCount: 6 }], questions: [] } }
  })
  const candidateDir = path.join(dataDir, 'runs', created.runId, 'candidates', 'canonical', 'old')
  fs.mkdirSync(candidateDir, { recursive: true })
  fs.writeFileSync(path.join(candidateDir, 'raw.png'), 'paid')
  const videoDir = path.join(candidateDir, 'video')
  for (const relative of ['raw/jumping.mp4', 'raw/jumping.mp4.task.json', 'decoded/jumping/0001.png', 'jumping/alpha/0001.png', 'jumping/stable/0001.png']) {
    const target = path.join(videoDir, relative)
    fs.mkdirSync(path.dirname(target), { recursive: true })
    fs.writeFileSync(target, relative)
  }
  const poseRepairDir = path.join(dataDir, 'runs', created.runId, 'prepared-pose-repairs', 'jumping-reservation')
  fs.mkdirSync(poseRepairDir, { recursive: true })
  fs.writeFileSync(path.join(poseRepairDir, 'reservation.json'), 'consumed reservation')
  const duplicateArchive = path.join(dataDir, 'runs', created.runId, 'candidate-archives', 'action-jumping', 'prior', 'candidate.json')
  fs.mkdirSync(path.dirname(duplicateArchive), { recursive: true })
  fs.writeFileSync(duplicateArchive, 'retained historical candidate record')
  writeRun({ dataDir, run: {
    ...created,
    status: 'ready_for_review',
    taskStatus: 'confirmed',
    generationTask: { ...created.generationTask, pipeline: 'quality-first-v1' },
    qualityFirst: {
      phase: 'ready_for_review',
      acceptedCanonical: { candidateId: 'old', sha256: 'a'.repeat(64) },
      actionResults: { idle: { ok: true } },
      package: { atlasQaRelativePath: `runs/${created.runId}/quality-first/qa/atlas-validation.json` }
    }
  } })
  const orchestrator = {
    start: async ({ run }) => ({ ...run, status: 'awaiting_identity_review', currentStep: 'identity-review', qualityFirst: { phase: 'awaiting_identity_review', canonicalCandidates: [] } })
  }
  const result = await runQualityFirstIdentityRetry({ dataDir, runId: created.runId, orchestrator, plan: { hash: 'plan' } })
  assert.equal(result.run.status, 'awaiting_identity_review')
  assert.equal(result.run.qualityFirst.phase, 'awaiting_identity_review')
  assert.match(result.repair.evidenceArchive, /repairs/)
  assert.equal(fs.existsSync(path.join(dataDir, result.repair.evidenceArchive, 'candidates', 'canonical', 'old', 'raw.png')), true)
  const archivedVideo = path.join(dataDir, result.repair.evidenceArchive, 'candidates', 'canonical', 'old', 'video')
  assert.equal(fs.readFileSync(path.join(archivedVideo, 'raw/jumping.mp4'), 'utf8'), 'raw/jumping.mp4')
  assert.equal(fs.existsSync(path.join(archivedVideo, 'raw/jumping.mp4.task.json')), true)
  assert.equal(fs.existsSync(path.join(archivedVideo, 'jumping/stable/0001.png')), true)
  assert.equal(fs.existsSync(path.join(archivedVideo, 'decoded')), false, 'repair archives must not recopy regenerable decoded frames')
  assert.equal(fs.existsSync(path.join(archivedVideo, 'jumping/alpha')), false, 'repair archives must not recopy matte working frames')
  assert.equal(fs.existsSync(path.join(dataDir, result.repair.evidenceArchive, 'candidate-archives')), false, 'repair archives must not duplicate retained historical candidate archives')
  assert.equal(fs.existsSync(duplicateArchive), true, 'the source historical archive remains in its original location')
  fs.writeFileSync(path.join(videoDir, 'raw/jumping.mp4'), 'updated source')
  assert.equal(fs.readFileSync(path.join(archivedVideo, 'raw/jumping.mp4'), 'utf8'), 'raw/jumping.mp4', 'archive bytes must remain independent of later source writes')
  assert.equal(fs.readFileSync(path.join(dataDir, result.repair.evidenceArchive, 'prepared-pose-repairs', 'jumping-reservation', 'reservation.json'), 'utf8'), 'consumed reservation')
})

test('provider full-pet execution rejects the removed legacy keyframe pipeline', async () => {
  const dataDir = createDataDir()
  const created = createRun({
    dataDir,
    input: { petName: 'Legacy Pet', backend: 'provider', generationTask: { mode: 'full-pet', pipeline: 'legacy-keyframe-v1', actions: [{ actionId: 'idle', name: 'Idle', frameCount: 6 }], questions: [] } }
  })
  writeRun({ dataDir, run: { ...created, status: 'confirmed', taskStatus: 'confirmed', generationTask: { ...created.generationTask, pipeline: 'legacy-keyframe-v1' } } })
  await assert.rejects(() => runGenerationStep({ dataDir, runId: created.runId }), (error) => {
    assert.equal(error.code, 'legacy_full_pet_pipeline_removed')
    return true
  })
})

test('backend runner no longer exports legacy full-pet repair entry points', () => {
  assert.equal(Object.hasOwn(backendRunnerModule, 'runFullPetActionRepair'), false)
  assert.equal(Object.hasOwn(backendRunnerModule, 'runFullPetIdentityRepair'), false)
})

test('retry preserves an unreported passing checkpoint for host validation before generating again', async () => {
  const dataDir = createDataDir()
  const created = createRun({ dataDir, input: { petName: 'Interrupted Pet', backend: 'provider', generationTask: { mode: 'full-pet', pipeline: 'quality-first-v1', actions: [{ actionId: 'idle', name: 'Idle', frameCount: 6 }], questions: [] } } })
  writeRun({ dataDir, run: { ...created, status: 'failed', generationTask: { ...created.generationTask, pipeline: 'quality-first-v1' }, qualityFirst: { acceptedCanonical: { candidateId: 'canonical-1', sha256: 'a'.repeat(64) }, actionResults: { idle: { ok: true }, failed: { ok: false } } } } })
  const file = path.join(dataDir, 'runs', created.runId, 'full-pet-action-checkpoints.json')
  fs.writeFileSync(file, JSON.stringify({ version: 1, runId: created.runId, actions: { failed: { actionId: 'failed', ok: true } } }))
  await runQualityFirstActionRepair({
    dataDir, runId: created.runId, actionId: 'failed', plan: { hash: 'plan' }, profile: createHashBoundValue({ version: 1 }),
    runtime: {
      runAction: async () => {
        assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).actions.failed.ok, true)
        return { ok: true, actionId: 'failed', checkpointReused: true, selectedCandidateId: 'checkpoint-failed', candidates: [] }
      },
      persistActionResult: async () => {},
      finalizePackage: async () => ({ artifacts: {} })
    }
  })
  assert.equal(readRun({ dataDir, runId: created.runId }).qualityFirst.actionResults.failed.ok, true)
})

for (const checkpointReused of [false, true]) test(`official jumping row QA failure restores the previous run package and does not accept jumping (${checkpointReused ? 'resumed checkpoint' : 'fresh candidate'})`, async () => {
  const dataDir = createDataDir()
  const created = createRun({ dataDir, input: { petName: 'Lavender Bell', backend: 'provider', generationTask: { mode: 'full-pet', pipeline: 'quality-first-v1', actions: [{ actionId: 'idle', name: 'Idle', frameCount: 6 }], questions: [] } } })
  const canonical = { candidateId: 'canonical-2', sha256: 'a'.repeat(64) }
  const previousPackage = { basicActions: { availableActionIds: ['idle'], omittedActionIds: ['jumping'] } }
  const artifacts = { bundle: '/old/bundle.zip', spritesheet: '/old/sheet.webp' }
  const runDir = path.join(dataDir, 'runs', created.runId)
  const checkpointPath = path.join(runDir, 'full-pet-action-checkpoints.json')
  const checkpoints = { version: 1, runId: created.runId, actions: { idle: { ok: true } } }
  const passingCheckpoints = { ...checkpoints, actions: { ...checkpoints.actions, jumping: { ok: true } } }
  fs.writeFileSync(checkpointPath, JSON.stringify(checkpointReused ? passingCheckpoints : checkpoints))
  writeRun({ dataDir, run: {
    ...created, status: 'ready_for_review', taskStatus: 'confirmed', artifacts,
    generationTask: { ...created.generationTask, pipeline: 'quality-first-v1' },
    qualityFirst: { acceptedCanonical: canonical, package: previousPackage, actionResults: { idle: { ok: true }, jumping: { ok: false } }, omittedActionIds: ['jumping'] }
  } })

  await assert.rejects(runQualityFirstActionRepair({
    dataDir, runId: created.runId, actionId: 'jumping', plan: { hash: 'plan' }, profile: createHashBoundValue({ version: 1 }),
    runtime: {
      runAction: async () => ({ ok: true, actionId: 'jumping', selectedCandidateId: 'passed-candidate', checkpointReused }),
      persistActionResult: async () => fs.writeFileSync(checkpointPath, JSON.stringify(passingCheckpoints)),
      finalizePackage: async ({ actionResults }) => {
        assert.equal(actionResults.jumping.ok, true)
        throw new Error('Official full-pet row jumping failed QA: row_vertical_return_missing')
      }
    }
  }), /Official full-pet row jumping failed QA: row_vertical_return_missing/)

  const stored = readRun({ dataDir, runId: created.runId })
  assert.deepEqual({
    status: stored.status,
    hasRunPackage: Object.hasOwn(stored.qualityFirst, 'package'),
    jumpingOK: stored.qualityFirst.actionResults.jumping.ok
  }, { status: 'failed', hasRunPackage: true, jumpingOK: false })
  assert.deepEqual(stored.qualityFirst.package, previousPackage)
  assert.deepEqual(stored.artifacts, artifacts)
  assert.deepEqual(stored.qualityFirst.omittedActionIds, ['jumping'])
  const storedCheckpoints = JSON.parse(fs.readFileSync(checkpointPath, 'utf8'))
  assert.deepEqual(storedCheckpoints.actions, checkpoints.actions)
  if (checkpointReused) {
    assert.equal(storedCheckpoints.invalidations.at(-1).reason, 'quality-first-action-repair-failed')
  } else {
    assert.deepEqual(storedCheckpoints, checkpoints)
  }
})

for (const scenario of ['right not yet reported', 'mirror fails', 'final QA fails', 'right checkpoint invalid', 'left already saved']) test(`mirror-only recovery: ${scenario}`, async () => {
  const dataDir = createDataDir()
  const created = createRun({ dataDir, input: {
    petName: 'Interrupted Mirror', backend: 'provider',
    generationTask: { mode: 'full-pet', pipeline: 'quality-first-v1', actions: [{ actionId: 'running-right' }], questions: [] }
  } })
  const runId = created.runId
  const right = { actionId: 'running-right', ok: true, selectedCandidateId: 'accepted-right' }
  const actionResults = { idle: { ok: true }, ...(scenario === 'right not yet reported' ? {} : { 'running-right': right }) }
  const canonical = { candidateId: 'canonical-1', sha256: 'a'.repeat(64) }
  const artifacts = { spritesheet: '/old/sheet.webp' }
  writeRun({ dataDir, run: {
    ...created, status: 'cancelled', artifacts, generationTask: { mode: 'full-pet', pipeline: 'quality-first-v1' },
    qualityFirst: { acceptedCanonical: canonical, actionResults }
  } })
  const checkpointPath = path.join(dataDir, 'runs', runId, 'full-pet-action-checkpoints.json')
  const framesDir = path.join(dataDir, 'runs', runId, 'quality-first', 'frames')
  const framePath = path.join(framesDir, 'running-right', '01.png')
  const leftFramePath = path.join(framesDir, 'running-left', '01.png')
  writePngFixture(framePath)
  const checkpoint = { ok: true, row: { frames: [{ relativePath: `runs/${runId}/quality-first/frames/running-right/01.png` }] } }
  fs.writeFileSync(checkpointPath, JSON.stringify({ actions: {
    'running-right': checkpoint,
    ...(scenario === 'left already saved' ? { 'running-left': { ok: true } } : {})
  } }))
  const calls = []
  const profile = createHashBoundValue({ version: 1 })
  const repair = runQualityFirstActionRepair({
    dataDir, runId, actionId: 'running-left', plan: { hash: 'plan' }, profile,
    runtime: {
      loadActionCheckpoint: async (input) => {
        calls.push('load')
        assert.deepEqual(input, { actionId: 'running-right', canonical, profile })
        return scenario === 'right checkpoint invalid' ? null : right
      },
      mirrorRunningLeft: async ({ source }) => {
        calls.push('mirror')
        assert.equal(source, right)
        return { ok: scenario !== 'mirror fails', actionId: 'running-left', selectedCandidateId: 'derived-left' }
      },
      persistActionResult: async ({ actionId }) => {
        calls.push('persist')
        assert.equal(actionId, 'running-left')
        writePngFixture(leftFramePath)
        fs.writeFileSync(checkpointPath, JSON.stringify({ actions: {
          'running-right': checkpoint, 'running-left': { ok: true }
        } }))
      },
      finalizePackage: async ({ actionResults }) => {
        calls.push('package')
        assert.equal(actionResults['running-right'].selectedCandidateId, 'accepted-right')
        assert.equal(actionResults['running-left'].ok, true)
        if (scenario === 'final QA fails') throw new Error('Official full-pet row running-left failed QA')
        return { artifacts: {} }
      }
    }
  })
  if (scenario === 'right not yet reported') {
    assert.equal((await repair).run.status, 'ready_for_review')
    assert.deepEqual(calls, ['load', 'mirror', 'persist', 'package'])
  } else {
    await assert.rejects(repair, {
      message: {
        'mirror fails': 'Creator Studio could not derive the running-left row',
        'final QA fails': 'Official full-pet row running-left failed QA',
        'right checkpoint invalid': 'Creator Studio mirror recovery requires a valid running-right checkpoint',
        'left already saved': 'Creator Studio mirror recovery requires a missing running-left row'
      }[scenario]
    })
    assert.deepEqual(calls, {
      'mirror fails': ['load', 'mirror'],
      'final QA fails': ['load', 'mirror', 'persist', 'package'],
      'right checkpoint invalid': ['load'],
      'left already saved': []
    }[scenario])
    const stored = readRun({ dataDir, runId })
    assert.deepEqual(stored.qualityFirst.actionResults, actionResults)
    assert.deepEqual(stored.artifacts, artifacts)
    assert.equal(fs.existsSync(leftFramePath), false)
    if (scenario === 'final QA fails') {
      assert.equal(JSON.parse(fs.readFileSync(checkpointPath)).actions['running-left'], undefined)
    }
  }
  assert.deepEqual(JSON.parse(fs.readFileSync(checkpointPath)).actions['running-right'], checkpoint)
  assert.deepEqual(fs.readFileSync(framePath), LEGACY_PNG_BYTES)
})

for (const scenario of ['reported mirror', 'unreported mirror', 'partial package']) test(`mirror-only recovery resumes interrupted packaging with both checkpoints intact (${scenario})`, async () => {
  const unreported = scenario === 'unreported mirror'
  const partialPackage = scenario === 'partial package'
  const dataDir = createDataDir()
  const { runId } = createRun({ dataDir, input: {
    petName: 'Interrupted Package', backend: 'provider',
    generationTask: { mode: 'full-pet', pipeline: 'quality-first-v1', actions: [{ actionId: 'running-right' }], questions: [] }
  } })
  const canonical = { candidateId: 'canonical-1', sha256: 'a'.repeat(64) }
  const profile = createHashBoundValue({ version: 1 })
  const right = { actionId: 'running-right', ok: true, selectedCandidateId: 'accepted-right', row: { frames: [{}] } }
  const left = { actionId: 'running-left', ok: true, selectedCandidateId: 'saved-mirror', row: { frames: [{}] } }
  const actionResults = { idle: { ok: true }, 'running-right': right, 'running-left': left }
  const checkpointPath = path.join(dataDir, 'runs', runId, 'full-pet-action-checkpoints.json')
  const checkpoints = { actions: actionResults }
  fs.writeFileSync(checkpointPath, JSON.stringify(checkpoints))
  writeRun({ dataDir, run: {
    runId, status: 'generating', currentStep: 'running-left', generationLease: { commandId: 'retry-action' },
    generationTask: { mode: 'full-pet', pipeline: 'quality-first-v1' },
    ...(partialPackage ? { artifacts: { spritesheet: '/partial/sheet.webp' } } : {}),
    qualityFirst: {
      acceptedCanonical: canonical,
      actionResults: unreported ? { idle: actionResults.idle, 'running-right': right } : actionResults,
      ...(partialPackage ? { package: { basicActions: { availableActionIds: ['idle'] } } } : {})
    }
  } })
  const interrupted = settleGeneratingRunAfterCommandTermination({ dataDir, runId, cancellationReason: 'Approval revoked' })
  assert.equal(interrupted.status, 'cancelled')
  assert.equal(readCreatorWorkflowDiagnostics({ pluginDataDir: dataDir, runId }).progress.canResumeRunningLeftPackage, true)
  const calls = []
  const runtime = {
    loadActionCheckpoint: async ({ actionId }) => {
      calls.push(actionId)
      return { ...actionResults[actionId], checkpointReused: true }
    },
    mirrorRunningLeft: async () => assert.fail('the saved left row must not be regenerated'),
    persistActionResult: async () => assert.fail('neither checkpoint should be rewritten'),
    finalizePackage: async ({ actionResults: saved }) => {
      calls.push('package')
      assert.deepEqual(saved.idle, actionResults.idle)
      assert.deepEqual(saved['running-right'], right)
      assert.equal(saved['running-left'].selectedCandidateId, left.selectedCandidateId)
      if (unreported) throw new Error('Official full-pet row running-left failed QA')
      return { artifacts: { spritesheet: '/new/sheet.webp' } }
    }
  }
  const repair = runQualityFirstActionRepair({ dataDir, runId, actionId: 'running-left', runtime, plan: { hash: 'plan' }, profile })
  if (unreported) {
    await assert.rejects(repair, /Official full-pet row running-left failed QA/)
    assert.equal(readCreatorWorkflowDiagnostics({ pluginDataDir: dataDir, runId }).progress.canResumeRunningLeftPackage, true)
  } else {
    const repaired = await repair
    assert.equal(repaired.run.status, 'ready_for_review')
    assert.equal(repaired.run.artifacts.spritesheet, '/new/sheet.webp')
    assert.equal(readCreatorWorkflowDiagnostics({ pluginDataDir: dataDir, runId }).progress.canResumeRunningLeftPackage, undefined)
  }
  assert.deepEqual(calls, ['running-right', 'running-left', 'package'])
  assert.deepEqual(JSON.parse(fs.readFileSync(checkpointPath)), checkpoints)
})

for (const failedRow of ['', 'running-left']) test(`repairing another action keeps the requested repair when saved running rows ${failedRow ? 'fail QA' : 'pass QA'}`, async () => {
  const dataDir = createDataDir()
  const { runId } = createRun({ dataDir, input: {
    petName: 'Interrupted Running Rows', backend: 'provider',
    generationTask: { mode: 'full-pet', pipeline: 'quality-first-v1', actions: [{ actionId: 'running-right' }], questions: [] }
  } })
  const canonical = { candidateId: 'canonical-1', sha256: 'a'.repeat(64) }
  const profile = createHashBoundValue({ version: 1 })
  const runDir = path.join(dataDir, 'runs', runId)
  const runningRows = ['running-right', 'running-left']
  const frames = Object.fromEntries(runningRows.map((actionId) => {
    const framePath = path.join(runDir, 'quality-first', 'frames', actionId, '01.png')
    return [actionId, { path: framePath, sha256: writePngFixture(framePath) }]
  }))
  const checkpointPath = path.join(runDir, 'full-pet-action-checkpoints.json')
  const checkpoints = { actions: Object.fromEntries(runningRows.map((actionId) => [actionId, {
    ok: true, row: { frames: [{ relativePath: path.relative(dataDir, frames[actionId].path), sha256: frames[actionId].sha256 }] }
  }])) }
  fs.writeFileSync(checkpointPath, JSON.stringify(checkpoints))
  writeRun({ dataDir, run: {
    runId, status: 'generating', currentStep: 'running-left', generationLease: { commandId: 'retry-action' },
    generationTask: { mode: 'full-pet', pipeline: 'quality-first-v1' },
    qualityFirst: { acceptedCanonical: canonical, actionResults: { idle: { ok: true } } }
  } })
  settleGeneratingRunAfterCommandTermination({ dataDir, runId, cancellationReason: 'Approval revoked' })
  const loaded = []
  const packageAttempts = []
  const result = await runQualityFirstActionRepair({
    dataDir, runId, actionId: 'waving', plan: { hash: 'plan' }, profile,
    runtime: {
      runAction: async ({ actionId }) => {
        assert.equal(actionId, 'waving')
        return { actionId, ok: true }
      },
      persistActionResult: async ({ actionId }) => assert.equal(actionId, 'waving'),
      loadActionCheckpoint: async ({ actionId, canonical: expectedCanonical, profile: expectedProfile }) => {
        assert.deepEqual(expectedCanonical, canonical)
        assert.deepEqual(expectedProfile, profile)
        loaded.push(actionId)
        return { actionId, ok: true, checkpointReused: true }
      },
      finalizePackage: async ({ actionResults }) => {
        assert.equal(actionResults.waving.ok, true)
        const included = runningRows.filter((actionId) => actionResults[actionId]?.ok === true)
        packageAttempts.push(included)
        if (failedRow && included.includes(failedRow)) {
          throw Object.assign(new Error(`Official full-pet row ${failedRow} failed QA`), {
            code: 'official_full_pet_row_qa_failed', actionId: failedRow
          })
        }
        return { artifacts: { spritesheet: '/new/sheet.webp' } }
      }
    }
  })
  assert.deepEqual(loaded, runningRows)
  assert.deepEqual(packageAttempts, failedRow ? [runningRows, []] : [runningRows])
  assert.equal(result.run.status, 'ready_for_review')
  assert.equal(result.run.qualityFirst.actionResults.waving.ok, true)
  for (const actionId of runningRows) {
    const action = result.run.qualityFirst.actionResults[actionId]
    assert.equal(action?.ok, !failedRow)
    if (failedRow) assert.equal(action.failureCode, 'running_pair_atlas_qa_failed')
    assert.equal(crypto.createHash('sha256').update(fs.readFileSync(frames[actionId].path)).digest('hex'), frames[actionId].sha256)
  }
  assert.deepEqual(JSON.parse(fs.readFileSync(checkpointPath)).actions, checkpoints.actions)
  if (failedRow) {
    assert.equal(readCreatorWorkflowDiagnostics({ pluginDataDir: dataDir, runId }).progress.canResumeRunningLeftPackage, undefined)
    await runQualityFirstActionRepair({
      dataDir, runId, actionId: 'running-right', plan: { hash: 'plan' }, profile,
      runtime: {
        runAction: async ({ reuseCheckpoint }) => {
          assert.equal(reuseCheckpoint, false)
          return { actionId: 'running-right', ok: true }
        },
        persistActionResult: async () => {},
        mirrorRunningLeft: async () => ({ actionId: 'running-left', ok: true }),
        finalizePackage: async ({ actionResults }) => {
          for (const actionId of ['waving', ...runningRows]) assert.equal(actionResults[actionId].ok, true)
          return { artifacts: { spritesheet: '/replacement/sheet.webp' } }
        }
      }
    })
  }
})

for (const { actionId, mirrorFails } of [{ actionId: 'waving' }, { actionId: 'running-right' }, { actionId: 'running-right', mirrorFails: true }]) test(`dependent ${mirrorFails ? 'mirror' : 'package'} failure rolls back ${actionId} state and keeps the previous package`, async () => {
  const dataDir = createDataDir()
  const created = createRun({ dataDir, input: { petName: 'Interrupted Pet', backend: 'provider', generationTask: { mode: 'full-pet', pipeline: 'quality-first-v1', actions: [{ actionId: 'idle', name: 'Idle', frameCount: 6 }], questions: [] } } })
  const canonical = { candidateId: 'canonical-1', sha256: 'a'.repeat(64) }
  writeRun({ dataDir, run: {
    ...created, status: 'ready_for_review', taskStatus: 'confirmed',
    generationTask: { ...created.generationTask, pipeline: 'quality-first-v1' },
    artifacts: { bundle: '/old/bundle.zip', spritesheet: '/old/sheet.webp' },
    qualityFirst: { acceptedCanonical: canonical, package: { gate: { ok: true } }, actionResults: { idle: { ok: true }, 'running-left': { ok: true }, [actionId]: { ok: false } }, omittedActionIds: [actionId] }
  } })
  const framesDir = path.join(dataDir, 'runs', created.runId, 'quality-first', 'frames')
  const framePath = (id) => path.join(framesDir, id, '01.png')
  fs.mkdirSync(path.dirname(framePath('running-left')), { recursive: true })
  fs.writeFileSync(framePath('running-left'), 'previous mirror')
  const error = Object.assign(new Error('evaluator exhausted'), { code: 'hatch_pet_evaluator_call_budget_exhausted' })
  await assert.rejects(runQualityFirstActionRepair({
    dataDir, runId: created.runId, actionId, plan: { hash: 'plan' }, profile: createHashBoundValue({ version: 1 }),
    runtime: {
      runAction: async () => ({ ok: true, actionId, selectedCandidateId: 'paid-and-passed', candidates: [] }),
      persistActionResult: async ({ actionId }) => {
        fs.mkdirSync(path.dirname(framePath(actionId)), { recursive: true })
        fs.writeFileSync(framePath(actionId), 'new frame')
      },
      mirrorRunningLeft: async () => { if (mirrorFails) throw error; return { ok: true, actionId: 'running-left', selectedCandidateId: 'derived', candidates: [] } },
      finalizePackage: async () => { throw error }
    }
  }), actual => actual === error)
  const stored = readRun({ dataDir, runId: created.runId })
  assert.equal(stored.status, 'failed')
  assert.equal(stored.qualityFirst.actionResults[actionId].ok, false)
  assert.equal(stored.qualityFirst.actionResults[actionId].selectedCandidateId, undefined)
  assert.equal(stored.qualityFirst.actionResults.idle.ok, true)
  if (actionId === 'running-right') assert.equal(stored.qualityFirst.actionResults['running-left'].ok, true)
  assert.deepEqual(stored.qualityFirst.package, { gate: { ok: true } })
  assert.equal(stored.artifacts.bundle, '/old/bundle.zip')
  assert.equal(stored.artifacts.spritesheet, '/old/sheet.webp')
  assert.equal(stored.qualityFirst.omittedActionIds.includes(actionId), true)
  assert.equal(fs.existsSync(framePath(actionId)), false)
  assert.equal(fs.readFileSync(framePath('running-left'), 'utf8'), 'previous mirror')
})

test('quality-first action repair fails closed when final package artifacts cannot be rebuilt', async () => {
  const dataDir = createDataDir()
  const created = createRun({
    dataDir,
    input: { petName: 'Quality Pet', backend: 'provider', generationTask: { mode: 'full-pet', pipeline: 'quality-first-v1', actions: [{ actionId: 'idle', name: 'Idle', frameCount: 6 }], questions: [] } }
  })
  const canonical = { candidateId: 'canonical-1', eligible: true, sha256: 'a'.repeat(64), relativePath: `runs/${created.runId}/canonical.png` }
  writeRun({ dataDir, run: {
    ...created,
    status: 'ready_for_review',
    taskStatus: 'confirmed',
    generationTask: { ...created.generationTask, pipeline: 'quality-first-v1' },
    qualityFirst: { phase: 'ready_for_review', acceptedCanonical: canonical, actionResults: { idle: { ok: true }, waving: { ok: false } } }
  } })
  const profile = createHashBoundValue({ version: 1 })
  await assert.rejects(() => runQualityFirstActionRepair({
    dataDir,
    runId: created.runId,
    actionId: 'waving',
    runtime: {
      runAction: async () => ({ ok: true, actionId: 'waving', selectedCandidateId: 'new', candidates: [] }),
      persistActionResult: async () => {},
      finalizePackage: async () => null
    },
    plan: { hash: 'plan' },
    profile
  }), (error) => {
    assert.equal(error.code, 'quality_first_final_package_missing')
    return true
  })
  assert.equal(readRun({ dataDir, runId: created.runId }).status, 'failed')
  assert.deepEqual(readRunLogs({ dataDir, runId: created.runId }).map((entry) => entry.event), [
    'quality-first.action.repair-started',
    'quality-first.action.repair-failed'
  ])
})

for (const failureCode of ['video_provider_unavailable', 'video_provider_http_error', 'video_generation_outcome_unknown', 'video_recovery_required']) test(`${failureCode} records the current action failure instead of leaving stale candidates visible`, async () => {
  const dataDir = createDataDir()
  const created = createRun({
    dataDir,
    input: { petName: 'Provider Outage Pet', backend: 'provider', generationTask: { mode: 'full-pet', pipeline: 'quality-first-v1', actions: [{ actionId: 'waving' }], questions: [] } }
  })
  const canonical = { candidateId: 'canonical-1', sha256: 'a'.repeat(64) }
  writeRun({ dataDir, run: {
    ...created,
    status: 'ready_for_review',
    generationTask: { ...created.generationTask, pipeline: 'quality-first-v1' },
    qualityFirst: { acceptedCanonical: canonical, actionResults: { idle: { ok: true }, waving: { ok: false, failureCode: 'old-failure', candidates: [{ candidateId: 'stale' }] } } }
  } })
  const profile = createHashBoundValue({ version: 1 })
  const outage = Object.assign(new Error('Video action stopped before returning its result'), { code: failureCode, retryable: false })
  await assert.rejects(runQualityFirstActionRepair({
    dataDir,
    runId: created.runId,
    actionId: 'waving',
    runtime: {
      runAction: async () => { throw outage },
      persistActionResult: async () => { assert.fail('failed dispatch must not publish an accepted checkpoint') },
      finalizePackage: async () => { assert.fail('failed dispatch must not finalize a package') }
    },
    plan: { hash: 'plan' },
    profile
  }), actual => actual === outage)
  const stored = readRun({ dataDir, runId: created.runId })
  assert.equal(stored.status, 'failed')
  assert.equal(stored.qualityFirst.actionResults.waving.ok, false)
  assert.equal(stored.qualityFirst.actionResults.waving.failureCode, failureCode)
  assert.deepEqual(stored.qualityFirst.actionResults.waving.candidates, [])
  assert.equal(stored.qualityFirst.actionResults.idle.ok, true)
  assert.deepEqual(stored.qualityFirst.acceptedCanonical, canonical)
  const repairsDir = path.join(dataDir, 'runs', created.runId, 'repairs')
  const repairArchives = fs.readdirSync(repairsDir)
  assert.equal(repairArchives.length, 1)
  const archived = JSON.parse(fs.readFileSync(path.join(repairsDir, repairArchives[0], 'run.json'), 'utf8'))
  assert.equal(archived.qualityFirst.actionResults.waving.failureCode, 'old-failure')
  assert.equal(archived.qualityFirst.actionResults.waving.candidates[0].candidateId, 'stale')
})

test('a package provider error preserves an action result already returned by the current attempt', async () => {
  const dataDir = createDataDir()
  const created = createRun({ dataDir, input: {
    petName: 'Package Provider Failure Pet', backend: 'provider',
    generationTask: { mode: 'full-pet', pipeline: 'quality-first-v1', actions: [{ actionId: 'waving' }], questions: [] }
  } })
  const canonical = { candidateId: 'canonical-1', sha256: 'a'.repeat(64) }
  writeRun({ dataDir, run: {
    ...created, status: 'ready_for_review',
    qualityFirst: { acceptedCanonical: canonical, actionResults: { idle: { ok: true }, waving: { ok: false, failureCode: 'old-failure' } } }
  } })
  const failure = Object.assign(new Error('Package dependency failed'), { code: 'video_provider_http_error' })
  await assert.rejects(runQualityFirstActionRepair({
    dataDir, runId: created.runId, actionId: 'waving', plan: { hash: 'plan' }, profile: createHashBoundValue({ version: 1 }),
    runtime: {
      runAction: async () => ({ ok: true, actionId: 'waving', selectedCandidateId: 'current-passed', candidates: [] }),
      persistActionResult: async () => {},
      finalizePackage: async () => { throw failure }
    }
  }), actual => actual === failure)
  const stored = readRun({ dataDir, runId: created.runId })
  assert.equal(stored.status, 'failed')
  assert.equal(stored.qualityFirst.actionResults.waving.ok, true)
  assert.equal(stored.qualityFirst.actionResults.waving.selectedCandidateId, 'current-passed')
})

test('per-action retries run one bounded final-package repair round for localized major defects', async () => {
  const dataDir = createDataDir()
  const created = createRun({ dataDir, input: {
    petName: 'Targeted Package Repair Pet', backend: 'provider',
    generationTask: { mode: 'full-pet', pipeline: 'quality-first-v1', actions: [{ actionId: 'jumping' }], questions: [] }
  } })
  const canonical = { candidateId: 'canonical-1', sha256: 'a'.repeat(64) }
  writeRun({ dataDir, run: { ...created, status: 'ready_for_review', qualityFirst: {
    phase: 'ready_for_review', acceptedCanonical: canonical, scaleProfileHash: 'profile',
    actionResults: { idle: { ok: true }, jumping: { ok: false, failureCode: 'previous-rejection' }, waving: { ok: true } }
  } } })
  const calls = []
  let finalizations = 0
  const result = await runQualityFirstActionRepair({
    dataDir, runId: created.runId, actionId: 'jumping', plan: { hash: 'plan' }, profile: { hash: 'profile' },
    runtime: {
      runAction: async ({ actionId, reasonDirectedRepair, forceNewVideoBatch, failureCodes }) => {
        calls.push({ actionId, reasonDirectedRepair, forceNewVideoBatch, failureCodes })
        return { ok: true, actionId, selectedCandidateId: `${actionId}-accepted`, candidates: [] }
      },
      persistActionResult: async () => {},
      finalizePackage: async ({ actionResults }) => {
        finalizations += 1
        if (finalizations === 1) throw Object.assign(new Error('localized action defects'), {
          code: 'final_package_visual_gate_failed', boardSha256: 'b'.repeat(64),
          evidenceRelativePath: 'runs/package-review.json',
          gate: { ok: false, outcome: 'repair' },
          repairTargets: [
            { actionId: 'jumping', failureCodes: ['visual-defect-action-unreadable'] },
            { actionId: 'waving', failureCodes: ['visual-defect-action-unreadable'] }
          ]
        })
        assert.equal(actionResults.jumping.ok, true)
        assert.equal(actionResults.waving.ok, true)
        return { basicActions: { omittedActionIds: [] }, visualEvaluation: { gate: { ok: true } }, artifacts: { outputDir: 'complete-package' } }
      }
    }
  })
  assert.deepEqual(calls, [
    { actionId: 'jumping', reasonDirectedRepair: false, forceNewVideoBatch: undefined, failureCodes: [] },
    { actionId: 'jumping', reasonDirectedRepair: true, forceNewVideoBatch: true, failureCodes: ['visual-defect-action-unreadable'] },
    { actionId: 'waving', reasonDirectedRepair: true, forceNewVideoBatch: true, failureCodes: ['visual-defect-action-unreadable'] }
  ])
  assert.equal(finalizations, 2)
  assert.equal(result.run.status, 'ready_for_review')
  assert.equal(result.run.qualityFirst.finalPackageRepair.attempted, true)
  assert.deepEqual(result.run.qualityFirst.finalPackageRepair.targets.map(target => target.actionId), ['jumping', 'waving'])
  assert.deepEqual(result.run.qualityFirst.omittedActionIds, [])
})

const incrementalPackageRepairFixture = (t) => {
  const dataDir = createDataDir()
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }))
  const created = createRun({ dataDir, input: {
    petName: 'Incremental Repair', backend: 'provider',
    generationTask: { mode: 'full-pet', pipeline: 'quality-first-v1', actions: [{ actionId: 'jumping' }], questions: [] }
  } })
  writeRun({ dataDir, run: { ...created, status: 'ready_for_review', qualityFirst: {
    phase: 'ready_for_review', acceptedCanonical: { candidateId: 'canonical', sha256: 'a'.repeat(64) },
    actionResults: { idle: { ok: true }, 'running-right': { ok: true, selectedCandidateId: 'right-old' },
      'running-left': { ok: true, selectedCandidateId: 'left-old' } }
  } } })
  const failure = Object.assign(new Error('localized gait defect'), {
    code: 'final_package_visual_gate_failed', boardSha256: 'b'.repeat(64),
    gate: { ok: false, outcome: 'repair' },
    repairTargets: [{ actionId: 'running-right', failureCodes: ['visual-defect-style-drift'] }]
  })
  return { dataDir, runId: created.runId, actionId: 'jumping', plan: { hash: 'plan' }, profile: { hash: 'profile' }, failure }
}

test('incremental package repair preserves the active lease and latest action progress', async t => {
  const fixture = incrementalPackageRepairFixture(t)
  let leaseId, packages = 0
  await runQualityFirstActionRepair({ ...fixture, runtime: {
    runAction: async ({ actionId, reasonDirectedRepair }) => {
      const current = readRun(fixture)
      if (!reasonDirectedRepair) leaseId = current.generationLease.leaseId
      else {
        assert.equal(current.status, 'generating')
        assert.equal(current.generationLease?.leaseId, leaseId)
        assert.equal(current.currentStep, 'running-right')
        assert.equal(current.qualityFirst.actionResults.jumping.selectedCandidateId, 'jumping-new')
        assert.equal(current.qualityFirst.finalPackageRepair.attempted, true)
      }
      return { ok: true, actionId, selectedCandidateId: `${actionId}-new` }
    },
    persistActionResult: async () => {},
    persistActionResults: async () => {},
    mirrorRunningLeft: async () => ({ ok: true, actionId: 'running-left', selectedCandidateId: 'left-new' }),
    finalizePackage: async () => {
      if (++packages === 1) throw fixture.failure
      return { artifacts: { outputDir: 'repaired-package' } }
    }
  } })
  assert.equal(packages, 2)
})

test('incremental package repair publishes the regenerated directional pair as one batch', async t => {
  const fixture = incrementalPackageRepairFixture(t)
  const singles = [], batches = []
  let packages = 0
  const output = await runQualityFirstActionRepair({ ...fixture, runtime: {
    runAction: async ({ actionId }) => ({ ok: true, actionId, selectedCandidateId: `${actionId}-new` }),
    persistActionResult: async ({ actionId }) => singles.push(actionId),
    persistActionResults: async ({ results }) => batches.push(results.map(entry => entry.actionId)),
    mirrorRunningLeft: async () => ({ ok: true, actionId: 'running-left', selectedCandidateId: 'left-new' }),
    finalizePackage: async ({ actionResults }) => {
      if (++packages === 1) throw fixture.failure
      assert.equal(actionResults['running-right'].selectedCandidateId, 'running-right-new')
      assert.equal(actionResults['running-left'].selectedCandidateId, 'left-new')
      return { artifacts: { outputDir: 'repaired-package' } }
    }
  } })
  assert.deepEqual(singles, ['jumping'])
  assert.deepEqual(batches, [['running-right', 'running-left']])
  assert.equal(output.run.qualityFirst.actionResults.jumping.ok, true)
  assert.equal(output.run.qualityFirst.finalPackageRepair.attempted, true)
})

for (const throws of [true, false]) test(`incremental package repair retains accepted pair when mirror ${throws ? 'throws' : 'rejects'}`, async t => {
  const fixture = incrementalPackageRepairFixture(t)
  const persisted = []
  const mirrorError = new Error('mirror failed')
  let packages = 0
  await assert.rejects(runQualityFirstActionRepair({ ...fixture, runtime: {
    runAction: async ({ actionId }) => ({ ok: true, actionId, selectedCandidateId: `${actionId}-new` }),
    persistActionResult: async ({ actionId }) => persisted.push(actionId),
    persistActionResults: async ({ results }) => persisted.push(...results.map(entry => entry.actionId)),
    mirrorRunningLeft: async () => {
      if (throws) throw mirrorError
      return { ok: false, actionId: 'running-left' }
    },
    finalizePackage: async () => { packages++; throw fixture.failure }
  } }), error => error === (throws ? mirrorError : fixture.failure))
  assert.equal(packages, 1)
  assert.deepEqual(persisted, ['jumping'])
  const stored = readRun(fixture)
  assert.equal(stored.qualityFirst.actionResults['running-right'].selectedCandidateId, 'right-old')
  assert.equal(stored.qualityFirst.actionResults['running-left'].selectedCandidateId, 'left-old')
  assert.equal(stored.qualityFirst.actionResults.jumping.ok, true)
})
