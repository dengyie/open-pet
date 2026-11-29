const { toProviderAction } = require('../creator-visual-intent')
// Execute the supported single-action Host generation path.

const { normalizeCreatorBackend, FIXTURE_BACKEND } = require('../backend-mode')
const { loadPetGenerationGovernance } = require('../pet-generation-governance')
const { FULL_PET_WORKFLOW_MAX_DURATION_MS } = require('../full-pet-workflow-contract')
const { resolveOriginalReferenceImage, isUsableLocalReferenceImage, createProviderReferenceContractError, assertExactlyOneProviderReferenceImage, resolveRequiredRunReferenceImages } = require('./references')
const { buildOpenPetImagePrompt } = require('../openpet-prompt-builder')
const { isFullPetRun, loadConfiguredProviderArtApprovals, createModelSnapshot, resolveProviderArtReadinessForModels, resolveCreatorProviderTimeout, isSingleActionRun, createCanonicalProviderOnlyAnchorReferences, resolveGenerationStageTimeout, DEFAULT_CONSTRAINTS, createKeyframeSpriteRowConditioningSummary, createDefaultConditioningSummary, createPromptBuilderSummary, getProviderAnchorStages, createSafeFileSegment, getSuccessfulGenerationModels, generateWithModelFallback, resolveCompiledPromptConstraints, createProviderGenerationStage, sumAttemptDurationsMs } = require('./generation-records')
const { readHostModelSettings } = require('./host-rpc')
const { hasAnchorEligibleRunReference, hasUsableLocalReferenceImages } = require('./identity-context')
const { generateAnchorReferences } = require('./anchor-generation')
const { generateKeyframeActionSpriteRow } = require('./keyframe-generation')

