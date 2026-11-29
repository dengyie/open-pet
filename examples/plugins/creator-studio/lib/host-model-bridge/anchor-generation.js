// Generate character/action anchors and retain candidate selection evidence.

const { getDefaultQualityProfile, createQualityProfileEvidence } = require('../pet-generation-quality-profile')
const { createSafeRelativePath, createProviderReferenceContractError } = require('./references')
const { roundMetric, readImageMaskMetrics } = require('./image-preparation')
const { summarizeActionAnchorMetrics, scoreActionAnchorMetrics } = require('./image-quality')
const path = require('path')
const fs = require('fs')
const { buildActionAnchorPrompt, buildCharacterAnchorPrompt } = require('../anchor-prompt-builder')
const { buildAnchorReferenceBoard } = require('../anchor-reference-board')
const { normalizeModelName, sha256File, createCandidateFileSegment, DEFAULT_CONSTRAINTS, resolveProviderAppearanceIntent, writeAnchorPromptFile, resolveCompiledPromptConstraints, getFirstExistingOutput, writeJsonFile, generateWithModelFallback, resolveAnchorCharacterBrief, shouldSkipCharacterAnchorForActions, createAnchorRecordFromOutput, sumAttemptDurationsMs, shouldGenerateActionAnchors, getRunActions, createSafeFileSegment, shouldUseDirectSourceBoardForActionAnchor } = require('./generation-records')

const DIRECT_SOURCE_ACTION_ANCHOR_CANDIDATE_COUNT = 3

const ACTION_ANCHOR_CANDIDATE_VARIANTS = Object.freeze([
  {
    id: 'source-faithful-key-pose',
    requestedChanges: ['preserve every visible face, eye, color, and marking detail while making the requested pose immediately readable']
  },
  {
    id: 'clean-cutout-motion-readable',
    requestedChanges: ['use a clean full-body silhouette with a strong readable action pose and an unchanged body root']
  },
  {
    id: 'identity-locked-desktop-sprite',
    requestedChanges: ['keep the full body centered with a stable lower-center root, exact material detail, and one obvious moving part']
  }
])

const createCandidateSelectionSummary = ({
  candidates,
  selectedCandidate,
  qualityProfile = getDefaultQualityProfile()
}) => ({
  version: 1,
  mode: 'direct-source-action-anchor-multi-candidate',
  candidateCount: candidates.length,
  minAcceptableScore: qualityProfile.keyframe.minActionAnchorScore,
  qualityProfile: createQualityProfileEvidence(qualityProfile),
  selectedCandidateId: selectedCandidate?.candidateId || '',
  selectedCandidateRelativePath: createSafeRelativePath(selectedCandidate?.relativePath),
  selectedScore: roundMetric(selectedCandidate?.score, 2),
  acceptable: Number(selectedCandidate?.score || 0) >= qualityProfile.keyframe.minActionAnchorScore,
  candidates: candidates.map((candidate) => ({
    candidateId: candidate.candidateId,
    promptRelativePath: createSafeRelativePath(candidate.promptRelativePath),
    outputRelativePath: createSafeRelativePath(candidate.relativePath),
    model: normalizeModelName(candidate.model),
    ok: Boolean(candidate.ok),
    score: roundMetric(candidate.score, 2),
    acceptable: Number(candidate.score || 0) >= qualityProfile.keyframe.minActionAnchorScore,
    selected: candidate.candidateId === selectedCandidate?.candidateId,
    metrics: summarizeActionAnchorMetrics(candidate.metrics),
    ...(candidate.error ? { error: String(candidate.error).slice(0, 240) } : {})
  }))
})

const materializeSelectedActionAnchorCandidate = ({ dataDir, runId, actionId, selectedCandidate }) => {
  const stableRelativeDir = path.join('runs', runId, 'anchors', 'actions', `${actionId}-anchor`).replace(/\\/g, '/')
  const stableRelativePath = path.join(stableRelativeDir, '0001.png').replace(/\\/g, '/')
  const stablePath = path.join(dataDir, stableRelativePath)
  fs.mkdirSync(path.dirname(stablePath), { recursive: true })
  fs.copyFileSync(path.join(dataDir, selectedCandidate.relativePath), stablePath)
  return {
    dataRelativePath: stableRelativePath,
    mimeType: selectedCandidate.mimeType || 'image/png',
    sha256: sha256File(stablePath)
  }
}

