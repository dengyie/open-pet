const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const crypto = require('node:crypto')
const { spawnSync } = require('node:child_process')
const sharp = require('sharp')
const { createCreatorWorkflowService, __testInternals } = require('../../apps/desktop/src/services/creator-workflow-service')
const { createPetPackService } = require('../../apps/desktop/src/services/pet-pack-service')
const { normalizeHumanApproval } = require('../../examples/plugins/creator-studio/lib/human-approval')

const fixture = async (t, { runCommand = async () => { throw new Error('Model commands must not run during import') }, nowMs = () => Date.now() } = {}) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-import-integrity-'))
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }))
  const runId = 'import-run'
  const runDir = path.join(dataDir, 'runs', runId)
  const installedDir = path.join(dataDir, 'installed')
  fs.mkdirSync(runDir, { recursive: true })
  const frames = {}, actions = {}
  for (const id of ['idle', 'waving']) {
    const relativePath = `runs/${runId}/frames/${id}/01.png`
    const file = path.join(dataDir, relativePath)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    await sharp({ create: { width: 32, height: 32, channels: 4, background: '#ff6699' } }).png().toFile(file)
    frames[id] = file
    actions[id] = { actionId: id, ok: true, row: { quality: 'video-direct-use', frames: [
      { relativePath, sha256: crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'), durationMs: id === 'idle' ? 280 : 333 }
    ] } }
  }
  const checkpointFile = path.join(runDir, 'full-pet-action-checkpoints.json')
  const saveCheckpoints = () => fs.writeFileSync(checkpointFile, JSON.stringify({ version: 1, runId, actions }))
  saveCheckpoints()
  const run = { runId, petId: 'integrity-pet', input: { petName: 'Integrity Pet' }, status: 'failed', artifacts: {} }
  const runPath = path.join(runDir, 'run.json')
  fs.writeFileSync(runPath, JSON.stringify(run))
  let settings = { petPacks: { activePackId: 'legacy-cat', installed: {} } }
  const petPackService = createPetPackService({ userPacksDir: installedDir,
    settingsService: { get: () => settings, save: next => { settings = next; return settings } } })
  const service = createCreatorWorkflowService({
    pluginService: { listPlugins: () => [{ id: 'openpet.creator-studio', enabled: true, runnable: true, commands: [{ id: 'draft-task' }] }],
      runCommand, getPluginCreatorDataDir: () => dataDir },
    imageGenerationModelService: { checkHealth: async () => ({ ok: true }), getConfig: () => ({}) },
    actionService: { getConfig: () => ({ actions: [] }), acceptTriggerProposalItem: () => ({}) },
    creatorReferenceService: { getReference: () => null, bindReference: async () => ({}), copyReferenceIntoRun: () => ({}) },
    petPackService,
    nowMs
  })
  return { dataDir, runId, runDir, runPath, run, frames, actions, saveCheckpoints, service,
    installedManifest: path.join(installedDir, 'integrity-pet', 'pet.json') }
}

test('partial import keeps real accepted idle and optional actions without placeholders', async t => {
  const f = await fixture(t)
  const result = await f.service.importAvailableActions({ runId: f.runId, activate: false })
  assert.equal(result.state, 'completed')
  const manifest = JSON.parse(fs.readFileSync(f.installedManifest, 'utf8'))
  assert.deepEqual(manifest.actions.map(a => a.id), ['idle', 'waving'])
  assert.deepEqual(manifest.degradedActionIds, [])
  assert.equal(manifest.defaultAction, 'idle')
  assert.deepEqual(manifest.actions.map(action => action.frameDurations), [[280], [333]])
})

