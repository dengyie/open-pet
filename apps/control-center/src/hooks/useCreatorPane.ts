import { useEffect, useRef, useState } from 'react'
import { controlCenterAPI as api } from '../api/control-center-api'
import { creatorApi, creatorProgressRun, resolveCreatorJob, type CreatorCreationMode, type CreatorDecomposeBackend, type CreatorGenerateNewCharacterMultiModeRequest, type CreatorJobResolution } from '../features/creator/api.ts'
import { pluginServiceApi } from '../features/plugins/api.ts'
import { cloneCreatorState, defaultCreatorState } from '../lib/defaults'
import { ensureCreatorStudioServiceReady } from '../lib/creator-studio-dashboard'
import { messageFromError } from '../lib/errors'
import type {
  CreatorExportRecoveryBundleResult,
  CreatorSingleActionContract,
  CreatorStateViewState,
  CreatorWorkflowResult
} from '@openpet/shared/src/openpet-contracts.ts'
import type { CreatorPaneProps, CreatorPaneMode } from '../panes/CreatorPane'
import { useJob } from './useJob.ts'

interface SelectedReferenceDraft {
  referenceImageToken: string
  referenceFileName: string
}

interface NewCharacterDraft extends SelectedReferenceDraft {
  characterName: string
  stylePrompt: string
  creationMode: CreatorCreationMode
  decomposeBackend: CreatorDecomposeBackend
}

interface ExistingActionDraft extends SelectedReferenceDraft {
  actionName: string
  motionPrompt: string
  actionContract: CreatorSingleActionContract
}

const createEmptyNewCharacterDraft = (): NewCharacterDraft => ({
  characterName: '',
  stylePrompt: '',
  referenceImageToken: '',
  referenceFileName: '',
  creationMode: 'video-sprite',
  decomposeBackend: 'hybrid-quality'
})

const createEmptyExistingActionDraft = (): ExistingActionDraft => ({
  actionName: '',
  motionPrompt: '',
  actionContract: { loop: false, facing: 'reference', camera: 'locked' },
  referenceImageToken: '',
  referenceFileName: ''
})

const createInFlightResult = (mode: CreatorPaneMode): CreatorWorkflowResult => ({
  ok: true,
  state: 'generating',
  code: 'generating',
  message: mode === 'new-character' ? '正在生成角色，请稍候' : '正在生成动作，请稍候',
  run: {
    state: 'generating',
    mode: mode === 'new-character' ? 'full-pet' : 'single-action',
    runId: '',
    commandId: '',
    message: mode === 'new-character' ? '正在生成角色，请稍候' : '正在生成动作，请稍候',
    importedActionId: '',
    importedPackId: '',
    activatedPackId: ''
  },
  reference: null,
  activePet: null,
  importedAction: null,
  clickAction: '',
  clickActionChange: null,
  basicActions: null,
  diagnostics: null
})

const resolvePreviewActionId = (result: CreatorWorkflowResult | null): string => {
  if (!result) return ''
  // Preview only makes sense for imported/playable actions.
  if (!(result.state === 'completed' || result.importedAction || result.activePet)) return ''
  return String(
    result.clickAction ||
    result.importedAction?.actionId ||
    result.activePet?.clickAction ||
    result.activePet?.defaultAction ||
    ''
  ).trim()
}

const formatWorkflowStateFallback = (state: CreatorWorkflowResult['state'] | string) => {
  if (state === 'completed') return '已完成'
  if (state === 'generating') return '进行中'
  if (state === 'provider-not-ready') return 'Provider 未就绪'
  if (state === 'hatch-pet-not-ready') return '生成前置检查失败'
  if (state === 'cancelled') return '已取消'
  if (state === 'review-required') return '需要复查'
  if (state === 'preview-ready') return '预览就绪'
  if (state === 'import-failed') return '导入失败'
  if (state === 'missing-input') return '缺少输入'
  return String(state || '未知状态')
}

