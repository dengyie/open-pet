import type {
  CreatorSingleActionContract,
  CreatorStateViewState,
  CreatorWorkflowResult
} from '@openpet/shared/src/openpet-contracts.ts'
import type { CreatorCreationMode, CreatorDecomposeBackend } from '../features/creator/api.ts'
import { ResultCard, formatTimestamp, formatWorkflowState } from './creator/ResultCard.tsx'
import {
  type CandidateAcceptanceOptions,
  RunningMirrorRecoveryButton,
  canRecoverRunningMirror
} from './creator/WorkflowReviewPanels.tsx'

export type CreatorPaneMode = 'new-character' | 'existing-character'

const CREATION_MODE_OPTIONS: ReadonlyArray<{ value: CreatorCreationMode; label: string; hint: string }> = [
  { value: 'live2d-rig', label: 'Live2D 绑定', hint: '单图语义分层 -> 参数化 Live2D（视线/眨眼/呼吸/物理/口型）' },
  { value: 'skeleton-spine', label: '骨架 / Spine', hint: '单图分层 -> 2D 骨骼蒙皮与双骨 IK（走路/奔跑/跳跃/挥手）' },
  { value: 'video-sprite', label: '视频 / 精灵', hint: '视频动作生成 -> 精灵帧图集（quality-first-v1）' },
  { value: 'image-sprite', label: '纯图像精灵', hint: '多帧图像生成 -> 精灵帧图集' }
]

const DECOMPOSE_BACKEND_OPTIONS: ReadonlyArray<{ value: CreatorDecomposeBackend; label: string }> = [
  { value: 'hybrid-quality', label: 'hybrid-quality（See-through + 云端面部精修）' },
  { value: 'see-through-http', label: 'see-through-http（本地 RTX / Colab GPU Worker）' },
  { value: 'api-multiscale', label: 'api-multiscale（云端 VLM 多尺度分层）' },
  { value: 'psd-import', label: 'psd-import（8-bit RGBA PSD / 分层图导入）' },
  { value: 'fixture', label: 'fixture（离线确定性模板）' }
]

interface NewCharacterDraft {
  characterName: string
  stylePrompt: string
  referenceImageToken: string
  referenceFileName: string
  creationMode?: CreatorCreationMode
  decomposeBackend?: CreatorDecomposeBackend
}

interface ExistingActionDraft {
  actionName: string
  motionPrompt: string
  actionContract: CreatorSingleActionContract
  referenceImageToken: string
  referenceFileName: string
}

export interface CreatorPaneProps {
  creatorState: CreatorStateViewState
  mode: CreatorPaneMode
  newCharacterDraft: NewCharacterDraft
  existingActionDraft: ExistingActionDraft
  status: string
  running: boolean
  previewing: boolean
  openingDashboard: boolean
  result: CreatorWorkflowResult | null
  creatorStudioReady: boolean
  creatorStudioMessage: string
  newCharacterBlockers: string[]
  existingActionBlockers: string[]
  canGenerateNewCharacter: boolean
  canGenerateExistingAction: boolean
  onChangeMode: (mode: CreatorPaneMode) => void
  onChangeNewCharacterDraft: (partial: Partial<NewCharacterDraft>) => void
  onChangeExistingActionDraft: (partial: Partial<ExistingActionDraft>) => void
  onSelectNewCharacterReference: () => void | Promise<void>
  onSelectExistingActionReference: () => void | Promise<void>
  onClearExistingActionReference: () => void | Promise<void>
  onGenerateNewCharacter: () => void | Promise<void>
  onGenerateExistingAction: () => void | Promise<void>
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
}

