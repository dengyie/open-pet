const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const crypto = require('node:crypto')
const { reviewPreparedPoseWithRepair, readPreparedPoseRepairEvidence, restorePreparedPoseRepairArtifacts } = require('../../examples/plugins/creator-studio/lib/prepared-pose-repair')

const hash = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
const fixture = ({ actionId = 'jumping', keyframeRole = 'start', mutateEvaluation = () => {} } = {}) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-pose-repair-'))
  const run = { runId: 'pose-repair' }
  const write = (relativePath, bytes) => {
    const file = path.join(dataDir, relativePath)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, bytes)
    return file
  }
  const canonicalPath = write('canonical.png', 'accepted canonical pixels')
  const posePath = write('pose.png', 'rejected original pose pixels')
  const canonical = { relativePath: 'canonical.png', sha256: hash(canonicalPath) }
  const reference = { relativePath: 'pose.png', sha256: hash(posePath) }
  const poseIntent = actionId === 'jumping' ? (keyframeRole === 'start' ? 'jump-crouch' : 'jump-apex') : (keyframeRole === 'start' ? 'work-contact' : 'work-lift')
  const stem = `runs/${run.runId}/references/${actionId}/${poseIntent}-${canonical.sha256}-${reference.sha256}`
  const boardPath = write(`${stem}-board.png`, 'source plus rejected pose board')
  const poseRelativePath = `${stem}-source.png`
  write(poseRelativePath, fs.readFileSync(posePath))
  const evaluation = { schemaVersion: 1, recommendation: 'repair', confidence: 0.96,
    scores: { identity: 88, silhouette: 86, smallScale: 85, completeness: 98, style: 58, overall: 74 },
    defects: [{ code: 'style-drift', severity: 'major', regionId: actionId === 'jumping' ? 'jump-pose' : 'work-pose' }] }
  mutateEvaluation(evaluation)
  const gate = { version: 1, scope: 'canonical', ok: false, outcome: 'repair', failures: ['visual-defect-style-drift'] }
  const evidenceRelativePath = `runs/${run.runId}/evaluations/canonical/${hash(boardPath)}.json`
  write(evidenceRelativePath, JSON.stringify({ version: 1, scope: 'canonical', evaluation: { ...evaluation, gate, boardSha256: hash(boardPath), provider: 'fixture', model: 'fixture' } }))
  const verdict = { version: 1, poseIntent, canonicalSha256: canonical.sha256, poseRelativePath, poseSha256: reference.sha256, boardSha256: hash(boardPath),
    result: { evaluation, gate, evidenceRelativePath, provider: 'fixture', model: 'fixture' } }
  const verdictPath = write(`${stem}-verdict.json`, JSON.stringify(verdict))
  const refusal = Object.assign(new Error('Prepared pose failed the canonical visual quality gate'), { code: 'action_pose_visual_gate_failed', evidenceRelativePath: `${stem}-verdict.json` })
  const repairedPath = write('repaired.png', 'new repaired pose pixels')
  const repaired = { relativePath: 'repaired.png', sha256: hash(repairedPath) }
  const options = { dataDir, run, canonical, actionId, reference, keyframeRole }
  const reservationPath = path.join(dataDir, `runs/${run.runId}/prepared-pose-repairs/${actionId}-${canonical.sha256}/reservation.json`)
  return { ...options, options, write, refusal, repaired, reservationPath, verdictPath, boardPath, evidenceRelativePath, verdict }
}

test('a retained major style refusal gets one directed repair after a durable reservation', async () => {
  const f = fixture()
  const before = [f.verdictPath, f.boardPath, path.join(f.dataDir, f.reference.relativePath)].map(hash)
  let reviews = 0, generations = 0
  const approved = await reviewPreparedPoseWithRepair({ ...f.options,
    review: async ({ reference, keyframeRole }) => {
      assert.equal(keyframeRole, 'start')
      if (++reviews === 1) throw f.refusal
      assert.equal(reference.sha256, f.repaired.sha256)
      return { ...reference, visualApprovalArtifacts: [] }
    },
    regenerate: async request => {
      generations++
      const reservation = JSON.parse(fs.readFileSync(f.reservationPath, 'utf8'))
      assert.equal(reservation.rejectedPoseSha256, f.reference.sha256)
      assert.match(request.repairRevision, /^pose-repair-[a-f0-9-]+$/)
      assert.equal(request.allowSoftIdentityRetry, false)
      assert.match(request.requestedChanges.join(' '), /outline.*shading.*palette/i)
      return f.repaired
    }
  })
  assert.equal(generations, 1)
  assert.equal(reviews, 2)
  assert.equal(approved.sha256, f.repaired.sha256)
  assert.deepEqual([f.verdictPath, f.boardPath, path.join(f.dataDir, f.reference.relativePath)].map(hash), before)
  assert.ok(approved.visualApprovalArtifacts.length >= 7)
  for (const artifact of approved.visualApprovalArtifacts) assert.equal(hash(artifact.path), artifact.sha256)
  assert.equal(JSON.parse(fs.readFileSync(path.join(path.dirname(f.reservationPath), 'outcome.json'))).status, 'accepted')
  const restored = restorePreparedPoseRepairArtifacts({ ...f.options, poseSha256: f.repaired.sha256 })
  assert.deepEqual(restored, approved.visualApprovalArtifacts)
  fs.appendFileSync(restored.find(artifact => artifact.role.endsWith('-rejected-verdict')).path, 'changed')
  assert.throws(() => restorePreparedPoseRepairArtifacts({ ...f.options, poseSha256: f.repaired.sha256 }), { code: 'action_pose_repair_evidence_invalid' })
})

