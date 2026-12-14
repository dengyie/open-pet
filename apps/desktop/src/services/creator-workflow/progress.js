const { canResumeRunningMirrorPackaging } = require('../../../../../examples/plugins/creator-studio/lib/full-pet-action-checkpoints')
// Persisted workflow diagnostics and progress projection.

const path = require('path')
const fs = require('fs')
const { normalizeText, isPlainObject, OFFICIAL_PROGRESS_ACTION_IDS, createUniqueTextList } = require('./values')
const { sanitizeProgressReason, createRunFailureReason } = require('./failure')
const { createQualityFirstIdentityReviewView } = require('./candidates')
const { collectActionAssetsForRun } = require('./assets')
const { getSafeCreatorRunDir, isPathInsideDirectory } = require('./paths')
const { readJsonIfExists } = require('./media')

const WORKFLOW_STAGE_DEFS = [
  { id: 'draft', label: '起草任务' },
  { id: 'confirm', label: '确认任务' },
  { id: 'generate', label: '生成资源' },
  { id: 'quality-gate', label: '质量门' },
  { id: 'review', label: '人工复查' },
  { id: 'import', label: '导入激活' }
]

const createStageViews = ({
  runStatus = '',
  taskStatus = '',
  currentStep = '',
  reviewStatus = '',
  importStatus = '',
  failureReason = ''
} = {}) => {
  const status = normalizeText(runStatus)
  const task = normalizeText(taskStatus)
  const step = normalizeText(currentStep)
  const review = normalizeText(reviewStatus)
  const imported = normalizeText(importStatus)
  const failed = status === 'failed'
  const cancelled = status === 'cancelled'
  const readyForReview = status === 'ready_for_review'
  const approved = status === 'approved'
  const isImported = status === 'imported' || imported === 'imported'
  const generating = status === 'generating' || (
    task === 'confirmed' &&
    !readyForReview &&
    !failed &&
    !cancelled &&
    !approved &&
    !isImported &&
    (status === 'draft' || status === '' || step === 'generate')
  )
  const confirmed = task === 'confirmed' || readyForReview || approved || isImported || generating || failed
  const drafted = confirmed || task === 'ready_for_confirmation' || Boolean(status)

  const stageStatus = {
    draft: drafted ? 'completed' : 'pending',
    confirm: confirmed
      ? 'completed'
      : (task === 'ready_for_confirmation' ? 'active' : 'pending'),
    generate: 'pending',
    'quality-gate': 'pending',
    review: 'pending',
    import: 'pending'
  }

  if (confirmed && !readyForReview && !approved && !isImported && !failed && !cancelled) {
    stageStatus.generate = generating || step === 'generate' ? 'active' : 'pending'
  }

  if (readyForReview || approved || isImported) {
    stageStatus.generate = 'completed'
    stageStatus['quality-gate'] = 'completed'
    stageStatus.review = review === 'approved' || approved || isImported ? 'completed' : 'active'
  }

  if (approved || isImported) {
    stageStatus.review = 'completed'
    stageStatus.import = isImported ? 'completed' : 'active'
  }

  if (failed) {
    if (step === 'review') {
      stageStatus.generate = 'completed'
      stageStatus['quality-gate'] = 'completed'
      stageStatus.review = 'failed'
      stageStatus.import = 'skipped'
    } else {
      stageStatus.generate = 'failed'
      stageStatus['quality-gate'] = failureReason ? 'failed' : 'pending'
      stageStatus.review = 'pending'
      stageStatus.import = 'skipped'
    }
  }

  if (cancelled) {
    stageStatus.generate = 'cancelled'
    stageStatus['quality-gate'] = 'skipped'
    stageStatus.review = 'skipped'
    stageStatus.import = 'skipped'
  }

  return WORKFLOW_STAGE_DEFS.map((stage) => ({
    id: stage.id,
    label: stage.label,
    status: stageStatus[stage.id] || 'pending',
    ...((stage.id === 'generate' || stage.id === 'quality-gate') && failed && failureReason
      ? { message: sanitizeProgressReason(failureReason) }
      : {})
  }))
}

