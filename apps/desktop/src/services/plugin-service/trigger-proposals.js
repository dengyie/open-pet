const { TRIGGER_PROPOSAL_TYPES, isRecord } = require('./constants')

const toSafeProposalSegment = (value, fallback = 'unknown') => {
  const normalized = String(value || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32)
  return normalized || fallback
}

/**
 * Create helper functions for building and deduplicating trigger proposals
 * emitted by plugin commands that import actions.
 */
const createTriggerProposalSupport = ({ actionService, appendLog }) => {
  const getExistingTriggerProposalItem = (proposalId) => {
    const currentConfig = actionService?.getConfig?.() || actionService?.getPreviewConfig?.() || {}
    const inbox = Array.isArray(currentConfig.triggerProposalInbox) ? currentConfig.triggerProposalInbox : []
    return inbox.find((item) => item?.id === proposalId) || null
  }

  const buildImportedTriggerProposalSubmission = ({ pluginId, commandId, parsedResult, importedActionIds }) => {
    if (!actionService?.submitTriggerProposal || !isRecord(parsedResult)) return null
    const candidate = isRecord(parsedResult.triggerProposal) ? parsedResult.triggerProposal : null
    if (!candidate) return null
    const type = String(candidate.type || '')
    if (!TRIGGER_PROPOSAL_TYPES.has(type)) return null
    const observedActionIds = Array.isArray(importedActionIds) ? importedActionIds.filter(Boolean) : []
    if (observedActionIds.length < 1) return null
    const run = isRecord(parsedResult.run) ? parsedResult.run : null
    const runActionId = typeof run?.importedActionId === 'string' ? run.importedActionId : ''
    const candidateActionId = typeof candidate.actionId === 'string' ? candidate.actionId : ''
    const actionId = observedActionIds.includes(candidateActionId)
      ? candidateActionId
      : (observedActionIds.includes(runActionId) ? runActionId : (observedActionIds.length === 1 ? observedActionIds[0] : ''))
    if (!actionId || !observedActionIds.includes(actionId)) return null
    const runId = typeof run?.runId === 'string' ? run.runId : ''
    return {
      id: [
        'proposal',
        'auto',
        toSafeProposalSegment(pluginId),
        toSafeProposalSegment(commandId),
        toSafeProposalSegment(runId, 'no-run'),
        toSafeProposalSegment(type),
        toSafeProposalSegment(actionId)
      ].join(':').slice(0, 160),
      actionId,
      type,
      binding: typeof candidate.binding === 'string' ? candidate.binding : '',
      sourcePluginId: pluginId,
      sourceRunId: runId,
      sourceCommandId: commandId,
      message: typeof candidate.notes === 'string' && candidate.notes
        ? candidate.notes
        : (typeof candidate.message === 'string' ? candidate.message : '')
    }
  }

  const attachQueuedTriggerProposal = ({ pluginId, commandId, parsedResult, importedActionIds }) => {
    const submission = buildImportedTriggerProposalSubmission({ pluginId, commandId, parsedResult, importedActionIds })
    if (!submission) return parsedResult
    const existingProposal = getExistingTriggerProposalItem(submission.id)
    const proposal = existingProposal || actionService.submitTriggerProposal(submission).proposal
    appendLog({
      pluginId,
      commandId,
      level: 'info',
      message: existingProposal
        ? `Trigger proposal already queued: ${proposal.id}`
        : `Trigger proposal queued: ${proposal.id}`
    })
    return isRecord(parsedResult)
      ? { ...parsedResult, proposal }
      : parsedResult
  }

  return {
    attachQueuedTriggerProposal
  }
}

module.exports = {
  createTriggerProposalSupport
}
