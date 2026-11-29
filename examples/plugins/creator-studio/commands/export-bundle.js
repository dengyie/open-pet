const fs = require('fs')
const path = require('path')
const crypto = require('crypto')
const { runCommand } = require('../lib/command-io')
const { assertRunFullPetQaPassed } = require('../lib/full-pet-qa')
const { readRun, resolveRunId } = require('../lib/run-store')
const { prepareVideoPlayback } = require('../lib/prepare-video-playback')

runCommand(async (context) => {
  const runId = resolveRunId({
    dataDir: process.env.OPENPET_DATA_DIR,
    runId: context.payload?.runId,
    statuses: ['approved', 'imported'],
    description: 'approved or imported pet bundle',
    filter: (run) => Boolean(run.artifacts?.bundle)
  })
  const run = readRun({ dataDir: process.env.OPENPET_DATA_DIR, runId })
  // resolveRunId filters inferred runs only. Explicit IDs must pass the same
  // approval boundary before any retained bundle can become a deliverable.
  if (!['approved', 'imported'].includes(run.status)) {
    throw new Error(`Run must be approved or imported before export: ${run.status}`)
  }
  assertRunFullPetQaPassed({ dataDir: process.env.OPENPET_DATA_DIR, run, operation: 'export' })
  const bundlePath = run.artifacts?.bundle
  if (!bundlePath || !fs.existsSync(bundlePath)) throw new Error('Run has no export bundle')
  const root = path.resolve(process.env.OPENPET_DATA_DIR)
  const runDir = path.join(root, 'runs', runId)
  const relative = path.relative(runDir, path.resolve(bundlePath))
  const realRoot = fs.realpathSync.native(root)
  const realRun = fs.realpathSync.native(runDir)
  const realBundle = fs.realpathSync.native(bundlePath)
  const realRelative = path.relative(realRun, realBundle)
  if (!relative || relative.startsWith(`..${path.sep}`) || relative === '..' || path.isAbsolute(relative) ||
    realRun !== path.join(realRoot, 'runs', runId) ||
    !realRelative || realRelative.startsWith(`..${path.sep}`) || realRelative === '..' || path.isAbsolute(realRelative) ||
    !fs.lstatSync(bundlePath).isFile()) {
    throw new Error('Export bundle must be a regular file owned by this run')
  }
  const bytes = fs.readFileSync(bundlePath)
  const sha256 = crypto.createHash('sha256').update(bytes).digest('hex')
  const expectedHash = run.qualityFirst?.package?.bundleSha256
  if (expectedHash !== undefined && (typeof expectedHash !== 'string' || !/^[a-f0-9]{64}$/i.test(expectedHash) || sha256 !== expectedHash.toLowerCase())) {
    throw new Error('Export bundle hash must match its published package')
  }
  const native = await prepareVideoPlayback({ dataDir: root, run, playbackFormat: context.payload?.playbackFormat })
  if (native) {
    return {
      message: `Native video export ready for ${runId}`,
      playbackFormat: 'openpet-video-native-v1',
      bundle: { path: native.bundlePath, sha256: native.sha256, byteSize: native.byteSize },
      actions: native.actions
    }
  }
  return {
    message: `Export bundle ready for ${runId}`,
    playbackFormat: 'codex-atlas-v1',
    bundle: {
      path: bundlePath,
      sha256,
      byteSize: bytes.length
    }
  }
})
