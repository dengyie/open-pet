import { useState } from 'react'
import type {
  CreatorCanonicalCandidateViewState,
  CreatorWorkflowProgressViewState,
  CreatorWorkflowResult,
  CreatorWorkflowStageViewState
} from '@openpet/shared/src/openpet-contracts.ts'
import {
  LazyAssetThumb,
  actionToneClass,
  formatActionAttemptStatus
} from './AssetReviewBench.tsx'

export interface CandidateAcceptanceOptions {
  qualityOverride: boolean
  acknowledgedWarningCodes: string[]
}

const formatStageStatus = (status: CreatorWorkflowStageViewState['status']) => {
  if (status === 'completed') return '已完成'
  if (status === 'active') return '进行中'
  if (status === 'failed') return '失败'
  if (status === 'skipped') return '已跳过'
  return '等待中'
}

export const WorkflowProgressPanel = ({ progress }: { progress: CreatorWorkflowProgressViewState }) => (
  <div className="creator-progress" data-testid="creator-progress">
    <div className="creator-result-grid">
      <span><strong>当前阶段</strong> {progress.phaseLabel || progress.phase || '-'}</span>
      <span><strong>Run status</strong> {progress.runStatus || '-'}</span>
      <span><strong>Current step</strong> {progress.currentStep || '-'}</span>
    </div>
    {progress.summary ? <span data-testid="creator-progress-summary">{progress.summary}</span> : null}
    {progress.failureReason ? (
      <span data-testid="creator-progress-failure"><strong>{progress.runStatus === 'cancelled' ? '取消原因' : '失败原因'}</strong> {progress.failureReason}</span>
    ) : null}
    {progress.stages?.length ? (
      <div className="creator-result-grid" data-testid="creator-progress-stages">
        {progress.stages.map((stage) => (
          <span key={stage.id}>
            <strong>{stage.label}</strong> {formatStageStatus(stage.status)}
            {stage.message ? ` · ${stage.message}` : ''}
          </span>
        ))}
      </div>
    ) : null}
    {progress.actions?.length ? (
      <div className="creator-result-grid" data-testid="creator-progress-actions">
        {progress.actions.map((action) => (
          <span key={action.actionId} className={actionToneClass(action.status)} data-status={action.status}>
            <strong>{action.actionId}</strong> {formatActionAttemptStatus(action.status)}
            {action.reason ? ` · ${action.reason}` : ''}
            {action.quality ? ` · ${action.quality}` : ''}
            {action.importable ? ' · 可导入' : ''}
          </span>
        ))}
      </div>
    ) : null}
    {progress.availableActionIds?.length || progress.failedActionIds?.length ? (
      <div className="creator-result-grid" data-testid="creator-progress-availability">
        <span><strong>可导入</strong> {progress.availableActionIds?.length ? progress.availableActionIds.join(', ') : 'none'}</span>
        <span><strong>失败</strong> {progress.failedActionIds?.length ? progress.failedActionIds.join(', ') : 'none'}</span>
        <span><strong>完整性</strong> {progress.completeness || '-'}</span>
      </div>
    ) : null}
  </div>
)

const formatCandidateSelectionState = (candidate: CreatorCanonicalCandidateViewState) => {
  if (candidate.selectionState === 'selected-by-human') return '已由你选择'
  if (candidate.selectionState === 'technically-unusable') return '技术上不可用'
  if (candidate.selectionState === 'selectable-with-warning') return '未达推荐标准，但可以选择'
  return '推荐使用'
}

export const CandidateDecisionEvidence = ({ candidate }: { candidate: CreatorCanonicalCandidateViewState }) => (
  <div className="creator-candidate-decision">
    <strong>{formatCandidateSelectionState(candidate)}</strong>
    {candidate.selection?.qualityOverride ? <span>采用时未达推荐标准</span> : null}
    {typeof candidate.score === 'number' ? <span>综合分 {candidate.score}</span> : null}
    {candidate.qualityWarningCodes.length ? (
      <span className="creator-candidate-failures">质量建议：{candidate.qualityWarningCodes.join('、')}</span>
    ) : null}
    {candidate.technicalFailureCodes.length ? (
      <span className="creator-candidate-failures">技术阻断：{candidate.technicalFailureCodes.join('、')}</span>
    ) : null}
  </div>
)

