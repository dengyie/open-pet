const fs = require('fs')
const path = require('path')
const { assertRunActionFrameQaPassed } = require('../lib/action-frame-qa')
const { sanitizeCreativeBrief } = require('../lib/openpet-prompt-builder')
const { FIXTURE_BACKEND, normalizeCreatorBackend, usesHostProviderBackend } = require('../lib/backend-mode')
const { createPlaybackDiagnostics } = require('../lib/action-frame-playback')
const { OFFICIAL_FULL_PET_ACTION_IDS } = require('../lib/full-pet-row-contract')
const { canResumeRunningMirrorPackaging, hasRejectedRunningPair, readActionCheckpoints } = require('../lib/full-pet-action-checkpoints')
const {
  assertPathInsideDataDir,
  normalizeRelativeArtifactPath,
  readJsonArtifact,
  resolveDataRelativeArtifactPath,
  toDataRelativePath
} = require('./studio-http-helpers')

const OFFICIAL_FULL_PET_ACTION_ID_SET = new Set(OFFICIAL_FULL_PET_ACTION_IDS)

const escapeRegExp = (value) => String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

const toPublicLogString = ({ dataDir, value }) => {
  const text = String(value || '')
  if (!dataDir || !text) return text
  if (path.isAbsolute(text)) {
    const relative = toDataRelativePath({ dataDir, targetPath: text })
    if (relative) return relative
  }
  const normalizedRoot = path.resolve(String(dataDir)).split(path.sep).join('/')
  const normalizedText = text.replace(/\\/g, '/')
  const rootPattern = new RegExp(escapeRegExp(normalizedRoot), process.platform === 'win32' ? 'gi' : 'g')
  return rootPattern.test(normalizedText)
    ? normalizedText.replace(rootPattern, 'OPENPET_DATA_DIR')
    : text
}

const createPublicText = ({ dataDir, value }) => sanitizeCreativeBrief(toPublicLogString({ dataDir, value }))

const createPublicLogValue = ({ dataDir, value }) => {
  if (typeof value === 'string') return createPublicText({ dataDir, value })
  if (Array.isArray(value)) return value.map((entry) => createPublicLogValue({ dataDir, value: entry }))
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, entry]) => [
      key,
      createPublicLogValue({ dataDir, value: entry })
    ]))
  }
  return value
}

const createPublicLogEntry = ({ dataDir, entry }) => createPublicLogValue({ dataDir, value: entry })

const normalizeEstimatedCostUsd = (value) => {
  const numeric = Number(value)
  if (!Number.isFinite(numeric) || numeric < 0) return null
  return numeric
}

const formatEstimatedCostUsd = (value) => {
  const estimatedCostUsd = normalizeEstimatedCostUsd(value)
  if (estimatedCostUsd === null) return ''
  return `$${estimatedCostUsd.toFixed(4)}`
}

const createPublicPromptPreview = ({ dataDir, promptPreview = {} }) => {
  const text = createPublicText({ dataDir, value: promptPreview.text || '' })
  return {
    text,
    truncated: Boolean(promptPreview.truncated),
    maxLength: Number(promptPreview.maxLength || text.length)
  }
}

const createPublicPromptCompiler = ({ dataDir, promptCompiler = {} }) => {
  if (!promptCompiler || typeof promptCompiler !== 'object' || Object.keys(promptCompiler).length === 0) return undefined
  return {
    version: Number(promptCompiler.promptCompilerVersion || promptCompiler.version || 0),
    taskType: createPublicText({ dataDir, value: promptCompiler.taskType || '' }),
    stage: createPublicText({ dataDir, value: promptCompiler.stage || '' }),
    width: Math.max(0, Number(promptCompiler.width) || 0),
    height: Math.max(0, Number(promptCompiler.height) || 0),
    aspectRatio: createPublicText({ dataDir, value: promptCompiler.aspectRatio || '' }),
    referenceImageCount: Math.max(0, Number(promptCompiler.referenceImageCount) || 0),
    requestedOutputCount: Math.max(0, Number(promptCompiler.requestedOutputCount) || 0),
    promptSafety: createPublicText({ dataDir, value: promptCompiler.promptSafety || '' })
  }
}

const createPublicPromptBuilder = ({ dataDir, promptBuilder = {} }) => {
  const sections = Array.isArray(promptBuilder.sections)
    ? promptBuilder.sections.map((section) => createPublicText({ dataDir, value: section }))
    : []
  const warnings = Array.isArray(promptBuilder.warnings)
    ? promptBuilder.warnings.map((warning) => createPublicText({ dataDir, value: warning }))
    : []
  return {
    version: Number(promptBuilder.version || promptBuilder.promptBuilderVersion || 0),
    mode: createPublicText({ dataDir, value: promptBuilder.mode || '' }),
    actionId: createPublicText({ dataDir, value: promptBuilder.actionId || '' }),
    sections,
    warnings,
    ...(promptBuilder.promptCompiler
      ? { promptCompiler: createPublicPromptCompiler({ dataDir, promptCompiler: promptBuilder.promptCompiler }) }
      : {}),
    promptPreview: createPublicPromptPreview({ dataDir, promptPreview: promptBuilder.promptPreview })
  }
}

const createPublicModelSnapshot = ({ dataDir, modelSnapshot = {} }) => {
  if (!modelSnapshot || typeof modelSnapshot !== 'object') return undefined
  return createPublicLogValue({ dataDir, value: modelSnapshot })
}

const createPublicConditioning = ({ dataDir, conditioning = {} }) => {
  if (!conditioning || typeof conditioning !== 'object' || Object.keys(conditioning).length === 0) return undefined
  return {
    mode: createPublicText({ dataDir, value: conditioning.mode || '' }),
    endpoint: createPublicText({ dataDir, value: conditioning.endpoint || '' }),
    referenceImageCount: Number(conditioning.referenceImageCount) || 0,
    multipartImageField: createPublicText({ dataDir, value: conditioning.multipartImageField || '' }),
    requestedOutputCount: Number(conditioning.requestedOutputCount) || 0,
    requestedTransparent: Boolean(conditioning.requestedTransparent),
    size: createPublicText({ dataDir, value: conditioning.size || '' }),
    quality: createPublicText({ dataDir, value: conditioning.quality || '' }),
    model: createPublicText({ dataDir, value: conditioning.model || '' }),
    ...(conditioning.promptCompiler
      ? { promptCompiler: createPublicPromptCompiler({ dataDir, promptCompiler: conditioning.promptCompiler }) }
      : {})
  }
}

const createDeveloperPrompt = ({ dataDir, run }) => {
  const generatedImage = run.artifacts?.generatedImage || null
  const promptBuilder = generatedImage?.promptBuilder || null
  if (!promptBuilder) {
    return {
      available: false,
      source: 'host-model-bridge',
      message: 'Prompt provenance appears after a host-generated run completes.'
    }
  }
  return {
    available: true,
    source: 'host-model-bridge',
    modelSnapshot: createPublicModelSnapshot({ dataDir, modelSnapshot: generatedImage.modelSnapshot || run.modelSnapshot }),
    conditioning: createPublicConditioning({ dataDir, conditioning: generatedImage.conditioning || {} }),
    promptBuilder: createPublicPromptBuilder({ dataDir, promptBuilder }),
    promptPreview: createPublicPromptPreview({ dataDir, promptPreview: promptBuilder.promptPreview || {} })
  }
}

const classifyRecoveryFailure = (message = '') => {
  const text = String(message || '')
  if (/Generated image contains no visible pixels/i.test(text)) {
    return {
      failureKind: 'validation',
      guidance: 'The generated source image was empty. Adjust the prompt or model settings, then retry generation on this same run.',
      qaFocus: 'Check source image validation expectations before retrying.'
    }
  }
  if (/Generated image could not be decoded|too large to process|path escaped|image is missing/i.test(text)) {
    return {
      failureKind: 'validation',
      guidance: 'The generated source image failed validation before atlas review. Fix the provider output or prompt, then retry generation on this same run.',
      qaFocus: 'Review source image validation details before retrying.'
    }
  }
  return {
    failureKind: 'provider',
    guidance: 'Review the provider failure details, then retry generation on this same run when the backend is ready.',
    qaFocus: 'No QA artifacts were produced before the generation failure.'
  }
}

const isCancelledProviderRun = (run) => run?.status === 'cancelled' &&
  usesHostProviderBackend(run.backend || run.input?.backend)

