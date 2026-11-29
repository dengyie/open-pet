const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const {
  GENERATION_COMMAND_TERMINATED_REASON,
  createRun,
  createGenerationLease,
  createGenerationLeaseHeartbeat,
  materializeBackendReferenceForRun,
  appendRunLog,
  readRunLogs,
  readRun,
  recoverStaleGeneratingRuns,
  resolveRunId,
  writeRun
} = require('../../examples/plugins/creator-studio/lib/run-store')
const { GENERATION_LEASE_HEARTBEAT_INTERVAL_MS } = require('../../examples/plugins/creator-studio/lib/full-pet-workflow-contract')

const makeDataDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-creator-run-store-'))

test('web-created Creator runs retain the Backend execution owner for later review commands', () => {
  const dataDir = makeDataDir()
  const run = createRun({
    dataDir,
    input: {
      petName: 'Backend Fox',
      backend: 'provider',
      creatorExecution: 'backend',
      generationTask: {
        mode: 'full-pet',
        pipeline: 'quality-first-v1',
        actions: [{ actionId: 'idle', name: 'Idle', motionPrompt: 'idle', frameCount: 1, transparentBackground: true }],
        questions: []
      }
    }
  })

  assert.equal(run.creatorExecution, 'backend')
  assert.equal(readRun({ dataDir, runId: run.runId }).creatorExecution, 'backend')
})

test('Backend Creator materializes the incoming reference into the run and removes the temporary copy', () => {
  const dataDir = makeDataDir()
  const incomingRelativePath = 'incoming/web-123e4567-e89b-12d3-a456-426614174000.png'
  const incoming = path.join(dataDir, incomingRelativePath)
  fs.mkdirSync(path.dirname(incoming), { recursive: true })
  const bytes = Buffer.from('backend-reference')
  fs.writeFileSync(incoming, bytes)
  const contentHash = require('crypto').createHash('sha256').update(bytes).digest('hex')
  const run = createRun({
    dataDir,
    input: {
      petName: 'Backend Fox',
      backend: 'provider',
      creatorExecution: 'backend',
      referenceImage: { relativePath: incomingRelativePath, fileName: 'fox.png', contentHash }
    }
  })
  const materialized = materializeBackendReferenceForRun({ dataDir, run })
  assert.equal(fs.existsSync(incoming), false)
  assert.equal(materialized.input.referenceImage.relativePath, `runs/${run.runId}/inputs/references/reference.png`)
  assert.equal(fs.existsSync(path.join(dataDir, materialized.input.referenceImage.relativePath)), true)
  assert.equal(fs.existsSync(path.join(dataDir, materialized.input.referenceImage.metadataRelativePath)), true)
})

test('stale generating run recovery preserves evidence and enables retries', () => {
  const dataDir = makeDataDir()
  const run = createRun({
    dataDir,
    input: {
      petName: 'Lease Cat',
      backend: 'provider',
      generationTask: {
        mode: 'full-pet',
        actions: [{ actionId: 'idle', name: 'Idle', motionPrompt: 'idle', frameCount: 1, transparentBackground: true }],
        questions: []
      }
    },
    now: () => '2026-07-15T00:00:00.000Z'
  })
  const checkpointPath = path.join(dataDir, 'runs', run.runId, 'full-pet-action-checkpoints.json')
  fs.writeFileSync(checkpointPath, JSON.stringify({ checkpoints: [{ actionId: 'idle', evidence: 'kept' }] }))
  writeRun({
    dataDir,
    run: {
      ...readRun({ dataDir, runId: run.runId }),
      status: 'generating',
      updatedAt: '2026-07-15T00:00:00.000Z',
      generationLease: {
        commandId: 'run-step',
        startedAt: '2026-07-15T00:00:00.000Z',
        heartbeatAt: '2026-07-15T00:00:00.000Z'
      },
      artifacts: { generatedImage: { outputs: [{ dataRelativePath: 'runs/kept.png' }] } },
      qualityFirst: { phase: 'generating-actions', canonicalCandidates: [{ candidateId: 'kept-candidate' }] }
    }
  })

  const recovered = recoverStaleGeneratingRuns({
    dataDir,
    now: () => '2026-07-15T00:06:00.000Z'
  })
  const recoveredRun = readRun({ dataDir, runId: run.runId })

  assert.deepEqual(recovered, [run.runId])
  assert.equal(recoveredRun.status, 'failed')
  assert.equal(recoveredRun.error, GENERATION_COMMAND_TERMINATED_REASON)
  assert.equal(recoveredRun.backendStatus.message, GENERATION_COMMAND_TERMINATED_REASON)
  assert.deepEqual(recoveredRun.artifacts.generatedImage.outputs, [{ dataRelativePath: 'runs/kept.png' }])
  assert.deepEqual(recoveredRun.qualityFirst.canonicalCandidates, [{ candidateId: 'kept-candidate' }])
  assert.equal(JSON.parse(fs.readFileSync(checkpointPath, 'utf-8')).checkpoints[0].evidence, 'kept')
  assert.equal(resolveRunId({ dataDir, runId: run.runId, statuses: ['failed'] }), run.runId)
})

