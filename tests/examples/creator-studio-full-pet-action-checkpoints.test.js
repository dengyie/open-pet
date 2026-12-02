const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const {
  readActionCheckpoints,
  resolveReusableActionResult,
  writeActionCheckpoint,
  writeActionCheckpoints
} = require('../../examples/plugins/creator-studio/lib/full-pet-action-checkpoints')

const makeDataDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-action-checkpoints-'))

const createSuccessfulResult = ({ dataDir, runId, actionId = 'idle' }) => {
  const frameDir = path.join(dataDir, 'runs', runId, 'official-row-frames', actionId)
  fs.mkdirSync(frameDir, { recursive: true })
  const framePath = path.join(frameDir, '01.png')
  fs.writeFileSync(framePath, Buffer.from(`${actionId}-frame`))
  return {
    actionId,
    ok: true,
    outputCount: 1,
    model: 'pet-model',
    requestIds: ['provider-request-1'],
    modelAttempts: [{ model: 'pet-model', ok: true, requestId: 'provider-request-1' }],
    diversityStatus: 'degraded',
    warningConditions: ['action_candidate_diversity_insufficient'],
    distinctCandidateCount: 1,
    evaluatedCandidateCount: 2,
    generationStages: [{ actionId, stage: 'final-image', ok: true, requestIds: ['provider-request-1'] }],
    keyframes: [{ actionId, keyframeRole: 'start', quality: { ok: true, score: 80 } }],
    row: {
      actionId,
      sourceRelativePath: `runs/${runId}/frames/base/${actionId}-row/0001.png`,
      quality: 'row-real',
      frames: [{ index: 0, actionId, path: framePath }]
    }
  }
}

const HASH_BINDINGS = Object.freeze({
  planHash: '1'.repeat(64),
  canonicalHash: '2'.repeat(64),
  profileHash: '3'.repeat(64),
  processorVersion: 1,
  qualityProfileHash: '4'.repeat(64)
})

test('checkpoint reuse rejects a frame symlink outside the data directory even with matching bytes', (t) => {
  const dataDir = makeDataDir(), runId = 'symlink-frame'
  const result = createSuccessfulResult({ dataDir, runId })
  result.bindings = HASH_BINDINGS
  writeActionCheckpoint({ dataDir, runId, result })
  const frame = result.row.frames[0].path
  const outside = path.join(makeDataDir(), 'outside.png')
  fs.copyFileSync(frame, outside)
  fs.renameSync(frame, `${frame}.original`)
  try {
    fs.symlinkSync(outside, frame)
  } catch (error) {
    if (process.platform === 'win32' && error?.code === 'EPERM') {
      t.skip('Windows file symlinks require Developer Mode')
      return
    }
    throw error
  }
  assert.equal(resolveReusableActionResult({ dataDir, runId, actionId: 'idle', ...HASH_BINDINGS, requireBindings: true }), null)
})

test('checkpoint batch publishes paired actions together and leaves the old file intact on a later failure', () => {
  const dataDir = makeDataDir()
  const runId = 'paired-publication'
  const right = createSuccessfulResult({ dataDir, runId, actionId: 'running-right' })
  const left = createSuccessfulResult({ dataDir, runId, actionId: 'running-left' })
  writeActionCheckpoint({ dataDir, runId, result: right })
  writeActionCheckpoint({ dataDir, runId, result: left })
  const file = path.join(dataDir, 'runs', runId, 'full-pet-action-checkpoints.json')
  const before = fs.readFileSync(file)
  const missing = { ...left, row: { ...left.row, frames: [{ path: path.join(dataDir, 'missing.png') }] } }
  assert.throws(() => writeActionCheckpoints({ dataDir, runId, results: [{ ...right, model: 'replacement' }, missing] }), /ENOENT/)
  assert.deepEqual(fs.readFileSync(file), before)
  assert.throws(() => writeActionCheckpoints({ dataDir, runId, results: [right, right] }), /duplicate/i)
  assert.deepEqual(fs.readFileSync(file), before)
  writeActionCheckpoints({ dataDir, runId, results: [right, left], now: () => '2026-11-13T01:00:00Z' })
  const after = readActionCheckpoints({ dataDir, runId })
  assert.equal(after.actions['running-right'].updatedAt, '2026-11-13T01:00:00Z')
  assert.equal(after.actions['running-left'].updatedAt, '2026-11-13T01:00:00Z')
})