const createPublicRecovery = ({ dataDir, run }) => {
  const backendStatus = run.backendStatus || {}
  const generatedImage = run.artifacts?.generatedImage || {}
  const conditioning = generatedImage?.conditioning && typeof generatedImage.conditioning === 'object'
    ? generatedImage.conditioning
    : null
  const outputCount = Array.isArray(generatedImage.outputs) ? generatedImage.outputs.length : 0
  const canRetryGeneration = !isCancelledProviderRun(run) &&
    ['failed', 'cancelled'].includes(run.status) && run.taskStatus === 'confirmed' &&
    (run.currentStep === 'generate' || run.qualityFirst?.phase === 'planning-failed')
  const isFullPet = run.generationTask?.mode === 'full-pet'
  const failureReason = createPublicText({ dataDir, value: run.error || backendStatus.message || '' })
  const classified = classifyRecoveryFailure(failureReason)
  return {
    canRetryGeneration,
    actionLabel: canRetryGeneration ? 'Retry generation' : (isFullPet ? 'Generate pet pack' : 'Generate action'),
    backend: createPublicLogValue({ dataDir, value: backendStatus }),
    failureReason,
    failureKind: createPublicText({ dataDir, value: classified.failureKind }),
    guidance: createPublicText({ dataDir, value: classified.guidance }),
    qaFocus: createPublicText({ dataDir, value: classified.qaFocus }),
    attemptFailedAt: createPublicText({ dataDir, value: generatedImage.failedAt || '' }),
    generatedAt: createPublicText({ dataDir, value: generatedImage.generatedAt || '' }),
    outputCount: Number(outputCount) || 0,
    conditioning: conditioning
      ? {
          mode: createPublicText({ dataDir, value: conditioning.mode || '' }),
          endpoint: createPublicText({ dataDir, value: conditioning.endpoint || '' }),
          referenceImageCount: Math.max(0, Number(conditioning.referenceImageCount) || 0),
          multipartImageField: createPublicText({ dataDir, value: conditioning.multipartImageField || '' }),
          requestedOutputCount: Math.max(0, Number(conditioning.requestedOutputCount) || 0)
        }
      : null
  }
}

const createGenerationUsageSummary = ({ run }) => {
  const estimatedCostUsd = normalizeEstimatedCostUsd(run.artifacts?.generatedImage?.usage?.estimatedCostUsd)
  if (estimatedCostUsd === null) {
    return {
      available: false,
      estimatedCostUsd: null,
      displayCost: ''
    }
  }
  return {
    available: true,
    estimatedCostUsd,
    displayCost: formatEstimatedCostUsd(estimatedCostUsd)
  }
}

const WIZARD_STEPS = [
  { key: 'draft', label: 'Draft' },
  { key: 'follow-up', label: 'Follow-up' },
  { key: 'confirm', label: 'Confirm' },
  { key: 'generate', label: 'Generate' },
  { key: 'review', label: 'Review' },
  { key: 'import', label: 'Import' }
]

const createWizardSteps = (phase) => {
  const statusByKey = {
    draft: 'upcoming',
    'follow-up': 'upcoming',
    confirm: 'upcoming',
    generate: 'upcoming',
    review: 'upcoming',
    import: 'upcoming'
  }

  if (phase === 'draft') {
    statusByKey.draft = 'current'
  } else if (phase === 'needs-input') {
    statusByKey.draft = 'complete'
    statusByKey['follow-up'] = 'current'
  } else if (phase === 'ready-for-confirmation') {
    statusByKey.draft = 'complete'
    statusByKey['follow-up'] = 'complete'
    statusByKey.confirm = 'current'
  } else if (phase === 'ready-to-generate') {
    statusByKey.draft = 'complete'
    statusByKey['follow-up'] = 'complete'
    statusByKey.confirm = 'complete'
    statusByKey.generate = 'current'
  } else if (phase === 'failed' || phase === 'cancelled') {
    statusByKey.draft = 'complete'
    statusByKey['follow-up'] = 'complete'
    statusByKey.confirm = 'complete'
    statusByKey.generate = 'blocked'
  } else if (phase === 'ready-for-review') {
    statusByKey.draft = 'complete'
    statusByKey['follow-up'] = 'complete'
    statusByKey.confirm = 'complete'
    statusByKey.generate = 'complete'
    statusByKey.review = 'current'
  } else if (phase === 'approved') {
    statusByKey.draft = 'complete'
    statusByKey['follow-up'] = 'complete'
    statusByKey.confirm = 'complete'
    statusByKey.generate = 'complete'
    statusByKey.review = 'complete'
    statusByKey.import = 'blocked'
  } else if (phase === 'imported') {
    statusByKey.draft = 'complete'
    statusByKey['follow-up'] = 'complete'
    statusByKey.confirm = 'complete'
    statusByKey.generate = 'complete'
    statusByKey.review = 'complete'
    statusByKey.import = 'complete'
  }

  return WIZARD_STEPS.map((step) => ({
    ...step,
    status: statusByKey[step.key] || 'upcoming'
  }))
}

const readActionFrameQa = ({ dataDir, actionFrames }) => {
  if (!actionFrames?.qa) return null
  try {
    const qaPath = assertPathInsideDataDir({
      dataDir,
      targetPath: actionFrames.qa,
      label: 'Action frame QA'
    })
    if (!fs.existsSync(qaPath)) return null
    return JSON.parse(fs.readFileSync(qaPath, 'utf-8'))
  } catch (_) {
    return null
  }
}

const readFullPetAtlasValidation = ({ dataDir, run }) => readJsonArtifact({
  dataDir,
  targetPath: run.artifacts?.qa,
  label: 'Full-pet atlas QA'
})

const readFullPetRowValidation = ({ dataDir, run }) => {
  const atlasQaPath = run.artifacts?.qa
  if (!atlasQaPath) return null
  try {
    const safeAtlasQaPath = assertPathInsideDataDir({
      dataDir,
      targetPath: atlasQaPath,
      label: 'Full-pet atlas QA'
    })
    return readJsonArtifact({
      dataDir,
      targetPath: path.join(path.dirname(safeAtlasQaPath), 'full-pet-row-validation.json'),
      label: 'Full-pet row QA'
    })
  } catch (_) {
    return null
  }
}

function createFullPetReviewGate ({ dataDir, run }) {
  if (run.artifacts?.actionFrames) {
    return {
      requiresCurrentSourceMatch: false,
      currentSourceImage: '',
      qaSourceImage: '',
      sourceImageMatchesCurrent: true,
      sourceImageValidation: null,
      reviewGate: {
        status: 'ready',
        ready: true,
        reason: ''
      }
    }
  }

  const hasFullPetArtifacts = Boolean(
    run.artifacts?.spritesheet ||
    run.artifacts?.petJson ||
    run.artifacts?.outputDir ||
    run.importedPackId ||
    run.activatedPackId
  )

  if (run.generationTask?.mode !== 'full-pet' && !hasFullPetArtifacts) {
    return {
      requiresCurrentSourceMatch: false,
      currentSourceImage: '',
      qaSourceImage: '',
      sourceImageMatchesCurrent: true,
      sourceImageValidation: null,
      reviewGate: {
        status: 'ready',
        ready: true,
        reason: ''
      }
    }
  }

  const artifacts = run.artifacts || {}
  const requiresCurrentSourceMatch = usesHostProviderBackend(run.backend || run.input?.backend)
  const sourceImageValidation = readJsonArtifact({
    dataDir,
    targetPath: artifacts.sourceImageQa,
    label: 'Full-pet source image QA'
  })
  const currentSourceImage = createPublicText({
    dataDir,
    value: artifacts.generatedImage?.outputs?.[0]?.dataRelativePath || ''
  })
  const qaSourceImage = createPublicText({
    dataDir,
    value: sourceImageValidation?.sourceRelativePath || ''
  })
  const normalizedCurrentSourceImage = normalizeRelativeArtifactPath(currentSourceImage)
  const normalizedQaSourceImage = normalizeRelativeArtifactPath(qaSourceImage)
  const sourceImageMatchesCurrent = !requiresCurrentSourceMatch || Boolean(
    normalizedCurrentSourceImage &&
    normalizedQaSourceImage &&
    normalizedCurrentSourceImage === normalizedQaSourceImage
  )
  const reviewGate = sourceImageMatchesCurrent
    ? {
        status: 'ready',
        ready: true,
        reason: 'Full-pet review artifacts match the current generated image. You can approve the run when QA looks correct.'
      }
    : {
        status: 'blocked',
        ready: false,
        reason: 'QA source image does not match the current generated image. Retry generation on this same run before approval or import.'
      }

  return {
    requiresCurrentSourceMatch,
    currentSourceImage,
    qaSourceImage,
    sourceImageMatchesCurrent,
    sourceImageValidation,
    reviewGate
  }
}

