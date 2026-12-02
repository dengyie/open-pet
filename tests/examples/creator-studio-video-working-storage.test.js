const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const crypto = require('node:crypto')
const { cleanupVideoWorkingFrames } = require('../../examples/plugins/creator-studio/lib/video-working-storage')

const fixture = () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-working-storage-'))
  const relativeDir = 'runs/storage/candidates/jumping/one/video'
  const directory = path.join(dataDir, relativeDir)
  for (const file of ['raw/jumping.mp4', 'raw/jumping.mp4.task.json', 'inputs/first-frame.png', 'decoded/jumping/0001.png', 'jumping/alpha/0001.png', 'jumping/stable/0001.png']) {
    fs.mkdirSync(path.dirname(path.join(directory, file)), { recursive: true })
    fs.writeFileSync(path.join(directory, file), file)
  }
  fs.writeFileSync(path.join(directory, 'execution.json'), JSON.stringify({ state: 'completed', actionId: 'jumping', rawVideo: {
    relativePath: `${relativeDir}/raw/jumping.mp4`, sha256: crypto.createHash('sha256').update('raw/jumping.mp4').digest('hex')
  } }))
  return { dataDir, relativeDir, actionId: 'jumping', directory }
}

test('terminal video processing prunes only rebuildable frames after validating the retained raw video', () => {
  const f = fixture()
  const report = cleanupVideoWorkingFrames(f)
  assert.equal(report.removed.length, 2)
  assert.equal(fs.existsSync(path.join(f.directory, 'decoded')), false)
  assert.equal(fs.existsSync(path.join(f.directory, 'jumping/alpha')), false)
  for (const file of ['raw/jumping.mp4', 'raw/jumping.mp4.task.json', 'inputs/first-frame.png', 'jumping/stable/0001.png', 'execution.json']) assert.equal(fs.existsSync(path.join(f.directory, file)), true)
  const saved = JSON.parse(fs.readFileSync(path.join(f.directory, 'working-frame-cleanup.json')))
  assert.ok(saved.recovery.includes('raw/jumping.mp4'))
  assert.equal(saved.removed.every(item => item.verifiedAbsent), true)
})

test('working-frame cleanup dry-run validates targets without writing or deleting files', () => {
  const f = fixture()
  const report = cleanupVideoWorkingFrames({ ...f, dryRun: true })
  assert.equal(report.dryRun, true)
  assert.equal(report.targets.length, 2)
  assert.deepEqual(report.removed, [])
  assert.equal(fs.existsSync(path.join(f.directory, 'decoded/jumping/0001.png')), true)
  assert.equal(fs.existsSync(path.join(f.directory, 'jumping/alpha/0001.png')), true)
  assert.equal(fs.existsSync(path.join(f.directory, 'working-frame-cleanup.json')), false)
})

