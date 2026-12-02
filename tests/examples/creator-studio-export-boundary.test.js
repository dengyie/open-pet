const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const crypto = require('node:crypto')
const { spawnSync, spawn } = require('node:child_process')
const http = require('node:http')
const { loadPetPackFromDirectory } = require('../../apps/desktop/src/pet/pet-pack/loader')
const { createRun, writeRun } = require('../../examples/plugins/creator-studio/lib/run-store')

const command = path.resolve(__dirname, '../../examples/plugins/creator-studio/commands/export-bundle.js')
const hash = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
const fixture = ({ status = 'approved', fullPet = false } = {}) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-export-boundary-'))
  const initial = createRun({ dataDir, input: { petName: 'Export Cat', prompt: 'A generated pet', backend: 'fixture' } })
  const runDir = path.join(dataDir, 'runs', initial.runId)
  const bundle = path.join(runDir, 'output', 'export-cat.codex-pet.zip')
  fs.mkdirSync(path.dirname(bundle), { recursive: true })
  fs.writeFileSync(bundle, 'retained generated bundle')
  const run = { ...initial, status, ...(fullPet ? { generationTask: { mode: 'full-pet' } } : {}),
    artifacts: { bundle }, qualityFirst: { package: { bundleSha256: hash(bundle) } } }
  writeRun({ dataDir, run })
  const invoke = (explicit = true, payload = {}) => {
    const result = spawnSync(process.execPath, [command], { encoding: 'utf8',
      env: { ...process.env, OPENPET_DATA_DIR: dataDir }, input: JSON.stringify({ payload: { ...(explicit ? { runId: run.runId } : {}), ...payload } }) })
    return { status: result.status, json: JSON.parse(result.stdout.trim()) }
  }
  return { dataDir, runDir, bundle, run, invoke, save: () => writeRun({ dataDir, run }) }
}

for (const status of ['draft', 'generating', 'ready_for_review', 'failed', 'recovery-required']) {
  test(`explicit ${status} run cannot export its retained bundle before approval`, () => {
    const f = fixture({ status })
    const before = fs.readFileSync(f.bundle)
    const result = f.invoke()
    assert.equal(result.status, 1)
    assert.equal(result.json.ok, false)
    assert.match(result.json.error, /approved.*export/i)
    assert.equal(result.json.bundle, undefined)
    assert.deepEqual(fs.readFileSync(f.bundle), before)
  })
}

for (const status of ['approved', 'imported']) {
  test(`${status} run exports its own unchanged bundle through explicit and inferred selection`, () => {
    const f = fixture({ status })
    for (const explicit of [true, false]) {
      const result = f.invoke(explicit)
      assert.equal(result.status, 0, result.json.error)
      assert.equal(result.json.bundle.path, f.bundle)
      assert.equal(result.json.bundle.sha256, hash(f.bundle))
      assert.equal(result.json.bundle.byteSize, fs.statSync(f.bundle).size)
    }
  })
}

for (const location of ['outside-data', 'other-run', 'symlink-outside-run', 'directory']) {
  test(`approved export refuses a bundle at ${location}`, (t) => {
    const f = fixture()
    const external = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-export-other-')), 'other.zip')
    fs.writeFileSync(external, 'another bundle')
    if (location === 'outside-data') f.run.artifacts.bundle = external
    if (location === 'other-run') {
      const other = createRun({ dataDir: f.dataDir, input: { petName: 'Other Cat', prompt: 'Other bundle' } })
      const otherBundle = path.join(f.dataDir, 'runs', other.runId, 'other.zip')
      fs.writeFileSync(otherBundle, 'another bundle')
      f.run.artifacts.bundle = otherBundle
    }
    if (location === 'symlink-outside-run') {
      const link = path.join(f.runDir, 'output', 'linked.zip')
      try {
        fs.symlinkSync(external, link)
      } catch (error) {
        if (process.platform === 'win32' && error?.code === 'EPERM') {
          t.skip('Windows file symlinks require Developer Mode')
          return
        }
        throw error
      }
      f.run.artifacts.bundle = link
    }
    if (location === 'directory') f.run.artifacts.bundle = path.dirname(f.bundle)
    f.save()
    const result = f.invoke()
    assert.equal(result.status, 1)
    assert.equal(result.json.ok, false)
    assert.match(result.json.error, /bundle.*(?:run|file)/i)
    assert.equal(result.json.bundle, undefined)
  })
}