function createActionFrameReviewGate ({ dataDir, run }) {
  if (!run.artifacts?.actionFrames) {
    return {
      qa: null,
      reviewGate: {
        status: 'ready',
        ready: true,
        reason: ''
      },
      qaWarnings: [],
      repairs: [],
      visiblePixelSummary: {
        totalVisiblePixels: 0,
        invalidFrameCount: 0
      }
    }
  }

  const qa = readActionFrameQa({ dataDir, actionFrames: run.artifacts.actionFrames })
  const frames = Array.isArray(qa?.frames) ? qa.frames : []
  const totalVisiblePixels = frames.reduce((sum, frame) => {
    const visiblePixels = Number(frame?.visiblePixels)
    return Number.isFinite(visiblePixels) && visiblePixels > 0
      ? sum + visiblePixels
      : sum
  }, 0)
  const invalidFrameCount = frames.reduce((count, frame) => {
    const visiblePixels = Number(frame?.visiblePixels)
    return !Number.isFinite(visiblePixels) || visiblePixels < 1
      ? count + 1
      : count
  }, 0)

  let reviewGate = {
    status: 'ready',
    ready: true,
    reason: 'Action-frame QA passed. Review the generated frames and approve when the motion looks correct.'
  }

  try {
    assertRunActionFrameQaPassed({ dataDir, run, operation: 'approval' })
  } catch (_) {
    reviewGate = {
      status: 'blocked',
      ready: false,
      reason: 'Repair or regenerate frames before approval. Action-frame QA is blocked.'
    }
  }

  return {
    qa,
    reviewGate,
    qaWarnings: Array.isArray(qa?.warnings) ? qa.warnings : [],
    repairs: Array.isArray(qa?.repairs) ? qa.repairs : [],
    visiblePixelSummary: {
      totalVisiblePixels,
      invalidFrameCount
    }
  }
}

const createImportedFollowUp = (run) => {
  if (run.artifacts?.actionFrames) {
    if (run.triggerProposalSubmission?.ok === true) {
      return {
        label: 'Review trigger proposal',
        surface: 'control-center',
        location: 'Actions -> Trigger Proposal Inbox',
        reason: 'The action import is complete. Review the submitted trigger proposal in Actions -> Trigger Proposal Inbox.'
      }
    }
    if (run.triggerProposalSubmission && run.triggerProposalSubmission.ok === false) {
      const handoffError = String(run.triggerProposalSubmission.error || '').trim()
      return {
        label: 'Review import handoff',
        surface: 'control-center',
        location: 'Control Center -> Plugins',
        reason: handoffError
          ? `The action import completed, but trigger proposal handoff failed: ${handoffError}. Review the command output in Control Center -> Plugins before applying trigger rules.`
          : 'The action import completed, but trigger proposal handoff failed. Review the command output in Control Center -> Plugins before applying trigger rules.'
      }
    }
    if (!run.triggerProposalSubmission) {
      return {
        label: 'Review import handoff',
        surface: 'control-center',
        location: 'Control Center -> Plugins',
        reason: 'The action import completed, but no trigger proposal handoff record was saved. Review the command output in Control Center -> Plugins before applying trigger rules.'
      }
    }
    return {
      label: 'Review import handoff',
      surface: 'control-center',
      location: 'Control Center -> Plugins',
      reason: 'The action import is complete. Review the import handoff details in Control Center -> Plugins.'
    }
  }

  return {
    label: 'Review imported result',
    surface: 'openpet',
    location: 'OpenPet',
    reason: 'The host-owned import is complete. Review the imported result inside OpenPet.'
  }
}

const createWizardState = ({ dataDir, run }) => {
  const backend = normalizeCreatorBackend(run.backend || run.input?.backend, FIXTURE_BACKEND)
  const prompt = run.input?.originalPrompt || run.input?.prompt || ''
  const taskStatus = String(run.taskStatus || '')
  const status = String(run.status || 'draft')
  const isFullPet = run.generationTask?.mode === 'full-pet'
  const fullPetReviewGate = createFullPetReviewGate({ dataDir, run })
  const actionFrameReviewGate = createActionFrameReviewGate({ dataDir, run })
  const requiresRetryBeforeApproval = status === 'ready_for_review' && fullPetReviewGate.reviewGate.ready === false
  const requiresActionRepairBeforeApproval = status === 'ready_for_review' && actionFrameReviewGate.reviewGate.ready === false
  let phase = 'draft'
  let summary = 'Draft a task to create a run snapshot.'
  let nextStepLabel = 'Draft task'
  let nextStepReason = 'Start from a natural-language action prompt to draft a Creator Studio task.'
  let nextStepBlocked = false
  let nextStepLocation = 'Creator Studio'
  let nextStepSurface = 'dashboard'

  if (taskStatus === 'needs_input') {
    phase = 'needs-input'
    summary = 'Answer the pending follow-up question to unlock task confirmation.'
    nextStepLabel = 'Answer follow-up'
    nextStepReason = 'Choose one of the pending follow-up answers in the dashboard.'
  } else if (taskStatus === 'ready_for_confirmation') {
    phase = 'ready-for-confirmation'
    summary = 'Confirm the drafted task before generation.'
    nextStepLabel = 'Confirm task'
    nextStepReason = 'The task is drafted. Confirm it to unlock generation.'
  } else if (status === 'failed' || status === 'cancelled') {
    phase = status
    summary = status === 'cancelled'
      ? 'Generation was cancelled. Restore native execution approval before retrying.'
      : 'Retry generation on this same run after reviewing the failure details.'
    nextStepLabel = 'Retry generation'
    nextStepReason = status === 'cancelled' ? summary : 'Use the same run to retry generation after checking the failure details.'
    if (isCancelledProviderRun(run)) {
      nextStepReason = 'Restore native execution approval, then use Create to start provider generation.'
      nextStepBlocked = true
      nextStepLocation = 'Control Center -> Create'
      nextStepSurface = 'control-center'
    }
  } else if (status === 'ready_for_review') {
    phase = 'ready-for-review'
    if (requiresActionRepairBeforeApproval) {
      summary = 'Review found invalid action frames. Repair them in the frame review panel or regenerate before approval.'
      nextStepLabel = 'Review and repair frames'
      nextStepReason = 'Use the repair buttons in the frame review panel or regenerate this run before approval.'
    } else if (requiresRetryBeforeApproval) {
      summary = 'Review shows stale QA source artifacts. Retry generation on this same run before approval.'
      nextStepLabel = 'Retry generation'
      nextStepReason = 'Retry generation on this same run before approval so QA matches the current generated image.'
    } else {
      summary = 'Review QA artifacts and approve the run for host-owned import.'
      nextStepLabel = 'Approve run'
      nextStepReason = 'Review the QA and approve this run to unlock host-owned import.'
    }
  } else if (status === 'approved') {
    phase = 'approved'
    summary = 'Run the host-owned import command from Control Center -> Plugins.'
    nextStepLabel = run.artifacts?.actionFrames ? 'Import Approved Action' : 'Import Approved Pet'
    nextStepReason = 'Use Control Center -> Plugins to run the host-owned import command.'
    nextStepBlocked = true
    nextStepLocation = 'Control Center -> Plugins'
    nextStepSurface = 'control-center'
  } else if (status === 'imported') {
    const importedFollowUp = createImportedFollowUp(run)
    phase = 'imported'
    summary = `Host-owned import is complete. ${importedFollowUp.reason}`
    nextStepLabel = importedFollowUp.label
    nextStepReason = `The dashboard cannot apply post-import host actions; ${importedFollowUp.reason}`
    nextStepBlocked = true
    nextStepLocation = importedFollowUp.location
    nextStepSurface = importedFollowUp.surface || 'dashboard'
  } else if (taskStatus === 'confirmed') {
    phase = 'ready-to-generate'
    summary = isFullPet
      ? 'Run Generate pet pack to start host-owned generation.'
      : 'Run Generate action to start host-owned generation.'
    nextStepLabel = isFullPet ? 'Generate pet pack' : 'Generate action'
    nextStepReason = 'Generation is unlocked for this confirmed task.'
  }

  return {
    phase: createPublicText({ dataDir, value: phase }),
    summary: createPublicText({ dataDir, value: summary }),
    prompt: createPublicText({ dataDir, value: prompt }),
    backend: createPublicText({ dataDir, value: backend }),
    taskStatus: createPublicText({ dataDir, value: taskStatus || 'unknown' }),
    currentStep: createPublicText({ dataDir, value: run.currentStep || 'draft' }),
    reviewStatus: createPublicText({ dataDir, value: run.reviewStatus || 'pending' }),
    importStatus: createPublicText({ dataDir, value: run.importStatus || 'not-imported' }),
    steps: createWizardSteps(phase),
    nextStep: {
      label: createPublicText({ dataDir, value: nextStepLabel }),
      reason: createPublicText({ dataDir, value: nextStepReason }),
      location: createPublicText({ dataDir, value: nextStepLocation }),
      surface: createPublicText({ dataDir, value: nextStepSurface }),
      blocked: Boolean(nextStepBlocked)
    }
  }
}

const createPublicTextList = ({ dataDir, values = [] }) => (
  Array.isArray(values)
    ? values.map((value) => createPublicText({ dataDir, value })).filter(Boolean)
    : []
)

const createProviderSmokeCommandGuidance = ({ dataDir, usesProviderRun }) => {
  const command = 'npm run smoke:ai-provider -- --base-url <url> --api-key-env OPENPET_AI_PROVIDER_API_KEY --chat-model <chat-model> --image-model <image-model> --include-image --json'
  const note = usesProviderRun
    ? 'Image generation stays opt-in and may spend real provider credits; run the smoke command with your saved Provider values without exposing API keys.'
    : 'After fixture workflow QA, switch to provider generation and use the same opt-in smoke command with your saved Provider values without exposing API keys.'
  return {
    available: true,
    command: createPublicText({ dataDir, value: command }),
    note: createPublicText({ dataDir, value: note })
  }
}

