const { DEFAULT_PROVIDER_HEALTH_TIMEOUT_MS, CREATOR_STUDIO_PLUGIN_ID, createProviderHealthKey, withTimeout, normalizeText, CREATOR_PROVIDER_HEALTH_CACHE_TTL_MS, EDITABLE_TARGET_TYPE, EDITABLE_TARGET_ID, DEFAULT_CREATOR_STUDIO_COMMAND_ID, LEGACY_CREATOR_STUDIO_COMMAND_ID, CREATOR_STUDIO_SERVICE_ID, CREATOR_STUDIO_CONFIRM_COMMAND_ID, CREATOR_STUDIO_GENERATE_COMMAND_ID, slugify, EDITABLE_TARGET_NAME, CREATOR_STUDIO_RETRY_ACTION_COMMAND_ID, CREATOR_STUDIO_RETRY_IDENTITY_COMMAND_ID, createUniqueTextList, SAFE_ID_PATTERN, CREATOR_STUDIO_ACCEPT_IDENTITY_COMMAND_ID, CREATOR_STUDIO_ACCEPT_ACTION_CANDIDATE_COMMAND_ID, isPlainObject, OFFICIAL_PROGRESS_ACTION_IDS, CREATOR_STUDIO_DASHBOARD_ID } = require('./creator-workflow/values')
const { createGenerateNewCharacter } = require('./creator-workflow/generate-new-character')
const { createGenerateExistingAction } = require('./creator-workflow/generate-existing-action')
const { createRunRepairWorkflow } = require('./creator-workflow/repair-workflow')
const { createAcceptCreatorIdentity } = require('./creator-workflow/identity-acceptance')
const { createAcceptCreatorActionCandidate } = require('./creator-workflow/action-acceptance')
const { createImportAvailableActions } = require('./creator-workflow/action-import')
const { findPluginById, createRunView, createProviderView, createHatchPetReadinessView, createEditableTargetView, createDashboardView, createGeneratingRunView, createWorkflowResult, getPluginServiceRuntimeStatus, createHatchPetBlockedMessage, createCreatorProviderReadiness, createProviderBlockedMessage, getCreatorStudioRunId, getCreatorStudioRun, getCommandMessage, createFullPetTask, createExistingActionTask } = require('./creator-workflow/views')
const { readCreatorRunUpdatedAt, readWorkflowDiagnostics, createWorkflowProgressView } = require('./creator-workflow/progress')
const { stripPreviewDataUrlsFromValue, readJsonIfExists, listImageFilesRecursive, canPreviewImageFile, createAssetPreviewDataUrl, IMAGE_PREVIEW_INLINE_MAX_BYTES } = require('./creator-workflow/media')
const { readBasicActionCoverage, resolveOfficialActionCoverage, collectActionAssetsForRun, collectProcessAssetsForRun } = require('./creator-workflow/assets')
const { isSafeRunId, isSafePathSegment, getSafeCreatorRunDir, normalizeSafeRelativePath, isRunRelativePath, isPathInsideDirectory } = require('./creator-workflow/paths')
const { sanitizeProgressReason, describeFailureEvidence } = require('./creator-workflow/failure')
const { createQualityFirstIdentityReviewView } = require('./creator-workflow/candidates')
const crypto = require('crypto')
const { listRuns, createPetId, settleGeneratingRunAfterCommandTermination } = require('../../../../examples/plugins/creator-studio/lib/run-store.js')
const { sanitizeLogText } = require('./log-safety')
const path = require('path')
const fs = require('fs')
const { writeJsonAtomic } = require('./json-file-utils')

const CREATOR_NATIVE_APPROVAL_REVOKED_MESSAGE = '已撤销 Creator Studio 的本机执行授权，生成已取消。'

