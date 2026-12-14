// Core multi-stage Creator Studio workflow execution (draft -> confirm -> generate -> review).
const {
  CREATOR_STUDIO_CONFIRM_COMMAND_ID,
  CREATOR_STUDIO_GENERATE_COMMAND_ID,
  CREATOR_STUDIO_PLUGIN_ID,
  CREATOR_STUDIO_SERVICE_ID,
  LOCAL_RIG_DECOMPOSE_BACKENDS,
  RIG_CREATION_MODES,
  normalizeText
} = require('./values')
const {
  createCreatorProviderReadiness,
  createHatchPetBlockedMessage,
  createProviderBlockedMessage,
  createProviderView,
  createRunView,
  createWorkflowResult,
  getCommandMessage,
  getCreatorStudioRun,
  getCreatorStudioRunId,
  getPluginServiceRuntimeStatus
} = require('./views')
const { readWorkflowDiagnostics } = require('./progress')
const { readBasicActionCoverage, resolveOfficialActionCoverage } = require('./assets')
const { settleGeneratingRunAfterCommandTermination } = require('../../../../../examples/plugins/creator-studio/lib/run-store.js')
const { sanitizeLogText } = require('../log-safety')

const CONTRACT_FAILURE_CODES = new Set([
  'reference_image_required',
  'reference_image_count_invalid',
  'reference_image_invalid',
  'reference_image_unusable',
  'image_prompt_contract_invalid',
  'image_prompt_internal_term'
])

const createHatchPetAgentDiagnostics = (shadow) => shadow
  ? {
      mode: 'shadow',
      status: normalizeText(shadow.status).slice(0, 80),
      code: normalizeText(shadow.code).slice(0, 80),
      decision: normalizeText(shadow.decision?.decision).slice(0, 80),
      decisionId: normalizeText(shadow.decisionId).slice(0, 128)
    }
  : null