test('QA replay caches are removable only when their original paid task and retained source match', () => {
  const f = fixture()
  const originalVideo = JSON.parse(fs.readFileSync(path.join(f.directory, 'execution.json')))
  const source = {
    ...originalVideo,
    state: 'completed',
    runId: 'storage',
    taskId: 'retained-task',
    model: 'muse-video',
    providerTaskSha256: 'a'.repeat(64),
    prompt: { version: 'muse-i2v-v14', sha256: 'b'.repeat(64) },
    reference: { sha256: 'c'.repeat(64) },
    processing: { fps: 12 },
    dispatch: { candidateId: 'one', attemptKind: 'initial', dispatchIndex: 1 }
  }
  const sourcePath = path.join(f.directory, 'execution.json')
  fs.writeFileSync(sourcePath, JSON.stringify(source))
  const receiptPath = path.join(f.directory, 'raw/jumping.mp4.task.json')
  fs.writeFileSync(receiptPath, JSON.stringify({ schemaVersion: 1, taskId: source.taskId, model: source.model }))
  const qaRelativeDir = 'runs/storage/qa/review-one/video'
  const qaDir = path.join(f.dataDir, qaRelativeDir)
  fs.mkdirSync(path.join(qaDir, 'decoded/jumping'), { recursive: true })
  fs.mkdirSync(path.join(qaDir, 'jumping/alpha'), { recursive: true })
  for (const cache of ['decoded/jumping/0001.png', 'jumping/alpha/0001.png']) {
    fs.writeFileSync(path.join(qaDir, cache), 'regenerated frame')
  }
  fs.writeFileSync(path.join(qaDir, 'execution.json'), JSON.stringify({
    ...source,
    rawVideo: { ...source.rawVideo, relativePath: `runs/storage/candidates/jumping/one/video/raw/jumping.mp4` }
  }))

  const dryRun = cleanupVideoWorkingFrames({ dataDir: f.dataDir, relativeDir: qaRelativeDir, actionId: 'jumping', dryRun: true })
  assert.equal(dryRun.targets.length, 2)
  assert.equal(dryRun.targets.reduce((sum, target) => sum + target.bytes, 0), Buffer.byteLength('regenerated frame') * 2)
  const decoded = cleanupVideoWorkingFrames({ dataDir: f.dataDir, relativeDir: qaRelativeDir, actionId: 'jumping', cacheKind: 'decoded' })
  assert.equal(decoded.removed.length, 1)
  assert.equal(fs.existsSync(path.join(qaDir, 'decoded')), false)
  assert.equal(fs.existsSync(path.join(qaDir, 'jumping/alpha/0001.png')), true)
  assert.equal(fs.existsSync(path.join(f.directory, 'raw/jumping.mp4')), true)

  fs.mkdirSync(path.join(qaDir, 'decoded/jumping'), { recursive: true })
  fs.writeFileSync(path.join(qaDir, 'decoded/jumping/0001.png'), 'regenerated frame')
  fs.writeFileSync(path.join(qaDir, 'execution.json'), JSON.stringify({
    ...source,
    taskId: 'different-task',
    rawVideo: { ...source.rawVideo, relativePath: `runs/storage/candidates/jumping/one/video/raw/jumping.mp4` }
  }))
  assert.throws(() => cleanupVideoWorkingFrames({ dataDir: f.dataDir, relativeDir: qaRelativeDir, actionId: 'jumping', dryRun: true }), /source evidence/i)
})

test('repair QA replay caches require the archived run and original QA evidence to match', () => {
  const f = fixture()
  const original = JSON.parse(fs.readFileSync(path.join(f.directory, 'execution.json')))
  const paid = {
    ...original,
    state: 'completed',
    runId: 'storage',
    taskId: 'retained-task',
    model: 'muse-video',
    providerTaskSha256: 'a'.repeat(64),
    prompt: { sha256: 'b'.repeat(64) },
    reference: { sha256: 'c'.repeat(64) },
    processing: { fps: 12 },
    dispatch: { candidateId: 'one', attemptKind: 'initial', dispatchIndex: 1 }
  }
  const rawVideo = {
    relativePath: 'runs/storage/candidates/jumping/one/video/raw/jumping.mp4',
    sha256: crypto.createHash('sha256').update(fs.readFileSync(path.join(f.directory, 'raw/jumping.mp4'))).digest('hex')
  }
  fs.writeFileSync(path.join(f.directory, 'execution.json'), JSON.stringify({ ...paid, rawVideo }))
  const base = path.join(f.dataDir, 'runs/storage')
  const originalQa = path.join(base, 'qa/review-one/video')
  fs.mkdirSync(path.join(originalQa, 'decoded/jumping'), { recursive: true })
  fs.writeFileSync(path.join(originalQa, 'execution.json'), JSON.stringify({ ...paid, rawVideo }))

  const archivedRun = path.join(base, 'repairs/repair-one')
  fs.mkdirSync(archivedRun, { recursive: true })
  fs.writeFileSync(path.join(archivedRun, 'run.json'), JSON.stringify({ runId: 'storage' }))
  const archivedQaRelative = 'runs/storage/repairs/repair-one/qa/review-one/video'
  const archivedQa = path.join(f.dataDir, archivedQaRelative)
  fs.mkdirSync(path.join(archivedQa, 'decoded/jumping'), { recursive: true })
  fs.writeFileSync(path.join(archivedQa, 'decoded/jumping/0001.png'), 'regenerated frame')
  fs.writeFileSync(path.join(archivedQa, 'execution.json'), JSON.stringify({ ...paid, rawVideo }))

  const report = cleanupVideoWorkingFrames({ dataDir: f.dataDir, relativeDir: archivedQaRelative, actionId: 'jumping', dryRun: true })
  assert.equal(report.targets.length, 1)
  assert.equal(report.targets[0].bytes, Buffer.byteLength('regenerated frame'))

  fs.writeFileSync(path.join(archivedRun, 'run.json'), JSON.stringify({ runId: 'other-run' }))
  assert.throws(() => cleanupVideoWorkingFrames({ dataDir: f.dataDir, relativeDir: archivedQaRelative, actionId: 'jumping', dryRun: true }), /archive source evidence/i)
  assert.equal(fs.existsSync(path.join(archivedQa, 'decoded/jumping/0001.png')), true)
})

