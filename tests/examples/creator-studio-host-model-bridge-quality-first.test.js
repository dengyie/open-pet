const { createCandidateSelection } = require('../../examples/plugins/creator-studio/lib/candidate-decision')
const test = require('node:test')
const assert = require('node:assert/strict')
const crypto = require('node:crypto')

const {
  createQualityFirstHostRuntime,
  generateCanonicalCandidatePool,
  generateSelectedFullPetAction,
  createQualityFirstRecoveryBundle,
  evaluateQualityFirstFinalPackage
} = require('../../examples/plugins/creator-studio/lib/host-model-bridge')
const { readActionCheckpoints, resolveReusableActionResult, writeActionCheckpoint } = require('../../examples/plugins/creator-studio/lib/full-pet-action-checkpoints')
const { getQualityFirstQualityProfile } = require('../../examples/plugins/creator-studio/lib/pet-generation-quality-profile')
const { compileProviderImagePrompt } = require('../../examples/plugins/creator-studio/lib/provider-image-prompt-compiler')
const { writeCandidateRecord, archiveCandidateRevision } = require('../../examples/plugins/creator-studio/lib/sprite-candidate-store')
const { createSpriteAssetPlan } = require('../../examples/plugins/creator-studio/lib/sprite-asset-plan')
const hostModelBridgeModule = require('../../examples/plugins/creator-studio/lib/host-model-bridge')

const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const sharp = require('sharp')
const { OFFICIAL_FULL_PET_ACTION_IDS } = require('../../examples/plugins/creator-studio/lib/full-pet-row-contract')
const { reviewPreparedPoseWithRepair } = require('../../examples/plugins/creator-studio/lib/prepared-pose-repair')

test('final package rejects stale, changed and incomplete accepted checkpoints before building an atlas', async () => {
  const { resolvePackageActionRows } = require('../../examples/plugins/creator-studio/lib/package-action-rows')
  for (const defect of ['canonical', 'processor', 'bytes', 'count', 'missing']) {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-package-checkpoint-'))
    const runId = 'package-integrity'
    const framePath = path.join(dataDir, 'frame.png')
    fs.writeFileSync(framePath, 'accepted-frame')
    const bindings = { planHash: 'a'.repeat(64), canonicalHash: 'b'.repeat(64), profileHash: 'c'.repeat(64), processorVersion: 13, qualityProfileHash: 'd'.repeat(64) }
    if (defect !== 'missing') writeActionCheckpoint({ dataDir, runId, result: {
      actionId: 'waving', ok: true, bindings: { ...bindings,
        ...(defect === 'canonical' ? { canonicalHash: 'f'.repeat(64) } : {}),
        ...(defect === 'processor' ? { processorVersion: 12 } : {}) },
      row: { actionId: 'waving', quality: 'row-real', frames: Array.from({ length: defect === 'count' ? 3 : 4 }, (_, index) => ({ path: framePath, frameIndex: index })) }
    } })
    if (defect === 'bytes') fs.appendFileSync(framePath, 'changed')
    await assert.rejects(resolvePackageActionRows({
      dataDir, runId, plan: { hash: bindings.planHash, actions: [{ actionId: 'waving', frameCount: 4 }] },
      canonical: { sha256: bindings.canonicalHash }, profile: { hash: bindings.profileHash },
      actionResults: { waving: { ok: true } }, qualityProfileHash: bindings.qualityProfileHash,
      processorVersionForAction: () => 13
    }), error => error.code === 'action_checkpoint_invalid' && error.actionId === 'waving', defect)
  }
})

test('final package uses only current accepted actions with the final profile binding', async () => {
  const { resolvePackageActionRows } = require('../../examples/plugins/creator-studio/lib/package-action-rows')
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-package-current-actions-'))
  const runId = 'package-current'
  const framePath = path.join(dataDir, 'frame.png')
  fs.writeFileSync(framePath, 'accepted-frame')
  const bindings = { planHash: 'a'.repeat(64), canonicalHash: 'b'.repeat(64), profileHash: 'c'.repeat(64), processorVersion: 13, qualityProfileHash: 'd'.repeat(64) }
  for (const actionId of ['idle', 'waving']) writeActionCheckpoint({ dataDir, runId, result: {
    actionId, ok: true, bindings,
    row: { actionId, quality: 'row-real', frames: Array.from({ length: actionId === 'idle' ? 6 : 4 }, (_, frameIndex) => ({ path: framePath, frameIndex })) }
  } })
  const rows = await resolvePackageActionRows({ dataDir, runId,
    plan: { hash: bindings.planHash, actions: [{ actionId: 'idle', frameCount: 6 }, { actionId: 'waving', frameCount: 4 }] },
    canonical: { sha256: bindings.canonicalHash }, profile: { hash: 'c'.repeat(64) },
    actionResults: { idle: { ok: true }, waving: { ok: false } }, qualityProfileHash: bindings.qualityProfileHash,
    processorVersionForAction: () => 13
  })
  assert.deepEqual(rows.map(row => row.actionId), ['idle'])
  assert.equal(rows[0].frames.length, 6)
})

test('Host finalization refuses a mutated accepted checkpoint before atlas construction or evaluator RPC', async t => {
  const fixture = await createInterruptedVideoFixture({ indexes: [1] })
  const plan = createSpriteAssetPlan({ version: 1, revision: 1, character: { assetClass: 'grounded-compact-character' }, actions: [{ actionId: 'idle' }] })
  const previous = { url: process.env.OPENPET_BRIDGE_URL, token: process.env.OPENPET_BRIDGE_TOKEN, fetch: global.fetch }
  t.after(() => {
    global.fetch = previous.fetch
    for (const [key, value] of [['OPENPET_BRIDGE_URL', previous.url], ['OPENPET_BRIDGE_TOKEN', previous.token]]) {
      if (value == null) delete process.env[key]
      else process.env[key] = value
    }
  })
  process.env.OPENPET_BRIDGE_URL = 'http://127.0.0.1:1'
  process.env.OPENPET_BRIDGE_TOKEN = 'fixture-token'
  global.fetch = async url => {
    assert.ok(String(url).endsWith('/creator/model-settings'), `unexpected downstream RPC ${url}`)
    return new Response(JSON.stringify({ config: { videoGeneration: { hasApiKey: true, model: 'muse-video' } } }), { status: 200 })
  }
  const runtime = await createQualityFirstHostRuntime({ dataDir: fixture.dataDir, run: { runId: fixture.runId, input: { referenceImage: fixture.canonical } }, planOverride: plan })
  const framePath = fixture.records[0].candidate.artifacts.find(artifact => artifact.role === 'review-frame-1').path
  writeActionCheckpoint({ dataDir: fixture.dataDir, runId: fixture.runId, result: {
    actionId: 'idle', ok: true, bindings: { ...fixture.bindings, planHash: plan.hash, processorVersion: runtime.processorVersionForAction('idle') },
    row: { actionId: 'idle', quality: 'row-real', frames: Array.from({ length: plan.actions[0].frameCount }, (_, frameIndex) => ({ path: framePath, frameIndex })) }
  } })
  fs.appendFileSync(framePath, 'changed')
  await assert.rejects(runtime.finalizePackage({ canonical: fixture.canonical, profile: { hash: fixture.bindings.profileHash }, actionResults: { idle: { ok: true } } }), error => error.code === 'action_checkpoint_invalid')
  assert.equal(fs.existsSync(path.join(fixture.dataDir, 'runs', fixture.runId, 'quality-first', 'package')), false)
})

test('image package reprocesses an older accepted checkpoint only from verified source and publishes it after QA', async t => {
  for (const scenario of ['pass', 'archived', 'missing', 'tampered', 'technical QA', 'final QA']) {
    await t.test(scenario, async t => {
      const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-checkpoint-reprocess-'))
      const dataDir = path.join(tempDir, 'symlinked-data')
      fs.symlinkSync(fs.realpathSync(tempDir), dataDir, 'junction')
      const runId = 'checkpoint-migration'
      const runDir = path.join(dataDir, 'runs', runId)
      const previous = { fetch: global.fetch, url: process.env.OPENPET_BRIDGE_URL, token: process.env.OPENPET_BRIDGE_TOKEN }
      t.after(() => {
        global.fetch = previous.fetch
        for (const [key, value] of [['OPENPET_BRIDGE_URL', previous.url], ['OPENPET_BRIDGE_TOKEN', previous.token]]) {
          if (value == null) delete process.env[key]
          else process.env[key] = value
        }
        fs.rmSync(tempDir, { recursive: true, force: true })
      })
      process.env.OPENPET_BRIDGE_URL = 'http://127.0.0.1:1'
      process.env.OPENPET_BRIDGE_TOKEN = 'fixture-token'
      const evaluations = []
      let before
      global.fetch = async (url, options) => {
        if (String(url).endsWith('/creator/model-settings')) {
          return new Response(JSON.stringify({ config: { model: 'gpt-image-2' } }))
        }
        assert.match(String(url), /creator\/hatch-pet\/evaluate$/)
        assert.deepEqual(readActionCheckpoints({ dataDir, runId }), before, 'do not publish rows before final QA')
        evaluations.push(JSON.parse(options.body))
        const ok = scenario !== 'final QA'
        return new Response(JSON.stringify({ result: {
          gate: { ok, outcome: ok ? 'pass' : 'reject', failures: ok ? [] : ['visual-score-overall-below-minimum'] }
        } }))
      }
      const sha = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
      fs.mkdirSync(runDir, { recursive: true })
      const canonicalPath = path.join(runDir, 'canonical.png')
      await sharp(Buffer.from('<svg width="192" height="208"><ellipse cx="96" cy="106" rx="47" ry="65" fill="#df974c"/></svg>')).png().toFile(canonicalPath)
      const canonical = { relativePath: `runs/${runId}/canonical.png`, sha256: sha(canonicalPath) }
      const rawPath = path.join(runDir, 'retained.png')
      const cells = Array.from({ length: scenario === 'technical QA' ? 5 : 6 }, (_, index) =>
        `<ellipse cx="${128 + 256 * (index % 3)}" cy="${192 + 384 * Math.floor(index / 3)}" rx="${55 + index}" ry="77" fill="#df974c"/>`)
      await sharp(Buffer.from(`<svg width="768" height="768">${cells.join('')}</svg>`)).png().toFile(rawPath)
      const plan = createSpriteAssetPlan({ character: { assetClass: 'grounded-compact-character' }, actions: [{ actionId: 'idle' }] })
      const profile = { hash: 'c'.repeat(64) }
      const bindings = { planHash: plan.hash, canonicalHash: canonical.sha256, profileHash: profile.hash,
        processorVersion: 4, qualityProfileHash: getQualityFirstQualityProfile().hash }
      const candidateId = 'paid-idle'
      writeCandidateRecord({ dataDir, runId, scope: 'action-idle', candidate: {
        candidateId, sha256: sha(rawPath), technicalEligible: true, bindings: { ...bindings, profileHash: '' },
        artifacts: [{ role: 'raw-sheet', path: rawPath, sha256: sha(rawPath) }]
      } })
      writeActionCheckpoint({ dataDir, runId, result: {
        actionId: 'idle', ok: true, bindings,
        row: { actionId: 'idle', quality: 'row-real', frames: Array.from({ length: 6 }, (_, frameIndex) => ({ path: canonicalPath, frameIndex })) }
      } })
      before = readActionCheckpoints({ dataDir, runId })
      const candidateView = { candidateId, sha256: sha(rawPath), technicalEligible: true }
      if (scenario === 'archived') {
        const archive = archiveCandidateRevision({ dataDir, runId, scope: 'action-idle' })
        candidateView.candidateRecordRelativePath = `${archive}/${candidateId}/candidate.json`
        fs.unlinkSync(rawPath)
      }
      const actionResults = { idle: { ok: true, selectedCandidateId: candidateId, candidates: [candidateView] } }
      const runtime = await createQualityFirstHostRuntime({
        dataDir, run: { runId, petId: runId, input: { referenceImage: canonical }, qualityFirst: { actionResults } }, planOverride: plan
      })
      assert.equal(runtime.processorVersionForAction('idle'), 5)
      if (scenario === 'missing') fs.unlinkSync(rawPath)
      if (scenario === 'tampered') fs.appendFileSync(rawPath, 'changed')
      const packagePet = () => runtime.finalizePackage({ canonical, profile, actionResults, finalPackageActionId: 'review' })
      if (['pass', 'archived'].includes(scenario)) {
        const packaged = await packagePet()
        assert.equal(packaged.visualEvaluation.gate.ok, true)
        assert.ok(fs.existsSync(packaged.artifacts.bundle))
        const checkpoint = resolveReusableActionResult({ dataDir, runId, actionId: 'idle', ...bindings, processorVersion: 5 })
        assert.equal(checkpoint.selectedCandidateId, candidateId)
        assert.equal(checkpoint.row.frames.length, 6)
        assert.notEqual(checkpoint.row.frames[0].sha256, before.actions.idle.row.frames[0].sha256)
      } else {
        const error = scenario === 'final QA' ? { code: 'final_package_visual_gate_failed', reprocessedActionIds: ['idle'] } : {
          code: 'action_checkpoint_reprocess_failed', actionId: 'idle',
          message: scenario === 'technical QA' ? /candidate technical QA/ : /candidate is missing or its hash/
        }
        await assert.rejects(packagePet(), error)
        assert.deepEqual(readActionCheckpoints({ dataDir, runId }), before)
      }
      assert.deepEqual(evaluations.map(request => [request.scope, request.finalPackageActionId]),
        ['pass', 'archived', 'final QA'].includes(scenario) ? [['final-package', 'review']] : [])
    })
  }
})

test('jump preparation repairs a retained refusal through real review boards and restores its complete audit without paid work', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-directed-pose-integration-'))
  const sha = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
  const references = []
  for (const [name, color] of [['canonical', '#ffb344'], ['rejected', '#ffb345'], ['repaired', '#ffb346']]) {
    const relativePath = `${name}.png`
    await sharp(Buffer.from(`<svg width="128" height="128"><ellipse cx="64" cy="70" rx="30" ry="40" fill="${color}"/></svg>`)).png().toFile(path.join(dataDir, relativePath))
    references.push({ relativePath, sha256: sha(path.join(dataDir, relativePath)) })
  }
  const [canonical, rejected, repaired] = references
  const run = { runId: 'directed-pose-integration' }, action = { actionId: 'jumping', animationType: 'vertical_bounce' }
  const internals = hostModelBridgeModule.__testInternals
  const generated = [], evaluated = []
  const options = { dataDir, run, canonical, action, settings: {}, prepareJump: true }
  const requestEvaluation = async input => {
    evaluated.push(input)
    const pass = evaluated.length === 2
    const evaluation = { schemaVersion: 1, confidence: 0.97, recommendation: pass ? 'pass' : 'repair',
      scores: { identity: 96, silhouette: 94, smallScale: 93, completeness: 98, style: pass ? 96 : 58, overall: pass ? 95 : 74 },
      defects: pass ? [] : [{ code: 'style-drift', severity: 'major', regionId: 'jump-pose' }] }
    const gate = { version: 1, scope: 'canonical', ok: pass, outcome: pass ? 'pass' : 'repair', failures: pass ? [] : ['visual-defect-style-drift'] }
    const evidenceRelativePath = `runs/${run.runId}/evaluations/canonical/${input.board.sha256}.json`
    const evidencePath = path.join(dataDir, evidenceRelativePath)
    fs.mkdirSync(path.dirname(evidencePath), { recursive: true })
    fs.writeFileSync(evidencePath, JSON.stringify({ version: 1, scope: 'canonical', evaluation: { ...evaluation, gate, boardSha256: input.board.sha256 } }))
    return { evaluation, gate, evidenceRelativePath }
  }
  const resolve = internals.createVideoStartReferenceResolver({ ...options,
    generateKeyframe: async input => {
      generated.push(input)
      const reference = input.repairRevision ? repaired : rejected
      return { ok: true, referenceImage: reference, keyframe: { sha256: reference.sha256 } }
    },
    reviewPreparedPose: input => reviewPreparedPoseWithRepair({ dataDir, run, canonical, actionId: 'jumping', ...input,
      review: reviewInput => internals.reviewPreparedActionPose({ dataDir, run, canonical, actionId: 'jumping', ...reviewInput, requestEvaluation }) })
  })
  const approved = await resolve()
  assert.equal(approved.sha256, repaired.sha256)
  assert.equal(generated.length, 2, 'initial generation and exactly one directed repair')
  assert.equal(generated[1].allowSoftIdentityRetry, false)
  assert.match(generated[1].requestedChanges.join(' '), /outline.*shading.*palette/)
  assert.deepEqual(evaluated.map(input => input.qa.poseIntent), ['jump-crouch', 'jump-crouch'])
  assert.equal(approved.visualApprovalArtifacts.length, 10)
  for (const reference of references) assert.equal(sha(path.join(dataDir, reference.relativePath)), reference.sha256)
  const rejectedVerdict = approved.visualApprovalArtifacts.find(artifact => artifact.role.endsWith('-rejected-verdict'))
  assert.equal(JSON.parse(fs.readFileSync(rejectedVerdict.path)).result.gate.ok, false)
  const restore = internals.createVideoStartReferenceResolver({ ...options,
    generateKeyframe: async () => assert.fail('approved repair must restore before generation'),
    reviewPreparedPose: async () => assert.fail('approved repair must not be rescored') })
  const restored = await restore()
  assert.equal(restored.sha256, repaired.sha256)
  assert.equal(restored.sourceStageReused, true)
  assert.equal(restored.visualApprovalArtifacts.length, 11, 'restored approval adds original evaluator evidence')
  for (const artifact of restored.visualApprovalArtifacts) assert.equal(sha(artifact.path), artifact.sha256)
  const repairArtifacts = artifacts => artifacts.filter(artifact => artifact.role.includes('-pose-repair-'))
  assert.deepEqual(repairArtifacts(restored.visualApprovalArtifacts), repairArtifacts(approved.visualApprovalArtifacts))
  fs.appendFileSync(rejectedVerdict.path, 'changed')
  assert.equal(await internals.resolveReviewedJumpCrouch(options), null, 'changed repair audit refuses source reuse')
})

for (const actionId of ['jumping', 'running']) test(`${actionId} start review receives a regeneration callback bound to its original conditioning`, async () => {
  const calls = []
  const canonical = { relativePath: 'canonical.png', sha256: 'a'.repeat(64) }
  const resolve = hostModelBridgeModule.__testInternals.createVideoStartReferenceResolver({
    dataDir: '/data', run: { runId: 'directed-repair' }, settings: {}, action: { actionId }, canonical, prepareJump: true, prepareFocusedWork: true,
    generateKeyframe: async input => { calls.push(input); return { ok: true, referenceImage: { relativePath: `${calls.length}.png` }, keyframe: { sha256: String(calls.length).repeat(64) } } },
    reviewPreparedPose: async ({ reference, keyframeRole, regenerate }) => {
      assert.equal(keyframeRole, 'start')
      assert.equal(reference.sha256, '1'.repeat(64))
      const repaired = await regenerate({ repairRevision: 'pose-repair-1234', requestedChanges: ['preserve outline weight'], allowSoftIdentityRetry: false })
      return { ...repaired, approved: true }
    }
  })
  const first = await resolve()
  assert.equal(await resolve(), first)
  assert.equal(first.sha256, '2'.repeat(64))
  assert.equal(first.approved, true)
  assert.equal(calls.length, 2)
  assert.equal(calls[1].referenceImages[0].sha256, canonical.sha256)
  assert.equal(calls[1].allowSoftIdentityRetry, false)
  assert.deepEqual(calls[1].requestedChanges, ['preserve outline weight'])
})

for (const actionId of ['jumping', 'running']) test(`${actionId} peak repair preserves conditioning and rejects a duplicate contact pose`, async () => {
  const calls = []
  const start = { relativePath: 'contact.png', sha256: 'b'.repeat(64) }
  const makeResolver = actionId === 'jumping' ? hostModelBridgeModule.__testInternals.createJumpPeakReferenceResolver : hostModelBridgeModule.__testInternals.createWorkPeakReferenceResolver
  const resolver = makeResolver({ dataDir: '/data', run: { runId: 'repair-peak' }, settings: {}, action: { actionId },
    canonical: { relativePath: 'canonical.png', sha256: 'a'.repeat(64) }, resolveStart: async () => start,
    createConditioningBoard: async () => ({ path: '/data/board.png' }),
    generateKeyframe: async input => { calls.push(input); return { ok: true, referenceImage: { relativePath: 'peak.png' }, keyframe: { sha256: calls.length === 1 ? 'c'.repeat(64) : start.sha256 } } },
    reviewPreparedPose: async ({ regenerate }) => regenerate({ repairRevision: 'pose-repair-1234', requestedChanges: ['keep original texture'], allowSoftIdentityRetry: false }) })
  await assert.rejects(resolver(), { code: 'action_peak_frame_rejected' })
  assert.equal(calls.length, 2)
  assert.equal(calls[1].referenceImages[0].sha256, start.sha256)
  assert.equal(calls[1].qualityReferenceImages[0].sha256, 'a'.repeat(64))
  assert.equal(calls[1].allowSoftIdentityRetry, false)
})

test('image work source visual rejection stops contact and lift propagation after technical approval', async () => {
  const rejection = Object.assign(new Error('source style drift'), { code: 'action_pose_visual_gate_failed' })
  let reviews = 0
  const options = { dataDir: '/data', run: { runId: 'source-review' }, settings: {},
    action: { actionId: 'running' }, canonical: { relativePath: 'canonical.png' },
    generateKeyframe: async () => ({ ok: true, referenceImage: { relativePath: 'pose.png' }, keyframe: { sha256: 'b'.repeat(64) } }),
    reviewPreparedPose: async ({ reference, keyframeRole }) => {
      reviews++
      assert.equal(reference.sha256, 'b'.repeat(64))
      assert.ok(['start', 'peak'].includes(keyframeRole))
      throw rejection
    }
  }
  const contact = hostModelBridgeModule.__testInternals.createVideoStartReferenceResolver(options)
  await assert.rejects(contact(), error => error === rejection)
  await assert.rejects(contact(), error => error === rejection)
  assert.equal(reviews, 1, 'cached rejection must not pay for another review')
  const peak = hostModelBridgeModule.__testInternals.createWorkPeakReferenceResolver({ ...options,
    resolveStart: async () => ({ relativePath: 'contact.png' }),
    createConditioningBoard: async () => ({ path: '/data/board.png' }) })
  await assert.rejects(peak(), error => error === rejection)
  assert.equal(reviews, 2)
})

test('work source review binds real pose/canonical pixels and retains rejected and accepted verdicts', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-work-source-review-'))
  const sha = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
  for (const [name, color] of [['canonical.png', '#f96'], ['pose.png', '#f86']]) {
    await sharp({ create: { width: 64, height: 64, channels: 4, background: color } }).png().toFile(path.join(dataDir, name))
  }
  const canonical = { relativePath: 'canonical.png', sha256: sha(path.join(dataDir, 'canonical.png')) }
  const reference = { relativePath: 'pose.png', sha256: sha(path.join(dataDir, 'pose.png')) }
  const options = { dataDir, run: { runId: 'source-review' }, canonical, reference }
  const calls = []
  const rejected = { gate: { ok: false, failures: ['visual-score-style-below-minimum'] }, evaluation: { scores: { style: 60 } } }
  await assert.rejects(hostModelBridgeModule.__testInternals.reviewPreparedWorkPose({ ...options, keyframeRole: 'start',
    requestEvaluation: async input => { calls.push(input); return rejected } }), error => {
    assert.equal(error.code, 'action_pose_visual_gate_failed')
    const verdict = JSON.parse(fs.readFileSync(path.join(dataDir, error.evidenceRelativePath)))
    assert.equal(verdict.poseSha256, reference.sha256)
    assert.equal(verdict.canonicalSha256, canonical.sha256)
    assert.equal(sha(path.join(dataDir, verdict.poseRelativePath)), reference.sha256, 'rejected source bytes must survive keyframe path reuse')
    assert.deepEqual(verdict.result, rejected)
    return true
  })
  const approved = await hostModelBridgeModule.__testInternals.reviewPreparedWorkPose({ ...options, keyframeRole: 'peak',
    requestEvaluation: async input => { calls.push(input); return { gate: { ok: true } } } })
  assert.deepEqual(calls.map(input => [input.scope, input.qa.poseIntent]), [['canonical', 'work-contact'], ['canonical', 'work-lift']])
  assert.equal(approved.visualApprovalArtifacts.length, 3)
  assert.notEqual(approved.relativePath, reference.relativePath, 'approved conditioning must use candidate-owned bytes')
  assert.equal(sha(path.join(dataDir, approved.relativePath)), reference.sha256)
  for (const artifact of approved.visualApprovalArtifacts) assert.equal(sha(artifact.path), artifact.sha256)
  for (const input of calls) {
    assert.equal(sha(path.join(dataDir, input.board.relativePath)), input.board.sha256)
    assert.deepEqual(input.board.regions.map(region => region.regionId), ['source', 'work-pose'])
  }
  await assert.rejects(hostModelBridgeModule.__testInternals.reviewPreparedWorkPose({ ...options, keyframeRole: 'start',
    requestEvaluation: async () => assert.fail('unchanged rejected board must not be rescored') }), { code: 'action_pose_visual_gate_failed' })
  const refusal = Object.assign(new Error('budget exhausted'), { code: 'hatch_pet_evaluator_call_budget_exhausted' })
  await assert.rejects(hostModelBridgeModule.__testInternals.reviewPreparedWorkPose({ ...options, run: { runId: 'source-budget' }, keyframeRole: 'start',
    requestEvaluation: async () => { throw refusal } }), error => error === refusal)
  await assert.rejects(hostModelBridgeModule.__testInternals.reviewPreparedWorkPose({ ...options, run: { runId: 'source-mutation' }, keyframeRole: 'start',
    requestEvaluation: async () => { fs.appendFileSync(path.join(dataDir, 'pose.png'), 'changed'); return { gate: { ok: true } } } }),
  { code: 'action_pose_source_changed' })
  assert.equal(sha(path.join(dataDir, approved.relativePath)), reference.sha256, 'later provider path reuse cannot change approved conditioning bytes')
})

test('jump source review retains exact pixels and refused verdicts before later generation', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-jump-source-review-'))
  const sha = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
  for (const [name, color] of [['canonical.png', '#f96'], ['pose.png', '#f86']]) {
    await sharp({ create: { width: 64, height: 64, channels: 4, background: color } }).png().toFile(path.join(dataDir, name))
  }
  const canonical = { relativePath: 'canonical.png', sha256: sha(path.join(dataDir, 'canonical.png')) }
  const reference = { relativePath: 'pose.png', sha256: sha(path.join(dataDir, 'pose.png')) }
  const options = { dataDir, run: { runId: 'jump-source' }, actionId: 'jumping', canonical, reference }
  const review = hostModelBridgeModule.__testInternals.reviewPreparedActionPose
  const calls = []
  const rejected = { gate: { ok: false, failures: ['visual-score-style-below-minimum'] } }
  let verdictPath
  await assert.rejects(review({ ...options, keyframeRole: 'start', requestEvaluation: async input => { calls.push(input); return rejected } }), error => {
    assert.equal(error.code, 'action_pose_visual_gate_failed')
    verdictPath = path.join(dataDir, error.evidenceRelativePath)
    const verdict = JSON.parse(fs.readFileSync(verdictPath))
    assert.equal(verdict.poseIntent, 'jump-crouch')
    assert.equal(verdict.canonicalSha256, canonical.sha256)
    assert.equal(sha(path.join(dataDir, verdict.poseRelativePath)), reference.sha256)
    assert.deepEqual(verdict.result, rejected)
    return true
  })
  await assert.rejects(review({ ...options, keyframeRole: 'start', requestEvaluation: async () => assert.fail('no unchanged rejected-board rescore') }), { code: 'action_pose_visual_gate_failed' })
  const approved = await review({ ...options, keyframeRole: 'peak', requestEvaluation: async input => { calls.push(input); return { gate: { ok: true } } } })
  assert.deepEqual(calls.map(input => [input.scope, input.qa.poseIntent]), [['canonical', 'jump-crouch'], ['canonical', 'jump-apex']])
  for (const input of calls) {
    assert.deepEqual(input.board.regions.map(region => region.regionId), ['source', 'jump-pose'])
    assert.equal(sha(path.join(dataDir, input.board.relativePath)), input.board.sha256)
  }
  assert.notEqual(approved.relativePath, reference.relativePath)
  assert.equal(approved.visualApprovalArtifacts.length, 3)
  for (const artifact of approved.visualApprovalArtifacts) assert.equal(sha(artifact.path), artifact.sha256)
  fs.writeFileSync(path.join(dataDir, reference.relativePath), 'later provider overwrite')
  assert.equal(sha(path.join(dataDir, approved.relativePath)), reference.sha256)
  assert.equal(JSON.parse(fs.readFileSync(verdictPath)).result.gate.ok, false)
})

