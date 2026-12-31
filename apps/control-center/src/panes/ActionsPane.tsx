import { useEffect, useState } from 'react'
import type {
  ActionEntry,
  ActionTriggerProposalAcceptanceResult,
  ActionTriggerProposalPreviewResult,
  ActionTriggerProposalType,
  ActionTriggerRuleStatus,
  ActionTriggerRuleUpdateRequest,
  ActionsConfigViewState,
  CompletedActionFrameInspectionResult,
  Live2dStagePreset,
  PetActionPlaybackOptions,
  PetPackInspectionResult,
  PetPacksViewState
} from '@openpet/shared/src/openpet-contracts.ts'
import { ActionImportHeaderActions, ActionImportSection } from './actions/ActionImportSection.tsx'
import { Live2dRigPreviewCard } from './actions/Live2dRigPreviewCard.tsx'
import { isRigRenderMode, PetPacksSection, type PetPackWithV2 } from './actions/PetPacksSection.tsx'
import { TriggerProposalsSection } from './actions/TriggerProposalsSection.tsx'
import { findTargetAction } from './actions/trigger-proposal-meta.ts'

export interface ActionImportDraft {
  actionId: string
  label: string
}

export interface ActionsPaneProps {
  actionsConfig: ActionsConfigViewState
  petPacks: PetPacksViewState
  selectedActionId: string
  importDraft: ActionImportDraft
  importInspection: CompletedActionFrameInspectionResult | null
  petPackInspection: PetPackInspectionResult | null
  status: string
  working: boolean
  onSelectAction: (actionId: string) => void
  onChangeImportDraft: (partial: Partial<ActionImportDraft>, clearInspection?: boolean) => void
  onChangeConfig: (partial: Partial<ActionsConfigViewState>) => void
  onSaveConfig: () => void | Promise<void>
  onInspect: () => void | Promise<void>
  onReinspect: () => void | Promise<void>
  onClearInspection: () => void | Promise<void>
  onImport: () => void | Promise<void>
  onDelete: (actionId: string) => void | Promise<void>
  onInspectPetPack: () => void | Promise<void>
  onClearPetPackInspection: () => void | Promise<void>
  onImportPetPack: () => void | Promise<void>
  onExportPetPack: (packId: string) => void | Promise<void>
  onSetActivePetPack: (packId: string) => void | Promise<void>
  onRemovePetPack: (packId: string) => void | Promise<void>
  onApplyTriggerProposal: () => void | Promise<void>
  onAcceptTriggerProposal: (proposalId: string) => void | Promise<void>
  rejectingProposalId: string | null
  rejectProposalReason: string
  setRejectProposalReason: (value: string) => void
  startRejectTriggerProposal: (proposalId: string) => void
  cancelRejectTriggerProposal: () => void
  confirmRejectTriggerProposal: (proposalId: string) => void | Promise<void>
  onSetTriggerRuleStatus: (ruleId: string, status: ActionTriggerRuleStatus) => void | Promise<void>
  onUpdateTriggerRule: (payload: ActionTriggerRuleUpdateRequest) => boolean | void | Promise<boolean | void>
  onDeleteTriggerRule: (ruleId: string) => void | Promise<void>
  triggerProposalType: ActionTriggerProposalType
  setTriggerProposalType: (value: ActionTriggerProposalType) => void
  triggerProposalNotes: string
  setTriggerProposalNotes: (value: string) => void
  triggerProposalPreview: ActionTriggerProposalPreviewResult | null
  lastTriggerProposalResult: ActionTriggerProposalAcceptanceResult | null
  onPlayLiveAction?: (actionId: string, options?: PetActionPlaybackOptions) => void | Promise<void>
  savedLive2dPreset?: Live2dStagePreset | null
  onSaveLive2dPreset?: (packId: string, preset: Live2dStagePreset | null) => void | Promise<void>
}

