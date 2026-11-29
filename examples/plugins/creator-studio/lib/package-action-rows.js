const { resolveReusableActionResult } = require('./full-pet-action-checkpoints')
const { validateCanonicalRigRow } = require('./canonical-support-rig')

const invalidCheckpoint = actionId => Object.assign(new Error(`Accepted action checkpoint is invalid or stale: ${actionId}`), {
  code: 'action_checkpoint_invalid', actionId, retryable: false
})

// Packaging is another trust boundary: an old `ok` flag cannot replace fresh
// binding and byte validation, even if the action was reused earlier this run.
const resolvePackageActionRows = async ({ dataDir, runId, plan, canonical, profile, actionResults = {}, qualityProfileHash, processorVersionForAction }) => {
  const rows = []
  for (const [actionId, result] of Object.entries(actionResults)) {
    if (result?.ok !== true) continue
    // Left locomotion is a derived official row, not a separate planned job.
    const action = plan.actions.find(entry => entry.actionId === (actionId === 'running-left' ? 'running-right' : actionId))
    if (!action) throw invalidCheckpoint(actionId)
    const checkpoint = resolveReusableActionResult({
      dataDir, runId, actionId, planHash: plan.hash, canonicalHash: canonical.sha256,
      profileHash: String(profile?.hash || ''),
      processorVersion: processorVersionForAction(actionId), qualityProfileHash, requireBindings: true
    })
    const frames = checkpoint?.row?.frames
    if (!frames?.length || frames.length !== action.frameCount ||
      checkpoint.row.actionId !== actionId || !['row-real', 'approved-rig', 'video-direct-use', ...(actionId === 'running-left' ? ['approved-mirror'] : [])].includes(checkpoint.row.quality) ||
      frames.some((frame, index) => frame.frameIndex !== index)) throw invalidCheckpoint(actionId)
    if (checkpoint.row.quality === 'approved-rig') {
      await validateCanonicalRigRow({ dataDir, provenance: checkpoint.row.provenance, frames, actionId, canonicalSha256: canonical.sha256 })
    }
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