for (const perceptual of [false, true]) test(`approved jump crouch restore verifies pixels, board, original verdict and ${perceptual ? 'perceptual' : 'legacy'} thresholds before reuse`, async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-jump-crouch-resume-'))
  const sha = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
  for (const name of ['canonical.png', 'crouch.png']) await sharp(Buffer.from('<svg width="128" height="128"><ellipse cx="64" cy="70" rx="30" ry="40" fill="#ffb344"/></svg>')).png().toFile(path.join(dataDir, name))
  const canonical = { relativePath: 'canonical.png', sha256: sha(path.join(dataDir, 'canonical.png')) }
  const reference = { relativePath: 'crouch.png', sha256: sha(path.join(dataDir, 'crouch.png')) }
  const run = { runId: 'resume-crouch' }, action = { actionId: 'jumping', animationType: 'vertical_bounce' }
  const evaluation = { schemaVersion: 1, recommendation: 'pass', confidence: 0.97,
    scores: perceptual
      ? { identity: 89, silhouette: 72, smallScale: 78, completeness: 92, style: 74, overall: 80 }
      : { identity: 96, silhouette: 94, smallScale: 93, completeness: 98, style: 96, overall: 95 },
    defects: perceptual ? [{ code: 'silhouette-inconsistent', severity: 'major', regionId: 'jump-pose' }] : [] }
  const gate = perceptual
    ? require('../../apps/desktop/src/services/hatch-pet-sprite-evaluator').evaluateVisualGate({
      scope: 'canonical', ...evaluation, poseIntent: 'jump-crouch',
      profile: getQualityFirstQualityProfile(), regions: [{ regionId: 'jump-pose' }]
    })
    : { version: 1, scope: 'canonical', ok: true, outcome: 'pass', failures: [] }
  assert.equal(gate.ok, true)
  const approved = await hostModelBridgeModule.__testInternals.reviewPreparedActionPose({ dataDir, run, canonical, reference, keyframeRole: 'start', actionId: 'jumping',
    requestEvaluation: async input => {
      const evidenceRelativePath = perceptual
        ? require('../../apps/desktop/src/services/hatch-pet-sprite-evaluator').recordSpriteEvaluation({ dataDir, runId: run.runId, scope: 'canonical', evidenceId: input.board.sha256, evaluation: { ...evaluation, gate, boardSha256: input.board.sha256 } })
        : `runs/${run.runId}/evaluations/canonical/${input.board.sha256}.json`
      const evidencePath = path.join(dataDir, evidenceRelativePath); fs.mkdirSync(path.dirname(evidencePath), { recursive: true })
      if (!perceptual) fs.writeFileSync(evidencePath, JSON.stringify({ version: 1, scope: 'canonical', evaluation: { ...evaluation, gate, boardSha256: input.board.sha256 } }))
      return { evaluation, gate, evidenceRelativePath }
    } })
  const restore = hostModelBridgeModule.__testInternals.resolveReviewedJumpCrouch
  const options = { dataDir, run, canonical, action }
  const restored = await restore(options)
  assert.equal(restored.sha256, reference.sha256)
  assert.equal(restored.relativePath, approved.relativePath)
  assert.equal(restored.sourceStageReused, true)
  assert.equal(restored.visualApprovalArtifacts.length, 4)
  for (const artifact of restored.visualApprovalArtifacts) assert.equal(sha(artifact.path), artifact.sha256)
  const resolve = hostModelBridgeModule.__testInternals.createVideoStartReferenceResolver({ ...options, settings: {}, prepareJump: true,
    generateKeyframe: async () => assert.fail('reviewed crouch must precede Provider dispatch'), reviewPreparedPose: async () => assert.fail('no unchanged approved-source paid rescore') })
  const [first, second] = await Promise.all([resolve(), resolve()]); assert.equal(first, second); assert.equal(first.sourceStageReused, true)
  assert.equal(await restore({ ...options, canonical: { ...canonical, sha256: 'a'.repeat(64) } }), null)
  const verdictPath = approved.visualApprovalArtifacts.find(v => v.role.endsWith('verdict')).path
  const originalVerdict = fs.readFileSync(verdictPath)
  const verdict = JSON.parse(originalVerdict)
  const evidencePath = path.join(dataDir, verdict.result.evidenceRelativePath)
  const originalEvidence = fs.readFileSync(evidencePath)
  for (const mutate of [
    v => { v.result.gate.ok = false },
    v => { v.result.evaluation.scores.identity = 10 },
    v => { v.result.evaluation.defects = [{ code: 'identity-drift', severity: 'major', regionId: 'jump-pose' }] },
    v => { v.poseIntent = 'work-contact' },
    v => { v.boardSha256 = 'b'.repeat(64) },
    v => { v.poseRelativePath = '../outside.png' }
  ]) {
    const altered = JSON.parse(originalVerdict); mutate(altered); fs.writeFileSync(verdictPath, JSON.stringify(altered))
    assert.equal(await restore(options), null)
  }
  fs.writeFileSync(verdictPath, originalVerdict)
  fs.writeFileSync(evidencePath, '{}'); assert.equal(await restore(options), null); fs.writeFileSync(evidencePath, originalEvidence)
  fs.renameSync(evidencePath, `${evidencePath}.held`); assert.equal(await restore(options), null); fs.renameSync(`${evidencePath}.held`, evidencePath)
  // Matching records still cannot authorize a source below its policy's floor.
  const lowVerdict = JSON.parse(originalVerdict), lowEvidence = JSON.parse(originalEvidence)
  const score = perceptual ? 'overall' : 'identity'
  lowVerdict.result.evaluation.scores[score] = lowEvidence.evaluation.scores[score] = perceptual ? 79 : 89
  fs.writeFileSync(verdictPath, JSON.stringify(lowVerdict)); fs.writeFileSync(evidencePath, JSON.stringify(lowEvidence))
  assert.equal(await restore(options), null)
  fs.writeFileSync(verdictPath, originalVerdict); fs.writeFileSync(evidencePath, originalEvidence)
  const boardPath = approved.visualApprovalArtifacts.find(v => v.role.endsWith('board')).path
  const originalBoard = fs.readFileSync(boardPath)
  fs.appendFileSync(boardPath, 'mutated'); assert.equal(await restore(options), null); fs.writeFileSync(boardPath, originalBoard)
  const retained = path.join(dataDir, approved.relativePath); fs.appendFileSync(retained, 'mutated'); assert.equal(await restore(options), null)
})

test('jump crouch recovery rejects technical failures and falls back to one fresh reviewed start', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-jump-crouch-technical-'))
  const sha = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
  await sharp({ create: { width: 128, height: 128, channels: 4, background: '#ffb344' } }).png().toFile(path.join(dataDir, 'opaque.png'))
  const canonical = { relativePath: 'opaque.png', sha256: sha(path.join(dataDir, 'opaque.png')) }
  const run = { runId: 'technical-crouch' }, action = { actionId: 'jumping' }
  const evaluation = { schemaVersion: 1, recommendation: 'pass', confidence: 0.97,
    scores: { identity: 96, silhouette: 94, smallScale: 93, completeness: 98, style: 96, overall: 95 }, defects: [] }
  const gate = { version: 1, scope: 'canonical', ok: true, outcome: 'pass', failures: [] }
  const internals = hostModelBridgeModule.__testInternals
  await internals.reviewPreparedActionPose({ dataDir, run, canonical, reference: canonical, keyframeRole: 'start', actionId: 'jumping',
    requestEvaluation: async input => {
      const evidenceRelativePath = `runs/${run.runId}/evaluations/canonical/${input.board.sha256}.json`
      const evidencePath = path.join(dataDir, evidenceRelativePath); fs.mkdirSync(path.dirname(evidencePath), { recursive: true })
      fs.writeFileSync(evidencePath, JSON.stringify({ version: 1, scope: 'canonical', evaluation: { ...evaluation, gate, boardSha256: input.board.sha256 } }))
      return { evaluation, gate, evidenceRelativePath }
    } })
  assert.equal(await internals.resolveReviewedJumpCrouch({ dataDir, run, canonical, action }), null)
  let generated = 0, reviewed = 0
  const resolve = internals.createVideoStartReferenceResolver({ dataDir, run, canonical, action, settings: {}, prepareJump: true,
    generateKeyframe: async () => { generated++; return { ok: true, referenceImage: { relativePath: 'fresh.png' }, keyframe: { sha256: 'a'.repeat(64) } } },
    reviewPreparedPose: async ({ reference }) => { reviewed++; return reference } })
  const [first, second] = await Promise.all([resolve(), resolve()])
  assert.equal(first, second); assert.equal(first.relativePath, 'fresh.png'); assert.equal(generated, 1); assert.equal(reviewed, 1)
})

test('approved apex recovery verifies its own stage evidence before dispatch and memoizes without paid regeneration', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-jump-apex-resume-'))
  const sha = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
  for (const [name, color] of [['canonical.png', '#ffb344'], ['apex.png', '#ffb345']]) await sharp(Buffer.from(`<svg width="128" height="128"><ellipse cx="64" cy="70" rx="30" ry="40" fill="${color}"/></svg>`)).png().toFile(path.join(dataDir, name))
  const canonical = { relativePath: 'canonical.png', sha256: sha(path.join(dataDir, 'canonical.png')) }
  const reference = { relativePath: 'apex.png', sha256: sha(path.join(dataDir, 'apex.png')) }
  const run = { runId: 'resume-apex' }, action = { actionId: 'jumping' }, internals = hostModelBridgeModule.__testInternals
  const evaluation = { schemaVersion: 1, recommendation: 'pass', confidence: 0.99,
    scores: { identity: 97, silhouette: 95, smallScale: 96, completeness: 100, style: 98, overall: 96 }, defects: [] }
  const gate = { version: 1, scope: 'canonical', ok: true, outcome: 'pass', failures: [] }
  const approved = await internals.reviewPreparedActionPose({ dataDir, run, canonical, reference, keyframeRole: 'peak', actionId: 'jumping',
    requestEvaluation: async input => {
      const evidenceRelativePath = `runs/${run.runId}/evaluations/canonical/${input.board.sha256}.json`
      const file = path.join(dataDir, evidenceRelativePath); fs.mkdirSync(path.dirname(file), { recursive: true })
      fs.writeFileSync(file, JSON.stringify({ version: 1, scope: 'canonical', evaluation: { ...evaluation, gate, boardSha256: input.board.sha256 } }))
      return { evaluation, gate, evidenceRelativePath }
    } })
  assert.equal(await internals.resolveReviewedJumpCrouch({ dataDir, run, canonical, action }), null)
  const start = { ...canonical, sourceStageReused: true }
  const resolver = internals.createJumpPeakReferenceResolver({ dataDir, run, canonical, action, settings: {}, resolveStart: async () => start,
    generateKeyframe: async () => assert.fail('verified apex must precede Provider generation'),
    reviewPreparedPose: async () => assert.fail('no approved source paid rescore') })
  const [first, second] = await Promise.all([resolver(), resolver()]); assert.equal(first, second)
  assert.equal(first.relativePath, approved.relativePath); assert.equal(first.sha256, reference.sha256); assert.equal(first.sourceStageReused, true)
  assert.equal(first.conditioningSource, start); assert.equal(first.visualApprovalArtifacts.length, 4)
  for (const artifact of first.visualApprovalArtifacts) assert.equal(sha(artifact.path), artifact.sha256)
  const verdictPath = approved.visualApprovalArtifacts.find(v => v.role.endsWith('verdict')).path
  const original = fs.readFileSync(verdictPath), verdict = JSON.parse(original); verdict.poseIntent = 'jump-crouch'; fs.writeFileSync(verdictPath, JSON.stringify(verdict))
  assert.equal(await internals.resolveReviewedJumpPose({ dataDir, run, canonical, action, keyframeRole: 'peak' }), null)
  fs.writeFileSync(verdictPath, original)
  const samePose = internals.createJumpPeakReferenceResolver({ dataDir, run, canonical, action, settings: {}, resolveStart: async () => ({ ...start, sha256: reference.sha256 }),
    generateKeyframe: async () => ({ ok: false }) })
  await assert.rejects(samePose(), { code: 'action_peak_frame_rejected' })
})

test('image work resumes only its complete reviewed contact-lift pair without paid source dispatch', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-work-pair-resume-'))
  const sha = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
  const internals = hostModelBridgeModule.__testInternals
  const run = { runId: 'resume-work' }, action = { actionId: 'running', animationType: 'stationary_loop' }
  for (const [name, color] of [['canonical', '#ffb344'], ['contact', '#ffb345'], ['lift', '#ffb346'], ['unbound', '#ffb347']]) {
    await sharp(Buffer.from(`<svg width="128" height="128"><ellipse cx="64" cy="70" rx="30" ry="40" fill="${color}"/></svg>`)).png().toFile(path.join(dataDir, `${name}.png`))
  }
  const canonical = { relativePath: 'canonical.png', sha256: sha(path.join(dataDir, 'canonical.png')) }
  const evaluation = { schemaVersion: 1, recommendation: 'pass', confidence: 0.97,
    scores: { identity: 96, silhouette: 94, smallScale: 93, completeness: 98, style: 96, overall: 95 }, defects: [] }
  const gate = { version: 1, scope: 'canonical', ok: true, outcome: 'pass', failures: [] }
  const approve = async (name, keyframeRole) => internals.reviewPreparedWorkPose({ dataDir, run, canonical,
    reference: { relativePath: `${name}.png`, sha256: sha(path.join(dataDir, `${name}.png`)) }, keyframeRole,
    requestEvaluation: async input => {
      const evidenceRelativePath = `runs/${run.runId}/evaluations/canonical/${input.board.sha256}.json`
      const evidencePath = path.join(dataDir, evidenceRelativePath); fs.mkdirSync(path.dirname(evidencePath), { recursive: true })
      fs.writeFileSync(evidencePath, JSON.stringify({ version: 1, scope: 'canonical', evaluation: { ...evaluation, gate, boardSha256: input.board.sha256 } }))
      return { evaluation, gate, evidenceRelativePath }
    } })
  const contact = await approve('contact', 'start'), lift = await approve('lift', 'peak')
  await approve('unbound', 'start') // An unrelated older/other approval cannot replace the bound contact.
  const outputPath = path.join(dataDir, `runs/${run.runId}/references/running/action-reference-board.png`)
  const board = await require('../../examples/plugins/creator-studio/lib/action-reference-board').createWorkMotionReferenceBoard({ dataDir,
    canonicalPath: path.join(dataDir, canonical.relativePath), contactPath: path.join(dataDir, contact.relativePath),
    liftPath: path.join(dataDir, lift.relativePath), outputPath, metadata: { actionId: 'running' } })
  const options = { dataDir, run, canonical, action, settings: {} }
  const resolveStart = internals.createVideoStartReferenceResolver({ ...options, prepareFocusedWork: true,
    generateKeyframe: async () => assert.fail('complete reviewed work pair must precede Provider dispatch'),
    reviewPreparedPose: async () => assert.fail('approved work sources must not be paid-rescored') })
  const [start, sameStart] = await Promise.all([resolveStart(), resolveStart()])
  assert.equal(start, sameStart); assert.equal(start.sha256, contact.sha256); assert.equal(start.sourceStageReused, true)
  const resolvePeak = internals.createWorkPeakReferenceResolver({ ...options, resolveStart: async () => start,
    generateKeyframe: async () => assert.fail('complete reviewed lift must precede Provider dispatch'),
    createConditioningBoard: async () => assert.fail('restored pair already binds its sources'),
    reviewPreparedPose: async () => assert.fail('approved lift must not be paid-rescored') })
  const [peak, samePeak] = await Promise.all([resolvePeak(), resolvePeak()])
  assert.equal(peak, samePeak); assert.equal(peak.sha256, lift.sha256); assert.equal(peak.sourceStageReused, true)
  for (const ref of [start, peak]) {
    assert.equal(ref.visualApprovalArtifacts.length, 4)
    for (const artifact of ref.visualApprovalArtifacts) assert.equal(sha(artifact.path), artifact.sha256)
  }
  assert.equal(sha(outputPath), board.sha256, 'original reference board must remain unchanged')
  let videoGenerated = 0
  const video = internals.createVideoStartReferenceResolver({ ...options, videoDirectUse: true,
    generateKeyframe: async () => { videoGenerated++; return { ok: true, referenceImage: { relativePath: 'video.png' }, keyframe: { sha256: 'a'.repeat(64) } } } })
  assert.equal((await video()).relativePath, canonical.relativePath); assert.equal(videoGenerated, 0, 'video starts directly from the canonical reference')
  const mismatchedStart = internals.createWorkPeakReferenceResolver({ ...options,
    resolveStart: async () => ({ relativePath: 'unbound.png', sha256: sha(path.join(dataDir, 'unbound.png')) }),
    createConditioningBoard: async () => ({ path: '/data/fresh-conditioning.png' }), generateKeyframe: async () => ({ ok: false }) })
  await assert.rejects(mismatchedStart(), { code: 'action_peak_frame_rejected' })
  const restore = internals.resolveReviewedWorkPair
  assert.equal(await restore({ ...options, action: { actionId: 'review' } }), null)
  assert.equal(await restore({ ...options, canonical: { ...canonical, sha256: 'a'.repeat(64) } }), null)
  const metadata = fs.readFileSync(board.metadataPath)
  for (const mutate of [
    v => { v.referenceLayout = 'canonical-with-jump-motion' },
    v => { v.actionId = 'review' },
    v => { v.regions[1].sourceSha256 = v.regions[2].sourceSha256 },
    v => { v.regions[2].sourceSha256 = 'b'.repeat(64) },
    v => { v.regions.pop() }
  ]) {
    const v = JSON.parse(metadata); mutate(v); fs.writeFileSync(board.metadataPath, JSON.stringify(v))
    assert.equal(await restore(options), null)
  }
  fs.writeFileSync(board.metadataPath, metadata)
  for (const ref of [contact, lift]) {
    const verdictPath = ref.visualApprovalArtifacts.find(a => a.role.endsWith('verdict')).path
    const original = fs.readFileSync(verdictPath)
    assert.equal(JSON.parse(original).sourceContractVersion, 2)
    for (const mutate of [v => { v.result.gate.ok = false }, v => { v.poseIntent = 'jump-apex' }, v => { v.poseRelativePath = '../outside.png' }, v => { delete v.sourceContractVersion }, v => { v.sourceContractVersion = 1 }]) {
      const v = JSON.parse(original); mutate(v); fs.writeFileSync(verdictPath, JSON.stringify(v))
      assert.equal(await restore(options), null)
    }
    fs.writeFileSync(verdictPath, original)
    const posePath = path.join(dataDir, ref.relativePath), bytes = fs.readFileSync(posePath)
    fs.appendFileSync(posePath, 'changed'); assert.equal(await restore(options), null); fs.writeFileSync(posePath, bytes)
  }
  fs.appendFileSync(outputPath, 'changed'); assert.equal(await restore(options), null)
  let generated = 0, reviewed = 0
  const fallback = internals.createVideoStartReferenceResolver({ ...options, prepareFocusedWork: true,
    generateKeyframe: async () => { generated++; return { ok: true, referenceImage: { relativePath: 'fresh.png' }, keyframe: { sha256: 'a'.repeat(64) } } },
    reviewPreparedPose: async ({ reference }) => { reviewed++; return reference } })
  const [fresh, sameFresh] = await Promise.all([fallback(), fallback()])
  assert.equal(fresh, sameFresh); assert.equal(generated, 1); assert.equal(reviewed, 1)
})

test('image work restores its exact reviewed contact bound to the latest peak conditioning after lift failure', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-work-contact-resume-'))
  const sha = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
  const internals = hostModelBridgeModule.__testInternals
  const run = { runId: 'contact-resume' }, action = { actionId: 'running', animationType: 'stationary_loop' }
  for (const [name, color] of [['canonical', '#ffb344'], ['contact', '#ffb345']]) {
    await sharp(Buffer.from(`<svg width="128" height="128"><ellipse cx="64" cy="70" rx="30" ry="40" fill="${color}"/></svg>`)).png().toFile(path.join(dataDir, `${name}.png`))
  }
  const canonical = { relativePath: 'canonical.png', sha256: sha(path.join(dataDir, 'canonical.png')) }
  const contact = await internals.reviewPreparedWorkPose({ dataDir, run, canonical, keyframeRole: 'start',
    reference: { relativePath: 'contact.png', sha256: sha(path.join(dataDir, 'contact.png')) }, requestEvaluation: async input => {
      const evaluation = { schemaVersion: 1, recommendation: 'pass', confidence: 0.91,
        scores: { identity: 93, silhouette: 92, smallScale: 88, completeness: 98, style: 94, overall: 92 }, defects: [] }
      const gate = { version: 1, scope: 'canonical', ok: true, outcome: 'pass', failures: [] }
      const evidenceRelativePath = `runs/${run.runId}/evaluations/canonical/${input.board.sha256}.json`
      const evidencePath = path.join(dataDir, evidenceRelativePath); fs.mkdirSync(path.dirname(evidencePath), { recursive: true })
      fs.writeFileSync(evidencePath, JSON.stringify({ version: 1, scope: 'canonical', evaluation: { ...evaluation, gate, boardSha256: input.board.sha256 } }))
      return { evaluation, gate, evidenceRelativePath }
    } })
  const board = await require('../../examples/plugins/creator-studio/lib/action-reference-board').createWorkPeakReferenceBoard({ dataDir,
    canonicalPath: path.join(dataDir, canonical.relativePath), contactPath: contact.path,
    outputPath: path.join(dataDir, `runs/${run.runId}/references/running/peak-conditioning-board.png`), metadata: { actionId: 'running' } })
  const options = { dataDir, run, canonical, action, settings: {}, prepareFocusedWork: true,
    generateKeyframe: async () => assert.fail('bound passing contact must survive missing/rejected lift'),
    reviewPreparedPose: async () => assert.fail('unchanged passing contact must not be paid-rescored') }
  const resolve = internals.createVideoStartReferenceResolver(options)
  const [first, second] = await Promise.all([resolve(), resolve()])
  assert.equal(first, second); assert.equal(first.sha256, contact.sha256); assert.equal(first.sourceStageReused, true)
  assert.equal(first.visualApprovalArtifacts.length, 4)
  for (const artifact of first.visualApprovalArtifacts) assert.equal(sha(artifact.path), artifact.sha256)
  assert.equal(sha(board.path), board.sha256)
  const fallback = async () => {
    let generated = 0
    const resolver = internals.createVideoStartReferenceResolver({ ...options, generateKeyframe: async () => {
      generated++; return { ok: true, referenceImage: { relativePath: 'fresh.png' }, keyframe: { sha256: 'a'.repeat(64) } }
    }, reviewPreparedPose: async ({ reference }) => reference })
    const [a, b] = await Promise.all([resolver(), resolver()]); assert.equal(a, b); assert.equal(a.relativePath, 'fresh.png'); assert.equal(generated, 1)
  }
  const metadata = fs.readFileSync(board.metadataPath)
  for (const mutate of [v => { v.referenceLayout = 'canonical-with-work-motion' }, v => { v.actionId = 'review' },
    v => { v.regions[0].sourceSha256 = 'a'.repeat(64) }, v => { v.regions[1].sourceSha256 = 'b'.repeat(64) }, v => { v.regions.pop() }]) {
    const v = JSON.parse(metadata); mutate(v); fs.writeFileSync(board.metadataPath, JSON.stringify(v)); await fallback()
  }
  fs.writeFileSync(board.metadataPath, metadata)
  const verdictPath = contact.visualApprovalArtifacts.find(a => a.role.endsWith('verdict')).path
  const verdictBytes = fs.readFileSync(verdictPath), verdict = JSON.parse(verdictBytes)
  verdict.sourceContractVersion = 1; fs.writeFileSync(verdictPath, JSON.stringify(verdict)); await fallback(); fs.writeFileSync(verdictPath, verdictBytes)
  fs.appendFileSync(board.path, 'changed'); await fallback()
})

test('running video prepares one QA-approved contact pose for all candidates and keeps idle unchanged', async () => {
  const canonical = { relativePath: 'canonical.png', sha256: 'a'.repeat(64) }
  const calls = []
  const resolveStart = hostModelBridgeModule.__testInternals.createVideoStartReferenceResolver({
    dataDir: '/data', run: { runId: 'pose-run' }, settings: { model: 'gpt-image-2', timeoutMs: 120000 },
    action: { actionId: 'running-right', movingParts: ['locomotion limbs'], framePlan: ['right-facing first contact'] }, canonical,
    generateKeyframe: async (input) => {
      calls.push(input)
      return { ok: true, referenceImage: { relativePath: 'start.png' }, keyframe: { sha256: 'b'.repeat(64) } }
    }
  })
  const [first, second] = await Promise.all([resolveStart(), resolveStart()])
  assert.equal(calls.length, 1)
  assert.equal(first, second)
  assert.equal(first.relativePath, 'start.png')
  assert.equal(first.sha256, 'b'.repeat(64))
  assert.equal(calls[0].keyframeRole, 'start')
  assert.equal(calls[0].referenceImages[0].relativePath, canonical.relativePath)
  assert.match(calls[0].action.viewDirection, /right-facing.*side/i)
  assert.match(calls[0].action.animatedParts.join(' '), /source.*locomotion limbs.*biped or quadruped/i)
  assert.match(calls[0].action.forbiddenMotion.join(' '), /front-facing rotation.*wing flap.*blink/i)
  assert.equal(calls[0].action.animationType, 'locomotion_loop')
  const posePrompt = require('../../examples/plugins/creator-studio/lib/anchor-prompt-builder').buildActionKeyframePrompt(calls[0]).prompt
  assert.doesNotMatch(posePrompt, /both locomotion legs|both legs and feet/i)
  assert.match(posePrompt, /head.*side profile/i)
  const resolveIdle = hostModelBridgeModule.__testInternals.createVideoStartReferenceResolver({ action: { actionId: 'idle' }, canonical,
    generateKeyframe: async () => { throw new Error('idle must not generate a pose') } })
  assert.equal(await resolveIdle(), canonical)
})

test('optional video actions start from the verified default idle without generating an extra pose', async () => {
  const canonical = { relativePath: 'canonical.png', sha256: 'a'.repeat(64) }
  const idle = { relativePath: 'idle/01.png', sha256: 'b'.repeat(64) }
  const resolver = hostModelBridgeModule.__testInternals.createVideoStartReferenceResolver({
    action: { actionId: 'waving' }, canonical, videoDirectUse: true, defaultReference: async () => idle,
    generateKeyframe: async () => assert.fail('video continuation must not generate a still pose')
  })
  assert.deepEqual(await resolver(), idle)
})

test('running start preparation uses canonical pixels without reintroducing the resting-pose character narrative', async () => {
  let input
  const resolveStart = hostModelBridgeModule.__testInternals.createVideoStartReferenceResolver({
    dataDir: '/data', run: { runId: 'rest-conflict', generationTask: { characterBrief: 'Two wings resting by its sides, facing forward.' } },
    settings: {}, action: { actionId: 'running-right' }, canonical: { relativePath: 'canonical.png' },
    generateKeyframe: async (value) => {
      input = value
      return { ok: true, referenceImage: { relativePath: 'start.png' }, keyframe: { sha256: 'b'.repeat(64) } }
    }
  })
  await resolveStart()
  assert.deepEqual(input.appearanceIntent, [])
})

test('image jumping prepares a grounded crouch instead of reusing a raised greeting paw', async () => {
  let input
  const canonical = { relativePath: 'canonical.png', sha256: 'a'.repeat(64) }
  const resolve = hostModelBridgeModule.__testInternals.createVideoStartReferenceResolver({
    dataDir: '/data', run: { runId: 'jump-crouch' }, settings: {}, prepareJump: true,
    action: { actionId: 'jumping' }, canonical,
    generateKeyframe: async value => { input = value; return { ok: true, referenceImage: { relativePath: 'crouch.png' }, keyframe: { sha256: 'b'.repeat(64) } } }
  })
  assert.equal((await resolve()).relativePath, 'crouch.png')
  const prompt = require('../../examples/plugins/creator-studio/lib/anchor-prompt-builder').buildActionKeyframePrompt({
    ...input, qualityGuidance: { reasonCounts: { 'identity-drift': 1 } }
  }).prompt
  assert.match(prompt, /crouch.*feet.*planted/i)
  assert.match(prompt, /bend.*front elbows.*rear hocks/i)
  assert.match(prompt, /lower chest and pelvis.*planted feet/i)
  assert.match(prompt, /without shrinking head or torso/i)
  for (const model of ['gpt-image-2', 'imagen-4']) {
    for (const qualityGuidance of [null, { reasonCounts: { 'identity-drift': 1 } }]) {
      const compiled = require('../../examples/plugins/creator-studio/lib/anchor-prompt-builder').buildActionKeyframePrompt({ ...input, model, qualityGuidance }).prompt
      const moment = compiled.split('CHANGE\n')[1].split('\n\n')[0]
      assert.match(moment, /front elbows.*rear hocks/i)
      assert.match(moment, /not.*upright seated chest/i)
    }
  }
  const generic = require('../../examples/plugins/creator-studio/lib/action-semantics').getKeyframePoseInstruction({ action: { actionId: 'jumping', animationType: 'vertical_bounce' } })
  assert.equal(generic, 'Pose: grounded anticipation pose at the original baseline, full body visible and ready to jump.')
  assert.match(prompt, /lower.*greeting.*appendage|greeting.*appendage.*lower/i)
  assert.doesNotMatch(prompt, /same body proportions and silhouette|exact species, silhouette/i)
  assert.match(prompt, /ACTION PLAN controls.*pose/i)
  const video = hostModelBridgeModule.__testInternals.createVideoStartReferenceResolver({ action: { actionId: 'jumping' }, canonical,
    generateKeyframe: async () => assert.fail('video jump route remains unchanged') })
  assert.equal(await video(), canonical)
})

test('jump apex preparation follows the crouch and requires articulated tucked supports before sheets', async () => {
  const calls = []
  const options = { dataDir: '/data', run: { runId: 'jump-apex' }, settings: { model: 'gpt-image-2' }, action: { actionId: 'jumping' },
    canonical: { relativePath: 'canonical.png' }, resolveStart: async () => ({ relativePath: 'crouch.png', sha256: 'b'.repeat(64) }),
    createConditioningBoard: async input => { assert.equal(input.contactPath, '/data/crouch.png'); return { relativePath: 'board.png', path: '/data/board.png' } },
    generateKeyframe: async input => { calls.push(input); return { ok: true, referenceImage: { relativePath: 'apex.png' }, keyframe: { sha256: 'c'.repeat(64) } } } }
  const resolve = hostModelBridgeModule.__testInternals.createJumpPeakReferenceResolver(options)
  const [first, second] = await Promise.all([resolve(), resolve()])
  assert.equal(first, second)
  assert.equal(calls.length, 1)
  assert.equal(first.sha256, 'c'.repeat(64))
  assert.equal(calls[0].referenceImages.length, 1)
  assert.equal(calls[0].referenceImages[0].relativePath, 'crouch.png')
  assert.equal(calls[0].referenceImages[0].sha256, 'b'.repeat(64))
  assert.equal(first.conditioningSource.sha256, 'b'.repeat(64))
  assert.equal(calls[0].qualityReferenceImages[0].relativePath, 'canonical.png')
  const prompt = require('../../examples/plugins/creator-studio/lib/anchor-prompt-builder').buildActionKeyframePrompt(calls[0]).prompt
  assert.match(prompt, /fold.*existing.*support.*limbs.*beneath/i)
  assert.match(prompt, /skull width.*torso length/i)
  assert.match(prompt, /attached grounded crouch.*starting pose/i)
  for (const model of ['gpt-image-2', 'gpt-image-2.5']) for (const qualityGuidance of [null, { reasonCounts: { 'identity-drift': 1 } }]) {
    const { prompt: compiled } = require('../../examples/plugins/creator-studio/lib/anchor-prompt-builder').buildActionKeyframePrompt({ ...calls[0], model, qualityGuidance })
    const change = compiled.split('CHANGE\n')[1].split('\n\n')[0]
    const composition = compiled.split('COMPOSITION\n')[1].split('\n\n')[0]
    assert.match(change, /edit only.*existing.*joints/i)
    assert.match(change, /head.*torso.*tail.*pixels.*positions.*scale/i)
    assert.match(change, /flex front elbows/i)
    assert.doesNotMatch(change, /full body clearly above/)
    assert.match(composition, /same canvas framing.*crouch/i)
    assert.doesNotMatch(composition, /78%|lower center/)
  }
  const generic = require('../../examples/plugins/creator-studio/lib/action-semantics').getKeyframePoseInstruction({ action: { actionId: 'jumping', animationType: 'vertical_bounce' }, keyframeRole: 'peak' })
  assert.equal(generic, 'Pose: airborne peak with the full body clearly above the starting baseline; preserve identity, scale, and horizontal root alignment so the final sequence can return to the same baseline.')
  assert.match(prompt, /keep.*existing.*forelimbs.*lowered/i)
  assert.doesNotMatch(prompt, /left 1024|right 512/i)
  assert.doesNotMatch(prompt, /feet planted|ready to push off/i)
  const failed = hostModelBridgeModule.__testInternals.createJumpPeakReferenceResolver({ ...options, generateKeyframe: async () => ({ ok: false }) })
  await assert.rejects(failed(), { code: 'action_peak_frame_rejected' })
  const duplicate = hostModelBridgeModule.__testInternals.createJumpPeakReferenceResolver({ ...options,
    resolveStart: async () => ({ relativePath: 'crouch.png', sha256: 'c'.repeat(64) }) })
  await assert.rejects(duplicate(), /distinct from its grounded crouch/)
  let reviews = 0
  const refusal = Object.assign(new Error('apex style drift'), { code: 'action_pose_visual_gate_failed' })
  const rejected = hostModelBridgeModule.__testInternals.createJumpPeakReferenceResolver({ ...options,
    reviewPreparedPose: async ({ reference, keyframeRole }) => { reviews++; assert.equal(keyframeRole, 'peak'); assert.equal(reference.conditioningSource.sha256, 'b'.repeat(64)); throw refusal } })
  await assert.rejects(rejected(), error => error === refusal)
  await assert.rejects(rejected(), error => error === refusal)
  assert.equal(reviews, 1, 'memoized apex refusal must not trigger another review')
})

