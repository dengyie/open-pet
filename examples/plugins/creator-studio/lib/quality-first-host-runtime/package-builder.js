// Runtime operation with an explicit dependency context.
const createFinalizePackage = dependencies => {
  const { PROVIDER_BACKEND, buildRealAtlasFromGeneratedImage, createCreatorStudioMetadata, crypto, dataDir, evaluateQualityFirstFinalPackage, exportCanonicalRigEvidence, fs, getOfficialFullPetRow, path, plan, processorVersionForAction, qualityProfile, reprocessCheckpoint, resolvePackageActionRows, run, settings, sha256, sha256File, sourceReference, useVideoActionPipeline, writeActionCheckpoints, writeZip } = dependencies
  return async ({ canonical, profile, actionResults = {}, finalPackageActionId, finalVisualConfirmation }) => {
    const stagedCheckpoints = new Map()
    const officialRows = await resolvePackageActionRows({ dataDir, runId: run.runId, plan, canonical, profile,
      actionResults, qualityProfileHash: qualityProfile.hash, processorVersionForAction,
      reprocessCheckpoint: useVideoActionPipeline ? undefined : reprocessCheckpoint, stagedCheckpoints })
    if (!officialRows.some((row) => row.actionId === 'idle')) return null
    const atlasGenerationResult = {
      outputs: [{ dataRelativePath: canonical.relativePath }]
    }
    const packageAttemptId = crypto.randomUUID()
    const outputDir = path.join(dataDir, `runs/${run.runId}/quality-first/package/${packageAttemptId}`)
    const qaDir = path.join(dataDir, `runs/${run.runId}/quality-first/qa/${packageAttemptId}`)
    const packaged = await buildRealAtlasFromGeneratedImage({
      dataDir,
      generationResult: atlasGenerationResult,
      outputDir,
      qaDir,
      officialRows,
      qualityProfile
    })
    let visualEvaluation
    try {
      visualEvaluation = await evaluateQualityFirstFinalPackage({
        finalPackageActionId,
        generationKind: useVideoActionPipeline ? 'video' : 'image',
        dataDir,
        runId: run.runId,
        sourcePath: sourceReference.path,
        canonicalPath: path.join(dataDir, canonical.relativePath),
        spritesheetPath: packaged.spritesheetPath,
        atlasQaPath: packaged.atlasQaPath,
        actions: plan.actions,
        officialRows,
        finalVisualConfirmation: stagedCheckpoints.size ? undefined : finalVisualConfirmation
      })
    } catch (error) {
      if (stagedCheckpoints.size && error?.code === 'final_package_visual_gate_failed') {
        error.reprocessedActionIds = [...stagedCheckpoints.keys()]
      }
      throw error
    }
    const generatedImage = {
      ok: true,
      backend: PROVIDER_BACKEND,
      provider: String(settings.provider || 'openai-compatible'),
      model: String(canonical.model || settings.model || ''),
      generatedAt: new Date().toISOString(),
      conditioning: {
        mode: 'image-edit',
        endpoint: '/images/edits',
        referenceImageCount: 1,
        requestedOutputCount: 1
      },
      outputs: [{
        dataRelativePath: canonical.relativePath,
        mimeType: 'image/png',
        sha256: canonical.sha256
      }]
    }
    const creatorStudio = createCreatorStudioMetadata(run)
    const actionGeneration = Object.fromEntries(officialRows.map(row => [row.actionId, { quality: row.quality }]))
    for (const row of officialRows.filter(row => row.quality === 'approved-rig')) {
      const audit = await exportCanonicalRigEvidence({ dataDir, outputDir: path.join(outputDir, 'generation-audit'), provenance: row.provenance, frames: row.frames, actionId: row.actionId, canonicalSha256: canonical.sha256 })
      actionGeneration[row.actionId] = { quality: row.quality, provenance: row.provenance, evidenceRoot: 'generation-audit', atlasRow: getOfficialFullPetRow(row.actionId).row, frames: audit.rowFrames }
    }
    const petJsonPath = path.join(outputDir, 'pet.json')
    fs.writeFileSync(petJsonPath, `${JSON.stringify({
      id: run.petId,
      displayName: run.input?.petName || run.petId,
      description: run.input?.prompt || `A generated pet named ${run.input?.petName || run.petId}.`,
      spritesheetPath: 'spritesheet.webp',
      requiredActionIds: packaged.basicActions?.requiredRealActionIds || ['idle'],
      availableActionIds: packaged.basicActions?.availableActionIds || ['idle'],
      omittedActionIds: packaged.basicActions?.omittedActionIds || [],
      actionAvailability: packaged.basicActions?.actionAvailability || {},
      actionGeneration,
      ...(creatorStudio ? { creatorStudio } : {}),
      generatedImage,
      imageGeneration: {
        backend: PROVIDER_BACKEND,
        provider: generatedImage.provider,
        model: generatedImage.model,
        generatedAt: generatedImage.generatedAt,
        pipeline: 'quality-first-v1'
      }
    }, null, 2)}\n`)
    const bundlePath = path.join(outputDir, `${run.petId}.codex-pet.zip`)
    writeZip(outputDir, bundlePath)
    const result = {
      spritesheetRelativePath: path.relative(dataDir, packaged.spritesheetPath).replace(/\\/g, '/'),
      atlasQaRelativePath: path.relative(dataDir, packaged.atlasQaPath).replace(/\\/g, '/'),
      sourceQaRelativePath: path.relative(dataDir, packaged.sourceQaPath).replace(/\\/g, '/'),
      petJsonRelativePath: path.relative(dataDir, petJsonPath).replace(/\\/g, '/'),
      bundleRelativePath: path.relative(dataDir, bundlePath).replace(/\\/g, '/'),
      basicActions: packaged.basicActions,
      spritesheetSha256: sha256File(packaged.spritesheetPath),
      bundleSha256: sha256(bundlePath),
      visualEvaluation,
      artifacts: {
        outputDir,
        petJson: petJsonPath,
        spritesheet: packaged.spritesheetPath,
        bundle: bundlePath,
        qa: packaged.atlasQaPath,
        sourceImageQa: packaged.sourceQaPath,
        generatedImage
      }
    }
    if (stagedCheckpoints.size) writeActionCheckpoints({ dataDir, runId: run.runId, results: [...stagedCheckpoints.values()] })
    return result
  }
}

module.exports = { createFinalizePackage }