export function useCreatorPane(active: boolean) {
  const [loading, setLoading] = useState(false)
  const [creatorState, setCreatorState] = useState<CreatorStateViewState>(defaultCreatorState)
  const [mode, setMode] = useState<CreatorPaneMode>('new-character')
  const [newCharacterDraft, setNewCharacterDraft] = useState<NewCharacterDraft>(createEmptyNewCharacterDraft())
  const [existingActionDraft, setExistingActionDraft] = useState<ExistingActionDraft>(createEmptyExistingActionDraft())
  const [status, setStatus] = useState('')
  const [running, setRunning] = useState(false)
  const [previewing, setPreviewing] = useState(false)
  const [openingDashboard, setOpeningDashboard] = useState(false)
  const [result, setResult] = useState<CreatorWorkflowResult | null>(null)
  const [creatorJobRequest, setCreatorJobRequest] = useState<{ jobId: string; kind: 'workflow' | 'export'; runId: string } | null>(null)
  const { job: creatorJob } = useJob(creatorJobRequest?.jobId || null)
  const [copiedPromptKey, setCopiedPromptKey] = useState('')
  const previewCacheRef = useRef(new Map<string, string>())
  const pickingReferenceRef = useRef(false)
  const hasLoadedRef = useRef(false)

  const refreshCreatorState = async () => {
    const nextState = cloneCreatorState(await creatorApi.getState())
    setCreatorState(nextState)
    const restored = nextState.lastRun
    if (restored?.runId && restored.mode === 'full-pet' && typeof restored.state === 'string') {
      setResult(current => current || {
        ...createInFlightResult('new-character'), state: restored.state, code: 'restored_character',
        message: restored.message || '可以继续添加或替换单个动作', run: restored,
        diagnostics: restored.diagnostics || null
      })
    }
    return nextState
  }

  useEffect(() => {
    if (!active && hasLoadedRef.current) return undefined
    if (!active) return undefined
    let mounted = true
    setLoading(true)
    refreshCreatorState().catch((error) => {
      if (mounted) setStatus(messageFromError(error, '创建面板加载失败'))
    }).then(() => {
      if (mounted) hasLoadedRef.current = true
    }).finally(() => {
      if (mounted) setLoading(false)
    })
    return () => { mounted = false }
  }, [active])

  useEffect(() => {
    if (!active || !running || creatorJobRequest?.kind !== 'workflow') return undefined
    const { jobId } = creatorJobRequest
    let runId = creatorJobRequest.runId
    let canceled = false
    let polling = false
    const tick = async () => {
      if (polling) return
      polling = true
      try {
        const nextState = await creatorApi.getState()
        if (canceled) return
        const lastRun = creatorProgressRun(nextState, jobId, runId)
        if (!lastRun) return
        runId = lastRun.runId || runId
        setCreatorState(cloneCreatorState({ ...nextState, lastRun }))
        if (lastRun.message) setStatus(lastRun.message)
        setResult((current) => {
          if (!current || current.state !== 'generating') return current
          return {
            ...current,
            message: lastRun.message || current.message,
            run: {
              ...(current.run || lastRun),
              ...lastRun,
              state: 'generating'
            },
            diagnostics: lastRun.diagnostics || current.diagnostics || null
          }
        })
      } catch {
        // The submitted Job still reports progress and completion.
      } finally {
        polling = false
      }
    }
    void tick()
    const timer = window.setInterval(() => { void tick() }, 2000)
    return () => {
      canceled = true
      window.clearInterval(timer)
    }
  }, [active, running, creatorJobRequest])

  const syncAfterWorkflow = async (nextResult: CreatorWorkflowResult) => {
    previewCacheRef.current.clear()
    setResult((current) => {
      const cancelledRetry = nextResult.state === 'cancelled' &&
        nextResult.code === 'native_execution_revoked' &&
        nextResult.run?.commandId === 'retry-action'
      if (cancelledRetry && current?.run?.mode === 'full-pet' &&
        current.run.runId && current.run.runId === nextResult.run?.runId &&
        ['review-required', 'preview-ready', 'completed', 'import-failed'].includes(current.state)) {
        const progress = nextResult.diagnostics?.progress
        if (progress) {
          const repaired = new Set([
            ...(nextResult.availableActionIds || progress.availableActionIds || []),
            ...(progress.actions || []).filter((action) => action.status === 'passed' || action.status === 'mirrored')
              .map((action) => action.actionId)
          ])
          const failedActionIds = [...new Set([
            ...(nextResult.failedActionIds || progress.failedActionIds || []),
            ...(current.failedActionIds || []),
            ...(current.diagnostics?.progress?.failedActionIds || []),
            ...(current.basicActions?.omittedActionIds || []),
            ...(current.basicActions?.missingRequiredOfficialActionIds || [])
          ])].filter((actionId) => !repaired.has(actionId))
          return {
            ...nextResult,
            state: current.state,
            activePet: current.activePet,
            importedAction: current.importedAction,
            clickAction: current.clickAction,
            clickActionChange: current.clickActionChange,
            failedActionIds
          }
        }
        return { ...current, message: nextResult.message }
      }
      return nextResult
    })
    setStatus(nextResult.message || '')
    setCreatorState((current) => cloneCreatorState({
      ...current,
      lastRun: nextResult.run || current.lastRun
    }))
    try {
      await refreshCreatorState()
    } catch (error) {
      setStatus(nextResult.message || messageFromError(error, '创建状态刷新失败'))
    }
  }

  const resolveCreatorJobResult = (resolution: CreatorJobResolution, kind: 'workflow' | 'export') => {
    if (resolution.kind === 'pending') return false
    setCreatorJobRequest(null)
    if (resolution.kind === 'failed') {
      setRunning(false)
      setStatus(resolution.message)
      return true
    }
    if (kind === 'export') {
      setRunning(false)
      const exported = resolution.result
      if ('byteSize' in exported) {
        setStatus(exported.ok
          ? `资产恢复包已验证：${exported.relativePath}（${exported.byteSize} bytes）`
          : (exported.message || '资产恢复包不可用'))
      } else setStatus('资产恢复包返回结果不完整')
      return true
    }
    if ('state' in resolution.result) {
      void syncAfterWorkflow(resolution.result).finally(() => setRunning(false))
    } else {
      setRunning(false)
      setStatus('Creator workflow 返回结果不完整')
    }
    return true
  }

  useEffect(() => {
    if (!creatorJobRequest || !creatorJob || creatorJob.jobId !== creatorJobRequest.jobId) return
    const resolution = resolveCreatorJob(creatorJob)
    if (resolution.kind === 'pending') {
      setStatus(creatorJob.progress?.message || (creatorJobRequest.kind === 'export' ? '正在验证资产恢复包…' : '生成任务进行中…'))
      return
    }
    resolveCreatorJobResult(resolution, creatorJobRequest.kind)
  }, [creatorJob, creatorJobRequest])

  const submitCreatorJob = async (
    start: { jobId: string } | { result: CreatorWorkflowResult | CreatorExportRecoveryBundleResult },
    kind: 'workflow' | 'export',
    runId = ''
  ) => {
    if ('jobId' in start) {
      setCreatorJobRequest({ jobId: start.jobId, kind, runId })
      setStatus(kind === 'export' ? '资产恢复包任务已提交' : 'Creator 生成任务已提交')
      return
    }
    if (kind === 'workflow' && 'state' in start.result) {
      await syncAfterWorkflow(start.result)
    } else if (kind === 'export' && 'byteSize' in start.result) {
      setStatus(start.result.ok
        ? `资产恢复包已验证：${start.result.relativePath}（${start.result.byteSize} bytes）`
        : (start.result.message || '资产恢复包不可用'))
    }
    setRunning(false)
  }

  const onGenerateNewCharacter = async () => {
    if (running) return
    setRunning(true)
    setStatus('')
    setResult(createInFlightResult('new-character'))
    try {
      const requestPayload: CreatorGenerateNewCharacterMultiModeRequest = {
        characterName: newCharacterDraft.characterName,
        stylePrompt: newCharacterDraft.stylePrompt,
        referenceImageToken: newCharacterDraft.referenceImageToken,
        ...(newCharacterDraft.creationMode !== 'video-sprite'
          ? { creationMode: newCharacterDraft.creationMode }
          : {}),
        ...(newCharacterDraft.creationMode === 'live2d-rig' || newCharacterDraft.creationMode === 'skeleton-spine'
          ? { decomposeBackend: newCharacterDraft.decomposeBackend }
          : {})
      }
      const nextResult = await creatorApi.generateNewCharacter(requestPayload)
      await submitCreatorJob(nextResult, 'workflow')
    } catch (error) {
      setResult(null)
      setStatus(messageFromError(error, '角色生成失败'))
      setRunning(false)
    }
  }

  const onGenerateExistingAction = async () => {
    if (running) return
    setRunning(true)
    setStatus('')
    setResult(createInFlightResult('existing-character'))
    try {
      const nextResult = await creatorApi.generateExistingAction({
        actionName: existingActionDraft.actionName,
        motionPrompt: existingActionDraft.motionPrompt,
        actionContract: existingActionDraft.actionContract,
        referenceImageToken: existingActionDraft.referenceImageToken || undefined
      })
      await submitCreatorJob(nextResult, 'workflow')
    } catch (error) {
      setResult(null)
      setStatus(messageFromError(error, '动作生成失败'))
      setRunning(false)
    }
  }

  const onOpenCreatorStudioDetails = async () => {
    const dashboard = creatorState.dashboard
    const runId = result?.run?.runId || creatorState.lastRun?.runId || ''
    if (!dashboard.available) {
      setStatus(dashboard.reason || 'Creator Studio 不可用')
      return
    }
    setOpeningDashboard(true)
    try {
      const readiness = await ensureCreatorStudioServiceReady({
        api: pluginServiceApi,
        pluginId: dashboard.pluginId,
        serviceId: 'studio',
        serviceStatus: dashboard.serviceStatus,
        onProgress: setStatus,
        onRuntime: (runtime) => setCreatorState((current) => ({
          ...current,
          dashboard: {
            ...current.dashboard,
            serviceStatus: runtime.status,
            reason: runtime.status === 'running' ? '' : current.dashboard.reason
          }
        }))
      })
      await api.openPluginDashboard(
        dashboard.pluginId,
        dashboard.dashboardId,
        runId ? { query: { runId } } : undefined
      )
      setStatus(readiness.started
        ? (runId ? `Creator Studio Service 已启动，已打开详情 · run ${runId}` : 'Creator Studio Service 已启动，已打开详情')
        : (runId ? `已打开 Creator Studio · run ${runId}` : '已打开 Creator Studio'))
    } catch (error) {
      setStatus(messageFromError(error, 'Creator Studio 打开失败'))
    } finally {
      setOpeningDashboard(false)
    }
  }

  const onPreviewResult = async () => {
    if (previewing) return
    if (!result) {
      setStatus('还没有可预览的生成结果')
      return
    }
    if (!(result.state === 'completed' || result.importedAction || result.activePet)) {
      const phase = result.diagnostics?.progress?.phaseLabel || formatWorkflowStateFallback(result.state)
      setStatus(`当前状态不可预览（${phase}）。预览仅支持已导入动作，请先导入可用动作。`)
      return
    }
    const actionId = resolvePreviewActionId(result)
    if (!actionId) {
      setStatus('当前结果没有可预览的动作。预览只播放已导入动作，请先完成导入。')
      return
    }
    setPreviewing(true)
    try {
      await api.playPetAction(actionId)
      setStatus(`已预览动作 ${actionId}`)
    } catch (error) {
      setStatus(messageFromError(error, '动作预览失败'))
    } finally {
      setPreviewing(false)
    }
  }

  const onRestoreClickAction = async () => {
    const previousActionId = String(result?.clickActionChange?.previousActionId || '').trim()
    if (!previousActionId || previewing) return
    setPreviewing(true)
    try {
      await api.saveActionsConfig({ clickAction: previousActionId })
      setResult((current) => current
        ? {
            ...current,
            clickAction: previousActionId,
            clickActionChange: current.clickActionChange
              ? {
                  ...current.clickActionChange,
                  currentActionId: previousActionId,
                  canRestore: false
                }
              : null
          }
        : current)
      await refreshCreatorState()
      setStatus(`已恢复 clickAction 为 ${previousActionId}`)
    } catch (error) {
      setStatus(messageFromError(error, 'clickAction 恢复失败'))
    } finally {
      setPreviewing(false)
    }
  }

  const onRetryFullPetAction = async (actionId: string, retainedCandidateId?: string) => {
    const runId = String(result?.run?.runId || creatorState.lastRun?.runId || '').trim()
    if (!runId || !actionId || running) return
    setRunning(true)
    setStatus('')
    try {
      const nextResult = await creatorApi.retryAction({ runId, actionId, ...(retainedCandidateId ? { retainedCandidateId } : {}) })
      await submitCreatorJob(nextResult, 'workflow', runId)
    } catch (error) {
      setStatus(messageFromError(error, `动作 ${actionId} 修复失败`))
      setRunning(false)
    }
  }

  const onRetryFullPetIdentity = async () => {
    const runId = String(result?.run?.runId || creatorState.lastRun?.runId || '').trim()
    if (!runId || running) return
    setRunning(true)
    setStatus('')
    try {
      const nextResult = await creatorApi.retryIdentity({ runId })
      await submitCreatorJob(nextResult, 'workflow', runId)
    } catch (error) {
      setStatus(messageFromError(error, 'Canonical identity 修复失败'))
      setRunning(false)
    }
  }

  const onAcceptCreatorIdentity = async (
    candidateId: string,
    sha256: string,
    options: { qualityOverride: boolean; acknowledgedWarningCodes: string[] }
  ) => {
    const runId = String(result?.run?.runId || creatorState.lastRun?.runId || '').trim()
    if (!runId || !candidateId || !sha256 || running) return
    setRunning(true)
    setStatus(`正在接受身份候选 ${candidateId}，随后会先生成并检查 idle…`)
    try {
      const nextResult = await creatorApi.acceptIdentity({ runId, candidateId, sha256, ...options })
      await submitCreatorJob(nextResult, 'workflow', runId)
    } catch (error) {
      setStatus(messageFromError(error, `身份候选 ${candidateId} 接受失败`))
      setRunning(false)
    }
  }

  const onAcceptCreatorActionCandidate = async (
    actionId: string,
    candidateId: string,
    sha256: string,
    options: { qualityOverride: boolean; acknowledgedWarningCodes: string[] }
  ) => {
    const runId = String(result?.run?.runId || creatorState.lastRun?.runId || '').trim()
    if (!runId || !actionId || !candidateId || !sha256 || running) return
    setRunning(true)
    setStatus(`正在复用 ${actionId} 的已有候选 ${candidateId}；不会产生新的图片请求…`)
    try {
      const nextResult = await creatorApi.acceptActionCandidate({ runId, actionId, candidateId, sha256, ...options })
      await submitCreatorJob(nextResult, 'workflow', runId)
    } catch (error) {
      setStatus(messageFromError(error, `动作候选 ${candidateId} 采用失败`))
      setRunning(false)
    }
  }

  const onExportCreatorRecoveryBundle = async () => {
    const runId = String(result?.run?.runId || creatorState.lastRun?.runId || '').trim()
    if (!runId || running) return
    setRunning(true)
    setStatus('正在验证资产恢复包…')
    try {
      const exported = await creatorApi.exportRecoveryBundle({ runId })
      await submitCreatorJob(exported, 'export', runId)
    } catch (error) {
      setStatus(messageFromError(error, '资产恢复包导出失败'))
      setRunning(false)
    }
  }

  const onImportAvailableActions = async () => {
    const runId = String(result?.run?.runId || creatorState.lastRun?.runId || '').trim()
    if (!runId || running) return
    setRunning(true)
    setStatus('正在导入可用动作…')
    try {
      const nextResult = await creatorApi.importAvailableActions({ runId, activate: true })
      await submitCreatorJob(nextResult, 'workflow', runId)
    } catch (error) {
      setStatus(messageFromError(error, '可用动作导入失败'))
      setRunning(false)
    }
  }

  const onCopyText = async (value: string, label = '内容', key = '') => {
    const textValue = String(value || '')
    if (!textValue) {
      setStatus(`${label}为空，无法复制`)
      return
    }
    try {
      if (navigator?.clipboard?.writeText) {
        await navigator.clipboard.writeText(textValue)
      } else {
        const area = document.createElement('textarea')
        area.value = textValue
        area.setAttribute('readonly', 'true')
        area.style.position = 'fixed'
        area.style.opacity = '0'
        document.body.appendChild(area)
        area.select()
        document.execCommand('copy')
        document.body.removeChild(area)
      }
      setStatus(`已复制${label}`)
      if (key) setCopiedPromptKey(key)
      else setCopiedPromptKey(label)
    } catch (error) {
      setStatus(messageFromError(error, `复制${label}失败`))
    }
  }

  const onLoadAssetPreview = async (relativePath: string) => {
    const safePath = String(relativePath || '').trim()
    if (!safePath) {
      setStatus('资源路径为空，无法加载预览')
      return ''
    }
    const runId = String(result?.run?.runId || creatorState.lastRun?.runId || '').trim()
    if (!runId) {
      setStatus('当前没有 run，无法加载资源预览')
      return ''
    }
    const cacheKey = `${runId}:${safePath}`
    const cached = previewCacheRef.current.get(cacheKey)
    if (cached) return cached
    try {
      const preview = await creatorApi.getAssetPreview({ runId, relativePath: safePath })
      if (!preview?.ok || !preview.previewDataUrl) {
        setStatus(preview?.message || '资源预览加载失败')
        return ''
      }
      previewCacheRef.current.set(cacheKey, preview.previewDataUrl)
      return preview.previewDataUrl
    } catch (error) {
      setStatus(messageFromError(error, '资源预览加载失败'))
      return ''
    }
  }

  const hasStoredEditableReference = Boolean(creatorState.editableReference)
  const creatorStudioPluginReady = creatorState.dashboard.available
  const creatorStudioReady = creatorState.dashboard.available && creatorState.dashboard.serviceStatus === 'running'
  const creatorStudioMessage = creatorState.dashboard.reason || (
    creatorStudioPluginReady ? '' : '请先启用 Creator Studio 插件。'
  )
  const providerBlocker = creatorState.provider.code === 'health_check_timeout'
    ? '图片 Provider 检查超时，请稍后重试'
    : '图片 Provider 未就绪'
  const hatchPetBlocker = creatorState.hatchPetAgent.message
    ? `${creatorState.hatchPetAgent.message}（请到 AI -> Hatch Pet Agent 检查并保存配置）`
    : 'Hatch Pet Agent 未就绪（请到 AI -> Hatch Pet Agent 检查并保存配置）'
  const isRigCreationMode =
    newCharacterDraft.creationMode === 'live2d-rig' ||
    newCharacterDraft.creationMode === 'skeleton-spine'
  const isOfflineRigBackend =
    isRigCreationMode &&
    ['fixture', 'psd-import', 'see-through-http'].includes(newCharacterDraft.decomposeBackend)
  const isFixtureRigBackend =
    isRigCreationMode && newCharacterDraft.decomposeBackend === 'fixture'
  const newCharacterBlockers = [
    ...(!isOfflineRigBackend && !creatorState.provider.ready ? [providerBlocker] : []),
    ...(!isOfflineRigBackend && !creatorState.hatchPetAgent.ok ? [hatchPetBlocker] : []),
    ...(!creatorStudioPluginReady ? ['Creator Studio 插件未就绪'] : []),
    ...(newCharacterDraft.characterName.trim().length === 0 ? ['填写角色名称'] : []),
    ...(!isFixtureRigBackend && newCharacterDraft.referenceImageToken.trim().length === 0 ? ['选择参考图'] : []),
    ...(running ? ['当前已有生成任务进行中'] : [])
  ]
  const existingActionBlockers = [
    ...(!creatorState.provider.ready ? [providerBlocker] : []),
    ...(!creatorStudioPluginReady ? ['Creator Studio 插件未就绪'] : []),
    ...(existingActionDraft.actionName.trim().length === 0 ? ['填写动作名称'] : []),
    ...(existingActionDraft.motionPrompt.trim().length === 0 ? ['填写动作描述'] : []),
    ...(!existingActionDraft.referenceImageToken.trim() && !hasStoredEditableReference
      ? ['选择参考图或绑定已有角色参考图']
      : []),
    ...(running ? ['当前已有生成任务进行中'] : [])
  ]
  const canGenerateNewCharacter = newCharacterBlockers.length === 0
  const canGenerateExistingAction = existingActionBlockers.length === 0

  const selectReference = async (applyDraft: (draft: SelectedReferenceDraft) => void, errorFallback: string) => {
    if (pickingReferenceRef.current || running) return
    pickingReferenceRef.current = true
    try {
      const picked = await creatorApi.pickReferenceImage()
      if (picked.canceled) return
      applyDraft({
        referenceImageToken: String(picked.referenceToken || '').trim(),
        referenceFileName: String(picked.fileName || '').trim() || 'reference-image'
      })
      setStatus('')
    } catch (error) {
      setStatus(messageFromError(error, errorFallback))
    } finally {
      pickingReferenceRef.current = false
    }
  }

  const paneProps = {
    creatorState,
    mode,
    newCharacterDraft,
    existingActionDraft,
    status,
    running,
    previewing,
    openingDashboard,
    result,
    creatorStudioReady,
    creatorStudioMessage,
    newCharacterBlockers,
    existingActionBlockers,
    canGenerateNewCharacter,
    canGenerateExistingAction,
    onChangeMode: setMode,
    onChangeNewCharacterDraft: (partial: Partial<NewCharacterDraft>) => {
      setNewCharacterDraft((current) => ({ ...current, ...partial }))
    },
    onChangeExistingActionDraft: (partial: Partial<ExistingActionDraft>) => {
      setExistingActionDraft((current) => ({ ...current, ...partial }))
    },
    onSelectNewCharacterReference: () => selectReference(
      (draft) => setNewCharacterDraft((current) => ({ ...current, ...draft })),
      '参考图片选择失败'
    ),
    onSelectExistingActionReference: () => selectReference(
      (draft) => setExistingActionDraft((current) => ({ ...current, ...draft })),
      '参考图片选择失败'
    ),
    onClearExistingActionReference: () => {
      setExistingActionDraft((current) => ({
        ...current,
        referenceImageToken: '',
        referenceFileName: ''
      }))
      setStatus('')
    },
    onGenerateNewCharacter,
    onGenerateExistingAction,
    onPreviewResult,
    onRestoreClickAction,
    onRetryFullPetAction,
    onRetryFullPetIdentity,
    onAcceptCreatorIdentity,
    onAcceptCreatorActionCandidate,
    onExportCreatorRecoveryBundle,
    onImportAvailableActions,
    onOpenCreatorStudioDetails,
    onCopyText,
    onLoadAssetPreview,
    copiedPromptKey
  } satisfies CreatorPaneProps

  return {
    loading,
    paneProps
  }
}