test('QA review copies can prune caches when bound to the retained source video', () => {
  const f = fixture()
  const qaBase = path.join(f.dataDir, 'runs/storage/qa/review-one')
  const retainedSourcePath = path.join(qaBase, 'retained-source.mp4')
  fs.mkdirSync(qaBase, { recursive: true })
  fs.copyFileSync(path.join(f.directory, 'raw/jumping.mp4'), retainedSourcePath)
  const retainedSource = {
    relativePath: 'runs/storage/qa/review-one/retained-source.mp4',
    sha256: crypto.createHash('sha256').update(fs.readFileSync(retainedSourcePath)).digest('hex')
  }
  const manifest = {
    schemaVersion: 1, state: 'completed', runId: 'storage', actionId: 'jumping', taskId: 'retained-task', model: 'muse-video',
    providerTaskSha256: 'a'.repeat(64), prompt: { sha256: 'b'.repeat(64) }, reference: { sha256: 'c'.repeat(64) },
    processing: { fps: 12 }, rawVideo: retainedSource
  }
  const originalQaDir = path.join(qaBase, 'video')
  fs.mkdirSync(path.join(originalQaDir, 'decoded/jumping'), { recursive: true })
  fs.writeFileSync(path.join(originalQaDir, 'execution.json'), JSON.stringify(manifest))

  const repairRoot = path.join(f.dataDir, 'runs/storage/repairs/repair-one')
  fs.mkdirSync(repairRoot, { recursive: true })
  fs.writeFileSync(path.join(repairRoot, 'run.json'), JSON.stringify({ runId: 'storage' }))
  const repairQaDir = path.join(repairRoot, 'qa/review-one/video')
  fs.mkdirSync(path.join(repairQaDir, 'decoded/jumping'), { recursive: true })
  fs.writeFileSync(path.join(repairQaDir, 'decoded/jumping/0001.png'), 'rebuildable frame')
  fs.writeFileSync(path.join(repairQaDir, 'execution.json'), JSON.stringify(manifest))

  const report = cleanupVideoWorkingFrames({
    dataDir: f.dataDir,
    relativeDir: 'runs/storage/repairs/repair-one/qa/review-one/video',
    actionId: 'jumping',
    dryRun: true
  })
  assert.equal(report.targets.length, 1)
  assert.equal(report.targets[0].bytes, Buffer.byteLength('rebuildable frame'))

  fs.writeFileSync(path.join(repairQaDir, 'execution.json'), JSON.stringify({ ...manifest, taskId: 'different-task' }))
  assert.throws(() => cleanupVideoWorkingFrames({
    dataDir: f.dataDir,
    relativeDir: 'runs/storage/repairs/repair-one/qa/review-one/video',
    actionId: 'jumping',
    dryRun: true
  }), /QA archive source evidence/i)
  assert.equal(fs.existsSync(path.join(repairQaDir, 'decoded/jumping/0001.png')), true)
})

