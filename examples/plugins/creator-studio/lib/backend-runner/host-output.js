// Materialize host generation results into durable run artifacts.

const path = require('path')
const { createCreatorStudioMetadata, writeZip, sha256 } = require('../fake-hatch-pet')
const fs = require('fs')
const { loadPetGenerationGovernance } = require('../pet-generation-governance')
const { buildRealAtlasFromGeneratedImage } = require('../real-atlas-builder')
const { buildCanonicalActionFramesFromGeneratedImage } = require('../action-frame-builder')
const { readRun, writeRun } = require('../run-store')
const { assertActionFrameQaPassed } = require('../action-frame-qa')

const writeHostGeneratedStandardOutputs = async ({ dataDir, run, generationResult, now }) => {
  const runDir = path.join(dataDir, 'runs', run.runId)
  const outputDir = path.join(runDir, 'outputs')
  const qaDir = path.join(runDir, 'qa')
  const creatorStudio = createCreatorStudioMetadata(run)
  const firstOutput = Array.isArray(generationResult.outputs) ? generationResult.outputs[0] : null

  fs.mkdirSync(outputDir, { recursive: true })
  fs.mkdirSync(qaDir, { recursive: true })
  const governance = loadPetGenerationGovernance()
  const atlas = await buildRealAtlasFromGeneratedImage({
    dataDir,
    generationResult,
    outputDir,
    qaDir,
    officialRows: generationResult.officialRows || null,
    qualityProfile: governance.qualityProfile
  })
  if (atlas.previewOnly) {
    return {
      outputDir,
      bundlePath: '',
      sha256: '',
      qaPath: atlas.atlasQaPath,
      sourceQaPath: atlas.sourceQaPath,
      previewPath: atlas.previewPath,
      previewOnly: true
    }
  }
  fs.writeFileSync(path.join(outputDir, 'pet.json'), `${JSON.stringify({
    id: run.petId,
    displayName: run.input.petName,
    description: run.input.prompt || `A generated OpenPet pet named ${run.input.petName}.`,
    spritesheetPath: 'spritesheet.webp',
    ...(atlas.basicActions ? {
      requiredActionIds: atlas.basicActions.requiredRealActionIds,
      availableActionIds: atlas.basicActions.availableActionIds,
      omittedActionIds: atlas.basicActions.omittedActionIds,
      actionAvailability: atlas.basicActions.actionAvailability
    } : {}),
    ...(creatorStudio ? { creatorStudio } : {}),
    generatedImage: firstOutput || null,
    imageGeneration: {
      backend: generationResult.backend,
      model: generationResult.model,
      ...(generationResult.modelSnapshot ? { modelSnapshot: generationResult.modelSnapshot } : {}),
      generatedAt: generationResult.generatedAt || now()
    }
  }, null, 2)}\n`)
  if (creatorStudio) {
    fs.writeFileSync(path.join(qaDir, 'action-generation-task.json'), `${JSON.stringify({
      ok: true,
      ...creatorStudio
    }, null, 2)}\n`)
  }
  const bundlePath = path.join(outputDir, `${run.petId}.codex-pet.zip`)
  writeZip(outputDir, bundlePath)
  return {
    outputDir,
    bundlePath,
    sha256: sha256(bundlePath),
    qaPath: atlas.atlasQaPath,
    sourceQaPath: atlas.sourceQaPath,
    actionTaskQaPath: creatorStudio ? path.join(qaDir, 'action-generation-task.json') : ''
  }
}

const isHostGeneratedSingleActionRun = (run) => (
  run.generationTask?.mode === 'single-action' &&
  Array.isArray(run.generationTask.actions) &&
  run.generationTask.actions.length > 0
)

const getActionFrameBuilder = () => buildCanonicalActionFramesFromGeneratedImage

const persistGeneratedImageAttempt = ({ dataDir, run, generationResult, now }) => {
  const currentRun = readRun({ dataDir, runId: run.runId })
  const promptPreviewText = String(generationResult?.promptBuilder?.promptPreview?.text || '')
  if (promptPreviewText) {
    fs.writeFileSync(path.join(dataDir, 'runs', run.runId, 'inputs', 'provider-prompt.md'), `${promptPreviewText}\n`)
  }
  const nextRun = {
    ...currentRun,
    updatedAt: now(),
    artifacts: {
      ...currentRun.artifacts,
      generatedImage: generationResult,
      ...(generationResult?.anchorReferences ? { anchorReferences: generationResult.anchorReferences } : {})
    },
    ...(generationResult.modelSnapshot ? { modelSnapshot: generationResult.modelSnapshot } : {})
  }
  writeRun({ dataDir, run: nextRun })
  return nextRun
}