const createCreatorWorkflowService = ({
  pluginService,
  imageGenerationModelService,
  actionService,
  creatorReferenceService,
  petPackService = null,
  hatchPetAgentService = null,
  appLogService = null,
  providerHealthTimeoutMs = DEFAULT_PROVIDER_HEALTH_TIMEOUT_MS,
  nowMs = () => Date.now(),
  idFactory = () => crypto.randomUUID()
}) => {
  if (!pluginService?.listPlugins || !pluginService?.runCommand || !pluginService?.getPluginCreatorDataDir) {
    throw new Error('Plugin service is required for creator workflow service')
  }
  if (!imageGenerationModelService?.checkHealth || !imageGenerationModelService?.getConfig) {
    throw new Error('Image generation model service is required for creator workflow service')
  }
  if (!actionService?.getConfig || !actionService?.acceptTriggerProposalItem) {
    throw new Error('Action service is required for creator workflow service')
  }
  if (!creatorReferenceService?.getReference || !creatorReferenceService?.bindReference || !creatorReferenceService?.copyReferenceIntoRun) {
    throw new Error('Creator reference service is required for creator workflow service')
  }

  let lastRun = null
  let activeWorkflow = null
  let progressPollTimer = null
  let providerHealthCache = null
  let providerHealthInFlight = null

  const recordLog = (entry) => {
    try {
      appLogService?.record?.({
        scope: 'creator-workflow',
        actor: 'system',
        ...entry
      })
    } catch (_) {
      // Diagnostics must never break workflow execution.
    }
  }

  const getPluginState = () => findPluginById(pluginService.listPlugins(), CREATOR_STUDIO_PLUGIN_ID)

  const getProviderHealthKey = () => createProviderHealthKey(
    imageGenerationModelService.getConfig(),
    imageGenerationModelService.getHealthCacheRevision?.()
  )

  const getProviderHealth = async ({ retryConfigChange = true, signal } = {}) => {
    signal?.throwIfAborted()
    const configKey = getProviderHealthKey()
    if (
      providerHealthCache?.key === configKey &&
      providerHealthCache.expiresAt > nowMs()
    ) {
      return providerHealthCache.result
    }
    if (providerHealthInFlight?.key === configKey) {
      const inFlight = providerHealthInFlight
      if (signal && signal !== inFlight.signal) {
        let onAbort
        try {
          const aborted = new Promise((_, reject) => {
            onAbort = () => reject(signal.reason)
            signal.addEventListener('abort', onAbort, { once: true })
          })
          return await Promise.race([inFlight.promise, aborted])
        } finally {
          signal.removeEventListener('abort', onAbort)
        }
      }
      try {
        return await inFlight.promise
      } catch (error) {
        if (!signal && inFlight.signal?.aborted) return getProviderHealth({ retryConfigChange })
        throw error
      }
    }

    const promise = (async () => {
      let result
      try {
        result = await withTimeout(
          imageGenerationModelService.checkHealth({ timeoutMs: providerHealthTimeoutMs, ...(signal ? { signal } : {}) }),
          providerHealthTimeoutMs,
          `Image Provider health check timed out after ${providerHealthTimeoutMs}ms`
        )
      } catch (error) {
        signal?.throwIfAborted()
        const message = normalizeText(error?.message || 'Provider health check failed')
        const isTimeout = /timed out/i.test(message)
        result = {
          ok: false,
          code: isTimeout ? 'health_check_timeout' : 'health_check_failed',
          message
        }
      }
      const currentConfigKey = getProviderHealthKey()
      if (currentConfigKey !== configKey) {
        if (retryConfigChange) return getProviderHealth({ retryConfigChange: false, signal })
        return {
          ok: false,
          code: 'provider_config_changed',
          message: 'Image Provider configuration changed during the health check; retry the request'
        }
      }
      if (result?.ok === true) {
        providerHealthCache = {
          key: configKey,
          result,
          expiresAt: nowMs() + CREATOR_PROVIDER_HEALTH_CACHE_TTL_MS
        }
      }
      return result
    })()
    const inFlight = { key: configKey, promise, signal }
    providerHealthInFlight = inFlight
    try {
      return await promise
    } finally {
      if (providerHealthInFlight === inFlight) providerHealthInFlight = null
    }
  }

  const getHatchPetStaticReadiness = () => {
    if (!hatchPetAgentService || typeof hatchPetAgentService.getGenerationReadiness !== 'function') {
      return {
        ok: false,
        code: 'hatch_pet_service_unavailable',
        message: 'Hatch Pet Agent readiness is unavailable'
      }
    }
    try {
      return hatchPetAgentService.getGenerationReadiness()
    } catch (error) {
      return {
        ok: false,
        code: 'hatch_pet_service_unavailable',
        message: normalizeText(error?.message || 'Hatch Pet Agent readiness check failed')
      }
    }
  }

  const getProviderHealthForState = async () => {
    const configKey = getProviderHealthKey()
    if (activeWorkflow && providerHealthCache?.key === configKey) {
      return providerHealthCache.result
    }
    return getProviderHealth()
  }

  const checkHatchPetGenerationCapability = async (signal) => {
    const staticReadiness = getHatchPetStaticReadiness()
    if (!staticReadiness || staticReadiness.ok !== true) return staticReadiness
    if (typeof hatchPetAgentService.checkGenerationCapability !== 'function') {
      return {
        ...staticReadiness,
        ok: false,
        code: 'hatch_pet_service_unavailable',
        message: 'Hatch Pet Agent capability check is unavailable'
      }
    }
    try {
      return await hatchPetAgentService.checkGenerationCapability(signal ? { signal } : undefined)
    } catch (error) {
      signal?.throwIfAborted()
      return {
        ...staticReadiness,
        ok: false,
        code: 'hatch_pet_capability_check_failed',
        message: normalizeText(error?.message || 'Hatch Pet Agent capability check failed')
      }
    }
  }

  const restoreLastRun = () => {
    if (lastRun || activeWorkflow) return
    try {
      const pluginDataDir = pluginService.getPluginCreatorDataDir(CREATOR_STUDIO_PLUGIN_ID)
      const run = listRuns({ dataDir: pluginDataDir }).find(entry => entry.generationTask?.mode === 'full-pet' &&
        entry.generationTask?.pipeline === 'quality-first-v1' &&
        ['imported', 'approved', 'ready_for_review', 'awaiting_identity_review', 'recovery-required', 'failed'].includes(entry.status))
      if (!run) return
      const diagnostics = readWorkflowDiagnostics({ pluginDataDir, runId: run.runId })
      if (!diagnostics) return
      const state = run.status === 'imported' ? 'completed' : run.status === 'awaiting_identity_review' ? 'awaiting-identity-review'
        : run.status === 'recovery-required' ? 'recovery-required' : 'review-required'
      lastRun = createRunView({ state, mode: 'full-pet', runId: run.runId, diagnostics,
        importedPackId: run.importedPackId, activatedPackId: run.activatedPackId,
        message: '已恢复角色进度，可以继续添加或替换单个动作' })
    } catch (_) { /* A missing plugin data directory has no resumable character. */ }
  }

  const getState = async () => {
    restoreLastRun()
    const plugin = getPluginState()
    const health = await getProviderHealthForState()
    const config = imageGenerationModelService.getConfig()
    return {
      ok: true,
      provider: createProviderView({
        config,
        health
      }),
      hatchPetAgent: createHatchPetReadinessView(getHatchPetStaticReadiness()),
      editableTarget: createEditableTargetView(actionService.getConfig()),
      editableReference: creatorReferenceService.getReference({
        targetType: EDITABLE_TARGET_TYPE,
        targetId: EDITABLE_TARGET_ID
      }),
      lastRun: lastRun ? stripPreviewDataUrlsFromValue(lastRun) : null,
      dashboard: createDashboardView(plugin)
    }
  }

  const getLastRun = async () => { restoreLastRun(); return { ok: true, run: lastRun } }

  const approveReferenceSourcePath = (sourcePath) => {
    if (!creatorReferenceService?.approveSourcePath) {
      throw new Error('Creator reference picker is not available')
    }
    return creatorReferenceService.approveSourcePath(sourcePath)
  }

  const approveReferenceSourceBuffer = ({ data, fileName, mimeType } = {}) => {
    if (!creatorReferenceService?.approveSourceBuffer) {
      throw new Error('Creator reference upload is not available')
    }
    return creatorReferenceService.approveSourceBuffer({ data, fileName, mimeType })
  }

  const bindReference = async ({ targetType, targetId, referenceToken }) => {
    const result = await creatorReferenceService.bindReference({ targetType, targetId, referenceToken })
    return {
      ok: true,
      replaced: result.replaced,
      reference: result.reference
    }
  }

  const deleteReference = async ({ targetType, targetId }) => {
    if (typeof creatorReferenceService?.deleteReference !== 'function') {
      throw new Error('Creator reference deletion is not available')
    }
    return creatorReferenceService.deleteReference({ targetType, targetId })
  }

  const assertPluginReady = () => {
    const plugin = getPluginState()
    if (!plugin) {
      throw new Error('未找到 Creator Studio 插件')
    }
    if (!plugin.enabled || !plugin.runnable || plugin.blockStatus?.blocked) {
      throw new Error('请先启用 Creator Studio 插件')
    }
    return plugin
  }

  const resolveCommandId = (plugin) => (
    Array.isArray(plugin?.commands) && plugin.commands.some((command) => command.id === DEFAULT_CREATOR_STUDIO_COMMAND_ID)
      ? DEFAULT_CREATOR_STUDIO_COMMAND_ID
      : LEGACY_CREATOR_STUDIO_COMMAND_ID
  )

  const setLastRun = (run) => {
    const jobId = activeWorkflow?.jobId
    lastRun = run ? { ...run, updatedAt: nowMs(), ...(jobId ? { jobId } : {}) } : null
    return lastRun
  }

  const beginWorkflow = ({ mode, message = '', jobId }) => {
    activeWorkflow = {
      mode: normalizeText(mode),
      jobId,
      runId: '',
      commandId: '',
      message: normalizeText(message) || '生成任务进行中',
      diagnostics: null
    }
    return setLastRun(createGeneratingRunView(activeWorkflow))
  }

  const updateWorkflowProgress = ({ runId = '', commandId = '', message = '' } = {}) => {
    if (!activeWorkflow) return null
    const nextRunId = normalizeText(runId) || activeWorkflow.runId
    const nextCommandId = normalizeText(commandId) || activeWorkflow.commandId
    let nextMessage = normalizeText(message) || activeWorkflow.message
    let nextDiagnostics = activeWorkflow.diagnostics || null
    try {
      const pluginDataDir = pluginService.getPluginCreatorDataDir(CREATOR_STUDIO_PLUGIN_ID)
      const diagnostics = readWorkflowDiagnostics({ pluginDataDir, runId: nextRunId })
      const progressSummary = normalizeText(diagnostics?.progress?.summary)
      if (progressSummary) nextMessage = progressSummary
      if (diagnostics) nextDiagnostics = diagnostics
    } catch (_) {
      // Progress enrichment is best-effort only.
    }
    activeWorkflow = {
      ...activeWorkflow,
      runId: nextRunId,
      commandId: nextCommandId,
      message: nextMessage,
      diagnostics: nextDiagnostics
    }
    return setLastRun(createGeneratingRunView(activeWorkflow))
  }

  const stopProgressPolling = () => {
    if (progressPollTimer) {
      clearInterval(progressPollTimer)
      progressPollTimer = null
    }
  }

  const startProgressPolling = () => {
    stopProgressPolling()
    progressPollTimer = setInterval(() => {
      if (!activeWorkflow?.runId) return
      try {
        updateWorkflowProgress({
          runId: activeWorkflow.runId,
          commandId: activeWorkflow.commandId,
          message: activeWorkflow.message
        })
      } catch (_) {
        // Progress polling must never interrupt the active workflow.
      }
    }, 1500)
    if (typeof progressPollTimer?.unref === 'function') progressPollTimer.unref()
  }

  const clearWorkflow = () => {
    stopProgressPolling()
    activeWorkflow = null
  }

const createWorkflowInProgressResult = () => createWorkflowResult({
    state: 'generating',
    code: 'workflow_in_progress',
    message: '已有生成任务正在进行，请等待当前流程完成',
    run: lastRun || createGeneratingRunView(activeWorkflow || {})
  })

  const createUnsupportedReferenceImageResult = (message) => createWorkflowResult({
    state: 'missing-input',
    code: 'unsupported_reference_image',
    message: normalizeText(message) || '默认一键生成暂只支持单张干净正面图'
  })

  const inspectApprovedReferenceForDefaultPath = async (referenceToken) => {
    if (!creatorReferenceService?.inspectApprovedSource) return null
    return creatorReferenceService.inspectApprovedSource({ referenceToken })
  }

  const inspectBoundReferenceForDefaultPath = async ({ targetType, targetId }) => {
    if (!creatorReferenceService?.inspectReference) return null
    return creatorReferenceService.inspectReference({ targetType, targetId })
  }

  const runExclusively = async ({ mode, message, jobId, signal }, execute) => {
    signal?.throwIfAborted()
    if (activeWorkflow) {
      return createWorkflowInProgressResult()
    }
    beginWorkflow({ mode, message, jobId })
    try {
      const result = await execute()
      signal?.throwIfAborted()
      if (result && typeof result === 'object' && Object.prototype.hasOwnProperty.call(result, 'run') && result.state !== 'generating') {
        setLastRun(result.run)
      }
      return result
    } catch (error) {
      const canceled = signal?.aborted
      if (!canceled && error?.code !== 'CREATOR_NATIVE_APPROVAL_REVOKED') throw error
      const { runId, commandId } = activeWorkflow
      const reason = canceled ? 'Creator job canceled' : CREATOR_NATIVE_APPROVAL_REVOKED_MESSAGE
      let diagnostics = null
      if (runId) {
        const pluginDataDir = pluginService.getPluginCreatorDataDir(CREATOR_STUDIO_PLUGIN_ID)
        settleGeneratingRunAfterCommandTermination({
          dataDir: pluginDataDir,
          runId,
          cancellationReason: reason,
          now: () => new Date(nowMs()).toISOString()
        })
        diagnostics = readWorkflowDiagnostics({ pluginDataDir, runId })
      }
      const result = createWorkflowResult({
        state: 'cancelled',
        code: canceled ? 'job_canceled' : 'native_execution_revoked',
        message: reason,
        run: runId ? createRunView({ state: 'cancelled', mode, runId, commandId, message: reason, diagnostics }) : null,
        diagnostics
      })
      setLastRun(result.run)
      return result
    } finally {
      clearWorkflow()
    }
  }

  const runWorkflow = async ({
    mode,
    task,
    payload,
    referenceTarget,
    prepareReference = null,
    isFullPet = false,
    signal
  }) => {
    signal?.throwIfAborted()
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
        providerModel: normalizeText(providerConfig?.model),
        serviceStatus: getPluginServiceRuntimeStatus(plugin, CREATOR_STUDIO_SERVICE_ID)
      }
    })

    const hatchPetStaticReadiness = isFullPet ? getHatchPetStaticReadiness() : null
    if (isFullPet && hatchPetStaticReadiness?.ok !== true) {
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
      const result = createWorkflowResult({
        state: 'hatch-pet-not-ready',
        code: normalizeText(hatchPetStaticReadiness.code) || 'hatch_pet_not_ready',
        message: createHatchPetBlockedMessage(hatchPetStaticReadiness),
        hatchPetAgent: hatchPetStaticReadiness
      })
      setLastRun(result.run)
      return result
    }

    const health = await getProviderHealth({ signal })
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
      const result = createWorkflowResult({
        state: 'provider-not-ready',
        code: normalizeText(providerReadiness.code) || 'provider_not_ready',
        message: createProviderBlockedMessage(providerReadiness)
      })
      setLastRun(result.run)
      return result
    }

    const hatchPetCapability = isFullPet ? await checkHatchPetGenerationCapability(signal) : null
    signal?.throwIfAborted()
    if (isFullPet && hatchPetCapability?.ok !== true) {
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
      const result = createWorkflowResult({
        state: 'hatch-pet-not-ready',
        code: normalizeText(hatchPetCapability.code) || 'hatch_pet_capability_unavailable',
        message: createHatchPetBlockedMessage(hatchPetCapability),
        hatchPetAgent: hatchPetCapability
      })
      setLastRun(result.run)
      return result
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
    const createHatchPetAgentDiagnostics = () => hatchPetAgentShadow
      ? {
          mode: 'shadow',
          status: normalizeText(hatchPetAgentShadow.status).slice(0, 80),
          code: normalizeText(hatchPetAgentShadow.code).slice(0, 80),
          decision: normalizeText(hatchPetAgentShadow.decision?.decision).slice(0, 80),
          decisionId: normalizeText(hatchPetAgentShadow.decisionId).slice(0, 128)
        }
      : null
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
        hatchPetAgent: createHatchPetAgentDiagnostics()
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

      creatorReferenceService.copyReferenceIntoRun({
        targetType: referenceTarget.targetType,
        targetId: referenceTarget.targetId,
        pluginDataDir,
        runId
      })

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
      const generated = await pluginService.runCommand(CREATOR_STUDIO_PLUGIN_ID, CREATOR_STUDIO_GENERATE_COMMAND_ID, { runId }, commandOptions)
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

      const generatedCoverage = isFullPet
        ? readBasicActionCoverage({ pluginDataDir, runId })
        : null
      const {
        basicActions: generatedBasicActions,
        missingOfficialActionIds
      } = resolveOfficialActionCoverage(generatedCoverage)
      if (
        isFullPet &&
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
      const contractFailureCodes = new Set([
        'reference_image_required',
        'reference_image_count_invalid',
        'reference_image_invalid',
        'reference_image_unusable',
        'image_prompt_contract_invalid',
        'image_prompt_internal_term'
      ])
      const approvalRevoked = error?.code === 'CREATOR_NATIVE_APPROVAL_REVOKED'
      const state = approvalRevoked ? 'cancelled' : 'review-required'
      const failureCode = approvalRevoked
        ? 'native_execution_revoked'
        : contractFailureCodes.has(normalizeText(error?.code)) ? normalizeText(error.code) : 'workflow_failed'
      const reason = approvalRevoked ? CREATOR_NATIVE_APPROVAL_REVOKED_MESSAGE : error.message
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

const generateNewCharacter = createGenerateNewCharacter({
  createFullPetTask,
  createUnsupportedReferenceImageResult,
  createWorkflowResult,
  creatorReferenceService,
  inspectApprovedReferenceForDefaultPath,
  normalizeText,
  runExclusively,
  runWorkflow,
  createPetId
})

const generateExistingAction = createGenerateExistingAction({
  EDITABLE_TARGET_ID,
  EDITABLE_TARGET_NAME,
  EDITABLE_TARGET_TYPE,
  createExistingActionTask,
  createUnsupportedReferenceImageResult,
  createWorkflowResult,
  creatorReferenceService,
  inspectApprovedReferenceForDefaultPath,
  inspectBoundReferenceForDefaultPath,
  normalizeText,
  runExclusively,
  runWorkflow
})

const runRepairWorkflow = createRunRepairWorkflow({
  CREATOR_STUDIO_PLUGIN_ID,
  CREATOR_STUDIO_RETRY_ACTION_COMMAND_ID,
  CREATOR_STUDIO_RETRY_IDENTITY_COMMAND_ID,
  assertPluginReady,
  createRunView,
  createWorkflowResult,
  getCommandMessage,
  getCreatorStudioRun,
  hatchPetAgentService,
  isSafePathSegment,
  isSafeRunId,
  normalizeText,
  pluginService,
  readBasicActionCoverage,
  readWorkflowDiagnostics,
  resolveOfficialActionCoverage,
  runExclusively,
  startProgressPolling,
  updateWorkflowProgress
})

  const retryFullPetAction = ({ runId, actionId, retainedCandidateId }) => runRepairWorkflow({
    runId,
    actionId,
    retainedCandidateId,
    commandId: CREATOR_STUDIO_RETRY_ACTION_COMMAND_ID,
    label: `正在修复动作 ${normalizeText(actionId)}`
  })

  const retryFullPetIdentity = ({ runId, signal }) => runRepairWorkflow({
    runId,
    signal,
    commandId: CREATOR_STUDIO_RETRY_IDENTITY_COMMAND_ID,
    label: '正在重新生成 canonical identity'
  })

const acceptCreatorIdentity = createAcceptCreatorIdentity({
  CREATOR_STUDIO_ACCEPT_IDENTITY_COMMAND_ID,
  CREATOR_STUDIO_PLUGIN_ID,
  SAFE_ID_PATTERN,
  assertPluginReady,
  createRunView,
  createUniqueTextList,
  createWorkflowResult,
  getCommandMessage,
  getCreatorStudioRun,
  isSafePathSegment,
  isSafeRunId,
  normalizeText,
  pluginService,
  readWorkflowDiagnostics,
  runExclusively,
  startProgressPolling,
  updateWorkflowProgress
})

const acceptCreatorActionCandidate = createAcceptCreatorActionCandidate({
  CREATOR_STUDIO_ACCEPT_ACTION_CANDIDATE_COMMAND_ID,
  CREATOR_STUDIO_PLUGIN_ID,
  SAFE_ID_PATTERN,
  assertPluginReady,
  createRunView,
  createUniqueTextList,
  createWorkflowResult,
  getCommandMessage,
  getCreatorStudioRun,
  isSafePathSegment,
  isSafeRunId,
  normalizeText,
  pluginService,
  readWorkflowDiagnostics,
  runExclusively,
  startProgressPolling,
  updateWorkflowProgress
})

  const exportRecoveryBundle = async ({ runId } = {}) => {
    const normalizedRunId = normalizeText(runId)
    if (!isSafeRunId(normalizedRunId)) {
      return {
        ok: false,
        code: 'invalid_run_id',
        message: '导出恢复包需要安全的 runId',
        runId: normalizedRunId,
        relativePath: '',
        sha256: '',
        byteSize: 0
      }
    }
    try {
      assertPluginReady()
      const pluginDataDir = pluginService.getPluginCreatorDataDir(CREATOR_STUDIO_PLUGIN_ID)
      const safeRun = getSafeCreatorRunDir({ pluginDataDir, runId: normalizedRunId, requireExisting: true })
      const run = safeRun ? readJsonIfExists(path.join(safeRun.runDir, 'run.json'), null) : null
      const relativePath = normalizeSafeRelativePath(run?.qualityFirst?.recovery?.relativePath)
      const expectedSha256 = normalizeText(run?.qualityFirst?.recovery?.sha256).toLowerCase()
      if (
        !safeRun ||
        !relativePath ||
        !isRunRelativePath({ runId: normalizedRunId, relativePath }) ||
        !/^[a-f0-9]{64}$/.test(expectedSha256)
      ) {
        throw new Error('当前 run 没有可验证的资产恢复包')
      }
      const absolutePath = path.resolve(pluginDataDir, relativePath)
      if (!isPathInsideDirectory({ rootPath: safeRun.runDir, targetPath: absolutePath, requireExisting: true })) {
        throw new Error('资产恢复包路径越出当前 run')
      }
      const bytes = fs.readFileSync(absolutePath)
      const actualSha256 = crypto.createHash('sha256').update(bytes).digest('hex')
      if (actualSha256 !== expectedSha256) throw new Error('资产恢复包 hash 校验失败')
      return {
        ok: true,
        code: 'recovery_bundle_ready',
        message: '资产恢复包已验证并保留在 Creator Studio run 中',
        runId: normalizedRunId,
        relativePath,
        sha256: actualSha256,
        byteSize: bytes.length
      }
    } catch (error) {
      return {
        ok: false,
        code: 'recovery_bundle_unavailable',
        message: sanitizeProgressReason(error?.message || '资产恢复包不可用'),
        runId: normalizedRunId,
        relativePath: '',
        sha256: '',
        byteSize: 0
      }
    }
  }

const importAvailableActions = createImportAvailableActions({
  CREATOR_STUDIO_PLUGIN_ID,
  OFFICIAL_PROGRESS_ACTION_IDS,
  assertPluginReady,
  collectActionAssetsForRun,
  createRunView,
  createUniqueTextList,
  createWorkflowResult,
  fs,
  getCommandMessage,
  getCreatorStudioRun,
  getSafeCreatorRunDir,
  isPathInsideDirectory,
  isPlainObject,
  isSafePathSegment,
  isSafeRunId,
  normalizeText,
  nowMs,
  path,
  petPackService,
  pluginService,
  readJsonIfExists,
  readWorkflowDiagnostics,
  recordLog,
  runExclusively,
  sanitizeLogText,
  slugify,
  writeJsonAtomic
})

  const getAssetPreview = async ({ runId, relativePath } = {}) => {
    const normalizedRunId = normalizeText(runId)
    const safeRelative = normalizeSafeRelativePath(relativePath)
    if (!normalizedRunId || !safeRelative) {
      return {
        ok: false,
        code: 'missing_asset_preview_target',
        message: '缺少 runId 或资源相对路径',
        relativePath: safeRelative,
        previewDataUrl: ''
      }
    }
    if (!isSafeRunId(normalizedRunId)) {
      return {
        ok: false,
        code: 'invalid_run_id',
        message: 'runId 不符合安全格式',
        relativePath: safeRelative,
        previewDataUrl: ''
      }
    }
    if (!safeRelative.startsWith(`runs/${normalizedRunId}/`)) {
      return {
        ok: false,
        code: 'asset_path_outside_run',
        message: '资源路径必须位于当前 run 目录内',
        relativePath: safeRelative,
        previewDataUrl: ''
      }
    }
    try {
      assertPluginReady()
      const pluginDataDir = pluginService.getPluginCreatorDataDir(CREATOR_STUDIO_PLUGIN_ID)
      const safeRun = getSafeCreatorRunDir({ pluginDataDir, runId: normalizedRunId, requireExisting: true })
      if (!safeRun) {
        return {
          ok: false,
          code: 'run_not_found',
          message: '当前 run 不存在或已越出数据边界',
          relativePath: safeRelative,
          previewDataUrl: ''
        }
      }
      const assetRelativePath = safeRelative.slice(`runs/${normalizedRunId}/`.length)
      const resolved = path.resolve(safeRun.runDir, assetRelativePath)
      if (!isPathInsideDirectory({ rootPath: safeRun.runDir, targetPath: resolved, requireExisting: true })) {
        return {
          ok: false,
          code: 'asset_path_outside_run',
          message: '资源路径越界',
          relativePath: safeRelative,
          previewDataUrl: ''
        }
      }
      if (!canPreviewImageFile(resolved)) {
        return {
          ok: false,
          code: 'asset_preview_unavailable',
          message: '该资源不可预览（不存在、过大或格式不支持）',
          relativePath: safeRelative,
          previewDataUrl: ''
        }
      }
      const previewDataUrl = await createAssetPreviewDataUrl(resolved)
      if (!previewDataUrl) {
        return {
          ok: false,
          code: 'asset_preview_unavailable',
          message: '资源预览生成失败',
          relativePath: safeRelative,
          previewDataUrl: ''
        }
      }
      return {
        ok: true,
        code: 'asset_preview_ready',
        message: 'ok',
        relativePath: safeRelative,
        previewDataUrl
      }
    } catch (error) {
      return {
        ok: false,
        code: 'asset_preview_failed',
        message: sanitizeProgressReason(error?.message || '资源预览失败'),
        relativePath: safeRelative,
        previewDataUrl: ''
      }
    }
  }

  return {
    approveReferenceSourcePath,
    approveReferenceSourceBuffer,
    getState,
    getLastRun,
    getAssetPreview,
    bindReference,
    deleteReference,
    generateNewCharacter,
    generateExistingAction,
    retryFullPetAction,
    retryFullPetIdentity,
    acceptCreatorIdentity,
    acceptCreatorActionCandidate,
    exportRecoveryBundle,
    importAvailableActions
  }
}

module.exports = {
  __testInternals: {
    readBasicActionCoverage,
    resolveOfficialActionCoverage,
    readWorkflowDiagnostics,
    createWorkflowProgressView,
    createQualityFirstIdentityReviewView,
    collectActionAssetsForRun,
    collectProcessAssetsForRun,
    describeFailureEvidence,
    stripPreviewDataUrlsFromValue
  },
  CREATOR_STUDIO_DASHBOARD_ID,
  CREATOR_STUDIO_PLUGIN_ID,
  EDITABLE_TARGET_ID,
  EDITABLE_TARGET_NAME,
  EDITABLE_TARGET_TYPE,
  IMAGE_PREVIEW_INLINE_MAX_BYTES,
  createFullPetTask,
  readCreatorRunUpdatedAt,
  readCreatorWorkflowDiagnostics: readWorkflowDiagnostics,
  createCreatorWorkflowService
}