test('fresh generation leases are not recovered while their command is active', () => {
  const dataDir = makeDataDir()
  const run = createRun({
    dataDir,
    input: { petName: 'Active Lease Cat', backend: 'provider' },
    now: () => '2026-07-15T00:00:00.000Z'
  })
  writeRun({
    dataDir,
    run: {
      ...readRun({ dataDir, runId: run.runId }),
      status: 'generating',
      generationLease: {
        commandId: 'run-step',
        startedAt: '2026-07-15T00:00:00.000Z',
        heartbeatAt: '2026-07-15T00:05:30.000Z'
      }
    }
  })

  assert.deepEqual(recoverStaleGeneratingRuns({
    dataDir,
    now: () => '2026-07-15T00:06:00.000Z'
  }), [])
  assert.equal(readRun({ dataDir, runId: run.runId }).status, 'generating')
})

test('run journal preserves valid events and reports malformed JSONL lines', () => {
  const dataDir = makeDataDir()
  const run = createRun({ dataDir, input: { petName: 'Journal Cat' } })
  appendRunLog({ dataDir, runId: run.runId, event: 'quality-first.action.started', data: { actionId: 'waving' } })
  fs.appendFileSync(path.join(dataDir, 'runs', run.runId, 'logs', 'events.jsonl'), '{"truncated":')

  const logs = readRunLogs({ dataDir, runId: run.runId })

  assert.equal(logs[0].event, 'quality-first.action.started')
  assert.equal(logs.at(-1).event, 'run.log-corrupt-line')
  assert.equal(logs.at(-1).data.lineNumber, 2)
  assert.equal(JSON.stringify(logs).includes('{"truncated"'), false)
})

test('saving progress from an older snapshot cannot expire the active generation lease', () => {
  const dataDir = makeDataDir()
  const startedAt = '2026-07-15T00:00:00.000Z'
  const run = createRun({ dataDir, now: () => startedAt })
  const generating = writeRun({ dataDir, run: {
    ...run, status: 'generating',
    generationLease: createGenerationLease({ commandId: 'run-step', startedAt, leaseId: 'active' })
  } })
  writeRun({ dataDir, run: {
    ...generating,
    generationLease: { ...generating.generationLease, heartbeatAt: '2026-07-15T00:05:30.000Z' }
  } })

  const progress = writeRun({ dataDir, run: {
    ...generating, currentStep: 'waving', qualityFirst: { actionResults: { idle: { ok: true } } }
  } })
  assert.equal(progress.generationLease.heartbeatAt, '2026-07-15T00:05:30.000Z')
  assert.deepEqual(recoverStaleGeneratingRuns({ dataDir, now: () => '2026-07-15T00:06:00.000Z' }), [])
  const stored = readRun({ dataDir, runId: run.runId })
  assert.equal(stored.status, 'generating')
  assert.equal(stored.currentStep, 'waving')
  assert.equal(stored.qualityFirst.actionResults.idle.ok, true)

  const replacement = writeRun({ dataDir, run: {
    ...stored, generationLease: createGenerationLease({ startedAt, leaseId: 'replacement' })
  } })
  assert.equal(replacement.generationLease.heartbeatAt, startedAt)
  writeRun({ dataDir, run: { ...replacement, status: 'ready_for_review', generationLease: undefined } })
  assert.equal(readRun({ dataDir, runId: run.runId }).generationLease, undefined)
})