test('export refuses bundle bytes changed after package publication', () => {
  const f = fixture()
  fs.appendFileSync(f.bundle, 'changed since publication')
  const result = f.invoke()
  assert.equal(result.status, 1)
  assert.match(result.json.error, /bundle.*hash/i)
  assert.equal(result.json.bundle, undefined)
})

test('video runs default to cached native playback for export and import', async t => {
  if (spawnSync('ffmpeg', ['-version']).status !== 0 || spawnSync('ffprobe', ['-version']).status !== 0) {
    t.skip('ffmpeg and ffprobe are required for native video export')
    return
  }
  const f = fixture()
  t.after(() => fs.rmSync(f.dataDir, { recursive: true, force: true }))
  const video = path.join(f.runDir, 'output', 'retained.mp4')
  const made = spawnSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=green:s=96x96:r=24:d=1',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', video], { encoding: 'utf8' })
  assert.equal(made.status, 0, made.stderr)
  const sourceRelativePath = path.relative(f.dataDir, video).split(path.sep).join('/')
  const candidateId = 'retained-idle-video'
  const candidateDir = path.join(f.runDir, 'candidates', 'action-idle', candidateId)
  fs.mkdirSync(candidateDir, { recursive: true })
  fs.writeFileSync(path.join(candidateDir, 'candidate.json'), JSON.stringify({ candidate: {
    candidateId,
    artifacts: [{ role: 'raw-video', relativePath: sourceRelativePath, sha256: hash(video) }]
  } }))
  const petJson = path.join(f.runDir, 'output', 'pet.json')
  fs.writeFileSync(petJson, JSON.stringify({ id: 'export-cat', displayName: 'Export Cat' }))
  f.run.artifacts.petJson = petJson
  f.run.artifacts.outputDir = path.dirname(petJson)
  f.run.qualityFirst.actionResults = { idle: { ok: true, selectedCandidateId: candidateId } }
  f.save()
  const result = spawnSync(process.execPath, [command], { encoding: 'utf8',
    env: { ...process.env, OPENPET_DATA_DIR: f.dataDir },
    input: JSON.stringify({ payload: { runId: f.run.runId, playbackFormat: 'openpet-video-native-v1' } }) })
  const output = JSON.parse(result.stdout.trim())
  assert.equal(result.status, 0, output.error)
  assert.equal(output.playbackFormat, 'openpet-video-native-v1')
  assert.equal(output.bundle.sha256, hash(output.bundle.path))
  assert.ok(output.actions.some(action => action.id === 'idle' && action.frameCount > 8))
  const again = f.invoke()
  assert.equal(again.status, 0, again.json.error)
  assert.equal(again.json.bundle.path, output.bundle.path, 'normal export reuses the existing native package')
  const compatible = f.invoke(true, { playbackFormat: 'codex-atlas-v1' })
  assert.equal(compatible.json.bundle.path, f.bundle)

  let inspectedPath, imported = false
  const server = http.createServer(async (req, res) => {
    let text = ''
    for await (const chunk of req) text += chunk
    const body = JSON.parse(text)
    res.setHeader('Content-Type', 'application/json')
    if (req.url.endsWith('inspect-output')) {
      inspectedPath = path.join(f.dataDir, body.dataRelativePath)
      const pack = loadPetPackFromDirectory(inspectedPath)
      assert.ok(pack.manifest.actions[0].frameCount > 8)
      res.end(JSON.stringify({ ok: true, inspection: { valid: true, selectionId: 'native-selection' } }))
    } else {
      assert.equal(body.selectionId, 'native-selection')
      assert.equal(body.activate, true)
      imported = true
      res.end(JSON.stringify({ ok: true, imported: { pack: { id: 'export-cat' } }, activated: { activePackId: 'export-cat' } }))
    }
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => { server.closeAllConnections(); server.close() })
  const child = spawn(process.execPath, [path.join(path.dirname(command), 'import-approved-pet.js')], {
    env: { ...process.env, OPENPET_DATA_DIR: f.dataDir, OPENPET_BRIDGE_URL: `http://127.0.0.1:${server.address().port}`, OPENPET_BRIDGE_TOKEN: 'fixture' }
  })
  let stdout = ''
  child.stdout.on('data', chunk => { stdout += chunk })
  child.stdin.end(JSON.stringify({ payload: { runId: f.run.runId, activate: true } }))
  const exitCode = await new Promise(resolve => child.on('close', resolve))
  assert.equal(exitCode, 0, stdout)
  assert.equal(imported, true)
  assert.equal(path.dirname(output.bundle.path), path.dirname(inspectedPath), 'import uses the same cached native output')

  const reimport = spawn(process.execPath, [path.join(path.dirname(command), 'import-approved-pet.js')], {
    env: { ...process.env, OPENPET_DATA_DIR: f.dataDir, OPENPET_BRIDGE_URL: `http://127.0.0.1:${server.address().port}`, OPENPET_BRIDGE_TOKEN: 'fixture' }
  })
  let repeatedOutput = ''
  reimport.stdout.on('data', chunk => { repeatedOutput += chunk })
  reimport.stdin.end(JSON.stringify({ payload: { runId: f.run.runId, activate: true } }))
  const repeatedExit = await new Promise(resolve => reimport.on('close', resolve))
  assert.equal(repeatedExit, 0, repeatedOutput)
  assert.equal(path.dirname(output.bundle.path), path.dirname(inspectedPath), 'reimport keeps the same native frame count and cache')
})

