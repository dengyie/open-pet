// Workflow guidance, import handoff, smoke command hints, and review summary builders.
const { FIXTURE_BACKEND, normalizeCreatorBackend, usesHostProviderBackend } = require('../../lib/backend-mode')
const {
  createPublicText,
  createPublicLogValue,
  createPublicTextList
} = require('../studio-public-text')
const { createFullPetReviewGate } = require('../studio-full-pet-review')
const { createActionFrameReviewGate } = require('./action-review')
const { createGenerationUsageSummary } = require('./recovery-and-usage')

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

module.exports = {
  createImportedFollowUp,
  createWorkflowGuidance
}