for (const [name, mutateEvaluation] of [
  ['low confidence', e => { e.confidence = 0.4 }],
  ['blocking', e => { e.defects[0].severity = 'blocking' }],
  ['unreadable board', e => { e.defects.push({ code: 'board-unreadable', severity: 'minor', regionId: 'jump-pose' }) }],
  ['unknown defect', e => { e.defects[0].code = 'invented-model-instruction' }],
  ['wrong region', e => { e.defects[0].regionId = 'source' }],
  ['score only', e => { e.defects = [] }],
  ['pose readability diagnostic', e => { e.defects[0].code = 'action-unreadable' }],
  ['hard rejection', e => { e.recommendation = 'reject' }]
]) test(`${name} cannot authorize paid pose repair`, async () => {
  const f = fixture({ mutateEvaluation })
  await assert.rejects(reviewPreparedPoseWithRepair({ ...f.options, review: async () => { throw f.refusal }, regenerate: async () => assert.fail('no dispatch') }), error => error === f.refusal)
  assert.equal(fs.existsSync(f.reservationPath), false)
})

test('unchanged repaired pixels are not rescored and consume the slot across restart', async () => {
  const f = fixture()
  let reviews = 0, generations = 0
  const options = { ...f.options, review: async () => { reviews++; throw f.refusal }, regenerate: async () => { generations++; return f.reference } }
  await assert.rejects(reviewPreparedPoseWithRepair(options), error => error === f.refusal)
  await assert.rejects(reviewPreparedPoseWithRepair(options), error => error === f.refusal)
  assert.equal(reviews, 2, 'one original refusal per invocation; no duplicate paid repair review')
  assert.equal(generations, 1)
  assert.equal(JSON.parse(fs.readFileSync(path.join(path.dirname(f.reservationPath), 'outcome.json'))).status, 'duplicate')
})

test('concurrent callers share one slot and the start/peak role does not grant a second slot', async () => {
  const f = fixture({ actionId: 'running' })
  let generations = 0
  await Promise.allSettled(Array.from({ length: 2 }, () => reviewPreparedPoseWithRepair({ ...f.options,
    review: async ({ reference }) => { if (reference.sha256 === f.reference.sha256) throw f.refusal; return reference },
    regenerate: async () => { generations++; return f.repaired } })))
  assert.equal(generations, 1)
  const peak = fixture({ actionId: 'running', keyframeRole: 'peak' })
  // Simulate a persisted reservation from contact in a fresh process using peak evidence.
  fs.mkdirSync(path.dirname(peak.reservationPath), { recursive: true })
  fs.copyFileSync(f.reservationPath, peak.reservationPath)
  await assert.rejects(reviewPreparedPoseWithRepair({ ...peak.options, review: async () => { throw peak.refusal }, regenerate: async () => assert.fail('role cannot reset slot') }), error => error === peak.refusal)
})

for (const stage of ['regenerate', 'review']) test(`${stage} failure consumes the slot and preserves typed errors`, async () => {
  const f = fixture()
  const failure = Object.assign(new Error('budget exhausted'), { code: 'hatch_pet_provider_call_budget_exhausted' })
  let generations = 0
  const options = { ...f.options,
    review: async ({ reference }) => { if (reference.sha256 === f.reference.sha256) throw f.refusal; throw failure },
    regenerate: async () => { generations++; if (stage === 'regenerate') throw failure; return f.repaired } }
  await assert.rejects(reviewPreparedPoseWithRepair(options), error => error === failure)
  await assert.rejects(reviewPreparedPoseWithRepair(options), error => error === f.refusal)
  assert.equal(generations, 1)
})