for (const actionId of ['running', 'review']) test(`${actionId} prepares one held-task pose with the rigid tablet connected to existing appendages`, async () => {
  const canonical = { relativePath: 'canonical.png', sha256: 'a'.repeat(64) }
  const calls = []
  const resolveStart = hostModelBridgeModule.__testInternals.createVideoStartReferenceResolver({
    dataDir: '/data', run: { runId: 'work-pose' }, settings: { model: 'gpt-image-2' },
    action: { actionId, motionParameters: { leadSide: 'viewer-right' } }, canonical,
    generateKeyframe: async input => {
      calls.push(input)
      return { ok: true, referenceImage: { relativePath: 'working-start.png' }, keyframe: { sha256: 'b'.repeat(64) } }
    }
  })
  const [first, second] = await Promise.all([resolveStart(), resolveStart()])
  assert.equal(calls.length, 1)
  assert.equal(first, second)
  assert.equal(first.relativePath, 'working-start.png')
  assert.equal(first.sha256, 'b'.repeat(64))
  assert.equal(calls[0].action.animationType, 'stationary_loop')
  assert.deepEqual(calls[0].appearanceIntent, [])
  assert.equal(calls[0].referenceImages[0].sha256, canonical.sha256)
  const prompt = require('../../examples/plugins/creator-studio/lib/anchor-prompt-builder').buildActionKeyframePrompt({
    ...calls[0], qualityGuidance: { reasonCounts: { 'identity-drift': 1 } }
  }).prompt
  assert.match(prompt, /viewer-right.*tip.*tablet/i)
  assert.match(prompt, /opposite.*grips.*tablet/i)
  assert.match(prompt, /two.*bars/i)
  assert.doesNotMatch(prompt, /no[^.]*\bpanel\b/i)
  assert.match(prompt, /feet.*planted/i)
  if (actionId === 'running') {
    assert.match(prompt, /gaze.*down.*screen|eyes.*look.*down.*screen/i)
    assert.ok(!calls[0].action.lockedParts.includes('eyes'), 'work preparation must allow a focused gaze rather than locking the greeting gaze')
    assert.ok(calls[0].action.lockedParts.includes('eye shape'))
    assert.match(prompt, /screen interior below the top rim/i)
    assert.match(prompt, /Pose: existing viewer-right appendage tip touches the screen interior/i)
    assert.doesNotMatch(prompt, /rest a tip over its face/i)
    assert.match(prompt, /pads toward.*screen/i)
    assert.match(prompt, /tablet.*tilt.*upward/i)
    assert.match(prompt, /screen faces up.*visible to the viewer/i)
    assert.match(prompt, /blank tablet back/i)
    assert.doesNotMatch(prompt, /tilted upward toward the face/i)
    assert.doesNotMatch(prompt, /same body proportions and silhouette/i)
    assert.doesNotMatch(prompt, /Preserve the exact species, silhouette/i)
    assert.match(prompt, /pose.*authority|ACTION PLAN.*controls.*pose/i)
  }
})

test('image work prepares a downward head without freezing the canonical viewer-facing angle', async () => {
  let input
  const options = { dataDir: '/data', run: { runId: 'work-head' }, settings: {}, action: { actionId: 'running' }, canonical: { relativePath: 'canonical.png' },
    generateKeyframe: async value => { input = value; return { ok: true, referenceImage: { relativePath: 'pose.png' }, keyframe: { sha256: 'b'.repeat(64) } } } }
  await hostModelBridgeModule.__testInternals.createVideoStartReferenceResolver({ ...options, prepareFocusedWork: true })()
  assert.ok(!input.action.lockedParts.includes('head'))
  assert.ok(input.action.lockedParts.includes('skull width'))
  for (const model of ['gpt-image-2', 'gpt-image-2.5']) for (const qualityGuidance of [null, { reasonCounts: { 'identity-drift': 1 } }]) {
    const { prompt } = require('../../examples/plugins/creator-studio/lib/anchor-prompt-builder').buildActionKeyframePrompt({ ...input, model, qualityGuidance })
    const change = prompt.split('CHANGE\n')[1].split('\n\n')[0]
    assert.match(change, /tilt head down/i)
    assert.match(change, /pupils.*screen.*not viewer/i)
    assert.match(change, /feet planted/i)
    assert.match(change, /lap drawing board/i)
    assert.match(change, /crosses.*far rim.*presses.*lower dark screen bar/i)
    assert.match(change, /other appendage grips side only.*no third tip on rim/i)
    assert.match(prompt, /trace.*original.*shoulder.*one tip/i)
    assert.match(prompt, /opposite.*only.*outer side.*no.*far-rim.*tip/i)
  }
  await hostModelBridgeModule.__testInternals.createVideoStartReferenceResolver(options)()
  assert.ok(input.action.lockedParts.includes('head'), 'video work contract remains unchanged')
})

test('work sheets keep a focused downward gaze without changing the accepted review contract', () => {
  const plan = createSpriteAssetPlan({ character: { assetClass: 'grounded-compact-character' } })
  const action = plan.actions.find(entry => entry.actionId === 'running')
  const task = hostModelBridgeModule.__testInternals.createQualityFirstActionCandidateTask({ action })
  const prompt = compileProviderImagePrompt({ task, model: 'gpt-image-2' }).text
  assert.match(prompt, /gaze.*down.*screen|eyes.*look.*down.*screen/i)
  assert.ok(!task.action.lockedParts.includes('eyes'))
  assert.ok(task.action.lockedParts.includes('eye shape'))
  assert.ok(!task.action.lockedParts.includes('head'))
  assert.ok(task.action.lockedParts.includes('prepared downward head angle'))
  assert.match(prompt, /no.*gaze.*viewer|gaze toward.*viewer/i)
  const review = hostModelBridgeModule.__testInternals.createQualityFirstActionCandidateTask({ action: plan.actions.find(entry => entry.actionId === 'review') })
  assert.ok(review.action.lockedParts.includes('eyes'))
})

test('work motion reference prepares one start-dependent lift with canonical QA and fails closed', async () => {
  const canonical = { relativePath: 'canonical.png', sha256: 'a'.repeat(64) }
  const start = { relativePath: 'contact.png', sha256: 'b'.repeat(64) }
  let starts = 0
  const calls = []
  const options = { dataDir: '/data', run: { runId: 'work-motion' }, settings: { model: 'gpt-image-2' },
    action: { actionId: 'running', motionParameters: { leadSide: 'viewer-right' } }, canonical,
    resolveStart: async () => { starts++; return start },
    createConditioningBoard: async input => {
      assert.equal(input.canonicalPath, path.join('/data', 'canonical.png'))
      assert.equal(input.contactPath, path.join('/data', 'contact.png'))
      return { path: '/data/conditioning.png', relativePath: 'conditioning.png', metadataRelativePath: 'conditioning.json', sha256: 'd'.repeat(64) }
    },
    generateKeyframe: async input => { calls.push(input); return { ok: true, referenceImage: { relativePath: 'lift.png' }, keyframe: { sha256: 'c'.repeat(64) } } }
  }
  const resolve = hostModelBridgeModule.__testInternals.createWorkPeakReferenceResolver(options)
  const [first, second] = await Promise.all([resolve(), resolve()])
  assert.equal(first, second)
  assert.equal(first.sha256, 'c'.repeat(64))
  assert.equal(starts, 1)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].referenceImages.length, 1)
  assert.equal(calls[0].referenceImages[0].sha256, start.sha256)
  assert.equal(calls[0].referenceImages[0].path, path.join('/data', 'contact.png'))
  assert.equal(calls[0].referenceImages[0].role, 'work-contact-conditioning')
  assert.deepEqual(calls[0].referenceInterpretation, { type: 'single-character', primaryRegion: 'complete approved work contact', secondaryRegion: '', ignorePresentationLayout: false })
  assert.equal(first.conditioningSource, start)
  assert.equal(first.conditioningBoard.relativePath, 'conditioning.png')
  assert.equal(calls[0].qualityReferenceImages[0].sha256, canonical.sha256)
  assert.equal(calls[0].keyframeRole, 'peak')
  const prompt = require('../../examples/plugins/creator-studio/lib/anchor-prompt-builder').buildActionKeyframePrompt(calls[0]).prompt
  assert.match(prompt, /the exact white paw silhouette and pixel texture/i)
  assert.match(prompt, /keep exact white paw outline and pixel texture/i)
  assert.match(prompt, /no toe beads or pad dots/i)
  assert.match(prompt, /leading tip edge four pixels above lower bar/i)
  assert.match(prompt, /the exact white paw silhouette and pixel texture/i)
  assert.match(prompt, /preserve its pixels, identity, face, gaze, tablet/i)
  assert.match(prompt, /keep the original dorsal-facing paw silhouette/i)
  assert.match(prompt, /same material.*texture rendering/i)
  assert.doesNotMatch(prompt, /opposite tip contacts|Lower the greeting appendage to the tablet screen/i)
  const failed = hostModelBridgeModule.__testInternals.createWorkPeakReferenceResolver({ ...options,
    generateKeyframe: async () => ({ ok: false, error: 'identity rejected' }) })
  await assert.rejects(failed(), { code: 'action_peak_frame_rejected' })
  const duplicate = hostModelBridgeModule.__testInternals.createWorkPeakReferenceResolver({ ...options,
    generateKeyframe: async () => ({ ok: true, referenceImage: start, keyframe: { sha256: start.sha256 } }) })
  await assert.rejects(duplicate(), { code: 'action_peak_frame_rejected' })
})

for (const actionId of ['running-right', 'running', 'review']) test(`a rejected ${actionId} start pose stops video preparation without falling back to resting canonical`, async () => {
  let calls = 0
  const resolveStart = hostModelBridgeModule.__testInternals.createVideoStartReferenceResolver({
    dataDir: '/data', run: { runId: 'pose-fail' }, settings: {}, action: { actionId },
    canonical: { relativePath: 'canonical.png' },
    generateKeyframe: async () => { calls += 1; return { ok: false, error: 'identity check failed' } }
  })
  await assert.rejects(resolveStart(), { code: 'video_start_frame_rejected' })
  await assert.rejects(resolveStart(), { code: 'video_start_frame_rejected' })
  assert.equal(calls, 1)
})

test('action start preparation preserves typed budget refusal instead of wrapping it as pose rejection', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-keyframe-budget-'))
  const failure = Object.assign(new Error('evaluation budget exhausted'), { code: 'hatch_pet_evaluator_call_budget_exhausted' })
  await assert.rejects(hostModelBridgeModule.__testInternals.generateActionKeyframe({
    dataDir, run: { runId: 'budget-start' }, settings: {}, selectedModel: 'gpt-image-2',
    action: { actionId: 'running-right' }, referenceImages: [{ role: 'canonical-reference' }],
    generateWithFallbackImpl: async () => { throw failure }
  }), error => error === failure)
})

for (const code of ['provider_http_error', 'provider_timeout', 'provider_request_error', 'auth_failed']) {
  test(`video first-frame dependency ${code} stops the candidate batch without a false quality rejection`, async () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-keyframe-provider-'))
    const failure = Object.assign(new Error('Image dependency unavailable'), { code })
    const saved = []
    let calls = 0
    const resolveStart = hostModelBridgeModule.__testInternals.createVideoStartReferenceResolver({
      dataDir, run: { runId: 'dependency-start' }, settings: {}, action: { actionId: 'review' }, canonical: { relativePath: 'canonical.png' },
      generateKeyframe: async () => hostModelBridgeModule.__testInternals.generateActionKeyframe({
        dataDir, run: { runId: 'dependency-start' }, settings: {}, selectedModel: 'gpt-image-2',
        action: { actionId: 'review' }, referenceImages: [{ role: 'canonical-reference' }],
        generateWithFallbackImpl: async () => { calls++; throw failure }
      })
    })
    await assert.rejects(require('../../examples/plugins/creator-studio/lib/quality-first-action-runner').runQualityFirstAction({
      context: { actionId: 'review', generationKind: 'video', model: 'muse-video' }, reserveCreativeDispatch: () => {},
      generateCandidate: () => resolveStart(), processCandidate: () => assert.fail('no first frame'),
      evaluateCandidate: () => assert.fail('dependency failure is not a quality verdict'), persistCandidate: candidate => saved.push(candidate)
    }), error => error === failure)
    assert.equal(calls, 1)
    assert.equal(saved.length, 1)
    assert.deepEqual(saved[0].technicalFailureCodes, [code])
    assert.equal(saved[0].evaluation, undefined)
  })
}

test('canonical generation stops on the first typed budget refusal without creating failed quality candidates', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-canonical-budget-'))
  const runId = 'canonical-budget'
  const reference = `runs/${runId}/reference.png`
  fs.mkdirSync(path.dirname(path.join(dataDir, reference)), { recursive: true })
  await sharp({ create: { width: 192, height: 208, channels: 4, background: '#6789ab' } }).png().toFile(path.join(dataDir, reference))
  const plan = createSpriteAssetPlan({ version: 1, revision: 1, character: { assetClass: 'grounded-compact-character' }, actions: [{ actionId: 'idle' }] })
  const run = { runId, input: { referenceImage: { relativePath: reference } } }
  const previous = { url: process.env.OPENPET_BRIDGE_URL, token: process.env.OPENPET_BRIDGE_TOKEN, fetch: global.fetch }
  process.env.OPENPET_BRIDGE_URL = 'http://127.0.0.1:1'
  process.env.OPENPET_BRIDGE_TOKEN = 'fixture-token'
  let attempts = 0
  global.fetch = async url => {
    if (String(url).endsWith('/creator/model-settings')) return new Response(JSON.stringify({ config: { model: 'gpt-image-2' } }), { status: 200 })
    attempts++
    return new Response(JSON.stringify({ ok: false, error: 'evaluation budget exhausted', errorCode: 'hatch_pet_evaluator_call_budget_exhausted' }), { status: 409 })
  }
  try {
    const runtime = await createQualityFirstHostRuntime({ dataDir, run, planOverride: plan })
    await assert.rejects(runtime.orchestrator.start({ run, plan: runtime.plan, actions: ['idle'] }), { code: 'hatch_pet_evaluator_call_budget_exhausted' })
    assert.equal(attempts, 1)
  } finally {
    global.fetch = previous.fetch
    if (previous.url == null) delete process.env.OPENPET_BRIDGE_URL
    else process.env.OPENPET_BRIDGE_URL = previous.url
    if (previous.token == null) delete process.env.OPENPET_BRIDGE_TOKEN
    else process.env.OPENPET_BRIDGE_TOKEN = previous.token
  }
})

test('host canonical pool keeps paid duplicates quality-eligible while tracking diversity separately', async () => {
  const hashes = ['a'.repeat(64), 'a'.repeat(64), 'b'.repeat(64), 'c'.repeat(64)]
  const persisted = []
  const pool = await generateCanonicalCandidatePool({
    generateCandidate: async ({ candidateId, dispatchIndex }) => ({ candidateId, sha256: hashes[dispatchIndex - 1], eligible: true }),
    persistCandidate: (candidate) => persisted.push(candidate)
  })
  assert.equal(pool.dispatchCount, 4)
  assert.equal(pool.distinctEligibleCount, 3)
  assert.equal(pool.candidates[1].eligible, true)
  assert.equal(pool.candidates[1].technicalEligible, true)
  assert.equal(pool.candidates[1].diversityStatus, 'duplicate')
  assert.equal(pool.candidates[1].duplicateOfCandidateId, 'canonical-1')
  assert.equal(pool.candidates[1].failureCodes.includes('canonical-candidate-duplicate'), false)
  assert.equal(persisted.length, 4)
})

test('host canonical pool assigns an identity-safe duplicate-replacement strategy to dispatch four', async () => {
  const hashes = ['a'.repeat(64), 'a'.repeat(64), 'b'.repeat(64), 'c'.repeat(64)]
  const requests = []
  const pool = await generateCanonicalCandidatePool({
    generateCandidate: async (request) => {
      requests.push(request)
      return { candidateId: request.candidateId, sha256: hashes[request.dispatchIndex - 1], eligible: true }
    }
  })

  assert.equal(pool.distinctEligibleCount, 3)
  assert.deepEqual(requests.map(({ attemptKind }) => attemptKind), ['initial', 'initial', 'initial', 'duplicate-replacement'])
  assert.deepEqual(requests.map(({ diversityProfileId }) => diversityProfileId), [
    'identity-faithful-balanced-v1',
    'silhouette-readability-v1',
    'small-scale-detail-v1',
    'identity-safe-alternate-neutral-v1'
  ])
  assert.equal(pool.candidates[3].attemptKind, 'duplicate-replacement')
  assert.equal(pool.candidates[3].diversityProfileId, 'identity-safe-alternate-neutral-v1')
})

test('failed canonical candidates preserve Provider, model, and exact transport evidence', () => {
  assert.equal(typeof hostModelBridgeModule.__testInternals.createFailedCanonicalCandidate, 'function')
  const error = new Error('Image Provider generation timed out after 120000ms')
  error.code = 'provider_timeout'
  error.modelAttempts = [{
    model: 'gpt-image-2',
    ok: false,
    errorCode: 'provider_timeout',
    timeoutMs: 120000,
    durationMs: 120041,
    requestId: 'provider-timeout-request'
  }]

  const candidate = hostModelBridgeModule.__testInternals.createFailedCanonicalCandidate({
    candidateId: 'canonical-1',
    promptRelativePath: 'runs/run-timeout/prompts/quality-first/canonical-1.txt',
    settings: { provider: 'openai-compatible', model: 'gpt-image-2' },
    error,
    traceContext: { runId: 'run-timeout', stage: 'canonical-candidate', candidateId: 'canonical-1' }
  })

  assert.equal(candidate.provider, 'openai-compatible')
  assert.equal(candidate.model, 'gpt-image-2')
  assert.equal(candidate.technicalEligible, false)
  assert.equal(candidate.recommended, false)
  assert.deepEqual(candidate.technicalFailureCodes, ['provider_timeout'])
  assert.deepEqual(candidate.failureCodes, ['provider_timeout'])
  assert.equal(candidate.requestId, 'provider-timeout-request')
  assert.deepEqual(candidate.modelAttempts, error.modelAttempts)
})

test('canonical dispatch stops and retains the actual failure code after a non-retryable Provider error', async () => {
  const persisted = []
  const pool = await generateCanonicalCandidatePool({
    generateCandidate: async ({ candidateId }) => hostModelBridgeModule.__testInternals.createFailedCanonicalCandidate({
      candidateId, error: Object.assign(new Error('Provider credentials rejected'), { code: 'provider_auth_failed', retryable: false })
    }),
    persistCandidate: (candidate) => persisted.push(candidate)
  })
  assert.equal(pool.dispatchCount, 1)
  assert.equal(pool.generationFailureCode, 'provider_auth_failed')
  assert.deepEqual(persisted, pool.candidates)
})

test('identity-safe canonical replacement requests visible neutral variation without weakening identity locks', () => {
  assert.equal(typeof hostModelBridgeModule.__testInternals.createCanonicalRequestedChanges, 'function')
  const requestedChanges = hostModelBridgeModule.__testInternals.createCanonicalRequestedChanges('identity-safe-alternate-neutral-v1')
  const text = requestedChanges.join(' ')

  assert.match(text, /exact referenced identity/i)
  assert.match(text, /limb separation/i)
  assert.match(text, /head angle/i)
  assert.match(text, /calm neutral/i)
  assert.match(text, /no action gesture/i)
  assert.match(text, /do not change.*view|view.*do not change/i)
  assert.match(text, /do not change.*style|style.*do not change/i)
})

test('quality-first action dispatches compile distinct registered prompt strategies', () => {
  assert.equal(typeof hostModelBridgeModule.__testInternals.createQualityFirstActionCandidateTask, 'function')
  const action = {
    actionId: 'idle',
    frameCount: 6,
    layout: { canvas: { width: 1024, height: 1024 }, columns: 3, rows: 2 },
    framePlan: ['neutral rest', 'small inhale', 'peak inhale', 'small exhale', 'near rest', 'neutral rest'],
    movingParts: ['upper torso'],
    fixedParts: ['body root'],
    actionClass: 'grounded-subtle-loop',
    anchorPolicy: 'compact-contact-root-v1',
    componentPolicy: 'reference-guided-body-v1',
    effectPolicy: 'forbid-detached-effects',
    motionPresetId: 'idle-breath-v1',
    framePlanVersion: 1
  }
  const requests = [
    { attemptKind: 'initial', dispatchIndex: 1, failureCodes: [] },
    { attemptKind: 'initial', dispatchIndex: 2, failureCodes: [] },
    { attemptKind: 'duplicate-replacement', dispatchIndex: 3, failureCodes: [] },
    { attemptKind: 'repair', dispatchIndex: 4, failureCodes: ['cell-edge-contact', 'unknown-private-code'] }
  ]
  const tasks = requests.map((request) => hostModelBridgeModule.__testInternals.createQualityFirstActionCandidateTask({ action, ...request }))
  const prompts = tasks.map((task) => compileProviderImagePrompt({ task, model: 'gpt-image-2' }).text)

  assert.deepEqual(tasks.map((task) => task.strategyId), [
    'identity-strict-motion-v1',
    'motion-clarity-identity-locked-v1',
    'identity-safe-action-alternate-v1',
    'reason-directed-action-repair-v1'
  ])
  assert.equal(new Set(prompts.map((prompt) => crypto.createHash('sha256').update(prompt).digest('hex'))).size, 4)
  assert.match(prompts[2], /visibly different/i)
  assert.match(prompts[3], /clear cell padding/i)
  assert.doesNotMatch(prompts[3], /unknown-private-code|cell-edge-contact/i)

  const repairCases = [
    ['style-drift', /restore the exact referenced rendering medium/i],
    ['jumping-trajectory-missing', /airborne path/i],
    ['incomplete-subject', /complete body/i]
  ]
  for (const [failureCode, expected] of repairCases) {
    const task = hostModelBridgeModule.__testInternals.createQualityFirstActionCandidateTask({
      action,
      attemptKind: 'repair',
      dispatchIndex: 4,
      failureCodes: [failureCode]
    })
    assert.match(compileProviderImagePrompt({ task, model: 'gpt-image-2' }).text, expected)
  }
})

test('quality-first image sheets preserve typed action and composite-reference pose authority', () => {
  const plan = createSpriteAssetPlan({ character: { assetClass: 'grounded-compact-character' } })
  for (const actionId of ['running-right', 'waving', 'idle']) {
    const action = plan.actions.find((entry) => entry.actionId === actionId)
    for (const attemptKind of ['initial', 'duplicate-replacement', 'repair']) {
      const task = hostModelBridgeModule.__testInternals.createQualityFirstActionCandidateTask({
        action, attemptKind, failureCodes: ['style-drift']
      })
      const prompt = compileProviderImagePrompt({ task, model: 'gpt-image-2' }).text
      assert.equal(task.referenceInterpretation.type, 'identity-comparison')
      assert.deepEqual(task.action.lockedParts, action.fixedParts)
      assert.equal(task.action.frameBeats.length, action.frameCount)
      for (let index = 0; index < action.frameCount; index += 1) {
        if (actionId !== 'running-right') assert.equal(task.action.frameBeats[index].beat.replace(/\.$/, ''), action.framePlan[index].replace(/^Frame \d+: /, '').replace(/\.$/, ''))
      }
      if (actionId === 'running-right') {
        assert.equal(task.action.animationType, 'locomotion_loop')
        assert.match(task.action.viewDirection, /right.*side|side.*right/i)
        assert.match(prompt, /ACTION PLAN controls the pose and viewing direction/)
        assert.match(prompt, /natural foreshortening and self-occlusion/)
        assert.doesNotMatch(prompt, /preserve the exact referenced identity, viewpoint|palette, accessories, viewpoint/)
        assert.doesNotMatch(prompt, /same body proportions and silhouette/)
      } else if (actionId === 'waving') {
        assert.match(prompt, /Do not preserve the neutral reference pose/)
        assert.match(prompt, /FRAME PLAN is the sole authority for the new pose/)
      } else {
        assert.equal(task.action.animationType, 'stationary_loop')
        assert.match(prompt, /keep the canonical pose unless the action plan names one subtle local change/)
      }
    }
  }
})

test('each directional beat defines the two-leg and four-leg support groups without global context', () => {
  const plan = createSpriteAssetPlan({ character: { assetClass: 'grounded-compact-character' } })
  for (const actionId of ['running-right', 'running-left']) {
    const right = plan.actions.find(entry => entry.actionId === 'running-right')
    const task = hostModelBridgeModule.__testInternals.createQualityFirstActionCandidateTask({ action: { ...right, actionId } })
    for (const { beat } of task.action.frameBeats) {
      assert.match(beat, /2\/4 legs: N=near foot\/near fore\+far hind/)
      assert.match(beat, /F=far foot\/far fore\+near hind/)
      assert.match(beat, /planted/)
      assert.match(beat, /lifted.*ground gap/)
      assert.ok(beat.length <= 400)
    }
  }
})

test('directional gait generation and review share explicit exchanged support and recovery phases', async () => {
  const plan = createSpriteAssetPlan({ character: { assetClass: 'grounded-compact-character' } })
  const action = plan.actions.find(entry => entry.actionId === 'running-right')
  const task = hostModelBridgeModule.__testInternals.createQualityFirstActionCandidateTask({ action })
  const prompt = compileProviderImagePrompt({ task, model: 'gpt-image-2' }).text
  assert.match(prompt, /preserve.*source.*limb count/i)
  assert.match(prompt, /four.*fore.*hind|quadruped.*fore.*hind/i)
  assert.match(task.action.frameBeats[0].beat, /N support 30% forward planted; F recovery 30% back lifted/)
  assert.match(task.action.frameBeats[4].beat, /F support 30% forward planted; N recovery 30% back lifted/)
  assert.match(task.action.frameBeats[2].beat, /N support 10% back planted; F recovery 10% forward lifted/)
  assert.match(task.action.frameBeats[6].beat, /F support 10% back planted; N recovery 10% forward lifted/)
  let request
  await hostModelBridgeModule.__testInternals.evaluateQualityFirstActionCandidate({
    dataDir: '/data', runId: 'directional-support', actionId: action.actionId, action,
    sourcePath: 'source.png', canonicalPath: 'canonical.png',
    candidate: { outputDir: '/data/output', processed: { frames: [] }, qa: { ok: true } },
    createBoard: async () => ({ path: '/data/output/board.png', sha256: 'a'.repeat(64), regions: [] }),
    requestEvaluation: async value => { request = value; return { evaluation: {}, gate: { ok: false } } }
  })
  for (const [index, beat] of request.qa.actionIntent.framePlan.entries()) {
    assert.equal(task.action.frameBeats[index].beat.replace(/\.$/, ''), beat.replace(/^Frame \d+: /, '').replace(/\.$/, ''))
  }
})

test('jumping frame plan keeps original anatomical dimensions and lowers greeting paws throughout', async () => {
  const plan = createSpriteAssetPlan({ character: { assetClass: 'grounded-compact-character' } })
  const action = plan.actions.find(entry => entry.actionId === 'jumping')
  const task = hostModelBridgeModule.__testInternals.createQualityFirstActionCandidateTask({ action })
  const prompt = compileProviderImagePrompt({ task, model: 'gpt-image-2' }).text
  assert.match(prompt, /identical skull width.*torso length/i)
  assert.match(prompt, /no.*greeting.*pads.*viewer/i)
  assert.match(task.action.frameBeats[0].beat, /crouch.*feet.*planted/i)
  assert.match(task.action.frameBeats[1].beat, /push.*extend.*support/i)
  assert.match(task.action.frameBeats[2].beat, /airborne.*fold.*feet/i)
  assert.match(task.action.frameBeats[3].beat, /land.*flex.*support/i)
  assert.match(task.action.frameBeats[3].beat, /support.*tips.*firmly planted flat.*original baseline/i)
  assert.match(task.action.frameBeats[3].beat, /lower.*torso.*planted supports/i)
  assert.match(task.action.frameBeats[3].beat, /no hanging or hovering support tips/i)
  for (const model of ['gpt-image-2', 'imagen-4']) {
    for (const attemptKind of ['initial', 'repair']) {
      const landingTask = hostModelBridgeModule.__testInternals.createQualityFirstActionCandidateTask({ action, attemptKind, failureCodes: ['visual-defect-action-unreadable'] })
      const compiled = compileProviderImagePrompt({ task: landingTask, model }).text
      const landing = compiled.split('Cell 4 ')[1].split('Cell 5 ')[0]
      assert.match(landing, /firmly planted flat.*original baseline/i)
      assert.match(landing, /no hanging or hovering support tips/i)
      assert.doesNotMatch(landing, /front appendages reach downward/i)
    }
  }
  assert.match(task.action.frameBeats[4].beat, /crouch.*frame 1/i)
  let request
  await hostModelBridgeModule.__testInternals.evaluateQualityFirstActionCandidate({
    dataDir: '/data', runId: 'jump-dimensions', actionId: 'jumping', action,
    sourcePath: 'source.png', canonicalPath: 'canonical.png',
    candidate: { outputDir: '/data/output', processed: { frames: [] }, qa: { ok: true } },
    createBoard: async () => ({ path: '/data/output/board.png', sha256: 'a'.repeat(64), regions: [] }),
    requestEvaluation: async value => { request = value; return { evaluation: {}, gate: { ok: false } } }
  })
  assert.deepEqual(request.qa.actionIntent.framePlan.map(beat => beat.replace(/^Frame \d+: /, '').replace(/\.$/, '')), task.action.frameBeats.map(frame => frame.beat.replace(/\.$/, '')))
})