const createCreatorStudioProviderSmokeCommandGuidance = ({ dataDir, usesProviderRun }) => {
  const command = 'npm run smoke:creator-studio-provider -- --base-url <url> --api-key-env OPENPET_AI_PROVIDER_API_KEY --image-model <image-model> --backend provider --json'
  const note = usesProviderRun
    ? 'This reruns Creator Studio create-run -> run-step through a temporary host bridge to verify the technical generation chain. Inspect the generated assets separately before claiming visual quality readiness.'
    : 'After fixture workflow QA, use this Creator Studio provider smoke command to verify the technical generation chain through the same host-owned model bridge before manual visual review.'
  return {
    available: true,
    command: createPublicText({ dataDir, value: command }),
    note: createPublicText({ dataDir, value: note })
  }
}

const createImportedResultCard = ({ dataDir, run, hasActionFrames, triggerProposalSummary }) => {
  if (run.status !== 'imported') {
    return {
      available: false,
      title: '',
      entries: [],
      reviewLocation: ''
    }
  }

  if (hasActionFrames) {
    const entries = [{
      label: 'Imported action',
      value: run.importedActionId || run.artifacts?.actionFrames?.actionId || ''
    }]
    if (triggerProposalSummary) {
      entries.push({
        label: 'Trigger proposal',
        value: triggerProposalSummary
      })
    }
    return {
      available: true,
      title: 'Imported result details',
      entries: entries.map((entry) => ({
        label: createPublicText({ dataDir, value: entry.label }),
        value: createPublicText({ dataDir, value: entry.value })
      })),
      reviewLocation: createPublicText({
        dataDir,
        value: run.triggerProposalSubmission?.ok === true
          ? 'Actions -> Trigger Proposal Inbox'
          : 'Control Center -> Plugins'
      })
    }
  }

  const entries = [{
    label: 'Imported pet pack',
    value: run.importedPackId || ''
  }]
  if (run.activatedPackId) {
    entries.push({
      label: 'Activated pack',
      value: run.activatedPackId
    })
  }
  return {
    available: true,
    title: 'Imported result details',
    entries: entries.map((entry) => ({
      label: createPublicText({ dataDir, value: entry.label }),
      value: createPublicText({ dataDir, value: entry.value })
    })),
    reviewLocation: createPublicText({ dataDir, value: 'OpenPet' })
  }
}

const resolveImportCommand = (run) => (
  run.artifacts?.actionFrames
    ? 'import-approved-action'
    : 'import-approved-pet'
)

const resolveImportCommandTitle = (commandId) => (
  commandId === 'import-approved-action'
    ? 'Import Approved Action'
    : 'Import Approved Pet'
)

const createReviewSummary = ({ dataDir, run, importStatus, importSummary, importedFollowUp }) => {
  const status = String(run.status || 'draft')
  const isImported = status === 'imported'
  const isApproved = status === 'approved'
  const isReviewable = status === 'ready_for_review'
  const actionFrameReviewGate = createActionFrameReviewGate({ dataDir, run })
  const fullPetReviewGate = createFullPetReviewGate({ dataDir, run })
  const activeGate = run.artifacts?.actionFrames ? actionFrameReviewGate.reviewGate : fullPetReviewGate.reviewGate
  const gateReady = activeGate.ready !== false
  const reviewGateStatus = isImported
    ? 'complete'
    : isApproved
      ? 'approved'
      : activeGate.status || (gateReady ? 'ready' : 'blocked')
  const blockedReason = isReviewable && !gateReady
    ? activeGate.reason || 'Review artifacts are not ready for approval.'
    : ''
  const nextReviewAction = importedFollowUp?.label || (isApproved
    ? resolveImportCommandTitle(resolveImportCommand(run))
    : isReviewable && gateReady
      ? 'Approve run'
      : isReviewable
        ? (run.artifacts?.actionFrames ? 'Review and repair frames' : 'Retry generation')
        : 'Continue workflow')
  const reviewLocation = importedFollowUp?.location || (isApproved
    ? 'Control Center -> Plugins'
    : isImported
      ? 'OpenPet'
      : 'Creator Studio')

  return createPublicLogValue({
    dataDir,
    value: {
      status,
      importStatus,
      reviewGateStatus,
      readyForApproval: Boolean(isReviewable && gateReady),
      readyForImport: Boolean(isApproved),
      imported: Boolean(isImported),
      nextReviewAction,
      reviewLocation,
      blockedReason,
      summary: isImported
        ? importedFollowUp?.reason || importSummary
        : isApproved
          ? 'Review is approved. Finish host-owned import from Control Center -> Plugins.'
          : isReviewable && gateReady
            ? 'Review artifacts are ready. Approve the run to unlock host-owned import.'
            : isReviewable
              ? blockedReason
              : 'Continue the Creator Studio workflow until review artifacts are ready.'
    }
  })
}

const createImportHandoff = ({ dataDir, run, importStatus }) => {
  const commandId = resolveImportCommand(run)
  const ready = run.status === 'approved' && importStatus === 'ready'
  const payload = {
    runId: createPublicText({ dataDir, value: run.runId || '' })
  }
  return {
    ready,
    runId: createPublicText({ dataDir, value: run.runId || '' }),
    commandId: createPublicText({ dataDir, value: commandId }),
    commandTitle: createPublicText({ dataDir, value: resolveImportCommandTitle(commandId) }),
    payload,
    payloadJson: createPublicText({ dataDir, value: JSON.stringify(payload) }),
    surface: 'control-center',
    location: 'Control Center -> Plugins',
    dashboardCanImport: false,
    reason: ready
      ? 'The dashboard cannot import directly because the OpenPet bridge token is command-scoped and only issued to explicit plugin command runs.'
      : 'Approve the run first, then use the host-owned plugin command so bridge access stays command-scoped.'
  }
}

const createDashboardButtonStates = ({ dataDir, run }) => {
  const hasGenerationTask = Boolean(run.generationTask)
  const hasPendingQuestion = Boolean(run.generationTask?.questions?.[0])
  const taskStatus = String(run.taskStatus || '')
  const status = String(run.status || 'draft')
  const isFullPet = run.generationTask?.mode === 'full-pet'
  const fullPetReviewGate = createFullPetReviewGate({ dataDir, run })
  const actionFrameReviewGate = createActionFrameReviewGate({ dataDir, run })
  const fullPetApprovalBlocked = status === 'ready_for_review' && fullPetReviewGate.reviewGate.ready === false
  const actionApprovalBlocked = status === 'ready_for_review' && actionFrameReviewGate.reviewGate.ready === false
  const requiresRetryBeforeApproval = fullPetApprovalBlocked
  const requiresHostGeneration = isCancelledProviderRun(run)
  const canRetryGeneration = !requiresHostGeneration && Boolean(
    run.recovery?.canRetryGeneration ||
    (['failed', 'cancelled'].includes(status) && taskStatus === 'confirmed') ||
    (requiresRetryBeforeApproval && taskStatus === 'confirmed')
  )
  const generateLabel = canRetryGeneration ? 'Retry generation' : (isFullPet ? 'Generate pet pack' : 'Generate action')

  const confirmEnabled = hasGenerationTask && !hasPendingQuestion && taskStatus !== 'confirmed'
  const generateEnabled = !requiresHostGeneration && !hasPendingQuestion && taskStatus === 'confirmed' &&
    (['draft', 'failed', 'cancelled'].includes(status) || requiresRetryBeforeApproval)
  const approveEnabled = status === 'ready_for_review' && !fullPetApprovalBlocked && !actionApprovalBlocked

  return {
    confirm: {
      buttonId: 'confirm-button',
      label: 'Confirm task',
      enabled: confirmEnabled,
      reason: confirmEnabled
        ? 'The task is drafted and can now be confirmed in the dashboard.'
        : !hasGenerationTask
          ? 'This legacy run has no drafted task to confirm.'
        : hasPendingQuestion
          ? 'Answer the pending follow-up question before confirming the task.'
          : taskStatus === 'confirmed'
            ? 'This run is already confirmed.'
            : 'Draft a task before confirming it.'
    },
    generate: {
      buttonId: 'generate-button',
      label: generateLabel,
      enabled: generateEnabled,
      reason: generateEnabled
        ? (canRetryGeneration
            ? 'Retry generation will reuse this same run and preserve the confirmed task.'
            : 'Generation is unlocked for this confirmed task.')
        : requiresHostGeneration
          ? 'Provider generation requires a host command. Use Control Center -> Create.'
          : hasPendingQuestion
            ? 'Answer the pending follow-up question before generation.'
            : taskStatus !== 'confirmed'
              ? 'Confirm the task before generation.'
              : 'Generation is not available in the current run state.'
    },
    approve: {
      buttonId: 'approve-button',
      label: 'Approve run',
      enabled: approveEnabled,
      reason: approveEnabled
        ? 'QA is ready. Approve the run to unlock host-owned import.'
        : actionApprovalBlocked
          ? actionFrameReviewGate.reviewGate.reason
        : fullPetApprovalBlocked
          ? 'Retry generation before approval so QA matches the current generated image.'
        : status === 'imported'
          ? 'This run is already imported.'
          : status === 'approved'
            ? 'This run is already approved. Finish host-owned import in Control Center -> Plugins.'
            : ['failed', 'cancelled'].includes(status)
              ? 'Retry generation before approval.'
              : 'Generation review must complete before approval.'
    }
  }
}

