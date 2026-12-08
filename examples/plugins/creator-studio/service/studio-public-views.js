const { FIXTURE_BACKEND, normalizeCreatorBackend } = require('../lib/backend-mode')
const { toDataRelativePath } = require('./studio-http-helpers')
const {
  toPublicLogString,
  createPublicText,
  createPublicLogValue,
  createPublicLogEntry,
  createPublicTextList,
  isDeveloperMode
} = require('./studio-public-text')
const {
  OFFICIAL_FULL_PET_ACTION_ID_SET,
  readFullPetAtlasValidation,
  readFullPetRowValidation,
  createFullPetReviewGate,
  createFullPetVisualReview,
  createFullPetRepairCoverage,
  createFullPetReview
} = require('./studio-full-pet-review')
const {
  createDeveloperPrompt,
  createPromptProvenance
} = require('./public-views/prompt-provenance')
const {
  isCancelledProviderRun,
  createPublicRecovery
} = require('./public-views/recovery-and-usage')
const {
  readActionFrameQa,
  createActionFrameReviewGate,
  createActionReview
} = require('./public-views/action-review')
const {
  createImportedFollowUp,
  createWorkflowGuidance
} = require('./public-views/workflow-guidance')
const {
  createDashboardButtonStates,
  createActionLane,
  createReviewCheckpoint,
  createReviewSnapshot
} = require('./public-views/action-lane')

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