for (const defect of ['changed', 'missing', 'no-hash', 'symlink', 'outside-run', 'incomplete', 'unaccepted', 'undecodable']) {
  test(`partial import refuses ${defect} idle evidence and leaves the run unimported`, async t => {
    const f = await fixture(t)
    if (defect === 'changed') await sharp({ create: { width: 32, height: 32, channels: 4, background: '#0000ff' } }).png().toFile(f.frames.idle)
    if (defect === 'missing') fs.renameSync(f.frames.idle, `${f.frames.idle}.retained`)
    if (defect === 'no-hash') delete f.actions.idle.row.frames[0].sha256
    if (defect === 'symlink') {
      fs.renameSync(f.frames.idle, `${f.frames.idle}.retained`)
      try {
        fs.symlinkSync(`${f.frames.idle}.retained`, f.frames.idle)
      } catch (error) {
        if (process.platform !== 'win32' || error?.code !== 'EPERM') throw error
        fs.symlinkSync(path.dirname(f.frames.idle), f.frames.idle, 'junction')
      }
    }
    if (defect === 'outside-run') {
      fs.copyFileSync(f.frames.idle, path.join(f.dataDir, 'unowned.png'))
      f.actions.idle.row.frames[0].relativePath = 'unowned.png'
    }
    if (defect === 'incomplete') f.actions.idle.row.frames.push({ ...f.actions.idle.row.frames[0], relativePath: `runs/${f.runId}/missing.png` })
    if (defect === 'unaccepted') delete f.actions.idle.ok
    if (defect === 'undecodable') {
      fs.writeFileSync(f.frames.idle, 'not an image')
      f.actions.idle.row.frames[0].sha256 = crypto.createHash('sha256').update('not an image').digest('hex')
    }
    f.saveCheckpoints()
    const assets = __testInternals.collectActionAssetsForRun({ pluginDataDir: f.dataDir, runId: f.runId })
    if (defect !== 'undecodable') assert.equal(assets.importableActionIds.includes('idle'), false)
    const result = await f.service.importAvailableActions({ runId: f.runId })
    assert.equal(result.state, 'review-required')
    assert.equal(result.code, 'idle_action_required')
    assert.equal(fs.existsSync(f.installedManifest), false)
    assert.equal(JSON.parse(fs.readFileSync(f.runPath)).status, 'failed')
  })
}

test('partial import omits a changed optional action while retaining real idle', async t => {
  const f = await fixture(t)
  await sharp({ create: { width: 32, height: 32, channels: 4, background: '#0000ff' } }).png().toFile(f.frames.waving)
  const result = await f.service.importAvailableActions({ runId: f.runId })
  assert.equal(result.state, 'completed')
  assert.equal(result.failedActionIds.includes('waving'), true)
  assert.deepEqual(result.availableActionIds, ['idle'])
  const manifest = JSON.parse(fs.readFileSync(f.installedManifest, 'utf8'))
  assert.deepEqual(manifest.actions.map(a => a.id), ['idle'])
})

test('partial import copies the same bytes that passed verification', async t => {
  const f = await fixture(t)
  const originalBytes = fs.readFileSync(f.frames.idle)
  const replacement = await sharp({ create: { width: 32, height: 32, channels: 4, background: '#0000ff' } }).png().toBuffer()
  const write = fs.writeFileSync
  let changed = false
  t.mock.method(fs, 'writeFileSync', (file, ...args) => {
    if (!changed && String(file).replaceAll('\\', '/').includes('/partial-import/frames/idle/')) {
      changed = true
      write(f.frames.idle, replacement)
      assert.deepEqual(args[0], originalBytes)
    }
    return write(file, ...args)
  })
  const result = await f.service.importAvailableActions({ runId: f.runId })
  assert.equal(changed, true)
  assert.equal(result.state, 'completed')
  assert.deepEqual(fs.readFileSync(path.join(f.runDir, 'partial-import/frames/idle/01.png')), originalBytes)
})

test('persisted imported availability does not authorize replaced idle bytes on re-import', async t => {
  const f = await fixture(t)
  fs.writeFileSync(f.runPath, JSON.stringify({ ...f.run, status: 'imported', availableActionIds: ['idle', 'waving'] }))
  await sharp({ create: { width: 32, height: 32, channels: 4, background: '#0000ff' } }).png().toFile(f.frames.idle)
  const diagnostics = __testInternals.readWorkflowDiagnostics({ pluginDataDir: f.dataDir, runId: f.runId })
  assert.equal(diagnostics.progress.importableActionIds.includes('idle'), false)
  assert.equal(diagnostics.progress.actions.find(action => action.actionId === 'idle').importable, false)
  const result = await f.service.importAvailableActions({ runId: f.runId })
  assert.equal(result.code, 'idle_action_required')
  assert.equal(fs.existsSync(f.installedManifest), false)
})