const createActionProgressViews = ({ checkpoints = null, runStatus = '', currentStep = '' } = {}) => {
  const actions = isPlainObject(checkpoints?.actions) ? checkpoints.actions : {}
  const hasAnyCheckpoint = Object.keys(actions).length > 0
  if (!hasAnyCheckpoint) return []

  const status = normalizeText(runStatus)
  const generating = status === 'generating' || (
    status !== 'failed' &&
    status !== 'cancelled' &&
    status !== 'ready_for_review' &&
    status !== 'approved' &&
    status !== 'imported' &&
    normalizeText(currentStep) === 'generate'
  )
  let markedRunning = false

  return OFFICIAL_PROGRESS_ACTION_IDS.map((actionId) => {
    const record = actions[actionId]
    if (!record || typeof record !== 'object') {
      if (generating && !markedRunning) {
        markedRunning = true
        return {
          actionId,
          status: 'running',
          reason: '生成中',
          quality: '',
          updatedAt: ''
        }
      }
      return {
        actionId,
        status: 'pending',
        reason: '',
        quality: '',
        updatedAt: ''
      }
    }

    const failureConditions = Array.isArray(record.failureConditions)
      ? record.failureConditions.map((item) => normalizeText(item)).filter(Boolean)
      : []
    const errorText = sanitizeProgressReason(record.error || failureConditions.join(', '))
    const quality = normalizeText(record?.row?.quality || record.quality)
    const updatedAt = normalizeText(record.updatedAt)
    const hasRow = Boolean(record.row && Array.isArray(record.row.frames) && record.row.frames.length > 0)

    if (record.ok === true && hasRow) {
      const mirrored = actionId === 'running-left' || quality === 'approved-mirror'
      return {
        actionId,
        status: mirrored ? 'mirrored' : 'passed',
        reason: mirrored ? '已从 running-right 镜像' : '已通过',
        quality,
        updatedAt
      }
    }

    if (record.ok === false || errorText || failureConditions.length > 0) {
      return {
        actionId,
        status: 'failed',
        reason: errorText || '动作生成失败',
        quality,
        updatedAt
      }
    }

    if (generating && !markedRunning) {
      markedRunning = true
      return {
        actionId,
        status: 'running',
        reason: '生成中',
        quality,
        updatedAt
      }
    }

    return {
      actionId,
      status: 'pending',
      reason: '',
      quality,
      updatedAt
    }
  })
}

const sanitizeRunRelativeAssetPath = (rawPath) => {
  const value = normalizeText(rawPath).replace(/\\/g, '/')
  if (!value) return ''
  if (
    value.startsWith('/') ||
    /^[a-zA-Z]:/.test(value) ||
    value.includes('\0') ||
    value.split('/').includes('..')
  ) {
    return ''
  }
  return value
}