test('prepared action sheets take rendering style from canonical detail and only pose from the generated grid', () => {
  const plan = createSpriteAssetPlan({ character: { assetClass: 'grounded-compact-character' } })
  for (const actionId of ['jumping', 'running', 'running-right']) {
    const action = plan.actions.find(entry => entry.actionId === actionId)
    const task = hostModelBridgeModule.__testInternals.createQualityFirstActionCandidateTask({ action })
    const prompt = compileProviderImagePrompt({ task, model: 'gpt-image-2' }).text
    assert.match(prompt, /full-resolution canonical identity view on the left.*authority.*rendering style/i, actionId)
    assert.match(prompt, actionId === 'running' ? /prepared contact pose above and lift pose below on the right.*pose.*only/i : actionId === 'jumping' ? /crouch above.*airborne apex below.*pose.*only/i : /prepared.*grid on the right.*pose.*only/i, actionId)
    if (actionId === 'jumping') {
      assert.doesNotMatch(prompt, /same body proportions and silhouette/i)
      assert.match(prompt, /joint articulation.*self-occlusion/i)
    }
    assert.match(prompt, /pixel.*texture.*edge|texture.*pixel.*edge/i, actionId)
    assert.doesNotMatch(prompt, /prepared.*controls canonical continuity/i, actionId)
  }
  const idle = plan.actions.find(entry => entry.actionId === 'idle')
  const task = hostModelBridgeModule.__testInternals.createQualityFirstActionCandidateTask({ action: idle })
  assert.match(compileProviderImagePrompt({ task, model: 'gpt-image-2' }).text, /keep the canonical pose unless/)
})

test('quality-first repair uses concrete visual gate failures before an overall-score fallback', () => {
  const plan = createSpriteAssetPlan({ character: { assetClass: 'grounded-compact-character' } })
  const action = plan.actions.find((entry) => entry.actionId === 'running-right')
  for (const [failureCode, expected] of [
    ['visual-score-actionReadability-below-minimum', /ordered motion beat.*visibly readable/i],
    ['visual-defect-action-unreadable', /ordered motion beat.*visibly readable/i],
    ['visual-score-style-below-minimum', /restore the exact referenced rendering medium/i],
    ['visual-defect-style-drift', /restore the exact referenced rendering medium/i],
    ['visual-defect-cross-frame-inconsistent', /consistent anatomy.*across.*frames/i]
  ]) {
    const task = hostModelBridgeModule.__testInternals.createQualityFirstActionCandidateTask({
      action, attemptKind: 'repair', failureCodes: ['visual-score-overall-below-minimum', failureCode]
    })
    assert.equal(task.requestedChanges.length, 1)
    assert.match(task.requestedChanges[0], expected)
    assert.doesNotMatch(task.requestedChanges[0], /visual-score|visual-defect/)
  }
})

test('quality-first image work and inspection reuse the registered held-task contract', () => {
  const plan = createSpriteAssetPlan({ character: { assetClass: 'grounded-compact-character' } })
  const tasks = ['running', 'review'].map((actionId) => hostModelBridgeModule.__testInternals.createQualityFirstActionCandidateTask({
    action: plan.actions.find((entry) => entry.actionId === actionId)
  }))
  for (const task of tasks) {
    const prompt = compileProviderImagePrompt({ task, model: 'gpt-image-2' }).text
    assert.equal(task.action.heldObject, 'task-tablet-v1')
    assert.equal(task.action.animationType, 'stationary_loop')
    assert.match(prompt, /one rigid dark-framed cream tablet/)
    assert.match(prompt, /one connected held tablet/)
    if (task === tasks[0]) {
      assert.match(prompt, /screen faces up.*visible to the viewer/i)
      assert.match(prompt, /blank tablet back/i)
      assert.doesNotMatch(prompt, /tilted upward toward the face/i)
    }
    assert.doesNotMatch(prompt, /extra character, prop, scenery/)
    assert.match(task.action.forbiddenMotion.join(' '), /foot-running gait/)
  }
  assert.match(tasks[0].action.movingParts.join(' '), /tip.*tap.*tablet/i)
  assert.match(tasks[1].action.movingParts.join(' '), /inspect.*tablet.*acknowledgement/i)
  assert.notDeepEqual(tasks[0].action.movingParts, tasks[1].action.movingParts)
})

test('held-task generation and evaluation share concrete ordered gestures', async () => {
  const plan = createSpriteAssetPlan({ character: { assetClass: 'grounded-compact-character' } })
  const framePlans = {}
  for (const actionId of ['running', 'review']) {
    const action = plan.actions.find(entry => entry.actionId === actionId)
    const task = hostModelBridgeModule.__testInternals.createQualityFirstActionCandidateTask({ action })
    let request
    await hostModelBridgeModule.__testInternals.evaluateQualityFirstActionCandidate({
      dataDir: '/data', runId: 'held-task-intent', actionId, action,
      sourcePath: 'source.png', canonicalPath: 'canonical.png',
      candidate: { outputDir: '/data/output', processed: { frames: [] }, qa: { ok: true } },
      createBoard: async () => ({ path: '/data/output/board.png', sha256: 'a'.repeat(64), regions: [] }),
      requestEvaluation: async value => { request = value; return { evaluation: {}, gate: { ok: true } } }
    })
    const intent = request.qa.actionIntent
    assert.equal(intent.framePlan.length, 6)
    assert.equal(intent.frameCount, 6)
    for (const [index, beat] of intent.framePlan.entries()) {
      assert.match(beat, /rigid.*tablet/i)
      assert.ok(beat.length <= 400)
      assert.equal(task.action.frameBeats[index].beat.replace(/\.$/, ''), beat.replace(/^Frame \d+: /, '').replace(/\.$/, ''))
    }
    const prompt = compileProviderImagePrompt({ task, model: 'gpt-image-2' }).text
    assert.match(prompt, /blink.*wink/i)
    framePlans[actionId] = intent.framePlan
  }
  assert.match(framePlans.running[1], /lift.*tip/i)
  for (const index of [0, 5]) {
    assert.match(framePlans.running[index], /tip.*touches screen interior below the top rim/i)
    assert.match(framePlans.running[index], /crosses.*far rim.*presses.*lower dark screen bar/i)
    assert.doesNotMatch(framePlans.running[index], /above|hover/i)
  }
  assert.match(framePlans.running[2], /first.*tap/i)
  assert.match(framePlans.running[4], /second.*tap/i)
  assert.match(framePlans.review[1], /gaze.*left/i)
  assert.match(framePlans.review[2], /gaze.*right/i)
  assert.match(framePlans.review[3], /nod/i)
  assert.notDeepEqual(framePlans.running, framePlans.review)
})

test('work sheets bind contact-lift-contact-lift-contact-contact without globally pinning the task tip', () => {
  const plan = createSpriteAssetPlan({ character: { assetClass: 'grounded-compact-character' } })
  const action = plan.actions.find(entry => entry.actionId === 'running')
  for (const attemptKind of ['initial', 'repair']) {
    const task = hostModelBridgeModule.__testInternals.createQualityFirstActionCandidateTask({ action, attemptKind })
    const prompt = compileProviderImagePrompt({ task, model: 'gpt-image-2' }).text
    assert.doesNotMatch(prompt, /opposite tip contacts the screen interior/i)
    assert.match(prompt, /opposite tip alternates between hover and contact as specified in each cell/i)
    for (const index of [1, 3]) assert.match(task.action.frameBeats[index].beat, /lift.*one paw-height/)
    for (const index of [2, 4]) assert.match(task.action.frameBeats[index].beat, /tap.*touches screen interior/)
    for (const model of ['gpt-image-2', 'imagen-4']) {
      const compiled = compileProviderImagePrompt({ task, model }).text
      for (const cell of [1, 6]) {
        const beat = compiled.split(`Cell ${cell} `)[1].split(/Cell \d+ /)[0]
        assert.match(beat, /tip.*touches screen interior below the top rim/i)
        assert.match(beat, /crosses.*far rim.*presses.*lower dark screen bar/i)
        assert.doesNotMatch(beat, /rests just above|rest just above/i)
      }
    }
  }
})

test('work taps stay below the chin and contact the tablet interior instead of becoming a wave', () => {
  const plan = createSpriteAssetPlan({ character: { assetClass: 'grounded-compact-character' } })
  const task = hostModelBridgeModule.__testInternals.createQualityFirstActionCandidateTask({
    action: plan.actions.find(entry => entry.actionId === 'running')
  })
  const prompt = compileProviderImagePrompt({ task, model: 'gpt-image-2' }).text
  assert.match(prompt, /screen faces up.*visible to the viewer/i)
  assert.match(prompt, /below the chin/i)
  assert.match(prompt, /appendage.*back toward the viewer/i)
  assert.match(prompt, /pads.*toward.*screen/i)
  for (const index of [2, 4]) {
    assert.match(task.action.frameBeats[index].beat, /tip.*interior.*below.*top rim/i)
  }
  for (const index of [1, 3]) {
    assert.match(task.action.frameBeats[index].beat, /one paw-height.*above.*interior/i)
  }
  assert.doesNotMatch(prompt, /only one tip-width/i)
  assert.match(prompt, /hover.*press.*visible.*128|128.*hover.*press/i)
  assert.match(task.action.forbiddenMotion.join(' '), /palm.*viewer|wave/i)
  const review = hostModelBridgeModule.__testInternals.createQualityFirstActionCandidateTask({
    action: plan.actions.find(entry => entry.actionId === 'review')
  })
  assert.match(review.action.frameBeats[1].beat, /gaze.*left/i)
  assert.doesNotMatch(compileProviderImagePrompt({ task: review, model: 'gpt-image-2' }).text, /screen.*tilted upward|one tip-width/i)
})

test('waiting shares the patient low-appendage hold and tap between generation and evaluation', async () => {
  const plan = createSpriteAssetPlan({ character: { assetClass: 'grounded-compact-character' } })
  const action = plan.actions.find(entry => entry.actionId === 'waiting')
  const task = hostModelBridgeModule.__testInternals.createQualityFirstActionCandidateTask({ action })
  const beats = task.action.frameBeats.map(frame => frame.beat)
  assert.match(beats[0], /neutral patient pose/i)
  assert.match(beats[1], /lift.*existing.*forepaw.*paw.height/i)
  assert.match(beats[2], /hold.*low.*patient/i)
  assert.match(beats[3], /one gentle.*tap/i)
  assert.match(beats[4], /settle.*original/i)
  assert.match(beats[5], /exact neutral.*eyes open/i)
  assert.doesNotMatch(beats.join(' '), /head.*gaze.*left|head.*gaze.*right/)
  assert.match(task.action.forbiddenMotion.join(' '), /wave.*blink.*nod/i)
  const prompt = compileProviderImagePrompt({ task, model: 'gpt-image-2' }).text
  assert.doesNotMatch(prompt, /waiting-specific secondary movement|parts required to communicate the reaction/)
  assert.match(prompt, /other three support paws.*planted/i)
  assert.doesNotMatch(prompt, /wave or raised front appendage|left-hold-right-hold/i)
  let request
  await hostModelBridgeModule.__testInternals.evaluateQualityFirstActionCandidate({
    dataDir: '/data', runId: 'waiting-intent', actionId: 'waiting', action,
    sourcePath: 'source.png', canonicalPath: 'canonical.png',
    candidate: { outputDir: '/data/output', processed: { frames: [] }, qa: { ok: true } },
    createBoard: async () => ({ path: '/data/output/board.png', sha256: 'a'.repeat(64), regions: [] }),
    requestEvaluation: async value => { request = value; return { evaluation: {}, gate: { ok: true } } }
  })
  assert.deepEqual(request.qa.actionIntent.framePlan.map(beat => beat.replace(/^Frame \d+: /, '').replace(/\.$/, '')), beats.map(beat => beat.replace(/\.$/, '')))
})

test('retained Muse waiting v2 and v3 are reviewed against their hash-bound original head scan contract', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-waiting-contract-'))
  const runId = 'retained-waiting'
  const relativePath = `runs/${runId}/candidates/waiting/retained/video/execution.json`
  const manifestPath = path.join(dataDir, relativePath)
  fs.mkdirSync(path.dirname(manifestPath), { recursive: true })
  const manifest = version => ({ schemaVersion: 1, runId, actionId: 'waiting', model: 'muse-video', prompt: { version } })
  fs.writeFileSync(manifestPath, JSON.stringify(manifest('muse-i2v-v2')))
  const sha256 = crypto.createHash('sha256').update(fs.readFileSync(manifestPath)).digest('hex')
  const plan = createSpriteAssetPlan({ character: { assetClass: 'grounded-compact-character' } })
  const action = plan.actions.find(entry => entry.actionId === 'waiting')
  let request
  const input = { dataDir, runId, actionId: 'waiting', action, sourcePath: 'source.png', canonicalPath: 'canonical.png',
    candidate: { outputDir: dataDir, processed: { frames: [] }, qa: { ok: true }, artifacts: [{ role: 'video-execution-manifest', relativePath, sha256 }] },
    createBoard: async () => ({ path: path.join(dataDir, 'board.png'), sha256: 'a'.repeat(64), regions: [] }),
    requestEvaluation: async value => { request = value; return { evaluation: {}, gate: { ok: true } } } }
  await hostModelBridgeModule.__testInternals.evaluateQualityFirstActionCandidate(input)
  assert.match(request.qa.actionIntent.framePlan.join(' '), /left.*head.*turn.*right.*head.*turn/i)
  assert.doesNotMatch(request.qa.actionIntent.framePlan.join(' '), /paw.height|ground tap/i)
  const atlas = path.join(dataDir, 'atlas.png')
  await sharp({ create: { width: 1536, height: 1872, channels: 4, background: '#ddaa22' } }).png().toFile(atlas)
  const atlasQaPath = path.join(dataDir, 'qa.json')
  fs.writeFileSync(atlasQaPath, JSON.stringify({ ok: true, visualReview: { contactSheet: 'atlas.png' }, basicActions: { availableActionIds: ['waiting'] } }))
  const candidateIntent = request.qa.actionIntent.framePlan
  await evaluateQualityFirstFinalPackage({ dataDir, runId, sourcePath: atlas, canonicalPath: atlas, spritesheetPath: atlas, atlasQaPath, actions: [action],
    officialRows: [{ actionId: 'waiting', reviewArtifacts: input.candidate.artifacts }],
    requestEvaluation: async value => { request = value; return { gate: { ok: true } } } })
  assert.deepEqual(request.qa.actionIntents.find(intent => intent.actionId === 'waiting').framePlan, candidateIntent)
  fs.writeFileSync(manifestPath, JSON.stringify(manifest('muse-i2v-v3')))
  input.candidate.artifacts[0].sha256 = crypto.createHash('sha256').update(fs.readFileSync(manifestPath)).digest('hex')
  await hostModelBridgeModule.__testInternals.evaluateQualityFirstActionCandidate(input)
  assert.match(request.qa.actionIntent.framePlan.join(' '), /left.*head.*turn.*right.*head.*turn/i)
  fs.appendFileSync(manifestPath, ' ')
  await assert.rejects(hostModelBridgeModule.__testInternals.evaluateQualityFirstActionCandidate(input), /manifest.*hash/i)
  await assert.rejects(evaluateQualityFirstFinalPackage({ dataDir, runId, sourcePath: atlas, canonicalPath: atlas, spritesheetPath: atlas, atlasQaPath, actions: [action],
    officialRows: [{ actionId: 'waiting', reviewArtifacts: input.candidate.artifacts }],
    requestEvaluation: async () => assert.fail('changed source contract must fail before evaluation') }), /manifest.*hash/i)
  const changedHash = crypto.createHash('sha256').update(fs.readFileSync(manifestPath)).digest('hex')
  input.candidate.artifacts[0].sha256 = changedHash
  input.candidate.artifacts.push({ ...input.candidate.artifacts[0] })
  await assert.rejects(hostModelBridgeModule.__testInternals.evaluateQualityFirstActionCandidate(input), /ambiguous/i)
  input.candidate.artifacts.pop()
  fs.writeFileSync(manifestPath, JSON.stringify({ schemaVersion: 1, runId: 'another-run', actionId: 'waiting', model: 'muse-video', prompt: { version: 'muse-i2v-v2' } }))
  input.candidate.artifacts[0].sha256 = crypto.createHash('sha256').update(fs.readFileSync(manifestPath)).digest('hex')
  await assert.rejects(hostModelBridgeModule.__testInternals.evaluateQualityFirstActionCandidate(input), /scope/i)
})

test('host canonical pool rejects perceptual duplicates even when encoded hashes differ', async () => {
  const candidates = [
    { sha256: 'a'.repeat(64), descriptors: { perceptualHash: '0000000000000000', identityDescriptor: [0, 0], alphaMaskDescriptor: [0, 0] } },
    { sha256: 'b'.repeat(64), descriptors: { perceptualHash: '0000000000000001', identityDescriptor: [0.01, 0.01], alphaMaskDescriptor: [0.01, 0.01] } },
    { sha256: 'c'.repeat(64), descriptors: { perceptualHash: 'ffffffffffffffff', identityDescriptor: [1, 1], alphaMaskDescriptor: [1, 1] } },
    { sha256: 'd'.repeat(64), descriptors: { perceptualHash: '0f0f0f0f0f0f0f0f', identityDescriptor: [0.5, 0.5], alphaMaskDescriptor: [0.5, 0.5] } }
  ]
  const pool = await generateCanonicalCandidatePool({
    generateCandidate: async ({ candidateId, dispatchIndex }) => ({ candidateId, eligible: true, ...candidates[dispatchIndex - 1] })
  })
  assert.equal(pool.dispatchCount, 4)
  assert.equal(pool.distinctEligibleCount, 3)
  assert.equal(pool.candidates[1].eligible, true)
  assert.equal(pool.candidates[1].diversityStatus, 'duplicate')
  assert.equal(pool.candidates[1].duplicateOfCandidateId, 'canonical-1')
})

test('host evaluates duplicate canonical outputs as paid candidates and keeps every passing result selectable', async () => {
  assert.equal(typeof hostModelBridgeModule.__testInternals.evaluateCanonicalCandidatePool, 'function')
  const persisted = []
  const boardCandidateIds = []
  const pool = await hostModelBridgeModule.__testInternals.evaluateCanonicalCandidatePool({
    pool: {
      version: 1,
      dispatchCount: 3,
      distinctEligibleCount: 1,
      candidates: [
        { candidateId: 'canonical-1', path: '/data/canonical-1.png', sha256: 'a'.repeat(64), eligible: true, technicalEligible: true, failureCodes: [] },
        { candidateId: 'canonical-2', path: '/data/canonical-2.png', sha256: 'b'.repeat(64), eligible: true, technicalEligible: true, duplicateOfCandidateId: 'canonical-1', diversityStatus: 'duplicate', failureCodes: [] },
        { candidateId: 'canonical-3', sha256: '', eligible: false, technicalEligible: false, failureCodes: ['canonical-generation-failed'] }
      ]
    },
    dataDir: '/data',
    runId: 'run-1',
    sourcePath: '/data/source.png',
    createBoard: async ({ candidates }) => {
      boardCandidateIds.push(...candidates.map((candidate) => candidate.candidateId))
      return {
        path: '/data/board.png',
        sha256: 'f'.repeat(64),
        regions: [
          { regionId: 'source', role: 'source-identity' },
          ...candidates.map((candidate) => ({ regionId: candidate.candidateId, role: 'canonical-candidate' }))
        ]
      }
    },
    requestEvaluation: async () => ({
      evaluation: {
        candidates: [
          { candidateId: 'canonical-1', scores: { identity: 96, overall: 95 } },
          { candidateId: 'canonical-2', scores: { identity: 95, overall: 94 } }
        ]
      },
      gate: {
        candidateGates: {
          'canonical-1': { ok: true, outcome: 'pass', failures: [] },
          'canonical-2': { ok: true, outcome: 'pass', failures: [] }
        }
      },
      evidenceRelativePath: 'runs/run-1/evaluations/canonical.json'
    }),
    persistCandidate: async (candidate) => persisted.push(structuredClone(candidate))
  })

  assert.deepEqual(boardCandidateIds, ['canonical-1', 'canonical-2'])
  assert.equal(pool.passingCandidateCount, 2)
  assert.equal(pool.candidates[0].eligible, true)
  assert.equal(pool.candidates[1].eligible, true)
  assert.equal(pool.candidates[1].diversityStatus, 'duplicate')
  assert.equal(pool.candidates[2].eligible, false)
  assert.equal(persisted.length, 2)
})

test('host canonical evaluation preserves technical eligibility when quality recommendation fails', async () => {
  const persisted = []
  const pool = await hostModelBridgeModule.__testInternals.evaluateCanonicalCandidatePool({
    pool: {
      version: 1,
      dispatchCount: 1,
      distinctEligibleCount: 1,
      candidates: [{
        candidateId: 'canonical-4',
        path: '/data/canonical-4.png',
        sha256: 'f'.repeat(64),
        eligible: true,
        technicalEligible: true,
        failureCodes: []
      }]
    },
    dataDir: '/data',
    runId: 'run-1',
    sourcePath: '/data/source.png',
    createBoard: async () => ({
      path: '/data/board.png',
      sha256: 'e'.repeat(64),
      regions: [{ regionId: 'source', role: 'source-identity' }, { regionId: 'canonical-4', role: 'canonical-candidate' }]
    }),
    requestEvaluation: async () => ({
      evaluation: { candidates: [{ candidateId: 'canonical-4', scores: { identity: 84, silhouette: 45, overall: 68 } }] },
      gate: { candidateGates: { 'canonical-4': { ok: false, outcome: 'reject', failures: ['visual-score-silhouette-below-minimum', 'visual-score-overall-below-minimum'] } }, },
      evidenceRelativePath: 'runs/run-1/evaluations/canonical.json'
    }),
    persistCandidate: async (candidate) => persisted.push(structuredClone(candidate))
  })

  assert.equal(pool.passingCandidateCount, 0)
  assert.equal(pool.candidates[0].technicalEligible, true)
  assert.equal(pool.candidates[0].recommended, false)
  assert.equal(pool.candidates[0].eligible, false)
  assert.deepEqual(pool.candidates[0].technicalFailureCodes, [])
  assert.deepEqual(pool.candidates[0].qualityWarningCodes, [
    'visual-score-silhouette-below-minimum',
    'visual-score-overall-below-minimum'
  ])
  assert.equal(persisted[0].technicalEligible, true)
})

test('host selected action delegates to the bounded quality-first runner', async () => {
  const generated = [
    { candidateId: 'one', descriptors: { perceptualHash: '0000', identityDescriptor: [0], alphaMaskDescriptor: [0] } },
    { candidateId: 'two', descriptors: { perceptualHash: 'ffff', identityDescriptor: [1], alphaMaskDescriptor: [1] } }
  ]
  const result = await generateSelectedFullPetAction({
    context: { actionId: 'idle' },
    reserveCreativeDispatch: () => {},
    generateCandidate: async () => generated.shift(),
    processCandidate: async (candidate) => ({ ...candidate, qa: { ok: true, failures: [] } }),
    evaluateCandidate: async () => ({ evaluation: { scores: { overall: 95 } }, gate: { ok: true, outcome: 'pass', failures: [] } })
  })
  assert.equal(result.ok, true)
  assert.ok(['one', 'two'].includes(result.selectedCandidateId))
})

test('quality-first candidate records include prompt and evaluator evidence artifacts', () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-quality-first-artifacts-'))
  const candidateDir = path.join(dataDir, 'runs/run-artifacts/candidates/idle/candidate-1')
  const outputDir = path.join(candidateDir, 'processed')
  const rawPath = path.join(candidateDir, 'raw.png')
  const promptRelativePath = 'runs/run-artifacts/prompts/idle-candidate-1.txt'
  const evidenceRelativePath = 'runs/run-artifacts/evaluations/idle-candidate-1.json'
  const reviewPath = path.join(candidateDir, 'video/normalized/0001.png')
  for (const [filePath, value] of [
    [rawPath, 'raw'],
    [path.join(dataDir, promptRelativePath), 'prompt'],
    [path.join(dataDir, evidenceRelativePath), 'evaluation'],
    [path.join(outputDir, 'evaluator-board.png'), 'board'],
    [reviewPath, 'normalized-detail']
  ]) {
    fs.mkdirSync(path.dirname(filePath), { recursive: true })
    fs.writeFileSync(filePath, value)
  }
  const artifacts = hostModelBridgeModule.__testInternals.collectQualityFirstCandidateArtifacts({
    dataDir,
    candidate: {
      rawPath,
      sha256: crypto.createHash('sha256').update('raw').digest('hex'),
      promptRelativePath,
      evaluationEvidenceRelativePath: evidenceRelativePath,
      outputDir,
      processed: { reviewFrames: [{ index: 0, path: reviewPath }] }
    }
  })
  assert.deepEqual(artifacts.map((entry) => entry.role), ['raw-sheet', 'prompt', 'evaluation-evidence', 'evaluator-board', 'review-frame-1'])
  assert.equal(artifacts.every((entry) => /^[a-f0-9]{64}$/.test(entry.sha256)), true)
})

test('host reloads retained paid action candidates for diversity-failure recovery', () => {
  assert.equal(typeof hostModelBridgeModule.__testInternals.loadRetainedQualityFirstActionCandidates, 'function')
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-quality-first-retained-action-'))
  const runId = 'run-retained-action'
  const rawPath = path.join(dataDir, `runs/${runId}/candidates/idle/candidate-1/raw/0001.png`)
  const promptPath = path.join(dataDir, `runs/${runId}/prompts/quality-first/idle-candidate-1.txt`)
  fs.mkdirSync(path.dirname(rawPath), { recursive: true })
  fs.mkdirSync(path.dirname(promptPath), { recursive: true })
  fs.writeFileSync(rawPath, 'paid-sheet')
  fs.writeFileSync(promptPath, 'visible prompt')
  const fileHash = (filePath) => crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex')
  writeCandidateRecord({
    dataDir,
    runId,
    scope: 'action-idle',
    candidate: {
      candidateId: 'candidate-1',
      attemptKind: 'initial',
      dispatchIndex: 1,
      strategyId: 'identity-strict-motion-v1',
      model: 'gpt-image-2',
      descriptors: { perceptualHash: '0000', identityDescriptor: [0, 0.1], alphaMaskDescriptor: [0, 0.2] },
      artifacts: [
        { role: 'raw-sheet', path: rawPath, sha256: fileHash(rawPath) },
        { role: 'prompt', path: promptPath, sha256: fileHash(promptPath) }
      ]
    }
  })
  writeCandidateRecord({
    dataDir,
    runId,
    scope: 'action-idle',
    candidate: {
      candidateId: 'candidate-2',
      attemptKind: 'duplicate-replacement',
      dispatchIndex: 2,
      failureCodes: ['provider-generation-failed']
    }
  })
  const outsideDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-quality-first-retained-outside-'))
  const outsidePath = path.join(outsideDir, '0001.png')
  fs.writeFileSync(outsidePath, 'outside-paid-sheet')
  const symlinkRelativePath = `runs/${runId}/candidates/idle/candidate-3/raw/0001.png`
  const symlinkPath = path.join(dataDir, symlinkRelativePath)
  fs.mkdirSync(path.dirname(path.dirname(symlinkPath)), { recursive: true })
  fs.symlinkSync(outsideDir, path.dirname(symlinkPath), process.platform === 'win32' ? 'junction' : 'dir')
  const escapedRecordDir = path.join(dataDir, `runs/${runId}/candidates/action-idle/candidate-3`)
  fs.mkdirSync(escapedRecordDir, { recursive: true })
  fs.writeFileSync(path.join(escapedRecordDir, 'candidate.json'), `${JSON.stringify({
    version: 1,
    runId,
    scope: 'action-idle',
    candidate: {
      candidateId: 'candidate-3',
      attemptKind: 'initial',
      dispatchIndex: 3,
      descriptors: { perceptualHash: 'ffff', identityDescriptor: [1, 1], alphaMaskDescriptor: [1, 1] },
      artifacts: [{ role: 'raw-sheet', relativePath: symlinkRelativePath, sha256: fileHash(outsidePath) }]
    }
  }, null, 2)}\n`)

  const candidates = hostModelBridgeModule.__testInternals.loadRetainedQualityFirstActionCandidates({ dataDir, runId, actionId: 'idle' })
  assert.equal(candidates.length, 3)
  assert.equal(candidates[0].candidateId, 'candidate-1')
  assert.equal(candidates[0].rawPath, fs.realpathSync.native(rawPath))
  assert.equal(candidates[0].promptRelativePath, `runs/${runId}/prompts/quality-first/idle-candidate-1.txt`)
  assert.equal(candidates[0].strategyId, 'identity-strict-motion-v1')
  assert.equal(candidates[1].candidateId, 'candidate-2')
  assert.deepEqual(candidates[1].failureCodes, ['provider-generation-failed'])
  assert.equal(candidates[1].rawPath, undefined)
  assert.equal(candidates[2].candidateId, 'candidate-3')
  assert.equal(candidates[2].rawPath, undefined)
  assert.equal(candidates[2].descriptors, undefined)
})