const createActionLane = ({ dataDir, run, buttonStates, importHandoff }) => {
  const taskStatus = String(run.taskStatus || '')
  const status = String(run.status || 'draft')
  const nextStep = run.wizardState?.nextStep || {}

  let dashboardAction = {
    label: 'Draft task',
    available: false,
    buttonId: '',
    reason: 'Draft or load a run to unlock dashboard actions.'
  }

  if (taskStatus === 'needs_input') {
    dashboardAction = {
      label: 'Answer follow-up',
      available: true,
      buttonId: 'question-panel',
      reason: 'Choose one of the pending follow-up answers in the dashboard.'
    }
  } else if (buttonStates.confirm.enabled) {
    dashboardAction = {
      label: buttonStates.confirm.label,
      available: true,
      buttonId: buttonStates.confirm.buttonId,
      reason: buttonStates.confirm.reason
    }
  } else if (buttonStates.generate.enabled) {
    dashboardAction = {
      label: buttonStates.generate.label,
      available: true,
      buttonId: buttonStates.generate.buttonId,
      reason: buttonStates.generate.reason
    }
  } else if (buttonStates.approve.enabled) {
    dashboardAction = {
      label: buttonStates.approve.label,
      available: true,
      buttonId: buttonStates.approve.buttonId,
      reason: buttonStates.approve.reason
    }
  } else {
    dashboardAction = {
      label: createPublicText({ dataDir, value: nextStep.label || 'No dashboard action' }),
      available: false,
      buttonId: '',
      reason: createPublicText({ dataDir, value: nextStep.reason || 'This step is not available directly in the dashboard.' })
    }
  }

  let hostAction = {
    required: false,
    label: '',
    surface: '',
    location: '',
    reason: ''
  }

  if (status === 'approved' && importHandoff.ready) {
    hostAction = {
      required: true,
      label: importHandoff.commandTitle,
      surface: importHandoff.surface,
      location: importHandoff.location,
      reason: importHandoff.reason
    }
  } else if (status === 'imported') {
    const importedFollowUp = createImportedFollowUp(run)
    hostAction = {
      required: true,
      label: importedFollowUp.label,
      surface: importedFollowUp.surface,
      location: importedFollowUp.location,
      reason: importedFollowUp.reason
    }
  }

  return createPublicLogValue({
    dataDir,
    value: {
      summary: hostAction.required
        ? 'This run now depends on a host-owned step outside the dashboard.'
        : dashboardAction.available
          ? 'This run still has a dashboard action you can take now.'
          : 'This run currently has no direct dashboard action available.',
      dashboardAction,
      hostAction,
      buttonStates
    }
  })
}

const createReviewCheckpoint = ({ dataDir, run, wizardState, workflowGuidance, actionLane }) => {
  const reviewSummary = workflowGuidance?.import?.reviewSummary || {}
  const nextStep = wizardState?.nextStep || {}
  const dashboardAction = actionLane?.dashboardAction || {}
  const hostAction = actionLane?.hostAction || {}
  const requiresHostAction = Boolean(hostAction.required)
  const availableInDashboard = Boolean(dashboardAction.available)
  const owner = requiresHostAction
    ? 'host'
    : availableInDashboard
      ? 'dashboard'
      : 'workflow'
  const label = requiresHostAction
    ? hostAction.label
    : availableInDashboard
      ? dashboardAction.label
      : reviewSummary.nextReviewAction || nextStep.label || 'Continue workflow'
  const location = requiresHostAction
    ? hostAction.location
    : availableInDashboard
      ? 'Creator Studio dashboard'
      : reviewSummary.reviewLocation || 'Creator Studio'
  const reason = requiresHostAction
    ? hostAction.reason
    : availableInDashboard
      ? dashboardAction.reason
      : reviewSummary.summary || nextStep.reason || 'Continue the Creator Studio workflow.'

  return createPublicLogValue({
    dataDir,
    value: {
      owner,
      label,
      location,
      reason,
      phase: wizardState?.phase || 'draft',
      reviewStatus: reviewSummary.reviewGateStatus || run.reviewStatus || 'pending',
      importStatus: workflowGuidance?.import?.status || run.importStatus || 'not-imported',
      availableInDashboard,
      requiresHostAction,
      blocked: Boolean(nextStep.blocked || reviewSummary.blockedReason),
      readyForApproval: Boolean(reviewSummary.readyForApproval),
      readyForImport: Boolean(reviewSummary.readyForImport),
      imported: Boolean(reviewSummary.imported),
      blockedReason: reviewSummary.blockedReason || ''
    }
  })
}

const createReviewSnapshot = ({ dataDir, run, wizardState, workflowGuidance, actionLane, reviewCheckpoint }) => {
  const importGuidance = workflowGuidance?.import || {}
  const reviewSummary = importGuidance.reviewSummary || {}
  const dashboardAction = actionLane?.dashboardAction || {}
  const hostAction = actionLane?.hostAction || {}
  const checkpoint = reviewCheckpoint || {}

  return createPublicLogValue({
    dataDir,
    value: {
      schemaVersion: 1,
      runId: run.runId || '',
      phase: wizardState?.phase || 'draft',
      status: run.status || 'draft',
      review: {
        status: checkpoint.reviewStatus || reviewSummary.reviewGateStatus || run.reviewStatus || 'pending',
        gateStatus: reviewSummary.reviewGateStatus || 'unknown',
        readyForApproval: Boolean(checkpoint.readyForApproval || reviewSummary.readyForApproval),
        blockedReason: checkpoint.blockedReason || reviewSummary.blockedReason || ''
      },
      import: {
        status: checkpoint.importStatus || importGuidance.status || run.importStatus || 'not-imported',
        command: importGuidance.command || '',
        readyForImport: Boolean(checkpoint.readyForImport || reviewSummary.readyForImport),
        imported: Boolean(checkpoint.imported || reviewSummary.imported),
        triggerProposalStatus: importGuidance.triggerProposalStatus || 'not-applicable',
        resultLocation: importGuidance.resultCard?.reviewLocation || reviewSummary.reviewLocation || checkpoint.location || ''
      },
      nextAction: {
        owner: checkpoint.owner || 'workflow',
        label: checkpoint.label || reviewSummary.nextReviewAction || wizardState?.nextStep?.label || 'Continue workflow',
        location: checkpoint.location || reviewSummary.reviewLocation || 'Creator Studio',
        reason: checkpoint.reason || reviewSummary.summary || wizardState?.nextStep?.reason || '',
        availableInDashboard: Boolean(checkpoint.availableInDashboard || dashboardAction.available),
        requiresHostAction: Boolean(checkpoint.requiresHostAction || hostAction.required),
        blocked: Boolean(checkpoint.blocked || reviewSummary.blockedReason || wizardState?.nextStep?.blocked)
      },
      flags: {
        availableInDashboard: Boolean(checkpoint.availableInDashboard || dashboardAction.available),
        requiresHostAction: Boolean(checkpoint.requiresHostAction || hostAction.required),
        readyForApproval: Boolean(checkpoint.readyForApproval || reviewSummary.readyForApproval),
        readyForImport: Boolean(checkpoint.readyForImport || reviewSummary.readyForImport),
        imported: Boolean(checkpoint.imported || reviewSummary.imported),
        blocked: Boolean(checkpoint.blocked || reviewSummary.blockedReason)
      }
    }
  })
}

