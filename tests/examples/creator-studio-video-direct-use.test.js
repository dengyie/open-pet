const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const sharp = require('sharp')
const { runQualityFirstAction } = require('../../examples/plugins/creator-studio/lib/quality-first-action-runner')
const { evaluateQualityFirstFinalPackage } = require('../../examples/plugins/creator-studio/lib/host-model-bridge')

test('video uses one processed candidate without descriptors, visual scoring or quality repair', async () => {
  let generated = 0
  const result = await runQualityFirstAction({
    context: { actionId: 'jumping', generationKind: 'video' },
    reserveCreativeDispatch: () => {},
    generateCandidate: () => ({ candidateId: `video-${++generated}` }),
    processCandidate: candidate => ({ ...candidate, technicalEligible: true, qa: { ok: false, failures: ['motion-is-static'] } }),
    evaluateCandidate: () => assert.fail('video must not call a visual evaluator'),
    archiveCandidateRevision: () => assert.fail('video must not trigger artistic repair')
  })
  assert.equal(result.ok, true)
  assert.equal(generated, 1)
  assert.equal(result.selectedCandidate.gate.policy, 'video-direct-use-v1')
  assert.equal(result.selectedCandidate.gate.outcome, 'not-evaluated')
  assert.equal(result.evaluatedCandidateCount, 0)
  assert.deepEqual(result.warningCodes, [])
})

test('retained video with an old rejected visual verdict is reused without paid generation', async () => {
  const result = await runQualityFirstAction({
    context: { actionId: 'waving', generationKind: 'video', noPaidGeneration: true },
    existingCandidates: [{ candidateId: 'retained', technicalEligible: true, recommended: false,
      score: 20, evaluationEvidenceRelativePath: 'old-evaluation.json',
      qualityWarningCodes: ['visual-defect-action-unreadable'], failureCodes: ['visual-score-overall-below-minimum'],
      evaluation: { scores: { overall: 20 } }, gate: { ok: false, outcome: 'reject', failures: ['visual-defect-action-unreadable'] } }],
    reserveCreativeDispatch: () => assert.fail('no new spend'), generateCandidate: () => assert.fail('no new spend'),
    processCandidate: () => ({ technicalEligible: true }),
    evaluateCandidate: () => assert.fail('no visual evaluator')
  })
  assert.equal(result.ok, true)
  assert.equal(result.selectedCandidateId, 'retained')
  assert.equal(result.selectedCandidate.evaluation, undefined)
  assert.equal(result.selectedCandidate.evaluationEvidenceRelativePath, undefined)
  assert.equal(result.selectedCandidate.score, undefined)
  assert.equal(result.selectedCandidate.recommended, true)
  assert.equal(result.selectedCandidate.disposition, 'accepted')
  assert.deepEqual(result.selectedCandidate.qualityWarningCodes, [])
  assert.deepEqual(result.selectedCandidate.failureCodes, [])
  assert.equal(result.selectedCandidate.gate.policy, 'video-direct-use-v1')
  assert.equal(result.selectedCandidate.gate.outcome, 'not-evaluated')
})

test('broken video processing fails without buying artistic repairs', async () => {
  let generated = 0
  const result = await runQualityFirstAction({
    context: { actionId: 'idle', generationKind: 'video' }, reserveCreativeDispatch: () => {},
    generateCandidate: () => ({ candidateId: `video-${++generated}` }),
    processCandidate: () => { throw new Error('corrupt frame') },
    evaluateCandidate: () => assert.fail('no visual evaluator')
  })
  assert.equal(result.ok, false)
  assert.equal(generated, 1)
  assert.equal(result.failureCode, 'video_media_unusable')
})

test('an explicit video retry uses the ordinary video prompt without visual failure feedback', async () => {
  let request
  const result = await runQualityFirstAction({
    context: { actionId: 'jumping', generationKind: 'video', repairOnly: true, failureCodes: ['visual-defect-action-unreadable'] },
    reserveCreativeDispatch: () => {},
    generateCandidate: input => { request = input; return { candidateId: 'fresh-video' } },
    processCandidate: () => ({ technicalEligible: true }),
    evaluateCandidate: () => assert.fail('video retries do not use a visual evaluator')
  })
  assert.equal(result.ok, true)
  assert.equal(request.attemptKind, 'initial')
  assert.deepEqual(request.failureCodes, [])
})

test('video final package skips artistic review and does not inherit image QA status', async (t) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-direct-video-'))
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }))
  const runId = 'direct-video'
  const runDir = path.join(dataDir, 'runs', runId)
  fs.mkdirSync(runDir, { recursive: true })
  const imagePath = path.join(runDir, 'image.png')
  await sharp({ create: { width: 128, height: 128, channels: 4, background: '#f8b9ce' } }).png().toFile(imagePath)
  const atlasQaPath = path.join(runDir, 'qa.json')
  fs.writeFileSync(atlasQaPath, JSON.stringify({ ok: true }))
  const options = { dataDir, runId, generationKind: 'video', sourcePath: imagePath, canonicalPath: imagePath,
    spritesheetPath: imagePath, atlasQaPath, requestEvaluation: () => assert.fail('no final visual scoring') }
  const result = await evaluateQualityFirstFinalPackage(options)
  assert.equal(result.gate.policy, 'video-direct-use-v1')
  assert.equal(result.gate.outcome, 'not-evaluated')
  fs.writeFileSync(atlasQaPath, JSON.stringify({ ok: false }))
  const videoResult = await evaluateQualityFirstFinalPackage(options)
  assert.equal(videoResult.gate.policy, 'video-direct-use-v1')
  assert.equal(videoResult.gate.outcome, 'not-evaluated')
})