test('Create import supplies explicit human approval evidence accepted by the real command contract', async t => {
  const approvedAt = '2026-11-20T08:00:00.000Z'
  const commands = []
  const f = await fixture(t, { nowMs: () => Date.parse(approvedAt), runCommand: async (_pluginId, commandId, payload) => {
    commands.push(commandId)
    assert.equal(payload.runId, 'import-run')
    if (commandId === 'approve-run') {
      const approval = normalizeHumanApproval(payload.humanApproval)
      assert.deepEqual(approval, { approved: true, source: 'control-center', approvedAt, evidenceVersion: 1 })
      const command = path.resolve(__dirname, '../../examples/plugins/creator-studio/commands/approve-run.js')
      const child = spawnSync(process.execPath, [command], { encoding: 'utf8',
        env: { ...process.env, OPENPET_DATA_DIR: f.dataDir }, input: JSON.stringify({ payload }) })
      assert.equal(child.status, 0, child.stdout || child.stderr)
      const result = JSON.parse(child.stdout.trim())
      assert.deepEqual(result.run.humanApproval, approval)
      return { result }
    }
    assert.equal(commandId, 'import-approved-pet')
    assert.equal(payload.activate, false)
    return { result: { run: { runId: 'import-run', importedPackId: 'integrity-pet' }, imported: { pack: { id: 'integrity-pet' } } } }
  } })
  const outputDir = path.join(f.runDir, 'output')
  fs.mkdirSync(outputDir)
  fs.writeFileSync(path.join(outputDir, 'pet.json'), '{}')
  fs.writeFileSync(f.runPath, JSON.stringify({ ...f.run, status: 'ready_for_review', artifacts: { outputDir } }))
  const result = await f.service.importAvailableActions({ runId: f.runId, activate: false })
  assert.equal(result.state, 'completed', result.message)
  assert.equal(result.run.importedPackId, 'integrity-pet')
  assert.deepEqual(commands, ['approve-run', 'import-approved-pet'])
  assert.equal(fs.existsSync(path.join(f.runDir, 'partial-import')), false)
  assert.equal(JSON.parse(fs.readFileSync(f.runPath)).status, 'imported')
})

for (const stage of ['approval', 'conversion', 'missing-result']) {
  test(`published package ${stage} failure does not silently install a compact fallback`, async t => {
    const commands = []
    const f = await fixture(t, { runCommand: async (_pluginId, commandId) => {
      commands.push(commandId)
      if (commandId === 'approve-run' && stage !== 'approval') return { result: { run: { runId: 'import-run', status: 'approved' } } }
      if (stage === 'missing-result') return { result: { run: { runId: 'import-run', status: 'approved' } } }
      throw new Error(stage === 'approval' ? 'Package approval unavailable' : 'Native playback conversion failed')
    } })
    const outputDir = path.join(f.runDir, 'output')
    fs.mkdirSync(outputDir)
    fs.writeFileSync(path.join(outputDir, 'pet.json'), '{}')
    fs.writeFileSync(f.runPath, JSON.stringify({ ...f.run, status: 'ready_for_review', artifacts: { outputDir } }))
    const result = await f.service.importAvailableActions({ runId: f.runId })
    assert.equal(result.state, 'import-failed')
    assert.equal(fs.existsSync(f.installedManifest), false)
    assert.equal(fs.existsSync(path.join(f.runDir, 'partial-import')), false)
    assert.equal(JSON.parse(fs.readFileSync(f.runPath)).status, 'ready_for_review')
    assert.deepEqual(commands, stage === 'approval' ? ['approve-run'] : ['approve-run', 'import-approved-pet'])
  })
}

test('partial import refuses replacing an installed pet owned by another run', async t => {
  const f = await fixture(t)
  assert.equal((await f.service.importAvailableActions({ runId: f.runId, activate: false })).state, 'completed')
  const originalManifest = fs.readFileSync(f.installedManifest)
  fs.writeFileSync(f.runPath, JSON.stringify(f.run))
  const rejected = await f.service.importAvailableActions({ runId: f.runId, activate: false })
  assert.equal(rejected.state, 'import-failed')
  assert.equal(rejected.code, 'pet_pack_import_conflict')
  assert.deepEqual(fs.readFileSync(f.installedManifest), originalManifest)
  assert.equal(JSON.parse(fs.readFileSync(f.runPath)).status, 'failed')
})

test('partial import persists its package hash and safely reimports the same run', async t => {
  const f = await fixture(t)
  const first = await f.service.importAvailableActions({ runId: f.runId, activate: false })
  assert.equal(first.state, 'completed')
  assert.match(JSON.parse(fs.readFileSync(f.runPath)).importedPackageHash, /^[a-f0-9]{64}$/)
  const second = await f.service.importAvailableActions({ runId: f.runId, activate: false })
  assert.equal(second.state, 'completed')
  assert.deepEqual(second.availableActionIds, ['idle', 'waving'])
})
