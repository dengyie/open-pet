// Creator task construction and public result projections.

const { CODEX_ROWS } = require('../../pet/pet-pack/codex-pet')
const { inferAnimationType } = require('../../../../../examples/plugins/creator-studio/lib/action-semantics.js')
const { isPlainObject, normalizeText, CREATOR_STUDIO_SERVICE_ID, CREATOR_STUDIO_PLUGIN_ID, CREATOR_STUDIO_DASHBOARD_ID, EDITABLE_TARGET_TYPE, EDITABLE_TARGET_ID, EDITABLE_TARGET_NAME, normalizeActionId } = require('./values')
const { normalizeSafeRelativePath } = require('./paths')
const { describeFailureEvidence } = require('./failure')
const { PROMPT_TEXT_MAX_CHARS, stripPreviewDataUrlsFromValue } = require('./media')

const createActionAvailabilityView = (value) => {
  if (!isPlainObject(value)) return {}
  return Object.fromEntries(Object.entries(value)
    .map(([actionId, evidence]) => {
      const normalizedActionId = normalizeText(actionId)
      if (!normalizedActionId || !isPlainObject(evidence)) return null
      return [normalizedActionId, {
        available: evidence.available === true,
        quality: normalizeText(evidence.quality).slice(0, 80),
        reason: normalizeText(evidence.reason).slice(0, 160)
      }]
    })
    .filter(Boolean))
}

const findPluginById = (plugins = [], pluginId) => (
  Array.isArray(plugins)
    ? plugins.find((plugin) => plugin?.id === pluginId) || null
    : null
)

const getPluginServiceRuntimeStatus = (plugin, serviceId) => (
  plugin?.entries?.services?.find((service) => service.id === serviceId)?.runtime?.status || 'stopped'
)

const getCreatorStudioRun = (result) => {
  const candidate = result?.result
  return candidate && typeof candidate === 'object' && !Array.isArray(candidate) && candidate.run && typeof candidate.run === 'object'
    ? candidate.run
    : null
}

const getCreatorStudioRunId = (run) => normalizeText(run?.runId)

const getCommandMessage = (result, fallback) => {
  const message = result?.result && typeof result.result === 'object' && !Array.isArray(result.result)
    ? result.result.message
    : ''
  return normalizeText(message || fallback)
}

const createDashboardView = (plugin) => {
  const serviceStatus = getPluginServiceRuntimeStatus(plugin, CREATOR_STUDIO_SERVICE_ID)
  return {
    available: Boolean(plugin?.enabled && plugin?.runnable),
    pluginId: CREATOR_STUDIO_PLUGIN_ID,
    dashboardId: CREATOR_STUDIO_DASHBOARD_ID,
    serviceStatus,
    reason: !plugin
      ? 'Creator Studio plugin is not installed'
      : (!plugin.enabled || !plugin.runnable || plugin.blockStatus?.blocked)
        ? 'Creator Studio plugin is not ready'
        : serviceStatus !== 'running'
          ? 'Creator Studio Service 当前未启动；你仍然可以直接生成并导入，只有查看高级任务详情时才需要启动它。'
          : ''
  }
}

const createEditableTargetView = (actionsConfig = {}) => ({
  targetType: EDITABLE_TARGET_TYPE,
  targetId: EDITABLE_TARGET_ID,
  displayName: EDITABLE_TARGET_NAME,
  defaultAction: normalizeText(actionsConfig.defaultAction),
  clickAction: normalizeText(actionsConfig.clickAction),
  actionCount: Array.isArray(actionsConfig.actions) ? actionsConfig.actions.length : 0
})

const createProviderView = ({ config = {}, health = {} }) => {
  const readiness = createCreatorProviderReadiness({ config, health })
  return {
    ready: readiness.ok === true,
    code: normalizeText(readiness.code),
    message: normalizeText(readiness.message),
    provider: normalizeText(config.provider),
    model: normalizeText(config.model)
  }
}