const buildRigQaView = ({ run, pluginDataDir, runId }) => {
  const safeRun = pluginDataDir && runId
    ? getSafeCreatorRunDir({ pluginDataDir, runId, requireExisting: true })
    : null
  const runDir = safeRun?.runDir || ''
  const rawRigQa = isPlainObject(run?.rigQa)
    ? run.rigQa
    : isPlainObject(run?.qa)
      ? run.qa
      : runDir
        ? (readJsonIfExists(path.join(runDir, 'qa', 'report.json'), null) || readJsonIfExists(path.join(runDir, 'output', 'qa', 'report.json'), null))
        : null
  if (!isPlainObject(rawRigQa)) return null

  const rawGates = Array.isArray(rawRigQa.gates) ? rawRigQa.gates : []
  const gates = rawGates
    .filter((gate) => isPlainObject(gate))
    .map((gate) => ({
      id: normalizeText(gate.id),
      ok: Boolean(gate.ok),
      detail: sanitizeProgressReason(gate.detail || '') || ''
    }))
    .filter((gate) => gate.id)

  let contactSheetRelativePath = sanitizeRunRelativeAssetPath(rawRigQa.contactSheetRelativePath)
  if (!contactSheetRelativePath && runDir && runId) {
    for (const rel of ['qa/contact-sheet.png', 'output/qa/contact-sheet.png']) {
      if (fs.existsSync(path.join(runDir, rel))) {
        contactSheetRelativePath = `runs/${runId}/${rel}`
        break
      }
    }
  }

  let previewRelativePath = sanitizeRunRelativeAssetPath(rawRigQa.previewRelativePath)
  if (!previewRelativePath && runDir && runId) {
    for (const rel of ['output/preview.png', 'qa/preview.png']) {
      if (fs.existsSync(path.join(runDir, rel))) {
        previewRelativePath = `runs/${runId}/${rel}`
        break
      }
    }
  }

  return {
    ok: rawRigQa.ok !== undefined ? Boolean(rawRigQa.ok) : gates.every((gate) => gate.ok),
    creationMode: normalizeText(rawRigQa.creationMode || run?.creationMode || run?.generationTask?.creationMode),
    decomposeBackend: normalizeText(rawRigQa.decomposeBackend || run?.decomposeBackend || run?.generationTask?.decomposeBackend),
    renderMode: normalizeText(rawRigQa.renderMode || run?.renderMode),
    rigType: normalizeText(rawRigQa.rigType || run?.rigType),
    gates,
    ...(isPlainObject(rawRigQa.metrics) ? { metrics: rawRigQa.metrics } : {}),
    ...(contactSheetRelativePath ? { contactSheetRelativePath } : {}),
    ...(previewRelativePath ? { previewRelativePath } : {})
  }
}