const createWorkflowGuidance = ({ dataDir, run }) => {
  const backend = normalizeCreatorBackend(run.backend || run.input?.backend, FIXTURE_BACKEND)
  const modelSnapshot = run.modelSnapshot || run.artifacts?.generatedImage?.modelSnapshot || {}
  const providerLabel = [modelSnapshot.provider, modelSnapshot.model].filter(Boolean).join(' / ')
  const usesProviderRun = usesHostProviderBackend(backend)
  const usageSummary = createGenerationUsageSummary({ run })
  const generationSummary = usesProviderRun
    ? (
        ['ready_for_review', 'approved', 'imported'].includes(run.status)
          ? `This run already used the host-owned image Provider${providerLabel ? ` (${providerLabel})` : ''}.`
          : run.status === 'cancelled'
            ? 'This provider run was cancelled.'
            : run.status === 'failed'
            ? `This run failed while using the host-owned image Provider${providerLabel ? ` (${providerLabel})` : ''}.`
            : `This run will use the host-owned image Provider when generation starts${providerLabel ? ` (${providerLabel})` : ''}.`
      )
    : 'Fixture output is for workflow QA only and does not validate real host image Provider quality.'
  const smokeChecklist = usesProviderRun
    ? [
        'Use Control Center -> AI -> Test saved image Provider before production smoke runs.',
        'The dashboard service cannot run a live provider health check because bridge tokens stay command-scoped.',
        run.status === 'cancelled'
          ? 'Restore native execution approval before retrying generation.'
          : run.status === 'failed'
          ? 'Fix the provider readiness issue, then use Retry generation on this same run.'
          : 'Review QA, prompt provenance, and generated frames before claiming production asset quality.'
      ]
    : [
        'Use fixture runs to validate task flow, QA, and import handoff wiring.',
        'Switch to provider generation before claiming production-ready generated assets.',
        'Use Control Center -> AI -> Test saved image Provider before production smoke runs.'
      ]
  const hasActionFrames = Boolean(run.artifacts?.actionFrames)
  const importCommand = resolveImportCommand(run)
  const importedFollowUp = run.status === 'imported'
    ? createImportedFollowUp(run)
    : null
  let importStatus = 'not-ready'
  let importSummary = hasActionFrames
    ? 'Approve the run before using Import Approved Action from Control Center -> Plugins.'
    : 'Approve the run before using Import Approved Pet from Control Center -> Plugins.'
  let triggerProposalStatus = hasActionFrames ? 'not-attempted' : 'not-applicable'
  let triggerProposalSummary = hasActionFrames
    ? 'Trigger proposal handoff runs during Import Approved Action.'
    : 'This run does not create an action-frame trigger proposal handoff.'

  if (run.status === 'approved') {
    importStatus = 'ready'
    importSummary = importCommand === 'import-approved-action'
      ? 'Run Import Approved Action from Control Center -> Plugins to complete host-owned action import.'
      : 'Run Import Approved Pet from Control Center -> Plugins to complete host-owned pet import.'
  } else if (run.status === 'imported') {
    importStatus = 'imported'
    importSummary = importCommand === 'import-approved-action'
      ? `Imported action ${run.importedActionId || run.artifacts?.actionFrames?.actionId || ''}.`
      : `Imported pet pack ${run.importedPackId || 'unknown-pack'}.`
    if (hasActionFrames) {
      if (run.triggerProposalSubmission?.ok) {
        triggerProposalStatus = 'submitted'
        triggerProposalSummary = `Trigger proposal handoff succeeded. Review it in Actions -> Trigger Proposal Inbox${run.triggerProposalSubmission?.proposal?.id ? ` (${run.triggerProposalSubmission.proposal.id})` : ''}.`
      } else if (run.triggerProposalSubmission && run.triggerProposalSubmission.ok === false) {
        triggerProposalStatus = 'failed'
        const handoffError = String(run.triggerProposalSubmission.error || '').trim()
        triggerProposalSummary = handoffError
          ? `Action import succeeded, but trigger proposal handoff failed: ${handoffError}. Re-run import or inspect the command output before applying trigger rules.`
          : 'Action import succeeded, but trigger proposal handoff failed. Re-run import or inspect the command output before applying trigger rules.'
      } else {
        triggerProposalStatus = 'missing'
        triggerProposalSummary = 'Action import succeeded, but no trigger proposal handoff record was saved. Review the command output in Control Center -> Plugins before applying trigger rules.'
      }
    } else if (run.activatedPackId) {
      triggerProposalSummary = `Activated pack: ${run.activatedPackId}.`
    }
  } else if (run.status === 'ready_for_review') {
    importStatus = 'review-required'
    if (hasActionFrames) {
      if (createActionFrameReviewGate({ dataDir, run }).reviewGate.ready === false) {
        importSummary = 'Repair or regenerate frames before approval or host-owned action import.'
      } else {
        importSummary = 'Review QA and approve the run before host-owned action import.'
      }
    } else if (createFullPetReviewGate({ dataDir, run }).reviewGate.ready === false) {
      importSummary = 'Retry generation on this same run before approval or import so QA matches the current generated image.'
    } else {
      importSummary = 'Review the generated pet-pack output and approve the run before host-owned pet import.'
    }
  }

  const resultCard = createImportedResultCard({
    dataDir,
    run,
    hasActionFrames,
    triggerProposalSummary
  })
  const reviewSummary = createReviewSummary({
    dataDir,
    run,
    importStatus,
    importSummary,
    importedFollowUp
  })

  return {
    generation: {
      backend: createPublicText({ dataDir, value: backend }),
      mode: usesProviderRun ? 'host-provider' : 'fixture-preview',
      summary: createPublicText({ dataDir, value: generationSummary }),
      smokeChecklist: createPublicTextList({ dataDir, values: smokeChecklist }),
      smokeCommand: createProviderSmokeCommandGuidance({ dataDir, usesProviderRun }),
      creatorStudioSmokeCommand: createCreatorStudioProviderSmokeCommandGuidance({ dataDir, usesProviderRun }),
      usageSummary
    },
    import: {
      status: createPublicText({ dataDir, value: importStatus }),
      command: createPublicText({ dataDir, value: importCommand }),
      handoff: createImportHandoff({ dataDir, run, importStatus }),
      summary: createPublicText({ dataDir, value: importSummary }),
      followUp: importedFollowUp
        ? createPublicLogValue({
            dataDir,
            value: {
              label: importedFollowUp.label,
              surface: importedFollowUp.surface,
              location: importedFollowUp.location,
              reason: importedFollowUp.reason
            }
          })
        : undefined,
      importedActionId: createPublicText({ dataDir, value: run.importedActionId || '' }),
      triggerProposalStatus: createPublicText({ dataDir, value: triggerProposalStatus }),
      triggerProposalSummary: createPublicText({ dataDir, value: triggerProposalSummary }),
      reviewSummary,
      resultCard
    }
  }
}

const createPublicArtifacts = ({ dataDir, artifacts = {} }) => {
  const publicArtifacts = {}
  if (artifacts.outputDir) publicArtifacts.outputDir = toDataRelativePath({ dataDir, targetPath: artifacts.outputDir })
  if (artifacts.petJson) publicArtifacts.petJson = toDataRelativePath({ dataDir, targetPath: artifacts.petJson })
  if (artifacts.spritesheet) publicArtifacts.spritesheet = toDataRelativePath({ dataDir, targetPath: artifacts.spritesheet })
  if (artifacts.bundle) publicArtifacts.bundle = toDataRelativePath({ dataDir, targetPath: artifacts.bundle })
  if (artifacts.qa) publicArtifacts.qa = toDataRelativePath({ dataDir, targetPath: artifacts.qa })
  if (artifacts.sourceImageQa) {
    publicArtifacts.sourceImageQa = toDataRelativePath({ dataDir, targetPath: artifacts.sourceImageQa })
  }
  if (artifacts.actionTaskQa) {
    publicArtifacts.actionTaskQa = toDataRelativePath({ dataDir, targetPath: artifacts.actionTaskQa })
  }
  if (artifacts.actionFrames) {
    publicArtifacts.actionFrames = {
      actionId: createPublicText({ dataDir, value: artifacts.actionFrames.actionId }),
      name: createPublicText({ dataDir, value: artifacts.actionFrames.name }),
      qa: toDataRelativePath({ dataDir, targetPath: artifacts.actionFrames.qa }),
      contactSheet: toDataRelativePath({ dataDir, targetPath: artifacts.actionFrames.contactSheet }),
      frameCount: artifacts.actionFrames.frameCount,
      frameWidth: artifacts.actionFrames.frameWidth,
      frameHeight: artifacts.actionFrames.frameHeight,
      triggerProposal: createPublicLogValue({ dataDir, value: artifacts.actionFrames.triggerProposal || { type: 'unbound' } })
    }
  }
  return publicArtifacts
}

const isDeveloperMode = (url) => String(url?.searchParams?.get('developer') || '').trim() === '1'

const createPromptProvenance = ({ dataDir, run, developerMode = false }) => {
  const generatedImage = run?.artifacts?.generatedImage
  const promptBuilder = generatedImage?.promptBuilder
  const snapshot = generatedImage?.modelSnapshot || run?.modelSnapshot || {}
  if (!promptBuilder && !snapshot?.model && !generatedImage?.model) return null
  const promptPreview = promptBuilder?.promptPreview
  const promptPreviewText = typeof promptPreview === 'string'
    ? promptPreview
    : String(promptPreview?.text || '')
  const promptProvenance = {
    backend: String(snapshot.backend || generatedImage?.backend || run?.backend || run?.input?.backend || ''),
    provider: String(snapshot.provider || ''),
    model: String(snapshot.model || generatedImage?.model || ''),
    baseUrlHost: String(snapshot.baseUrlHost || ''),
    mode: String(promptBuilder?.mode || ''),
    actionId: String(promptBuilder?.actionId || ''),
    sections: Array.isArray(promptBuilder?.sections) ? promptBuilder.sections.map((section) => String(section || '')).filter(Boolean) : [],
    warnings: Array.isArray(promptBuilder?.warnings) ? promptBuilder.warnings.map((warning) => String(warning || '')).filter(Boolean) : [],
    ...(promptBuilder?.promptCompiler
      ? {
          promptCompiler: {
            version: Number(promptBuilder.promptCompiler.promptCompilerVersion || promptBuilder.promptCompiler.version || 0),
            taskType: String(promptBuilder.promptCompiler.taskType || ''),
            stage: String(promptBuilder.promptCompiler.stage || ''),
            width: Number(promptBuilder.promptCompiler.width) || 0,
            height: Number(promptBuilder.promptCompiler.height) || 0,
            aspectRatio: String(promptBuilder.promptCompiler.aspectRatio || ''),
            referenceImageCount: Math.max(0, Number(promptBuilder.promptCompiler.referenceImageCount) || 0),
            requestedOutputCount: Math.max(0, Number(promptBuilder.promptCompiler.requestedOutputCount) || 0),
            promptSafety: String(promptBuilder.promptCompiler.promptSafety || '')
          }
        }
      : {})
  }
  if (developerMode && promptPreviewText) {
    promptProvenance.promptPreview = promptPreviewText.slice(0, 6000)
  }
  return promptProvenance
}