const createHatchPetReadinessView = (readiness = {}) => ({
  ok: readiness?.ok === true,
  code: normalizeText(readiness?.code).slice(0, 80),
  message: normalizeText(readiness?.message).slice(0, 240),
  enabled: readiness?.enabled === true,
  configSource: normalizeText(readiness?.configSource).slice(0, 80),
  provider: normalizeText(readiness?.provider).slice(0, 160),
  model: normalizeText(readiness?.model).slice(0, 160)
})

const getCreatorVerifiedModels = (config = {}) => {
  const policy = config?.creatorWorkflowModelPolicy
  if (!policy || !Array.isArray(policy.verifiedModels)) return null
  return policy.verifiedModels.map(normalizeText).filter(Boolean)
}

const createCreatorProviderReadiness = ({ config = {}, health = {} }) => {
  if (health?.ok !== true) {
    return {
      ok: false,
      code: normalizeText(health?.code) || 'provider_not_ready',
      message: normalizeText(health?.message) || 'Image Provider is not ready'
    }
  }
  const verifiedModels = getCreatorVerifiedModels(config)
  if (verifiedModels && verifiedModels.length === 0) {
    return {
      ok: false,
      code: 'no_verified_creator_image_model',
      message: '图片 Provider 可达，但 Create 一键默认链路没有已确认可用模型。请到 AI -> 模型 Provider -> 图片模型选择并保存 gpt-image-2，或完成模型发现后再生成。'
    }
  }
  return {
    ok: true,
    code: normalizeText(health?.code) || 'provider_healthy',
    message: normalizeText(health?.message) || 'Image Provider is reachable'
  }
}

const createProviderBlockedMessage = (readiness = {}) => {
  const code = normalizeText(readiness.code)
  if (code === 'no_verified_creator_image_model') return normalizeText(readiness.message)
  if (code === 'health_check_timeout') {
    return '图片 Provider 响应较慢，健康检查已超时；这不代表配置或图片模型失效，请稍后重试'
  }
  if (code === 'provider_config_changed') {
    return '图片 Provider 配置刚刚发生变化，请重新发起生成'
  }
  return '请先到 AI -> 模型 Provider -> 图片模型 配置并保存可用模型，然后再使用生成流程'
}

const createHatchPetBlockedMessage = (readiness = {}) => {
  const code = normalizeText(readiness.code)
  if (code === 'hatch_pet_disabled') {
    return '请先到 AI -> Hatch Pet Agent 开启 Agent 并保存配置，然后再生成角色'
  }
  if (code === 'hatch_pet_api_key_missing') {
    return 'Hatch Pet Agent 的有效模型 API key 未配置；请到 AI -> Hatch Pet Agent 保存 Follow chat 或 Dedicated 模型配置'
  }
  if (code === 'hatch_pet_model_missing') {
    return 'Hatch Pet Agent 的 Provider 或模型未配置；请到 AI -> Hatch Pet Agent 完成配置'
  }
  if (code === 'hatch_pet_service_unavailable') {
    return 'Hatch Pet Agent 服务不可用，请重启 OpenPet 后再试'
  }
  return normalizeText(readiness.message) || 'Hatch Pet Agent 尚未通过生成前置检查，请到 AI -> Hatch Pet Agent 查看配置'
}

const createRunView = ({
  state,
  mode = '',
  runId = '',
  commandId = '',
  message = '',
  importedActionId = '',
  importedPackId = '',
  activatedPackId = '',
  diagnostics = null
} = {}) => ({
  state,
  mode: normalizeText(mode),
  runId: normalizeText(runId),
  commandId: normalizeText(commandId),
  message: normalizeText(message),
  importedActionId: normalizeText(importedActionId),
  importedPackId: normalizeText(importedPackId),
  activatedPackId: normalizeText(activatedPackId),
  diagnostics: diagnostics && typeof diagnostics === 'object' ? diagnostics : null
})

const createGeneratingRunView = ({
  mode = '',
  runId = '',
  commandId = '',
  message = '',
  diagnostics = null
} = {}) => createRunView({
  state: 'generating',
  mode,
  runId,
  commandId,
  message: normalizeText(message) || '生成任务进行中',
  diagnostics
})

