const path = require('path')
const { runCommand } = require('../lib/command-io')
const { callBridge } = require('../lib/bridge-client')
const { assertRunFullPetQaPassed } = require('../lib/full-pet-qa')
const { getExpectedInstalledPackageHash, readRun, resolveRunId, updateRunStatus } = require('../lib/run-store')
const { prepareVideoPlayback } = require('../lib/prepare-video-playback')

const inspectOutput = async ({ outputDir }) => {
  const dataRelativePath = path.relative(process.env.OPENPET_DATA_DIR, outputDir).replace(/\\/g, '/')
  return callBridge('/creator/pet-pack/inspect-output', { dataRelativePath })
}

runCommand(async (context) => {
  const runId = resolveRunId({
    dataDir: process.env.OPENPET_DATA_DIR,
    runId: context.payload?.runId,
    statuses: ['approved', 'imported'],
    description: 'approved pet bundle',
    filter: (run) => Boolean(run.artifacts?.outputDir)
  })
  const current = readRun({ dataDir: process.env.OPENPET_DATA_DIR, runId })
  if (!['approved', 'imported'].includes(current.status)) throw new Error(`Run must be approved before import: ${current.status}`)
  let outputDir = current.artifacts?.outputDir
  if (!outputDir) throw new Error('Run has no output directory')
  assertRunFullPetQaPassed({
    dataDir: process.env.OPENPET_DATA_DIR,
    run: current,
    operation: 'import'
  })
  const native = await prepareVideoPlayback({ dataDir: process.env.OPENPET_DATA_DIR, run: current, playbackFormat: context.payload?.playbackFormat })
  if (native) outputDir = native.packageDir
  const inspection = await inspectOutput({ outputDir })
  if (!inspection.inspection?.valid) throw new Error((inspection.inspection?.errors || []).join('; ') || 'Pet pack inspection failed')
  const expectedInstalledPackageHash = getExpectedInstalledPackageHash(current, inspection.inspection.pack)
  if (inspection.inspection.pack?.conflict?.installed && !expectedInstalledPackageHash) {
    throw Object.assign(new Error(`Pet pack is already installed; no pack was replaced`), { code: 'pet_pack_import_conflict' })
  }
  const imported = await callBridge('/creator/pet-pack/import-output', {
    selectionId: inspection.inspection.selectionId,
    expectedInstalledPackageHash,
    activate: context.payload?.activate === true
  })
  const run = updateRunStatus({
    dataDir: process.env.OPENPET_DATA_DIR,
    runId,
    status: 'imported',
    patch: {
      importStatus: 'imported',
      importedPackId: imported.imported?.pack?.id || '',
      importedPackageHash: imported.imported?.pack?.packageHash || '',
      activatedPackId: imported.activated?.activePackId || '',
      currentStep: 'imported'
    }
  })
  return { message: `Imported run ${runId}`, run, imported }
})