test('working-frame cleanup can prune one selected cache directory per operation', () => {
  const f = fixture()
  const first = cleanupVideoWorkingFrames({ ...f, cacheKind: 'decoded' })
  assert.equal(first.removed.length, 1)
  assert.equal(first.removed[0].path, path.join(fs.realpathSync(f.directory), 'decoded'))
  assert.equal(fs.existsSync(path.join(f.directory, 'decoded')), false)
  assert.equal(fs.existsSync(path.join(f.directory, 'jumping/alpha/0001.png')), true)

  const second = cleanupVideoWorkingFrames({ ...f, cacheKind: 'alpha' })
  assert.equal(second.removed.length, 2)
  assert.deepEqual(second.removed.map(item => item.path), [
    path.join(fs.realpathSync(f.directory), 'decoded'),
    path.join(fs.realpathSync(f.directory), 'jumping/alpha')
  ])
  assert.equal(second.removed.every(item => item.verifiedAbsent), true)
  assert.equal(fs.existsSync(path.join(f.directory, 'jumping/alpha')), false)
})

test('successive cleanup refuses an existing report bound to a different source', () => {
  const f = fixture()
  fs.writeFileSync(path.join(f.directory, 'working-frame-cleanup.json'), JSON.stringify({
    version: 1, rawVideo: { relativePath: 'runs/another/video/raw/jumping.mp4', sha256: 'f'.repeat(64) }, removed: []
  }))
  assert.throws(() => cleanupVideoWorkingFrames({ ...f, cacheKind: 'decoded' }), /cleanup report source binding/i)
  assert.equal(fs.existsSync(path.join(f.directory, 'decoded/jumping/0001.png')), true)
})

test('successive cleanup retains prior removal events after the same cache is regenerated', () => {
  const f = fixture()
  const first = cleanupVideoWorkingFrames({ ...f, cacheKind: 'decoded' })
  fs.mkdirSync(path.join(f.directory, 'decoded/jumping'), { recursive: true })
  fs.writeFileSync(path.join(f.directory, 'decoded/jumping/0001.png'), 'rebuilt')
  const second = cleanupVideoWorkingFrames({ ...f, cacheKind: 'decoded' })
  assert.equal(second.removed.length, 2)
  assert.deepEqual(second.removed[0], first.removed[0])
  assert.equal(second.removed[1].bytes, Buffer.byteLength('rebuilt'))
  assert.equal(fs.existsSync(path.join(f.directory, 'decoded')), false)
})

test('local review prunes its regenerated cache while retaining the exact original source', () => {
  const f = fixture()
  const source = JSON.parse(fs.readFileSync(path.join(f.directory, 'execution.json')))
  const relativeDir = 'runs/storage/candidates/jumping/one/recoveries/review-one/video'
  const directory = path.join(f.dataDir, relativeDir)
  fs.mkdirSync(path.join(directory, 'decoded/jumping'), { recursive: true })
  fs.writeFileSync(path.join(directory, 'decoded/jumping/0001.png'), 'regenerated frame')
  fs.writeFileSync(path.join(directory, 'execution.json'), JSON.stringify({ ...source, dispatch: { candidateId: 'one' } }))
  const report = cleanupVideoWorkingFrames({ ...f, relativeDir })
  assert.equal(report.removed.length, 1)
  assert.equal(fs.existsSync(path.join(directory, 'decoded')), false)
  assert.equal(fs.existsSync(path.join(f.directory, 'raw/jumping.mp4')), true)
})