for (const target of ['canonical', 'pose', 'board', 'verdict', 'evaluation']) test(`changed ${target} evidence prevents repair before dispatch`, async () => {
  const f = fixture()
  const files = { canonical: path.join(f.dataDir, f.canonical.relativePath), pose: path.join(f.dataDir, f.reference.relativePath), board: f.boardPath,
    verdict: f.verdictPath, evaluation: path.join(f.dataDir, f.evidenceRelativePath) }
  fs.appendFileSync(files[target], 'changed')
  await assert.rejects(reviewPreparedPoseWithRepair({ ...f.options, review: async () => { throw f.refusal }, regenerate: async () => assert.fail('no dispatch') }), { code: 'action_pose_repair_evidence_invalid' })
})

test('unsafe error paths and unrelated errors cannot authorize a repair', async () => {
  const f = fixture()
  for (const error of [Object.assign(new Error('unsafe'), { code: f.refusal.code, evidenceRelativePath: '../../private.json' }), new Error('transport failed')]) {
    await assert.rejects(reviewPreparedPoseWithRepair({ ...f.options, review: async () => { throw error }, regenerate: async () => assert.fail('no dispatch') }), received => received === error)
  }
  assert.equal(fs.existsSync(f.reservationPath), false)
})

test('reservation persistence failure stops before regeneration and is not converted to visual failure', async () => {
  const f = fixture()
  const parent = `runs/${f.run.runId}/prepared-pose-repairs`
  f.write(parent, 'a file cannot be a directory')
  await assert.rejects(reviewPreparedPoseWithRepair({ ...f.options, review: async () => { throw f.refusal }, regenerate: async () => assert.fail('no dispatch') }), error => error !== f.refusal)
})

test('offline evidence reader derives only fixed directives and makes no reservation', () => {
  const f = fixture()
  const result = readPreparedPoseRepairEvidence({ ...f.options, error: f.refusal })
  assert.deepEqual(result.failureCodes, ['visual-defect-style-drift'])
  assert.equal(result.rejectedPoseSha256, f.reference.sha256)
  assert.equal(fs.existsSync(f.reservationPath), false)
})

for (const stage of ['regenerate', 'review']) test(`original evidence changed during ${stage} cannot produce a repaired approval`, async () => {
  const f = fixture()
  let reviews = 0
  await assert.rejects(reviewPreparedPoseWithRepair({ ...f.options,
    review: async ({ reference }) => {
      reviews++
      if (reference.sha256 === f.reference.sha256) throw f.refusal
      fs.appendFileSync(f.boardPath, 'changed during evaluation')
      return reference
    },
    regenerate: async () => {
      if (stage === 'regenerate') fs.appendFileSync(f.boardPath, 'changed during generation')
      return f.repaired
    }
  }), { code: 'action_pose_repair_evidence_invalid' })
  assert.equal(reviews, stage === 'regenerate' ? 1 : 2)
  assert.equal(fs.existsSync(f.reservationPath), true)
  const outcome = JSON.parse(fs.readFileSync(path.join(path.dirname(f.reservationPath), 'outcome.json')))
  assert.notEqual(outcome.status, 'accepted')
})

test('symlinked rejection evidence cannot authorize repair outside the data directory', async (t) => {
  const f = fixture()
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-pose-repair-outside-'))
  const externalBoard = path.join(outside, 'board.png')
  fs.renameSync(f.boardPath, externalBoard)
  try {
    fs.symlinkSync(externalBoard, f.boardPath)
  } catch (error) {
    if (process.platform === 'win32' && error?.code === 'EPERM') {
      t.skip('Windows file symlinks require Developer Mode')
      return
    }
    throw error
  }
  await assert.rejects(reviewPreparedPoseWithRepair({ ...f.options, review: async () => { throw f.refusal },
    regenerate: async () => assert.fail('no dispatch through escaped evidence') }), { code: 'action_pose_repair_evidence_invalid' })
  assert.equal(fs.existsSync(f.reservationPath), false)
})

test('symlinked reservation directory cannot dispatch or write outside the data directory', async () => {
  const f = fixture()
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-pose-reservation-outside-'))
  fs.symlinkSync(outside, path.join(f.dataDir, 'runs', f.run.runId, 'prepared-pose-repairs'), process.platform === 'win32' ? 'junction' : 'dir')
  await assert.rejects(reviewPreparedPoseWithRepair({ ...f.options, review: async () => { throw f.refusal },
    regenerate: async () => assert.fail('no dispatch through escaped reservation') }), { code: 'action_pose_repair_evidence_invalid' })
  assert.deepEqual(fs.readdirSync(outside), [])
})

for (const target of ['reservation.json', 'rejected-verdict.json']) test(`changed retained ${target} prevents repaired approval`, async () => {
  const f = fixture()
  await assert.rejects(reviewPreparedPoseWithRepair({ ...f.options,
    review: async ({ reference }) => { if (reference.sha256 === f.reference.sha256) throw f.refusal; return reference },
    regenerate: async () => { fs.appendFileSync(path.join(path.dirname(f.reservationPath), target), 'changed'); return f.repaired }
  }), { code: 'action_pose_repair_evidence_invalid' })
})
