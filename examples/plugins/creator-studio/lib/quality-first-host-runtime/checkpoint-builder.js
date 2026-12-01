// Runtime operation with an explicit dependency context.
const createPrepareActionCheckpoint = dependencies => {
  const { crypto, dataDir, fs, getOfficialFullPetRow, path, plan, processorVersionForAction, qualityProfile, run, sharp, validateCanonicalRigRow } = dependencies
  return async ({ actionId, result, canonical, profile }) => {
    const actionPolicy = plan.actions.find((entry) => entry.actionId === actionId)
    const officialRow = getOfficialFullPetRow(actionId)
    const selected = result?.selectedCandidate
    const candidateEvidence = [selected, ...(Array.isArray(result?.candidates) ? result.candidates : [])].filter((candidate) => candidate && typeof candidate === 'object')
    const requestIds = [...new Set(candidateEvidence.flatMap((candidate) => [
      candidate.requestId,
      ...(Array.isArray(candidate.modelAttempts) ? candidate.modelAttempts.map((attempt) => attempt?.requestId) : [])
    ]).map(String).filter((value) => value && value !== 'undefined'))].slice(0, 16)
    const modelAttempts = candidateEvidence.flatMap((candidate) => Array.isArray(candidate.modelAttempts) ? candidate.modelAttempts : []).slice(0, 16)
    const frames = Array.isArray(selected?.processed?.frames) ? selected.processed.frames : []
    const safeFrames = frames.filter((frame) => frame?.path && fs.existsSync(frame.path))
    if (result?.ok === true && (safeFrames.length === 0 || safeFrames.length !== frames.length)) {
      throw Object.assign(new Error('Accepted action checkpoint requires every selected frame'), {
        code: 'action_checkpoint_frames_incomplete'
      })
    }
    if (selected?.provenance) await validateCanonicalRigRow({ dataDir, provenance: selected.provenance, frames: safeFrames, actionId, canonicalSha256: canonical?.sha256 })
    // A checkpoint is published only after every frame is prepared. Never
    // overwrite a prior revision while a later decode/copy may still fail.
    const packageFrameDir = path.join(dataDir, `runs/${run.runId}/quality-first/frames/${actionId}/${crypto.randomUUID()}`)
    fs.mkdirSync(packageFrameDir, { recursive: true })
    const packagedFrames = []
    for (const [index, frame] of safeFrames.entries()) {
      const metadata = await sharp(frame.path).metadata()
      const packagedPath = path.join(packageFrameDir, `${String(index + 1).padStart(2, '0')}.png`)
      if (metadata.width === 192 && metadata.height === 208) {
        fs.copyFileSync(frame.path, packagedPath)
      } else {
        await sharp({ create: { width: 192, height: 208, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
          .composite([{ input: frame.path, left: 32, top: 40 }])
          .png()
          .toFile(packagedPath)
      }
      packagedFrames.push({
        path: packagedPath,
        index: Number.isInteger(frame.index) ? frame.index : index,
        durationMs: officialRow?.durations?.[index] || actionPolicy?.durations?.[index] || 120
      })
    }
    const checkpointResult = {
      actionId,
      ok: result?.ok === true && safeFrames.length > 0,
      selectedCandidateId: result?.selectedCandidateId || selected?.candidateId,
      outputCount: safeFrames.length,
      model: selected?.model || '',
      requestIds,
      ...(modelAttempts.length ? { modelAttempts } : {}),
      diversityStatus: result?.diversityStatus === 'degraded' ? 'degraded' : 'sufficient',
      warningConditions: Array.isArray(result?.warningCodes) ? result.warningCodes : [],
      distinctCandidateCount: Math.max(0, Number(result?.distinctCandidateCount) || 0),
      evaluatedCandidateCount: Math.max(0, Number(result?.evaluatedCandidateCount) || 0),
      generationStages: [{
        actionId,
        stage: 'action-candidate',
        ok: result?.ok === true,
        requestIds
      }],
      failureConditions: result?.ok === true ? [] : [String(result?.failureCode || 'action_quality_gate_failed')],
      error: result?.ok === true ? '' : String(result?.failureCode || 'action_quality_gate_failed'),
      bindings: {
        planHash: String(plan.hash || '').slice(0, 128),
        canonicalHash: String(canonical?.sha256 || '').slice(0, 128),
        profileHash: String(profile?.hash || '').slice(0, 128),
        processorVersion: processorVersionForAction(actionId),
        qualityProfileHash: String(qualityProfile?.hash || '').slice(0, 128)
      },
      row: packagedFrames.length > 0 ? {
        actionId,
        quality: selected?.gate?.policy === 'video-direct-use-v1' ? 'video-direct-use' : actionId === 'running-left' ? 'approved-mirror' : selected?.provenance?.kind === 'canonical-rig' ? 'approved-rig' : 'row-real',
        ...(actionId === 'waiting' ? { reviewArtifacts: (selected?.artifacts || [])
          .filter(artifact => artifact.role === 'video-execution-manifest')
          .map(artifact => ({ role: artifact.role, sha256: artifact.sha256,
            relativePath: artifact.relativePath || path.relative(dataDir, artifact.path || '').split(path.sep).join('/') })) } : {}),
        ...(selected?.provenance ? { provenance: selected.provenance } : {}),
        frames: packagedFrames.map((frame) => ({
          path: frame.path,
          frameIndex: frame.index,
          durationMs: frame.durationMs
        }))
      } : undefined
    }
    return checkpointResult
  }
}

module.exports = { createPrepareActionCheckpoint }