function ActionPreview({
  action,
  activePack,
  onPlayLiveAction,
  savedLive2dPreset,
  onSaveLive2dPreset
}: {
  action?: ActionEntry
  activePack?: PetPackWithV2
  onPlayLiveAction?: (actionId: string, options?: PetActionPlaybackOptions) => void | Promise<void>
  savedLive2dPreset?: Live2dStagePreset | null
  onSaveLive2dPreset?: (packId: string, preset: Live2dStagePreset | null) => void | Promise<void>
}) {
  const [frameIndex, setFrameIndex] = useState(0)
  const isRigPreview = Boolean(
    action && (isRigRenderMode(activePack?.renderMode) || !action.frameWidth || !action.frameHeight)
  )

  useEffect(() => {
    setFrameIndex(0)
    const frameCount = Number(action?.frameCount || 0)
    if (!action || isRigPreview || frameCount <= 1) return undefined
    let timeoutId = 0
    const tick = () => {
      setFrameIndex((current) => {
        const next = (current + 1) % frameCount
        const durations = Array.isArray(action.frameDurations) ? action.frameDurations : []
        timeoutId = window.setTimeout(tick, durations[next] || action.frameMs || 100)
        return next
      })
    }
    const durations = Array.isArray(action.frameDurations) ? action.frameDurations : []
    timeoutId = window.setTimeout(tick, durations[0] || action.frameMs || 100)
    return () => window.clearTimeout(timeoutId)
  }, [action, isRigPreview])

  if (!action) {
    return <div className="action-preview empty-chat">暂无可预览动作</div>
  }

  if (isRigPreview) {
    return (
      <Live2dRigPreviewCard
        action={action}
        activePack={activePack}
        onPlayLiveAction={onPlayLiveAction}
        savedPreset={savedLive2dPreset}
        onSavePreset={onSaveLive2dPreset}
      />
    )
  }

  const frameWidth = Number(action.frameWidth || 0)
  const frameHeight = Number(action.frameHeight || 0)
  const fitScale = frameWidth && frameHeight
    ? Math.min(1, 220 / frameWidth, 180 / frameHeight)
    : 1
  const displayWidth = Math.max(1, Math.round(frameWidth * fitScale))
  const displayHeight = Math.max(1, Math.round(frameHeight * fitScale))
  const sprite = action.previewSprite || action.sprite
  const frameColumn = Number(action.frameColumn || 0)
  const frameRow = Number(action.frameRow || 0)
  const atlasColumns = Number(action.atlas?.columns || action.frameCount || 1)
  const atlasRows = Number(action.atlas?.rows || 1)

  return (
    <div className="action-preview">
      <div className="preview-stage">
        {sprite && frameWidth && frameHeight ? (
          <div
            className="preview-sprite"
            style={{
              width: `${displayWidth}px`,
              height: `${displayHeight}px`,
              backgroundImage: `url(${sprite})`,
              backgroundPositionX: `${-((frameColumn + frameIndex) * displayWidth)}px`,
              backgroundPositionY: `${-(frameRow * displayHeight)}px`,
              backgroundSize: `${atlasColumns * displayWidth}px ${atlasRows * displayHeight}px`
            }}
          />
        ) : <div className="empty-chat">无预览图片</div>}
      </div>
      <div className="preview-meta">
        <strong>{action.label || action.id}</strong>
        <span>{action.frameCount || 0} frames · {action.frameMs || 100}ms</span>
      </div>
    </div>
  )
}

