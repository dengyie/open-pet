const { readActionCheckpoints, resolveReusableActionResult } = require('./full-pet-action-checkpoints')
const { validateCanonicalRigRow } = require('./canonical-support-rig')

const invalidCheckpoint = actionId => Object.assign(new Error(`Accepted action checkpoint is invalid or stale: ${actionId}`), {
  code: 'action_checkpoint_invalid', actionId, retryable: false
})

// Packaging is another trust boundary: an old `ok` flag cannot replace fresh
// binding and byte validation, even if the action was reused earlier this run.
const resolvePackageActionRows = async ({ dataDir, runId, plan, canonical, profile, actionResults = {}, qualityProfileHash, processorVersionForAction, reprocessCheckpoint, stagedCheckpoints = new Map() }) => {
  const resolved = new Map()
  const resolveRow = async (actionId) => {
    if (resolved.has(actionId)) return resolved.get(actionId)
    // Left locomotion is a derived official row, not a separate planned job.
    const action = plan.actions.find(entry => entry.actionId === (actionId === 'running-left' ? 'running-right' : actionId))
    if (!action) throw invalidCheckpoint(actionId)
    const bindings = {
      dataDir, runId, actionId, planHash: plan.hash, canonicalHash: canonical.sha256,
      profileHash: String(profile?.hash || ''),
      processorVersion: processorVersionForAction(actionId), qualityProfileHash, requireBindings: true
    }
    const assertRow = (checkpoint) => {
      const frames = checkpoint?.row?.frames
      if (!frames?.length || frames.length !== action.frameCount ||
        checkpoint.row.actionId !== actionId || !['row-real', 'approved-rig', 'video-direct-use', ...(actionId === 'running-left' ? ['approved-mirror'] : [])].includes(checkpoint.row.quality) ||
        frames.some((frame, index) => frame.frameIndex !== index)) throw invalidCheckpoint(actionId)
    }
    let checkpoint = resolveReusableActionResult(bindings)
    if (!checkpoint) {
      const oldVersion = readActionCheckpoints({ dataDir, runId }).actions?.[actionId]?.bindings?.processorVersion
      if (Number.isInteger(oldVersion) && oldVersion > 0 && oldVersion < bindings.processorVersion) {
        const retained = resolveReusableActionResult({ ...bindings, processorVersion: oldVersion })
        assertRow(retained)
        if (retained.row.quality === 'approved-rig') {
          checkpoint = retained
        } else if (reprocessCheckpoint && ['row-real', 'approved-mirror'].includes(retained.row.quality)) {
          const source = retained.row.quality === 'approved-mirror' && actionResults['running-right']?.ok === true
            ? await resolveRow('running-right') : null
          checkpoint = await reprocessCheckpoint({ actionId, retained, source, canonical, profile, result: actionResults[actionId] })
          if (checkpoint) stagedCheckpoints.set(actionId, checkpoint)
        }
      }
    }
    assertRow(checkpoint)
    if (checkpoint.row.quality === 'approved-rig') {
      await validateCanonicalRigRow({ dataDir, provenance: checkpoint.row.provenance, frames: checkpoint.row.frames, actionId, canonicalSha256: canonical.sha256 })
    }
    resolved.set(actionId, checkpoint)
    return checkpoint
  }
  const rows = []
  for (const [actionId, result] of Object.entries(actionResults)) {
    if (result?.ok !== true) continue
    const checkpoint = await resolveRow(actionId)
    const frames = checkpoint.row.frames
    rows.push({ actionId, quality: checkpoint.row.quality,
      ...(checkpoint.row.reviewArtifacts ? { reviewArtifacts: checkpoint.row.reviewArtifacts } : {}),
      ...(checkpoint.row.provenance ? { provenance: checkpoint.row.provenance } : {}),
      sourceRelativePath: frames[0].relativePath,
      frames: frames.map(frame => ({ path: frame.path, index: frame.frameIndex, durationMs: frame.durationMs }))
    })
  }
  return rows
}

module.exports = { resolvePackageActionRows }