const createWorkflowState = ({ run }) => {
  const status = String(run?.status || '')
  const taskStatus = String(run?.taskStatus || '')
  const importStatus = String(run?.importStatus || '')
  const hasActionFrames = Boolean(run?.artifacts?.actionFrames)

  if (taskStatus === 'needs_input') {
    return {
      phase: 'needs_input',
      headline: 'Waiting for follow-up answer',
      nextActionLabel: 'Answer follow-up'
    }
  }

  if (importStatus === 'imported' || status === 'imported') {
    return {
      phase: 'imported',
      headline: 'Imported into OpenPet',
      nextActionLabel: 'Review imported action'
    }
  }

  if (status === 'approved') {
    return {
      phase: 'approved',
      headline: hasActionFrames ? 'Approved and waiting for import' : 'Approved and waiting for pet import',
      nextActionLabel: hasActionFrames ? 'Import Approved Action' : 'Import Approved Pet'
    }
  }

  if (status === 'ready_for_review') {
    return {
      phase: 'review',
      headline: 'Review generated output',
      nextActionLabel: 'Approve run'
    }
  }

  if (status === 'failed' || status === 'cancelled') {
    return {
      phase: status,
      headline: status === 'cancelled' ? 'Generation cancelled' : 'Generation failed',
      nextActionLabel: 'Retry generation'
    }
  }

  if (taskStatus === 'confirmed') {
    return {
      phase: 'confirmed',
      headline: 'Confirmed and ready to generate',
      nextActionLabel: 'Generate action'
    }
  }

  if (taskStatus === 'ready_for_confirmation') {
    return {
      phase: 'ready_for_confirmation',
      headline: 'Draft task is ready for confirmation',
      nextActionLabel: 'Confirm task'
    }
  }

  return {
    phase: status || taskStatus || 'draft',
    headline: 'Draft task in progress',
    nextActionLabel: 'Draft task'
  }
}

const createImportReadiness = ({ run }) => {
  const status = String(run?.status || '')
  const taskStatus = String(run?.taskStatus || '')
  const importStatus = String(run?.importStatus || '')
  const hasActionFrames = Boolean(run?.artifacts?.actionFrames)

  if (importStatus === 'imported' || status === 'imported') {
    return {
      ready: false,
      commandId: '',
      message: 'This run has already been imported into OpenPet.'
    }
  }

  if (status === 'approved' && hasActionFrames) {
    return {
      ready: true,
      commandId: 'import-approved-action',
      message: 'Use Control Center → Plugins → Import Approved Action to hand frames to the host.'
    }
  }

  if (status === 'approved') {
    return {
      ready: true,
      commandId: 'import-approved-pet',
      message: 'Use Control Center → Plugins → Import Approved Pet to hand the approved pet pack to the host.'
    }
  }

  if (taskStatus === 'needs_input') {
    return {
      ready: false,
      commandId: '',
      message: 'Answer pending questions and complete generation before import.'
    }
  }

  if (status === 'ready_for_review') {
    return {
      ready: false,
      commandId: '',
      message: 'Review generated output and approve the run before import.'
    }
  }

  return {
    ready: false,
    commandId: '',
    message: 'Complete generation and approval before import.'
  }
}

const createDashboardState = ({ dataDir, run, developerMode = false }) => {
  const promptProvenance = createPromptProvenance({ dataDir, run, developerMode })
  const recoveryMessage = String(run?.backendStatus?.message || run?.error || '').trim()
  const canRetryGeneration = !isCancelledProviderRun(run) && ['failed', 'cancelled'].includes(run?.status)
  return {
    workflow: createWorkflowState({ run }),
    importReadiness: createImportReadiness({ run }),
    recovery: {
      canRetryGeneration,
      retryLabel: canRetryGeneration ? 'Retry generation' : 'Generate action',
      message: recoveryMessage
    },
    ...(promptProvenance ? { promptProvenance } : {})
  }
}

const createPublicRun = ({ dataDir, run, developerMode = false }) => {
  const publicRun = createPublicLogValue({ dataDir, value: run })
  const normalizedBackend = normalizeCreatorBackend(run.backend || run.input?.backend, FIXTURE_BACKEND)
  const wizardState = createWizardState({ dataDir, run })
  const workflowGuidance = createWorkflowGuidance({ dataDir, run })
  const buttonStates = createDashboardButtonStates({
    dataDir,
    run: {
      ...run,
      wizardState
    }
  })
  const actionLane = createActionLane({
    dataDir,
    run: {
      ...run,
      wizardState
    },
    buttonStates,
    importHandoff: workflowGuidance.import.handoff
  })
  const reviewCheckpoint = createReviewCheckpoint({
    dataDir,
    run,
    wizardState,
    workflowGuidance,
    actionLane
  })
  const reviewSnapshot = createReviewSnapshot({
    dataDir,
    run,
    wizardState,
    workflowGuidance,
    actionLane,
    reviewCheckpoint
  })
  return {
    ...publicRun,
    backend: normalizedBackend,
    modelProvider: normalizedBackend,
    input: {
      ...(publicRun.input || {}),
      backend: normalizedBackend
    },
    backendStatus: {
      ...(publicRun.backendStatus || {}),
      backend: normalizedBackend
    },
    artifacts: createPublicArtifacts({ dataDir, artifacts: run.artifacts || {} }),
    developerPrompt: createDeveloperPrompt({ dataDir, run }),
    recovery: createPublicRecovery({ dataDir, run }),
    dashboard: createDashboardState({ dataDir, run, developerMode }),
    wizardState,
    workflowGuidance,
    reviewCheckpoint,
    reviewSnapshot,
    actionLane
  }
}

const createFullPetVisualReview = ({ dataDir, run, atlasValidation }) => {
  const visualReview = atlasValidation?.visualReview
  if (!visualReview || typeof visualReview !== 'object') return null
  const contactSheet = normalizeRelativeArtifactPath(visualReview.contactSheet)
  if (!contactSheet) return null

  try {
    resolveDataRelativeArtifactPath({
      dataDir,
      relativePath: contactSheet,
      label: 'Full-pet visual review contact sheet',
      expectedExtension: '.png'
    })
  } catch (_) {
    return null
  }

  const previews = Array.isArray(visualReview.previews)
    ? visualReview.previews.flatMap((preview) => {
      const actionId = String(preview?.actionId || '').trim()
      const previewPath = normalizeRelativeArtifactPath(preview?.path)
      if (!OFFICIAL_FULL_PET_ACTION_ID_SET.has(actionId) || !previewPath) return []
      try {
        resolveDataRelativeArtifactPath({
          dataDir,
          relativePath: previewPath,
          label: 'Full-pet visual review preview',
          expectedExtension: '.gif'
        })
      } catch (_) {
        return []
      }
      return [{
        actionId,
        path: previewPath,
        previewUrl: `/api/runs/${encodeURIComponent(run.runId)}/full-pet/previews/${encodeURIComponent(actionId)}.gif`,
        frameCount: Number.isFinite(Number(preview?.frameCount)) ? Number(preview.frameCount) : 0,
        durations: Array.isArray(preview?.durations)
          ? preview.durations.map((duration) => Number(duration)).filter((duration) => Number.isFinite(duration) && duration > 0)
          : []
      }]
    })
    : []

  return {
    contactSheet,
    contactSheetUrl: `/api/runs/${encodeURIComponent(run.runId)}/full-pet/contact-sheet.png`,
    previews
  }
}

