// Workflow operation with explicit service dependencies.
const createAcceptCreatorIdentity = dependencies => {
  const { CREATOR_STUDIO_ACCEPT_IDENTITY_COMMAND_ID, CREATOR_STUDIO_PLUGIN_ID, SAFE_ID_PATTERN, assertPluginReady, createRunView, createUniqueTextList, createWorkflowResult, getCommandMessage, getCreatorStudioRun, isSafePathSegment, isSafeRunId, normalizeText, pluginService, readWorkflowDiagnostics, runExclusively, startProgressPolling, updateWorkflowProgress } = dependencies
  return async ({ runId, candidateId, sha256, qualityOverride = false, acknowledgedWarningCodes = [], signal } = {}) => {
    const normalizedRunId = normalizeText(runId)
    const normalizedCandidateId = normalizeText(candidateId)
    const normalizedSha256 = normalizeText(sha256).toLowerCase()
    const normalizedWarningCodes = createUniqueTextList(acknowledgedWarningCodes)
      .filter((code) => SAFE_ID_PATTERN.test(code))
      .slice(0, 32)
    if (!normalizedRunId || !normalizedCandidateId || !normalizedSha256) {
      return createWorkflowResult({
        state: 'missing-input',
        code: 'missing_identity_acceptance',
        message: '接受身份候选需要 runId、candidateId 和 sha256'
      })
    }
    if (!isSafeRunId(normalizedRunId) || !isSafePathSegment(normalizedCandidateId) || !/^[a-f0-9]{64}$/.test(normalizedSha256)) {
      return createWorkflowResult({
        state: 'missing-input',
        code: 'invalid_identity_acceptance',
        message: '身份候选标识或 sha256 不符合安全契约'
      })
    }
    return runExclusively({
      mode: 'full-pet',
      message: `正在接受身份候选 ${normalizedCandidateId} 并生成动作`,
      signal
    }, async () => {
      assertPluginReady()
      const pluginDataDir = pluginService.getPluginCreatorDataDir(CREATOR_STUDIO_PLUGIN_ID)
      updateWorkflowProgress({
        runId: normalizedRunId,
        commandId: CREATOR_STUDIO_ACCEPT_IDENTITY_COMMAND_ID,
        message: `身份候选 ${normalizedCandidateId} 已接受，正在生成 idle 与后续动作`
      })
      startProgressPolling()
      const commandResult = await pluginService.runCommand(
        CREATOR_STUDIO_PLUGIN_ID,
        CREATOR_STUDIO_ACCEPT_IDENTITY_COMMAND_ID,
        {
          runId: normalizedRunId,
          candidateId: normalizedCandidateId,
          sha256: normalizedSha256,
          ...(qualityOverride === true ? { qualityOverride: true, acknowledgedWarningCodes: normalizedWarningCodes } : {})
        },
        { signal }
      )
      const run = getCreatorStudioRun(commandResult)
      if (!run?.runId) throw new Error('Creator Studio identity acceptance did not return a run')
      const diagnostics = readWorkflowDiagnostics({ pluginDataDir, runId: run.runId })
      const recoveryRequired = normalizeText(run.status) === 'recovery-required' || diagnostics?.progress?.qualityFirst?.phase === 'recovery-required'
      const state = recoveryRequired ? 'recovery-required' : 'review-required'
      return createWorkflowResult({
        state,
        code: recoveryRequired ? 'idle_recovery_required' : 'identity_accepted_review_required',
        message: recoveryRequired
          ? `身份候选已接受，但 idle 未通过质量门；请导出恢复包或重新生成身份 run ${run.runId}`
          : `身份候选已接受，动作候选已生成；请复查 run ${run.runId}`,
        run: createRunView({
          state,
          mode: 'full-pet',
          runId: run.runId,
          commandId: CREATOR_STUDIO_ACCEPT_IDENTITY_COMMAND_ID,
          message: getCommandMessage(commandResult, 'Identity accepted'),
          diagnostics
        }),
        diagnostics
      })
    })
  }
}

module.exports = { createAcceptCreatorIdentity }