export function CreatorPane({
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
  onChangeMode,
  onChangeNewCharacterDraft,
  onChangeExistingActionDraft,
  onSelectNewCharacterReference,
  onSelectExistingActionReference,
  onClearExistingActionReference,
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
}: CreatorPaneProps) {
  const providerReady = creatorState.provider.ready
  const providerCheckDelayed = !providerReady && creatorState.provider.code === 'health_check_timeout'
  const hatchPetReady = creatorState.hatchPetAgent.ok
  const hasEditableReference = Boolean(creatorState.editableReference)
  const creationMode: CreatorCreationMode = newCharacterDraft.creationMode || 'video-sprite'
  const decomposeBackend: CreatorDecomposeBackend = newCharacterDraft.decomposeBackend || 'hybrid-quality'
  const isRigCreationMode = creationMode === 'live2d-rig' || creationMode === 'skeleton-spine'
  const activeCreationModeOption = CREATION_MODE_OPTIONS.find((option) => option.value === creationMode) || CREATION_MODE_OPTIONS[2]

  return (
    <section className="pane creator-pane">
      <header className="pane-header">
        <div>
          <h1>Create</h1>
          <p>上传参考图并确认默认形象，先生成 idle 即可启用桌宠；其他动作之后随时单独添加或替换。</p>
        </div>
        <div className="segmented" role="group" aria-label="创建模式">
          <button
            type="button"
            className={mode === 'new-character' ? 'active' : ''}
            onClick={() => onChangeMode('new-character')}
            data-testid="creator-mode-new"
          >
            New Character
          </button>
          <button
            type="button"
            className={mode === 'existing-character' ? 'active' : ''}
            onClick={() => onChangeMode('existing-character')}
            data-testid="creator-mode-existing"
          >
            Existing Character
          </button>
        </div>
      </header>

      <div className={`provider-feedback ${providerReady ? 'ok' : 'error'}`} data-testid="creator-provider-status">
        <strong>{providerReady ? 'Image Provider ready' : (providerCheckDelayed ? 'Image Provider check delayed' : 'Image Provider not ready')}</strong>
        <span>{creatorState.provider.message || (providerReady ? '当前 Provider 可用于 Create 主路径。' : '请先到 AI -> 模型 Provider -> 图片模型 保存可用模型。')}</span>
        {!providerReady ? (
          <span>{providerCheckDelayed
            ? 'Provider 响应较慢，当前检查已超时；这不代表配置或图片模型失效，请稍后重新进入 Create 或再次生成。'
            : 'Go to AI -> 模型 Provider -> 图片模型, save a working model, then return to Create.'}</span>
        ) : null}
        <div className="creator-result-grid">
          <span><strong>Provider</strong> {creatorState.provider.provider || 'openai-compatible'}</span>
          <span><strong>Model</strong> {creatorState.provider.model || 'gpt-image-2'}</span>
          <span><strong>Code</strong> {creatorState.provider.code || '-'}</span>
        </div>
      </div>

      {mode === 'new-character' ? (
        <div className={`provider-feedback ${hatchPetReady ? 'ok' : 'error'}`} data-testid="creator-hatch-pet-readiness">
          <strong>{hatchPetReady ? 'Hatch Pet Agent ready' : 'Hatch Pet Agent not ready'}</strong>
          <span>{creatorState.hatchPetAgent.message || (hatchPetReady
            ? '质量优先角色规划与评价模型已就绪。'
            : '请到 AI -> Hatch Pet Agent 开启并保存可用配置。')}</span>
          {!hatchPetReady ? (
            <span>生成角色需要 Hatch Pet Agent；请到 AI -&gt; Hatch Pet Agent 开启 Agent，并确认 Follow chat 或 Dedicated 模型支持结构化工具。单动作生成不依赖此项。</span>
          ) : null}
          <div className="creator-result-grid">
            <span><strong>Config</strong> {creatorState.hatchPetAgent.configSource || '-'}</span>
            <span><strong>Provider</strong> {creatorState.hatchPetAgent.provider || '-'}</span>
            <span><strong>Model</strong> {creatorState.hatchPetAgent.model || '-'}</span>
            <span><strong>Code</strong> {creatorState.hatchPetAgent.code || '-'}</span>
          </div>
        </div>
      ) : null}

      {!creatorStudioReady ? (
        <div className={`provider-feedback ${creatorState.dashboard.available ? '' : 'error'}`.trim()} data-testid="creator-workflow-status">
          <strong>{creatorState.dashboard.available ? 'Advanced Creator Studio details are optional' : 'Creator Studio not ready'}</strong>
          <span>{creatorStudioMessage}</span>
        </div>
      ) : null}

      {mode === 'new-character' ? (
        <div className="creator-card-stack">
          <div className="field-row tall">
            <span className="field-label">Creation mode</span>
            <div>
              <div
                className="segmented creator-creation-mode-segmented"
                role="group"
                aria-label="生成模式"
                data-testid="creator-creation-mode-selector"
              >
                {CREATION_MODE_OPTIONS.map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    className={creationMode === option.value ? 'active' : ''}
                    aria-pressed={creationMode === option.value}
                    data-testid={`creator-creation-mode-${option.value}`}
                    onClick={() => onChangeNewCharacterDraft({ creationMode: option.value })}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
              <p className="field-note">{activeCreationModeOption.hint}</p>
            </div>
          </div>
          {isRigCreationMode ? (
            <div className="field-row">
              <label className="field-label" htmlFor="creator-decompose-backend">Decomposition backend</label>
              <div>
                <select
                  id="creator-decompose-backend"
                  className="text-input"
                  data-testid="creator-decompose-backend-select"
                  value={decomposeBackend}
                  onChange={(event) => onChangeNewCharacterDraft({ decomposeBackend: event.target.value as CreatorDecomposeBackend })}
                >
                  {DECOMPOSE_BACKEND_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>{option.label}</option>
                  ))}
                </select>
                <p className="field-note">
                  {['fixture', 'psd-import', 'see-through-http'].includes(decomposeBackend)
                    ? '离线 / 本地 Worker 模式不依赖云端 Hatch Pet Agent 预检。'
                    : '云端多尺度 / 混合质量模式会使用已配置的图像与规划能力。'}
                </p>
              </div>
            </div>
          ) : null}
          <div className="field-row">
            <label className="field-label" htmlFor="creator-character-name">Character name</label>
            <div>
              <input
                id="creator-character-name"
                className="text-input"
                type="text"
                value={newCharacterDraft.characterName}
                placeholder="Mango Cat"
                onChange={(event) => onChangeNewCharacterDraft({ characterName: event.target.value })}
              />
              <p className="field-note">生成后会作为新角色名和默认 pet id 的基础。</p>
            </div>
          </div>
          <div className="field-row tall">
            <label className="field-label" htmlFor="creator-new-reference">Reference image</label>
            <div className="creator-file-field">
              <button
                id="creator-new-reference"
                type="button"
                className="ghost accent"
                data-testid="creator-new-reference-input"
                onClick={() => onSelectNewCharacterReference()}
              >
                {newCharacterDraft.referenceFileName ? '重新选择参考图' : '选择参考图'}
              </button>
              <p className="field-note">
                {newCharacterDraft.referenceFileName
                  ? `Selected: ${newCharacterDraft.referenceFileName} · 默认一键路径只支持单张清晰的正面图。`
                  : '上传一张清晰来源图作为这个角色的 canonical reference；OpenPet 会在内部准备角色锚定视图和动作锚定视图。'}
              </p>
            </div>
          </div>
          <div className="field-row tall">
            <label className="field-label" htmlFor="creator-style-prompt">Style prompt</label>
            <div>
              <textarea
                id="creator-style-prompt"
                className="text-input textarea"
                value={newCharacterDraft.stylePrompt}
                placeholder="偏暖色调，亲切的神态 / Warm tones, friendly expression"
                onChange={(event) => onChangeNewCharacterDraft({ stylePrompt: event.target.value })}
              />
              <p className="field-note">可选。支持中英文冷暖色调与神态偏好；角色身份、主色、材质和画风以参考图为准。</p>
            </div>
          </div>
          <div className="creator-action-bar">
            <button
              type="button"
              className="primary"
              disabled={!canGenerateNewCharacter}
              onClick={onGenerateNewCharacter}
              data-testid="creator-generate-new-character"
              aria-describedby="creator-new-character-readiness"
            >
              {running && mode === 'new-character' ? 'Generating' : 'Generate Character'}
            </button>
            <span
              id="creator-new-character-readiness"
              className={`creator-readiness ${newCharacterBlockers.length ? 'error' : 'success'}`}
              role="status"
              aria-live="polite"
            >
              {newCharacterBlockers.length
                ? `还需完成：${newCharacterBlockers.join('、')}`
                : '已满足生成条件，可以开始生成。'}
            </span>
            <span className="field-note">提交后 Host 会完成生成并停在人工复查；批准、导入和激活需要分别明确执行。</span>
          </div>
        </div>
      ) : (
        <div className="creator-card-stack">
          <div className="readonly-row">
            <strong>Editable target</strong>
            <div className="provider-summary-grid">
              <span>{creatorState.editableTarget.displayName}</span>
              <span>defaultAction: {creatorState.editableTarget.defaultAction || 'idle'}</span>
              <span>clickAction: {creatorState.editableTarget.clickAction || '-'}</span>
            </div>
          </div>
          <div className="field-row tall">
            <label className="field-label" htmlFor="creator-existing-reference">Reference image</label>
            <div className="creator-file-field">
              <div className={`provider-feedback ${hasEditableReference ? 'ok' : 'error'}`}>
                <strong>{hasEditableReference ? 'Stored reference found' : 'Reference required before first action generation'}</strong>
                <span>
                  {hasEditableReference
                    ? `${creatorState.editableReference?.fileName || 'reference.png'} · updated ${formatTimestamp(creatorState.editableReference?.updatedAt || '')}`
                    : '当前可编辑角色还没有 canonical reference。请先选择一张图，随后会在生成动作时自动绑定。'}
                </span>
              </div>
              <button
                id="creator-existing-reference"
                type="button"
                className="ghost accent"
                data-testid="creator-existing-reference-input"
                onClick={() => onSelectExistingActionReference()}
              >
                {existingActionDraft.referenceFileName ? '重新选择参考图' : '选择参考图'}
              </button>
              {existingActionDraft.referenceFileName ? (
                <button
                  type="button"
                  className="ghost"
                  onClick={() => onClearExistingActionReference()}
                >
                  {hasEditableReference ? '改回已保存 reference' : '清除本次选择'}
                </button>
              ) : null}
              <p className="field-note">
                {existingActionDraft.referenceFileName
                  ? hasEditableReference
                    ? `Selected: ${existingActionDraft.referenceFileName} · 可随时改回已保存 reference；OpenPet 会在内部准备角色锚定视图和动作锚定视图。`
                    : `Selected: ${existingActionDraft.referenceFileName}`
                  : hasEditableReference
                    ? '留空会复用已保存 reference；选新图则会替换并继续生成。上传的图片仍是身份最高优先级。'
                    : '首次生成动作必须选择一张清晰来源图；OpenPet 会在内部准备角色锚定视图和动作锚定视图。'}
              </p>
            </div>
          </div>
          <div className="field-row">
            <label className="field-label" htmlFor="creator-action-name">Action name</label>
            <div>
              <input
                id="creator-action-name"
                className="text-input"
                type="text"
                value={existingActionDraft.actionName}
                placeholder="Shy Spin"
                onChange={(event) => onChangeExistingActionDraft({ actionName: event.target.value })}
              />
              <p className="field-note">导入后会作为当前可编辑角色的新动作名。</p>
            </div>
          </div>
          <div className="field-row tall">
            <label className="field-label" htmlFor="creator-motion-prompt">Motion prompt</label>
            <div>
              <textarea
                id="creator-motion-prompt"
                className="text-input textarea"
                value={existingActionDraft.motionPrompt}
                placeholder="用屏幕右侧的爪子轻轻招手 / Gently wave with the viewer-right paw"
                onChange={(event) => onChangeExistingActionDraft({ motionPrompt: event.target.value })}
              />
              <p className="field-note">请描述一个动作，例如招手、跳跃或转圈。左右以观看者为准；未识别的描述会使用通用反应。导入后会绑定到 clickAction。</p>
            </div>
          </div>
          <div className="field-row">
            <label className="field-label" htmlFor="creator-action-playback">播放方式</label>
            <select
              id="creator-action-playback"
              className="text-input"
              value={existingActionDraft.actionContract.loop ? 'loop' : 'once'}
              onChange={(event) => onChangeExistingActionDraft({
                actionContract: { ...existingActionDraft.actionContract, loop: event.target.value === 'loop' }
              })}
            >
              <option value="once">播放一次</option>
              <option value="loop">无缝循环</option>
            </select>
          </div>
          <div className="field-row">
            <label className="field-label" htmlFor="creator-action-facing">角色朝向</label>
            <div>
              <select
                id="creator-action-facing"
                className="text-input"
                value={existingActionDraft.actionContract.facing}
                onChange={(event) => onChangeExistingActionDraft({
                  actionContract: { ...existingActionDraft.actionContract, facing: event.target.value as CreatorSingleActionContract['facing'] }
                })}
              >
                <option value="reference">保持参考图朝向</option>
                <option value="viewer-left">面向画面左侧</option>
                <option value="viewer-right">面向画面右侧</option>
              </select>
              <p className="field-note">左右以观看者为准。镜头固定，不平移、缩放或旋转。</p>
            </div>
          </div>
          <div className="creator-action-bar">
            <button
              type="button"
              className="primary"
              disabled={!canGenerateExistingAction}
              onClick={onGenerateExistingAction}
              data-testid="creator-generate-existing-action"
              aria-describedby="creator-existing-action-readiness"
            >
              {running && mode === 'existing-character' ? 'Generating' : 'Generate Action'}
            </button>
            <span
              id="creator-existing-action-readiness"
              className={`creator-readiness ${existingActionBlockers.length ? 'error' : 'success'}`}
              role="status"
              aria-live="polite"
            >
              {existingActionBlockers.length
                ? `还需完成：${existingActionBlockers.join('、')}`
                : '已满足生成条件，可以开始生成。'}
            </span>
            <span className="field-note">默认主路径不会中途打断，除非 Provider 未就绪或导入失败。</span>
          </div>
        </div>
      )}

      {result ? (
        <ResultCard
          result={result}
          running={running}
          previewing={previewing}
          dashboardAvailable={creatorState.dashboard.available}
          dashboardReady={creatorStudioReady}
          openingDashboard={openingDashboard}
          onPreviewResult={onPreviewResult}
          onRestoreClickAction={onRestoreClickAction}
          onRetryFullPetAction={onRetryFullPetAction}
          onRetryFullPetIdentity={onRetryFullPetIdentity}
          onAcceptCreatorIdentity={onAcceptCreatorIdentity}
          onAcceptCreatorActionCandidate={onAcceptCreatorActionCandidate}
          onExportCreatorRecoveryBundle={onExportCreatorRecoveryBundle}
          onImportAvailableActions={onImportAvailableActions}
          onOpenCreatorStudioDetails={onOpenCreatorStudioDetails}
          onCopyText={onCopyText}
          onLoadAssetPreview={onLoadAssetPreview}
          copiedPromptKey={copiedPromptKey}
        />
      ) : creatorState.lastRun ? (
        <div className="provider-feedback" data-testid="creator-last-run">
          <strong>Most recent run</strong>
          <span>{creatorState.lastRun.message || '最近一次 Create run 状态已记录。'}</span>
          <div className="creator-result-grid">
            <span><strong>State</strong> {formatWorkflowState(creatorState.lastRun.state)}</span>
            <span><strong>Mode</strong> {creatorState.lastRun.mode || '-'}</span>
            <span><strong>Run ID</strong> {creatorState.lastRun.runId || '-'}</span>
          </div>
          {canRecoverRunningMirror(creatorState.lastRun, creatorState.lastRun.diagnostics) ? (
            <RunningMirrorRecoveryButton
              disabled={running || previewing}
              resumePackage={creatorState.lastRun.diagnostics?.progress?.canResumeRunningLeftPackage}
              onRecover={() => onRetryFullPetAction('running-left')}
            />
          ) : null}
        </div>
      ) : null}

      {status ? <div className="status-line" data-testid="creator-status-line">{status}</div> : null}
    </section>
  )
}
