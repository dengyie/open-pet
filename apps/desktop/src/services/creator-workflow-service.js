const {
  DEFAULT_PROVIDER_HEALTH_TIMEOUT_MS,
  CREATOR_STUDIO_PLUGIN_ID,
  normalizeText,
  EDITABLE_TARGET_TYPE,
  EDITABLE_TARGET_ID,
  DEFAULT_CREATOR_STUDIO_COMMAND_ID,
  LEGACY_CREATOR_STUDIO_COMMAND_ID,
  slugify,
  EDITABLE_TARGET_NAME,
  CREATOR_STUDIO_RETRY_ACTION_COMMAND_ID,
  CREATOR_STUDIO_RETRY_IDENTITY_COMMAND_ID,
  createUniqueTextList,
  SAFE_ID_PATTERN,
  CREATOR_STUDIO_ACCEPT_IDENTITY_COMMAND_ID,
  CREATOR_STUDIO_ACCEPT_ACTION_CANDIDATE_COMMAND_ID,
  isPlainObject,
  OFFICIAL_PROGRESS_ACTION_IDS,
  CREATOR_STUDIO_DASHBOARD_ID
} = require('./creator-workflow/values')
const { createGenerateNewCharacter } = require('./creator-workflow/generate-new-character')
const { createGenerateExistingAction } = require('./creator-workflow/generate-existing-action')
const { createRunRepairWorkflow } = require('./creator-workflow/repair-workflow')
const { createAcceptCreatorIdentity } = require('./creator-workflow/identity-acceptance')
const { createAcceptCreatorActionCandidate } = require('./creator-workflow/action-acceptance')
const { createImportAvailableActions } = require('./creator-workflow/action-import')
const { createCreatorReadiness } = require('./creator-workflow/readiness')
const { createRunWorkflow } = require('./creator-workflow/run-workflow')
const { createExportRecoveryBundle } = require('./creator-workflow/recovery-bundle')
const { createGetAssetPreview } = require('./creator-workflow/asset-preview')
const {
  findPluginById,
  createRunView,
  createProviderView,
  createHatchPetReadinessView,
  createEditableTargetView,
  createDashboardView,
  createGeneratingRunView,
  createWorkflowResult,
  getCreatorStudioRun,
  getCommandMessage,
  createFullPetTask,
  createExistingActionTask
} = require('./creator-workflow/views')
const { readCreatorRunUpdatedAt, readWorkflowDiagnostics, createWorkflowProgressView } = require('./creator-workflow/progress')
const { stripPreviewDataUrlsFromValue, readJsonIfExists, IMAGE_PREVIEW_INLINE_MAX_BYTES } = require('./creator-workflow/media')
const { readBasicActionCoverage, resolveOfficialActionCoverage, collectActionAssetsForRun, collectProcessAssetsForRun } = require('./creator-workflow/assets')
const { isSafeRunId, isSafePathSegment, getSafeCreatorRunDir, isPathInsideDirectory } = require('./creator-workflow/paths')
const { describeFailureEvidence } = require('./creator-workflow/failure')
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

  const {
    getProviderHealth,
    getProviderHealthForState,
    getHatchPetStaticReadiness,
    checkHatchPetGenerationCapability
  } = createCreatorReadiness({
    imageGenerationModelService,
    hatchPetAgentService,
    providerHealthTimeoutMs,
    nowMs,
    getActiveWorkflow: () => activeWorkflow
  })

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

  const runWorkflow = createRunWorkflow({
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
    approvalRevokedMessage: CREATOR_NATIVE_APPROVAL_REVOKED_MESSAGE
  })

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

  const retryFullPetAction = ({ runId, actionId, retainedCandidateId, signal }) => runRepairWorkflow({
    runId,
    actionId,
    retainedCandidateId,
    signal,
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

  const exportRecoveryBundle = createExportRecoveryBundle({
    assertPluginReady,
    pluginService
  })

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

  const getAssetPreview = createGetAssetPreview({
    assertPluginReady,
    pluginService
  })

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