const createWorkflowResult = ({
  state,
  code,
  message,
  run = null,
  reference = null,
  activePet = null,
  importedAction = null,
  clickAction = '',
  clickActionChange = null,
  basicActions = null,
  diagnostics = null,
  actionAssets = null,
  processAssets = null,
  completeness = '',
  availableActionIds = null,
  failedActionIds = null,
  omittedActionIds = null,
  degradedActionIds = null,
  importNotes = '',
  persistFailed = false,
  hatchPetAgent = null
}) => finalizeWorkflowResult({
  ok: true,
  state,
  code: normalizeText(code),
  message: normalizeText(message),
  hatchPetAgent: hatchPetAgent && typeof hatchPetAgent === 'object'
    ? createHatchPetReadinessView(hatchPetAgent)
    : null,
  run,
  reference,
  activePet,
  importedAction,
  clickAction: normalizeText(clickAction),
  clickActionChange: clickActionChange && typeof clickActionChange === 'object'
    ? {
        previousActionId: normalizeText(clickActionChange.previousActionId),
        currentActionId: normalizeText(clickActionChange.currentActionId),
        importedActionId: normalizeText(clickActionChange.importedActionId),
        canRestore: Boolean(clickActionChange.canRestore)
      }
    : null,
  basicActions: basicActions && typeof basicActions === 'object'
    ? {
        baseIdentityCoverage: Boolean(basicActions.baseIdentityCoverage),
        requiredActionIds: Array.isArray(basicActions.requiredActionIds)
          ? basicActions.requiredActionIds.map(normalizeText).filter(Boolean)
          : [],
        requiredRealActionIds: Array.isArray(basicActions.requiredRealActionIds)
          ? basicActions.requiredRealActionIds.map(normalizeText).filter(Boolean)
          : [],
        realActionIds: Array.isArray(basicActions.realActionIds)
          ? basicActions.realActionIds.map(normalizeText).filter(Boolean)
          : [],
        fallbackActionIds: Array.isArray(basicActions.fallbackActionIds)
          ? basicActions.fallbackActionIds.map(normalizeText).filter(Boolean)
          : [],
        missingRequiredActionIds: Array.isArray(basicActions.missingRequiredActionIds)
          ? basicActions.missingRequiredActionIds.map(normalizeText).filter(Boolean)
          : [],
        requiredOfficialActionIds: Array.isArray(basicActions.requiredOfficialActionIds)
          ? basicActions.requiredOfficialActionIds.map(normalizeText).filter(Boolean)
          : [],
        previewFallbackActionIds: Array.isArray(basicActions.previewFallbackActionIds)
          ? basicActions.previewFallbackActionIds.map(normalizeText).filter(Boolean)
          : [],
        missingRequiredOfficialActionIds: Array.isArray(basicActions.missingRequiredOfficialActionIds)
          ? basicActions.missingRequiredOfficialActionIds.map(normalizeText).filter(Boolean)
          : [],
        availableActionIds: Array.isArray(basicActions.availableActionIds)
          ? basicActions.availableActionIds.map(normalizeText).filter(Boolean)
          : [],
        omittedActionIds: Array.isArray(basicActions.omittedActionIds)
          ? basicActions.omittedActionIds.map(normalizeText).filter(Boolean)
          : [],
        actionAvailability: createActionAvailabilityView(basicActions.actionAvailability),
        rows: Array.isArray(basicActions.rows)
          ? basicActions.rows.map((row) => ({
              actionId: normalizeText(row?.actionId),
              sourceActionId: normalizeText(row?.sourceActionId),
              sourceRelativePath: normalizeSafeRelativePath(row?.sourceRelativePath),
              fallback: Boolean(row?.fallback),
              quality: normalizeText(row?.quality)
            })).filter((row) => row.actionId)
          : []
      }
    : null,
  diagnostics: diagnostics && typeof diagnostics === 'object'
    ? diagnostics
    : null,
  actionAssets: Array.isArray(actionAssets)
    ? actionAssets.map((asset) => ({
        actionId: normalizeText(asset?.actionId),
        kind: normalizeText(asset?.kind) || 'frame',
        relativePath: normalizeSafeRelativePath(asset?.relativePath),
        label: normalizeText(asset?.label).slice(0, 80),
        role: normalizeText(asset?.role).slice(0, 80),
        previewable: Boolean(asset?.previewable),
        ...(asset?.promptText ? { promptText: String(asset.promptText).slice(0, 12000) } : {}),
        ...(normalizeSafeRelativePath(asset?.promptRelativePath)
          ? { promptRelativePath: normalizeSafeRelativePath(asset.promptRelativePath) }
          : {}),
        failureEvidence: asset?.failureEvidence && typeof asset.failureEvidence === 'object'
          ? describeFailureEvidence(asset.failureEvidence)
          : null
      })).filter((asset) => asset.actionId && asset.relativePath)
    : [],
  processAssets: Array.isArray(processAssets)
    ? processAssets.map((asset) => ({
        actionId: normalizeText(asset?.actionId) || 'process',
        kind: normalizeText(asset?.kind) || 'process',
        relativePath: normalizeSafeRelativePath(asset?.relativePath),
        label: normalizeText(asset?.label).slice(0, 80),
        role: normalizeText(asset?.role).slice(0, 80),
        previewable: Boolean(asset?.previewable),
        ...(asset?.promptText ? { promptText: String(asset.promptText).slice(0, PROMPT_TEXT_MAX_CHARS) } : {}),
        ...(normalizeSafeRelativePath(asset?.promptRelativePath)
          ? { promptRelativePath: normalizeSafeRelativePath(asset.promptRelativePath) }
          : {}),
        failureEvidence: asset?.failureEvidence && typeof asset.failureEvidence === 'object'
          ? describeFailureEvidence(asset.failureEvidence)
          : null
      })).filter((asset) => asset.relativePath)
    : [],
  completeness: ['full', 'partial', 'none'].includes(normalizeText(completeness))
    ? normalizeText(completeness)
    : (['full', 'partial', 'none'].includes(normalizeText(diagnostics?.progress?.completeness))
      ? normalizeText(diagnostics.progress.completeness)
      : ''),
  availableActionIds: Array.isArray(availableActionIds)
    ? availableActionIds.map(normalizeText).filter(Boolean)
    : (Array.isArray(diagnostics?.progress?.availableActionIds)
      ? diagnostics.progress.availableActionIds.map(normalizeText).filter(Boolean)
      : []),
  failedActionIds: Array.isArray(failedActionIds)
    ? failedActionIds.map(normalizeText).filter(Boolean)
    : (Array.isArray(diagnostics?.progress?.failedActionIds)
      ? diagnostics.progress.failedActionIds.map(normalizeText).filter(Boolean)
      : []),
  omittedActionIds: Array.isArray(omittedActionIds)
    ? omittedActionIds.map(normalizeText).filter(Boolean)
    : (Array.isArray(diagnostics?.progress?.omittedActionIds)
        ? diagnostics.progress.omittedActionIds.map(normalizeText).filter(Boolean)
        : (Array.isArray(diagnostics?.progress?.failedActionIds)
            ? diagnostics.progress.failedActionIds.map(normalizeText).filter(Boolean)
            : [])),
  degradedActionIds: Array.isArray(degradedActionIds)
    ? degradedActionIds.map(normalizeText).filter(Boolean)
    : [],
  importNotes: normalizeText(importNotes).slice(0, 400),
  persistFailed: Boolean(persistFailed)
})