const createWorkflowProgressView = ({
  run = null,
  checkpoints = null,
  pluginDataDir = ''
} = {}) => {
  if (!isPlainObject(run)) return null
  const runId = normalizeText(run.runId)
  const runStatus = normalizeText(run.status)
  const taskStatus = normalizeText(run.taskStatus)
  const currentStep = normalizeText(run.currentStep)
  const reviewStatus = normalizeText(run.reviewStatus)
  const importStatus = normalizeText(run.importStatus)
  const failureReason = createRunFailureReason(run)
  const stages = createStageViews({
    runStatus,
    taskStatus,
    currentStep,
    reviewStatus,
    importStatus,
    failureReason
  })
  const progressActions = createActionProgressViews({
    checkpoints,
    runStatus,
    currentStep
  })
  const qualityFirst = createQualityFirstIdentityReviewView({ run, pluginDataDir })
  const rigQa = buildRigQaView({ run, pluginDataDir, runId })
  const assetBundle = collectActionAssetsForRun({
    pluginDataDir,
    runId: normalizeText(run?.runId),
    checkpoints,
    includePreviews: false
  })
  // Prefer live progress status, then enrich with assets/import flags from disk.
  const actionsById = new Map(progressActions.map((action) => [action.actionId, action]))
  for (const assetAction of assetBundle.actions) {
    const current = actionsById.get(assetAction.actionId)
    if (!current) {
      actionsById.set(assetAction.actionId, assetAction)
      continue
    }
    actionsById.set(assetAction.actionId, {
      ...current,
      importable: assetAction.importable,
      previewable: assetAction.previewable,
      score: assetAction.score,
      promptText: assetAction.promptText,
      promptRelativePath: assetAction.promptRelativePath,
      assets: assetAction.assets,
      failureEvidence: assetAction.failureEvidence,
      ...((current.status === 'pending' && assetAction.status !== 'pending') ||
        (!['running', 'failed'].includes(current.status) && assetAction.status === 'failed')
        ? {
            status: assetAction.status,
            reason: assetAction.reason || current.reason,
            quality: assetAction.quality || current.quality
          }
        : {}),
      ...(current.status === 'failed' && !current.reason && assetAction.reason
        ? { reason: assetAction.reason }
        : {})
    })
  }
  let actions = OFFICIAL_PROGRESS_ACTION_IDS
    .map((actionId) => actionsById.get(actionId))
    .filter(Boolean)
    .concat([...actionsById.values()].filter((action) => !OFFICIAL_PROGRESS_ACTION_IDS.includes(action.actionId)))
  const hasPersistedImportOutcome = runStatus === 'imported' && Array.isArray(run.availableActionIds)
  const persistedAvailableSet = new Set(hasPersistedImportOutcome
    ? createUniqueTextList(run.availableActionIds).filter(id => assetBundle.importableActionIds.includes(id)) : [])
  const persistedFailedSet = new Set(hasPersistedImportOutcome
    ? createUniqueTextList([...(run.failedActionIds || []), ...assetBundle.failedActionIds]) : [])
  if (hasPersistedImportOutcome) {
    actions = actions.map((action) => {
      const failedDuringImport = persistedFailedSet.has(action.actionId)
      return {
        ...action,
        importable: persistedAvailableSet.has(action.actionId) && !failedDuringImport,
        ...(failedDuringImport
          ? {
              status: 'failed',
              reason: action.status === 'failed' && action.reason
                ? action.reason
                : '导入时发现动作帧缺失或无效，未作为质量通过动作导入'
            }
          : {})
      }
    })
  }
  const activeStage = stages.find((stage) => stage.status === 'active')
    || stages.find((stage) => stage.status === 'failed')
    || stages.find((stage) => stage.status === 'completed')
    || stages[0]
  const passedActions = actions.filter((action) => action.status === 'passed' || action.status === 'mirrored')
  const failedActions = actions.filter((action) => action.status === 'failed')
  const runningAction = actions.find((action) => action.status === 'running')

  let summary = ''
  if (runStatus === 'cancelled') {
    summary = failureReason || '生成已取消，已完成素材保留'
  } else if (qualityFirst?.phase === 'awaiting_identity_review') {
    summary = `等待人工确认 canonical identity（${qualityFirst.eligibleCandidateCount}/${qualityFirst.candidateCount} 个候选可用）`
  } else if (qualityFirst?.phase === 'identity-generation-failed') {
    summary = failureReason || '身份候选生成失败：没有候选通过完整质量门，全部付费资产已保留'
  } else if (qualityFirst?.phase === 'recovery-required') {
    summary = 'idle 未通过质量门，已保留资产并生成恢复包；请导出恢复包或重新生成身份'
  } else if (failureReason && runStatus === 'failed') {
    const failedList = failedActions
      .slice(0, 4)
      .map((action) => (action.reason ? (action.actionId + '（' + action.reason + '）') : action.actionId))
      .join('；')
    summary = failedList
      ? ('生成失败：' + failureReason + '。失败动作：' + failedList)
      : ('生成失败：' + failureReason)
  } else if (runningAction) {
    summary = '正在生成 ' + runningAction.actionId + '… 已通过 ' + passedActions.length + '/' + Math.max(actions.length, 1)
  } else if (runStatus === 'ready_for_review') {
    summary = failedActions.length > 0
      ? ('已进入人工复查；通过 ' + passedActions.length + ' 个动作，失败 ' + failedActions.length + ' 个')
      : '已进入人工复查；官方动作检查完成'
  } else if (runStatus === 'imported') {
    summary = '已导入并完成激活准备'
  } else if (runStatus === 'approved') {
    summary = '已批准，等待导入激活'
  } else if (taskStatus === 'ready_for_confirmation') {
    summary = '任务已起草，等待确认'
  } else if (taskStatus === 'confirmed') {
    summary = '任务已确认，准备生成'
  } else {
    summary = activeStage ? ('当前阶段：' + activeStage.label) : '生成进度更新中'
  }

  const importableActionIds = hasPersistedImportOutcome
    ? [...persistedAvailableSet]
    : actions.filter((action) => action.importable).map((action) => action.actionId)
  const availableActionIds = importableActionIds.slice()
  const failedActionIds = hasPersistedImportOutcome
    ? [...persistedFailedSet]
    : failedActions.map((action) => action.actionId)
  const completeness = availableActionIds.length === 0
    ? 'none'
    : (failedActionIds.length > 0 || availableActionIds.length < OFFICIAL_PROGRESS_ACTION_IDS.length)
      ? 'partial'
      : 'full'

  return {
    ...(canResumeRunningMirrorPackaging({ run, checkpoints: checkpoints?.actions }) ? { canResumeRunningLeftPackage: true } : {}),
    phase: runStatus === 'cancelled' ? 'cancelled' : qualityFirst?.phase || normalizeText(activeStage?.id) || 'generate',
    phaseLabel: qualityFirst?.phase === 'awaiting_identity_review'
      ? '身份候选审查'
      : qualityFirst?.phase === 'identity-generation-failed'
        ? '身份候选生成失败'
        : qualityFirst?.phase === 'recovery-required'
          ? '资产恢复'
          : qualityFirst?.phase === 'repairing-final-package'
            ? '最终包动作返修'
            : normalizeText(activeStage?.label) || '生成资源',
    summary: sanitizeProgressReason(summary) || '生成进度更新中',
    stages,
    actions,
    actionAssets: assetBundle.actionAssets,
    processAssets: assetBundle.processAssets || [],
    availableActionIds,
    failedActionIds,
    importableActionIds,
    completeness,
    runStatus,
    currentStep,
    failureReason,
    qualityFirst,
    ...(rigQa ? { rigQa } : {})
  }
}