test('full-pet export rechecks QA even when an explicit run is already approved', () => {
  const f = fixture({ fullPet: true })
  const result = f.invoke()
  assert.equal(result.status, 1)
  assert.match(result.json.error, /Full-pet QA.*export/i)
  assert.equal(result.json.bundle, undefined)
})

for (const changed of [false, true]) {
  test(`approved full-pet export ${changed ? 'rejects a source changed since QA' : 'accepts current hash-bound QA'}`, () => {
    const f = fixture({ fullPet: true })
    const source = path.join(f.runDir, 'source.png')
    const spritesheet = path.join(f.runDir, 'output', 'spritesheet.webp')
    const petJson = path.join(f.runDir, 'output', 'pet.json')
    const qa = path.join(f.runDir, 'atlas-qa.json')
    const sourceImageQa = path.join(f.runDir, 'source-qa.json')
    fs.writeFileSync(source, 'source fixture')
    fs.writeFileSync(spritesheet, 'atlas fixture')
    fs.writeFileSync(petJson, '{}')
    const sourceRelativePath = path.relative(f.dataDir, source).split(path.sep).join('/')
    fs.writeFileSync(qa, JSON.stringify({ ok: true, width: 512, height: 512, visiblePixels: 100,
      atlasSha256: hash(spritesheet), basicActions: { requiredActionIds: ['idle'], availableActionIds: ['idle'], realActionIds: ['idle'] } }))
    fs.writeFileSync(sourceImageQa, JSON.stringify({ ok: true, width: 512, height: 512, visiblePixels: 100,
      sourceRelativePath, sourceSha256: hash(source) }))
    f.run.artifacts = { ...f.run.artifacts, spritesheet, petJson, qa, sourceImageQa,
      generatedImage: { outputs: [{ dataRelativePath: sourceRelativePath }] } }
    f.save()
    if (changed) fs.appendFileSync(source, 'changed after approval')
    const result = f.invoke()
    assert.equal(result.status, changed ? 1 : 0, result.json.error)
    if (changed) {
      assert.match(result.json.error, /source image hash.*export/i)
      assert.equal(result.json.bundle, undefined)
    } else assert.equal(result.json.bundle.sha256, hash(f.bundle))
  })
}