const createInterruptedVideoFixture = async ({ repair = false, indexes, interruptedIndexes, pendingIndexes = [] } = {}) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-video-resume-'))
  const runId = 'video-resume'
  const action = { actionId: 'waving', frameCount: 4, layout: { columns: 2, rows: 2 }, anchorPolicy: 'grounded-root-v1' }
  const fileHash = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
  const root = path.join(dataDir, `runs/${runId}`)
  fs.mkdirSync(root, { recursive: true })
  const canonicalPath = path.join(root, 'canonical.png')
  await sharp(Buffer.from('<svg width="512" height="512"><ellipse cx="256" cy="280" rx="110" ry="155" fill="#ffb344"/></svg>')).png().toFile(canonicalPath)
  const canonical = { relativePath: `runs/${runId}/canonical.png`, sha256: fileHash(canonicalPath) }
  const bindings = { planHash: 'a'.repeat(64), canonicalHash: canonical.sha256, profileHash: 'b'.repeat(64), processorVersion: 12, qualityProfileHash: getQualityFirstQualityProfile().hash }
  const records = []
  for (const index of (indexes || (repair ? [3] : [1, 2, 3]))) {
    const candidateId = `video-01234567-1234-4567-89ab-0123456789ab-${index}`
    const candidateRoot = path.join(root, 'candidates', 'waving', candidateId)
    fs.mkdirSync(candidateRoot, { recursive: true })
    const rawVideoPath = path.join(candidateRoot, 'source.mp4')
    fs.writeFileSync(rawVideoPath, 'retained paid video')
    const rawPath = path.join(candidateRoot, 'raw.png')
    fs.copyFileSync(canonicalPath, rawPath)
    const firstFramePath = path.join(candidateRoot, 'provider-first.png')
    fs.copyFileSync(canonicalPath, firstFramePath)
    const artifacts = [{ role: 'raw-video', path: rawVideoPath, sha256: fileHash(rawVideoPath) }, { role: 'raw-sheet', path: rawPath, sha256: fileHash(rawPath) }, { role: 'video-first-frame', path: firstFramePath, sha256: canonical.sha256 }]
    for (let frame = 1; frame <= action.frameCount; frame += 1) {
      const framePath = path.join(candidateRoot, `review-${frame}.png`)
      await sharp(Buffer.from(`<svg width="512" height="512"><ellipse cx="256" cy="${280 - (frame === 2 ? 20 : 0)}" rx="${110 + (frame === 2 ? 8 : 0)}" ry="155" fill="#ffb344"/></svg>`)).png().toFile(framePath)
      artifacts.push({ role: `review-frame-${frame}`, path: framePath, sha256: fileHash(framePath) })
    }
    const candidate = { candidateId, ...(pendingIndexes.includes(index) ? { evaluationState: 'pending' } : {}), attemptKind: repair ? 'repair' : index < 3 ? 'initial' : 'duplicate-replacement', dispatchIndex: index, strategyId: 'video-muse-video', provider: 'mango-api', model: 'muse-video', bindings, sha256: fileHash(rawPath), descriptors: { perceptualHash: index === 2 ? 'ffffffffffffffff' : '0000000000000000', identityDescriptor: [index], alphaMaskDescriptor: [index] }, artifacts,
      ...((interruptedIndexes ? interruptedIndexes.includes(index) : repair || index === 2) ? { gate: { ok: false, outcome: 'cannot-evaluate', failures: ['candidate-evaluation-failed'] } } : {}) }
    const record = writeCandidateRecord({ dataDir, runId, scope: 'action-waving', candidate })
    records.push({ path: path.join(dataDir, record.relativePath), candidate, rawVideoPath })
  }
  return { dataDir, runId, action, canonical, bindings, model: 'muse-video', provider: 'mango-api', records }
}

test('a single durable unevaluated video restores as a partial batch', async () => {
  const fixture = await createInterruptedVideoFixture({ indexes: [1], interruptedIndexes: [], pendingIndexes: [1] })
  const restored = await hostModelBridgeModule.__testInternals.loadInterruptedVideoActionCandidates(fixture)
  assert.equal(restored.length, 1)
  assert.equal(restored[0].candidateId, fixture.records[0].candidate.candidateId)
  assert.equal(restored[0].processed.frames.length, 4)
})

test('Host partial video recovery directly accepts the retained candidate without a second dispatch', async t => {
  const fixture = await createInterruptedVideoFixture({ indexes: [1], interruptedIndexes: [], pendingIndexes: [1] })
  const plan = createSpriteAssetPlan({ version: 1, revision: 1, character: { assetClass: 'grounded-compact-character' }, actions: [{ actionId: 'waving' }] })
  const record = JSON.parse(fs.readFileSync(fixture.records[0].path, 'utf8'))
  Object.assign(record.candidate.bindings, { planHash: plan.hash, processorVersion: 13 })
  fs.writeFileSync(fixture.records[0].path, JSON.stringify(record))
  const previous = { url: process.env.OPENPET_BRIDGE_URL, token: process.env.OPENPET_BRIDGE_TOKEN, fetch: global.fetch }
  t.after(() => {
    global.fetch = previous.fetch
    for (const [key, value] of [['OPENPET_BRIDGE_URL', previous.url], ['OPENPET_BRIDGE_TOKEN', previous.token]]) {
      if (value == null) delete process.env[key]
      else process.env[key] = value
    }
  })
  process.env.OPENPET_BRIDGE_URL = 'http://127.0.0.1:1'
  process.env.OPENPET_BRIDGE_TOKEN = 'fixture-token'
  const paid = []
  global.fetch = async (url, options) => {
    if (String(url).endsWith('/creator/model-settings')) return new Response(JSON.stringify({ config: { videoGeneration: { hasApiKey: true, model: 'muse-video' } } }), { status: 200 })
    assert.ok(String(url).endsWith('/creator/model-video-generate'), `unexpected RPC ${url}`)
    paid.push(JSON.parse(options.body))
    return new Response(JSON.stringify({ ok: false, error: 'transport outcome unknown', errorCode: 'video_generation_outcome_unknown', retryable: false }), { status: 503 })
  }
  const runtime = await createQualityFirstHostRuntime({ dataDir: fixture.dataDir, run: { runId: fixture.runId, input: { referenceImage: fixture.canonical } }, planOverride: plan })
  const result = await runtime.runAction({ actionId: 'waving', canonical: fixture.canonical, profile: { hash: fixture.bindings.profileHash } })
  assert.equal(result.ok, true)
  assert.equal(result.selectedCandidate.gate.policy, 'video-direct-use-v1')
  assert.equal(paid.length, 0)
  assert.equal(JSON.parse(fs.readFileSync(fixture.records[0].path, 'utf8')).candidate.evaluationState, 'skipped')
})

test('multiple explicitly pending videos recover within one batch and reject a different UUID', async () => {
  const fixture = await createInterruptedVideoFixture({ indexes: [1, 2], interruptedIndexes: [], pendingIndexes: [1, 2] })
  const restored = await hostModelBridgeModule.__testInternals.loadInterruptedVideoActionCandidates(fixture)
  assert.equal(restored.length, 2)
  const other = { ...fixture.records[1].candidate, candidateId: 'video-11234567-1234-4567-89ab-0123456789ab-1', dispatchIndex: 1 }
  writeCandidateRecord({ dataDir: fixture.dataDir, runId: fixture.runId, scope: 'action-waving', candidate: other })
  await assert.rejects(hostModelBridgeModule.__testInternals.loadInterruptedVideoActionCandidates(fixture), /ambiguous interrupted batch/)
})

test('video recovery ignores interrupted candidates bound to a previous canonical identity', async () => {
  const fixture = await createInterruptedVideoFixture({ indexes: [1], interruptedIndexes: [], pendingIndexes: [1] })
  const current = JSON.parse(fs.readFileSync(fixture.records[0].path, 'utf8')).candidate
  const stale = {
    ...current,
    candidateId: 'video-11234567-1234-4567-89ab-0123456789ab-1',
    bindings: { ...current.bindings, canonicalHash: 'f'.repeat(64) },
    artifacts: []
  }
  writeCandidateRecord({ dataDir: fixture.dataDir, runId: fixture.runId, scope: 'action-waving', candidate: stale })

  const restored = await hostModelBridgeModule.__testInternals.loadInterruptedVideoActionCandidates(fixture)
  assert.deepEqual(restored.map(candidate => candidate.candidateId), [current.candidateId])
})

for (const partial of [false, true]) test(`Host refuses a fresh video dispatch when ${partial ? 'a partial batch has another accepted task' : 'an accepted task has no candidate record'}`, async t => {
  const fixture = await createInterruptedVideoFixture({ indexes: partial ? [1] : [], interruptedIndexes: [], pendingIndexes: partial ? [1] : [] })
  const plan = createSpriteAssetPlan({ version: 1, revision: 1, character: { assetClass: 'grounded-compact-character' }, actions: [{ actionId: 'waving' }] })
  if (partial) {
    const record = JSON.parse(fs.readFileSync(fixture.records[0].path, 'utf8'))
    Object.assign(record.candidate.bindings, { planHash: plan.hash, processorVersion: 13 })
    fs.writeFileSync(fixture.records[0].path, JSON.stringify(record))
  }
  const candidateId = `video-01234567-1234-4567-89ab-0123456789ab-${partial ? 2 : 1}`
  const videoDir = path.join(fixture.dataDir, `runs/${fixture.runId}/candidates/waving/${candidateId}/video`)
  fs.mkdirSync(path.join(videoDir, 'raw'), { recursive: true })
  const manifestPath = path.join(videoDir, 'execution.json')
  const receiptPath = path.join(videoDir, 'raw/waving.mp4.task.json')
  fs.writeFileSync(manifestPath, JSON.stringify({ schemaVersion: 1, runId: fixture.runId, actionId: 'waving', model: 'muse-video', state: 'prepared' }))
  fs.writeFileSync(receiptPath, JSON.stringify({ schemaVersion: 1, taskId: 'task_accepted_before_cancel', model: 'muse-video' }))
  const before = [manifestPath, receiptPath, ...fixture.records.map(record => record.path)].map(file => fs.readFileSync(file))
  const previous = { url: process.env.OPENPET_BRIDGE_URL, token: process.env.OPENPET_BRIDGE_TOKEN, fetch: global.fetch }
  t.after(() => {
    global.fetch = previous.fetch
    for (const [key, value] of [['OPENPET_BRIDGE_URL', previous.url], ['OPENPET_BRIDGE_TOKEN', previous.token]]) {
      if (value == null) delete process.env[key]
      else process.env[key] = value
    }
  })
  process.env.OPENPET_BRIDGE_URL = 'http://127.0.0.1:1'
  process.env.OPENPET_BRIDGE_TOKEN = 'fixture-token'
  const paid = []
  global.fetch = async (url, options) => {
    if (String(url).endsWith('/creator/model-settings')) return new Response(JSON.stringify({ config: { videoGeneration: { hasApiKey: true, model: 'muse-video' } } }), { status: 200 })
    paid.push({ url: String(url), body: options.body })
    return new Response(JSON.stringify({ ok: false, error: 'unexpected paid replacement', errorCode: 'video_generation_outcome_unknown', retryable: false }), { status: 503 })
  }
  const runtime = await createQualityFirstHostRuntime({ dataDir: fixture.dataDir, run: { runId: fixture.runId, input: { referenceImage: fixture.canonical } }, planOverride: plan })
  await assert.rejects(runtime.runAction({ actionId: 'waving', canonical: fixture.canonical, profile: { hash: fixture.bindings.profileHash } }), error => {
    assert.equal(error.code, 'video_recovery_required')
    assert.equal(error.retryable, false)
    assert.equal(error.taskId, 'task_accepted_before_cancel')
    assert.equal(error.candidateId, candidateId)
    assert.equal(error.recoveryStage, 'accepted-task')
    return true
  })
  assert.equal(paid.length, 0, 'neither video nor image generation is allowed before task reconciliation')
  assert.deepEqual([manifestPath, receiptPath, ...fixture.records.map(record => record.path)].map(file => fs.readFileSync(file)), before)
})

test('passed video candidates remain recoverable if interrupted before action checkpoint publication', async () => {
  const fixture = await createInterruptedVideoFixture({ indexes: [1, 2], interruptedIndexes: [] })
  for (const record of fixture.records) writeCandidateRecord({ dataDir: fixture.dataDir, runId: fixture.runId, scope: 'action-waving', candidate: {
    ...record.candidate, evaluationState: 'completed', technicalEligible: true, recommended: true,
    qa: { ok: true, failures: [] }, gate: { ok: true, outcome: 'pass', failures: [] }
  } })
  const restored = await hostModelBridgeModule.__testInternals.loadInterruptedVideoActionCandidates(fixture)
  assert.equal(restored.length, 2)
  assert.ok(restored.every(candidate => candidate.gate === undefined), 'fresh quality evaluation still required')
})

test('recovered technical failures still validate retained bytes and block uncertain provider outcomes', async () => {
  for (const defect of ['bytes', 'outcome']) {
    const fixture = await createInterruptedVideoFixture({ indexes: [1, 2] })
    const first = fixture.records[0].candidate
    writeCandidateRecord({ dataDir: fixture.dataDir, runId: fixture.runId, scope: 'action-waving', candidate: {
      ...first, descriptors: undefined, sha256: undefined, technicalEligible: false,
      technicalFailureCodes: [defect === 'outcome' ? 'video_generation_outcome_unknown' : 'video_source_clipped'],
      artifacts: first.artifacts.filter(artifact => artifact.role === 'raw-video')
    } })
    if (defect === 'bytes') fs.appendFileSync(fixture.records[0].rawVideoPath, 'changed')
    await assert.rejects(hostModelBridgeModule.__testInternals.loadInterruptedVideoActionCandidates(fixture), /artifact hash|unresolved provider outcome/)
  }
})

test('a lone unresolved Provider outcome blocks recovery before fresh paid generation', async () => {
  const fixture = await createInterruptedVideoFixture({ indexes: [1], interruptedIndexes: [] })
  const first = fixture.records[0].candidate
  writeCandidateRecord({ dataDir: fixture.dataDir, runId: fixture.runId, scope: 'action-waving', candidate: {
    ...first, descriptors: undefined, sha256: undefined, technicalEligible: false, recommended: false,
    technicalFailureCodes: ['video_generation_outcome_unknown'],
    artifacts: first.artifacts.filter(artifact => artifact.role === 'raw-video')
  } })
  await assert.rejects(hostModelBridgeModule.__testInternals.loadInterruptedVideoActionCandidates(fixture), /unresolved provider outcome/)
})

test('mixed technical and evaluator failure restores paid video without requiring frames from the failed candidate', async () => {
  const fixture = await createInterruptedVideoFixture({ indexes: [1, 2] })
  const first = fixture.records[0].candidate
  writeCandidateRecord({ dataDir: fixture.dataDir, runId: fixture.runId, scope: 'action-waving', candidate: {
    ...first, sha256: undefined, descriptors: undefined,
    artifacts: first.artifacts.filter(artifact => ['raw-video', 'video-first-frame'].includes(artifact.role)),
    requestId: 'paid-technical', technicalEligible: false, recommended: false,
    failureCodes: ['video_source_clipped'], technicalFailureCodes: ['video_source_clipped']
  } })
  const restored = await hostModelBridgeModule.__testInternals.loadInterruptedVideoActionCandidates(fixture)
  assert.equal(restored.length, 2)
  assert.equal(restored[0].requestId, 'paid-technical')
  assert.equal(restored[0].processed, undefined)
  assert.equal(restored[0].descriptors, undefined)
  assert.deepEqual(restored[0].technicalFailureCodes, ['video_source_clipped'])
  assert.equal(restored[1].processed.frames.length, 4)
  const result = await generateSelectedFullPetAction({ context: { actionId: 'waving', generationKind: 'video' }, existingCandidates: restored,
    reserveCreativeDispatch: async () => assert.fail('evaluate surviving paid video first'),
    generateCandidate: async () => assert.fail('no replacement needed'),
    processCandidate: async candidate => ({ ...candidate, qa: { ok: true, failures: [] } }),
    evaluateCandidate: async () => ({ gate: { ok: true, outcome: 'pass', failures: [] } })
  })
  assert.equal(result.ok, true)
})

test('retained video batch restores paid media and revalidates original frame coordinates without visual verdicts', async () => {
  const fixture = await createInterruptedVideoFixture()
  const resume = hostModelBridgeModule.__testInternals.loadInterruptedVideoActionCandidates
  assert.equal(typeof resume, 'function')
  const restored = await resume(fixture)
  assert.equal(restored.length, 3)
  assert.deepEqual(restored.map(candidate => candidate.attemptKind), ['initial', 'initial', 'duplicate-replacement'])
  assert.equal(restored[0].provider, 'mango-api')
  assert.equal(restored[1].gate, undefined, 'transport failure is re-evaluated')
  assert.ok(restored.every(candidate => candidate.videoReview?.outcome === 'not-evaluated'))
  assert.ok(restored.every(candidate => candidate.processed.metrics.frames.length === 4))
  for (const candidate of restored) {
    for (const frame of candidate.processed.reviewFrames) {
      const source = fixture.records.find(record => record.candidate.candidateId === candidate.candidateId).candidate.artifacts.find(artifact => artifact.role === `review-frame-${frame.index + 1}`)
      assert.equal(frame.sha256, source.sha256, 'do not rescale or move retained review frames')
    }
  }
  const evaluated = []
  await generateSelectedFullPetAction({ context: { actionId: 'waving' }, existingCandidates: restored,
    reserveCreativeDispatch: async () => assert.fail('must evaluate the retained batch before buying another video'),
    generateCandidate: async () => assert.fail('unexpected paid video generation'),
    processCandidate: async candidate => ({ ...candidate, qa: { ok: true, failures: [] }, technicalEligible: true }),
    evaluateCandidate: async candidate => { evaluated.push(candidate.candidateId); return { gate: { ok: true, outcome: 'pass', failures: [] }, evaluation: { recommendation: 'pass', confidence: 0.99, scores: { overall: 95 }, defects: [] } } }
  })
  assert.equal(evaluated.length, 3)
})

test('interrupted video recovery rejects stale bindings, tampered paid evidence and incomplete batches without dispatch', async () => {
  const resume = hostModelBridgeModule.__testInternals.loadInterruptedVideoActionCandidates
  assert.equal(typeof resume, 'function')
  for (const key of ['planHash', 'canonicalHash', 'profileHash', 'processorVersion', 'qualityProfileHash']) {
    const fixture = await createInterruptedVideoFixture()
    fixture.bindings = { ...fixture.bindings, [key]: key === 'processorVersion' ? 13 : 'c'.repeat(64) }
    await assert.rejects(resume(fixture), /video.*recover|retained.*video/i, key)
  }
  for (const mutate of [
    fixture => { fixture.model = 'grok-imagine-video' },
    fixture => { fixture.provider = 'different-provider' },
    fixture => fs.writeFileSync(fixture.records[0].rawVideoPath, 'tampered'),
    fixture => fs.writeFileSync(fixture.records[0].candidate.artifacts.find(artifact => artifact.role === 'review-frame-2').path, 'tampered'),
    fixture => { const record = JSON.parse(fs.readFileSync(fixture.records[0].path, 'utf8')); record.candidate.attemptKind = 'repair'; fs.writeFileSync(fixture.records[0].path, JSON.stringify(record)) },
    fixture => fs.writeFileSync(path.join(fixture.dataDir, fixture.canonical.relativePath), 'tampered canonical')
  ]) {
    const fixture = await createInterruptedVideoFixture()
    mutate(fixture)
    await assert.rejects(resume(fixture), /video.*recover|retained.*video/i)
  }
})

for (const repair of [true, false]) test(`host directed retry resumes an interrupted ${repair ? 'single repair' : 'initial batch'} without dispatching paid generation`, async () => {
  const fixture = await createInterruptedVideoFixture({ repair })
  const plan = createSpriteAssetPlan({ version: 1, revision: 1, character: { assetClass: 'grounded-compact-character' }, actions: [{ actionId: 'waving' }] })
  const profile = { hash: fixture.bindings.profileHash }
  const record = JSON.parse(fs.readFileSync(fixture.records[0].path, 'utf8'))
  for (const retained of fixture.records) {
    const entry = JSON.parse(fs.readFileSync(retained.path, 'utf8'))
    entry.candidate.bindings.planHash = plan.hash
    entry.candidate.bindings.processorVersion = 13
    fs.writeFileSync(retained.path, JSON.stringify(entry))
  }
  const previous = { url: process.env.OPENPET_BRIDGE_URL, token: process.env.OPENPET_BRIDGE_TOKEN, fetch: global.fetch }
  process.env.OPENPET_BRIDGE_URL = 'http://127.0.0.1:1'
  process.env.OPENPET_BRIDGE_TOKEN = 'fixture-token'
  global.fetch = async url => {
    if (String(url).endsWith('/creator/model-settings')) return new Response(JSON.stringify({ config: { videoGeneration: { hasApiKey: true, provider: 'mango-api', model: 'muse-video' } } }), { status: 200 })
    if (String(url).endsWith('/creator/hatch-pet/evaluate')) return new Response(JSON.stringify({ result: { gate: { ok: false, outcome: 'reject', failures: ['visual-defect-style-drift'] } } }), { status: 200 })
    assert.fail(`unexpected paid bridge call ${url}`)
  }
  try {
    const runtime = await createQualityFirstHostRuntime({ dataDir: fixture.dataDir, run: { runId: fixture.runId, input: { referenceImage: fixture.canonical } }, planOverride: plan })
    const result = await runtime.runAction({ actionId: 'waving', canonical: fixture.canonical, profile, reasonDirectedRepair: true })
    assert.equal(result.candidates.length, repair ? 1 : 3)
    assert.equal(result.candidates[0].attemptKind, repair ? 'repair' : 'initial')
    assert.equal(fs.existsSync(fixture.records[0].path), true)
    const saved = JSON.parse(fs.readFileSync(fixture.records[0].path, 'utf8'))
    assert.equal(saved.candidate.candidateId, record.candidate.candidateId)
    assert.equal(saved.candidate.artifacts.find(artifact => artifact.role === 'raw-video').sha256, record.candidate.artifacts.find(artifact => artifact.role === 'raw-video').sha256)
  } finally {
    global.fetch = previous.fetch
    if (previous.url == null) delete process.env.OPENPET_BRIDGE_URL
    else process.env.OPENPET_BRIDGE_URL = previous.url
    if (previous.token == null) delete process.env.OPENPET_BRIDGE_TOKEN
    else process.env.OPENPET_BRIDGE_TOKEN = previous.token
  }
})

test('explicit video processor migration redecodes retained failed video, removes enclosed matte and archives original verdict', async () => {
  const fixture = await createInterruptedVideoFixture({ repair: true })
  const migrate = hostModelBridgeModule.__testInternals.loadReprocessableVideoActionCandidates
  assert.equal(typeof migrate, 'function')
  const mattePath = path.join(fixture.dataDir, `runs/${fixture.runId}/original-reference.png`)
  fs.copyFileSync(path.join(fixture.dataDir, fixture.canonical.relativePath), mattePath)
  const matteReference = { relativePath: `runs/${fixture.runId}/original-reference.png`, sha256: fixture.canonical.sha256 }
  await sharp(Buffer.from('<svg width="512" height="512"><ellipse cx="256" cy="280" rx="110" ry="155" fill="#ffb344"/><circle cx="256" cy="280" r="25" fill="#12ff4d"/></svg>')).png().toFile(path.join(fixture.dataDir, fixture.canonical.relativePath))
  fixture.canonical.sha256 = crypto.createHash('sha256').update(fs.readFileSync(path.join(fixture.dataDir, fixture.canonical.relativePath))).digest('hex')
  fixture.bindings.canonicalHash = fixture.canonical.sha256
  const sourceRecord = JSON.parse(fs.readFileSync(fixture.records[0].path, 'utf8'))
  sourceRecord.candidate.bindings.canonicalHash = fixture.canonical.sha256
  sourceRecord.candidate.gate = { ok: false, outcome: 'reject', failures: ['visual-defect-style-drift'] }
  sourceRecord.candidate.evaluation = { scores: { overall: 74 }, recommendation: 'reject' }
  fs.writeFileSync(fixture.records[0].path, JSON.stringify(sourceRecord))
  const decodedFrames = []
  for (let frame = 1; frame <= 4; frame += 1) {
    const framePath = path.join(fixture.dataDir, `runs/${fixture.runId}/source-${frame}.png`)
    await sharp(Buffer.from(`<svg width="512" height="512"><rect width="512" height="512" fill="#12ff4d"/><ellipse cx="256" cy="280" rx="110" ry="155" fill="#ffb344"/><circle cx="256" cy="280" r="25" fill="#12ff4d"/></svg>`)).png().toFile(framePath)
    decodedFrames.push(framePath)
  }
  const newBindings = { ...fixture.bindings, processorVersion: 13 }
  let decodeCount = 0
  const candidates = await migrate({ ...fixture, matteReference, bindings: newBindings, scaleProfile: { runtimeStandingHeightPx: 92, runtimeCell: { height: 128 } },
    decode: async options => { decodeCount += 1; assert.equal(options.videoPath, fs.realpathSync.native(fixture.records[0].rawVideoPath)); return { framePaths: decodedFrames } }
  })
  assert.equal(decodeCount, 1)
  assert.equal(candidates.length, 1)
  assert.notEqual(candidates[0].candidateId, sourceRecord.candidate.candidateId)
  assert.equal(candidates[0].originCandidateId, sourceRecord.candidate.candidateId)
  assert.equal(candidates[0].sourceProcessorVersion, 12)
  assert.equal(candidates[0].gate, undefined)
  assert.equal(candidates[0].evaluation, undefined)
  assert.equal(fs.existsSync(fixture.records[0].path), false, 'source record lives in immutable archive')
  const origin = candidates[0].artifacts.find(artifact => artifact.role === 'reprocess-source-candidate')
  assert.ok(origin)
  const archived = JSON.parse(fs.readFileSync(origin.path, 'utf8'))
  assert.equal(archived.candidate.evaluation.scores.overall, 74)
  assert.equal(archived.candidate.bindings.processorVersion, 12)
  const output = await sharp(candidates[0].processed.reviewFrames[0].path).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  const center = Math.floor(output.info.height * 0.58) * output.info.width + Math.floor(output.info.width * 0.5)
  assert.equal(output.data[center * 4 + 3], 0, 'independent source guard removes enclosed green despite contaminated canonical')
  const saved = writeCandidateRecord({ dataDir: fixture.dataDir, runId: fixture.runId, scope: 'action-waving', candidate: { ...candidates[0], bindings: newBindings } })
  const persisted = JSON.parse(fs.readFileSync(path.join(fixture.dataDir, saved.relativePath), 'utf8')).candidate
  assert.equal(persisted.originCandidateId, sourceRecord.candidate.candidateId)
  assert.equal(persisted.sourceProcessorVersion, 12)
  const retainedRepair = await migrate({ ...fixture, bindings: newBindings, decode: async () => ({ framePaths: decodedFrames }) })
  assert.equal(retainedRepair.length, 1, 'a complete hash-bound paid repair source can migrate without its missing initial batch')
  assert.equal(retainedRepair[0].originCandidateId, sourceRecord.candidate.candidateId)
})

test('video processor migration retains the action palette instead of dropping its green accessory', async t => {
  const fixture = await createInterruptedVideoFixture({ repair: true })
  t.after(() => fs.rmSync(fixture.dataDir, { recursive: true, force: true }))
  const reference = path.join(fixture.dataDir, `runs/${fixture.runId}/action-palette.png`)
  await sharp({ create: { width: 2, height: 1, channels: 4, background: '#18cd3a' } }).png().toFile(reference)
  const referenceHash = crypto.createHash('sha256').update(fs.readFileSync(reference)).digest('hex')
  const recordPath = fixture.records[0].path, record = JSON.parse(fs.readFileSync(recordPath, 'utf8'))
  record.candidate.artifacts.push({ role: 'matte-reference', relativePath: path.relative(fixture.dataDir, reference).split(path.sep).join('/'), sha256: referenceHash })
  fs.writeFileSync(recordPath, JSON.stringify(record))
  const source = path.join(fixture.dataDir, `runs/${fixture.runId}/green-sleeve.png`)
  await sharp(Buffer.from('<svg width="64" height="64"><rect width="64" height="64" fill="#12ff4d"/><rect x="20" y="12" width="24" height="42" fill="#ffb344"/><rect x="12" y="24" width="12" height="14" fill="#18cd3a"/></svg>')).png().toFile(source)
  const candidates = await hostModelBridgeModule.__testInternals.loadReprocessableVideoActionCandidates({ ...fixture,
    bindings: { ...fixture.bindings, processorVersion: 13 }, decode: async () => ({ framePaths: Array(4).fill(source) }) })
  const retained = candidates[0].artifacts.find(a => a.role === 'matte-reference')
  assert.equal(retained.sha256, referenceHash)
  const pixels = await sharp(candidates[0].processed.reviewFrames[0].path).ensureAlpha().raw().toBuffer()
  let green = 0
  for (let i = 0; i < pixels.length; i += 4) if (pixels[i] === 24 && pixels[i + 1] === 205 && pixels[i + 2] === 58 && pixels[i + 3] === 255) green++
  assert.ok(green > 100, 'migration must not erase the action-specific sleeve')
})

test('host migrates a real retained MP4 through the project decoder and current matte without video-provider calls', async t => {
  const { spawnSync } = require('node:child_process')
  if (spawnSync('ffmpeg', ['-version']).status !== 0 || spawnSync('ffprobe', ['-version']).status !== 0) {
    t.skip('ffmpeg and ffprobe are required for real MP4 migration')
    return
  }
  const fixture = await createInterruptedVideoFixture({ repair: true })
  t.after(() => fs.rmSync(fixture.dataDir, { recursive: true, force: true }))
  const source = path.join(fixture.dataDir, `runs/${fixture.runId}/encoded-source.png`)
  await sharp(Buffer.from('<svg width="512" height="512"><rect width="512" height="512" fill="#12ff4d"/><ellipse cx="256" cy="280" rx="110" ry="155" fill="#ffb344"/><circle cx="256" cy="280" r="25" fill="#12ff4d"/></svg>')).png().toFile(source)
  const encoded = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-loop', '1', '-i', source, '-frames:v', '4', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-y', fixture.records[0].rawVideoPath], { encoding: 'utf8' })
  assert.equal(encoded.status, 0, encoded.stderr)
  const plan = createSpriteAssetPlan({ version: 1, revision: 1, character: { assetClass: 'grounded-compact-character' }, actions: [{ actionId: 'waving' }] })
  const record = JSON.parse(fs.readFileSync(fixture.records[0].path, 'utf8'))
  record.candidate.bindings.planHash = plan.hash
  record.candidate.artifacts.find(artifact => artifact.role === 'raw-video').sha256 = crypto.createHash('sha256').update(fs.readFileSync(fixture.records[0].rawVideoPath)).digest('hex')
  record.candidate.gate = { ok: false, outcome: 'reject', failures: ['visual-defect-style-drift'] }
  fs.writeFileSync(fixture.records[0].path, JSON.stringify(record))
  const previous = { url: process.env.OPENPET_BRIDGE_URL, token: process.env.OPENPET_BRIDGE_TOKEN, fetch: global.fetch }
  process.env.OPENPET_BRIDGE_URL = 'http://127.0.0.1:1'
  process.env.OPENPET_BRIDGE_TOKEN = 'fixture-token'
  global.fetch = async url => {
    if (String(url).endsWith('/creator/model-settings')) return new Response(JSON.stringify({ config: { videoGeneration: { hasApiKey: true, provider: 'openai-compatible', model: 'muse-video' } } }), { status: 200 })
    if (String(url).endsWith('/creator/hatch-pet/evaluate')) return new Response(JSON.stringify({ result: { gate: { ok: false, outcome: 'reject', failures: ['visual-defect-style-drift'] } } }), { status: 200 })
    assert.fail(`unexpected paid bridge call ${url}`)
  }
  try {
    const runtime = await createQualityFirstHostRuntime({ dataDir: fixture.dataDir, run: { runId: fixture.runId, input: { referenceImage: fixture.canonical } }, planOverride: plan })
    const result = await runtime.runAction({ actionId: 'waving', canonical: fixture.canonical, profile: { hash: fixture.bindings.profileHash } })
    assert.equal(result.candidates.length, 1)
    assert.equal(result.candidates[0].originCandidateId, record.candidate.candidateId)
    assert.equal(result.candidates[0].processed.frames.length, 4)
    assert.equal(result.processorVersion, 13)
    assert.equal(fs.existsSync(fixture.records[0].path), false)
    const saved = JSON.parse(fs.readFileSync(path.join(fixture.dataDir, result.candidates[0].candidateRecordRelativePath), 'utf8')).candidate
    assert.equal(saved.bindings.processorVersion, 13)
    assert.equal(saved.sourceProcessorVersion, 12)
  } finally {
    global.fetch = previous.fetch
    if (previous.url == null) delete process.env.OPENPET_BRIDGE_URL
    else process.env.OPENPET_BRIDGE_URL = previous.url
    if (previous.token == null) delete process.env.OPENPET_BRIDGE_TOKEN
    else process.env.OPENPET_BRIDGE_TOKEN = previous.token
  }
})