const createFailedGenerationAttempt = ({ generationResult, error, failedAt }) => {
  if (!generationResult || typeof generationResult !== 'object') return null
  return {
    ...generationResult,
    outputs: Array.isArray(generationResult.outputs) ? generationResult.outputs : [],
    failure: {
      message: String(error?.message || 'Creator Studio generation failed'),
      backend: String(error?.backend || generationResult.backend || ''),
      state: String(error?.state || 'failed')
    },
    failedAt
  }
}

const buildHostGeneratedActionOutput = async ({ dataDir, run, generationResult, now }) => {
  const completedAt = now()
  const action = run.generationTask.actions[0]
  const runDir = path.join(dataDir, 'runs', run.runId)
  const framesDir = path.join(runDir, 'frames', 'actions', action.actionId)
  const qaDir = path.join(runDir, 'qa')
  const actionFrames = await getActionFrameBuilder(action)({
    dataDir,
    generationResult,
    action,
    outputFramesDir: framesDir,
    qaDir
  })
  const actionFrameArtifact = {
    actionId: actionFrames.actionId,
    name: action.name,
    framesDir: actionFrames.framesDir,
    qa: actionFrames.qaPath,
    contactSheet: actionFrames.contactSheetPath,
    frameCount: actionFrames.frameCount,
    frameWidth: actionFrames.frameWidth,
    frameHeight: actionFrames.frameHeight,
    triggerProposal: action.triggerProposal || { type: 'unbound' }
  }
  assertActionFrameQaPassed({
    dataDir,
    actionFrames: actionFrameArtifact,
    operation: 'review'
  })
  const nextRun = {
    ...run,
    status: 'ready_for_review',
    currentStep: 'review',
    updatedAt: completedAt,
    artifacts: {
      ...run.artifacts,
      actionFrames: actionFrameArtifact,
      generatedImage: generationResult
    },
    ...(generationResult.modelSnapshot ? { modelSnapshot: generationResult.modelSnapshot } : {}),
    reviewStatus: 'pending',
    error: ''
  }
  return {
    outputDir: framesDir,
    bundlePath: '',
    sha256: '',
    run: nextRun
  }
}

const buildHostGeneratedRunOutput = async ({ dataDir, run, generationResult, now }) => {
  const completedAt = now()
  const standardOutput = await writeHostGeneratedStandardOutputs({ dataDir, run, generationResult, now })
  if (standardOutput.previewOnly) {
    const nextRun = {
      ...run,
      status: 'ready_for_review',
      currentStep: 'review',
      updatedAt: completedAt,
      artifacts: {
        ...run.artifacts,
        outputDir: standardOutput.outputDir,
        basePreview: standardOutput.previewPath,
        qa: standardOutput.qaPath,
        sourceImageQa: standardOutput.sourceQaPath,
        generatedImage: generationResult
      },
      reviewStatus: 'pending',
      error: ''
    }
    return { outputDir: standardOutput.outputDir, bundlePath: '', sha256: '', run: nextRun }
  }
  const nextRun = {
    ...run,
    status: 'ready_for_review',
    currentStep: 'review',
    updatedAt: completedAt,
    artifacts: {
      ...run.artifacts,
      outputDir: standardOutput.outputDir,
      petJson: path.join(standardOutput.outputDir, 'pet.json'),
      spritesheet: path.join(standardOutput.outputDir, 'spritesheet.webp'),
      bundle: standardOutput.bundlePath,
      qa: standardOutput.qaPath,
      sourceImageQa: standardOutput.sourceQaPath,
      ...(standardOutput.actionTaskQaPath ? { actionTaskQa: standardOutput.actionTaskQaPath } : {}),
      generatedImage: generationResult
    },
    ...(generationResult.modelSnapshot ? { modelSnapshot: generationResult.modelSnapshot } : {}),
    reviewStatus: 'pending',
    error: ''
  }
  return {
    outputDir: standardOutput.outputDir,
    bundlePath: standardOutput.bundlePath,
    sha256: standardOutput.sha256,
    run: nextRun
  }
}

module.exports = {
  persistGeneratedImageAttempt,
  isHostGeneratedSingleActionRun,
  buildHostGeneratedActionOutput,
  buildHostGeneratedRunOutput,
  createFailedGenerationAttempt
}