export const IdentityReviewPanel = ({
  progress,
  running,
  onAcceptCreatorIdentity,
  onRetryFullPetIdentity,
  onLoadAssetPreview
}: {
  progress: CreatorWorkflowProgressViewState
  running: boolean
  onAcceptCreatorIdentity: (candidateId: string, sha256: string, options: CandidateAcceptanceOptions) => void | Promise<void>
  onRetryFullPetIdentity: () => void | Promise<void>
  onLoadAssetPreview?: (relativePath: string) => Promise<string>
}) => {
  const [confirmingCandidateId, setConfirmingCandidateId] = useState('')
  const qualityFirst = progress.qualityFirst
  const identityReview = qualityFirst?.identityReview
  if (!qualityFirst || !identityReview) return null
  const identityGenerationFailed = qualityFirst.phase === 'identity-generation-failed'
  const acceptancePending = qualityFirst.phase === 'awaiting_identity_review'
  const automaticallySelected = identityReview.status === 'selected'
  return (
    <div className="creator-identity-review" data-testid="creator-identity-review">
      <div className="creator-identity-review-header">
        <div>
          <strong>{identityGenerationFailed ? '身份候选生成失败' : (automaticallySelected ? 'Canonical identity 已自动选定' : '选择 canonical identity')}</strong>
          <span>{identityGenerationFailed
            ? (progress.failureReason || '身份候选生成失败；请检查各候选的 Provider 请求记录和技术阻断原因后重新生成。')
            : automaticallySelected
              ? '系统已按质量分、身份分和稳定候选 ID 选定唯一 anchor；其他付费候选仍作为可检查的备用资产保留。'
              : '动作生成尚未开始。请选择最符合参考图身份、比例和渲染风格的可用候选。'}</span>
        </div>
        <span>{`${qualityFirst.passingCandidateCount}/${qualityFirst.candidateCount} 通过质量门`}</span>
      </div>
      <div className="creator-canonical-candidates" data-testid="canonical-candidates">
        {identityReview.candidates.map((candidate) => (
          <div
            key={candidate.candidateId}
            className={`creator-canonical-candidate ${candidate.technicalEligible ? 'ok' : 'error'} ${candidate.disposition}`.trim()}
            data-testid={`creator-canonical-candidate-${candidate.candidateId}`}
          >
            {candidate.relativePath ? (
              <LazyAssetThumb
                asset={{
                  actionId: 'identity',
                  kind: 'identity',
                  relativePath: candidate.relativePath,
                  label: candidate.candidateId,
                  previewable: candidate.previewable
                }}
                actionId="identity"
                onLoadAssetPreview={onLoadAssetPreview}
              />
            ) : <span className="creator-candidate-preview-missing">候选图不可预览</span>}
            <div className="creator-candidate-details">
              <strong>{candidate.candidateId}</strong>
              <CandidateDecisionEvidence candidate={candidate} />
              {candidate.model ? <span>模型 {candidate.model}</span> : null}
              <code title={candidate.sha256}>sha256 {candidate.sha256.slice(0, 12)}…</code>
              {candidate.failureCodes.length ? (
                <span className="creator-candidate-failures">坏在哪：{candidate.failureCodes.join('、')}</span>
              ) : null}
              {candidate.modelAttempts.length ? (
                <div className="creator-provider-attempts" data-testid={`creator-provider-attempts-${candidate.candidateId}`}>
                  <strong>Provider 请求记录</strong>
                  {candidate.modelAttempts.map((attempt, index) => (
                    <div key={`${attempt.model}-${attempt.requestId || index}`} className={attempt.ok ? 'ok' : 'error'}>
                      <span>
                        {attempt.ok ? '成功' : '失败'} · {attempt.model || '未记录模型'}
                        {attempt.httpStatus ? <> · HTTP {attempt.httpStatus}</> : null}
                        {attempt.errorCode ? <> · {attempt.errorCode}</> : null}
                        {attempt.durationMs ? <> · {(attempt.durationMs / 1000).toFixed(1)} 秒</> : null}
                      </span>
                      {attempt.httpStatus === 524 ? (
                        <span>上游网关在请求时限内未返回；即使上游稍后完成，OpenPet 也没有收到可导入的图片，请重新生成该候选。</span>
                      ) : attempt.errorCode === 'provider_timeout' ? (
                        <span>图片请求达到 {Math.round(attempt.timeoutMs / 1000)} 秒总时限后停止等待，请重新生成该候选。</span>
                      ) : null}
                      {attempt.requestId ? <code title={attempt.requestId}>requestId {attempt.requestId}</code> : null}
                    </div>
                  ))}
                </div>
              ) : null}
              {candidate.duplicateOfCandidateId ? (
                <span>与 {candidate.duplicateOfCandidateId} 视觉重复；资产仍保留，不视为坏图</span>
              ) : null}
            </div>
            <button
              type="button"
              className="primary"
              disabled={running || !acceptancePending || !candidate.technicalEligible || !candidate.sha256}
              onClick={() => {
                if (candidate.recommended) {
                  void onAcceptCreatorIdentity(candidate.candidateId, candidate.sha256, { qualityOverride: false, acknowledgedWarningCodes: [] })
                } else {
                  setConfirmingCandidateId(candidate.candidateId)
                }
              }}
              data-testid={`creator-accept-identity-${candidate.candidateId}`}
              title={!acceptancePending
                ? '当前使用自动选择或已完成身份选择，无需再次接受候选'
                : candidate.technicalEligible
                  ? (candidate.recommended ? '接受推荐身份候选并开始 idle 生成' : '该候选未达推荐标准，但技术完整，可以由你选择')
                  : '该候选技术上不可用'}
            >
              {candidate.recommended ? '选择此候选' : '仍然选择此候选'}
            </button>
            {confirmingCandidateId === candidate.candidateId ? (
              <div className="creator-quality-override-confirmation" data-testid="creator-quality-override-confirmation">
                <strong>确认采用未推荐候选 {candidate.candidateId}</strong>
                <span>sha256 {candidate.sha256.slice(0, 12)}…；自动质量结果仍保持未通过，后续动作可能继承这些差异。</span>
                <span>{candidate.qualityWarningCodes.join('、') || '自动质量系统未给出具体原因'}</span>
                <button
                  type="button"
                  className="primary"
                  disabled={running}
                  onClick={() => onAcceptCreatorIdentity(candidate.candidateId, candidate.sha256, {
                    qualityOverride: true,
                    acknowledgedWarningCodes: candidate.qualityWarningCodes
                  })}
                >
                  我了解风险，按我的选择继续
                </button>
                <button type="button" className="ghost" onClick={() => setConfirmingCandidateId('')}>取消</button>
              </div>
            ) : null}
          </div>
        ))}
      </div>
      <button
        type="button"
        className="ghost"
        disabled={running}
        onClick={onRetryFullPetIdentity}
        data-testid="creator-retry-identity-candidates"
      >
        重新生成身份候选
      </button>
    </div>
  )
}