test('video migration recovers only the original repair batch initial videos from its unique archive', async () => {
  const fixture = await createInterruptedVideoFixture()
  const archive = archiveCandidateRevision({ dataDir: fixture.dataDir, runId: fixture.runId, scope: 'action-waving', reason: 'initial-rejected' })
  const batch = fixture.records[0].candidate.candidateId.replace(/-1$/, '')
  writeCandidateRecord({ dataDir: fixture.dataDir, runId: fixture.runId, scope: 'action-waving', candidate: {
    candidateId: `${batch}-4`, attemptKind: 'repair', dispatchIndex: 4, provider: 'openai-compatible', model: 'muse-video',
    bindings: fixture.bindings, technicalEligible: false, failureCodes: ['video_matte_pipeline_invalid']
  } })
  const decoded = fixture.records[0].candidate.artifacts.filter(artifact => /^review-frame-/.test(artifact.role)).map(artifact => artifact.path)
  let count = 0
  const restored = await hostModelBridgeModule.__testInternals.loadReprocessableVideoActionCandidates({ ...fixture, bindings: { ...fixture.bindings, processorVersion: 13 },
    decode: async () => { count += 1; return { framePaths: decoded } }
  })
  assert.equal(count, 3)
  assert.equal(restored.length, 3)
  assert.deepEqual(restored.map(candidate => candidate.originCandidateId), [1, 2, 3].map(index => `${batch}-${index}`))
  assert.deepEqual(restored.map(candidate => candidate.attemptKind), ['initial', 'initial', 'duplicate-replacement'])
  assert.ok(restored.every(candidate => candidate.artifacts.find(artifact => artifact.role === 'reprocess-source-candidate').path.startsWith(fs.realpathSync.native(path.join(fixture.dataDir, archive)))))
  assert.deepEqual(await hostModelBridgeModule.__testInternals.loadReprocessableVideoActionCandidates({ ...fixture, bindings: { ...fixture.bindings, processorVersion: 13 }, decode: async () => assert.fail('do not reprocess twice') }), [])
})

test('video migration finds initial videos through the verified origin of a current migrated repair', async () => {
  const fixture = await createInterruptedVideoFixture()
  archiveCandidateRevision({ dataDir: fixture.dataDir, runId: fixture.runId, scope: 'action-waving', reason: 'initial-rejected' })
  const batch = fixture.records[0].candidate.candidateId.replace(/-1$/, '')
  const repaired = { ...fixture.records[0].candidate, candidateId: `${batch}-4`, attemptKind: 'repair', dispatchIndex: 4 }
  writeCandidateRecord({ dataDir: fixture.dataDir, runId: fixture.runId, scope: 'action-waving', candidate: repaired })
  // First migrate the repair after temporarily keeping its initial archive
  // outside the scanned action archive tree; this emulates the previous code.
  const actionArchive = path.join(fixture.dataDir, `runs/${fixture.runId}/candidate-archives/action-waving`)
  const heldArchive = `${actionArchive}-held`
  fs.renameSync(actionArchive, heldArchive)
  const decode = async () => ({ framePaths: repaired.artifacts.filter(artifact => /^review-frame-/.test(artifact.role)).map(artifact => artifact.path) })
  const newBindings = { ...fixture.bindings, processorVersion: 13 }
  const current = await hostModelBridgeModule.__testInternals.loadReprocessableVideoActionCandidates({ ...fixture, bindings: newBindings, decode })
  const initialRevision = fs.readdirSync(heldArchive)[0]
  fs.renameSync(path.join(heldArchive, initialRevision), path.join(actionArchive, initialRevision))
  assert.equal(current.length, 1)
  const restored = await hostModelBridgeModule.__testInternals.loadReprocessableVideoActionCandidates({ ...fixture, bindings: newBindings, decode })
  assert.equal(restored.length, 3)
  assert.deepEqual(restored.map(candidate => candidate.originCandidateId), [1, 2, 3].map(index => `${batch}-${index}`))
})

test('video migration reprocesses one hash-verified repair source when its initial batch is unavailable', async () => {
  const fixture = await createInterruptedVideoFixture({ repair: true })
  const source = fixture.records[0]
  const sourceRecord = JSON.parse(fs.readFileSync(source.path, 'utf8'))
  const archive = archiveCandidateRevision({ dataDir: fixture.dataDir, runId: fixture.runId, scope: 'action-waving', reason: 'legacy-repair-source' })
  const archivedSourcePath = path.join(fixture.dataDir, archive, source.candidate.candidateId, 'candidate.json')
  const archivedSourceHash = crypto.createHash('sha256').update(fs.readFileSync(archivedSourcePath)).digest('hex')
  const bindings = { ...fixture.bindings, processorVersion: 13 }
  const activeId = 'video-11234567-1234-4567-89ab-0123456789ab-1'
  writeCandidateRecord({ dataDir: fixture.dataDir, runId: fixture.runId, scope: 'action-waving', candidate: {
    candidateId: activeId,
    originCandidateId: source.candidate.candidateId,
    sourceProcessorVersion: 12,
    attemptKind: 'repair',
    dispatchIndex: 1,
    strategyId: 'video-muse-video',
    provider: 'mango-api',
    model: 'muse-video',
    bindings,
    artifacts: [{ role: 'reprocess-source-candidate', path: archivedSourcePath, sha256: archivedSourceHash }]
  } })
  const decodedFrames = source.candidate.artifacts.filter(artifact => /^review-frame-/.test(artifact.role)).map(artifact => artifact.path)
  const restored = await hostModelBridgeModule.__testInternals.loadReprocessableVideoActionCandidates({
    ...fixture,
    bindings,
    decode: async () => ({ framePaths: decodedFrames })
  })
  assert.equal(restored.length, 1)
  assert.equal(restored[0].originCandidateId, source.candidate.candidateId)
  assert.equal(restored[0].attemptKind, 'repair')
  assert.equal(restored[0].processed.frames.length, fixture.action.frameCount)

  const archivedRecord = JSON.parse(fs.readFileSync(archivedSourcePath, 'utf8'))
  const reference = archivedRecord.candidate.artifacts.find(artifact => artifact.role === 'raw-video')
  const retainedVideo = path.resolve(fixture.dataDir, reference.relativePath)
  fs.appendFileSync(retainedVideo, 'tampered')
  await assert.rejects(hostModelBridgeModule.__testInternals.loadReprocessableVideoActionCandidates({
    ...fixture,
    bindings,
    decode: async () => assert.fail('tampered retained video must not reach decode')
  }), /hash|artifact/i)
})

test('completed current-version repair leaves migration recovery so an explicit retry can generate a fresh candidate', async () => {
  const fixture = await createInterruptedVideoFixture({ repair: true })
  const source = fixture.records[0]
  const sourceRecord = JSON.parse(fs.readFileSync(source.path, 'utf8'))
  const archive = archiveCandidateRevision({ dataDir: fixture.dataDir, runId: fixture.runId, scope: 'action-waving', reason: 'reviewed-source' })
  const archivedPath = path.join(fixture.dataDir, archive, source.candidate.candidateId, 'candidate.json')
  const archivedHash = crypto.createHash('sha256').update(fs.readFileSync(archivedPath)).digest('hex')
  writeCandidateRecord({ dataDir: fixture.dataDir, runId: fixture.runId, scope: 'action-waving', candidate: {
    ...sourceRecord.candidate,
    candidateId: 'video-21234567-1234-4567-89ab-0123456789ab-1',
    originCandidateId: source.candidate.candidateId,
    sourceProcessorVersion: 12,
    attemptKind: 'repair',
    evaluationState: 'completed',
    technicalEligible: true,
    recommended: false,
    gate: { ok: false, outcome: 'repair', failures: ['visual-score-overall-below-minimum'] },
    bindings: { ...fixture.bindings, processorVersion: 13 },
    artifacts: [{ role: 'reprocess-source-candidate', path: archivedPath, sha256: archivedHash }]
  } })
  const result = await hostModelBridgeModule.__testInternals.loadReprocessableVideoActionCandidates({
    ...fixture,
    bindings: { ...fixture.bindings, processorVersion: 13 },
    decode: async () => assert.fail('a completed current-version review should start a fresh retry, not migrate again')
  })
  assert.deepEqual(result, [])
})

test('same-batch archive recovery rejects ambiguous revisions and tampered paid evidence before decode', async () => {
  for (const mode of ['ambiguous', 'tampered']) {
    const fixture = await createInterruptedVideoFixture()
    const archive = archiveCandidateRevision({ dataDir: fixture.dataDir, runId: fixture.runId, scope: 'action-waving', reason: 'initial-rejected' })
    const batch = fixture.records[0].candidate.candidateId.replace(/-1$/, '')
    writeCandidateRecord({ dataDir: fixture.dataDir, runId: fixture.runId, scope: 'action-waving', candidate: { candidateId: `${batch}-4`, attemptKind: 'repair', dispatchIndex: 4, provider: 'openai-compatible', model: 'muse-video', bindings: fixture.bindings } })
    if (mode === 'ambiguous') fs.cpSync(path.join(fixture.dataDir, archive), path.join(fixture.dataDir, `${archive}-duplicate`), { recursive: true })
    else {
      const sourceRecord = JSON.parse(fs.readFileSync(path.join(fixture.dataDir, archive, `${batch}-1/candidate.json`), 'utf8'))
      fs.writeFileSync(path.join(fixture.dataDir, sourceRecord.candidate.artifacts.find(artifact => artifact.role === 'raw-video').relativePath), 'tampered archived paid video')
    }
    await assert.rejects(hostModelBridgeModule.__testInternals.loadReprocessableVideoActionCandidates({ ...fixture, bindings: { ...fixture.bindings, processorVersion: 13 }, decode: async () => assert.fail('invalid archived evidence must never decode') }), /retained video recovery/i)
    assert.equal(fs.existsSync(path.join(fixture.dataDir, `runs/${fixture.runId}/candidates/action-waving/${batch}-4/candidate.json`)), true)
  }
})

test('video local migration fails closed on unsupported versions, provider change and tampered source before decoding', async () => {
  const migrate = hostModelBridgeModule.__testInternals.loadReprocessableVideoActionCandidates
  assert.equal(typeof migrate, 'function')
  for (const mutate of [
    options => { options.bindings.processorVersion = 14 },
    options => { options.bindings.processorVersion = 12 },
    options => { options.matteReference = { ...options.canonical, sha256: 'f'.repeat(64) } },
    options => { options.model = 'grok-imagine-video' },
    options => { options.bindings.planHash = 'd'.repeat(64) },
    options => fs.writeFileSync(options.records[0].rawVideoPath, 'tamper')
  ]) {
    const fixture = await createInterruptedVideoFixture({ repair: true })
    const options = { ...fixture, bindings: { ...fixture.bindings, processorVersion: 13 }, decode: async () => assert.fail('invalid evidence must never decode') }
    mutate(options)
    await assert.rejects(migrate(options), /retained video recovery/i)
    assert.equal(fs.existsSync(fixture.records[0].path), true, 'failed migration preserves active source')
  }
})

test('current-bound pre-video pose failure is not a processor migration even with legacy image-model attribution', async () => {
  const fixture = await createInterruptedVideoFixture({ indexes: [3], interruptedIndexes: [] })
  const bindings = { ...fixture.bindings, processorVersion: 13 }
  const source = fixture.records[0].candidate
  const candidate = { candidateId: source.candidateId, attemptKind: 'repair', dispatchIndex: 3, strategyId: 'video-muse-video',
    model: 'gpt-image-2', provider: fixture.provider, technicalEligible: false, technicalFailureCodes: ['video_start_frame_rejected'],
    bindings, modelAttempts: [{ model: 'gpt-image-2', ok: false }] }
  const record = writeCandidateRecord({ dataDir: fixture.dataDir, runId: fixture.runId, scope: 'action-waving', candidate })
  const recordPath = path.join(fixture.dataDir, record.relativePath)
  const before = fs.readFileSync(recordPath)
  const options = { ...fixture, bindings, decode: async () => assert.fail('no video was submitted') }
  assert.deepEqual(await hostModelBridgeModule.__testInternals.loadReprocessableVideoActionCandidates(options), [])
  assert.equal(fs.readFileSync(recordPath).equals(before), true)
  for (const mutate of [c => { c.bindings = { ...c.bindings, planHash: 'f'.repeat(64) } }, c => { c.model = 'unrelated-image-model' },
    c => { c.requestId = 'task_unknown' }, c => { c.artifacts = source.artifacts }]) {
    const changed = JSON.parse(JSON.stringify(candidate)); mutate(changed)
    writeCandidateRecord({ dataDir: fixture.dataDir, runId: fixture.runId, scope: 'action-waving', candidate: changed })
    await assert.rejects(hostModelBridgeModule.__testInternals.loadReprocessableVideoActionCandidates(options), /retained video recovery/i)
  }
})

test('completed rejected video batches are reused under direct-use policy', async () => {
  const fixture = await createInterruptedVideoFixture()
  const resume = hostModelBridgeModule.__testInternals.loadInterruptedVideoActionCandidates
  assert.equal(typeof resume, 'function')
  const record = JSON.parse(fs.readFileSync(fixture.records[1].path, 'utf8'))
  record.candidate.gate = { ok: false, outcome: 'reject', failures: ['visual-score-style-below-minimum'] }
  fs.writeFileSync(fixture.records[1].path, JSON.stringify(record))
  const candidates = await resume(fixture)
  assert.equal(candidates.length, 3)
  assert.ok(candidates.every(candidate => candidate.evaluation === undefined && candidate.gate === undefined))
})

test('action processing bindings invalidate old image mattes and preserve compatible video rows', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-action-version-'))
  const runId = 'scoped-version'
  const reference = `runs/${runId}/reference.png`
  const frame = path.join(dataDir, `runs/${runId}/frame.png`)
  fs.mkdirSync(path.dirname(frame), { recursive: true })
  await sharp({ create: { width: 192, height: 208, channels: 4, background: '#6789ab' } }).png().toFile(frame)
  fs.copyFileSync(frame, path.join(dataDir, reference))
  const plan = createSpriteAssetPlan({ version: 1, revision: 1, character: { assetClass: 'grounded-compact-character' }, actions: ['idle', 'waving', 'jumping', 'failed', 'waiting', 'review', 'running', 'running-right'].map(actionId => ({ actionId })) })
  const canonical = { sha256: 'a'.repeat(64), relativePath: reference }
  const profile = { version: 1 }
  profile.hash = crypto.createHash('sha256').update(JSON.stringify(profile)).digest('hex')
  fs.writeFileSync(path.join(dataDir, `runs/${runId}/character-scale-profile.json`), JSON.stringify(profile))
  const previous = { url: process.env.OPENPET_BRIDGE_URL, token: process.env.OPENPET_BRIDGE_TOKEN, fetch: global.fetch }
  let useVideo = true
  let videoModel = 'grok-imagine-video'
  process.env.OPENPET_BRIDGE_URL = 'http://127.0.0.1:1'
  process.env.OPENPET_BRIDGE_TOKEN = 'fixture-token'
  global.fetch = async url => {
    assert.match(String(url), /creator\/model-settings$/)
    return new Response(JSON.stringify({ config: { videoGeneration: { hasApiKey: useVideo, model: videoModel } } }), { status: 200 })
  }
  try {
    for (videoModel of ['grok-imagine-video', 'muse-video']) for (useVideo of [true, false]) {
      const runtime = await createQualityFirstHostRuntime({ dataDir, run: { runId, input: { referenceImage: { relativePath: reference } } }, planOverride: plan })
      for (const actionId of ['idle', 'waving', 'jumping', 'failed', 'waiting', 'review', 'running', 'running-right', 'running-left']) {
        writeActionCheckpoint({ dataDir, runId, result: { actionId, ok: true,
          bindings: { planHash: plan.hash, canonicalHash: canonical.sha256, profileHash: profile.hash, processorVersion: useVideo ? (actionId.startsWith('running-') ? 15 : actionId === 'running' ? 19 : actionId === 'review' ? 20 : 13) : actionId === 'running' || actionId === 'review' ? 5 : 4, qualityProfileHash: getQualityFirstQualityProfile().hash },
          row: { actionId, quality: 'row-real', frames: [{ path: frame, index: 0, durationMs: 120 }] }
        } })
        const locomotion = actionId.startsWith('running-')
        const work = actionId === 'running'
        const waiting = actionId === 'waiting'
        const jump = actionId === 'jumping'
        const expectedVersion = useVideo ? (locomotion ? 19 : work ? 27 : actionId === 'review' ? 20 : jump ? 18 : waiting ? 14 : 13) : work ? 39 : jump ? 25 : locomotion ? 10 : actionId === 'review' || waiting ? 6 : 5
        assert.equal(runtime.processorVersionForAction(actionId), expectedVersion)
        if (useVideo && !work && !waiting && !jump && !locomotion) {
          if (actionId === 'running-left') {
            // Left is restored by the mirror/package workflow, not dispatched
            // as a generated action in the plan.
            assert.ok(resolveReusableActionResult({ dataDir, runId, actionId, planHash: plan.hash, canonicalHash: canonical.sha256, profileHash: profile.hash, processorVersion: expectedVersion, qualityProfileHash: getQualityFirstQualityProfile().hash, requireBindings: true }))
          } else {
            const result = await runtime.runAction({ actionId, canonical, profile })
            assert.equal(result.checkpointReused, true, actionId)
          }
        } else {
          assert.equal(resolveReusableActionResult({ dataDir, runId, actionId, planHash: plan.hash, canonicalHash: canonical.sha256, profileHash: profile.hash, processorVersion: runtime.processorVersionForAction(actionId), qualityProfileHash: getQualityFirstQualityProfile().hash, requireBindings: true }), null)
          await runtime.persistActionResult({ actionId, canonical, profile, result: { ok: false, failureCode: 'fixture' } })
          assert.equal(readActionCheckpoints({ dataDir, runId }).actions[actionId].bindings.processorVersion, expectedVersion)
        }
      }
      assert.deepEqual(await runtime.createCharacterScaleProfile({ canonical, idle: { checkpointReused: true } }), profile)
    }
  } finally {
    global.fetch = previous.fetch
    if (previous.url == null) delete process.env.OPENPET_BRIDGE_URL
    else process.env.OPENPET_BRIDGE_URL = previous.url
    if (previous.token == null) delete process.env.OPENPET_BRIDGE_TOKEN
    else process.env.OPENPET_BRIDGE_TOKEN = previous.token
  }
})

for (const actionId of ['running-right', 'running', 'jumping']) test(`image ${actionId} preserves preparation service failure and stops before sheets`, async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-image-side-contact-'))
  const runId = 'side-contact'
  const canonicalPath = path.join(dataDir, 'canonical.png')
  await sharp({ create: { width: 192, height: 208, channels: 4, background: '#ffbb55' } }).png().toFile(canonicalPath)
  const plan = createSpriteAssetPlan({ version: 1, revision: 1, character: { assetClass: 'grounded-compact-character' }, actions: [{ actionId }] })
  const priorPose = path.join(dataDir, `runs/${runId}/keyframes/actions/${actionId}-start-keyframe/0001.png`)
  fs.mkdirSync(path.dirname(priorPose), { recursive: true })
  fs.writeFileSync(priorPose, 'previous paid pose')
  const priorRecord = writeCandidateRecord({ dataDir, runId, scope: `action-${actionId}`, candidate: {
    candidateId: 'candidate-3',
    artifacts: [{ role: 'action-start-frame', path: priorPose, sha256: crypto.createHash('sha256').update(fs.readFileSync(priorPose)).digest('hex') }],
    evaluation: { recommendation: 'repair', scores: { overall: 64 } }
  } })
  const previous = { fetch: global.fetch, url: process.env.OPENPET_BRIDGE_URL, token: process.env.OPENPET_BRIDGE_TOKEN }
  process.env.OPENPET_BRIDGE_URL = 'http://127.0.0.1:1'
  process.env.OPENPET_BRIDGE_TOKEN = 'fixture-token'
  const images = []
  global.fetch = async (url, options) => {
    if (String(url).endsWith('/creator/model-settings')) return new Response(JSON.stringify({ config: { model: 'gpt-image-2', videoGeneration: { hasApiKey: false } } }))
    assert.match(String(url), /creator\/model-image-generate$/)
    assert.equal(fs.existsSync(path.join(dataDir, priorRecord.relativePath)), false, 'archive previous candidate records before mutable pose inputs or paid requests')
    const revisions = fs.readdirSync(path.join(dataDir, `runs/${runId}/candidate-archives/action-${actionId}`))
    assert.equal(revisions.length, 1)
    const archived = JSON.parse(fs.readFileSync(path.join(dataDir, `runs/${runId}/candidate-archives/action-${actionId}/${revisions[0]}/candidate-3/candidate.json`)))
    assert.equal(fs.readFileSync(path.join(dataDir, archived.candidate.artifacts[0].relativePath), 'utf8'), 'previous paid pose')
    assert.equal(archived.candidate.evaluation.scores.overall, 64)
    images.push(JSON.parse(options.body))
    return new Response(JSON.stringify({ ok: false, error: 'fixture pose rejection', code: 'provider_http_error' }), { status: 400 })
  }
  try {
    const runtime = await createQualityFirstHostRuntime({ dataDir, run: { runId, input: { referenceImage: { relativePath: 'canonical.png' } } }, planOverride: plan })
    await assert.rejects(runtime.runAction({ actionId, canonical: { relativePath: 'canonical.png', sha256: 'a'.repeat(64) }, profile: {} }), { code: 'provider_http_error' })
    assert.equal(images.length, 1)
    assert.equal(images[0].traceContext.stage, 'action-start-keyframe')
    assert.equal(images[0].referenceImages.length, 1)
    assert.equal(images[0].referenceImages[0].relativePath, 'canonical.png')
    assert.equal(fs.existsSync(path.join(dataDir, `runs/${runId}/references/${actionId}/action-reference-board.png`)), false)
  } finally {
    global.fetch = previous.fetch
    if (previous.url == null) delete process.env.OPENPET_BRIDGE_URL
    else process.env.OPENPET_BRIDGE_URL = previous.url
    if (previous.token == null) delete process.env.OPENPET_BRIDGE_TOKEN
    else process.env.OPENPET_BRIDGE_TOKEN = previous.token
  }
})