test('heartbeat survives a transient storage failure and renews on the next tick', (t) => {
  const dataDir = makeDataDir()
  const startedAt = '2026-07-15T00:00:00.000Z'
  const renewedAt = '2026-07-15T00:00:30.000Z'
  const run = createRun({ dataDir, now: () => startedAt })
  writeRun({ dataDir, run: { ...run, status: 'generating', generationLease: createGenerationLease({ startedAt, leaseId: 'active' }) } })
  t.mock.timers.enable({ apis: ['setInterval'] })
  const stop = createGenerationLeaseHeartbeat({ dataDir, runId: run.runId, leaseId: 'active', now: () => renewedAt })
  t.after(stop)
  const rename = fs.renameSync
  const fault = t.mock.method(fs, 'renameSync', () => { throw Object.assign(new Error('disk full'), { code: 'ENOSPC' }) })
  assert.doesNotThrow(() => t.mock.timers.tick(GENERATION_LEASE_HEARTBEAT_INTERVAL_MS))
  assert.equal(readRun({ dataDir, runId: run.runId }).generationLease.heartbeatAt, startedAt)
  assert.equal(readRunLogs({ dataDir, runId: run.runId }).at(-1).event, 'generate.heartbeat-failed')
  fault.mock.mockImplementation(rename)
  t.mock.timers.tick(GENERATION_LEASE_HEARTBEAT_INTERVAL_MS)
  assert.equal(readRun({ dataDir, runId: run.runId }).generationLease.heartbeatAt, renewedAt)
  stop()
  const writes = t.mock.method(fs, 'renameSync')
  t.mock.timers.tick(GENERATION_LEASE_HEARTBEAT_INTERVAL_MS)
  assert.equal(writes.mock.callCount(), 0)
})

test('heartbeat bounds diagnostics when both renewal and the journal are unavailable', (t) => {
  const dataDir = makeDataDir()
  const startedAt = '2026-07-15T00:00:00.000Z'
  const run = createRun({ dataDir, now: () => startedAt })
  writeRun({ dataDir, run: { ...run, status: 'generating', generationLease: createGenerationLease({ startedAt, leaseId: 'active' }) } })
  t.mock.timers.enable({ apis: ['setInterval'] })
  const stop = createGenerationLeaseHeartbeat({ dataDir, runId: run.runId, leaseId: 'active' })
  t.after(stop)
  const warnings = t.mock.method(console, 'warn', () => {})
  const unavailable = () => { throw Object.assign(new Error('private path must not appear in diagnostics'), { code: 'EIO' }) }
  const rename = t.mock.method(fs, 'renameSync', unavailable)
  t.mock.method(fs, 'appendFileSync', unavailable)
  assert.doesNotThrow(() => t.mock.timers.tick(3 * GENERATION_LEASE_HEARTBEAT_INTERVAL_MS))
  assert.equal(warnings.mock.callCount(), 1)
  assert.equal(warnings.mock.calls[0].arguments[0], 'Creator Studio generation heartbeat failed: EIO')
  assert.equal(readRun({ dataDir, runId: run.runId }).generationLease.heartbeatAt, startedAt)
  rename.mock.restore()
  t.mock.timers.tick(GENERATION_LEASE_HEARTBEAT_INTERVAL_MS)
  const renewed = readRun({ dataDir, runId: run.runId })
  assert.notEqual(renewed.generationLease.heartbeatAt, startedAt)
  // An independent later failure is observable again after recovery.
  t.mock.method(fs, 'renameSync', unavailable)
  assert.doesNotThrow(() => t.mock.timers.tick(GENERATION_LEASE_HEARTBEAT_INTERVAL_MS))
  assert.equal(warnings.mock.callCount(), 2)
})

test('an old heartbeat cannot renew a replacement lease or a completed run', (t) => {
  const dataDir = makeDataDir()
  const startedAt = '2026-07-15T00:00:00.000Z'
  const run = createRun({ dataDir, now: () => startedAt })
  const active = writeRun({ dataDir, run: { ...run, status: 'generating', generationLease: createGenerationLease({ startedAt, leaseId: 'active' }) } })
  t.mock.timers.enable({ apis: ['setInterval'] })
  const stop = createGenerationLeaseHeartbeat({ dataDir, runId: run.runId, leaseId: 'active' })
  t.after(stop)
  writeRun({ dataDir, run: { ...active, generationLease: createGenerationLease({ startedAt, leaseId: 'replacement' }) } })
  t.mock.timers.tick(GENERATION_LEASE_HEARTBEAT_INTERVAL_MS)
  assert.equal(readRun({ dataDir, runId: run.runId }).generationLease.heartbeatAt, startedAt)
  writeRun({ dataDir, run: { ...active, status: 'ready_for_review', generationLease: undefined } })
  t.mock.timers.tick(GENERATION_LEASE_HEARTBEAT_INTERVAL_MS)
  const completed = readRun({ dataDir, runId: run.runId })
  assert.equal(completed.status, 'ready_for_review')
  assert.equal(completed.generationLease, undefined)
})
