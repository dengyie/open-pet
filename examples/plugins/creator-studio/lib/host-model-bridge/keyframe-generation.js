// Generate image keyframes and keyframe-conditioned sprite rows.

const { getDefaultQualityProfile } = require('../pet-generation-quality-profile')
const { evaluateActionKeyframeQuality } = require('./image-quality')
const { assertExactlyOneProviderReferenceImage, createProviderReferenceContractError } = require('./references')
const { buildActionKeyframePrompt, buildActionSpriteRowPrompt } = require('../anchor-prompt-builder')
const path = require('path')
const fs = require('fs')
const { readImageMaskMetrics, prepareGeneratedKeyframeOutput } = require('./image-preparation')
const { isSoftIdentityDescriptorRetryEligible, createSoftIdentityRetryRequestedChanges } = require('./action-policy')
const { isHatchPetBudgetError, isProviderDependencyError } = require('../quality-first-action-runner')
const { buildAnchorReferenceBoard, buildActionSpriteReferenceBoard } = require('../anchor-reference-board')
const { resolveProviderAppearanceIntent, generateWithModelFallback, createSafeFileSegment, listReferenceRoles, DEFAULT_CONSTRAINTS, writeAnchorPromptFile, CREATOR_PROVIDER_DEFAULT_TIMEOUT_MS, resolveGenerationStageTimeout, resolveCompiledPromptConstraints, filterExistingGeneratedOutputs, createOutputFromGeneratedPath, sha256File, createFailedActionKeyframeCandidateQuality, createActionKeyframeCandidateSelection, createKeyframeRecordFromOutput, createProviderGenerationStage, sumAttemptDurationsMs, resolveAnchorCharacterBrief } = require('./generation-records')

