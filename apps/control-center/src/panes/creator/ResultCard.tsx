import { useEffect, useState } from 'react'
import type { CreatorWorkflowResult } from '@openpet/shared/src/openpet-contracts.ts'
import type { CreatorRigQaGateViewState, CreatorRigQaViewState } from '../../features/creator/api.ts'
import { ActionMatrix, AssetReviewBench } from './AssetReviewBench.tsx'
import {
  ActionCandidateReview,
  type CandidateAcceptanceOptions,
  IdentityReviewPanel,
  PackageQualityReview,
  RunningMirrorRecoveryButton,
  WorkflowProgressPanel,
  canRecoverRunningMirror
} from './WorkflowReviewPanels.tsx'

const CHARACTER_ACTIONS = [
  ['idle', '默认待机'], ['waving', '挥手'], ['jumping', '跳跃'], ['running-right', '左右奔跑'],
  ['failed', '失落'], ['waiting', '等待'], ['running', '工作'], ['review', '检查']
] as const

export const formatWorkflowState = (state: CreatorWorkflowResult['state']) => {
  if (state === 'completed') return '已完成'
  if (state === 'generating') return '进行中'
  if (state === 'awaiting-identity-review') return '等待身份确认'
  if (state === 'recovery-required') return '需要资产恢复'
  if (state === 'provider-not-ready') return 'Provider 未就绪'
  if (state === 'hatch-pet-not-ready') return '生成前置检查失败'
  if (state === 'cancelled') return '已取消'
  if (state === 'review-required') return '需要复查'
  if (state === 'preview-ready') return '预览就绪'
  if (state === 'import-failed') return '导入失败'
  return '缺少输入'
}

const createUniqueActionIds = (values: string[]) => {
  const seen = new Set<string>()
  const items: string[] = []
  for (const value of values) {
    const item = String(value || '').trim()
    if (!item || seen.has(item)) continue
    seen.add(item)
    items.push(item)
  }
  return items
}

export const formatTimestamp = (value: string) => {
  const timestamp = Date.parse(value)
  return Number.isNaN(timestamp) ? value : new Date(timestamp).toLocaleString()
}

const formatAttemptStatus = (value: string) => {
  if (value === 'completed') return 'completed'
  if (value === 'failed') return 'failed'
  if (value === 'attempted') return 'attempted'
  return 'unavailable'
}

const RIG_QA_CANONICAL_GATES = [
  'schema-valid',
  'mesh-integrity',
  'alpha-coverage',
  'motion-distinctness',
  'physics-stability',
  'ik-validity',
  'hit-areas-valid'
] as const

const normalizeRigQaGates = (gates: CreatorRigQaGateViewState[] = []) => {
  const byId = new Map<string, CreatorRigQaGateViewState>()
  for (const gate of gates) {
    if (gate && gate.id) byId.set(gate.id, gate)
  }
  const ordered: CreatorRigQaGateViewState[] = []
  for (const id of RIG_QA_CANONICAL_GATES) {
    ordered.push(byId.get(id) || { id, ok: undefined, detail: '' })
    byId.delete(id)
  }
  for (const extra of byId.values()) ordered.push(extra)
  return ordered
}