const createFullPetTask = ({ characterName, stylePrompt = '', creationMode, decomposeBackend }) => ({
  mode: 'full-pet',
  pipeline: 'quality-first-v1',
  ...(creationMode ? { creationMode } : {}),
  ...(decomposeBackend ? { decomposeBackend } : {}),
  targetPet: 'new',
  styleSource: 'referenceImage',
  characterBrief: normalizeText(stylePrompt) || 'Preserve the selected reference as one reusable full-body animated character.',
  actions: CODEX_ROWS.map((row) => ({
    actionId: row.id,
    name: row.label,
    motionPrompt: `${row.label} motion`,
    loop: Boolean(row.loop),
    frameCount: row.durations.length,
    transparentBackground: true,
    ...(row.id === 'running'
      ? {
          animationType: 'stationary_loop',
          viewDirection: 'preserve the canonical viewpoint',
          animatedParts: ['visible attention features and one small identity-safe processing or scanning motion'],
          lockedParts: ['body root', 'viewpoint', 'character scale', 'identity-bearing features'],
          forbiddenMotion: ['foot-running gait', 'body translation across the canvas', 'camera or viewpoint change']
        }
      : {}),
    triggerProposal: row.id === 'waving'
      ? { type: 'click', binding: 'clickAction', notes: 'Default click action for the generated character.' }
      : row.id === 'idle'
        ? { type: 'state', binding: 'idle', notes: 'Default idle state for the generated character.' }
        : { type: 'manual', notes: `Generated ${row.label} action for the character set.` }
  })),
  questions: []
})