const createActionReview = ({ dataDir, run }) => {
  const actionFrames = run.artifacts?.actionFrames
  const action = Array.isArray(run.generationTask?.actions) ? run.generationTask.actions[0] : null
  if (!actionFrames) return null
  const reviewState = createActionFrameReviewGate({ dataDir, run })
  const qa = reviewState.qa
  const actionId = actionFrames.actionId
  const frameCount = actionFrames.frameCount || action?.frameCount || 0
  const previewFrames = Array.from({ length: Math.min(32, Math.max(0, Number(frameCount) || 0)) }, (_entry, index) => {
    const fileName = `${String(index + 1).padStart(4, '0')}.png`
    return {
      fileName,
      width: actionFrames.frameWidth || 0,
      height: actionFrames.frameHeight || 0,
      url: `/api/runs/${encodeURIComponent(run.runId)}/action-frames/${encodeURIComponent(actionId)}/${fileName}`
    }
  })
  const playback = createPlaybackDiagnostics({
    frameCount,
    loop: Boolean(qa?.loop ?? action?.loop),
    frameDurationsMs: qa?.playback?.frameDurationsMs
  })
  return {
    actionId: createPublicText({ dataDir, value: actionId }),
    name: createPublicText({ dataDir, value: actionFrames.name || action?.name || actionFrames.actionId }),
    frameCount,
    frameWidth: actionFrames.frameWidth || 0,
    frameHeight: actionFrames.frameHeight || 0,
    playback: createPublicLogValue({ dataDir, value: playback }),
    qa: toDataRelativePath({ dataDir, targetPath: actionFrames.qa }),
    reviewGate: createPublicLogValue({ dataDir, value: reviewState.reviewGate }),
    qaStatus: createPublicText({ dataDir, value: reviewState.reviewGate.status }),
    qaWarnings: createPublicTextList({ dataDir, values: reviewState.qaWarnings }),
    repairs: createPublicLogValue({ dataDir, value: reviewState.repairs }),
    visiblePixelSummary: createPublicLogValue({ dataDir, value: reviewState.visiblePixelSummary }),
    contactSheet: toDataRelativePath({ dataDir, targetPath: actionFrames.contactSheet }),
    contactSheetUrl: actionFrames.contactSheet
      ? `/api/runs/${encodeURIComponent(run.runId)}/action-frames/${encodeURIComponent(actionId)}/contact-sheet.png`
      : '',
    previewFrames,
    triggerProposal: createPublicLogValue({ dataDir, value: actionFrames.triggerProposal || action?.triggerProposal || { type: 'unbound' } }),
    importStatus: run.importStatus || 'not-imported'
  }
}

const createFullPetRepairCoverage = ({ dataDir, run }) => {
  const qualityFirst = run.qualityFirst
  if (!['cancelled', 'failed', 'ready_for_review', 'recovery-required'].includes(run.status) ||
    run.generationTask?.mode !== 'full-pet' || run.generationTask.pipeline !== 'quality-first-v1' ||
    !qualityFirst?.acceptedCanonical?.candidateId || !qualityFirst.acceptedCanonical.sha256) return null
  const runDir = path.join(dataDir, 'runs', run.runId)
  const plan = readJsonArtifact({ dataDir, targetPath: path.join(runDir, 'sprite-plan.json'), label: 'Sprite plan' })
  const profile = readJsonArtifact({ dataDir, targetPath: path.join(runDir, 'character-scale-profile.json'), label: 'Scale profile' })
  const checkpoints = readActionCheckpoints({ dataDir, runId: run.runId }).actions
  const actions = qualityFirst.actionResults || {}
  const right = checkpoints?.['running-right']
  const hasAcceptedCheckpoint = (checkpoint) => Boolean(plan?.hash && profile?.hash &&
    checkpoint?.ok === true && checkpoint.row?.frames?.length &&
    checkpoint.bindings?.planHash === plan.hash && checkpoint.bindings?.profileHash === profile.hash &&
    checkpoint.bindings?.canonicalHash === qualityFirst.acceptedCanonical.sha256)
  const rejectedRunningPair = hasRejectedRunningPair(run)
  const canRecoverRunningLeft = Boolean(!rejectedRunningPair && hasAcceptedCheckpoint(right) &&
    actions['running-left']?.ok !== true && checkpoints?.['running-left']?.ok !== true)
  const canResumeRunningLeftPackage = hasAcceptedCheckpoint(right) && hasAcceptedCheckpoint(checkpoints?.['running-left']) &&
    canResumeRunningMirrorPackaging({ run, checkpoints })
  if (run.status !== 'cancelled' && !rejectedRunningPair && !canRecoverRunningLeft && !canResumeRunningLeftPackage) return null
  const availableActionIds = OFFICIAL_FULL_PET_ACTION_IDS.filter((actionId) =>
    actions[actionId]?.ok === true || (actionId === 'running-right' && canRecoverRunningLeft) ||
    (['running-left', 'running-right'].includes(actionId) && canResumeRunningLeftPackage))
  const omittedActionIds = OFFICIAL_FULL_PET_ACTION_IDS.filter((actionId) => !availableActionIds.includes(actionId))
  return {
    availableActionIds,
    omittedActionIds,
    canRecoverRunningLeft,
    canResumeRunningLeftPackage,
    rejectedRunningPair,
    retryActionIds: plan ? omittedActionIds.filter((actionId) => actionId !== 'running-left' && (actionId === 'idle' || profile?.hash)) : [],
    canRetryIdentity: Boolean(plan),
    actionAvailability: Object.fromEntries(omittedActionIds.map((actionId) => [
      actionId, { reason: actions[actionId]?.failureCode || 'not-generated' }
    ]))
  }
}

const createFullPetReview = ({ dataDir, run }) => {
  if (run.artifacts?.actionFrames) return null
  const hasFullPetArtifacts = Boolean(
    run.artifacts?.spritesheet ||
    run.artifacts?.petJson ||
    run.artifacts?.outputDir ||
    run.importedPackId ||
    run.activatedPackId
  )
  if (run.generationTask?.mode !== 'full-pet' && !hasFullPetArtifacts) return null
  const artifacts = run.artifacts || {}
  const reviewState = createFullPetReviewGate({ dataDir, run })
  const importedPhase = run.status === 'imported'
  const atlasValidation = readFullPetAtlasValidation({ dataDir, run })
  const rowValidation = readFullPetRowValidation({ dataDir, run })
  const visualReview = createFullPetVisualReview({ dataDir, run, atlasValidation })
  const publicSourceImageValidation = importedPhase && reviewState.sourceImageValidation
    ? {
        ...reviewState.sourceImageValidation,
        sourceRelativePath: ''
      }
    : reviewState.sourceImageValidation
  const publicReviewState = importedPhase
    ? {
        currentSourceImage: '',
        qaSourceImage: '',
        requiresCurrentSourceMatch: false,
        sourceImageMatchesCurrent: true,
        reviewGate: {
          status: 'ready',
          ready: true,
          reason: ''
        }
      }
    : reviewState
  const sourceImage = importedPhase
    ? reviewState.currentSourceImage
    : (reviewState.currentSourceImage || reviewState.qaSourceImage)
  return {
    petId: createPublicText({ dataDir, value: run.petId || '' }),
    displayName: createPublicText({ dataDir, value: run.input?.petName || run.petId || '' }),
    outputDir: toDataRelativePath({ dataDir, targetPath: artifacts.outputDir }),
    petJson: toDataRelativePath({ dataDir, targetPath: artifacts.petJson }),
    spritesheet: toDataRelativePath({ dataDir, targetPath: artifacts.spritesheet }),
    bundle: toDataRelativePath({ dataDir, targetPath: artifacts.bundle }),
    qa: toDataRelativePath({ dataDir, targetPath: artifacts.qa }),
    sourceImageQa: toDataRelativePath({ dataDir, targetPath: artifacts.sourceImageQa }),
    actionTaskQa: toDataRelativePath({ dataDir, targetPath: artifacts.actionTaskQa }),
    sourceImage,
    currentSourceImage: publicReviewState.currentSourceImage,
    qaSourceImage: publicReviewState.qaSourceImage,
    requiresCurrentSourceMatch: publicReviewState.requiresCurrentSourceMatch,
    sourceImageMatchesCurrent: publicReviewState.sourceImageMatchesCurrent,
    reviewGate: publicReviewState.reviewGate,
    sourceImageValidation: createPublicLogValue({ dataDir, value: publicSourceImageValidation }),
    atlasValidation: createPublicLogValue({ dataDir, value: atlasValidation }),
    repairCoverage: createPublicLogValue({ dataDir, value: createFullPetRepairCoverage({ dataDir, run }) }),
    rowValidation: createPublicLogValue({ dataDir, value: rowValidation }),
    artReadiness: createPublicLogValue({
      dataDir,
      value: run.artifacts?.generatedImage?.artReadiness || {
        level: 'technical-chain-ready',
        approved: false,
        reason: 'no-matching-human-art-approval'
      }
    }),
    visualReview,
    spritesheetUrl: artifacts.spritesheet
      ? `/api/runs/${encodeURIComponent(run.runId)}/spritesheet.webp`
      : '',
    sourceImageUrl: sourceImage
      ? `/api/runs/${encodeURIComponent(run.runId)}/source-image.png`
      : ''
  }
}

module.exports = {
  OFFICIAL_FULL_PET_ACTION_ID_SET,
  toPublicLogString,
  createPublicText,
  createPublicLogValue,
  createPublicLogEntry,
  createPublicTextList,
  isDeveloperMode,
  readActionFrameQa,
  readFullPetAtlasValidation,
  readFullPetRowValidation,
  createFullPetReviewGate,
  createActionFrameReviewGate,
  createFullPetVisualReview,
  createActionReview,
  createFullPetRepairCoverage,
  createFullPetReview,
  createPublicRun
}
