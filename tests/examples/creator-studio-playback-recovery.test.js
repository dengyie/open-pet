const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const crypto = require('node:crypto')
const { spawnSync, spawn } = require('node:child_process')
const { setTimeout: delay } = require('node:timers/promises')
const { prepareVideoPlayback } = require('../../examples/plugins/creator-studio/lib/prepare-video-playback')

const hash = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
const fixture = t => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-playback-recovery-'))
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }))
  const runId = 'native-recovery'
  const runDir = path.join(dataDir, 'runs', runId)
  const candidateDir = path.join(runDir, 'candidates/action-idle/accepted-idle')
  fs.mkdirSync(candidateDir, { recursive: true })
  const video = path.join(runDir, 'source.mp4')
  fs.writeFileSync(video, 'retained paid source')
  fs.writeFileSync(path.join(candidateDir, 'candidate.json'), JSON.stringify({ candidate: {
    candidateId: 'accepted-idle', artifacts: [{ role: 'raw-video', relativePath: `runs/${runId}/source.mp4`, sha256: hash(video) }]
  } }))
  const petJson = path.join(runDir, 'pet.json')
  fs.writeFileSync(petJson, JSON.stringify({ id: 'recovery-pet', actions: [{ id: 'idle' }] }))
  const run = { runId, artifacts: { petJson }, qualityFirst: { actionResults: { idle: { ok: true, selectedCandidateId: 'accepted-idle' } } } }
  fs.writeFileSync(path.join(runDir, 'run.json'), JSON.stringify(run))
  let builds = 0
  const build = async ({ outputRelativeDir }) => {
    builds++
    const root = path.join(dataDir, outputRelativeDir), packageDir = path.join(root, 'package')
    fs.mkdirSync(packageDir, { recursive: true })
    fs.copyFileSync(petJson, path.join(packageDir, 'pet.json'))
    fs.writeFileSync(path.join(packageDir, 'idle.webp'), 'runtime atlas')
    const bundlePath = path.join(root, 'pet.zip')
    fs.writeFileSync(bundlePath, 'native bundle')
    return { packageDir, bundlePath, sha256: hash(bundlePath), actions: [{ id: 'idle', frameCount: 120 }] }
  }
  const prepare = options => prepareVideoPlayback({ dataDir, run, build, ...options })
  const primeLock = async contents => {
    await prepare()
    const cacheDir = path.join(runDir, 'native')
    const index = path.join(cacheDir, fs.readdirSync(cacheDir).find(name => /^playback-[a-f0-9]+\.json$/.test(name)))
    fs.renameSync(index, `${index}.retained`)
    const lockPath = `${index}.lock`
    fs.writeFileSync(lockPath, contents)
    return lockPath
  }
  return { dataDir, runDir, run, video, prepare, primeLock, build, builds: () => builds }
}

test('native playback recovers a lock whose owning command exited', async t => {
  const f = fixture(t)
  const exited = spawnSync(process.execPath, ['-e', 'console.log(process.pid)'], { encoding: 'utf8' })
  assert.equal(exited.status, 0)
  const lock = await f.primeLock(JSON.stringify({ version: 1, pid: Number(exited.stdout.trim()), token: 'exited-owner' }))
  const result = await f.prepare()
  assert.equal(result.actions[0].frameCount, 120)
  assert.equal(f.builds(), 2)
  assert.equal(fs.existsSync(lock), false)
})

test('native playback recovers old empty legacy locks without touching retained video', async t => {
  const f = fixture(t), sourceHash = hash(f.video)
  const lock = await f.primeLock('')
  fs.utimesSync(lock, new Date('2000-01-01'), new Date('2000-01-01'))
  await f.prepare()
  assert.equal(f.builds(), 2)
  assert.equal(hash(f.video), sourceHash)
  assert.equal(fs.existsSync(lock), false)
})

test('native playback preserves a live owner even when its lock is old', async t => {
  const f = fixture(t)
  const content = JSON.stringify({ version: 1, pid: process.pid, token: 'live-owner' })
  const lock = await f.primeLock(content)
  fs.utimesSync(lock, new Date('2000-01-01'), new Date('2000-01-01'))
  await assert.rejects(f.prepare(), /already in progress/)
  assert.equal(fs.readFileSync(lock, 'utf8'), content)
  assert.equal(f.builds(), 1)
})

test('native playback coalesces duplicate callers and reuses the verified result', async t => {
  const f = fixture(t)
  let release
  const ready = new Promise(resolve => { release = resolve })
  const build = async options => { await ready; return f.build(options) }
  const first = f.prepare({ build }), second = f.prepare({ build })
  release()
  const [a, b] = await Promise.all([first, second])
  assert.equal(a.bundlePath, b.bundlePath)
  assert.equal((await f.prepare()).bundlePath, a.bundlePath)
  assert.equal(f.builds(), 1)
})