const generateActionKeyframe = async ({
  dataDir,
  run,
  settings,
  selectedModel,
  requestedTimeoutMs,
  action,
  keyframeRole = 'start',
  appearanceIntent = resolveProviderAppearanceIntent(run),
  referenceImages = [],
  qualityReferenceImages = referenceImages,
  referenceInterpretation,
  generationDeadlineMs = 0,
  qualityProfile = getDefaultQualityProfile(),
  qualityGuidance = null,
  repairRevision = '',
  requestedChanges = [],
  allowSoftIdentityRetry = true,
  generateWithFallbackImpl = generateWithModelFallback,
  evaluateActionKeyframeQualityImpl = evaluateActionKeyframeQuality
}) => {
  const normalizedKeyframeRole = String(keyframeRole || 'start').trim().toLowerCase() === 'start'
    ? 'start'
    : 'peak'
  assertExactlyOneProviderReferenceImage(referenceImages)
  if (repairRevision && !/^pose-repair-[a-f0-9-]{1,64}$/.test(repairRevision)) throw new Error('Prepared pose repair revision is invalid')
  const actionId = createSafeFileSegment(action?.actionId, 'action')
  const keyframeFileStem = `${actionId}-${normalizedKeyframeRole}-keyframe${repairRevision ? `-${repairRevision}` : ''}`
  const stageName = normalizedKeyframeRole === 'start'
    ? 'action-start-keyframe'
    : 'action-peak-keyframe'
  const buildPromptForModel = (model) => buildActionKeyframePrompt({
    model,
    appearanceIntent,
    referenceRole: listReferenceRoles(referenceImages).join(', ') || 'canonical-reference',
    referenceInterpretation,
    action,
    keyframeRole: normalizedKeyframeRole,
    qualityGuidance,
    requestedChanges,
    canvas: DEFAULT_CONSTRAINTS
  })
  const promptBuild = buildPromptForModel(selectedModel || settings.model || 'gpt-image-2')
  const promptFile = writeAnchorPromptFile({
    dataDir,
    relativePath: path.join(
      'runs',
      run.runId,
      'prompts',
      'keyframes',
      'actions',
      `${keyframeFileStem}.md`
    ).replace(/\\/g, '/'),
    prompt: promptBuild.prompt
  })
  let stageTimeoutMs = Math.max(1, Number(requestedTimeoutMs) || CREATOR_PROVIDER_DEFAULT_TIMEOUT_MS)
  let attempt = null
  let materializedOutput = null
  let quality = null
  let keyframe = null
  let candidateSelection = null
  let candidateCount = 0
  let selectedPromptRelativePath = promptFile.relativePath
  let selectedPromptCompiler = promptBuild.promptCompiler
  try {
    stageTimeoutMs = resolveGenerationStageTimeout({ requestedTimeoutMs, deadlineMs: generationDeadlineMs })
    attempt = await generateWithFallbackImpl({
      settings,
      preferredModel: selectedModel,
      model: selectedModel,
      prompt: promptBuild.prompt,
      promptCompiler: promptBuild.promptCompiler,
      buildPromptForModel,
      constraints: resolveCompiledPromptConstraints(promptBuild),
      requestedTimeoutMs: stageTimeoutMs,
      referenceImages,
      runId: run.runId,
      traceContext: { runId: run.runId, actionId, stage: stageName },
      dataRelativeDir: path.join(
        'runs',
        run.runId,
        'keyframes',
        'actions',
        keyframeFileStem
      ).replace(/\\/g, '/')
    })
    const outputs = filterExistingGeneratedOutputs({
      dataDir,
      outputs: Array.isArray(attempt.response?.result?.outputs) ? attempt.response.result.outputs : []
    })
    candidateCount = outputs.length
    if (!outputs.length) throw new Error(`Creator Studio ${normalizedKeyframeRole} keyframe generation returned no outputs for ${actionId}`)
    const referencePath = String((qualityReferenceImages[0] || referenceImages[0])?.path || '').trim()
    const referenceMetrics = referencePath && fs.existsSync(referencePath)
      ? await readImageMaskMetrics(referencePath)
      : null
    const candidates = []
    for (const [candidateIndex, output] of outputs.entries()) {
      const candidateOutput = createOutputFromGeneratedPath({ dataDir, output })
      if (!candidateOutput) continue
      try {
        const candidatePath = path.join(dataDir, candidateOutput.dataRelativePath)
        const backgroundPreparation = await prepareGeneratedKeyframeOutput(candidatePath, { referenceInput: referencePath || null })
        candidateOutput.sha256 = sha256File(candidatePath)
        const metrics = await readImageMaskMetrics(candidatePath)
        candidates.push({
          candidateIndex,
          output: candidateOutput,
          quality: evaluateActionKeyframeQualityImpl({
            metrics,
            referenceMetrics,
            action,
            backgroundPreparation,
            qualityProfile
          })
        })
      } catch (error) {
        candidates.push({
          candidateIndex,
          output: candidateOutput,
          quality: createFailedActionKeyframeCandidateQuality(error, qualityProfile)
        })
      }
    }
    if (!candidates.length) throw new Error(`Creator Studio ${normalizedKeyframeRole} keyframe output was not materialized for ${actionId}`)
    const passingCandidates = candidates
      .filter((candidate) => candidate.quality.ok)
      .sort((left, right) => Number(right.quality.score) - Number(left.quality.score))
    let selectedCandidate = passingCandidates[0] || null
    let diagnosticCandidate = selectedCandidate || [...candidates]
      .sort((left, right) => Number(right.quality.rawScore) - Number(left.quality.rawScore))[0]
    materializedOutput = diagnosticCandidate.output
    quality = diagnosticCandidate.quality
    candidateSelection = createActionKeyframeCandidateSelection({
      candidates,
      selectedCandidateIndex: selectedCandidate?.candidateIndex ?? -1
    })
    keyframe = createKeyframeRecordFromOutput({
      output: materializedOutput,
      actionId,
      keyframeRole: normalizedKeyframeRole,
      promptRelativePath: selectedPromptRelativePath,
      promptCompiler: selectedPromptCompiler,
      model: attempt.selectedModel,
      modelAttempts: attempt.attempts,
      quality
    })
    keyframe.candidateSelection = candidateSelection
    if (!selectedCandidate && allowSoftIdentityRetry && !repairRevision && isSoftIdentityDescriptorRetryEligible(diagnosticCandidate?.quality)) {
      const buildSoftRetryPromptForModel = (model) => buildActionKeyframePrompt({
        model,
        appearanceIntent,
        referenceRole: listReferenceRoles(referenceImages).join(', ') || 'canonical-reference',
        referenceInterpretation,
        action,
        keyframeRole: normalizedKeyframeRole,
        qualityGuidance,
        canvas: DEFAULT_CONSTRAINTS,
        requestedChanges: [...requestedChanges, ...createSoftIdentityRetryRequestedChanges({
          action,
          keyframeRole: normalizedKeyframeRole,
          quality: diagnosticCandidate.quality
        })]
      })
      const softRetryPromptBuild = buildSoftRetryPromptForModel(selectedModel || settings.model || 'gpt-image-2')
      const softRetryPromptRelativePath = path.join(
          'runs',
          run.runId,
          'prompts',
          'keyframes',
          'actions',
          `${actionId}-${normalizedKeyframeRole}-keyframe-soft-retry.md`
        ).replace(/\\/g, '/')
      writeAnchorPromptFile({
        dataDir,
        relativePath: softRetryPromptRelativePath,
        prompt: softRetryPromptBuild.prompt
      })
      selectedPromptRelativePath = softRetryPromptRelativePath
      selectedPromptCompiler = softRetryPromptBuild.promptCompiler || selectedPromptCompiler
      const softRetryAttempt = await generateWithFallbackImpl({
        settings,
        preferredModel: selectedModel,
        model: selectedModel,
        prompt: softRetryPromptBuild.prompt,
        promptCompiler: softRetryPromptBuild.promptCompiler,
        buildPromptForModel: buildSoftRetryPromptForModel,
        constraints: resolveCompiledPromptConstraints(softRetryPromptBuild),
        requestedTimeoutMs: stageTimeoutMs,
        referenceImages,
        runId: run.runId,
        dataRelativeDir: path.join(
          'runs',
          run.runId,
          'keyframes',
          'actions',
          `${actionId}-${normalizedKeyframeRole}-keyframe-soft-retry`
        ).replace(/\\/g, '/')
      })
      attempt = {
        ...softRetryAttempt,
        attempts: [
          ...(Array.isArray(attempt?.attempts) ? attempt.attempts : []),
          ...(Array.isArray(softRetryAttempt?.attempts) ? softRetryAttempt.attempts : [])
        ]
      }
      const softRetryOutputs = filterExistingGeneratedOutputs({
        dataDir,
        outputs: Array.isArray(softRetryAttempt.response?.result?.outputs)
          ? softRetryAttempt.response.result.outputs
          : []
      })
      candidateCount += softRetryOutputs.length
      for (const [retryIndex, output] of softRetryOutputs.entries()) {
        const candidateOutput = createOutputFromGeneratedPath({ dataDir, output })
        if (!candidateOutput) continue
        const candidateIndex = candidates.length + retryIndex
        try {
          const candidatePath = path.join(dataDir, candidateOutput.dataRelativePath)
          const backgroundPreparation = await prepareGeneratedKeyframeOutput(candidatePath, { referenceInput: referencePath || null })
          candidateOutput.sha256 = sha256File(candidatePath)
          const metrics = await readImageMaskMetrics(candidatePath)
          candidates.push({
            candidateIndex,
            output: candidateOutput,
            quality: evaluateActionKeyframeQualityImpl({
              metrics,
              referenceMetrics,
              action,
              backgroundPreparation,
              qualityProfile
            }),
            softIdentityRetry: true
          })
        } catch (error) {
          candidates.push({
            candidateIndex,
            output: candidateOutput,
            quality: createFailedActionKeyframeCandidateQuality(error, qualityProfile),
            softIdentityRetry: true
          })
        }
      }
      const softPassingCandidates = candidates
        .filter((candidate) => candidate.quality.ok)
        .sort((left, right) => Number(right.quality.score) - Number(left.quality.score))
      selectedCandidate = softPassingCandidates[0] || null
      diagnosticCandidate = selectedCandidate || [...candidates]
        .sort((left, right) => Number(right.quality.rawScore) - Number(left.quality.rawScore))[0]
      materializedOutput = diagnosticCandidate.output
      quality = diagnosticCandidate.quality
      candidateSelection = createActionKeyframeCandidateSelection({
        candidates,
        selectedCandidateIndex: selectedCandidate?.candidateIndex ?? -1
      })
      keyframe = createKeyframeRecordFromOutput({
        output: materializedOutput,
        actionId,
        keyframeRole: normalizedKeyframeRole,
        promptRelativePath: selectedPromptRelativePath,
        promptCompiler: selectedPromptCompiler,
        model: attempt.selectedModel,
        modelAttempts: attempt.attempts,
        quality
      })
      keyframe.candidateSelection = candidateSelection
      keyframe.softIdentityRetry = true
    }
    if (!selectedCandidate) {
      const failureConditions = [...new Set(candidates.flatMap((candidate) => candidate.quality.failureConditions || []))]
      throw new Error(
        `Creator Studio ${normalizedKeyframeRole} keyframe quality for ${actionId} had no passing candidates; failed conditions: ${failureConditions.join(', ')}`
      )
    }
    const referenceImage = {
      path: path.join(dataDir, materializedOutput.dataRelativePath),
      fileName: path.basename(materializedOutput.dataRelativePath),
      relativePath: materializedOutput.dataRelativePath,
      role: keyframe.role
    }
    return {
      ok: true,
      actionId,
      keyframe,
      referenceImage,
      promptRelativePath: selectedPromptRelativePath,
      promptCompiler: selectedPromptCompiler,
      model: attempt.selectedModel,
      modelAttempts: attempt.attempts,
      stage: createProviderGenerationStage({
        stage: stageName,
        actionId,
        ok: true,
        referenceImages,
        timeoutMs: stageTimeoutMs,
        durationMs: sumAttemptDurationsMs(attempt.attempts),
        model: attempt.selectedModel,
        modelAttempts: attempt.attempts,
        outputRelativePath: materializedOutput.dataRelativePath,
        promptRelativePath: selectedPromptRelativePath,
        outputCount: candidateCount,
        qualityProfile
      })
    }
  } catch (error) {
    if (isHatchPetBudgetError(error) || isProviderDependencyError(error)) throw error
    const modelAttempts = Array.isArray(error?.modelAttempts)
      ? error.modelAttempts
      : Array.isArray(attempt?.attempts)
        ? attempt.attempts
        : []
    return {
      ok: false,
      actionId,
      keyframe,
      referenceImage: null,
      promptRelativePath: selectedPromptRelativePath,
      error: String(error?.message || `${normalizedKeyframeRole} keyframe generation failed`),
      model: attempt?.selectedModel || selectedModel,
      modelAttempts,
      stage: createProviderGenerationStage({
        stage: stageName,
        actionId,
        ok: false,
        referenceImages,
        timeoutMs: stageTimeoutMs,
        durationMs: sumAttemptDurationsMs(modelAttempts),
        model: attempt?.selectedModel || selectedModel,
        modelAttempts,
        outputRelativePath: materializedOutput?.dataRelativePath || '',
        promptRelativePath: selectedPromptRelativePath,
        outputCount: candidateCount,
        quality,
        qualityProfile,
        error: error?.message || error
      })
    }
  }
}