test('network-failed accepted tasks prune recovery caches only against the matching receipt and task evidence', () => {
  const f = fixture()
  const sourceManifest = {
    schemaVersion: 1, runId: 'storage', state: 'failed', actionId: 'jumping', model: 'muse-video', taskId: 'accepted-task',
    failure: { stage: 'poll', code: 'video_provider_network_error' },
    providerTaskSha256: 'a'.repeat(64), prompt: { sha256: 'b'.repeat(64) }, reference: { sha256: 'c'.repeat(64) },
    processing: { fps: 6 }, dispatch: { candidateId: 'one', attemptKind: 'initial', dispatchIndex: 1, bindings: { planHash: 'd'.repeat(64) } }
  }
  const receiptPath = path.join(f.directory, 'raw/jumping.mp4.task.json')
  fs.writeFileSync(receiptPath, JSON.stringify({ schemaVersion: 1, taskId: 'accepted-task', model: 'muse-video' }))
  fs.writeFileSync(path.join(f.directory, 'execution.json'), JSON.stringify(sourceManifest))

  const relativeDir = 'runs/storage/candidates/jumping/one/recoveries/recovered/video'
  const directory = path.join(f.dataDir, relativeDir)
  const rawVideo = path.join(f.directory, 'raw/jumping.mp4')
  const recoveryManifest = {
    ...sourceManifest,
    state: 'completed',
    rawVideo: {
      relativePath: 'runs/storage/candidates/jumping/one/video/raw/jumping.mp4',
      sha256: crypto.createHash('sha256').update(fs.readFileSync(rawVideo)).digest('hex')
    }
  }
  for (const file of ['decoded/jumping/0001.png', 'jumping/alpha/0001.png']) {
    fs.mkdirSync(path.dirname(path.join(directory, file)), { recursive: true })
    fs.writeFileSync(path.join(directory, file), file)
  }
  fs.writeFileSync(path.join(directory, 'execution.json'), JSON.stringify(recoveryManifest))

  const report = cleanupVideoWorkingFrames({ ...f, relativeDir })
  assert.equal(report.removed.length, 2)
  assert.equal(fs.existsSync(path.join(directory, 'decoded')), false)
  assert.equal(fs.existsSync(path.join(directory, 'jumping/alpha')), false)
  assert.equal(fs.existsSync(rawVideo), true)
  assert.equal(fs.existsSync(receiptPath), true)
})

test('network task recovery retains caches when the original accepted-task binding changed', () => {
  const f = fixture()
  const sourceManifest = {
    schemaVersion: 1, runId: 'storage', state: 'failed', actionId: 'jumping', model: 'muse-video', taskId: 'different-task',
    failure: { stage: 'poll', code: 'video_provider_network_error' },
    providerTaskSha256: 'a'.repeat(64), prompt: { sha256: 'b'.repeat(64) }, reference: { sha256: 'c'.repeat(64) },
    processing: { fps: 6 }, dispatch: { candidateId: 'one', attemptKind: 'initial', dispatchIndex: 1, bindings: { planHash: 'd'.repeat(64) } }
  }
  fs.writeFileSync(path.join(f.directory, 'raw/jumping.mp4.task.json'), JSON.stringify({ schemaVersion: 1, taskId: 'accepted-task', model: 'muse-video' }))
  fs.writeFileSync(path.join(f.directory, 'execution.json'), JSON.stringify(sourceManifest))
  const relativeDir = 'runs/storage/candidates/jumping/one/recoveries/recovered/video'
  const directory = path.join(f.dataDir, relativeDir)
  fs.mkdirSync(path.join(directory, 'decoded/jumping'), { recursive: true })
  fs.writeFileSync(path.join(directory, 'decoded/jumping/0001.png'), 'decoded frame')
  fs.writeFileSync(path.join(directory, 'execution.json'), JSON.stringify({ ...sourceManifest, state: 'completed', taskId: 'accepted-task', rawVideo: {
    relativePath: 'runs/storage/candidates/jumping/one/video/raw/jumping.mp4',
    sha256: crypto.createHash('sha256').update(fs.readFileSync(path.join(f.directory, 'raw/jumping.mp4'))).digest('hex')
  } }))

  assert.throws(() => cleanupVideoWorkingFrames({ ...f, relativeDir }), /recovery source evidence/)
  assert.equal(fs.existsSync(path.join(directory, 'decoded/jumping/0001.png')), true)
})