test('native playback invalidates a derived atlas when its retained motion policy changes', async t => {
  const f = fixture(t)
  const candidatePath = path.join(f.runDir, 'candidates/action-idle/accepted-idle/candidate.json')
  const candidate = JSON.parse(fs.readFileSync(candidatePath, 'utf8'))
  const executionPath = path.join(f.runDir, 'execution.json')
  const updateExecution = motionPolicy => {
    fs.writeFileSync(executionPath, JSON.stringify({ processing: { backgroundColor: '#12ff4d', ...(motionPolicy ? { motionPolicy } : {}) } }))
    candidate.candidate.artifacts = candidate.candidate.artifacts.filter(a => a.role !== 'video-execution-manifest')
    candidate.candidate.artifacts.push({ role: 'video-execution-manifest', relativePath: 'runs/native-recovery/execution.json', sha256: hash(executionPath) })
    fs.writeFileSync(candidatePath, JSON.stringify(candidate))
  }
  updateExecution(null)
  const first = await f.prepare()
  updateExecution('fixed-anchor-runtime-v1')
  const second = await f.prepare()
  assert.notEqual(second.fingerprint, first.fingerprint)
  assert.equal(f.builds(), 2)
  assert.equal((await f.prepare()).bundlePath, second.bundlePath)
})

test('failed native conversion removes only its own incomplete output and can retry', async t => {
  const f = fixture(t), sourceHash = hash(f.video)
  let failedRoot
  await assert.rejects(f.prepare({ build: async ({ outputRelativeDir }) => {
    failedRoot = path.join(f.dataDir, outputRelativeDir)
    fs.mkdirSync(failedRoot)
    fs.writeFileSync(path.join(failedRoot, 'partial.webp'), 'regenerable partial atlas')
    throw Object.assign(new Error('conversion disk full'), { code: 'ENOSPC' })
  } }), { code: 'ENOSPC' })
  assert.equal(fs.existsSync(failedRoot), false)
  assert.equal(hash(f.video), sourceHash)
  assert.equal(fs.readdirSync(path.join(f.runDir, 'native')).length, 0)
  assert.equal((await f.prepare()).actions[0].frameCount, 120)
})

for (const damage of ['missing-atlas', 'changed-atlas', 'truncated-index']) {
  test(`native playback rebuilds ${damage} cache from unchanged retained sources`, async t => {
    const f = fixture(t), sourceHash = hash(f.video)
    const first = await f.prepare()
    const atlas = path.join(first.packageDir, 'idle.webp')
    if (damage === 'missing-atlas') fs.renameSync(atlas, `${atlas}.retained`)
    if (damage === 'changed-atlas') fs.writeFileSync(atlas, 'damaged runtime cache')
    if (damage === 'truncated-index') {
      const index = path.join(f.runDir, 'native', `playback-${first.fingerprint}.json`)
      fs.writeFileSync(index, '{')
    }
    const rebuilt = await f.prepare()
    assert.equal(f.builds(), 2)
    assert.notEqual(rebuilt.bundlePath, first.bundlePath)
    assert.equal(hash(f.video), sourceHash)
    assert.equal((await f.prepare()).bundlePath, rebuilt.bundlePath)
  })
}

test('native playback cannot rebuild from a changed paid source', async t => {
  const f = fixture(t)
  await f.prepare()
  fs.writeFileSync(f.video, 'changed paid source')
  await assert.rejects(f.prepare(), /video bytes do not match/)
  assert.equal(f.builds(), 1)
})

test('another process can retry native conversion after its real owner is killed', { timeout: 10000 }, async t => {
  const f = fixture(t), started = path.join(f.runDir, 'conversion-started')
  const entry = require.resolve('../../examples/plugins/creator-studio/lib/prepare-video-playback')
  const child = spawn(process.execPath, ['-e', `
    const fs = require('node:fs')
    const { prepareVideoPlayback } = require(process.argv[1])
    const dataDir = process.argv[2], run = JSON.parse(process.argv[3])
    prepareVideoPlayback({ dataDir, run, build: async () => {
      fs.writeFileSync(process.argv[4], 'started')
      await new Promise(() => { setInterval(() => {}, 1000) })
    } }).catch(() => process.exitCode = 1)
  `, entry, f.dataDir, JSON.stringify(f.run), started], { stdio: 'ignore' })
  const closed = new Promise(resolve => child.once('close', resolve))
  t.after(async () => { if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL'); await closed })
  const deadline = Date.now() + 5000
  while (!fs.existsSync(started) && Date.now() < deadline) await delay(20)
  assert.equal(fs.existsSync(started), true, 'child must enter the native conversion before interruption')
  await assert.rejects(f.prepare(), { code: 'native_playback_busy' })
  child.kill('SIGKILL')
  await closed
  const result = await f.prepare()
  assert.equal(result.actions[0].frameCount, 120)
  assert.equal(f.builds(), 1)
})