export const ActionCandidateReview = ({
  progress,
  running,
  onAcceptCreatorActionCandidate,
  onRetryFullPetAction,
  onLoadAssetPreview
}: {
  progress: CreatorWorkflowProgressViewState
  running: boolean
  onAcceptCreatorActionCandidate: (actionId: string, candidateId: string, sha256: string, options: CandidateAcceptanceOptions) => void | Promise<void>
  onRetryFullPetAction: (actionId: string, retainedCandidateId?: string) => void | Promise<void>
  onLoadAssetPreview?: (relativePath: string) => Promise<string>
}) => {
  const [confirmingKey, setConfirmingKey] = useState('')
  const entries = Object.entries(progress.qualityFirst?.actionResults || {})
    .filter(([, result]) => result.candidates.length > 0)
  if (!entries.length) return null
  return (
    <div className="creator-action-candidate-review" data-testid="creator-action-candidate-review">
      <strong>动作候选选择</strong>
      <span>复用已有资产不会产生新的图片请求；重新生成会产生新的图片请求。</span>
      {entries.map(([actionId, result]) => (
        <div key={actionId} className="creator-action-candidate-group">
          <strong>{actionId}</strong>
          {result.failureCode ? <span className="creator-candidate-failures">状态原因：{result.failureCode}</span> : null}
          <div className="creator-canonical-candidates">
            {result.candidates.map((candidate) => {
              const key = `${actionId}:${candidate.candidateId}`
              return (
                <div key={key} className={`creator-canonical-candidate ${candidate.technicalEligible ? 'ok' : 'error'}`}>
                  {candidate.relativePath ? (
                    <LazyAssetThumb
                      asset={{ actionId, kind: 'frame', relativePath: candidate.relativePath, label: candidate.candidateId, previewable: candidate.previewable }}
                      actionId={actionId}
                      onLoadAssetPreview={onLoadAssetPreview}
                    />
                  ) : null}
                  <div className="creator-candidate-details">
                    <strong>{candidate.candidateId}</strong>
                    <CandidateDecisionEvidence candidate={candidate} />
                    <code title={candidate.sha256}>sha256 {candidate.sha256.slice(0, 12)}…</code>
                  </div>
                  <button
                    type="button"
                    className="primary"
                    disabled={running || !candidate.technicalEligible || !candidate.sha256}
                    onClick={() => {
                      if (candidate.recommended) {
                        void onAcceptCreatorActionCandidate(actionId, candidate.candidateId, candidate.sha256, { qualityOverride: false, acknowledgedWarningCodes: [] })
                      } else {
                        setConfirmingKey(key)
                      }
                    }}
                    data-testid={`creator-accept-action-candidate-${actionId}-${candidate.candidateId}`}
                  >
                    {candidate.recommended ? '复用已有资产' : '按我的选择复用'}
                  </button>
                  {candidate.candidateId.startsWith('video-') && !candidate.recommended && candidate.technicalEligible ? (
                    <button
                      type="button"
                      className="ghost"
                      disabled={running}
                      onClick={() => onRetryFullPetAction(actionId, candidate.candidateId)}
                      data-testid={`creator-rereview-video-${actionId}-${candidate.candidateId}`}
                    >
                      用原视频重新处理和质检
                    </button>
                  ) : null}
                  {confirmingKey === key ? (
                    <div className="creator-quality-override-confirmation" data-testid={`creator-action-quality-override-${actionId}-${candidate.candidateId}`}>
                      <strong>该动作候选未达推荐标准</strong>
                      <span>{candidate.qualityWarningCodes.join('、') || '自动质量系统未给出具体原因'}</span>
                      <button
                        type="button"
                        className="primary"
                        onClick={() => onAcceptCreatorActionCandidate(actionId, candidate.candidateId, candidate.sha256, {
                          qualityOverride: true,
                          acknowledgedWarningCodes: candidate.qualityWarningCodes
                        })}
                      >
                        我了解风险，复用此资产
                      </button>
                      <button type="button" className="ghost" onClick={() => setConfirmingKey('')}>取消</button>
                    </div>
                  ) : null}
                </div>
              )
            })}
          </div>
        </div>
      ))}
    </div>
  )
}