const generateDirectSourceActionAnchorCandidateSet = async ({
  dataDir,
  run,
  settings,
  selectedModel,
  requestedTimeoutMs,
  actionId,
  action,
  actionReferenceImage,
  qualityGuidance = null,
  qualityProfile = getDefaultQualityProfile(),
  generateWithFallbackImpl
}) => {
  const referenceMetrics = await readImageMaskMetrics(actionReferenceImage.path)
  const candidates = []
  const candidateVariants = ACTION_ANCHOR_CANDIDATE_VARIANTS.slice(0, DIRECT_SOURCE_ACTION_ANCHOR_CANDIDATE_COUNT)
  for (const [index, candidateVariant] of candidateVariants.entries()) {
    const candidateId = candidateVariant.id
    const candidateSegment = createCandidateFileSegment(index, candidateId)
    const candidatePromptBuild = buildActionAnchorPrompt({
      referenceRole: actionReferenceImage.role,
      action,
      qualityGuidance,
      canvas: DEFAULT_CONSTRAINTS,
      appearanceIntent: resolveProviderAppearanceIntent(run),
      strategyId: candidateVariant.id,
      requestedChanges: candidateVariant.requestedChanges
    })
    const prompt = candidatePromptBuild.prompt
    const promptFile = writeAnchorPromptFile({
      dataDir,
      relativePath: path.join(
        'runs',
        run.runId,
        'prompts',
        'anchors',
        'actions',
        `${actionId}-anchor-candidates`,
        `${candidateSegment}.md`
      ).replace(/\\/g, '/'),
      prompt
    })
    try {
      const attempt = await generateWithFallbackImpl({
        settings,
        preferredModel: selectedModel,
        model: selectedModel,
        prompt,
        promptCompiler: candidatePromptBuild.promptCompiler,
        constraints: resolveCompiledPromptConstraints(candidatePromptBuild),
        requestedTimeoutMs,
        referenceImages: [actionReferenceImage],
        runId: run.runId,
        dataRelativeDir: path.join(
          'runs',
          run.runId,
          'anchors',
          'actions',
          `${actionId}-anchor-candidates`,
          candidateSegment
        ).replace(/\\/g, '/')
      })
      const output = getFirstExistingOutput({ dataDir, response: attempt.response })
      if (!output) throw new Error(`Creator Studio action anchor candidate ${candidateId} returned no outputs for ${actionId}`)
      const relativePath = createSafeRelativePath(output.dataRelativePath)
      const metrics = await readImageMaskMetrics(path.join(dataDir, relativePath))
      const score = scoreActionAnchorMetrics({ metrics, referenceMetrics, action, qualityProfile })
      candidates.push({
        candidateId,
        ok: true,
        relativePath,
        mimeType: output.mimeType || 'image/png',
        sha256: output.sha256 || '',
        promptRelativePath: promptFile.relativePath,
        model: attempt.selectedModel,
        attempts: (Array.isArray(attempt.attempts) ? attempt.attempts : []).map((entry) => ({
          ...entry,
          candidateId
        })),
        metrics,
        score
      })
    } catch (error) {
      candidates.push({
        candidateId,
        ok: false,
        relativePath: '',
        promptRelativePath: promptFile.relativePath,
        model: selectedModel,
        attempts: (Array.isArray(error?.modelAttempts) ? error.modelAttempts : []).map((entry) => ({
          ...entry,
          candidateId
        })),
        metrics: null,
        score: 0,
        error: error?.message || error
      })
    }
  }

  const successfulCandidates = candidates.filter((candidate) => candidate.ok && candidate.relativePath)
  if (successfulCandidates.length === 0) {
    const error = new Error(`Creator Studio action anchor generation returned no usable candidates for ${actionId}`)
    error.modelAttempts = candidates.flatMap((candidate) => candidate.attempts || [])
    throw error
  }
  const selectedCandidate = successfulCandidates
    .slice()
    .sort((left, right) => Number(right.score || 0) - Number(left.score || 0))[0]
  const selectionSummary = createCandidateSelectionSummary({
    candidates,
    selectedCandidate,
    qualityProfile
  })
  const selectionRelativePath = path.join(
    'runs',
    run.runId,
    'anchors',
    'actions',
    `${actionId}-anchor`,
    'selection.json'
  ).replace(/\\/g, '/')
  writeJsonFile(path.join(dataDir, selectionRelativePath), selectionSummary)
  const selection = {
    ...selectionSummary,
    metadataRelativePath: selectionRelativePath
  }
  if (!selection.acceptable) {
    const error = new Error(
      `Creator Studio action anchor candidate selection for ${actionId} scored ${selection.selectedScore} below the minimum acceptable score ${qualityProfile.keyframe.minActionAnchorScore}; see ${selectionRelativePath}`
    )
    error.modelAttempts = candidates.flatMap((candidate) => candidate.attempts || [])
    error.candidateSelection = selection
    throw error
  }

  const stableOutput = materializeSelectedActionAnchorCandidate({
    dataDir,
    runId: run.runId,
    actionId,
    selectedCandidate
  })

  return {
    output: stableOutput,
    promptRelativePath: selectedCandidate.promptRelativePath,
    model: selectedCandidate.model,
    attempts: candidates.flatMap((candidate) => candidate.attempts || []),
    selection
  }
}