const RigQaReviewPanel = ({
  rigQa,
  runId = '',
  onLoadAssetPreview
}: {
  rigQa: CreatorRigQaViewState
  runId?: string
  onLoadAssetPreview?: (relativePath: string) => Promise<string>
}) => {
  const fallbackSheetPath = runId ? `runs/${runId}/qa/contact-sheet.png` : 'qa/contact-sheet.png'
  const contactSheetPath = String(rigQa.contactSheetRelativePath || rigQa.contactSheetPath || fallbackSheetPath).trim()
  const [contactSheetUrl, setContactSheetUrl] = useState('')
  const [loadingPreview, setLoadingPreview] = useState(false)
  const [previewError, setPreviewError] = useState('')
  const gates = normalizeRigQaGates(Array.isArray(rigQa.gates) ? rigQa.gates : [])
  const passedCount = gates.filter((gate) => (gate.ok ?? gate.passed) === true).length
  const overallOk = typeof rigQa.ok === 'boolean'
    ? rigQa.ok
    : gates.every((gate) => (gate.ok ?? gate.passed) === true)

  const loadContactSheet = async () => {
    if (!contactSheetPath || !onLoadAssetPreview || loadingPreview) return
    setLoadingPreview(true)
    setPreviewError('')
    try {
      const next = await onLoadAssetPreview(contactSheetPath)
      if (next) setContactSheetUrl(next)
      else setPreviewError('Contact sheet 暂不可预览')
    } catch {
      setPreviewError('Contact sheet 加载失败')
    } finally {
      setLoadingPreview(false)
    }
  }

  useEffect(() => {
    let canceled = false
    setContactSheetUrl('')
    setPreviewError('')
    if (!contactSheetPath || !onLoadAssetPreview) return undefined
    setLoadingPreview(true)
    void onLoadAssetPreview(contactSheetPath).then((next) => {
      if (canceled) return
      if (next) setContactSheetUrl(next)
      else setPreviewError('Contact sheet 暂不可预览')
    }).catch(() => {
      if (!canceled) setPreviewError('Contact sheet 加载失败')
    }).finally(() => {
      if (!canceled) setLoadingPreview(false)
    })
    return () => { canceled = true }
  }, [contactSheetPath, onLoadAssetPreview])

  return (
    <div className={`creator-rig-qa-panel ${overallOk ? 'ok' : 'error'}`} data-testid="creator-rig-qa-panel">
      <div className="creator-rig-qa-header">
        <div>
          <strong>Rig QA 质量门审查</strong>
          <span>{passedCount}/{gates.length} 项自动门禁通过</span>
        </div>
        <span className={`badge ${overallOk ? 'badge-success' : 'badge-danger'}`} data-testid="creator-rig-qa-overall">
          {overallOk ? 'QA 通过' : 'QA 未通过'}
        </span>
      </div>
      <div className="creator-result-grid">
        <span><strong>renderMode</strong> {rigQa.renderMode || '-'}</span>
        <span><strong>rigType</strong> {rigQa.rigType || '-'}</span>
        {rigQa.metrics && typeof rigQa.metrics.partsCount === 'number' ? (
          <span><strong>parts</strong> {rigQa.metrics.partsCount}</span>
        ) : null}
        {rigQa.metrics && typeof rigQa.metrics.bonesCount === 'number' ? (
          <span><strong>bones</strong> {rigQa.metrics.bonesCount}</span>
        ) : null}
      </div>
      <div className="creator-rig-qa-gates" data-testid="creator-rig-qa-gates">
        {gates.map((gate) => {
          const gatePassed = gate.ok ?? gate.passed
          const badgeClass = gatePassed === true
            ? 'badge-success'
            : gatePassed === false
              ? 'badge-danger'
              : 'badge-neutral'
          const statusLabel = gatePassed === true ? '通过' : gatePassed === false ? '失败' : '待检'
          return (
            <div
              key={gate.id}
              className={`creator-rig-qa-gate ${gatePassed === true ? 'ok' : gatePassed === false ? 'error' : ''}`.trim()}
              data-testid={`creator-rig-qa-gate-${gate.id}`}
            >
              <div className="creator-rig-qa-gate-head">
                <code>{gate.id}</code>
                <span className={`badge ${badgeClass}`}>{statusLabel}</span>
              </div>
              {gate.detail ? <small>{gate.detail}</small> : null}
            </div>
          )
        })}
      </div>
      {contactSheetPath ? (
        <div className="creator-rig-qa-sheet">
          <div className="creator-rig-qa-sheet-head">
            <strong>3×2 QA Contact Sheet</strong>
            <code>{contactSheetPath}</code>
          </div>
          {contactSheetUrl ? (
            <img
              className="creator-rig-qa-sheet-img"
              data-testid="creator-rig-qa-contact-sheet"
              src={contactSheetUrl}
              alt="3x2 Rig QA Contact Sheet"
            />
          ) : (
            <button
              type="button"
              className="ghost"
              disabled={loadingPreview || !onLoadAssetPreview}
              data-testid="creator-load-preview-rig-qa-sheet"
              onClick={() => { void loadContactSheet() }}
            >
              {loadingPreview ? '加载 3×2 Contact Sheet 中…' : (previewError || '加载 3×2 QA Contact Sheet')}
            </button>
          )}
        </div>
      ) : null}
    </div>
  )
}