const readWorkflowDiagnostics = ({ pluginDataDir, runId }) => {
  const safeRun = getSafeCreatorRunDir({ pluginDataDir, runId, requireExisting: true })
  if (!safeRun) return null
  const runDir = safeRun.runDir
  const runPath = path.join(runDir, 'run.json')
  if (!fs.existsSync(runPath)) return null
  try {
    const run = JSON.parse(fs.readFileSync(runPath, 'utf-8'))
    if (!isPlainObject(run) || normalizeText(run.runId) !== safeRun.runId) return null
    const generatedImage = run?.artifacts?.generatedImage
    const conditioning = generatedImage?.conditioning && typeof generatedImage.conditioning === 'object'
      ? generatedImage.conditioning
      : null
    const outputCount = Array.isArray(generatedImage?.outputs) ? generatedImage.outputs.length : 0
    const checkpoints = readJsonIfExists(path.join(runDir, 'full-pet-action-checkpoints.json'), null)
    const failureReason = createRunFailureReason(run)
    return {
      runStatus: normalizeText(run?.status),
      currentStep: normalizeText(run?.currentStep),
      reviewStatus: normalizeText(run?.reviewStatus),
      importStatus: normalizeText(run?.importStatus),
      backend: normalizeText(run?.backend || run?.input?.backend),
      backendState: normalizeText(run?.backendStatus?.state),
      attemptStatus: normalizeText(
        generatedImage?.failure?.message
          ? 'failed'
          : outputCount > 0
            ? 'completed'
            : generatedImage
              ? 'attempted'
              : 'unavailable'
      ),
      outputCount,
      generatedAt: normalizeText(generatedImage?.generatedAt),
      failedAt: normalizeText(generatedImage?.failedAt),
      failureReason,
      conditioning: conditioning
        ? {
            mode: normalizeText(conditioning.mode),
            endpoint: normalizeText(conditioning.endpoint),
            referenceImageCount: Number(conditioning.referenceImageCount) || 0,
            multipartImageField: normalizeText(conditioning.multipartImageField),
            requestedOutputCount: Number(conditioning.requestedOutputCount) || 0
          }
        : null,
      progress: createWorkflowProgressView({ run, checkpoints, pluginDataDir })
    }
  } catch (_) {
    return null
  }
}

const readCreatorRunUpdatedAt = ({ pluginDataDir, runId }) => {
  const safeRun = getSafeCreatorRunDir({ pluginDataDir, runId, requireExisting: true })
  if (!safeRun) return undefined
  const runPath = path.join(safeRun.runDir, 'run.json')
  if (!isPathInsideDirectory({ rootPath: safeRun.runDir, targetPath: runPath, requireExisting: true })) return undefined
  const run = readJsonIfExists(runPath, null)
  return isPlainObject(run) && normalizeText(run.runId) === safeRun.runId ? run.updatedAt : undefined
}

module.exports = {
  readCreatorRunUpdatedAt,
  readWorkflowDiagnostics,
  createWorkflowProgressView
}
