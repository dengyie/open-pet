// Workflow operation with explicit service dependencies.
const createAcceptCreatorActionCandidate = dependencies => {
  const { CREATOR_STUDIO_ACCEPT_ACTION_CANDIDATE_COMMAND_ID, CREATOR_STUDIO_PLUGIN_ID, SAFE_ID_PATTERN, assertPluginReady, createRunView, createUniqueTextList, createWorkflowResult, getCommandMessage, getCreatorStudioRun, isSafePathSegment, isSafeRunId, normalizeText, pluginService, readWorkflowDiagnostics, runExclusively, startProgressPolling, updateWorkflowProgress } = dependencies
  return async ({
    runId,
    actionId,
    candidateId,
    sha256,
    qualityOverride = false,
    acknowledgedWarningCodes = [],
    signal
  } = {}) => {
    const normalizedRunId = normalizeText(runId)
    const normalizedActionId = normalizeText(actionId)
    const normalizedCandidateId = normalizeText(candidateId)
    const normalizedSha256 = normalizeText(sha256).toLowerCase()
    const normalizedWarningCodes = createUniqueTextList(acknowledgedWarningCodes)
      .filter((code) => SAFE_ID_PATTERN.test(code))
      .slice(0, 32)
    if (!normalizedRunId || !normalizedActionId || !normalizedCandidateId || !normalizedSha256) {
      return createWorkflowResult({
        state: 'missing-input',
        code: 'missing_action_candidate_acceptance',
        message: '选择动作候选需要 runId、actionId、candidateId 和 sha256'
      })
    }
    if (
      !isSafeRunId(normalizedRunId) ||
      !isSafePathSegment(normalizedActionId) ||
      !isSafePathSegment(normalizedCandidateId) ||
      !/^[a-f0-9]{64}$/.test(normalizedSha256)
    ) {
      return createWorkflowResult({
        state: 'missing-input',
        code: 'invalid_action_candidate_acceptance',
        message: '动作候选标识或 sha256 不符合安全契约'
      })
    }
    return runExclusively({
      mode: 'full-pet',
      message: `正在采用已有动作候选 ${normalizedActionId}/${normalizedCandidateId}`,
      signal
    }, async () => {
      assertPluginReady()
      const pluginDataDir = pluginService.getPluginCreatorDataDir(CREATOR_STUDIO_PLUGIN_ID)
      updateWorkflowProgress({
        runId: normalizedRunId,
        commandId: CREATOR_STUDIO_ACCEPT_ACTION_CANDIDATE_COMMAND_ID,
        message: `正在复用 ${normalizedActionId} 的已有候选 ${normalizedCandidateId}`
      })
      startProgressPolling()
      const commandResult = await pluginService.runCommand(
        CREATOR_STUDIO_PLUGIN_ID,
        CREATOR_STUDIO_ACCEPT_ACTION_CANDIDATE_COMMAND_ID,
        {
          runId: normalizedRunId,
          actionId: normalizedActionId,
          candidateId: normalizedCandidateId,
          sha256: normalizedSha256,
          ...(qualityOverride === true ? { qualityOverride: true, acknowledgedWarningCodes: normalizedWarningCodes } : {})
        },
        { signal }
      )
      const run = getCreatorStudioRun(commandResult)
      if (!run?.runId) throw new Error('Creator Studio action candidate acceptance did not return a run')
      const diagnostics = readWorkflowDiagnostics({ pluginDataDir, runId: run.runId })
      const recoveryRequired = normalizeText(run.status) === 'recovery-required' || diagnostics?.progress?.qualityFirst?.phase === 'recovery-required'
      const state = recoveryRequired ? 'recovery-required' : 'review-required'
      return createWorkflowResult({
        state,
        code: recoveryRequired ? 'action_candidate_recovery_required' : 'action_candidate_accepted_review_required',
        message: recoveryRequired
          ? `已采用动作候选 ${normalizedCandidateId}，但依赖资产仍需处理；请复查 run ${run.runId}`
          : `已采用动作候选 ${normalizedCandidateId}，未产生新的图片费用；请复查 run ${run.runId}`,
        run: createRunView({
          state,
          mode: 'full-pet',
          runId: run.runId,
          commandId: CREATOR_STUDIO_ACCEPT_ACTION_CANDIDATE_COMMAND_ID,
          message: getCommandMessage(commandResult, 'Action candidate accepted'),
          diagnostics
        }),
        diagnostics
      })
    })
  }
}

module.exports = { createAcceptCreatorActionCandidate }