test('repair archive prunes working frames only when the original candidate manifest and video hash match', () => {
  const f = fixture()
  const originalManifest = JSON.parse(fs.readFileSync(path.join(f.directory, 'execution.json')))
  const archivedRelativeDir = 'runs/storage/repairs/repair-one/candidates/jumping/one/video'
  const archivedDir = path.join(f.dataDir, archivedRelativeDir)
  fs.mkdirSync(path.join(archivedDir, 'decoded/jumping'), { recursive: true })
  fs.mkdirSync(path.join(archivedDir, 'jumping/alpha'), { recursive: true })
  fs.writeFileSync(path.join(archivedDir, 'decoded/jumping/0001.png'), 'rebuildable decode')
  fs.writeFileSync(path.join(archivedDir, 'jumping/alpha/0001.png'), 'rebuildable matte')
  fs.writeFileSync(path.join(archivedDir, 'execution.json'), JSON.stringify(originalManifest))

  const report = cleanupVideoWorkingFrames({ ...f, relativeDir: archivedRelativeDir })
  assert.equal(report.removed.length, 2)
  assert.equal(fs.existsSync(path.join(archivedDir, 'decoded')), false)
  assert.equal(fs.existsSync(path.join(archivedDir, 'jumping/alpha')), false)
  assert.equal(fs.existsSync(path.join(f.directory, 'raw/jumping.mp4')), true)
})

test('repair archive retains caches if its original video binding changed', () => {
  const f = fixture()
  const archivedRelativeDir = 'runs/storage/repairs/repair-one/candidates/jumping/one/video'
  const archivedDir = path.join(f.dataDir, archivedRelativeDir)
  fs.mkdirSync(path.join(archivedDir, 'decoded/jumping'), { recursive: true })
  fs.writeFileSync(path.join(archivedDir, 'decoded/jumping/0001.png'), 'rebuildable decode')
  fs.writeFileSync(path.join(archivedDir, 'execution.json'), JSON.stringify({
    state: 'failed', actionId: 'jumping', taskId: 'different-task',
    rawVideo: JSON.parse(fs.readFileSync(path.join(f.directory, 'execution.json'))).rawVideo
  }))

  assert.throws(() => cleanupVideoWorkingFrames({ ...f, relativeDir: archivedRelativeDir }), /archive source evidence/)
  assert.equal(fs.existsSync(path.join(archivedDir, 'decoded/jumping/0001.png')), true)
})

for (const problem of ['raw-changed', 'active', 'symlink']) test(`working-frame cleanup refuses ${problem} evidence`, () => {
  const f = fixture()
  if (problem === 'raw-changed') fs.writeFileSync(path.join(f.directory, 'raw/jumping.mp4'), 'different source')
  if (problem === 'active') {
    const file = path.join(f.directory, 'execution.json'), m = JSON.parse(fs.readFileSync(file))
    m.state = 'downloaded'; fs.writeFileSync(file, JSON.stringify(m))
  }
  if (problem === 'symlink') {
    try {
      fs.symlinkSync(path.join(f.directory, 'inputs/first-frame.png'), path.join(f.directory, 'decoded/jumping/link.png'))
    } catch (error) {
      if (process.platform === 'win32' && error?.code === 'EPERM') {
        fs.symlinkSync(path.join(f.directory, 'inputs'), path.join(f.directory, 'decoded/jumping/link.png'), 'junction')
      } else {
        throw error
      }
    }
  }
  assert.throws(() => cleanupVideoWorkingFrames(f), /cleanup refused/)
  assert.equal(fs.existsSync(path.join(f.directory, 'decoded/jumping/0001.png')), true)
})