export const ResultCard = ({
  result,
  running,
  previewing,
  dashboardAvailable,
  dashboardReady,
  openingDashboard,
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
}: {
  result: CreatorWorkflowResult
  running: boolean
  previewing: boolean
  dashboardAvailable: boolean
  dashboardReady: boolean
  openingDashboard: boolean
  onPreviewResult: () => void | Promise<void>
  onRestoreClickAction: () => void | Promise<void>
  onRetryFullPetAction: (actionId: string, retainedCandidateId?: string) => void | Promise<void>
  onRetryFullPetIdentity: () => void | Promise<void>
  onAcceptCreatorIdentity: (candidateId: string, sha256: string, options: CandidateAcceptanceOptions) => void | Promise<void>
  onAcceptCreatorActionCandidate: (actionId: string, candidateId: string, sha256: string, options: CandidateAcceptanceOptions) => void | Promise<void>
  onExportCreatorRecoveryBundle: () => void | Promise<void>
  onImportAvailableActions: () => void | Promise<void>
  onOpenCreatorStudioDetails: () => void | Promise<void>
  onCopyText?: (text: string, label?: string, key?: string) => void | Promise<void>
  onLoadAssetPreview?: (relativePath: string) => Promise<string>
  copiedPromptKey?: string
}) => {
  const tone = ['completed', 'review-required'].includes(result.state)
    ? 'ok'
    : result.state === 'preview-ready' || result.state === 'generating' || result.state === 'awaiting-identity-review'
      ? ''
      : 'error'
  const progress = result.diagnostics?.progress || null
  const rigQa = (progress as { rigQa?: CreatorRigQaViewState } | null)?.rigQa || null
  const showAdvanced = dashboardAvailable && Boolean(result.run?.runId)
  const diagnostics = result.diagnostics || null
  const hatchPetAgent = diagnostics?.hatchPetAgent || null
  const clickActionChange = result.clickActionChange || null
  const basicActions = result.basicActions || null
  const conditioning = diagnostics?.conditioning || null
  const conditioningReferences = conditioning?.referenceFileNames?.length
    ? conditioning.referenceFileNames.join(', ')
    : 'none'
  const progressActions = progress?.actions || []
  const actionAssets = result.actionAssets || progress?.actionAssets || []
  const processAssets = result.processAssets || progress?.processAssets || []
  const availableActionIds = result.availableActionIds?.length
    ? result.availableActionIds
    : (progress?.availableActionIds || basicActions?.availableActionIds || [])
  const failedActionIds = result.failedActionIds?.length
    ? result.failedActionIds
    : (progress?.failedActionIds || progressActions.filter((action) => action.status === 'failed').map((action) => action.actionId))
  const canRepairFullPet = result.run?.mode === 'full-pet' &&
    ['review-required', 'preview-ready', 'completed', 'import-failed'].includes(String(result.state))
  const canRecoverRunningLeft = canRecoverRunningMirror(result.run, diagnostics)
  const repairableActionIds = canRepairFullPet
    ? createUniqueActionIds([
      ...failedActionIds,
      ...(basicActions?.missingRequiredOfficialActionIds || []),
      ...progressActions.filter((action) => action.status === 'failed').map((action) => action.actionId)
    ]).filter((actionId) => actionId !== 'running-left' && !(canRecoverRunningLeft && actionId === 'running-right'))
    : []
  const canImportAvailable = result.run?.mode === 'full-pet' &&
    availableActionIds.length > 0 &&
    ['review-required', 'preview-ready', 'import-failed'].includes(String(result.state))
  const canManageActions = canRepairFullPet && (availableActionIds.includes('idle') || progress?.qualityFirst?.actionResults?.idle?.ok === true)
  const previewActionId = String(
    result.clickAction ||
    result.importedAction?.actionId ||
    result.activePet?.clickAction ||
    result.activePet?.defaultAction ||
    ''
  ).trim()
  const canPreview = Boolean(previewActionId) && (
    result.state === 'completed' ||
    Boolean(result.importedAction) ||
    Boolean(result.activePet)
  )

  return (
    <div className={`provider-feedback ${tone}`.trim()} data-testid="creator-result">
      <strong>{formatWorkflowState(result.state)}</strong>
      <span>{result.message}</span>
      {progress?.phaseLabel ? (
        <span data-testid="creator-result-phase">阶段：{progress.phaseLabel}</span>
      ) : null}
      {progress ? <WorkflowProgressPanel progress={progress} /> : null}
      {rigQa ? <RigQaReviewPanel rigQa={rigQa} runId={result.run?.runId || ''} onLoadAssetPreview={onLoadAssetPreview} /> : null}
      {result.run?.mode === 'full-pet' && progress?.runStatus === 'failed' && !progress.qualityFirst ? (
        <div className="creator-recovery-panel error" data-testid="creator-planning-failed">
          <strong>主形象规划未完成</strong>
          <span>{progress.failureReason || '规划模型请求失败；参考图和任务已保留，可以重试规划并继续生成。'}</span>
          <button
            type="button"
            className="primary"
            disabled={running}
            onClick={onRetryFullPetIdentity}
            data-testid="creator-retry-planning"
          >
            重试规划并生成主形象
          </button>
        </div>
      ) : null}
      {progress?.qualityFirst?.identityReview?.candidates.length ? (
        <IdentityReviewPanel
          progress={progress}
          running={running}
          onAcceptCreatorIdentity={onAcceptCreatorIdentity}
          onRetryFullPetIdentity={onRetryFullPetIdentity}
          onLoadAssetPreview={onLoadAssetPreview}
        />
      ) : null}
      {progress?.qualityFirst ? (
        <ActionCandidateReview
          progress={progress}
          running={running}
          onAcceptCreatorActionCandidate={onAcceptCreatorActionCandidate}
          onRetryFullPetAction={onRetryFullPetAction}
          onLoadAssetPreview={onLoadAssetPreview}
        />
      ) : null}
      {progress?.qualityFirst ? <PackageQualityReview progress={progress} /> : null}
      {progress?.qualityFirst?.phase === 'recovery-required' ? (
        <div className="creator-recovery-panel error" data-testid="creator-recovery-required">
          <strong>无法安全完成打包</strong>
          <span>本次所有付费资产都已保留。你可以导出资产恢复包检查坏资产，或重新生成身份候选后再试。</span>
          {progress.qualityFirst.recovery?.reason ? <span>失败原因：{progress.qualityFirst.recovery.reason}</span> : null}
          <button
            type="button"
            className="primary"
            disabled={running || !progress.qualityFirst.recovery?.exportable}
            onClick={onExportCreatorRecoveryBundle}
            data-testid="creator-export-recovery"
          >
            验证并导出资产恢复包
          </button>
          <button
            type="button"
            className="ghost"
            disabled={running}
            onClick={onRetryFullPetIdentity}
            data-testid="creator-retry-identity-from-recovery"
          >
            重新生成身份候选
          </button>
        </div>
      ) : null}
      {progressActions.length ? (
        <ActionMatrix
          actions={progressActions}
          running={running}
          canRepair={canRepairFullPet}
          onRetryFullPetAction={onRetryFullPetAction}
        />
      ) : null}
      {progress?.qualityFirst?.lastActionAttempt?.retainedPrevious && progress.qualityFirst.lastActionAttempt.ok === false ? (
        <span className="creator-result-cta" data-testid="creator-action-replacement-failed">
          {`动作 ${progress.qualityFirst.lastActionAttempt.actionId} 本次替换未完成，原动作仍已保留。`}
        </span>
      ) : null}
      {(progressActions.length || actionAssets.length || processAssets.length) ? (
        <AssetReviewBench
          actions={progressActions}
          actionAssets={actionAssets}
          onCopyText={onCopyText}
          onRetryFullPetAction={onRetryFullPetAction}
          running={running}
          canRepair={canRepairFullPet}
          processAssets={processAssets}
          onLoadAssetPreview={onLoadAssetPreview}
          copiedPromptKey={copiedPromptKey}
        />
      ) : null}
      {result.importNotes ? (
        <span data-testid="creator-import-notes"><strong>导入说明</strong> {result.importNotes}</span>
      ) : null}
      {result.degradedActionIds?.length ? (
        <span data-testid="creator-degraded-actions">
          <strong>降级占位动作</strong> {result.degradedActionIds.join(', ')}；当前可运行但不是通过质量门的真实动作，请重新生成。
        </span>
      ) : null}
      {canImportAvailable || repairableActionIds.length || canRecoverRunningLeft ? (
        <div className="header-actions" data-testid="creator-main-ctas">
          {canImportAvailable ? (
            <button
              type="button"
              className="primary"
              disabled={running || previewing}
              onClick={onImportAvailableActions}
              data-testid="creator-import-available-actions"
            >
              {running ? '导入中' : `导入可用动作（${availableActionIds.length}）`}
            </button>
          ) : null}
          {repairableActionIds.length ? (
            <button
              type="button"
              className="ghost"
              disabled={running || previewing}
              onClick={() => onRetryFullPetAction(repairableActionIds[0])}
              data-testid="creator-retry-failed-actions"
            >
              一键重生成失败动作
            </button>
          ) : null}
          {canRecoverRunningLeft ? (
            <RunningMirrorRecoveryButton
              disabled={running || previewing}
              resumePackage={progress?.canResumeRunningLeftPackage}
              onRecover={() => onRetryFullPetAction('running-left')}
            />
          ) : null}
        </div>
      ) : null}
      {canManageActions && result.run?.runId ? (
        <div className="creator-action-manager" data-testid="creator-action-manager">
          <strong>角色动作</strong>
          <p>默认形象和 idle 完成后即可使用。其他动作按需生成；替换失败会保留原动作。完成后导入更新即可在桌宠中使用。</p>
          <div className="header-actions">
            {CHARACTER_ACTIONS.map(([actionId, label]) => {
              const available = availableActionIds.includes(actionId) || progress?.qualityFirst?.actionResults?.[actionId]?.ok === true
              return <button key={actionId} type="button" className="ghost" disabled={running || previewing}
                data-testid={`creator-manage-action-${actionId}`} onClick={() => onRetryFullPetAction(actionId)}>
                {available ? '替换' : '生成'} {label}
              </button>
            })}
          </div>
          <span>新动作沿用默认形象与体型，首尾衔接 idle；左右奔跑一起更新。</span>
        </div>
      ) : null}
      {result.state === 'completed' ? (
        <span className="creator-result-cta">
          {canPreview ? '可以立即预览，或直接点击桌宠验证动作。' : '生成已完成，但当前没有可播放的已导入动作；请先完成动作导入。'}
        </span>
      ) : null}
      {result.state === 'generating' ? (
        <span className="creator-result-cta">生成进行中，下方会同步阶段与动作成败。</span>
      ) : null}
      {result.state === 'hatch-pet-not-ready' ? (
        <span className="creator-result-cta" data-testid="creator-guide-hatch-pet-preflight">
          未创建生成任务，也未产生图片费用。请到 AI -&gt; Hatch Pet Agent 修复配置或 capability 检查后重试。
        </span>
      ) : null}
      {result.state === 'review-required' ? (
        <span className="creator-result-cta" data-testid="creator-guide-review">
          建议：先导入可用动作 → 审查坏资产（对照参考身份/失败帧）→ 一键重生成红项。桌宠预览仅在动作已导入后可用。
        </span>
      ) : null}
      {result.state === 'preview-ready' ? (
        <span className="creator-result-cta" data-testid="creator-guide-preview-ready">
          预览产物已生成。下一步：导入可用 → 审查红项坏在哪 → 重生成失败动作。预览按钮只播放已导入动作，不会静默。
        </span>
      ) : null}
      {result.reference ? (
        <div className="creator-result-grid">
          <span><strong>使用的参考图</strong> {result.reference.fileName || 'reference.png'}</span>
          <span><strong>Updated</strong> {formatTimestamp(result.reference.updatedAt || '')}</span>
        </div>
      ) : null}
      {result.activePet ? (
        <div className="creator-result-grid">
          <span><strong>当前角色</strong> {result.activePet.displayName || result.activePet.id}</span>
          <span><strong>默认动作</strong> {result.activePet.defaultAction || 'idle'}</span>
          <span><strong>点击动作</strong> {result.activePet.clickAction || 'waving'}</span>
        </div>
      ) : null}
      {result.importedAction ? (
        <div className="creator-result-grid">
          <span><strong>已导入动作</strong> {result.importedAction.label || result.importedAction.actionId}</span>
          <span><strong>点击动作</strong> {result.clickAction || result.importedAction.actionId}</span>
          {clickActionChange?.previousActionId ? <span><strong>原点击动作</strong> {clickActionChange.previousActionId}</span> : null}
        </div>
      ) : null}
      {basicActions ? (
        <div className="creator-result-grid">
          <span><strong>必需动作</strong> {basicActions.requiredActionIds?.length ? basicActions.requiredActionIds.join(', ') : 'idle'}</span>
          <span><strong>可用动作</strong> {basicActions.availableActionIds?.length ? basicActions.availableActionIds.join(', ') : 'none'}</span>
          <span><strong>可选省略</strong> {basicActions.omittedActionIds?.length ? basicActions.omittedActionIds.join(', ') : 'none'}</span>
          <span><strong>预览复用动作</strong> {basicActions.previewFallbackActionIds?.length ? basicActions.previewFallbackActionIds.join(', ') : (basicActions.fallbackActionIds.length ? basicActions.fallbackActionIds.join(', ') : 'none')}</span>
          {basicActions.missingRequiredActionIds.length ? <span><strong>需要复查</strong> {basicActions.missingRequiredActionIds.join(', ')}</span> : null}
          {basicActions.missingRequiredOfficialActionIds?.length ? <span><strong>官方质量缺口</strong> {basicActions.missingRequiredOfficialActionIds.join(', ')}</span> : null}
        </div>
      ) : null}
      {result.run ? (
        <div className="creator-result-grid">
          <span><strong>Mode</strong> {result.run.mode || '-'}</span>
          <span><strong>Run ID</strong> {result.run.runId || 'pending'}</span>
          <span><strong>Command</strong> {result.run.commandId || '-'}</span>
        </div>
      ) : null}
      {diagnostics ? (
        <div className="creator-result-grid">
          <span><strong>Run status</strong> {diagnostics.runStatus || '-'}</span>
          <span><strong>Attempt</strong> {formatAttemptStatus(diagnostics.attemptStatus)}</span>
          <span><strong>Backend</strong> {diagnostics.backend || '-'} / {diagnostics.backendState || '-'}</span>
          <span><strong>Conditioning</strong> {conditioning ? `${conditioning.mode || 'not recorded'} via ${conditioning.endpoint || 'not recorded'}` : 'not recorded'}</span>
          <span><strong>References</strong> {conditioning && Number.isFinite(Number(conditioning.referenceImageCount)) ? conditioning.referenceImageCount : 'not recorded'}</span>
          <span><strong>Requested outputs</strong> {conditioning && Number.isFinite(Number(conditioning.requestedOutputCount)) ? conditioning.requestedOutputCount : 'not recorded'}</span>
          <span><strong>Image field</strong> {conditioning?.multipartImageField || 'not recorded'}</span>
          <span><strong>Outputs</strong> {diagnostics.outputCount}</span>
          {diagnostics.generatedAt ? <span><strong>Generated</strong> {formatTimestamp(diagnostics.generatedAt)}</span> : null}
          {diagnostics.failedAt ? <span><strong>Failed</strong> {formatTimestamp(diagnostics.failedAt)}</span> : null}
          {conditioning ? <span><strong>Reference inputs</strong> {conditioningReferences}</span> : null}
          {diagnostics.failureReason ? <span><strong>{diagnostics.runStatus === 'cancelled' ? 'Cancellation reason' : 'Failure reason'}</strong> {diagnostics.failureReason}</span> : null}
        </div>
      ) : null}
      {hatchPetAgent ? (
        <div className="creator-result-grid" data-testid="creator-hatch-pet-agent-status">
          <span><strong>Hatch Pet Agent mode</strong> {hatchPetAgent.mode || '-'}</span>
          <span><strong>Hatch Pet Agent status</strong> {hatchPetAgent.status || '-'}</span>
          <span><strong>Hatch Pet Agent decision</strong> {hatchPetAgent.decision || '-'}</span>
          <span><strong>Hatch Pet Agent decision ID</strong> {hatchPetAgent.decisionId || '-'}</span>
        </div>
      ) : null}
      {showAdvanced ? (
        <div className="header-actions">
          <button type="button" className="primary" disabled={previewing || !canPreview} onClick={onPreviewResult} data-testid="creator-preview-result" title={canPreview ? '' : '当前状态不可预览'}>
            {previewing ? '预览中' : (canPreview ? '立即预览' : '当前不可预览')}
          </button>
          {clickActionChange?.canRestore ? (
            <button type="button" className="ghost" disabled={previewing} onClick={onRestoreClickAction} data-testid="creator-restore-click-action">
              恢复原点击动作
            </button>
          ) : null}
          <button type="button" className="ghost" disabled={openingDashboard} onClick={onOpenCreatorStudioDetails}>
            {openingDashboard ? '启动并打开中' : (dashboardReady ? '打开 Creator Studio 详情' : '启动并打开 Creator Studio 详情')}
          </button>
          {repairableActionIds.map((actionId) => (
            <button
              key={actionId}
              type="button"
              className="ghost"
              disabled={previewing || running}
              onClick={() => onRetryFullPetAction(actionId)}
            >
              重新生成 {actionId}
            </button>
          ))}
          {canRepairFullPet ? (
            <button type="button" className="ghost" disabled={previewing || running} onClick={onRetryFullPetIdentity}>
              重新生成 canonical identity
            </button>
          ) : null}
        </div>
      ) : result.state === 'completed' ? (
        <div className="header-actions">
          <button type="button" className="primary" disabled={previewing || !canPreview} onClick={onPreviewResult} data-testid="creator-preview-result" title={canPreview ? '' : '当前状态不可预览'}>
            {previewing ? '预览中' : (canPreview ? '立即预览' : '当前不可预览')}
          </button>
          {clickActionChange?.canRestore ? (
            <button type="button" className="ghost" disabled={previewing} onClick={onRestoreClickAction} data-testid="creator-restore-click-action">
              恢复原点击动作
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}
