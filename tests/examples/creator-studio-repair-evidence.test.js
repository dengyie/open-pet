const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { archiveRepairEvidence, restoreActionRepairState } = require('../../examples/plugins/creator-studio/lib/backend-runner/repair-evidence')

for (const localReview of [false, true]) test(`idle rollback preserves unrelated frames and the prior scale profile (local review: ${localReview})`, t => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-repair-state-'))
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }))
  const runId = 'repair-state'
  const runDir = path.join(dataDir, 'runs', runId)
  const idle = path.join(runDir, 'quality-first/frames/idle/old/01.png')
  const waving = path.join(runDir, 'quality-first/frames/waving/old/01.png')
  const profile = path.join(runDir, 'character-scale-profile.json')
  for (const file of [idle, waving]) {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, 'accepted-frame')
  }
  fs.writeFileSync(profile, 'previous-profile')
  const archive = archiveRepairEvidence({ dataDir, run: { runId }, scope: 'action', actionId: 'idle', archivedAt: '2026-11-30', localReview })
  fs.writeFileSync(idle, 'replacement-frame')
  fs.writeFileSync(profile, 'replacement-profile')
  restoreActionRepairState({ dataDir, runId, actionId: 'idle', evidenceArchive: archive })
  assert.equal(fs.readFileSync(waving, 'utf8'), 'accepted-frame')
  assert.equal(fs.readFileSync(idle, 'utf8'), 'accepted-frame')
  assert.equal(fs.readFileSync(profile, 'utf8'), 'previous-profile')
})