const createRunWorkflow = ({
  pluginService,
  imageGenerationModelService,
  creatorReferenceService,
  hatchPetAgentService,
  idFactory,
  nowMs,
  recordLog,
  assertPluginReady,
  resolveCommandId,
  setLastRun,
  updateWorkflowProgress,
  startProgressPolling,
  getProviderHealth,
  getHatchPetStaticReadiness,
  checkHatchPetGenerationCapability,
  approvalRevokedMessage
}) => {
  const buildBlockedResult = ({ state, code, message, hatchPetAgent }) => {
    const result = createWorkflowResult({
      state,
      code,
      message,
      ...(hatchPetAgent ? { hatchPetAgent } : {})
    })
    setLastRun(result.run)
    return result
  }

  return async ({
    mode,
    task,
    payload,
    referenceTarget,
    prepareReference = null,
    isFullPet = false,
    creationMode = '',
    decomposeBackend = '',
    signal
  }) => {
    signal?.throwIfAborted()
    const effectiveCreationMode = normalizeText(creationMode || task?.creationMode || payload?.creationMode)
    const effectiveDecomposeBackend = normalizeText(decomposeBackend || task?.decomposeBackend || payload?.decomposeBackend)
    const isRigMode = RIG_CREATION_MODES.has(effectiveCreationMode)
    const isLocalRigSynthesis = isRigMode && LOCAL_RIG_DECOMPOSE_BACKENDS.has(effectiveDecomposeBackend)
    const skipCloudGates = isFullPet && isLocalRigSynthesis
    const commandOptions = signal ? { signal } : undefined
    const requestId = idFactory()
    const startedAt = Date.now()
    const plugin = assertPluginReady()
    const providerConfig = imageGenerationModelService.getConfig()
    recordLog({
      level: 'info',
      event: 'creator.workflow.started',
      message: 'Creator workflow started',
      details: {
        requestId,
        mode,
        isFullPet,
        ...(effectiveCreationMode ? { creationMode: effectiveCreationMode } : {}),
        ...(effectiveDecomposeBackend ? { decomposeBackend: effectiveDecomposeBackend } : {}),
        providerModel: normalizeText(providerConfig?.model),
        serviceStatus: getPluginServiceRuntimeStatus(plugin, CREATOR_STUDIO_SERVICE_ID)
      }
    })

    const hatchPetStaticReadiness = isFullPet && !skipCloudGates ? getHatchPetStaticReadiness() : null
    if (isFullPet && !skipCloudGates && hatchPetStaticReadiness?.ok !== true) {
      recordLog({
        level: 'error',
        event: 'creator.workflow.blocked',
        message: 'Creator workflow blocked by Hatch-pet Agent readiness',
        details: {
          requestId,
          mode,
          hatchPetCode: normalizeText(hatchPetStaticReadiness.code),
          hatchPetMessage: sanitizeLogText(createHatchPetBlockedMessage(hatchPetStaticReadiness), { maxChars: 240 })
        }
      })
      return buildBlockedResult({
        state: 'hatch-pet-not-ready',
        code: normalizeText(hatchPetStaticReadiness.code) || 'hatch_pet_not_ready',
        message: createHatchPetBlockedMessage(hatchPetStaticReadiness),
        hatchPetAgent: hatchPetStaticReadiness
      })
    }

    let health = null
    if (!skipCloudGates) {
      health = await getProviderHealth({ signal })
      signal?.throwIfAborted()
      const providerReadiness = createCreatorProviderReadiness({
        config: imageGenerationModelService.getConfig(),
        health
      })
      if (!providerReadiness.ok) {
        recordLog({
          level: 'error',
          event: 'creator.workflow.blocked',
          message: 'Creator workflow blocked by image provider health',
          details: {
            requestId,
            mode,
            providerCode: normalizeText(providerReadiness.code),
            providerMessage: sanitizeLogText(providerReadiness.message || '', { maxChars: 240 })
          }
        })
        return buildBlockedResult({
          state: 'provider-not-ready',
          code: normalizeText(providerReadiness.code) || 'provider_not_ready',
          message: createProviderBlockedMessage(providerReadiness)
        })
      }
    }

    const hatchPetCapability = isFullPet && !skipCloudGates ? await checkHatchPetGenerationCapability(signal) : null
    signal?.throwIfAborted()
    if (isFullPet && !skipCloudGates && hatchPetCapability?.ok !== true) {
      recordLog({
        level: 'error',
        event: 'creator.workflow.blocked',
        message: 'Creator workflow blocked by Hatch-pet Agent capability',
        details: {
          requestId,
          mode,
          hatchPetCode: normalizeText(hatchPetCapability.code),
          hatchPetMessage: sanitizeLogText(hatchPetCapability.message || '', { maxChars: 240 })
        }
      })
      return buildBlockedResult({
        state: 'hatch-pet-not-ready',
        code: normalizeText(hatchPetCapability.code) || 'hatch_pet_capability_unavailable',
        message: createHatchPetBlockedMessage(hatchPetCapability),
        hatchPetAgent: hatchPetCapability
      })
    }

    if (typeof prepareReference === 'function') {
      try {
        await prepareReference()
      } catch (error) {
        return createWorkflowResult({
          state: 'missing-input',
          code: 'invalid_reference_image',
          message: error?.message || '参考图片不可用'
        })
      }
    }

    const pluginDataDir = pluginService.getPluginCreatorDataDir(CREATOR_STUDIO_PLUGIN_ID)
    const commandId = resolveCommandId(plugin)
    let runId = ''
    let lastCommandResult = null
    let activeCommandId = commandId
    let hatchPetAgentShadow = null
    const getWorkflowDiagnostics = ({ settleTerminatedCommand = false, cancellationReason } = {}) => {
      if (settleTerminatedCommand && runId) {
        settleGeneratingRunAfterCommandTermination({
          dataDir: pluginDataDir,
          runId,
          cancellationReason,
          now: () => new Date(nowMs()).toISOString()
        })
      }
      const diagnostics = readWorkflowDiagnostics({ pluginDataDir, runId })
      if (!runId) return diagnostics
      return {
        ...(diagnostics || {}),
        hatchPetAgent: createHatchPetAgentDiagnostics(hatchPetAgentShadow)
      }
    }
    const recordStage = ({ stage, result, run }) => {
      recordLog({
        level: 'info',
        event: 'creator.workflow.stage.completed',
        message: `Creator workflow stage completed: ${stage}`,
        details: {
          requestId,
          mode,
          stage,
          runId: getCreatorStudioRunId(run),
          commandId: normalizeText(result?.commandId),
          taskStatus: normalizeText(run?.taskStatus),
          runStatus: normalizeText(run?.status)
        }
      })
    }

    try {
      activeCommandId = commandId
      const drafted = await pluginService.runCommand(CREATOR_STUDIO_PLUGIN_ID, commandId, {
        ...payload,
        generationTask: task,
        backend: 'provider'
      }, commandOptions)
      lastCommandResult = drafted
      const draftRun = getCreatorStudioRun(drafted)
      runId = getCreatorStudioRunId(draftRun)
      if (!runId) throw new Error('Creator Studio did not return a run id')
      signal?.throwIfAborted()
      void Promise.resolve()
        .then(() => hatchPetAgentService?.createShadowDecision?.({
          runId,
          mode,
          userIntent: normalizeText(payload.originalPrompt || payload.prompt || task?.characterBrief || task?.actions?.[0]?.description),
          stage: 'planning',
          scope: {},
          ...(signal ? { signal } : {}),
          workflowEvidence: {
            provider: createProviderView({
              config: imageGenerationModelService.getConfig(),
              health
            })
          }
        }))
        .then((result) => {
          hatchPetAgentShadow = result || null
        })
        .catch((error) => {
          hatchPetAgentShadow = {
            status: 'shadow-failed',
            code: 'hatch_pet_shadow_failed',
            decision: null,
            decisionId: ''
          }
          recordLog({
            level: 'warn',
            event: 'creator.workflow.shadow-planning-failed',
            message: 'Hatch-pet shadow planning failed without delaying the fixed workflow',
            details: {
              requestId,
              mode,
              runId,
              errorName: normalizeText(error?.name),
              errorCode: normalizeText(error?.code),
              errorMessage: sanitizeLogText(error?.message || '', { maxChars: 240 })
            }
          })
        })
      recordStage({ stage: 'draft', result: drafted, run: draftRun })
      updateWorkflowProgress({
        runId,
        commandId: drafted?.commandId || commandId,
        message: getCommandMessage(drafted, '草稿任务已创建')
      })
      startProgressPolling()

      if (typeof prepareReference === 'function' || !isLocalRigSynthesis || creatorReferenceService.getReference?.(referenceTarget)) {
        creatorReferenceService.copyReferenceIntoRun({
          targetType: referenceTarget.targetType,
          targetId: referenceTarget.targetId,
          pluginDataDir,
          runId
        })
      }

      let run = draftRun
      if (normalizeText(run?.taskStatus) !== 'confirmed') {
        activeCommandId = CREATOR_STUDIO_CONFIRM_COMMAND_ID
        const confirmed = await pluginService.runCommand(CREATOR_STUDIO_PLUGIN_ID, CREATOR_STUDIO_CONFIRM_COMMAND_ID, { runId }, commandOptions)
        signal?.throwIfAborted()
        lastCommandResult = confirmed
        run = getCreatorStudioRun(confirmed)
        recordStage({ stage: 'confirm', result: confirmed, run })
        updateWorkflowProgress({
          runId,
          commandId: confirmed?.commandId || CREATOR_STUDIO_CONFIRM_COMMAND_ID,
          message: getCommandMessage(confirmed, '任务已确认')
        })
      }

      activeCommandId = CREATOR_STUDIO_GENERATE_COMMAND_ID
      const generated = await pluginService.runCommand(CREATOR_STUDIO_PLUGIN_ID, CREATOR_STUDIO_GENERATE_COMMAND_ID, {
        runId,
        ...(effectiveCreationMode ? { creationMode: effectiveCreationMode } : {}),
        ...(effectiveDecomposeBackend ? { decomposeBackend: effectiveDecomposeBackend } : {})
      }, commandOptions)
      signal?.throwIfAborted()
      lastCommandResult = generated
      run = getCreatorStudioRun(generated)
      recordStage({ stage: 'generate', result: generated, run })
      updateWorkflowProgress({
        runId,
        commandId: generated?.commandId || CREATOR_STUDIO_GENERATE_COMMAND_ID,
        message: getCommandMessage(generated, '生成步骤已完成')
      })

      if (
        normalizeText(run?.status) === 'awaiting_identity_review' ||
        normalizeText(run?.qualityFirst?.phase) === 'awaiting_identity_review'
      ) {
        const diagnostics = getWorkflowDiagnostics()
        const result = createWorkflowResult({
          state: 'awaiting-identity-review',
          code: 'identity_review_required',
          message: `已生成 canonical identity 候选，请选择一个可用候选后继续 run ${runId}`,
          run: createRunView({
            state: 'awaiting-identity-review',
            mode,
            runId,
            commandId: generated?.commandId || CREATOR_STUDIO_GENERATE_COMMAND_ID,
            message: getCommandMessage(generated, 'Canonical identity candidates require human review'),
            diagnostics
          }),
          reference: creatorReferenceService.getReference(referenceTarget),
          diagnostics
        })
        setLastRun(result.run)
        return result
      }

      if (
        normalizeText(run?.status) === 'recovery-required' ||
        normalizeText(run?.qualityFirst?.phase) === 'recovery-required'
      ) {
        const diagnostics = getWorkflowDiagnostics()
        const result = createWorkflowResult({
          state: 'recovery-required',
          code: 'idle_recovery_required',
          message: `idle 未通过质量门；已保留全部生成资产，请导出恢复包或重新生成身份 run ${runId}`,
          run: createRunView({
            state: 'recovery-required',
            mode,
            runId,
            commandId: generated?.commandId || CREATOR_STUDIO_GENERATE_COMMAND_ID,
            message: getCommandMessage(generated, 'Asset recovery required'),
            diagnostics
          }),
          reference: creatorReferenceService.getReference(referenceTarget),
          diagnostics
        })
        setLastRun(result.run)
        return result
      }

      const generatedCoverage = isFullPet && !isRigMode
        ? readBasicActionCoverage({ pluginDataDir, runId })
        : null
      const {
        basicActions: generatedBasicActions,
        missingOfficialActionIds
      } = resolveOfficialActionCoverage(generatedCoverage)
      if (
        isFullPet &&
        !isRigMode &&
        normalizeText(run?.status) === 'ready_for_review' &&
        missingOfficialActionIds.length > 0
      ) {
        const result = createWorkflowResult({
          state: 'preview-ready',
          code: 'preview_ready',
          message: `角色预览已生成，但缺少官方动作行，不能自动批准或导入。请到 Creator Studio 继续处理 run ${runId}`,
          run: createRunView({
            state: 'preview-ready',
            mode,
            runId,
            commandId: generated?.commandId || CREATOR_STUDIO_GENERATE_COMMAND_ID,
            message: getCommandMessage(generated, 'Preview output requires official action rows before import')
          }),
          reference: creatorReferenceService.getReference(referenceTarget),
          basicActions: generatedBasicActions,
          diagnostics: getWorkflowDiagnostics()
        })
        recordLog({
          level: 'info',
          event: 'creator.workflow.preview-ready',
          message: 'Creator workflow produced preview-only full-pet output',
          details: {
            requestId,
            mode,
            runId,
            missingOfficialActionIds,
            elapsedMs: Date.now() - startedAt
          }
        })
        setLastRun(result.run)
        return result
      }

      const result = createWorkflowResult({
        state: 'review-required',
        code: 'human_review_required',
        message: `生成已完成，请在 Creator Studio 人工复查 run ${runId}；批准、导入和激活必须分别明确执行。`,
        run: createRunView({
          state: 'review-required',
          mode,
          runId,
          commandId: generated?.commandId || CREATOR_STUDIO_GENERATE_COMMAND_ID,
          message: getCommandMessage(generated, 'Generation completed and requires human review')
        }),
        reference: creatorReferenceService.getReference(referenceTarget),
        basicActions: generatedBasicActions,
        diagnostics: getWorkflowDiagnostics()
      })
      recordLog({
        level: 'info',
        event: 'creator.workflow.human-review-required',
        message: 'Creator workflow stopped for explicit human review',
        details: {
          requestId,
          mode,
          runId,
          lastCommandId: normalizeText(generated?.commandId || CREATOR_STUDIO_GENERATE_COMMAND_ID),
          elapsedMs: Date.now() - startedAt
        }
      })
      setLastRun(result.run)
      return result
    } catch (error) {
      recordLog({
        level: 'error',
        event: 'creator.workflow.failed',
        message: 'Creator workflow failed',
        details: {
          requestId,
          mode,
          runId,
          lastCommandId: normalizeText(activeCommandId || lastCommandResult?.commandId),
          errorName: normalizeText(error?.name),
          errorCode: normalizeText(error?.code),
          errorMessage: sanitizeLogText(error?.message || '', { maxChars: 240 }),
          elapsedMs: Date.now() - startedAt
        }
      })
      signal?.throwIfAborted()
      const approvalRevoked = error?.code === 'CREATOR_NATIVE_APPROVAL_REVOKED'
      const state = approvalRevoked ? 'cancelled' : 'review-required'
      const failureCode = approvalRevoked
        ? 'native_execution_revoked'
        : CONTRACT_FAILURE_CODES.has(normalizeText(error?.code)) ? normalizeText(error.code) : 'workflow_failed'
      const reason = approvalRevoked ? approvalRevokedMessage : error.message
      const diagnostics = getWorkflowDiagnostics({
        settleTerminatedCommand: true,
        cancellationReason: approvalRevoked ? reason : undefined
      })
      const result = createWorkflowResult({
        state,
        code: failureCode,
        message: approvalRevoked ? reason : runId
          ? `生成流程在 run ${runId} 失败：${reason || '未知错误'}。可到 Creator Studio 查看详情。`
          : (reason || 'Creator workflow failed'),
        run: runId
          ? createRunView({
              state,
              mode,
              runId,
              commandId: activeCommandId || lastCommandResult?.commandId,
              message: reason || getCommandMessage(lastCommandResult, 'Workflow failed'),
              ...(approvalRevoked ? { diagnostics } : {})
            })
          : null,
        reference: creatorReferenceService.getReference(referenceTarget),
        diagnostics
      })
      setLastRun(result.run)
      return result
    }
  }
}

module.exports = { createRunWorkflow }