export function ActionsPane({
  actionsConfig,
  petPacks,
  selectedActionId,
  importDraft,
  importInspection,
  petPackInspection,
  status,
  working,
  onSelectAction,
  onChangeImportDraft,
  onChangeConfig,
  onSaveConfig,
  onInspect,
  onReinspect,
  onClearInspection,
  onImport,
  onDelete,
  onInspectPetPack,
  onClearPetPackInspection,
  onImportPetPack,
  onExportPetPack,
  onSetActivePetPack,
  onRemovePetPack,
  onApplyTriggerProposal,
  onAcceptTriggerProposal,
  rejectingProposalId,
  rejectProposalReason,
  setRejectProposalReason,
  startRejectTriggerProposal,
  cancelRejectTriggerProposal,
  confirmRejectTriggerProposal,
  onSetTriggerRuleStatus,
  onUpdateTriggerRule,
  onDeleteTriggerRule,
  triggerProposalType,
  setTriggerProposalType,
  triggerProposalNotes,
  setTriggerProposalNotes,
  triggerProposalPreview,
  lastTriggerProposalResult,
  onPlayLiveAction,
  savedLive2dPreset,
  onSaveLive2dPreset
}: ActionsPaneProps) {
  const selectedAction = findTargetAction(
    actionsConfig.actions,
    selectedActionId,
    actionsConfig.defaultAction
  )
  const selectedActionLabel = selectedAction?.label || selectedAction?.id || '未选择'
  const activePack = (
    (petPacks.activePackId
      ? petPacks.packs.find((pack) => pack.id === petPacks.activePackId)
      : undefined)
    || petPacks.packs.find((pack) => pack.active)
  ) as PetPackWithV2 | undefined

  return (
    <section className="pane">
      <header className="pane-header">
        <div>
          <h1>Actions</h1>
          <p>动作帧导入与运行时动作</p>
        </div>
        <div className="header-actions">
          <button type="button" className="ghost" onClick={onSaveConfig} disabled={working || actionsConfig.actions.length === 0}>
            保存配置
          </button>
          <ActionImportHeaderActions
            importDraft={importDraft}
            importInspection={importInspection}
            working={working}
            onInspect={onInspect}
            onReinspect={onReinspect}
            onImport={onImport}
          />
        </div>
      </header>

      <div className="section">
        <ActionImportSection
          importDraft={importDraft}
          importInspection={importInspection}
          working={working}
          onChangeImportDraft={onChangeImportDraft}
          onClearInspection={onClearInspection}
        />

        <div className="readonly-row">
          <span>默认动作</span>
          <select
            className="text-input"
            value={actionsConfig.defaultAction}
            onChange={(event) => onChangeConfig({ defaultAction: event.target.value })}
          >
            {actionsConfig.actions.map((action) => (
              <option value={action.id || ''} key={action.id || action.label}>{action.label || action.id}</option>
            ))}
          </select>
        </div>

        <div className="readonly-row">
          <span>点击动作</span>
          <select
            className="text-input"
            value={actionsConfig.clickAction}
            onChange={(event) => onChangeConfig({ clickAction: event.target.value })}
          >
            {actionsConfig.actions.map((action) => (
              <option value={action.id || ''} key={action.id || action.label}>{action.label || action.id}</option>
            ))}
          </select>
        </div>

        <TriggerProposalsSection
          actions={actionsConfig.actions}
          selectedAction={selectedAction}
          selectedActionLabel={selectedActionLabel}
          proposals={actionsConfig.triggerProposalInbox || []}
          rules={actionsConfig.triggerRules || []}
          diagnostics={actionsConfig.triggerRuntimeDiagnostics}
          working={working}
          triggerProposalType={triggerProposalType}
          setTriggerProposalType={setTriggerProposalType}
          triggerProposalNotes={triggerProposalNotes}
          setTriggerProposalNotes={setTriggerProposalNotes}
          triggerProposalPreview={triggerProposalPreview}
          lastTriggerProposalResult={lastTriggerProposalResult}
          onApplyTriggerProposal={onApplyTriggerProposal}
          onAcceptTriggerProposal={onAcceptTriggerProposal}
          rejectingProposalId={rejectingProposalId}
          rejectProposalReason={rejectProposalReason}
          setRejectProposalReason={setRejectProposalReason}
          startRejectTriggerProposal={startRejectTriggerProposal}
          cancelRejectTriggerProposal={cancelRejectTriggerProposal}
          confirmRejectTriggerProposal={confirmRejectTriggerProposal}
          onSetTriggerRuleStatus={onSetTriggerRuleStatus}
          onUpdateTriggerRule={onUpdateTriggerRule}
          onDeleteTriggerRule={onDeleteTriggerRule}
        />
      </div>

      <div className="actions-workspace">
        <ActionPreview
          action={selectedAction}
          activePack={activePack}
          onPlayLiveAction={onPlayLiveAction}
          savedLive2dPreset={savedLive2dPreset}
          onSaveLive2dPreset={onSaveLive2dPreset}
        />
        <div className="action-list">
          {actionsConfig.actions.length === 0 ? (
            <div className="empty-chat">暂无动作</div>
          ) : actionsConfig.actions.map((action) => {
            const actionId = action.id || ''
            const frameCount = Number(action.frameCount || 0)
            const rigClipName = typeof action.clipId === 'string' && action.clipId.trim()
              ? action.clipId.trim()
              : typeof action.motionGroup === 'string' && action.motionGroup.trim()
                ? action.motionGroup.trim()
                : 'Rig clip'
            return (
              <div
                className={selectedAction?.id === action.id ? 'action-row selected' : 'action-row'}
                key={action.id || action.label}
                role="button"
                tabIndex={0}
                onClick={() => actionId && onSelectAction(actionId)}
                onKeyDown={(event) => {
                  if ((event.key === 'Enter' || event.key === ' ') && actionId) onSelectAction(actionId)
                }}
              >
                <div>
                  <strong>{action.label || action.id}</strong>
                  <span>{action.id}</span>
                </div>
                <div className="action-meta">
                  <span>{frameCount > 0 ? `${frameCount} 帧` : rigClipName}</span>
                  {action.frameWidth && action.frameHeight ? (
                    <span>{action.frameWidth}x{action.frameHeight}</span>
                  ) : null}
                  <span>{action.loop ? '循环' : '单次'}</span>
                  <button
                    type="button"
                    className="danger-text"
                    disabled={working || actionsConfig.actions.length <= 1 || !actionId}
                    onClick={(event) => {
                      event.stopPropagation()
                      if (actionId) onDelete(actionId)
                    }}
                  >
                    删除
                  </button>
                </div>
              </div>
            )
          })}
        </div>
      </div>

      <PetPacksSection
        petPacks={petPacks}
        petPackInspection={petPackInspection}
        working={working}
        onInspectPetPack={onInspectPetPack}
        onClearPetPackInspection={onClearPetPackInspection}
        onImportPetPack={onImportPetPack}
        onExportPetPack={onExportPetPack}
        onSetActivePetPack={onSetActivePetPack}
        onRemovePetPack={onRemovePetPack}
      />

      {status ? <div className="status-line">{status}</div> : null}
    </section>
  )
}
