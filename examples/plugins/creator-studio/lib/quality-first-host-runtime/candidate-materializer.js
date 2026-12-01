// Runtime operation with an explicit dependency context.
const createMaterializeActionCandidate = dependencies => {
  const { analyzeSpriteCandidate, createSafeRelativePath, dataDir, fs, isHashBoundScaleProfile, path, plan, processSpriteSheet, processorVersionForAction, restoreCanonicalRigCandidate, run, sha256File, sourceReference } = dependencies
  return async ({ actionId, candidate, profile, canonical, outputDir: stagingDir }) => {
    const action = plan.actions.find((entry) => entry.actionId === actionId)
    if (!action) {
      const error = new Error(`Unknown retained action candidate scope: ${actionId}`)
      error.code = 'candidate_binding_stale'
      throw error
    }
    if (actionId !== 'idle') {
      const expectedProfileHash = String(run?.qualityFirst?.scaleProfileHash || '')
      if (!isHashBoundScaleProfile(profile) || (expectedProfileHash && String(profile.hash) !== expectedProfileHash)) {
        const error = new Error('Retained action candidate scale profile binding is stale')
        error.code = 'candidate_binding_stale'
        throw error
      }
    }
    const rawArtifact = Array.isArray(candidate?.artifacts)
      ? candidate.artifacts.find((artifact) => artifact?.role === 'raw-sheet')
      : null
    const rawRelativePath = createSafeRelativePath(rawArtifact?.relativePath || candidate?.relativePath)
    if (!rawRelativePath || !rawRelativePath.startsWith(`runs/${run.runId}/`)) {
      const error = new Error('Retained action candidate raw asset path is unsafe')
      error.code = 'candidate_path_unsafe'
      throw error
    }
    const rawPath = path.resolve(dataDir, rawRelativePath)
    if (!fs.existsSync(rawPath) || !fs.statSync(rawPath).isFile()) {
      const error = new Error('Retained action candidate raw asset is missing')
      error.code = 'candidate_asset_missing'
      throw error
    }
    const rawHash = sha256File(rawPath)
    if (rawHash !== String(candidate?.sha256 || rawArtifact?.sha256 || '').toLowerCase()) {
      const error = new Error('Retained action candidate raw asset hash changed')
      error.code = 'candidate_hash_mismatch'
      throw error
    }
    const outputDir = stagingDir || path.join(dataDir, `runs/${run.runId}/candidates/${actionId}/${candidate.candidateId}/manual-processed`)
    const processingProfile = actionId === 'idle' ? {} : profile
    const retainedRig = candidate.provenance ? await restoreCanonicalRigCandidate({ dataDir, provenance: candidate.provenance, actionId, canonicalSha256: canonical?.sha256 }) : null
    const processed = retainedRig?.processed || await processSpriteSheet({
      inputPath: rawPath,
      outputDir,
      layout: action.layout,
      profile: processingProfile,
      actionPolicy: { ...action, actionId },
      referenceInput: sourceReference.path
    })
    const expectedFrameCount = Math.max(1, Number(action.frameCount) || Number(action.layout?.cellCount) || 0)
    const frames = Array.isArray(processed.frames) ? processed.frames : []
    if (frames.length !== expectedFrameCount || frames.some((frame) => !frame?.path || !fs.existsSync(frame.path))) {
      const error = new Error('Retained action candidate processed frame set is incomplete')
      error.code = 'action_candidate_frames_incomplete'
      throw error
    }
    const qa = analyzeSpriteCandidate({ actionId, rawMetrics: processed.metrics, profile: processingProfile, actionPolicy: action })
    const selectedCandidate = {
      ...candidate,
      rawPath,
      outputDir,
      processed,
      qa,
      technicalEligible: true,
      recommended: candidate.recommended === true,
      artifacts: [
        ...(retainedRig ? [{ role: 'rig-manifest', path: path.join(dataDir, candidate.provenance.manifest.relativePath), sha256: candidate.provenance.manifest.sha256 }] : []),
        { role: 'raw-sheet', path: rawPath, sha256: rawHash },
        { role: 'processed-sheet', path: processed.processedSheet.path, sha256: processed.processedSheet.sha256 },
        { role: 'contact-sheet', path: processed.contactSheet.path, sha256: processed.contactSheet.sha256 },
        { role: 'gif', path: processed.gif.path, sha256: processed.gif.sha256 }
      ]
    }
    return {
      ok: true,
      actionId,
      disposition: 'accepted-by-human',
      processorVersion: processorVersionForAction(actionId),
      selectedCandidateId: selectedCandidate.candidateId,
      selectedCandidate,
      selection: candidate.selection,
      warningCodes: Array.isArray(candidate.qualityWarningCodes) ? candidate.qualityWarningCodes : [],
      candidates: [selectedCandidate],
      diversityStatus: 'degraded',
      distinctCandidateCount: 1,
      evaluatedCandidateCount: 1
    }
  }
}

module.exports = { createMaterializeActionCandidate }