const generateKeyframeActionSpriteRow = async ({
  dataDir,
  run,
  settings,
  selectedModel,
  requestedTimeoutMs,
  action,
  originalReferenceImages = [],
  qualityReferenceImages = originalReferenceImages,
  generationDeadlineMs = 0,
  qualityProfile = getDefaultQualityProfile(),
  qualityGuidance = null,
  generateWithFallbackImpl = generateWithModelFallback
}) => {
  assertExactlyOneProviderReferenceImage(originalReferenceImages)
  const actionId = createSafeFileSegment(action?.actionId, 'action')
  const normalizedOriginalReferenceImages = originalReferenceImages.map((reference) => ({
    ...reference,
    role: String(reference?.role || 'canonical-reference').trim() || 'canonical-reference'
  }))
  const normalizedQualityReferenceImages = (
    Array.isArray(qualityReferenceImages) && qualityReferenceImages.length > 0
      ? qualityReferenceImages
      : normalizedOriginalReferenceImages
  ).map((reference) => ({
    ...reference,
    role: String(reference?.role || 'canonical-quality-reference').trim() || 'canonical-quality-reference'
  }))
  const startKeyframeResult = await generateActionKeyframe({
    dataDir,
    run,
    settings,
    selectedModel,
    requestedTimeoutMs,
    action,
    keyframeRole: 'start',
    referenceImages: normalizedOriginalReferenceImages,
    qualityReferenceImages: normalizedQualityReferenceImages,
    generationDeadlineMs,
    qualityProfile,
    qualityGuidance,
    generateWithFallbackImpl
  })
  if (!startKeyframeResult) {
    throw createProviderReferenceContractError(
      'reference_image_required',
      'Action keyframe generation requires exactly one reference image'
    )
  }
  if (!startKeyframeResult.ok) {
    return {
      ok: false,
      actionId,
      output: null,
      model: selectedModel,
      modelAttempts: startKeyframeResult.modelAttempts || [],
      promptRelativePath: startKeyframeResult.promptRelativePath,
      keyframes: [startKeyframeResult.keyframe].filter(Boolean),
      referenceImages: normalizedOriginalReferenceImages,
      stages: [startKeyframeResult.stage].filter(Boolean),
      error: String(startKeyframeResult.error || `Creator Studio start keyframe generation failed for ${actionId}`).slice(0, 240)
    }
  }
  const peakConditioningBoard = await buildAnchorReferenceBoard({
    dataDir,
    runId: run.runId,
    sourceReferences: [
      normalizedOriginalReferenceImages[0],
      startKeyframeResult.referenceImage
    ].filter(Boolean),
    characterBrief: resolveAnchorCharacterBrief(run),
    outputRelativeDir: path.join('runs', run.runId, 'inputs', 'keyframes', 'actions').replace(/\\/g, '/'),
    boardRole: 'action-peak-conditioning-board',
    fileBaseName: `${actionId}-peak-conditioning-board`,
    qualityProfile,
    qualityGuidance,
    actionId
  })
  const peakConditioningReferenceImage = {
    path: peakConditioningBoard.path,
    fileName: path.basename(peakConditioningBoard.relativePath),
    relativePath: peakConditioningBoard.relativePath,
    metadataRelativePath: peakConditioningBoard.metadataRelativePath,
    role: 'action-peak-conditioning-board'
  }
  const peakKeyframeResult = await generateActionKeyframe({
    dataDir,
    run,
    settings,
    selectedModel,
    requestedTimeoutMs,
    action,
    keyframeRole: 'peak',
    referenceImages: [peakConditioningReferenceImage],
    qualityReferenceImages: normalizedQualityReferenceImages,
    generationDeadlineMs,
    qualityProfile,
    qualityGuidance,
    generateWithFallbackImpl
  })
  if (!peakKeyframeResult.ok) {
    return {
      ok: false,
      actionId,
      output: null,
      model: selectedModel,
      modelAttempts: [
        ...(startKeyframeResult.modelAttempts || []),
        ...(peakKeyframeResult.modelAttempts || [])
      ],
      promptRelativePath: peakKeyframeResult.promptRelativePath,
      keyframes: [startKeyframeResult.keyframe, peakKeyframeResult.keyframe].filter(Boolean),
      referenceImages: [startKeyframeResult.referenceImage].filter(Boolean),
      stages: [startKeyframeResult.stage, peakKeyframeResult.stage].filter(Boolean),
      error: String(peakKeyframeResult.error || `Creator Studio peak keyframe generation failed for ${actionId}`).slice(0, 240)
    }
  }
  const conditioningBoard = await buildActionSpriteReferenceBoard({
    dataDir,
    runId: run.runId,
    sourceReferences: [
      normalizedOriginalReferenceImages[0],
      startKeyframeResult.referenceImage,
      peakKeyframeResult.referenceImage
    ].filter(Boolean),
    action,
    characterBrief: resolveAnchorCharacterBrief(run),
    outputRelativeDir: path.join('runs', run.runId, 'inputs', 'keyframes', 'actions').replace(/\\/g, '/'),
    boardRole: 'keyframe-action-reference-board',
    fileBaseName: `${actionId}-row-reference-board`,
    qualityProfile,
    qualityGuidance
  })
  const referenceBoard = {
    role: conditioningBoard.role,
    relativePath: conditioningBoard.relativePath,
    metadataRelativePath: conditioningBoard.metadataRelativePath,
    fileName: path.basename(conditioningBoard.relativePath)
  }
  const conditioningBoardReferenceImage = {
    path: conditioningBoard.path,
    fileName: path.basename(conditioningBoard.relativePath),
    relativePath: conditioningBoard.relativePath,
    metadataRelativePath: conditioningBoard.metadataRelativePath,
    role: 'keyframe-action-reference-board'
  }
  const promptBuild = buildActionSpriteRowPrompt({
    appearanceIntent: resolveProviderAppearanceIntent(run),
    referenceRole: 'keyframe-action-reference-board',
    action,
    qualityGuidance
  })
  const promptFile = writeAnchorPromptFile({
    dataDir,
    relativePath: path.join('runs', run.runId, 'prompts', 'keyframes', 'actions', `${actionId}-sprite-row.md`).replace(/\\/g, '/'),
    prompt: promptBuild.prompt
  })
  let finalStageTimeoutMs = Math.max(1, Number(requestedTimeoutMs) || CREATOR_PROVIDER_DEFAULT_TIMEOUT_MS)
  let providerOutputCount = 0
  try {
    finalStageTimeoutMs = resolveGenerationStageTimeout({ requestedTimeoutMs, deadlineMs: generationDeadlineMs })
    const attempt = await generateWithFallbackImpl({
      settings,
      preferredModel: selectedModel,
      model: selectedModel,
      prompt: promptBuild.prompt,
      promptCompiler: promptBuild.promptCompiler,
      constraints: resolveCompiledPromptConstraints(promptBuild),
      requestedTimeoutMs: finalStageTimeoutMs,
      referenceImages: [conditioningBoardReferenceImage],
      runId: run.runId,
      traceContext: { runId: run.runId, actionId, stage: 'action-sprite-row' },
      dataRelativeDir: path.join('runs', run.runId, 'frames', 'base', `${actionId}-keyframe-row`).replace(/\\/g, '/')
    })
    const outputs = filterExistingGeneratedOutputs({
      dataDir,
      outputs: Array.isArray(attempt.response?.result?.outputs)
        ? attempt.response.result.outputs
        : []
    })
    providerOutputCount = outputs.length
    if (outputs.length !== 1) {
      const error = new Error(
        `Creator Studio keyframe sprite row generation requires exactly one complete provider output for ${actionId}; received ${outputs.length}`
      )
      error.modelAttempts = attempt.attempts
      error.providerOutputCount = outputs.length
      throw error
    }
    const materializedOutput = createOutputFromGeneratedPath({ dataDir, output: outputs[0] })
    if (!materializedOutput) throw new Error(`Creator Studio keyframe sprite row output was not materialized for ${actionId}`)
    const stage = createProviderGenerationStage({
      stage: 'final-image',
      actionId,
      ok: true,
      referenceImages: [conditioningBoardReferenceImage],
      timeoutMs: finalStageTimeoutMs,
      durationMs: sumAttemptDurationsMs(attempt.attempts),
      model: attempt.selectedModel,
      modelAttempts: attempt.attempts,
      outputRelativePath: materializedOutput.dataRelativePath,
      promptRelativePath: promptFile.relativePath,
      outputCount: providerOutputCount,
      qualityProfile
    })
    return {
      ok: true,
      actionId,
      output: materializedOutput,
      model: attempt.selectedModel,
      modelAttempts: [
        ...(startKeyframeResult.modelAttempts || []),
        ...(peakKeyframeResult.modelAttempts || []),
        ...(attempt.attempts || [])
      ],
      promptRelativePath: promptFile.relativePath,
      promptCompiler: promptBuild.promptCompiler,
      keyframes: [
        startKeyframeResult.keyframe,
        peakKeyframeResult.keyframe
      ].filter(Boolean),
      referenceImages: [conditioningBoardReferenceImage],
      referenceBoard,
      finalStage: stage,
      stages: [
        startKeyframeResult.stage,
        peakKeyframeResult.stage,
        stage
      ].filter(Boolean)
    }
  } catch (error) {
    const modelAttempts = Array.isArray(error?.modelAttempts) ? error.modelAttempts : []
    const failedStage = createProviderGenerationStage({
      stage: 'final-image',
      actionId,
      ok: false,
      referenceImages: [conditioningBoardReferenceImage],
      timeoutMs: finalStageTimeoutMs,
      durationMs: sumAttemptDurationsMs(modelAttempts),
      model: selectedModel,
      modelAttempts,
      promptRelativePath: promptFile.relativePath,
      outputCount: Number(error?.providerOutputCount ?? providerOutputCount) || 0,
      qualityProfile,
      error: error?.message || error
    })
    return {
      ok: false,
      actionId,
      output: null,
      model: selectedModel,
      modelAttempts: [
        ...(startKeyframeResult.modelAttempts || []),
        ...(peakKeyframeResult.modelAttempts || []),
        ...modelAttempts
      ],
      promptRelativePath: promptFile.relativePath,
      promptCompiler: promptBuild.promptCompiler,
      keyframes: [
        startKeyframeResult.keyframe,
        peakKeyframeResult.keyframe
      ].filter(Boolean),
      referenceImages: [conditioningBoardReferenceImage],
      referenceBoard,
      finalStage: failedStage,
      stages: [
        startKeyframeResult.stage,
        peakKeyframeResult.stage,
        failedStage
      ].filter(Boolean),
      error: String(error?.message || error).slice(0, 240)
    }
  }
}

module.exports = {
  generateActionKeyframe,
  generateKeyframeActionSpriteRow
}