test('image work dispatch uses both QA-prepared motion poses and retains them with each paid sheet', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-image-work-motion-'))
  const runId = 'work-motion-path'
  const canonicalPath = path.join(dataDir, 'canonical.png')
  await sharp(Buffer.from('<svg width="300" height="320"><ellipse cx="150" cy="150" rx="90" ry="115" fill="#ffcc44"/><path d="M105 245 L95 275 L122 275 L132 246 M165 246 L175 275 L200 275 L193 245" fill="#f78528"/></svg>')).png().toFile(canonicalPath)
  const canonical = { relativePath: 'canonical.png', sha256: crypto.createHash('sha256').update(fs.readFileSync(canonicalPath)).digest('hex') }
  const plan = createSpriteAssetPlan({ character: { assetClass: 'grounded-compact-character' }, actions: [{ actionId: 'running' }] })
  const previous = { fetch: global.fetch, url: process.env.OPENPET_BRIDGE_URL, token: process.env.OPENPET_BRIDGE_TOKEN }
  process.env.OPENPET_BRIDGE_URL = 'http://127.0.0.1:1'
  process.env.OPENPET_BRIDGE_TOKEN = 'fixture-token'
  const stages = []
  const sourceReviews = []
  let rejectSource = false
  global.fetch = async (url, options) => {
    if (String(url).endsWith('/creator/model-settings')) return new Response(JSON.stringify({ config: { model: 'gpt-image-2', videoGeneration: { hasApiKey: false } } }))
    const request = JSON.parse(options.body)
    if (String(url).endsWith('/creator/hatch-pet/evaluate')) {
      const sourceReview = request.scope === 'canonical' && Boolean(request.qa.poseIntent)
      if (sourceReview) sourceReviews.push(request.qa.poseIntent)
      return new Response(JSON.stringify({ ok: true, result: {
        gate: { ok: sourceReview && !rejectSource, failures: sourceReview && !rejectSource ? [] : ['visual-defect-action-unreadable'] }, evaluation: { scores: { overall: sourceReview ? 95 : 60 } }
      } }))
    }
    assert.match(String(url), /creator\/model-image-generate$/)
    const stage = request.traceContext.stage
    stages.push(stage)
    const relativePath = `${request.output.dataRelativeDir}/0001.png`
    const file = path.join(dataDir, relativePath)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    if (stage === 'action-start-keyframe') fs.copyFileSync(canonicalPath, file)
    else if (stage === 'action-peak-keyframe') {
      assert.deepEqual(sourceReviews, ['work-contact'], 'lift must wait for contact visual approval')
      assert.equal(stages[0], 'action-start-keyframe')
      assert.equal(request.referenceImages.length, 1)
      const conditioningPath = path.join(dataDir, request.referenceImages[0].relativePath)
      assert.notEqual(conditioningPath, path.join(dataDir, `runs/${runId}/keyframes/actions/running-start-keyframe/0001.png`))
      assert.equal(request.referenceImages[0].role, 'work-contact-conditioning')
      assert.match(path.basename(conditioningPath), /-source\.png$/)
      assert.equal((await sharp(fs.readFileSync(conditioningPath)).metadata()).width, 300)
      assert.match(request.prompt, /exact white paw silhouette and pixel texture/i)
      assert.match(request.prompt, /wrist, forearm and upper arm completely still/i)
      assert.match(request.prompt, /leading tip edge upward exactly four source pixels/i)
      await sharp(canonicalPath).composite([{ input: Buffer.from('<svg width="300" height="320"><rect x="130" y="150" width="5" height="5" fill="#ccaa22"/></svg>') }]).png().toFile(file)
    } else {
      assert.equal(stage, 'action-candidate')
      assert.deepEqual(sourceReviews, ['work-contact', 'work-lift'], 'sheets must wait for both source approvals')
      const board = JSON.parse(fs.readFileSync(path.join(dataDir, `runs/${runId}/references/running/action-reference-board.json`)))
      assert.equal(board.referenceLayout, 'canonical-with-work-motion')
      assert.notEqual(board.regions[1].sourceSha256, board.regions[2].sourceSha256)
      const input = await sharp(canonicalPath).resize({ height: 300 }).png().toBuffer()
      await sharp({ create: { width: 1024, height: 1024, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
        .composite(Array.from({ length: 6 }, (_, i) => ({ input, left: Math.round((i % 3) * 1024 / 3 + 25), top: Math.floor(i / 3) * 512 + 100 }))).png().toFile(file)
    }
    return new Response(JSON.stringify({ ok: true, provider: 'fixture', result: { outputs: [{ dataRelativePath: relativePath }] } }))
  }
  try {
    const runtime = await createQualityFirstHostRuntime({ dataDir, run: { runId, input: { referenceImage: canonical } }, planOverride: plan })
    const result = await runtime.runAction({ actionId: 'running', canonical, profile: {} })
    assert.deepEqual(stages.slice(0, 2), ['action-start-keyframe', 'action-peak-keyframe'])
    assert.equal(stages.filter(stage => stage === 'action-peak-keyframe').length, 1)
    assert.ok(result.candidates.length > 0)
    const rigCandidate = result.candidates.find(candidate => candidate.dispatchIndex === 2)
    assert.equal(rigCandidate.provenance.kind, 'canonical-rig')
    const manifest = JSON.parse(fs.readFileSync(path.join(dataDir, rigCandidate.provenance.manifest.relativePath)))
    assert.equal(manifest.rig.type, 'prepared-work-motion')
    assert.notEqual(manifest.poseReference.sha256, manifest.peakReference.sha256)
    assert.equal(stages.filter(stage => stage === 'action-candidate').length, 2, 'the second initial candidate uses approved poses, then repair requests a fresh Provider sheet')
    assert.equal(result.candidates.find(candidate => candidate.dispatchIndex === 2).provenance.kind, 'canonical-rig')
    for (const candidate of result.candidates) {
      const record = JSON.parse(fs.readFileSync(path.join(dataDir, candidate.candidateRecordRelativePath))).candidate
      for (const role of ['action-start-frame', 'action-peak-frame', 'action-reference-board', 'peak-conditioning-board', 'peak-conditioning-metadata', 'peak-conditioning-source',
        'work-contact-visual-board', 'work-contact-visual-verdict', 'work-lift-visual-board', 'work-lift-visual-verdict']) {
        const artifact = record.artifacts.find(artifact => artifact.role === role)
        assert.ok(artifact, role)
        assert.equal(crypto.createHash('sha256').update(fs.readFileSync(path.join(dataDir, artifact.relativePath))).digest('hex'), artifact.sha256)
      }
    }
    assert.equal(result.ok, false, 'motion references cannot bypass the original action gate')
    rejectSource = true
    const priorStageCount = stages.length
    await assert.rejects(runtime.runAction({ actionId: 'running', canonical, profile: {} }), { code: 'action_pose_visual_gate_failed' })
    assert.deepEqual(stages.slice(priorStageCount), ['action-start-keyframe'], 'visual source failure must stop before lift or sheets')
  } finally {
    global.fetch = previous.fetch
    if (previous.url == null) delete process.env.OPENPET_BRIDGE_URL
    else process.env.OPENPET_BRIDGE_URL = previous.url
    if (previous.token == null) delete process.env.OPENPET_BRIDGE_TOKEN
    else process.env.OPENPET_BRIDGE_TOKEN = previous.token
  }
})

test('image jumping compares a prepared rig with the Provider and preserves prior rig evidence', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-image-jump-rig-'))
  const runId = 'image-jump-rig'
  const runDir = path.join(dataDir, 'runs', runId)
  fs.mkdirSync(runDir, { recursive: true })
  const canonicalPath = path.join(runDir, 'canonical.png')
  await sharp(Buffer.from('<svg width="300" height="320"><ellipse cx="150" cy="150" rx="90" ry="115" fill="#ffcc44"/><path d="M105 245 L95 275 L122 275 L132 246 M165 246 L175 275 L200 275 L193 245" fill="#f78528"/></svg>')).png().toFile(canonicalPath)
  const canonical = { relativePath: `runs/${runId}/canonical.png`, sha256: crypto.createHash('sha256').update(fs.readFileSync(canonicalPath)).digest('hex') }
  const plan = createSpriteAssetPlan({ version: 1, revision: 1, character: { assetClass: 'grounded-compact-character' }, actions: [{ actionId: 'jumping' }] })
  const profile = { runtimeStandingHeightPx: 92, runtimeCell: { width: 128, height: 128 } }
  profile.hash = crypto.createHash('sha256').update(JSON.stringify(profile)).digest('hex')
  // Candidate records may already have been archived while their immutable rig
  // evidence still occupies the previous attempt's candidate-id directory.
  const priorRigDir = path.join(runDir, 'candidates/jumping/candidate-4/rig')
  fs.mkdirSync(priorRigDir, { recursive: true })
  const priorEvidence = path.join(priorRigDir, 'retained-evidence.json')
  fs.writeFileSync(priorEvidence, '{"original":"preserve"}\n')
  const previous = { fetch: global.fetch, url: process.env.OPENPET_BRIDGE_URL, token: process.env.OPENPET_BRIDGE_TOKEN }
  process.env.OPENPET_BRIDGE_URL = 'http://127.0.0.1:1'
  process.env.OPENPET_BRIDGE_TOKEN = 'fixture-token'
  const images = []; const evaluations = []
  let rejectPeak = false
  let rejectedPose = ''
  const sourceReviews = []
  global.fetch = async (url, options) => {
    if (String(url).endsWith('/creator/model-settings')) return new Response(JSON.stringify({ config: { model: 'gpt-image-2', videoGeneration: { hasApiKey: false } } }))
    const request = JSON.parse(options.body)
    if (String(url).endsWith('/creator/model-image-generate')) {
      images.push(request)
      if (request.traceContext.stage === 'action-peak-keyframe') assert.ok(sourceReviews.includes('jump-crouch'), 'crouch review precedes apex dispatch')
      if (request.traceContext.stage === 'action-candidate') assert.ok(sourceReviews.includes('jump-apex'), 'apex review precedes sheets')
      if (rejectPeak && request.traceContext.stage === 'action-peak-keyframe') {
        return new Response(JSON.stringify({ ok: true, provider: 'fixture', result: { outputs: [] } }))
      }
      if (['action-start-keyframe', 'action-peak-keyframe'].includes(request.traceContext.stage)) {
        const relativePath = `${request.output.dataRelativeDir}/0001.png`
        fs.mkdirSync(path.dirname(path.join(dataDir, relativePath)), { recursive: true })
        if (request.traceContext.stage === 'action-start-keyframe') fs.copyFileSync(canonicalPath, path.join(dataDir, relativePath))
        else {
          assert.match(request.prompt, /fold.*existing.*support.*limbs/i)
          assert.match(request.prompt, /attached grounded crouch.*starting pose/i)
          assert.equal(request.referenceImages[0].role, 'jump-crouch-conditioning')
          assert.equal(request.referenceImages[0].sha256, crypto.createHash('sha256').update(fs.readFileSync(path.join(dataDir, request.referenceImages[0].relativePath))).digest('hex'))
          await sharp(canonicalPath).composite([{ input: Buffer.from('<svg width="300" height="320"><rect x="150" y="200" width="6" height="6" fill="#e85"/></svg>') }]).png().toFile(path.join(dataDir, relativePath))
        }
        return new Response(JSON.stringify({ ok: true, provider: 'fixture', result: { outputs: [{ dataRelativePath: relativePath }] } }))
      }
      // Reproduce shape/scale drift in an otherwise valid paid sheet.
      const relativePath = `${request.output.dataRelativeDir}/0001.png`
      const file = path.join(dataDir, relativePath)
      fs.mkdirSync(path.dirname(file), { recursive: true })
      const cells = await Promise.all([96, 80, 145, 60, 96].map(async (height, index) => ({
        input: await sharp(canonicalPath).resize({ height }).png().toBuffer(),
        left: Math.round((index % 3) * 1024 / 3 + 120),
        top: Math.round(Math.floor(index / 3) * 512 + 350 - height)
      })))
      await sharp({ create: { width: 1024, height: 1024, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).composite(cells).png().toFile(file)
      return new Response(JSON.stringify({ ok: true, provider: 'fixture', result: { outputs: [{ dataRelativePath: relativePath }] } }))
    }
    assert.match(String(url), /creator\/hatch-pet\/evaluate$/)
    evaluations.push(request)
    if (request.scope === 'canonical') {
      sourceReviews.push(request.qa.poseIntent)
      return new Response(JSON.stringify({ ok: true, result: { gate: { ok: request.qa.poseIntent !== rejectedPose, failures: [] } } }))
    }
    return new Response(JSON.stringify({ ok: true, result: { gate: { ok: false, failures: ['visual-defect-action-unreadable'] }, evaluation: { scores: { overall: 80 } } } }))
  }
  try {
    // Exercise the full host path: paid sheets, QA failure, repair and verdict.
    const runtime = await createQualityFirstHostRuntime({ dataDir, run: { runId, input: { referenceImage: canonical } }, planOverride: plan })
    const result = await runtime.runAction({ actionId: 'jumping', canonical, profile })
    const referenceBoard = JSON.parse(fs.readFileSync(path.join(runDir, 'references/jumping/action-reference-board.json')))
    assert.equal(referenceBoard.referenceLayout, 'canonical-with-jump-motion')
    assert.notEqual(referenceBoard.regions[1].sourceSha256, referenceBoard.regions[2].sourceSha256)
    assert.deepEqual(referenceBoard.regions.map(region => region.role), ['source-detail', 'crouch-pose', 'apex-pose'])
    assert.ok(result.candidates.some(candidate => candidate.attemptKind === 'repair'), 'the existing repair slot must generate fresh phases')
    const rigCandidate = result.candidates.find(candidate => candidate.dispatchIndex === 2)
    assert.equal(rigCandidate?.provenance?.kind, 'canonical-rig', 'the prepared jump poses should drive a competing rig candidate')
    const jumpManifest = JSON.parse(fs.readFileSync(path.join(dataDir, rigCandidate.provenance.manifest.relativePath)))
    assert.equal(jumpManifest.rig.type, 'prepared-jump-motion')
    assert.ok(jumpManifest.peakReference?.sha256)
    assert.equal(fs.readFileSync(priorEvidence, 'utf8'), '{"original":"preserve"}\n')
    assert.equal(images.filter(image => image.traceContext.stage === 'action-start-keyframe').length, 1)
    assert.equal(images.filter(image => image.traceContext.stage === 'action-peak-keyframe').length, 1)
    const sheets = images.filter(image => image.traceContext.stage === 'action-candidate')
    assert.equal(sheets.length, 2, 'repair may request a fresh Provider sheet after the rig comparison')
    assert.equal(result.candidates.find(candidate => candidate.dispatchIndex === 2).provenance.kind, 'canonical-rig')
    for (const sheet of sheets) assert.match(sheet.prompt, /crouch above.*airborne apex below/i)
    assert.equal(result.ok, false, 'failed technical/visual candidates stay rejected')
    for (const candidate of result.candidates) {
      const record = JSON.parse(fs.readFileSync(path.join(dataDir, candidate.candidateRecordRelativePath))).candidate
      for (const role of ['action-start-frame', 'action-peak-frame', 'peak-conditioning-source', 'action-reference-board', 'jump-crouch-source', 'jump-crouch-visual-board', 'jump-crouch-visual-verdict', 'jump-apex-source', 'jump-apex-visual-board', 'jump-apex-visual-verdict']) {
        const artifact = record.artifacts.find(artifact => artifact.role === role)
        assert.ok(artifact, role)
        assert.equal(crypto.createHash('sha256').update(fs.readFileSync(path.join(dataDir, artifact.relativePath))).digest('hex'), artifact.sha256)
      }
    }
    assert.deepEqual(sourceReviews, ['jump-crouch', 'jump-apex'])
    for (const poseIntent of ['jump-crouch', 'jump-apex']) {
      rejectedPose = poseIntent
      sourceReviews.length = 0
      const count = images.length
      // A new run owns its own evidence; do not rescore an unchanged refusal.
      const freshRun = `${runId}-${poseIntent}`
      const rejectingRuntime = await createQualityFirstHostRuntime({ dataDir, run: { runId: freshRun, input: { referenceImage: canonical } }, planOverride: plan })
      await assert.rejects(rejectingRuntime.runAction({ actionId: 'jumping', canonical, profile }), { code: 'action_pose_visual_gate_failed' })
      assert.deepEqual(images.slice(count).map(image => image.traceContext.stage), poseIntent === 'jump-crouch' ? ['action-start-keyframe'] : ['action-start-keyframe', 'action-peak-keyframe'])
      assert.deepEqual(sourceReviews, poseIntent === 'jump-crouch' ? ['jump-crouch'] : ['jump-crouch', 'jump-apex'])
    }
    rejectedPose = ''
    rejectPeak = true
    const priorCount = images.length
    await assert.rejects(runtime.runAction({ actionId: 'jumping', canonical, profile }), { code: 'action_peak_frame_rejected' })
    assert.deepEqual(images.slice(priorCount).map(image => image.traceContext.stage), ['action-start-keyframe', 'action-peak-keyframe'])
  } finally {
    global.fetch = previous.fetch
    if (previous.url == null) delete process.env.OPENPET_BRIDGE_URL
    else process.env.OPENPET_BRIDGE_URL = previous.url
    if (previous.token == null) delete process.env.OPENPET_BRIDGE_TOKEN
    else process.env.OPENPET_BRIDGE_TOKEN = previous.token
  }
})

test('quality-first host runtime reuses a five-way-bound action checkpoint without Provider generation', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-quality-first-resume-'))
  const runId = 'run-resume'
  const sourceRelativePath = `runs/${runId}/inputs/reference.png`
  const canonicalRelativePath = `runs/${runId}/canonical.png`
  const framePath = path.join(dataDir, `runs/${runId}/quality-first/frames/idle/01.png`)
  for (const filePath of [path.join(dataDir, sourceRelativePath), path.join(dataDir, canonicalRelativePath), framePath]) {
    fs.mkdirSync(path.dirname(filePath), { recursive: true })
    await sharp({ create: { width: 192, height: 208, channels: 4, background: { r: 80, g: 120, b: 160, alpha: 1 } } }).png().toFile(filePath)
  }
  const plan = createSpriteAssetPlan({
    version: 1,
    revision: 1,
    character: { assetClass: 'grounded-compact-character' },
    actions: [{ actionId: 'idle' }]
  })
  const canonical = { candidateId: 'canonical-1', sha256: 'a'.repeat(64), relativePath: canonicalRelativePath }
  const profileBase = { version: 1, maxBodyScaleCv: 0.08 }
  const profile = { ...profileBase, hash: crypto.createHash('sha256').update(JSON.stringify(profileBase)).digest('hex') }
  fs.writeFileSync(path.join(dataDir, `runs/${runId}/character-scale-profile.json`), `${JSON.stringify(profile)}\n`)
  writeActionCheckpoint({
    dataDir,
    runId,
    result: {
      actionId: 'idle',
      ok: true,
      outputCount: 1,
      model: 'paid-image-model',
      bindings: {
        planHash: plan.hash,
        canonicalHash: canonical.sha256,
        profileHash: profile.hash,
        processorVersion: 1,
        qualityProfileHash: getQualityFirstQualityProfile().hash
      },
      row: { actionId: 'idle', quality: 'row-real', frames: [{ index: 0, durationMs: 120, path: framePath }] }
    }
  })
  const previousUrl = process.env.OPENPET_BRIDGE_URL
  const previousToken = process.env.OPENPET_BRIDGE_TOKEN
  delete process.env.OPENPET_BRIDGE_URL
  delete process.env.OPENPET_BRIDGE_TOKEN
  try {
    const runtime = await createQualityFirstHostRuntime({
      dataDir,
      run: { runId, input: { referenceImage: { relativePath: sourceRelativePath } } },
      planOverride: plan
    })
    const oldCheckpoint = readActionCheckpoints({ dataDir, runId }).actions.idle
    assert.equal(resolveReusableActionResult({
      dataDir, runId, actionId: 'idle', ...oldCheckpoint.bindings,
      processorVersion: runtime.actionProcessorVersion, requireBindings: true
    }), null, 'a checkpoint evaluated without action intent must not be reused')
    writeActionCheckpoint({
      dataDir, runId,
      result: { ...oldCheckpoint, selectedCandidateId: 'retained-idle-v2', bindings: { ...oldCheckpoint.bindings, processorVersion: runtime.actionProcessorVersion }, row: { ...oldCheckpoint.row, frames: [{ index: 0, durationMs: 120, path: framePath }] } }
    })
    const result = await runtime.runAction({ actionId: 'idle', canonical })
    assert.equal(result.ok, true)
    assert.equal(result.checkpointReused, true)
    assert.equal(result.selectedCandidateId, 'retained-idle-v2', 'checkpoint reuse must preserve the exact selected video revision')
    assert.equal(result.selectedCandidate.model, 'paid-image-model')
    assert.equal(result.selectedCandidate.processed.frames[0].path, framePath)
    assert.deepEqual(await runtime.createCharacterScaleProfile({ canonical, idle: result }), profile)
    const beforePersist = readActionCheckpoints({ dataDir, runId }).actions.idle
    await runtime.persistActionResult({ actionId: 'idle', result, canonical })
    assert.deepEqual(readActionCheckpoints({ dataDir, runId }).actions.idle, beforePersist)

    fs.writeFileSync(path.join(dataDir, `runs/${runId}/character-scale-profile.json`), `${JSON.stringify({ ...profile, maxBodyScaleCv: 999 })}\n`)
    const corruptedRuntime = await createQualityFirstHostRuntime({
      dataDir,
      run: { runId, input: { referenceImage: { relativePath: sourceRelativePath } } },
      planOverride: plan
    })
    const failed = await corruptedRuntime.runAction({ actionId: 'idle', canonical })
    assert.equal(failed.ok, false)
    assert.equal(failed.failureCode, 'provider-generation-failed')
    assert.equal(failed.diversityStatus, 'degraded')
    assert.deepEqual(failed.warningCodes, ['action_candidate_diversity_insufficient'])
  } finally {
    if (previousUrl == null) delete process.env.OPENPET_BRIDGE_URL
    else process.env.OPENPET_BRIDGE_URL = previousUrl
    if (previousToken == null) delete process.env.OPENPET_BRIDGE_TOKEN
    else process.env.OPENPET_BRIDGE_TOKEN = previousToken
  }
})

test('targeted package repair bypasses only the targeted checkpoint, archives paid evidence and submits one concrete repair', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-final-targeted-repair-'))
  const runId = 'targeted-repair'
  const reference = `runs/${runId}/canonical.png`
  const source = path.join(dataDir, reference)
  fs.mkdirSync(path.dirname(source), { recursive: true })
  await sharp(Buffer.from('<svg width="192" height="208"><ellipse cx="96" cy="112" rx="50" ry="70" fill="#df974c"/></svg>')).png().toFile(source)
  const sha = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
  const canonical = { relativePath: reference, sha256: sha(source) }
  const profile = { version: 1 }
  profile.hash = crypto.createHash('sha256').update(JSON.stringify(profile)).digest('hex')
  const plan = createSpriteAssetPlan({ character: { assetClass: 'grounded-compact-character' }, actions: [{ actionId: 'idle' }, { actionId: 'waving' }] })
  const previous = { url: process.env.OPENPET_BRIDGE_URL, token: process.env.OPENPET_BRIDGE_TOKEN, fetch: global.fetch }
  const requests = []
  process.env.OPENPET_BRIDGE_URL = 'http://127.0.0.1:1'
  process.env.OPENPET_BRIDGE_TOKEN = 'fixture-token'
  global.fetch = async (url, options) => {
    if (String(url).endsWith('/creator/model-settings')) return new Response(JSON.stringify({ config: { provider: 'fixture', model: 'gpt-image-2' } }))
    assert.ok(String(url).endsWith('/creator/model-image-generate'))
    requests.push(JSON.parse(options.body))
    return new Response(JSON.stringify({ ok: false, error: 'fixture Provider refusal', errorCode: 'fixture_refusal' }), { status: 400 })
  }
  try {
    const runtime = await createQualityFirstHostRuntime({ dataDir, run: { runId, input: { referenceImage: canonical } }, planOverride: plan })
    for (const actionId of ['idle', 'waving']) writeActionCheckpoint({ dataDir, runId, result: {
      actionId, ok: true,
      bindings: { planHash: plan.hash, canonicalHash: canonical.sha256, profileHash: profile.hash, processorVersion: runtime.processorVersionForAction(actionId), qualityProfileHash: getQualityFirstQualityProfile().hash },
      row: { actionId, quality: 'row-real', frames: [{ path: source, index: 0, durationMs: 120 }] }
    } })
    const before = readActionCheckpoints({ dataDir, runId })
    const original = writeCandidateRecord({ dataDir, runId, scope: 'action-waving', candidate: {
      candidateId: 'prior-paid', sha256: canonical.sha256, artifacts: [{ role: 'raw-sheet', path: source, sha256: canonical.sha256 }]
    } })
    assert.equal((await runtime.runAction({ actionId: 'waving', canonical, profile })).checkpointReused, true)
    const repair = await runtime.runAction({ actionId: 'waving', canonical, profile, reasonDirectedRepair: true, forceNewVideoBatch: true, failureCodes: ['visual-defect-style-drift'] })
    assert.equal(repair.ok, false)
    assert.equal(repair.candidates.length, 1)
    assert.equal(repair.candidates[0].attemptKind, 'repair')
    assert.equal(requests.length, 1)
    assert.match(requests[0].prompt, /restore the exact referenced rendering medium/i)
    assert.deepEqual(readActionCheckpoints({ dataDir, runId }), before)
    assert.equal(fs.existsSync(path.join(dataDir, original.relativePath)), false, 'current record moves to a verified archive')
    const archiveRoot = path.join(dataDir, `runs/${runId}/candidate-archives/action-waving`)
    const archive = fs.readdirSync(archiveRoot)[0]
    const archivedRecord = JSON.parse(fs.readFileSync(path.join(archiveRoot, archive, 'prior-paid/candidate.json')))
    const archivedAsset = archivedRecord.candidate.artifacts[0]
    assert.equal(sha(path.join(dataDir, archivedAsset.relativePath)), canonical.sha256)
    assert.equal((await runtime.runAction({ actionId: 'idle', canonical, profile })).checkpointReused, true)
    assert.equal(requests.length, 1)
  } finally {
    global.fetch = previous.fetch
    if (previous.url == null) delete process.env.OPENPET_BRIDGE_URL
    else process.env.OPENPET_BRIDGE_URL = previous.url
    if (previous.token == null) delete process.env.OPENPET_BRIDGE_TOKEN
    else process.env.OPENPET_BRIDGE_TOKEN = previous.token
  }
})

test('failed frame persistence and later successful replacement preserve previous checkpoint pixels', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-checkpoint-frame-revision-'))
  const runId = 'frame-revision'
  const source = path.join(dataDir, 'reference.png')
  const replacement = path.join(dataDir, 'replacement.png')
  const corrupt = path.join(dataDir, 'corrupt.png')
  await sharp({ create: { width: 128, height: 128, channels: 4, background: '#dd8844' } }).png().toFile(source)
  await sharp({ create: { width: 128, height: 128, channels: 4, background: '#4477dd' } }).png().toFile(replacement)
  fs.writeFileSync(corrupt, 'undecodable second frame')
  const canonical = { relativePath: 'reference.png', sha256: crypto.createHash('sha256').update(fs.readFileSync(source)).digest('hex') }
  const profile = { hash: 'b'.repeat(64) }
  const plan = createSpriteAssetPlan({ character: { assetClass: 'grounded-compact-character' }, actions: [{ actionId: 'waving' }, { actionId: 'waiting' }] })
  const previous = { url: process.env.OPENPET_BRIDGE_URL, token: process.env.OPENPET_BRIDGE_TOKEN, fetch: global.fetch }
  process.env.OPENPET_BRIDGE_URL = 'http://127.0.0.1:1'
  process.env.OPENPET_BRIDGE_TOKEN = 'fixture-token'
  global.fetch = async url => {
    assert.ok(String(url).endsWith('/creator/model-settings'))
    return Response.json({ config: { provider: 'fixture', model: 'gpt-image-2' } })
  }
  const result = paths => ({ ok: true, actionId: 'waving', selectedCandidate: {
    processed: { frames: paths.map((file, index) => ({ path: file, index })) }
  } })
  try {
    const runtime = await createQualityFirstHostRuntime({ dataDir, run: { runId, input: { referenceImage: canonical } }, planOverride: plan })
    await runtime.persistActionResult({ actionId: 'waving', result: result([source, source]), canonical, profile })
    const before = readActionCheckpoints({ dataDir, runId })
    const oldPaths = before.actions.waving.row.frames.map(frame => path.join(dataDir, frame.relativePath))
    const oldBytes = oldPaths.map(file => fs.readFileSync(file))
    await assert.rejects(runtime.persistActionResult({ actionId: 'waving', result: result([]), canonical, profile }),
      { code: 'action_checkpoint_frames_incomplete' })
    await assert.rejects(runtime.persistActionResult({ actionId: 'waving',
      result: result([replacement, path.join(dataDir, 'missing.png')]), canonical, profile }),
    { code: 'action_checkpoint_frames_incomplete' })
    assert.deepEqual(readActionCheckpoints({ dataDir, runId }), before, 'missing input frames must not create a truncated accepted row')
    await assert.rejects(runtime.persistActionResult({ actionId: 'waving', result: result([replacement, corrupt]), canonical, profile }))
    assert.deepEqual(readActionCheckpoints({ dataDir, runId }), before)
    assert.deepEqual(oldPaths.map(file => fs.readFileSync(file)), oldBytes, 'a later decode failure must not overwrite accepted pixels')
    const restored = await runtime.runAction({ actionId: 'waving', canonical, profile })
    assert.equal(restored.checkpointReused, true, 'previous checkpoint remains usable without generation')
    await runtime.persistActionResult({ actionId: 'waving', result: result([replacement, replacement]), canonical, profile })
    const after = readActionCheckpoints({ dataDir, runId })
    assert.notEqual(after.actions.waving.row.frames[0].relativePath, before.actions.waving.row.frames[0].relativePath)
    assert.notEqual(after.actions.waving.row.frames[0].sha256, before.actions.waving.row.frames[0].sha256)
    assert.deepEqual(oldPaths.map(file => fs.readFileSync(file)), oldBytes, 'successful replacement must also retain previous pixels')
    const acceptedFile = path.join(dataDir, `runs/${runId}/full-pet-action-checkpoints.json`)
    const acceptedBytes = fs.readFileSync(acceptedFile)
    const acceptedFrame = path.join(dataDir, after.actions.waving.row.frames[0].relativePath)
    const acceptedFrameBytes = fs.readFileSync(acceptedFrame)
    await assert.rejects(runtime.persistActionResults({ canonical, profile, results: [
      { actionId: 'waving', result: result([source, source]) },
      { actionId: 'idle', result: result([corrupt]) }
    ] }))
    assert.deepEqual(fs.readFileSync(acceptedFile), acceptedBytes, 'a failed second row must not publish the first row')
    assert.deepEqual(fs.readFileSync(acceptedFrame), acceptedFrameBytes)
    const published = await runtime.persistActionResults({ canonical, profile, results: [
      { actionId: 'waving', result: result([source, source]) },
      { actionId: 'idle', result: result([source]) }
    ] })
    assert.ok(published.idle.ok)
    assert.notEqual(published.waving.row.frames[0].relativePath, after.actions.waving.row.frames[0].relativePath)
    assert.deepEqual(fs.readFileSync(acceptedFrame), acceptedFrameBytes)
    const firstMirror = await runtime.mirrorRunningLeft({ source: result([source]) })
    const firstMirrorPath = firstMirror.selectedCandidate.processed.frames[0].path
    const firstMirrorBytes = fs.readFileSync(firstMirrorPath)
    const nextMirror = await runtime.mirrorRunningLeft({ source: result([replacement]) })
    assert.notEqual(nextMirror.selectedCandidate.processed.frames[0].path, firstMirrorPath)
    assert.deepEqual(fs.readFileSync(firstMirrorPath), firstMirrorBytes, 'remaking a mirror must not overwrite retained source pixels')
    const reviewArtifact = { role: 'video-execution-manifest', relativePath: `runs/${runId}/candidates/waiting/paid/video/execution.json`, sha256: 'd'.repeat(64) }
    const waitingResult = result(Array(6).fill(source))
    waitingResult.selectedCandidate.artifacts = [reviewArtifact]
    await runtime.persistActionResult({ actionId: 'waiting', result: waitingResult, canonical, profile })
    const waitingCheckpoint = readActionCheckpoints({ dataDir, runId }).actions.waiting
    assert.deepEqual(waitingCheckpoint.row.reviewArtifacts, [reviewArtifact])
    const { resolvePackageActionRows } = require('../../examples/plugins/creator-studio/lib/package-action-rows')
    const packagedRows = await resolvePackageActionRows({ dataDir, runId, plan, canonical, profile,
      actionResults: { waiting: { ok: true } }, qualityProfileHash: waitingCheckpoint.bindings.qualityProfileHash,
      processorVersionForAction: runtime.processorVersionForAction })
    assert.deepEqual(packagedRows[0].reviewArtifacts, [reviewArtifact])
  } finally {
    global.fetch = previous.fetch
    if (previous.url == null) delete process.env.OPENPET_BRIDGE_URL
    else process.env.OPENPET_BRIDGE_URL = previous.url
    if (previous.token == null) delete process.env.OPENPET_BRIDGE_TOKEN
    else process.env.OPENPET_BRIDGE_TOKEN = previous.token
  }
})

for (const identityReviewPolicy of [undefined, false, true]) test(`quality-first Backend runs select identity automatically despite planner review policy ${identityReviewPolicy}`, async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-quality-first-backend-identity-review-'))
  const runId = 'run-backend-review'
  const sourceRelativePath = `runs/${runId}/inputs/reference.png`
  fs.mkdirSync(path.dirname(path.join(dataDir, sourceRelativePath)), { recursive: true })
  await sharp({ create: { width: 192, height: 208, channels: 4, background: { r: 80, g: 120, b: 160, alpha: 1 } } }).png().toFile(path.join(dataDir, sourceRelativePath))
  const plan = createSpriteAssetPlan({ version: 1, revision: 1, character: { assetClass: 'grounded-compact-character' }, actions: [{ actionId: 'idle' }] })
  const previousUrl = process.env.OPENPET_BRIDGE_URL
  const previousToken = process.env.OPENPET_BRIDGE_TOKEN
  process.env.OPENPET_BRIDGE_URL = 'http://127.0.0.1:1'
  process.env.OPENPET_BRIDGE_TOKEN = 'test-token'
  const originalFetch = global.fetch
  global.fetch = async (url) => {
    assert.match(String(url), /\/creator\/hatch-pet\/plan$/)
    return new Response(JSON.stringify({ ok: true, result: {
      proposal: { assetClass: 'grounded-compact-character', actions: [{ actionId: 'idle' }] },
      ...(identityReviewPolicy === undefined ? {} : { requireIdentityReviewBeforeActions: identityReviewPolicy })
    } }), { status: 200, headers: { 'content-type': 'application/json' } })
  }
  try {
    const runtime = await createQualityFirstHostRuntime({
      dataDir,
      run: {
        runId,
        creatorExecution: 'backend',
        generationTask: { mode: 'full-pet', actions: OFFICIAL_FULL_PET_ACTION_IDS.map((actionId) => ({ actionId })) },
        input: { referenceImage: { relativePath: sourceRelativePath } }
      }
    })
    assert.equal(runtime.requireIdentityReviewBeforeActions, false)
    assert.deepEqual(runtime.plan.actions.map((action) => action.actionId), OFFICIAL_FULL_PET_ACTION_IDS.filter((actionId) => actionId !== 'running-left'))
  } finally {
    global.fetch = originalFetch
    if (previousUrl == null) delete process.env.OPENPET_BRIDGE_URL
    else process.env.OPENPET_BRIDGE_URL = previousUrl
    if (previousToken == null) delete process.env.OPENPET_BRIDGE_TOKEN
    else process.env.OPENPET_BRIDGE_TOKEN = previousToken
  }
})