const createExistingActionTask = ({ actionName, motionPrompt, actionContract }) => {
  const action = {
    actionId: normalizeActionId(actionName, 'custom-action'),
    name: normalizeText(actionName),
    motionPrompt: normalizeText(motionPrompt) || normalizeText(actionName),
    actionContract: actionContract || { loop: false, facing: 'reference', camera: 'locked' }
  }
  return {
  mode: 'single-action',
  targetPet: 'current',
  styleSource: 'referenceImage',
  characterBrief: `Preserve the selected character identity and visual style while adding the ${normalizeText(actionName)} action.`,
  actions: [{
    ...action,
    animationType: inferAnimationType(action),
    synthesisMode: 'canonical-frame',
    frameCount: 6,
    transparentBackground: true,
    triggerProposal: {
      type: 'click',
      binding: 'clickAction',
      notes: 'Default one-click trigger for the generated custom action.'
    }
  }],
  questions: []
  }
}

const finalizeWorkflowResult = (result) => {
  const diagnostics = result?.diagnostics || null
  const progress = diagnostics?.progress || null
  const base = progress
    ? {
        ...result,
        actionAssets: Array.isArray(result.actionAssets) && result.actionAssets.length
          ? result.actionAssets
          : (Array.isArray(progress.actionAssets) ? progress.actionAssets : []),
        processAssets: Array.isArray(result.processAssets) && result.processAssets.length
          ? result.processAssets
          : (Array.isArray(progress.processAssets) ? progress.processAssets : []),
        completeness: result.completeness || progress.completeness || '',
        availableActionIds: Array.isArray(result.availableActionIds)
          ? result.availableActionIds
          : (Array.isArray(progress.availableActionIds) ? progress.availableActionIds : []),
        failedActionIds: Array.isArray(result.failedActionIds)
          ? result.failedActionIds
          : (Array.isArray(progress.failedActionIds) ? progress.failedActionIds : []),
        omittedActionIds: Array.isArray(result.omittedActionIds)
          ? result.omittedActionIds
          : (Array.isArray(progress.omittedActionIds)
              ? progress.omittedActionIds
              : (Array.isArray(progress.failedActionIds) ? progress.failedActionIds : [])),
        importNotes: result.importNotes || ''
      }
    : result
  return stripPreviewDataUrlsFromValue(base)
}

module.exports = {
  findPluginById,
  createRunView,
  createProviderView,
  createHatchPetReadinessView,
  createEditableTargetView,
  createDashboardView,
  createGeneratingRunView,
  createWorkflowResult,
  getPluginServiceRuntimeStatus,
  createHatchPetBlockedMessage,
  createCreatorProviderReadiness,
  createProviderBlockedMessage,
  getCreatorStudioRunId,
  getCreatorStudioRun,
  getCommandMessage,
  createFullPetTask,
  createExistingActionTask,
  createActionAvailabilityView
}