const generateAnchorReferences = async ({
  dataDir,
  run,
  settings = {},
  selectedModel = '',
  requestedTimeoutMs,
  originalReferenceImages = [],
  qualityProfile = getDefaultQualityProfile(),
  qualityGuidance = null,
  generateWithFallbackImpl = generateWithModelFallback
}) => {
  const references = Array.isArray(originalReferenceImages) ? originalReferenceImages.filter(Boolean) : []
  if (!dataDir || !run?.runId) throw new Error('Creator Studio anchor generation context is invalid')
  if (references.length === 0) {
    throw createProviderReferenceContractError(
      'reference_image_required',
      'Creator Studio anchor generation requires a local reference image'
    )
  }

  const characterBrief = resolveAnchorCharacterBrief(run)
  const compositeBoard = await buildAnchorReferenceBoard({
    dataDir,
    runId: run.runId,
    sourceReferences: references,
    characterBrief,
    qualityProfile,
    qualityGuidance
  })
  const stages = [{
    stage: 'composite-reference-board',
    referenceRole: references.length === 1
      ? String(references[0]?.role || 'canonical-reference')
      : 'multiple-source-references',
    referenceRoles: references.map((reference) => String(reference?.role || 'reference-image')),
    outputRelativePath: compositeBoard.relativePath,
    metadataRelativePath: compositeBoard.metadataRelativePath,
    sourceCount: compositeBoard.sourceCount,
    renderedSourceCount: compositeBoard.renderedSourceCount,
    qualityProfile: createQualityProfileEvidence(qualityProfile)
  }]
  const compositeReferenceImage = {
    path: compositeBoard.path,
    fileName: path.basename(compositeBoard.relativePath),
    relativePath: compositeBoard.relativePath,
    metadataRelativePath: compositeBoard.metadataRelativePath,
    role: 'composite-reference-board'
  }

  let characterAnchor = null
  if (!shouldSkipCharacterAnchorForActions(run)) {
    const characterPromptBuild = buildCharacterAnchorPrompt({
      appearanceIntent: resolveProviderAppearanceIntent(run),
      referenceRole: 'composite-reference-board',
      qualityGuidance,
      canvas: DEFAULT_CONSTRAINTS
    })
    const characterPromptFile = writeAnchorPromptFile({
      dataDir,
      relativePath: path.join('runs', run.runId, 'prompts', 'anchors', 'character-anchor.md').replace(/\\/g, '/'),
      prompt: characterPromptBuild.prompt
    })
    const characterAttempt = await generateWithFallbackImpl({
      settings,
      preferredModel: selectedModel,
      model: selectedModel,
      prompt: characterPromptBuild.prompt,
      promptCompiler: characterPromptBuild.promptCompiler,
      constraints: resolveCompiledPromptConstraints(characterPromptBuild),
      requestedTimeoutMs,
      referenceImages: [compositeReferenceImage],
      runId: run.runId,
      traceContext: { runId: run.runId, stage: 'character-anchor' },
      dataRelativeDir: path.join('runs', run.runId, 'anchors', 'character-anchor').replace(/\\/g, '/')
    })
    const characterOutput = getFirstExistingOutput({ dataDir, response: characterAttempt.response })
    if (!characterOutput) throw new Error('Creator Studio character anchor generation returned no outputs')
    characterAnchor = createAnchorRecordFromOutput({
      output: characterOutput,
      role: 'character-anchor',
      promptRelativePath: characterPromptFile.relativePath,
      model: characterAttempt.selectedModel,
      modelAttempts: characterAttempt.attempts
    })
  }
  if (characterAnchor) {
    stages.push({
      stage: 'character-anchor',
      ok: true,
      referenceRole: 'composite-reference-board',
      referenceRoles: ['composite-reference-board'],
      timeoutMs: Math.max(0, Number(requestedTimeoutMs) || 0),
      durationMs: sumAttemptDurationsMs(characterAnchor.modelAttempts),
      outputRelativePath: characterAnchor.relativePath,
      promptRelativePath: characterAnchor.promptRelativePath,
      model: characterAnchor.model,
      modelAttempts: characterAnchor.modelAttempts,
      outputCount: 1,
      qualityProfile: createQualityProfileEvidence(qualityProfile)
    })
  }

  const actionAnchors = []
  const finalActionBoards = []
  if (shouldGenerateActionAnchors(run) && (characterAnchor || shouldSkipCharacterAnchorForActions(run))) {
    const characterReferenceImage = {
      path: characterAnchor ? path.join(dataDir, characterAnchor.relativePath) : compositeReferenceImage.path,
      fileName: characterAnchor ? (characterAnchor.fileName || 'character-anchor.png') : compositeReferenceImage.fileName,
      relativePath: characterAnchor ? characterAnchor.relativePath : compositeReferenceImage.relativePath,
      metadataRelativePath: characterAnchor ? '' : compositeReferenceImage.metadataRelativePath,
      role: characterAnchor ? 'character-anchor' : 'source-action-reference-board'
    }
    for (const action of getRunActions(run)) {
      const actionId = createSafeFileSegment(action?.actionId, 'action')
      const actionReferenceImage = shouldUseDirectSourceBoardForActionAnchor(action)
        ? {
            ...compositeReferenceImage,
            role: 'source-action-reference-board'
          }
        : characterReferenceImage
      const actionReferenceRole = actionReferenceImage.role
      const actionPromptBuild = buildActionAnchorPrompt({
        appearanceIntent: resolveProviderAppearanceIntent(run),
        referenceRole: actionReferenceRole,
        action,
        qualityGuidance,
        canvas: DEFAULT_CONSTRAINTS
      })
      const promptFile = writeAnchorPromptFile({
        dataDir,
        relativePath: path.join('runs', run.runId, 'prompts', 'anchors', 'actions', `${actionId}-anchor.md`).replace(/\\/g, '/'),
        prompt: actionPromptBuild.prompt
      })
      let actionOutput
      let actionModel = ''
      let actionAttempts = []
      let candidateSelection = null
      if (shouldUseDirectSourceBoardForActionAnchor(action)) {
        const candidateSet = await generateDirectSourceActionAnchorCandidateSet({
          dataDir,
          run,
          settings,
          selectedModel,
          requestedTimeoutMs,
          actionId,
          action,
          actionReferenceImage,
          qualityGuidance,
          qualityProfile,
          generateWithFallbackImpl
        })
        actionOutput = candidateSet.output
        actionModel = candidateSet.model
        actionAttempts = candidateSet.attempts
        candidateSelection = candidateSet.selection
      } else {
        const actionAttempt = await generateWithFallbackImpl({
          settings,
          preferredModel: selectedModel,
          model: selectedModel,
          prompt: actionPromptBuild.prompt,
          promptCompiler: actionPromptBuild.promptCompiler,
          constraints: resolveCompiledPromptConstraints(actionPromptBuild),
          requestedTimeoutMs,
          referenceImages: [actionReferenceImage],
          runId: run.runId,
          traceContext: { runId: run.runId, actionId, stage: 'action-anchor' },
          dataRelativeDir: path.join('runs', run.runId, 'anchors', 'actions', `${actionId}-anchor`).replace(/\\/g, '/')
        })
        actionOutput = getFirstExistingOutput({ dataDir, response: actionAttempt.response })
        actionModel = actionAttempt.selectedModel
        actionAttempts = actionAttempt.attempts
      }
      if (!actionOutput) throw new Error(`Creator Studio action anchor generation returned no outputs for ${actionId}`)
      const actionAnchor = createAnchorRecordFromOutput({
        output: actionOutput,
        role: 'action-anchor',
        actionId,
        promptRelativePath: promptFile.relativePath,
        model: actionModel,
        modelAttempts: actionAttempts
      })
      if (actionAnchor) {
        if (candidateSelection) {
          actionAnchor.metadataRelativePath = candidateSelection.metadataRelativePath
          actionAnchor.candidateSelection = candidateSelection
        }
        actionAnchors.push(actionAnchor)
        stages.push({
          stage: 'action-anchor',
          actionId,
          ok: true,
          referenceRole: actionReferenceRole,
          referenceRoles: [actionReferenceRole],
          timeoutMs: Math.max(0, Number(requestedTimeoutMs) || 0),
          durationMs: sumAttemptDurationsMs(actionAnchor.modelAttempts),
          outputRelativePath: actionAnchor.relativePath,
          promptRelativePath: actionAnchor.promptRelativePath,
          model: actionAnchor.model,
          modelAttempts: actionAnchor.modelAttempts,
          outputCount: 1,
          qualityProfile: createQualityProfileEvidence(qualityProfile),
          ...(candidateSelection ? { candidateSelection } : {})
        })
        const finalActionBoard = await buildAnchorReferenceBoard({
          dataDir,
          runId: run.runId,
          sourceReferences: [
            ...references.map((reference, referenceIndex) => ({
              ...reference,
              role: referenceIndex === 0
                ? 'source-identity-reference'
                : 'source-identity-supplemental-reference'
            })),
            {
              path: path.join(dataDir, actionAnchor.relativePath),
              fileName: actionAnchor.fileName || `${actionId}-anchor.png`,
              relativePath: actionAnchor.relativePath,
              role: 'action-pose-reference'
            }
          ],
          characterBrief: [
            characterBrief,
            `Action ${actionId}: source identity panel is authoritative; action pose panel is motion guidance only.`
          ].filter(Boolean).join(' '),
          outputRelativeDir: path.join('runs', run.runId, 'inputs', 'anchors', 'actions').replace(/\\/g, '/'),
          boardRole: 'final-action-reference-board',
          fileBaseName: `${actionId}-final-reference-board`,
          qualityProfile,
          qualityGuidance,
          actionId
        })
        const finalActionBoardRecord = {
          actionId,
          role: finalActionBoard.role,
          relativePath: finalActionBoard.relativePath,
          metadataRelativePath: finalActionBoard.metadataRelativePath,
          fileName: path.basename(finalActionBoard.relativePath)
        }
        finalActionBoards.push(finalActionBoardRecord)
        stages.push({
          stage: 'final-action-reference-board',
          actionId,
          referenceRole: 'source-identity-reference',
          referenceRoles: ['source-identity-reference', 'action-pose-reference'],
          outputRelativePath: finalActionBoardRecord.relativePath,
          metadataRelativePath: finalActionBoardRecord.metadataRelativePath,
          sourceCount: finalActionBoard.sourceCount,
          renderedSourceCount: finalActionBoard.renderedSourceCount,
          qualityProfile: createQualityProfileEvidence(qualityProfile)
        })
      }
    }
  }

  return {
    anchorReferences: {
      version: 1,
      sourcePriority: 'image-first',
      compositeBoard: {
        role: compositeBoard.role,
        relativePath: compositeBoard.relativePath,
        metadataRelativePath: compositeBoard.metadataRelativePath,
        fileName: path.basename(compositeBoard.relativePath)
      },
      characterAnchor,
      actionAnchors,
      finalActionBoards
    },
    anchorGeneration: {
      skipped: false,
      characterAnchorModel: characterAnchor?.model || '',
      actionAnchorCount: actionAnchors.length,
      stages
    }
  }
}

module.exports = {
  generateAnchorReferences
}