test('quality-first host runtime materializes a warned retained action candidate without Provider generation', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-quality-first-manual-action-'))
  const runId = 'run-manual-action'
  const sourceRelativePath = `runs/${runId}/inputs/reference.png`
  const canonicalRelativePath = `runs/${runId}/canonical.png`
  for (const relativePath of [sourceRelativePath, canonicalRelativePath]) {
    const absolutePath = path.join(dataDir, relativePath)
    fs.mkdirSync(path.dirname(absolutePath), { recursive: true })
    await sharp({ create: { width: 192, height: 208, channels: 4, background: { r: 80, g: 120, b: 160, alpha: 1 } } }).png().toFile(absolutePath)
  }
  const plan = createSpriteAssetPlan({
    version: 1,
    revision: 1,
    character: { assetClass: 'grounded-compact-character' },
    actions: [{ actionId: 'idle' }]
  })
  const rawRelativePath = `runs/${runId}/candidates/idle/candidate-2/raw/0001.png`
  const rawPath = path.join(dataDir, rawRelativePath)
  fs.mkdirSync(path.dirname(rawPath), { recursive: true })
  const cellWidth = 1024 / 3
  const cellHeight = 1024 / 2
  const sprite = await sharp({ create: { width: 72, height: 96, channels: 4, background: { r: 90, g: 130, b: 170, alpha: 1 } } }).png().toBuffer()
  const composites = []
  for (let index = 0; index < 6; index += 1) {
    composites.push({
      input: sprite,
      left: Math.floor((index % 3) * cellWidth + ((cellWidth - 72) / 2)),
      top: Math.floor(Math.floor(index / 3) * cellHeight + ((cellHeight - 96) / 2))
    })
  }
  await sharp({ create: { width: 1024, height: 1024, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
    .composite(composites)
    .png()
    .toFile(rawPath)
  const candidateHash = crypto.createHash('sha256').update(fs.readFileSync(rawPath)).digest('hex')
  const previousUrl = process.env.OPENPET_BRIDGE_URL
  const previousToken = process.env.OPENPET_BRIDGE_TOKEN
  delete process.env.OPENPET_BRIDGE_URL
  delete process.env.OPENPET_BRIDGE_TOKEN
  try {
    const runtime = await createQualityFirstHostRuntime({
      dataDir,
      run: { runId, input: { referenceImage: { relativePath: sourceRelativePath } } },
      planOverride: plan
    })
    const result = await runtime.materializeActionCandidate({
      actionId: 'idle',
      candidate: {
        candidateId: 'candidate-2',
        sha256: candidateHash,
        technicalEligible: true,
        recommended: false,
        qualityWarningCodes: ['visual-score-overall-below-minimum'],
        artifacts: [{ role: 'raw-sheet', relativePath: rawRelativePath, sha256: candidateHash }],
        selection: { selectionAuthority: 'human-override', qualityOverride: true }
      },
      canonical: { candidateId: 'canonical-1', sha256: 'a'.repeat(64), relativePath: canonicalRelativePath },
      profile: null,
      plan
    })

    assert.equal(result.ok, true)
    assert.equal(result.selectedCandidateId, 'candidate-2')
    assert.equal(result.selectedCandidate.technicalEligible, true)
    assert.equal(result.selectedCandidate.recommended, false)
    assert.equal(result.selectedCandidate.processed.frames.length, 6)
    assert.equal(result.selectedCandidate.processed.frames.every((frame) => fs.existsSync(frame.path)), true)
  } finally {
    if (previousUrl == null) delete process.env.OPENPET_BRIDGE_URL
    else process.env.OPENPET_BRIDGE_URL = previousUrl
    if (previousToken == null) delete process.env.OPENPET_BRIDGE_TOKEN
    else process.env.OPENPET_BRIDGE_TOKEN = previousToken
  }
})

test('quality-first host runtime rejects a scale profile whose content no longer matches its embedded hash', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-quality-first-corrupt-profile-'))
  const runId = 'run-corrupt-profile'
  const sourceRelativePath = `runs/${runId}/inputs/reference.png`
  const canonicalRelativePath = `runs/${runId}/canonical.png`
  for (const relativePath of [sourceRelativePath, canonicalRelativePath]) {
    const absolutePath = path.join(dataDir, relativePath)
    fs.mkdirSync(path.dirname(absolutePath), { recursive: true })
    await sharp({ create: { width: 192, height: 208, channels: 4, background: { r: 80, g: 120, b: 160, alpha: 1 } } }).png().toFile(absolutePath)
  }
  const plan = createSpriteAssetPlan({
    version: 1,
    revision: 1,
    character: { assetClass: 'grounded-compact-character' },
    actions: [{ actionId: 'waving' }]
  })
  const rawRelativePath = `runs/${runId}/candidates/waving/candidate-2/raw/0001.png`
  const rawPath = path.join(dataDir, rawRelativePath)
  fs.mkdirSync(path.dirname(rawPath), { recursive: true })
  await sharp({ create: { width: 1024, height: 1024, channels: 4, background: { r: 90, g: 130, b: 170, alpha: 1 } } }).png().toFile(rawPath)
  const candidateHash = crypto.createHash('sha256').update(fs.readFileSync(rawPath)).digest('hex')
  const profileBase = { version: 1, maxBodyScaleCv: 0.08 }
  const validHash = crypto.createHash('sha256').update(JSON.stringify(profileBase)).digest('hex')
  const corruptProfile = { ...profileBase, maxBodyScaleCv: 999, hash: validHash }
  const runtime = await createQualityFirstHostRuntime({
    dataDir,
    run: { runId, qualityFirst: { scaleProfileHash: validHash }, input: { referenceImage: { relativePath: sourceRelativePath } } },
    planOverride: plan
  })

  await assert.rejects(() => runtime.materializeActionCandidate({
    actionId: 'waving',
    candidate: {
      candidateId: 'candidate-2',
      sha256: candidateHash,
      technicalEligible: true,
      recommended: true,
      artifacts: [{ role: 'raw-sheet', relativePath: rawRelativePath, sha256: candidateHash }]
    },
    canonical: { candidateId: 'canonical-1', sha256: 'a'.repeat(64), relativePath: canonicalRelativePath },
    profile: corruptProfile,
    plan
  }), (error) => error?.code === 'candidate_binding_stale')
})

test('quality-first host runtime persists Provider request ids for failed action candidates', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-quality-first-failed-evidence-'))
  const runId = 'run-failed-evidence'
  const sourceRelativePath = `runs/${runId}/inputs/reference.png`
  fs.mkdirSync(path.dirname(path.join(dataDir, sourceRelativePath)), { recursive: true })
  await sharp({ create: { width: 192, height: 208, channels: 4, background: { r: 80, g: 120, b: 160, alpha: 1 } } }).png().toFile(path.join(dataDir, sourceRelativePath))
  const plan = createSpriteAssetPlan({
    version: 1,
    revision: 1,
    character: { assetClass: 'grounded-compact-character' },
    actions: [{ actionId: 'idle' }]
  })
  const runtime = await createQualityFirstHostRuntime({
    dataDir,
    run: { runId, input: { referenceImage: { relativePath: sourceRelativePath } } },
    planOverride: plan
  })
  await runtime.persistActionResult({
    actionId: 'idle',
    canonical: { sha256: 'a'.repeat(64) },
    profile: { hash: 'p'.repeat(64) },
    result: {
      ok: false,
      actionId: 'idle',
      failureCode: 'quality_gate_failed',
      candidates: [{
        candidateId: 'candidate-1',
        requestId: 'provider-request-failed-1',
        modelAttempts: [{ model: 'gpt-image-2', ok: true, requestId: 'provider-request-failed-1' }]
      }]
    }
  })
  const checkpoint = readActionCheckpoints({ dataDir, runId }).actions.idle
  assert.deepEqual(checkpoint.requestIds, ['provider-request-failed-1'])
  assert.deepEqual(checkpoint.generationStages[0].requestIds, ['provider-request-failed-1'])
})

test('quality-first recovery bundle retains every run asset with relative paths and hashes', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-quality-first-recovery-'))
  const runId = 'run-recovery'
  const runDir = path.join(dataDir, 'runs', runId)
  fs.mkdirSync(path.join(runDir, 'candidates', 'idle'), { recursive: true })
  fs.mkdirSync(path.join(runDir, 'prompts'), { recursive: true })
  fs.writeFileSync(path.join(runDir, 'candidates', 'idle', 'raw.png'), 'raw')
  fs.writeFileSync(path.join(runDir, 'prompts', 'idle.txt'), 'visible prompt')
  const bundle = await createQualityFirstRecoveryBundle({
    dataDir,
    run: { runId, qualityFirst: { planHash: 'p'.repeat(64) } },
    actionResults: { idle: { ok: false, failureCode: 'idle_generation_failed' } },
    reason: 'idle_generation_failed'
  })
  assert.equal(bundle.relativePath, `runs/${runId}/recovery/recovery.json`)
  assert.match(bundle.sha256, /^[a-f0-9]{64}$/)
  const manifest = JSON.parse(fs.readFileSync(path.join(dataDir, bundle.relativePath), 'utf8'))
  assert.equal(manifest.reason, 'idle_generation_failed')
  assert.ok(manifest.files.some((file) => file.relativePath.endsWith('/candidates/idle/raw.png')))
  assert.ok(manifest.files.some((file) => file.relativePath.endsWith('/prompts/idle.txt')))
  assert.doesNotMatch(JSON.stringify(manifest), /\/Users\/|\/tmp\//)
})

test('quality-first final package requires a passing code-owned visual gate over fixed package regions', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-quality-first-package-gate-'))
  const runId = 'run-package-gate'
  const runDir = path.join(dataDir, 'runs', runId)
  fs.mkdirSync(path.join(runDir, 'quality-first', 'qa'), { recursive: true })
  const paths = Object.fromEntries(['source', 'canonical', 'contact', 'atlas'].map((name) => [name, path.join(runDir, `${name}.png`)]))
  await Promise.all(Object.values(paths).map((filePath, index) => sharp({
    create: { width: 128, height: 128, channels: 4, background: { r: 40 + index * 30, g: 80, b: 160, alpha: 1 } }
  }).png().toFile(filePath)))
  const atlasQaPath = path.join(runDir, 'quality-first', 'qa', 'atlas-validation.json')
  fs.writeFileSync(atlasQaPath, `${JSON.stringify({
    ok: true,
    visiblePixels: 100,
    visualReview: { contactSheet: path.relative(dataDir, paths.contact).replace(/\\/g, '/') },
    basicActions: { availableActionIds: ['idle'] }
  })}\n`)
  const requests = []
  const accepted = await evaluateQualityFirstFinalPackage({
    dataDir,
    runId,
    sourcePath: paths.source,
    canonicalPath: paths.canonical,
    spritesheetPath: paths.atlas,
    atlasQaPath,
    requestEvaluation: async (request) => {
      requests.push(request)
      return { gate: { ok: true, outcome: 'pass', failures: [] }, evidenceRelativePath: `runs/${runId}/evaluations/final-package.json` }
    }
  })
  assert.equal(requests[0].scope, 'final-package')
  assert.deepEqual(requests[0].board.regions.map((region) => region.regionId), ['source', 'canonical', 'action-review', 'atlas'])
  assert.equal(accepted.gate.ok, true)
  assert.match(accepted.boardRelativePath, /final-package-review-board\.png$/)

  const packageInputs = {
    dataDir,
    runId,
    sourcePath: paths.source,
    canonicalPath: paths.canonical,
    spritesheetPath: paths.atlas,
    atlasQaPath
  }
  const defectCode = 'visual-defect-cross-action-inconsistent'
  const requestEvaluation = async (regionId = 'atlas') => ({
    gate: { ok: false, outcome: 'repair', failures: [defectCode] },
    evaluation: { defects: [{ regionId, severity: 'major', code: 'cross-action-inconsistent' }] },
    evidenceRelativePath: `runs/${runId}/evaluations/final-package.json`
  })
  const candidate = { candidateId: 'idle-a', sha256: 'a'.repeat(64), technicalEligible: true, qualityWarningCodes: [defectCode] }
  const rowSelection = createCandidateSelection({
    candidate, expectedHash: candidate.sha256, actionId: 'idle', authority: 'human-override',
    qualityOverride: true, acknowledgedWarningCodes: [defectCode]
  })
  let confirmation
  await assert.rejects(evaluateQualityFirstFinalPackage({
    ...packageInputs,
    finalVisualConfirmation: rowSelection,
    requestEvaluation: () => requestEvaluation()
  }), error => {
    confirmation = error.confirmationEvidence
    return error.code === 'final_package_visual_gate_failed'
  })
  assert.match(confirmation.evidenceSha256, /^[a-f0-9]{64}$/)
  assert.notEqual(confirmation.evidenceSha256, rowSelection.evidenceSha256)
  const warned = await evaluateQualityFirstFinalPackage({
    ...packageInputs, finalVisualConfirmation: confirmation, requestEvaluation: () => requestEvaluation()
  })
  assert.equal(warned.recommended, false)
  assert.deepEqual(warned.qualityWarningCodes, [defectCode])
  assert.equal(warned.gate.ok, false)
  assert.deepEqual(warned.confirmation, confirmation)
  await assert.rejects(evaluateQualityFirstFinalPackage({
    ...packageInputs, finalVisualConfirmation: confirmation, requestEvaluation: () => requestEvaluation('action-review')
  }), error => error.code === 'final_package_visual_gate_failed')
  await assert.rejects(evaluateQualityFirstFinalPackage({
    ...packageInputs, finalVisualConfirmation: { ...confirmation, acknowledgedWarningCodes: [] }, requestEvaluation: () => requestEvaluation()
  }), error => error.code === 'final_package_visual_gate_failed')

  await assert.rejects(() => evaluateQualityFirstFinalPackage({
    dataDir,
    runId,
    sourcePath: paths.source,
    canonicalPath: paths.canonical,
    spritesheetPath: paths.atlas,
    atlasQaPath,
    finalVisualConfirmation: confirmation,
    requestEvaluation: async () => ({ gate: { ok: false, outcome: 'cannot-evaluate', failures: ['final-package-evaluation-unavailable'] }, evidenceRelativePath: `runs/${runId}/evaluations/final-package.json` })
  }), (error) => error?.code === 'final_package_visual_gate_failed')

  await assert.rejects(() => evaluateQualityFirstFinalPackage({
    dataDir,
    runId,
    sourcePath: paths.source,
    canonicalPath: paths.canonical,
    spritesheetPath: paths.atlas,
    atlasQaPath,
    requestEvaluation: async () => ({ gate: { ok: false, outcome: 'repair', failures: ['visual-score-overall-below-minimum'] }, evidenceRelativePath: `runs/${runId}/evaluations/final-package.json` })
  }), (error) => error?.code === 'final_package_visual_gate_failed')

  let packageIntentHash
  await evaluateQualityFirstFinalPackage({ dataDir, runId, sourcePath: paths.source, canonicalPath: paths.canonical,
    spritesheetPath: paths.atlas, atlasQaPath, requestEvaluation: async request => {
      packageIntentHash = crypto.createHash('sha256').update(JSON.stringify({ evaluationContractVersion: 3, actionIntent: request.qa?.actionIntent || null, actionIntents: request.qa?.actionIntents || [], poseIntent: request.qa?.poseIntent || '' })).digest('hex')
      return { gate: { ok: true, outcome: 'pass', failures: [] } }
    } })
  const rejectedEvidence = `runs/${runId}/evaluations/final-package-dynamic-perceptual-v1/${accepted.boardSha256}.json`
  fs.mkdirSync(path.dirname(path.join(dataDir, rejectedEvidence)), { recursive: true })
  fs.writeFileSync(path.join(dataDir, rejectedEvidence), JSON.stringify({ version: 1, scope: 'final-package', evaluation: {
    schemaVersion: 1, recommendation: 'repair', confidence: 0.95, boardSha256: accepted.boardSha256, reviewIntentSha256: packageIntentHash,
    scores: { overall: 75 }, defects: [],
    gate: { policy: 'dynamic-perceptual-v1', ok: false, outcome: 'repair', failures: ['visual-score-overall-below-minimum'] }
  } }))
  await assert.rejects(() => evaluateQualityFirstFinalPackage({
    dataDir, runId, sourcePath: paths.source, canonicalPath: paths.canonical,
    spritesheetPath: paths.atlas, atlasQaPath,
    requestEvaluation: async () => assert.fail('unchanged rejected final package must not dispatch again')
  }), error => error?.code === 'final_package_visual_gate_failed' && error.evidenceRelativePath === rejectedEvidence)

  const outsideCanonical = path.join(os.tmpdir(), `openpet-outside-canonical-${Date.now()}.png`)
  await sharp({ create: { width: 8, height: 8, channels: 4, background: '#fff' } }).png().toFile(outsideCanonical)
  await assert.rejects(() => evaluateQualityFirstFinalPackage({
    dataDir,
    runId,
    sourcePath: paths.source,
    canonicalPath: outsideCanonical,
    spritesheetPath: paths.atlas,
    atlasQaPath,
    requestEvaluation: async () => ({ gate: { ok: true, outcome: 'pass', failures: [] } })
  }), /canonical.*inside the Creator Studio data directory/i)
})

test('an identical rejected action board reuses its evidence without another paid evaluation', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-rejected-board-'))
  const runId = 'same-rejected-jump'
  const boardPath = path.join(dataDir, 'board.png')
  fs.writeFileSync(boardPath, 'unchanged rejected board')
  const sha256 = crypto.createHash('sha256').update(fs.readFileSync(boardPath)).digest('hex')
  const evidence = `runs/${runId}/evaluations/airborne-action-dynamic-perceptual-v1/${sha256}.json`
  const evaluation = { schemaVersion: 1, recommendation: 'repair', confidence: 0.95,
    scores: { identity: 96, actionReadability: 48, crossFrame: 95, crossAction: 96, smallScale: 91, style: 96, overall: 75 },
    defects: [{ code: 'action-unreadable', severity: 'major', regionId: 'frame-1' }],
    gate: { version: 2, policy: 'dynamic-perceptual-v1', scope: 'airborne-action', ok: false, outcome: 'repair', failures: ['visual-defect-action-unreadable'] }, boardSha256: sha256 }
  fs.mkdirSync(path.dirname(path.join(dataDir, evidence)), { recursive: true })
  fs.writeFileSync(path.join(dataDir, evidence), JSON.stringify({ version: 1, scope: 'airborne-action', evaluation }))
  const before = fs.readFileSync(path.join(dataDir, evidence))
  const input = { dataDir, runId, actionId: 'jumping', sourcePath: 'source.png', canonicalPath: 'canonical.png',
    candidate: { outputDir: dataDir, processed: { frames: [] }, qa: { ok: true } },
    createBoard: async () => ({ path: boardPath, sha256, regions: [{ regionId: 'frame-1' }] }),
    requestEvaluation: async () => assert.fail('an unchanged rejected board must not be reevaluated') }
  let intentHash
  await hostModelBridgeModule.__testInternals.evaluateQualityFirstActionCandidate({ ...input, requestEvaluation: async request => {
    intentHash = crypto.createHash('sha256').update(JSON.stringify({ evaluationContractVersion: 3, actionIntent: request.qa?.actionIntent || null, actionIntents: request.qa?.actionIntents || [], poseIntent: request.qa?.poseIntent || '' })).digest('hex')
    return { evaluation: {}, gate: { ok: false } }
  } })
  evaluation.reviewIntentSha256 = intentHash
  fs.writeFileSync(path.join(dataDir, evidence), JSON.stringify({ version: 1, scope: 'airborne-action', evaluation }))
  const boundBefore = fs.readFileSync(path.join(dataDir, evidence))
  const result = await hostModelBridgeModule.__testInternals.evaluateQualityFirstActionCandidate(input)
  assert.equal(result.gate.ok, false)
  assert.equal(result.evaluation.scores.overall, 75)
  assert.equal(result.evaluationEvidenceRelativePath, evidence)
  assert.deepEqual(fs.readFileSync(path.join(dataDir, evidence)), boundBefore)
  evaluation.reviewIntentSha256 = 'b'.repeat(64)
  fs.writeFileSync(path.join(dataDir, evidence), JSON.stringify({ version: 1, scope: 'airborne-action', evaluation }))
  let changedIntentCalls = 0
  await hostModelBridgeModule.__testInternals.evaluateQualityFirstActionCandidate({ ...input, requestEvaluation: async () => {
    changedIntentCalls++; return { evaluation: {}, gate: { ok: false } }
  } })
  assert.equal(changedIntentCalls, 1, 'same board under a different action intent requires its own review')
  assert.notDeepEqual(before, boundBefore)
  const oldEvidence = `runs/${runId}/evaluations/airborne-action/${sha256}.json`
  fs.mkdirSync(path.dirname(path.join(dataDir, oldEvidence)), { recursive: true })
  fs.writeFileSync(path.join(dataDir, oldEvidence), 'historical strict review')
  const changedPolicyRecord = JSON.parse(fs.readFileSync(path.join(dataDir, evidence)))
  delete changedPolicyRecord.evaluation.gate.policy
  fs.writeFileSync(path.join(dataDir, evidence), JSON.stringify(changedPolicyRecord))
  let policyCalls = 0
  await hostModelBridgeModule.__testInternals.evaluateQualityFirstActionCandidate({ ...input,
    requestEvaluation: async () => { policyCalls++; return { evaluation: {}, gate: { ok: false } } } })
  assert.equal(policyCalls, 1, 'a verdict from another review policy cannot suppress the new perceptual review')
  assert.equal(fs.readFileSync(path.join(dataDir, oldEvidence), 'utf8'), 'historical strict review')
  fs.writeFileSync(boardPath, 'a genuinely changed board')
  const changedSha = crypto.createHash('sha256').update(fs.readFileSync(boardPath)).digest('hex')
  let calls = 0
  await hostModelBridgeModule.__testInternals.evaluateQualityFirstActionCandidate({ ...input,
    createBoard: async () => ({ path: boardPath, sha256: changedSha, regions: [{ regionId: 'frame-1' }] }),
    requestEvaluation: async () => { calls++; return { evaluation: {}, gate: { ok: false } } } })
  assert.equal(calls, 1, 'a genuinely new board still requires evaluation')
})

test('video action candidates build their evaluator board with the accepted canonical', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-video-action-evaluator-'))
  const runId = 'run-video-action-evaluator'
  const runDir = path.join(dataDir, 'runs', runId)
  const sourcePath = path.join(runDir, 'source.png')
  const canonicalPath = path.join(runDir, 'canonical.png')
  const outputDir = path.join(runDir, 'candidates', 'idle', 'candidate-1', 'processed')
  fs.mkdirSync(outputDir, { recursive: true })
  const framePaths = []
  for (const [index, filePath] of [sourcePath, canonicalPath, ...Array.from({ length: 6 }, (_, frameIndex) => path.join(outputDir, `frame-${frameIndex + 1}.png`))].entries()) {
    await sharp({ create: { width: 64, height: 64, channels: 4, background: { r: 30 + index * 15, g: 90, b: 160, alpha: 1 } } }).png().toFile(filePath)
    if (index >= 2) framePaths.push(filePath)
  }
  const requests = []
  const evaluated = await hostModelBridgeModule.__testInternals.evaluateQualityFirstActionCandidate({
    dataDir,
    runId,
    actionId: 'idle',
    action: { motionParameters: { intensity: 'subtle', leadSide: 'viewer-right' } },
    sourcePath,
    canonicalPath,
    candidate: {
      outputDir,
      processed: { frames: framePaths.map((framePath, index) => ({ index, path: framePath })) },
      qa: { ok: true, failures: [] }
    },
    requestEvaluation: async (request) => {
      requests.push(request)
      return {
        evaluation: { scores: { overall: 93 } },
        gate: { ok: true, outcome: 'pass', failures: [] },
        evidenceRelativePath: `runs/${runId}/evaluations/idle.json`
      }
    }
  })

  assert.equal(evaluated.gate.ok, true)
  assert.equal(evaluated.evaluation.scores.overall, 93)
  assert.equal(requests.length, 1)
  assert.equal(requests[0].scope, 'grounded-action')
  assert.equal(requests[0].qa.actionIntent?.actionId, 'idle')
  assert.equal(requests[0].qa.actionIntent?.loop, true)
  assert.equal(requests[0].qa.actionIntent?.frameCount, 6)
  assert.match(requests[0].qa.actionIntent?.framePlan.join(' ') || '', /blink/i)
  assert.match(requests[0].qa.actionIntent.framePlan.join(' '), /subtle intensity.*viewer-right/)
  assert.deepEqual(requests[0].board.regions.slice(0, 2).map((region) => region.role), ['source-identity', 'canonical-identity'])
  assert.equal(fs.existsSync(path.join(outputDir, 'evaluator-board.png')), true)
})

test('video action review uses original normalized detail and retains runtime evidence', async () => {
  const options = []
  const runtimeFrames = Array.from({ length: 6 }, (_, index) => ({ index, path: `runtime-${index}.png` }))
  const reviewFrames = Array.from({ length: 6 }, (_, index) => ({ index, path: `normalized-${index}.png` }))
  await hostModelBridgeModule.__testInternals.evaluateQualityFirstActionCandidate({
    dataDir: '/data', runId: 'review-video', actionId: 'idle', sourcePath: 'source.png', canonicalPath: 'canonical.png',
    candidate: { outputDir: '/data/candidate', processed: { frames: runtimeFrames, reviewFrames }, qa: { ok: true } },
    createBoard: async (input) => { options.push(input); return { path: '/data/board.png', sha256: 'a'.repeat(64), regions: [] } },
    requestEvaluation: async () => ({ gate: { ok: true }, evaluation: {} })
  })
  assert.deepEqual(options[0].candidateFrames, reviewFrames)
  assert.deepEqual(options[0].runtimeFrames, runtimeFrames)
})

test('host model bridge no longer exports the removed legacy full-pet repair entry point', () => {
  assert.equal(Object.hasOwn(hostModelBridgeModule, 'regenerateFullPetActionsViaHostModelBridge'), false)
})

test('final package host passes all visible motion intents, including the mirrored left gait, to the evaluator', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-final-package-intents-'))
  const runId = 'final-intents'
  const runDir = path.join(dataDir, 'runs', runId)
  fs.mkdirSync(runDir, { recursive: true })
  const atlas = path.join(runDir, 'atlas.png')
  await sharp({ create: { width: 1536, height: 1872, channels: 4, background: '#ddaa22' } }).png().toFile(atlas)
  const rows = require('../../examples/plugins/creator-studio/lib/full-pet-row-contract').OFFICIAL_FULL_PET_ROWS
  const plan = createSpriteAssetPlan({ version: 1, revision: 1, character: { assetClass: 'grounded-compact-character' }, actions: rows.filter(row => row.id !== 'running-left').map(row => ({ actionId: row.id })) })
  const atlasQaPath = path.join(runDir, 'qa.json')
  fs.writeFileSync(atlasQaPath, JSON.stringify({ ok: true, visualReview: { contactSheet: `runs/${runId}/atlas.png` }, basicActions: { availableActionIds: rows.map(row => row.id) } }))
  let captured
  await evaluateQualityFirstFinalPackage({
    dataDir, runId, sourcePath: atlas, canonicalPath: atlas, spritesheetPath: atlas, atlasQaPath, actions: plan.actions,
    finalPackageActionId: 'review',
    requestEvaluation: async request => { captured = request; return { gate: { ok: true, outcome: 'pass', failures: [] } } }
  })
  assert.equal(captured.finalPackageActionId, 'review')
  assert.equal(captured.qa.actionIntents.length, 9)
  assert.deepEqual(captured.qa.actionIntents.map(intent => intent.actionId), rows.map(row => row.id))
  for (const intent of captured.qa.actionIntents) {
    assert.ok(captured.board.regions.some(region => region.regionId === intent.regionId && region.role === 'final-action-sequence'))
    assert.equal(intent.frameCount, rows.find(row => row.id === intent.actionId).frameCount)
    assert.equal(intent.loop, !['waving', 'jumping', 'failed'].includes(intent.actionId))
  }
  assert.match(captured.qa.actionIntents.find(intent => intent.actionId === 'running-left').framePlan[0], /left-facing/)
  assert.match(captured.qa.actionIntents.find(intent => intent.actionId === 'running-left').framePlan[4], /F support 30% forward planted; N recovery 30% back lifted/)
  assert.match(captured.qa.actionIntents.find(intent => intent.actionId === 'running').framePlan[2], /work/)
  assert.match(captured.qa.actionIntents.find(intent => intent.actionId === 'review').framePlan[2], /inspection/)
  for (const actionId of ['running', 'review', 'waiting', 'running-right', 'running-left']) {
    const action = plan.actions.find(action => action.actionId === actionId) || { ...plan.actions.find(action => action.actionId === 'running-right'), actionId }
    const generated = hostModelBridgeModule.__testInternals.createQualityFirstActionCandidateTask({ action })
    const finalIntent = captured.qa.actionIntents.find(intent => intent.actionId === actionId)
    assert.deepEqual(finalIntent.framePlan.map(beat => beat.replace(/^Frame \d+: /, '').replace(/\.$/, '')), generated.action.frameBeats.map(frame => frame.beat.replace(/\.$/, '')))
  }

  const firstBoard = path.join(dataDir, captured.board.relativePath)
  const firstBoardBytes = fs.readFileSync(firstBoard)
  let refusal
  await assert.rejects(evaluateQualityFirstFinalPackage({
    dataDir, runId, sourcePath: atlas, canonicalPath: atlas, spritesheetPath: atlas, atlasQaPath, actions: plan.actions,
    requestEvaluation: async () => ({
      gate: { ok: false, outcome: 'repair', failures: ['visual-defect-style-drift'] },
      evaluation: { defects: [{ code: 'style-drift', severity: 'major', regionId: 'sequence-waving' }] },
      evidenceRelativePath: `runs/${runId}/evaluations/final-package/refusal.json`
    })
  }), error => {
    refusal = error
    assert.equal(error.code, 'final_package_visual_gate_failed')
    assert.deepEqual(error.repairTargets, [{ actionId: 'waving', failureCodes: ['visual-defect-style-drift'] }])
    assert.equal(error.boardSha256, captured.board.sha256)
    assert.equal(error.evidenceRelativePath, `runs/${runId}/evaluations/final-package/refusal.json`)
    return true
  })
  assert.notEqual(refusal.boardRelativePath, captured.board.relativePath)
  assert.deepEqual(fs.readFileSync(firstBoard), firstBoardBytes, 'the later review must preserve the original board bytes')

  await assert.rejects(evaluateQualityFirstFinalPackage({
    dataDir, runId, sourcePath: atlas, canonicalPath: atlas, spritesheetPath: atlas, atlasQaPath, actions: plan.actions,
    allowVisualQualityWarnings: true,
    requestEvaluation: async () => ({
      gate: { ok: false, outcome: 'repair', failures: ['visual-score-overall-below-minimum', 'visual-defect-action-unreadable'] },
      evaluation: { defects: [
        { code: 'action-unreadable', severity: 'major', regionId: 'sequence-jumping' },
        { code: 'action-unreadable', severity: 'major', regionId: 'sequence-waving' }
      ] },
      evidenceRelativePath: `runs/${runId}/evaluations/final-package/targeted-repair.json`
    })
  }), error => {
    assert.equal(error.code, 'final_package_visual_gate_failed')
    assert.deepEqual(error.repairTargets, [
      { actionId: 'jumping', failureCodes: ['visual-defect-action-unreadable'] },
      { actionId: 'waving', failureCodes: ['visual-defect-action-unreadable'] }
    ])
    return true
  })
})