export const PackageQualityReview = ({ progress }: { progress: CreatorWorkflowProgressViewState }) => {
  const review = progress.qualityFirst?.packageReview
  const repair = progress.qualityFirst?.finalPackageRepair
  if (!review && !repair) return null
  return (
    <div className={`creator-package-quality-review ${review?.recommended ? 'ok' : 'error'}`} data-testid="creator-package-quality-review">
      {review ? <>
        <strong>{review.recommended ? '最终包达到自动质量建议' : '最终包未达推荐标准，但已保留给你复查'}</strong>
        {!review.recommended ? <span>质量系统只提供建议；你选择的候选、原始失败证据和最终审美决定均被保留。</span> : null}
        {review.qualityWarningCodes.length ? <span className="creator-candidate-failures">质量建议：{review.qualityWarningCodes.join('、')}</span> : null}
        {review.evidenceRelativePath ? <code title={review.evidenceRelativePath}>{review.evidenceRelativePath}</code> : null}
      </> : null}
      {repair ? <>
        <strong>{repair.status === 'in-progress' ? '最终包返修进行中' : repair.status === 'completed' ? '最终包返修已完成' : '最终包返修已中断'}</strong>
        <span>本轮已消耗，目标动作：{repair.targets.map(target => target.actionId).join('、') || '无可安全定位动作'}。中断时不会自动再次生成。</span>
        {repair.targets.flatMap(target => target.failureCodes).length ? (
          <span className="creator-candidate-failures">定位原因：{repair.targets.flatMap(target => target.failureCodes).join('、')}</span>
        ) : null}
        {repair.evidenceRelativePath ? <code title={repair.evidenceRelativePath}>{repair.evidenceRelativePath}</code> : null}
      </> : null}
    </div>
  )
}

export const canRecoverRunningMirror = (run: CreatorWorkflowResult['run'], diagnostics: CreatorWorkflowResult['diagnostics']) => {
  const progress = diagnostics?.progress
  return run?.mode === 'full-pet' && progress?.qualityFirst?.pipeline === 'quality-first-v1' &&
    ['cancelled', 'failed', 'ready_for_review', 'recovery-required'].includes(String(diagnostics?.runStatus || progress.runStatus)) &&
    progress.actions?.some((action) => action.actionId === 'running-right' && action.status === 'passed') &&
    (progress.canResumeRunningLeftPackage ||
      progress.actions?.some((action) => action.actionId === 'running-left' && ['pending', 'failed'].includes(action.status)))
}

export const RunningMirrorRecoveryButton = ({ disabled, resumePackage, onRecover }: { disabled: boolean, resumePackage?: boolean, onRecover: () => void | Promise<void> }) => (
  <button type="button" className="ghost" disabled={disabled} onClick={onRecover} data-testid="creator-recover-running-left">
    {resumePackage ? '继续打包已保存的跑步动作' : '从已通过的 running-right 镜像生成 running-left'}
  </button>
)