const generateViaHostModelBridge = async ({ backend, run, dataDir }) => {
  const normalizedBackend = normalizeCreatorBackend(backend, FIXTURE_BACKEND)
  if (isFullPetRun(run)) {
    const error = new Error('Creator Studio legacy full-pet host generation has been removed; use quality-first-v1 orchestration')
    error.code = 'legacy_full_pet_pipeline_removed'
    throw error
  }
  if (!process.env.OPENPET_BRIDGE_URL || !process.env.OPENPET_BRIDGE_TOKEN) {
    const { BackendUnavailableError } = require('../backend-adapters')
    throw new BackendUnavailableError({
      backend: normalizedBackend,
      message: 'Provider backend is not configured. Configure model settings in OpenPet before running provider generation.'
    })
  }

  const settings = await readHostModelSettings()
  const governance = loadPetGenerationGovernance()
  const providerArtApprovals = loadConfiguredProviderArtApprovals()
  const { qualityProfile, qualityGuidance } = governance
  const generationDeadlineMs = isFullPetRun(run)
    ? Date.now() + FULL_PET_WORKFLOW_MAX_DURATION_MS
    : 0
  const configuredModelSnapshot = createModelSnapshot({ backend: normalizedBackend, settings })
  const initialArtReadiness = resolveProviderArtReadinessForModels({
    settings,
    models: [],
    governance,
    approvals: providerArtApprovals
  })
  const requestedTimeoutMs = resolveCreatorProviderTimeout(settings.timeoutMs)
  const originalReferenceImage = resolveOriginalReferenceImage({ dataDir, run })
  const originalReferenceImages = isUsableLocalReferenceImage({ dataDir, referenceImage: originalReferenceImage })
    ? [originalReferenceImage]
    : []
  if (originalReferenceImages.length === 0) {
    throw createProviderReferenceContractError(
      'reference_image_required',
      'Creator Studio generation requires one usable local reference image'
    )
  }
  assertExactlyOneProviderReferenceImage(originalReferenceImages)
  const firstActionForReference = Array.isArray(run?.generationTask?.actions)
    ? run.generationTask.actions[0]
    : Array.isArray(run?.input?.generationTask?.actions)
      ? run.input.generationTask.actions[0]
      : null
  const canonicalSingleAction = isSingleActionRun(run) && Boolean(firstActionForReference)
  const useCanonicalProviderKeyframePath = Boolean(
    canonicalSingleAction &&
    hasAnchorEligibleRunReference(run) &&
    hasUsableLocalReferenceImages(originalReferenceImages, dataDir)
  )
  let anchorReferences = null
  let anchorGeneration = null
  let runForGeneration = run
  if (useCanonicalProviderKeyframePath) {
    anchorReferences = createCanonicalProviderOnlyAnchorReferences()
    runForGeneration = {
      ...run,
      artifacts: {
        ...(run.artifacts || {}),
        anchorReferences
      }
    }
  } else if (hasAnchorEligibleRunReference(run) && hasUsableLocalReferenceImages(originalReferenceImages, dataDir)) {
    const generatedAnchors = await generateAnchorReferences({
      dataDir,
      run,
      settings,
      selectedModel: configuredModelSnapshot.model,
      requestedTimeoutMs: resolveGenerationStageTimeout({ requestedTimeoutMs, deadlineMs: generationDeadlineMs }),
      originalReferenceImages,
      qualityProfile,
      qualityGuidance
    })
    anchorReferences = generatedAnchors.anchorReferences
    anchorGeneration = generatedAnchors.anchorGeneration
    if (anchorReferences) {
      runForGeneration = {
        ...run,
        artifacts: {
          ...(run.artifacts || {}),
          anchorReferences
        }
      }
    }
  }
  const buildPromptForModel = (model) => buildOpenPetImagePrompt({
    run: runForGeneration,
    backend: normalizedBackend,
    model,
    qualityGuidance,
    constraints: DEFAULT_CONSTRAINTS,
    referenceRole: String(originalReferenceImages[0]?.role || 'single-character-reference')
  })
  const promptBuild = buildPromptForModel(configuredModelSnapshot.model)
  const providerPrompt = String(promptBuild.providerPrompt || promptBuild.prompt || '')
  const promptPreviewText = providerPrompt
  const keyframeSpriteRow = canonicalSingleAction
    ? await generateKeyframeActionSpriteRow({
        dataDir,
        run,
        settings,
        selectedModel: configuredModelSnapshot.model,
        requestedTimeoutMs,
        action: toProviderAction(firstActionForReference),
        originalReferenceImages,
        qualityProfile,
        qualityGuidance
      })
    : null
  const referenceImages = keyframeSpriteRow?.ok
    ? keyframeSpriteRow.referenceImages
    : resolveRequiredRunReferenceImages({
        dataDir,
        run: runForGeneration,
        stage: 'final',
        actionId: firstActionForReference?.actionId || ''
      })
  const defaultConditioning = keyframeSpriteRow?.ok
    ? createKeyframeSpriteRowConditioningSummary({
        model: keyframeSpriteRow.model || configuredModelSnapshot.model,
        referenceImages: keyframeSpriteRow.referenceImages,
        promptCompiler: keyframeSpriteRow.promptCompiler
      })
    : createDefaultConditioningSummary({
        model: configuredModelSnapshot.model,
        referenceImages,
        promptCompiler: promptBuild.promptCompiler
      })
  const promptBuilder = createPromptBuilderSummary({
    promptBuild,
    promptPreviewText
  })
  const attemptResult = {
    backend: normalizedBackend,
    model: configuredModelSnapshot.model,
    conditioning: defaultConditioning,
    outputs: [],
    usage: {
      estimatedCostUsd: 0
    },
    modelSnapshot: configuredModelSnapshot,
    promptBuilder,
    qualityGovernance: governance.evidence,
    artReadiness: initialArtReadiness
  }
  if (anchorReferences) attemptResult.anchorReferences = anchorReferences
  if (anchorGeneration) attemptResult.anchorGeneration = anchorGeneration
  const providerAnchorStages = getProviderAnchorStages(anchorGeneration)
  const keyframeSpriteRowStages = keyframeSpriteRow
    ? (Array.isArray(keyframeSpriteRow.stages)
        ? keyframeSpriteRow.stages.filter(Boolean)
        : [keyframeSpriteRow.finalStage].filter(Boolean))
    : []
  if (providerAnchorStages.length > 0 || keyframeSpriteRowStages.length > 0) {
    attemptResult.generationStages = [
      ...providerAnchorStages,
      ...keyframeSpriteRowStages
    ]
  }
  if (canonicalSingleAction && keyframeSpriteRow == null) {
    const actionId = createSafeFileSegment(firstActionForReference?.actionId, 'action')
    const error = new Error(
      `Creator Studio keyframe sprite row could not be prepared for ${actionId}; provider complete sprite rows are required for deliverable action generation.`
    )
    error.keyframeSpriteRow = {
      ok: false,
      actionId,
      error: 'keyframe sprite row reference could not be prepared'
    }
    const partialGenerationStages = providerAnchorStages
    error.partialGenerationResult = {
      ...attemptResult,
      artReadiness: resolveProviderArtReadinessForModels({
        settings,
        models: getSuccessfulGenerationModels({ stages: partialGenerationStages }),
        governance,
        approvals: providerArtApprovals
      }),
      outputs: [],
      generationStages: partialGenerationStages,
      keyframeSpriteRow: error.keyframeSpriteRow,
      ...(anchorReferences ? { anchorReferences } : {}),
      ...(anchorGeneration ? { anchorGeneration } : {})
    }
    throw error
  }
  if (keyframeSpriteRow && keyframeSpriteRow.ok === false) {
    const actionId = createSafeFileSegment(firstActionForReference?.actionId, 'action')
    const detail = String(keyframeSpriteRow.error || 'Creator Studio keyframe sprite row generation failed')
    const error = new Error(
      canonicalSingleAction
        ? `Creator Studio keyframe sprite row could not be prepared for ${actionId}; provider complete sprite rows are required for deliverable action generation. Provider error: ${detail}`
        : detail
    )
    error.keyframeSpriteRow = {
      ok: false,
      actionId: keyframeSpriteRow.actionId,
      promptRelativePath: keyframeSpriteRow.promptRelativePath,
      error: keyframeSpriteRow.error || '',
      keyframes: Array.isArray(keyframeSpriteRow.keyframes) ? keyframeSpriteRow.keyframes : [],
      ...(keyframeSpriteRow.referenceBoard ? { referenceBoard: keyframeSpriteRow.referenceBoard } : {})
    }
    const partialGenerationStages = [
      ...providerAnchorStages,
      ...keyframeSpriteRowStages
    ]
    error.partialGenerationResult = {
      ...attemptResult,
      artReadiness: resolveProviderArtReadinessForModels({
        settings,
        models: getSuccessfulGenerationModels({ stages: partialGenerationStages }),
        governance,
        approvals: providerArtApprovals
      }),
      conditioning: createKeyframeSpriteRowConditioningSummary({
        model: configuredModelSnapshot.model,
        referenceImages: keyframeSpriteRow.referenceImages,
        promptCompiler: keyframeSpriteRow.promptCompiler
      }),
      outputs: [],
      generationStages: partialGenerationStages,
      keyframeSpriteRow: error.keyframeSpriteRow,
      ...(anchorReferences ? { anchorReferences } : {}),
      ...(anchorGeneration ? { anchorGeneration } : {})
    }
    throw error
  }
  if (keyframeSpriteRow?.ok) {
    const keyframeArtReadiness = resolveProviderArtReadinessForModels({
      settings,
      models: getSuccessfulGenerationModels({
        primaryModel: keyframeSpriteRow.model || configuredModelSnapshot.model,
        stages: keyframeSpriteRowStages
      }),
      governance,
      approvals: providerArtApprovals
    })
    return {
      ...attemptResult,
      artReadiness: keyframeArtReadiness,
      outputs: keyframeSpriteRow.output ? [keyframeSpriteRow.output] : [],
      ok: Boolean(keyframeSpriteRow.output),
      requestId: '',
      provider: String(settings.provider || 'openai-compatible'),
      generatedAt: new Date().toISOString(),
      model: keyframeSpriteRow.model || configuredModelSnapshot.model,
      modelAttempts: keyframeSpriteRow.modelAttempts || [],
      generationStages: [
        ...providerAnchorStages,
        ...keyframeSpriteRowStages
      ],
      keyframeSpriteRow: {
        ok: true,
        actionId: keyframeSpriteRow.actionId,
        outputRelativePath: keyframeSpriteRow.output?.dataRelativePath || '',
        promptRelativePath: keyframeSpriteRow.promptRelativePath,
        model: keyframeSpriteRow.model,
        keyframes: Array.isArray(keyframeSpriteRow.keyframes) ? keyframeSpriteRow.keyframes : [],
        ...(keyframeSpriteRow.referenceBoard ? { referenceBoard: keyframeSpriteRow.referenceBoard } : {})
      },
      ...(anchorReferences ? { anchorReferences } : {}),
      ...(anchorGeneration ? { anchorGeneration } : {})
    }
  }
  let response
  let selectedModel = configuredModelSnapshot.model
  let modelAttempts = []
  let baseStageTimeoutMs = requestedTimeoutMs
  try {
    baseStageTimeoutMs = resolveGenerationStageTimeout({ requestedTimeoutMs, deadlineMs: generationDeadlineMs })
    const generationAttempt = await generateWithModelFallback({
      settings,
      preferredModel: configuredModelSnapshot.model,
      prompt: providerPrompt,
      promptCompiler: promptBuild.promptCompiler,
      buildPromptForModel,
      constraints: resolveCompiledPromptConstraints(promptBuild),
      requestedTimeoutMs: baseStageTimeoutMs,
      referenceImages,
      runId: run.runId,
      traceContext: { runId: run.runId, actionId: firstActionForReference?.actionId || '', stage: 'final-image' },
      dataRelativeDir: `runs/${run.runId}/frames/base`
    })
    response = generationAttempt.response
    selectedModel = generationAttempt.selectedModel
    modelAttempts = generationAttempt.attempts
  } catch (error) {
    const failedAttempts = Array.isArray(error?.modelAttempts) ? error.modelAttempts : modelAttempts
    const failedFinalStage = createProviderGenerationStage({
      stage: 'final-image',
      ok: false,
      referenceImages,
      timeoutMs: baseStageTimeoutMs,
      durationMs: sumAttemptDurationsMs(failedAttempts),
      model: configuredModelSnapshot.model,
      modelAttempts: failedAttempts,
      qualityProfile,
      error: error?.message || error
    })
    if (error && typeof error === 'object') {
      const partialGenerationStages = [
        ...providerAnchorStages,
        failedFinalStage
      ]
      error.partialGenerationResult = {
        ...attemptResult,
        artReadiness: resolveProviderArtReadinessForModels({
          settings,
          models: getSuccessfulGenerationModels({ stages: partialGenerationStages }),
          governance,
          approvals: providerArtApprovals
        }),
        modelAttempts: failedAttempts,
        generationStages: partialGenerationStages
      }
    }
    throw error
  }

  const modelSnapshot = {
    ...configuredModelSnapshot,
    model: selectedModel
  }
  const artReadiness = resolveProviderArtReadinessForModels({
    settings,
    models: getSuccessfulGenerationModels({
      primaryModel: selectedModel,
      stages: providerAnchorStages
    }),
    governance,
    approvals: providerArtApprovals
  })
  const result = {
    ...attemptResult,
    ...response.result,
    conditioning: response?.result?.conditioning || defaultConditioning,
    qualityGovernance: governance.evidence,
    artReadiness,
    modelSnapshot,
    promptBuilder,
    model: selectedModel,
    modelAttempts,
    generationStages: [
      ...providerAnchorStages,
      createProviderGenerationStage({
        stage: 'final-image',
        ok: true,
        referenceImages,
        timeoutMs: baseStageTimeoutMs,
        durationMs: sumAttemptDurationsMs(modelAttempts),
        model: selectedModel,
        modelAttempts,
        outputCount: Array.isArray(response?.result?.outputs) ? response.result.outputs.length : 0,
        qualityProfile
      })
    ],
    ...(anchorReferences ? { anchorReferences } : {}),
    ...(anchorGeneration ? { anchorGeneration } : {})
  }

  return result
}

module.exports = {
  generateViaHostModelBridge
}