test('action checkpoint round-trips a successful row using data-relative hashed frames', () => {
  const dataDir = makeDataDir()
  const runId = 'run-checkpoint-success'
  const result = createSuccessfulResult({ dataDir, runId })

  writeActionCheckpoint({
    dataDir,
    runId,
    result,
    now: () => '2026-07-13T00:00:00.000Z'
  })

  const stored = readActionCheckpoints({ dataDir, runId })
  assert.equal(stored.actions.idle.row.frames[0].relativePath.startsWith('runs/'), true)
  assert.match(stored.actions.idle.row.frames[0].sha256, /^[a-f0-9]{64}$/)
  assert.deepEqual(stored.actions.idle.requestIds, ['provider-request-1'])
  assert.equal(stored.actions.idle.diversityStatus, 'degraded')
  assert.deepEqual(stored.actions.idle.warningConditions, ['action_candidate_diversity_insufficient'])
  assert.equal(stored.actions.idle.distinctCandidateCount, 1)
  assert.equal(stored.actions.idle.evaluatedCandidateCount, 2)
  assert.equal(JSON.stringify(stored).includes(dataDir), false)

  const reusable = resolveReusableActionResult({ dataDir, runId, actionId: 'idle' })
  assert.equal(reusable.ok, true)
  assert.equal(path.isAbsolute(reusable.row.frames[0].path), true)
  assert.equal(fs.existsSync(reusable.row.frames[0].path), true)
})

test('action checkpoint invalidates reuse when a frame changes or disappears', () => {
  const dataDir = makeDataDir()
  const runId = 'run-checkpoint-invalidated'
  const result = createSuccessfulResult({ dataDir, runId })
  writeActionCheckpoint({ dataDir, runId, result })

  fs.writeFileSync(result.row.frames[0].path, Buffer.from('changed'))
  assert.equal(resolveReusableActionResult({ dataDir, runId, actionId: 'idle' }), null)

  writeActionCheckpoint({ dataDir, runId, result: createSuccessfulResult({ dataDir, runId }) })
  fs.rmSync(result.row.frames[0].path)
  assert.equal(resolveReusableActionResult({ dataDir, runId, actionId: 'idle' }), null)
})

test('action checkpoint preserves failure evidence but never reuses failed output', () => {
  const dataDir = makeDataDir()
  const runId = 'run-checkpoint-failure'
  writeActionCheckpoint({
    dataDir,
    runId,
    result: {
      actionId: 'waving',
      ok: false,
      outputCount: 0,
      failureConditions: ['identity-descriptor-distance-high'],
      generationStages: [{ actionId: 'waving', stage: 'action-start-keyframe', ok: false }],
      keyframes: [],
      error: 'identity drift'
    }
  })

  const stored = readActionCheckpoints({ dataDir, runId })
  assert.deepEqual(stored.actions.waving.failureConditions, ['identity-descriptor-distance-high'])
  assert.equal(resolveReusableActionResult({ dataDir, runId, actionId: 'waving' }), null)
})

test('action checkpoint drops unsafe or oversized Provider request ids', () => {
  const dataDir = makeDataDir()
  const runId = 'run-checkpoint-request-ids'
  writeActionCheckpoint({
    dataDir,
    runId,
    result: {
      actionId: 'idle',
      ok: false,
      outputCount: 0,
      requestIds: ['provider-request-1', '/tmp/provider.log', 'x'.repeat(129), 'provider-request-1']
    }
  })
  assert.deepEqual(readActionCheckpoints({ dataDir, runId }).actions.idle.requestIds, ['provider-request-1'])
})

test('action checkpoint rejects frame paths outside the Creator Studio data directory', () => {
  const dataDir = makeDataDir()
  const outsideDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-action-checkpoint-outside-'))
  const outsidePath = path.join(outsideDir, '01.png')
  fs.writeFileSync(outsidePath, 'outside')

  assert.throws(() => writeActionCheckpoint({
    dataDir,
    runId: 'run-checkpoint-escape',
    result: {
      actionId: 'idle',
      ok: true,
      row: {
        actionId: 'idle',
        quality: 'row-real',
        frames: [{ index: 0, path: outsidePath }]
      }
    }
  }), /data directory/i)
})

test('action checkpoint reuse requires matching plan, canonical, profile, processor, and quality hashes', () => {
  const dataDir = makeDataDir()
  const runId = 'run-checkpoint-bindings'
  const result = { ...createSuccessfulResult({ dataDir, runId }), bindings: HASH_BINDINGS }
  writeActionCheckpoint({ dataDir, runId, result })

  assert.ok(resolveReusableActionResult({ dataDir, runId, actionId: 'idle', ...HASH_BINDINGS }))
  for (const [key, value] of Object.entries(HASH_BINDINGS)) {
    const mismatch = typeof value === 'number' ? value + 1 : 'f'.repeat(64)
    assert.equal(resolveReusableActionResult({ dataDir, runId, actionId: 'idle', ...HASH_BINDINGS, [key]: mismatch }), null, key)
  }
  assert.equal(resolveReusableActionResult({ dataDir, runId, actionId: 'idle' }), null)
})

test('quality-first checkpoint reuse rejects records without complete binding metadata', () => {
  const dataDir = makeDataDir()
  const runId = 'run-checkpoint-unbound'
  writeActionCheckpoint({ dataDir, runId, result: createSuccessfulResult({ dataDir, runId }) })
  assert.equal(resolveReusableActionResult({ dataDir, runId, actionId: 'idle', requireBindings: true }), null)
})
