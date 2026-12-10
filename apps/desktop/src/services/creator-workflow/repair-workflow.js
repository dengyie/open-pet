// Workflow operation with explicit service dependencies.
const createRunRepairWorkflow = dependencies => {
  const { CREATOR_STUDIO_PLUGIN_ID, CREATOR_STUDIO_RETRY_ACTION_COMMAND_ID, CREATOR_STUDIO_RETRY_IDENTITY_COMMAND_ID, assertPluginReady, createRunView, createWorkflowResult, getCommandMessage, getCreatorStudioRun, hatchPetAgentService, isSafePathSegment, isSafeRunId, normalizeText, pluginService, readBasicActionCoverage, readWorkflowDiagnostics, resolveOfficialActionCoverage, runExclusively, startProgressPolling, updateWorkflowProgress } = dependencies
  return async ({ runId, actionId = '', retainedCandidateId = '', commandId, label, signal }) => {
    const normalizedRunId = normalizeText(runId)
    const normalizedActionId = normalizeText(actionId)
    if (!normalizedRunId) {
      return createWorkflowResult({
        state: 'missing-input',
        code: 'missing_run_id',
        message: 'Creator repair requires a run id'
      })
    }
    if (!isSafeRunId(normalizedRunId)) {
      return createWorkflowResult({
        state: 'missing-input',
        code: 'invalid_run_id',
        message: 'Creator repair requires a safe run id'
      })
    }
    if (commandId === CREATOR_STUDIO_RETRY_ACTION_COMMAND_ID && !normalizedActionId) {
      return createWorkflowResult({
        state: 'missing-input',
        code: 'missing_action_id',
        message: 'Creator action repair requires an action id'
      })
    }
    if (commandId === CREATOR_STUDIO_RETRY_ACTION_COMMAND_ID && !isSafePathSegment(normalizedActionId)) {
      return createWorkflowResult({
        state: 'missing-input',
        code: 'invalid_action_id',
        message: 'Creator action repair requires a safe action id'
      })
    }
    return runExclusively({
      mode: 'full-pet',
      message: label,
      signal
    }, async () => {
      assertPluginReady()
      const pluginDataDir = pluginService.getPluginCreatorDataDir(CREATOR_STUDIO_PLUGIN_ID)
      updateWorkflowProgress({ runId: normalizedRunId, commandId, message: label })
      startProgressPolling()
      await hatchPetAgentService?.renewBudgetWindow?.({ runId: normalizedRunId, reason: commandId, force: true })
      signal?.throwIfAborted()
      const commandResult = await pluginService.runCommand(CREATOR_STUDIO_PLUGIN_ID, commandId, {
        runId: normalizedRunId,
        ...(normalizedActionId ? { actionId: normalizedActionId } : {}),
        ...(retainedCandidateId ? { retainedCandidateId } : {})
      }, { signal })
      const run = getCreatorStudioRun(commandResult)
      if (!run?.runId) throw new Error('Creator Studio repair did not return a run')
      const coverage = readBasicActionCoverage({ pluginDataDir, runId: run.runId })
      const { basicActions } = resolveOfficialActionCoverage(coverage)
      const identityReviewPending = commandId === CREATOR_STUDIO_RETRY_IDENTITY_COMMAND_ID && (
        normalizeText(run.status) === 'awaiting_identity_review' ||
        normalizeText(run.qualityFirst?.phase) === 'awaiting_identity_review'
      )
      const recoveryRequired = normalizeText(run.status) === 'recovery-required' || normalizeText(run.qualityFirst?.phase) === 'recovery-required'
      const retainedPrevious = commandResult?.result?.repair?.retainedPrevious === true
      const state = retainedPrevious && normalizeText(run.status) === 'imported' ? 'completed' : identityReviewPending
        ? 'awaiting-identity-review'
        : recoveryRequired
          ? 'recovery-required'
          : 'review-required'
      const code = retainedPrevious ? 'action_replacement_retained' : identityReviewPending
        ? 'identity_review_required'
        : recoveryRequired
          ? 'idle_recovery_required'
          : commandId === CREATOR_STUDIO_RETRY_ACTION_COMMAND_ID
            ? 'action_repair_review_required'
            : 'identity_repair_review_required'
      const message = retainedPrevious ? `动作 ${normalizedActionId} 本次替换未完成，原动作和当前桌宠已保留，可稍后重试`
        : identityReviewPending
        ? `Canonical identity 候选已重新生成，请选择一个可用候选继续 run ${run.runId}`
        : recoveryRequired
          ? `idle 仍未通过质量门；已保留资产，请导出恢复包或重新生成身份 run ${run.runId}`
          : commandId === CREATOR_STUDIO_RETRY_ACTION_COMMAND_ID
            ? `动作 ${normalizedActionId} 已重新生成，请在 Creator Studio 复查 run ${run.runId}`
            : `Canonical identity 已重新生成，请在 Creator Studio 复查全部动作 run ${run.runId}`
      return createWorkflowResult({
        state,
        code,
        message,
        run: createRunView({
          state,
          mode: 'full-pet',
          runId: run.runId,
          commandId,
          message: getCommandMessage(commandResult, label)
        }),
        basicActions,
        diagnostics: readWorkflowDiagnostics({ pluginDataDir, runId: run.runId })
      })
    })
  }
}

module.exports = { createRunRepairWorkflow }
