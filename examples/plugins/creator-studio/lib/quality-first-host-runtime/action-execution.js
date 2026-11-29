// Runtime operation with an explicit dependency context.
const createRunAction = dependencies => {
  const { analyzeSpriteCandidate, archiveCandidateRevision, assertVideoDispatchesRecorded, assertVideoRuntimeFrames, attachVideoFailureEvidence, collectQualityFirstCandidateArtifacts, compileProviderImagePrompt, createActionCandidateRenderer, createActionReferenceBoard, createCharacterAnchorGrid, createJumpMotionReferenceBoard, createJumpPeakReferenceResolver, createQualityFirstActionCandidateTask, createSpriteImageDescriptors, createVideoCandidateArtifacts, createVideoStartReferenceResolver, createWorkMotionReferenceBoard, createWorkPeakReferenceResolver, crypto, dataDir, evaluateQualityFirstActionCandidate, fs, generateSelectedFullPetAction, generateWithModelFallback, isVideoTechnicalFailure, loadInterruptedVideoActionCandidates, loadReprocessableVideoActionCandidates, loadRetainedQualityFirstActionCandidates, nextVideoTaskRecovery, path, plan, processSpriteSheet, processorVersionForAction, qualityProfile, readPersistedScaleProfile, renderCanonicalSupportRig, resolveCompiledPromptConstraints, resolveCreatorProviderTimeout, resolveLocalVideoReview, resolveReusableActionResult, reviewPreparedActionPose, reviewPreparedPoseWithRepair, run, runVideoAction, settings, sha256File, sourceReference, useVideoActionPipeline, validateCanonicalRigRow, videoModel, videoProvider, writeCandidateRecord } = dependencies
  return async ({ actionId, canonical, profile, reasonDirectedRepair = false, forceNewVideoBatch = false, failureCodes = [], retainedCandidateId = '' }) => {
    const action = plan.actions.find((entry) => entry.actionId === actionId)
    if (!action) return { ok: false, actionId, disposition: 'omitted', failureCode: 'action_not_in_plan', candidates: [] }
    const actionProfile = profile || readPersistedScaleProfile()
    let reusable = reasonDirectedRepair || retainedCandidateId || forceNewVideoBatch ? null : resolveReusableActionResult({
      dataDir,
      runId: run.runId,
      actionId,
      planHash: plan.hash,
      canonicalHash: canonical?.sha256,
      profileHash: actionProfile?.hash,
      processorVersion: processorVersionForAction(actionId),
      qualityProfileHash: qualityProfile.hash,
      requireBindings: true
    })
    if (reusable?.row?.quality === 'approved-rig') {
      try {
        await validateCanonicalRigRow({ dataDir, provenance: reusable.row.provenance, frames: reusable.row.frames, actionId, canonicalSha256: canonical.sha256 })
      } catch (_) {
        reusable = null
      }
    }
    if (reusable) {
      const selectedCandidateId = reusable.selectedCandidateId || run.qualityFirst?.actionResults?.[actionId]?.selectedCandidateId || `checkpoint-${actionId}`
      const frames = reusable.row.frames.map((frame, index) => ({
        ...frame,
        index: Number.isInteger(frame.frameIndex) ? frame.frameIndex : (Number.isInteger(frame.index) ? frame.index : index),
        durationMs: Number(frame.durationMs) || 120
      }))
      return {
        ok: true,
        actionId,
        disposition: 'accepted',
        checkpointReused: true,
        processorVersion: processorVersionForAction(actionId),
        diversityStatus: reusable.diversityStatus || 'sufficient',
        warningCodes: Array.isArray(reusable.warningConditions) ? reusable.warningConditions : [],
        distinctCandidateCount: Math.max(0, Number(reusable.distinctCandidateCount) || 0),
        evaluatedCandidateCount: Math.max(0, Number(reusable.evaluatedCandidateCount) || 0),
        selectedCandidateId,
        selectedCandidate: {
          candidateId: selectedCandidateId,
          model: String(reusable.model || ''),
          ...(reusable.row.provenance ? { provenance: reusable.row.provenance } : {}),
          processed: { frames },
          qa: { ok: true, failures: [] },
          gate: { ok: true, outcome: 'pass', failures: [] }
        },
        candidates: []
      }
    }
    const videoRecoveryOptions = {
        dataDir, runId: run.runId, action, canonical, model: videoModel,
        matteReference: { relativePath: path.relative(dataDir, sourceReference.path).split(path.sep).join('/'), sha256: sha256File(sourceReference.path) },
        provider: videoProvider, characterClass: plan.character.assetClass,
        scaleProfile: actionProfile,
        bindings: { planHash: plan.hash, canonicalHash: canonical.sha256,
          profileHash: actionId === 'idle' ? '' : String(actionProfile?.hash || ''),
          processorVersion: processorVersionForAction(actionId), qualityProfileHash: qualityProfile.hash }
    }
    const generateVideoCandidate = async ({ candidateId, attemptKind, dispatchIndex, failureCodes, resumeExecutionRelativePath, localOnly = false }) => {
      const videoResult = await runVideoAction({
        dataDir,
        run,
        action,
        canonical,
        matteReference: videoRecoveryOptions.matteReference,
        model: videoModel,
        scaleProfile: actionProfile,
        attemptKind,
        failureCodes,
        dispatch: { candidateId, attemptKind, dispatchIndex, bindings: videoRecoveryOptions.bindings },
        ...(localOnly ? { bridge: async () => { throw Object.assign(new Error('Local video review cannot contact the generation provider'), { code: 'video_local_source_required', retryable: false }) } } : {}),
        ...(resumeExecutionRelativePath ? { resumeExecutionRelativePath } : { startFrame: await resolveStartReference() }),
        outputRelativeDir: resumeExecutionRelativePath
          ? `runs/${run.runId}/candidates/${actionId}/${candidateId}/recoveries/${crypto.randomUUID()}/video`
          : `runs/${run.runId}/candidates/${actionId}/${candidateId}/video`
      })
      try {
        const artifactOutputDir = path.join(dataDir, path.dirname(videoResult.executionEvidence.snapshot().promptRelativePath), 'processed')
        const processed = await createVideoCandidateArtifacts({
          processed: videoResult.processed,
          outputDir: artifactOutputDir,
          layout: action.layout,
          expectedFrameCount: action.frameCount,
          characterClass: plan.character.assetClass
        })
        const descriptors = await createSpriteImageDescriptors({ imagePath: processed.processedSheet.path })
        const rawVideoPath = path.resolve(dataDir, videoResult.rawVideo.relativePath)
        return {
          candidateId,
          strategyId: `video-${videoModel}`,
          rawPath: processed.rawSheet.path,
          rawVideoPath,
          promptRelativePath: videoResult.executionEvidence.snapshot().promptRelativePath,
          provider: videoProvider,
          model: videoModel,
          requestId: String(videoResult.rawVideo.taskId || ''),
          traceContext: { runId: run.runId, actionId, stage: 'action-video-candidate', candidateId },
          sha256: processed.rawSheet.sha256,
          descriptors,
          actionPolicy: { anchorPolicy: action.anchorPolicy },
          outputDir: artifactOutputDir,
          processed,
          videoReview: videoResult.visualReview,
          artifacts: [
            ...videoResult.executionEvidence.snapshot().artifacts,
            { role: 'raw-sheet', path: processed.rawSheet.path, sha256: processed.rawSheet.sha256 },
            { role: 'processed-sheet', path: processed.processedSheet.path, sha256: processed.processedSheet.sha256 },
            { role: 'contact-sheet', path: processed.contactSheet.path, sha256: processed.contactSheet.sha256 },
            { role: 'gif', path: processed.gif.path, sha256: processed.gif.sha256 }
          ]
        }
      } catch (error) {
        videoResult.executionEvidence.update({ state: 'failed', taskId: videoResult.rawVideo.taskId, failure: { stage: 'artifact', code: error?.code || 'video_artifact_processing_failed' } })
        throw attachVideoFailureEvidence(error, { taskId: videoResult.rawVideo.taskId, evidence: videoResult.executionEvidence })
      }
    }
    const persistVideoCandidate = async candidate => {
      const record = writeCandidateRecord({ dataDir, runId: run.runId, scope: `action-${actionId}`, candidate: {
        ...candidate, bindings: videoRecoveryOptions.bindings, artifacts: collectQualityFirstCandidateArtifacts({ dataDir, candidate })
      } })
      candidate.candidateRecordRelativePath = record.relativePath
    }
    let recoveredTask = false
    const recoveredVideoCandidates = []
    let localReviewCandidates = []
    if (retainedCandidateId) {
      if (!useVideoActionPipeline) throw Object.assign(new Error('Local video review requires the original configured video model'), { code: 'video_recovery_invalid' })
      const request = resolveLocalVideoReview({ ...videoRecoveryOptions, actionId, candidateId: retainedCandidateId })
      const candidate = { ...await generateVideoCandidate(request), evaluationState: 'pending', attemptKind: request.attemptKind, dispatchIndex: request.dispatchIndex }
      // Preserve the old verdict before publishing a policy-specific review.
      if (run.qualityFirst?.actionResults?.[actionId]?.ok !== true) {
        archiveCandidateRevision({ dataDir, runId: run.runId, scope: `action-${actionId}`, reason: 'local-video-review' })
      }
      await persistVideoCandidate(candidate)
      localReviewCandidates = [candidate]
    }
    if (useVideoActionPipeline && !retainedCandidateId) {
      for (let index = 0; index < 4; index++) {
        const recovery = nextVideoTaskRecovery({ ...videoRecoveryOptions, actionId })
        if (!recovery) break
        if (index === 3) throw Object.assign(new Error('Too many unresolved video dispatches'), { code: 'video_recovery_invalid', retryable: false })
        let candidate
        try {
          candidate = { ...await generateVideoCandidate(recovery), ...recovery, evaluationState: 'pending' }
        } catch (error) {
          if (error?.videoCandidateEvidence) {
            candidate = { ...recovery, strategyId: `video-${videoModel}`, model: videoModel, provider: videoProvider,
              requestId: error.taskId || recovery.taskId, technicalEligible: false, recommended: false,
              technicalFailureCodes: [error.code || 'video_recovery_failed'], failureCodes: [error.code || 'video_recovery_failed'],
              artifacts: error.videoCandidateEvidence.artifacts }
            await persistVideoCandidate(candidate)
          }
          throw error
        }
        await persistVideoCandidate(candidate)
        recoveredTask = true
        recoveredVideoCandidates.push(candidate)
      }
    } else if (!retainedCandidateId) assertVideoDispatchesRecorded({ dataDir, runId: run.runId, actionId })
    const reprocessedVideoCandidates = useVideoActionPipeline && !retainedCandidateId && !forceNewVideoBatch && !recoveredTask
      ? await loadReprocessableVideoActionCandidates(videoRecoveryOptions)
      : []
    const retainedVideoCandidates = localReviewCandidates.length ? localReviewCandidates
      : recoveredVideoCandidates.length ? recoveredVideoCandidates
      : forceNewVideoBatch ? []
        : reprocessedVideoCandidates.length ? reprocessedVideoCandidates
          : useVideoActionPipeline ? await loadInterruptedVideoActionCandidates(videoRecoveryOptions) : []
    // A fresh attempt reuses the pose, prompt and sheet paths. Preserve the
    // complete previous batch before any Provider call can overwrite them.
    // Diversity recovery deliberately resumes its retained paid batch instead.
    if (!retainedVideoCandidates.length && (reasonDirectedRepair || (!useVideoActionPipeline && run?.qualityFirst?.actionResults?.[actionId]?.failureCode !== 'action_candidate_diversity_insufficient'))) {
      archiveCandidateRevision({ dataDir, runId: run.runId, scope: `action-${actionId}`, reason: 'fresh-action-attempt' })
    }
    const canonicalPath = path.join(dataDir, canonical.relativePath)
    const reviewPreparedPose = !useVideoActionPipeline && ['running', 'jumping'].includes(actionId)
      ? input => reviewPreparedPoseWithRepair({ dataDir, run, canonical, actionId, ...input,
        review: reviewInput => reviewPreparedActionPose({ dataDir, run, canonical, actionId, ...reviewInput }) })
      : null
    const resolveStartReference = createVideoStartReferenceResolver({ dataDir, run, settings, action, canonical,
      defaultReference: async () => {
        const idle = resolveReusableActionResult({ dataDir, runId: run.runId, actionId: 'idle', planHash: plan.hash,
          canonicalHash: canonical?.sha256, profileHash: actionProfile?.hash, processorVersion: processorVersionForAction('idle'),
          qualityProfileHash: qualityProfile.hash, requireBindings: true })
        const frame = idle?.row?.frames?.[0]
        if (frame) return { relativePath: frame.relativePath, sha256: frame.sha256 }
        if (run.qualityFirst?.actionResults?.idle?.ok === true) {
          throw Object.assign(new Error('Default idle reference is unavailable; recover idle before generating another action'), {
            code: 'default_idle_reference_unavailable', retryable: false
          })
        }
        return canonical // Compatibility for legacy runs without a published idle.
      },
      prepareJump: !useVideoActionPipeline, prepareFocusedWork: !useVideoActionPipeline, videoDirectUse: useVideoActionPipeline, reviewPreparedPose })
    const resolveWorkPeakReference = !useVideoActionPipeline && actionId === 'running'
      ? createWorkPeakReferenceResolver({ dataDir, run, settings, action, canonical, resolveStart: resolveStartReference, reviewPreparedPose })
      : null
    const resolveJumpPeakReference = !useVideoActionPipeline && actionId === 'jumping'
      ? createJumpPeakReferenceResolver({ dataDir, run, settings, action, canonical, resolveStart: resolveStartReference, reviewPreparedPose })
      : null
    const generateRigCandidate = async ({ candidateId }) => {
      const needsPose = ['running-right', 'running', 'review'].includes(actionId) || (!useVideoActionPipeline && actionId === 'jumping')
      const poseReference = needsPose ? await resolveStartReference() : null
      const jumpPeakEvidence = !useVideoActionPipeline && actionId === 'jumping' && resolveJumpPeakReference
        ? await resolveJumpPeakReference()
        : null
      const peakReference = resolveWorkPeakReference ? await resolveWorkPeakReference() : jumpPeakEvidence
      const rig = await renderCanonicalSupportRig({
        dataDir, canonical, poseReference, ...(peakReference ? { peakReference } : {}), action, characterClass: plan.character.assetClass,
        profile: actionProfile,
        // Archives retain immutable rig evidence even when candidate ids restart
        // at one. Each render needs its own directory; never overwrite evidence.
        outputRelativeDir: `runs/${run.runId}/candidates/${actionId}/${candidateId}/rig/${crypto.randomUUID()}`
      })
      const processed = rig.processed
      return {
        candidateId,
        strategyId: 'canonical-support-rig-v1',
        provenance: rig.provenance,
        provider: 'canonical-rig',
        model: rig.provenance.renderer,
        requestId: '',
        traceContext: { runId: run.runId, actionId, stage: 'action-rig-candidate', candidateId },
        sha256: processed.rawSheet.sha256,
        rawPath: processed.rawSheet.path,
        descriptors: await createSpriteImageDescriptors({ imagePath: processed.processedSheet.path }),
        outputDir: path.dirname(processed.processedSheet.path),
        processed,
        videoTemporalQuality: rig.temporalQuality,
        artifacts: [
          ...(poseReference?.visualApprovalArtifacts || []),
          ...(peakReference?.visualApprovalArtifacts || []),
          ...(jumpPeakEvidence?.visualApprovalArtifacts || []),
          ...(actionId === 'jumping' && poseReference ? [{ role: 'action-start-frame', path: path.join(dataDir, poseReference.relativePath), sha256: poseReference.sha256 }] : []),
          ...(!rig.peakReference && jumpPeakEvidence ? [{ role: 'action-peak-frame', path: path.join(dataDir, jumpPeakEvidence.relativePath), sha256: jumpPeakEvidence.sha256 }] : []),
          ...(jumpPeakEvidence?.conditioningBoard ? [
            { role: 'peak-conditioning-board', path: jumpPeakEvidence.conditioningBoard.path, sha256: jumpPeakEvidence.conditioningBoard.sha256 },
            { role: 'peak-conditioning-metadata', path: jumpPeakEvidence.conditioningBoard.metadataPath, sha256: sha256File(jumpPeakEvidence.conditioningBoard.metadataPath) }
          ] : []),
          ...(jumpPeakEvidence?.conditioningSource ? [{ role: 'peak-conditioning-source', path: path.join(dataDir, jumpPeakEvidence.conditioningSource.relativePath), sha256: jumpPeakEvidence.conditioningSource.sha256 }] : []),
          { role: 'rig-manifest', path: rig.manifestPath, sha256: rig.provenance.manifest.sha256 },
          { role: 'rig-source', path: canonicalPath, sha256: canonical.sha256 },
          ...(rig.poseReference ? [{ role: 'rig-pose-source', path: path.join(dataDir, rig.poseReference.relativePath), sha256: rig.poseReference.sha256 }] : []),
          ...(rig.peakReference ? [
            { role: 'action-start-frame', path: path.join(dataDir, rig.poseReference.relativePath), sha256: rig.poseReference.sha256 },
            { role: 'action-peak-frame', path: path.join(dataDir, rig.peakReference.relativePath), sha256: rig.peakReference.sha256 },
            { role: 'action-reference-board', path: path.join(dataDir, `runs/${run.runId}/references/${actionId}/action-reference-board.png`), sha256: sha256File(path.join(dataDir, `runs/${run.runId}/references/${actionId}/action-reference-board.png`)) }
          ] : []),
          ...(jumpPeakEvidence && !rig.peakReference ? [{ role: 'action-reference-board', path: path.join(dataDir, `runs/${run.runId}/references/${actionId}/action-reference-board.png`), sha256: sha256File(path.join(dataDir, `runs/${run.runId}/references/${actionId}/action-reference-board.png`)) }] : []),
          ...(peakReference?.conditioningBoard ? [
            { role: 'peak-conditioning-board', path: peakReference.conditioningBoard.path, sha256: peakReference.conditioningBoard.sha256 },
            { role: 'peak-conditioning-metadata', path: peakReference.conditioningBoard.metadataPath, sha256: sha256File(peakReference.conditioningBoard.metadataPath) }
          ] : []),
          ...(peakReference?.conditioningSource ? [{ role: 'peak-conditioning-source', path: path.join(dataDir, peakReference.conditioningSource.relativePath), sha256: peakReference.conditioningSource.sha256 }] : []),
          { role: 'raw-sheet', path: processed.rawSheet.path, sha256: processed.rawSheet.sha256 },
          { role: 'processed-sheet', path: processed.processedSheet.path, sha256: processed.processedSheet.sha256 },
          { role: 'contact-sheet', path: processed.contactSheet.path, sha256: processed.contactSheet.sha256 },
          { role: 'gif', path: processed.gif.path, sha256: processed.gif.sha256 }
        ]
      }
    }
    if (useVideoActionPipeline) {
      const runner = await generateSelectedFullPetAction({
        context: {
          actionId,
          generationKind: 'video',
          // An interrupted initial batch must finish its existing evaluations
          // before a user retry can switch to a fresh reason-directed repair.
          repairOnly: (!retainedVideoCandidates.length && reasonDirectedRepair) || retainedVideoCandidates.some(candidate => candidate.attemptKind === 'repair'),
          resumeEvaluation: retainedVideoCandidates.length > 0,
          noPaidGeneration: Boolean(retainedCandidateId) || recoveredTask ||
            (reasonDirectedRepair && retainedVideoCandidates.length > 0) ||
            retainedVideoCandidates.some(candidate => (candidate.originCandidateId && candidate.sourceProcessorVersion) || candidate.artifacts?.some(artifact => artifact.role === 'video-recovery-manifest')),
          failureCodes,
          candidateIdPrefix: retainedVideoCandidates[0]?.candidateId.replace(/-\d+$/, '') || `video-${crypto.randomUUID()}`,
          provider: videoProvider,
          model: videoModel,
          duplicateThresholds: { perceptualHashDistance: 4, identityDescriptorDistance: 0.08, alphaMaskDistance: 0.08 }
        },
        existingCandidates: retainedVideoCandidates,
        reserveCreativeDispatch: async () => {},
        generateCandidate: generateVideoCandidate,
        processCandidate: async (candidate) => {
          await assertVideoRuntimeFrames({ dataDir, frames: candidate.processed?.frames, expectedFrameCount: action.frameCount })
          return {
            ...candidate,
            technicalEligible: true,
            technicalFailureCodes: [],
            qa: { ok: true, failures: [] },
            processed: candidate.processed
          }
        },
        persistCandidate: persistVideoCandidate,
        archiveCandidateRevision: async () => archiveCandidateRevision({ dataDir, runId: run.runId, scope: `action-${actionId}`, reason: 'video-action-repair' })
      })
      return { ...runner, processorVersion: processorVersionForAction(actionId) }
    }
    const anchorPath = path.join(dataDir, `runs/${run.runId}/references/${actionId}/anchor-grid.png`)
    const boardPath = path.join(dataDir, `runs/${run.runId}/references/${actionId}/action-reference-board.png`)
    const preparedPose = ['running-right', 'running', 'jumping'].includes(actionId) ? await resolveStartReference() : null
    const preparedLift = resolveWorkPeakReference ? await resolveWorkPeakReference() : resolveJumpPeakReference ? await resolveJumpPeakReference() : null
    if (preparedLift) {
      if (actionId === 'jumping') {
        await createJumpMotionReferenceBoard({ dataDir, canonicalPath, crouchPath: path.join(dataDir, preparedPose.relativePath),
          apexPath: path.join(dataDir, preparedLift.relativePath), outputPath: boardPath, metadata: { actionId } })
      } else {
        await createWorkMotionReferenceBoard({ dataDir, canonicalPath, contactPath: path.join(dataDir, preparedPose.relativePath),
          liftPath: path.join(dataDir, preparedLift.relativePath), outputPath: boardPath, metadata: { actionId } })
      }
    } else {
      await createCharacterAnchorGrid({ masterPath: preparedPose ? path.join(dataDir, preparedPose.relativePath) : canonicalPath, layout: action.layout, outputPath: anchorPath, dataDir, planRevision: plan.revision })
      await createActionReferenceBoard({ anchorGridPath: anchorPath, sourceDetailPath: preparedPose ? canonicalPath : sourceReference.path, outputPath: boardPath, dataDir,
        referenceLayout: preparedPose ? 'canonical-primary' : 'anchor-primary', metadata: { actionId, planHash: plan.hash } })
    }
    const boardRelativePath = path.relative(dataDir, boardPath).replace(/\\/g, '/')
    const retainedCandidates = !reasonDirectedRepair && run?.qualityFirst?.actionResults?.[actionId]?.failureCode === 'action_candidate_diversity_insufficient'
      ? loadRetainedQualityFirstActionCandidates({ dataDir, runId: run.runId, actionId }).map((candidate) => ({
          ...candidate,
          actionPolicy: { anchorPolicy: action.anchorPolicy }
        }))
      : []
    const generateImageCandidate = async ({ candidateId, attemptKind, dispatchIndex, failureCodes }) => {
      const task = createQualityFirstActionCandidateTask({
        action: { ...action, actionId },
        attemptKind,
        dispatchIndex,
        failureCodes
      })
      const buildPromptForModel = (model) => {
        const compiled = compileProviderImagePrompt({ task, model })
        return { prompt: compiled.text, promptCompiler: compiled.safeSummary }
      }
      const compiled = buildPromptForModel(String(settings.model || 'gpt-image-2'))
      const promptRelativePath = `runs/${run.runId}/prompts/quality-first/${actionId}-${candidateId}.txt`
      fs.mkdirSync(path.dirname(path.join(dataDir, promptRelativePath)), { recursive: true })
      fs.writeFileSync(path.join(dataDir, promptRelativePath), `${compiled.prompt}\n`)
      const generated = await generateWithModelFallback({ settings, preferredModel: String(settings.model || ''), prompt: compiled.prompt, promptCompiler: compiled.promptCompiler, buildPromptForModel, constraints: resolveCompiledPromptConstraints(compiled), requestedTimeoutMs: resolveCreatorProviderTimeout(settings.timeoutMs), referenceImages: [{ ...sourceReference, path: boardPath, relativePath: boardRelativePath, role: 'action-reference-board' }], runId: run.runId, traceContext: { runId: run.runId, actionId, stage: 'action-candidate', candidateId }, dataRelativeDir: `runs/${run.runId}/candidates/${actionId}/${candidateId}/raw` })
      const output = generated.response?.result?.outputs?.length === 1 ? generated.response.result.outputs[0] : null
      if (!output) throw new Error('action candidate requires exactly one Provider output')
      const rawPath = path.join(dataDir, output.dataRelativePath)
      const outputDir = path.join(dataDir, `runs/${run.runId}/candidates/${actionId}/${candidateId}/processed`)
      return { candidateId, strategyId: task.strategyId, rawPath, promptRelativePath, provider: generated.response?.provider || settings.provider, model: generated.selectedModel, requestId: generated.response?.result?.requestId || generated.attempts?.at(-1)?.requestId || '', traceContext: generated.response?.result?.traceContext || { runId: run.runId, actionId, stage: 'action-candidate', candidateId }, modelAttempts: generated.attempts, sha256: sha256File(rawPath), descriptors: await createSpriteImageDescriptors({ imagePath: rawPath }), actionPolicy: { anchorPolicy: action.anchorPolicy }, outputDir,
        ...(preparedPose ? { artifacts: [
          ...(preparedPose.visualApprovalArtifacts || []),
          ...(preparedLift?.visualApprovalArtifacts || []),
          { role: 'action-start-frame', path: path.join(dataDir, preparedPose.relativePath), sha256: preparedPose.sha256 },
          ...(preparedLift ? [{ role: 'action-peak-frame', path: path.join(dataDir, preparedLift.relativePath), sha256: preparedLift.sha256 }] : []),
          ...(preparedLift?.conditioningBoard ? [
            { role: 'peak-conditioning-board', path: preparedLift.conditioningBoard.path, sha256: preparedLift.conditioningBoard.sha256 },
            { role: 'peak-conditioning-metadata', path: preparedLift.conditioningBoard.metadataPath, sha256: sha256File(preparedLift.conditioningBoard.metadataPath) }
          ] : []),
          ...(preparedLift?.conditioningSource ? [{ role: 'peak-conditioning-source', path: path.join(dataDir, preparedLift.conditioningSource.relativePath), sha256: preparedLift.conditioningSource.sha256 }] : []),
          { role: 'action-reference-board', path: boardPath, sha256: sha256File(boardPath) }
        ] } : {})
      }
    }
    const runner = await generateSelectedFullPetAction({
      context: {
        actionId,
        repairOnly: reasonDirectedRepair,
        failureCodes,
        provider: String(settings.provider || ''),
        model: String(settings.model || ''),
        duplicateThresholds: { perceptualHashDistance: 4, identityDescriptorDistance: 0.08, alphaMaskDistance: 0.08 }
      },
      existingCandidates: retainedCandidates,
      reserveCreativeDispatch: async () => {},
      // Work repairs sequence approved contact/lift poses; jumping repairs use
      // the approved crouch with the audited rig to keep anatomy consistent.
      generateCandidate: ['running', 'jumping', 'review'].includes(actionId) ? createActionCandidateRenderer({
        action, characterClass: plan.character.assetClass,
        preparedMotionCandidate: ['running', 'jumping'].includes(actionId),
        generateProvider: generateImageCandidate, generateRig: generateRigCandidate
      }) : generateImageCandidate,
      processCandidate: async (candidate) => {
        if (candidate.provenance?.kind === 'canonical-rig') {
          const temporal = candidate.videoTemporalQuality || {}
          const spriteQa = analyzeSpriteCandidate({ actionId, rawMetrics: candidate.processed.metrics, profile: actionProfile, actionPolicy: action })
          const failures = [...new Set([...(spriteQa.failures || []), ...(temporal.failures || [])])]
          const technicalFailureCodes = failures.filter(isVideoTechnicalFailure)
          return { ...candidate, technicalEligible: technicalFailureCodes.length === 0, technicalFailureCodes, qa: { ...spriteQa, ok: failures.length === 0, failures, warnings: [...new Set([...(spriteQa.warnings || []), ...(temporal.warnings || [])])], temporalQuality: temporal } }
        }
        const processed = await processSpriteSheet({ inputPath: candidate.rawPath, outputDir: candidate.outputDir, layout: action.layout, profile: actionProfile, actionPolicy: { ...action, actionId }, referenceInput: sourceReference.path })
        const qa = analyzeSpriteCandidate({ actionId, rawMetrics: processed.metrics, profile: actionProfile, actionPolicy: action })
        return { ...candidate, processed, qa, artifacts: [...(candidate.artifacts || []), { role: 'raw-sheet', path: candidate.rawPath, sha256: candidate.sha256 }, { role: 'processed-sheet', path: processed.processedSheet.path, sha256: processed.processedSheet.sha256 }, { role: 'contact-sheet', path: processed.contactSheet.path, sha256: processed.contactSheet.sha256 }, { role: 'gif', path: processed.gif.path, sha256: processed.gif.sha256 }] }
      },
      evaluateCandidate: (candidate) => evaluateQualityFirstActionCandidate({ dataDir, runId: run.runId, actionId, action, sourcePath: sourceReference.path, canonicalPath, candidate }),
      persistCandidate: async (candidate) => {
        const record = writeCandidateRecord({
          dataDir,
          runId: run.runId,
          scope: `action-${actionId}`,
          candidate: {
            ...candidate,
            bindings: {
              planHash: plan.hash,
              canonicalHash: canonical.sha256,
              profileHash: actionId === 'idle' ? '' : String(actionProfile?.hash || ''),
              processorVersion: processorVersionForAction(actionId),
              qualityProfileHash: qualityProfile.hash
            },
            artifacts: collectQualityFirstCandidateArtifacts({ dataDir, candidate })
          }
        })
        candidate.candidateRecordRelativePath = record.relativePath
      },
      archiveCandidateRevision: async () => archiveCandidateRevision({ dataDir, runId: run.runId, scope: `action-${actionId}`, reason: 'reason-directed-repair' })
    })
    return { ...runner, processorVersion: processorVersionForAction(actionId) }
  }
}

module.exports = { createRunAction }
