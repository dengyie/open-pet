// Dashboard button states, action lane, review checkpoint, and snapshot builders.
const {
  createPublicText,
  createPublicLogValue
} = require('../studio-public-text')
const { createFullPetReviewGate } = require('../studio-full-pet-review')
const { createActionFrameReviewGate } = require('./action-review')
const { isCancelledProviderRun } = require('./recovery-and-usage')
const { createImportedFollowUp } = require('./workflow-guidance')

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

module.exports = {
  createDashboardButtonStates,
  createActionLane,
  createReviewCheckpoint,
  createReviewSnapshot
}
