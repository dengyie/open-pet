import type {
  AiBehaviorConfig,
  AiBehaviorResult,
  AiConfigViewState,
  AiConnectionTestResult,
  AiTalkTraceDiagnosticsFilters,
  ImageGenerationHealthCheckResult,
  AiMemoryProfileViewState,
  AiPersonaDraftViewState,
  AiPersonaProfileViewState,
  AiTalkTraceSummaryViewState,
  ChatMessage,
  HatchPetAgentCapabilityResult,
  HatchPetAgentConfigView,
  ImageGenerationConfigViewState,
  VideoGenerationConfigViewState,
  ProviderModelDiscoveryResult,
  PetChatStateViewState,
  VisionConfigViewState
} from '@openpet/shared/src/openpet-contracts.ts'
import { Toggle } from '../components/Toggle.tsx'
import { defaultImageGenerationConfig } from '../lib/defaults.ts'
import { BehaviorSection } from './ai/BehaviorSection.tsx'
import { MemorySection, PersonaOverrideSection } from './ai/PersonaMemorySection.tsx'
import { ProviderConfigSection } from './ai/ProviderConfigSection.tsx'
import { CollapsibleAiSection, ProviderStatusItem } from './ai/ProviderControls.tsx'
import { getProviderHostSummary } from './ai/presets.ts'

const VIDEO_RECOMMENDED_MODELS = ['grok-imagine-video-1.5', 'grok-imagine-video', 'muse-video']

export interface AiPaneProps {
  config: AiConfigViewState
  activeConfig: AiConfigViewState
  imageGenerationConfig: ImageGenerationConfigViewState
  activeImageGenerationConfig: ImageGenerationConfigViewState
  videoGenerationConfig: VideoGenerationConfigViewState
  activeVideoGenerationConfig: VideoGenerationConfigViewState
  hatchPetAgentConfig: HatchPetAgentConfigView
  activeHatchPetAgentConfig: HatchPetAgentConfigView
  hatchPetAgentConfigDirty: boolean
  hatchPetAgentApiKeyDraft: string
  hatchPetAgentStatus: string
  hatchPetAgentCapabilityResult: HatchPetAgentCapabilityResult | null
  personaProfile: AiPersonaProfileViewState
  memoryProfile: AiMemoryProfileViewState
  personaDraft: {
    name: string
    identity: string
    tone: string
    speakingStyle: string
    relationshipToUser: string
    actionStyle: string
    coreTraitsText: string
    boundariesText: string
  }
  providerConfigDirty: boolean
  providerConfigChanges: string[]
  providerConfigValidationError: string
  connectionTestResult: AiConnectionTestResult | null
  chatModelDiscovery: ProviderModelDiscoveryResult | null
  chatModelDiscoveryStatus: string
  visionModelDiscovery: ProviderModelDiscoveryResult | null
  visionModelDiscoveryStatus: string
  imageProviderValidationError: string
  imageHealthResult: ImageGenerationHealthCheckResult | null
  imageModelDiscovery: ProviderModelDiscoveryResult | null
  imageModelDiscoveryStatus: string
  videoModelDiscovery: ProviderModelDiscoveryResult | null
  videoModelDiscoveryStatus: string
  imageTransparencyCompatibilityHint: string
  onChange: (partial: Partial<AiConfigViewState>) => void
  onChangeVision: (partial: Partial<VisionConfigViewState>) => void
  onChangeImageGeneration: (partial: Partial<ImageGenerationConfigViewState>) => void
  onChangeVideoGeneration: (partial: Partial<VideoGenerationConfigViewState>) => void
  onChangeHatchPetAgent: (partial: Partial<HatchPetAgentConfigView>) => void
  onSave: () => void | Promise<void>
  onSaveHatchPetAgentConfig: () => void | Promise<void>
  onSaveHatchPetAgentApiKey: () => void | Promise<void>
  onClearHatchPetAgentApiKey: () => void | Promise<void>
  onCheckHatchPetAgentCapability: () => void | Promise<void>
  onSaveApiKey: () => void | Promise<void>
  onSaveVisionApiKey: () => void | Promise<void>
  onClearVisionApiKey: () => void | Promise<void>
  onTest: () => void | Promise<void>
  onDiscoverAiModels: () => void | Promise<void>
  onDiscoverVisionModels: () => void | Promise<void>
  onSaveImageGeneration: () => void | Promise<void>
  onSaveVideoGeneration: () => void | Promise<void>
  onSavePersonaOverride: () => void | Promise<void>
  onResetPersonaOverride: () => void | Promise<void>
  onGeneratePersonaDraft: () => void | Promise<void>
  onApplyGeneratedPersonaDraft: () => void | Promise<void>
  onDismissGeneratedPersonaDraft: () => void | Promise<void>
  onSaveImageGenerationApiKey: () => void | Promise<void>
  onClearImageGenerationApiKey: () => void | Promise<void>
  onSaveVideoGenerationApiKey: () => void | Promise<void>
  onClearVideoGenerationApiKey: () => void | Promise<void>
  onCheckImageGenerationHealth: () => void | Promise<void>
  onDiscoverImageGenerationModels: () => void | Promise<void>
  onDiscoverVideoGenerationModels: () => void | Promise<void>
  onSendChat: () => void | Promise<void>
  saving: boolean
  status: string
  connectionStatus: string
  visionStatus: string
  imageStatus: string
  imageHealthStatus: string
  chatStatus: string
  hasUnsavedConfigChanges: boolean
  hasUnsavedApiKeyDraft: boolean
  hasUnsavedVisionApiKeyDraft: boolean
  hasUnsavedImageGenerationChanges: boolean
  hasUnsavedImageApiKeyDraft: boolean
  apiKeyDraft: string
  setApiKeyDraft: (value: string) => void
  visionApiKeyDraft: string
  setVisionApiKeyDraft: (value: string) => void
  imageApiKeyDraft: string
  setImageApiKeyDraft: (value: string) => void
  videoApiKeyDraft: string
  setVideoApiKeyDraft: (value: string) => void
  setHatchPetAgentApiKeyDraft: (value: string) => void
  onChangePersonaDraft: (partial: Partial<AiPaneProps['personaDraft']>) => void
  personaGenerationInstruction: string
  setPersonaGenerationInstruction: (value: string) => void
  generatedPersonaDraft: AiPersonaDraftViewState | null
  chatDraft: string
  setChatDraft: (value: string) => void
  chatMessages: ChatMessage[]
  petChatState: PetChatStateViewState
  traceSummary: AiTalkTraceSummaryViewState | null
  conversations: Array<Record<string, unknown>>
  conversationId: string
  conversationStatus: string
  onRefreshConversations: () => void | Promise<void>
  onSelectConversation: (conversationId: string) => void | Promise<void>
  onDeleteConversation: (conversationId: string) => void | Promise<void>
  chatting: boolean
  behavior: AiBehaviorConfig
  behaviorRulesText: string
  setBehaviorRulesText: (value: string) => void
  onChangeBehavior: (partial: Partial<AiBehaviorConfig>) => void
  onSaveBehavior: () => void | Promise<void>
  dryRunText: string
  setDryRunText: (value: string) => void
  dryRunResult: AiBehaviorResult | null
  onDryRunBehavior: () => void | Promise<void>
  replayDraft: string
  setReplayDraft: (value: string) => void
  replayResult: AiBehaviorResult | null
  behaviorStatus: string
  onReplayBehaviorDecision: () => void | Promise<void>
  traceDiagnosticsFilters: AiTalkTraceDiagnosticsFilters
  onChangeTraceDiagnosticsFilters: (partial: AiTalkTraceDiagnosticsFilters) => void
  onExportBehaviorDiagnostics: () => void | Promise<void>
  onExportAiTalkTraceDiagnostics: () => void | Promise<void>
  onClearBehaviorDecisions: () => void | Promise<void>
  onRefreshMemoryProfile: () => void | Promise<void>
  onDeleteMemory: (memoryId: string) => void | Promise<void>
  onClearPetPackMemories: () => void | Promise<void>
  onOpenDesktopChat: () => void | Promise<void>
  onOpenBubbleChat: () => void | Promise<void>
}

export function AiPane({
  config,
  activeConfig,
  imageGenerationConfig = defaultImageGenerationConfig,
  activeImageGenerationConfig = defaultImageGenerationConfig,
  videoGenerationConfig,
  activeVideoGenerationConfig,
  hatchPetAgentConfig,
  activeHatchPetAgentConfig,
  hatchPetAgentConfigDirty,
  hatchPetAgentApiKeyDraft,
  hatchPetAgentStatus,
  hatchPetAgentCapabilityResult,
  personaProfile,
  memoryProfile,
  personaDraft,
  providerConfigDirty,
  providerConfigChanges,
  providerConfigValidationError,
  connectionTestResult,
  chatModelDiscovery,
  chatModelDiscoveryStatus,
  visionModelDiscovery,
  visionModelDiscoveryStatus,
  imageProviderValidationError,
  imageHealthResult,
  imageModelDiscovery,
  imageModelDiscoveryStatus,
  videoModelDiscovery,
  videoModelDiscoveryStatus,
  imageTransparencyCompatibilityHint,
  onChange,
  onChangeVision,
  onChangeImageGeneration,
  onChangeVideoGeneration,
  onChangeHatchPetAgent,
  onSave,
  onSaveHatchPetAgentConfig,
  onSaveHatchPetAgentApiKey,
  onClearHatchPetAgentApiKey,
  onCheckHatchPetAgentCapability,
  onSaveApiKey,
  onSaveVisionApiKey,
  onClearVisionApiKey,
  onTest,
  onDiscoverAiModels,
  onDiscoverVisionModels,
  onSaveImageGeneration,
  onSaveVideoGeneration,
  onSavePersonaOverride,
  onResetPersonaOverride,
  onGeneratePersonaDraft,
  onApplyGeneratedPersonaDraft,
  onDismissGeneratedPersonaDraft,
  onSaveImageGenerationApiKey,
  onClearImageGenerationApiKey,
  onSaveVideoGenerationApiKey,
  onClearVideoGenerationApiKey,
  onCheckImageGenerationHealth,
  onDiscoverImageGenerationModels,
  onDiscoverVideoGenerationModels,
  onSendChat,
  saving,
  status,
  connectionStatus,
  visionStatus,
  imageStatus,
  imageHealthStatus,
  chatStatus,
  hasUnsavedConfigChanges,
  hasUnsavedApiKeyDraft,
  hasUnsavedVisionApiKeyDraft,
  hasUnsavedImageGenerationChanges,
  hasUnsavedImageApiKeyDraft,
  apiKeyDraft,
  setApiKeyDraft,
  visionApiKeyDraft,
  setVisionApiKeyDraft,
  imageApiKeyDraft,
  setImageApiKeyDraft,
  videoApiKeyDraft,
  setVideoApiKeyDraft,
  setHatchPetAgentApiKeyDraft,
  onChangePersonaDraft,
  personaGenerationInstruction,
  setPersonaGenerationInstruction,
  generatedPersonaDraft,
  chatDraft,
  setChatDraft,
  chatMessages,
  petChatState,
  traceSummary,
  conversations,
  conversationId,
  conversationStatus,
  onRefreshConversations,
  onSelectConversation,
  onDeleteConversation,
  chatting,
  behavior,
  behaviorRulesText,
  setBehaviorRulesText,
  onChangeBehavior,
  onSaveBehavior,
  dryRunText,
  setDryRunText,
  dryRunResult,
  onDryRunBehavior,
  replayDraft,
  setReplayDraft,
  replayResult,
  behaviorStatus,
  onReplayBehaviorDecision,
  traceDiagnosticsFilters,
  onChangeTraceDiagnosticsFilters,
  onExportBehaviorDiagnostics,
  onExportAiTalkTraceDiagnostics,
  onClearBehaviorDecisions,
  onRefreshMemoryProfile,
  onDeleteMemory,
  onClearPetPackMemories,
  onOpenDesktopChat,
  onOpenBubbleChat
}: AiPaneProps) {
  const hatchPetAgentApiKeyDraftReady = Boolean(hatchPetAgentApiKeyDraft.trim())
  const hatchPetAgentEffectiveHost = getProviderHostSummary(activeHatchPetAgentConfig.effectiveBaseUrl)
  const hatchPetAgentCapabilityTone = hatchPetAgentCapabilityResult?.ok ? 'ok' : 'error'
  const traceScopeLabel = (scopes: string[]) => scopes.length ? scopes.join(' / ') : 'none'
  const traceModeLabel = (summary: AiTalkTraceSummaryViewState) => (summary.result.streaming ? 'streaming' : 'standard')
  const traceStatusLabel = (summary: AiTalkTraceSummaryViewState) => summary.result.status || (summary.result.replyChars > 0 ? 'completed' : 'unknown')
  const traceLatencyLabel = (summary: AiTalkTraceSummaryViewState) => {
    const providerLatency = Number(summary.result.providerLatencyMs) || 0
    const elapsed = Number(summary.result.elapsedMs) || 0
    if (providerLatency > 0 && elapsed > 0) return `provider ${providerLatency}ms / total ${elapsed}ms`
    if (providerLatency > 0) return `provider ${providerLatency}ms`
    if (elapsed > 0) return `total ${elapsed}ms`
    return 'latency n/a'
  }

  return (
    <section className="pane ai-pane">
      <header className="pane-header">
        <div>
          <h1>AI</h1>
          <p>聊天 Provider 与模型配置</p>
        </div>
        <button type="button" className="ghost" onClick={onExportAiTalkTraceDiagnostics}>
          导出 AI Talk Trace
        </button>
      </header>

      <ProviderConfigSection
        config={config}
        activeConfig={activeConfig}
        imageGenerationConfig={imageGenerationConfig}
        activeImageGenerationConfig={activeImageGenerationConfig}
        videoGenerationConfig={videoGenerationConfig}
        activeVideoGenerationConfig={activeVideoGenerationConfig}
        videoRecommendedModels={VIDEO_RECOMMENDED_MODELS}
        providerConfigDirty={providerConfigDirty}
        providerConfigChanges={providerConfigChanges}
        providerConfigValidationError={providerConfigValidationError}
        connectionTestResult={connectionTestResult}
        chatModelDiscovery={chatModelDiscovery}
        chatModelDiscoveryStatus={chatModelDiscoveryStatus}
        visionModelDiscovery={visionModelDiscovery}
        visionModelDiscoveryStatus={visionModelDiscoveryStatus}
        imageProviderValidationError={imageProviderValidationError}
        imageHealthResult={imageHealthResult}
        imageModelDiscovery={imageModelDiscovery}
        imageModelDiscoveryStatus={imageModelDiscoveryStatus}
        videoModelDiscovery={videoModelDiscovery}
        videoModelDiscoveryStatus={videoModelDiscoveryStatus}
        imageTransparencyCompatibilityHint={imageTransparencyCompatibilityHint}
        saving={saving}
        connectionStatus={connectionStatus}
        visionStatus={visionStatus}
        imageStatus={imageStatus}
        imageHealthStatus={imageHealthStatus}
        hasUnsavedConfigChanges={hasUnsavedConfigChanges}
        hasUnsavedApiKeyDraft={hasUnsavedApiKeyDraft}
        hasUnsavedVisionApiKeyDraft={hasUnsavedVisionApiKeyDraft}
        hasUnsavedImageGenerationChanges={hasUnsavedImageGenerationChanges}
        hasUnsavedImageApiKeyDraft={hasUnsavedImageApiKeyDraft}
        apiKeyDraft={apiKeyDraft}
        setApiKeyDraft={setApiKeyDraft}
        visionApiKeyDraft={visionApiKeyDraft}
        setVisionApiKeyDraft={setVisionApiKeyDraft}
        imageApiKeyDraft={imageApiKeyDraft}
        setImageApiKeyDraft={setImageApiKeyDraft}
        videoApiKeyDraft={videoApiKeyDraft}
        setVideoApiKeyDraft={setVideoApiKeyDraft}
        onChange={onChange}
        onChangeVision={onChangeVision}
        onChangeImageGeneration={onChangeImageGeneration}
        onChangeVideoGeneration={onChangeVideoGeneration}
        onSave={onSave}
        onSaveApiKey={onSaveApiKey}
        onSaveVisionApiKey={onSaveVisionApiKey}
        onClearVisionApiKey={onClearVisionApiKey}
        onTest={onTest}
        onDiscoverAiModels={onDiscoverAiModels}
        onDiscoverVisionModels={onDiscoverVisionModels}
        onSaveImageGeneration={onSaveImageGeneration}
        onSaveVideoGeneration={onSaveVideoGeneration}
        onSaveImageGenerationApiKey={onSaveImageGenerationApiKey}
        onClearImageGenerationApiKey={onClearImageGenerationApiKey}
        onSaveVideoGenerationApiKey={onSaveVideoGenerationApiKey}
        onClearVideoGenerationApiKey={onClearVideoGenerationApiKey}
        onCheckImageGenerationHealth={onCheckImageGenerationHealth}
        onDiscoverImageGenerationModels={onDiscoverImageGenerationModels}
        onDiscoverVideoGenerationModels={onDiscoverVideoGenerationModels}
      />

      <CollapsibleAiSection
        title="Hatch Pet Agent"
        note="配置质量优先角色生成所需的规划、评价模型和安全预算"
        defaultOpen
      >
        <div className="provider-capability-card provider-capability-body" data-testid="hatch-pet-agent-card">
          <div className="provider-card-header">
            <div>
              <h3>Hatch Pet Agent</h3>
              <p>质量优先角色生成会在创建 run 前检查此模型的结构化工具能力，并用它规划角色和评价候选；关闭或未就绪时不会启动角色生成。人工审批、导入和激活仍由用户明确执行。</p>
            </div>
            <div className="provider-card-actions">
              <button type="button" className="primary" onClick={onSaveHatchPetAgentConfig} disabled={saving || !hatchPetAgentConfigDirty}>
                {saving ? '保存中' : '保存 Agent 配置'}
              </button>
              <button type="button" className="ghost" onClick={onCheckHatchPetAgentCapability} disabled={saving}>
                Capability check
              </button>
            </div>
          </div>

          <div className="provider-status-strip">
            <ProviderStatusItem label="Execution mode" value="Shadow" tone="ok" />
            <ProviderStatusItem label="Config source" value={activeHatchPetAgentConfig.configMode === 'override' ? 'Dedicated model' : 'Follow chat model'} />
            <ProviderStatusItem label="Effective endpoint" value={hatchPetAgentEffectiveHost} />
            <ProviderStatusItem label="Effective model" value={activeHatchPetAgentConfig.effectiveModel || '未设置'} tone={activeHatchPetAgentConfig.hasApiKey ? 'ok' : 'warn'} />
          </div>

          <div className="section provider-summary">
            <div className="field-row">
              <div>
                <div className="field-label">Enabled</div>
                <div className="field-note">关闭时质量优先角色生成会在创建 run 前停止；单动作生成仍可独立使用。</div>
              </div>
              <Toggle
                ariaLabel="Enable Hatch Pet Agent"
                checked={hatchPetAgentConfig.enabled}
                onChange={(enabled) => onChangeHatchPetAgent({ enabled })}
              />
            </div>

            <div className="field-row">
              <div>
                <div className="field-label">Model source</div>
                <div className="field-note">跟随聊天模型会复用已保存的聊天 Provider；Dedicated model 使用下面的专用配置。</div>
              </div>
              <div className="segmented" role="group" aria-label="Hatch Pet Agent model source">
                <button
                  type="button"
                  className={hatchPetAgentConfig.configMode === 'follow-chat' ? 'active' : ''}
                  onClick={() => onChangeHatchPetAgent({ configMode: 'follow-chat' })}
                >
                  Follow chat model
                </button>
                <button
                  type="button"
                  className={hatchPetAgentConfig.configMode === 'override' ? 'active' : ''}
                  onClick={() => onChangeHatchPetAgent({ configMode: 'override' })}
                >
                  Dedicated model
                </button>
              </div>
            </div>

            <div className="readonly-row">
              <strong>Execution mode</strong>
              <div className="provider-inline-summary">
                <span className="provider-model-source-badge provider-model-source-cached">Shadow</span>
                <span>只记录建议，不改变固定生成流程。</span>
              </div>
            </div>

            {hatchPetAgentConfig.configMode === 'override' ? (
              <details className="provider-disclosure" open>
                <summary>Dedicated model</summary>
                <div className="provider-disclosure-body">
                  <label className="field-row">
                    <span className="field-label">Provider</span>
                    <select
                      className="text-input"
                      value={hatchPetAgentConfig.provider}
                      onChange={(event) => onChangeHatchPetAgent({ provider: event.target.value })}
                    >
                      <option value="openai-compatible">OpenAI compatible</option>
                    </select>
                  </label>

                  <label className="field-row">
                    <span className="field-label">Base URL</span>
                    <input
                      aria-label="Hatch Pet Agent Base URL"
                      className="text-input"
                      value={hatchPetAgentConfig.baseUrl}
                      onChange={(event) => onChangeHatchPetAgent({ baseUrl: event.target.value })}
                    />
                  </label>

                  <label className="field-row">
                    <span className="field-label">Model</span>
                    <input
                      aria-label="Hatch Pet Agent Model"
                      className="text-input"
                      value={hatchPetAgentConfig.model}
                      onChange={(event) => onChangeHatchPetAgent({ model: event.target.value })}
                    />
                  </label>

                  <div className="field-row">
                    <div>
                      <div className="field-label">API Key</div>
                      <div className="field-note">{hatchPetAgentConfig.hasApiKey ? '专用密钥已保存' : '专用密钥未保存'} · secret ref 只读</div>
                    </div>
                    <div className="inline-action">
                      <input
                        aria-label="Hatch Pet Agent API Key"
                        className="text-input"
                        type="password"
                        value={hatchPetAgentApiKeyDraft}
                        placeholder={hatchPetAgentConfig.hasApiKey ? '输入新密钥覆盖' : '输入专用 API Key'}
                        onChange={(event) => setHatchPetAgentApiKeyDraft(event.target.value)}
                      />
                      <button type="button" className="ghost" onClick={onSaveHatchPetAgentApiKey} disabled={saving || !hatchPetAgentApiKeyDraftReady}>
                        保存密钥
                      </button>
                      <button type="button" className="danger-text" onClick={onClearHatchPetAgentApiKey} disabled={saving || !hatchPetAgentConfig.hasApiKey}>
                        清除
                      </button>
                    </div>
                  </div>

                  <div className="readonly-row">
                    <strong>Secret reference</strong>
                    <code>{hatchPetAgentConfig.apiKeyRef}</code>
                  </div>
                </div>
              </details>
            ) : (
              <div className="provider-feedback" data-testid="hatch-pet-agent-follow-chat">
                <strong>Follow chat model</strong>
                <span>当前继承：{activeHatchPetAgentConfig.effectiveProvider} · {activeHatchPetAgentConfig.effectiveBaseUrl} · {activeHatchPetAgentConfig.effectiveModel}</span>
                <span>API Key 仍由 OpenPet host 管理，renderer 不读取或保存聊天密钥值。</span>
              </div>
            )}

            <details className="provider-disclosure" open>
              <summary>Budgets</summary>
              <div className="provider-disclosure-body">
                <label className="field-row">
                  <span className="field-label">Identity regenerations</span>
                  <input
                    className="text-input"
                    type="number"
                    min={0}
                    max={3}
                    value={hatchPetAgentConfig.budgets.maxIdentityRegenerations}
                    onChange={(event) => onChangeHatchPetAgent({ budgets: { ...hatchPetAgentConfig.budgets, maxIdentityRegenerations: Number(event.target.value) } })}
                  />
                </label>
                <label className="field-row">
                  <span className="field-label">Action attempts per action</span>
                  <input
                    className="text-input"
                    type="number"
                    min={1}
                    max={6}
                    value={hatchPetAgentConfig.budgets.maxActionAttemptsPerAction}
                    onChange={(event) => onChangeHatchPetAgent({ budgets: { ...hatchPetAgentConfig.budgets, maxActionAttemptsPerAction: Number(event.target.value) } })}
                  />
                </label>
                <label className="field-row">
                  <span className="field-label">Evaluation attempts per artifact</span>
                  <input
                    className="text-input"
                    type="number"
                    min={1}
                    max={3}
                    value={hatchPetAgentConfig.budgets.maxEvaluationAttemptsPerArtifact}
                    onChange={(event) => onChangeHatchPetAgent({ budgets: { ...hatchPetAgentConfig.budgets, maxEvaluationAttemptsPerArtifact: Number(event.target.value) } })}
                  />
                </label>
                <label className="field-row">
                  <span className="field-label">Evaluator-call budget</span>
                  <input
                    className="text-input"
                    type="number"
                    min={1}
                    max={400}
                    step={1}
                    value={hatchPetAgentConfig.budgets.maxEvaluatorCalls}
                    onChange={(event) => onChangeHatchPetAgent({ budgets: { ...hatchPetAgentConfig.budgets, maxEvaluatorCalls: Number(event.target.value) } })}
                  />
                </label>
                <label className="field-row">
                  <span className="field-label">Provider-call budget</span>
                  <input
                    className="text-input"
                    type="number"
                    min={1}
                    max={400}
                    value={hatchPetAgentConfig.budgets.maxProviderCalls}
                    onChange={(event) => onChangeHatchPetAgent({ budgets: { ...hatchPetAgentConfig.budgets, maxProviderCalls: Number(event.target.value) } })}
                  />
                </label>
                <label className="field-row">
                  <span className="field-label">Time budget (ms)</span>
                  <input
                    className="text-input"
                    type="number"
                    min={60000}
                    max={14400000}
                    step={60000}
                    value={hatchPetAgentConfig.budgets.maxElapsedMs}
                    onChange={(event) => onChangeHatchPetAgent({ budgets: { ...hatchPetAgentConfig.budgets, maxElapsedMs: Number(event.target.value) } })}
                  />
                </label>
                <label className="field-row">
                  <div>
                    <div className="field-label">Estimated cost budget (USD)</div>
                    <div className="field-note">留空表示不设置估算成本上限。</div>
                  </div>
                  <input
                    className="text-input"
                    type="number"
                    min={0.01}
                    max={10000}
                    step={0.01}
                    value={hatchPetAgentConfig.budgets.maxEstimatedCost ?? ''}
                    onChange={(event) => onChangeHatchPetAgent({ budgets: { ...hatchPetAgentConfig.budgets, maxEstimatedCost: event.target.value === '' ? null : Number(event.target.value) } })}
                  />
                </label>
              </div>
            </details>

            <div className="field-row">
              <div>
                <div className="field-label">Identity checkpoint</div>
                <div className="field-note">在动作阶段前要求身份人工复查；Shadow 仍不会自行批准或改变生成。</div>
              </div>
              <Toggle
                ariaLabel="Require identity checkpoint before actions"
                checked={hatchPetAgentConfig.requireIdentityReviewBeforeActions}
                onChange={(requireIdentityReviewBeforeActions) => onChangeHatchPetAgent({ requireIdentityReviewBeforeActions })}
              />
            </div>

            {hatchPetAgentConfigDirty ? (
              <div className="provider-warning" data-testid="hatch-pet-agent-dirty">
                Hatch Pet Agent 有未保存配置；capability check 只使用已保存配置。
              </div>
            ) : null}

            {(hatchPetAgentStatus || hatchPetAgentCapabilityResult) ? (
              <div className={`provider-feedback ${hatchPetAgentCapabilityResult ? hatchPetAgentCapabilityTone : ''}`.trim()} data-testid="hatch-pet-agent-status" aria-live="polite">
                <strong>Hatch Pet Agent status</strong>
                {hatchPetAgentStatus ? <span>{hatchPetAgentStatus}</span> : null}
                {hatchPetAgentCapabilityResult ? (
                  <span>
                    {hatchPetAgentCapabilityResult.ok ? 'Supported' : 'Unsupported'} · {hatchPetAgentCapabilityResult.provider} · {hatchPetAgentCapabilityResult.model} · {hatchPetAgentCapabilityResult.elapsedMs}ms · {hatchPetAgentCapabilityResult.code}
                  </span>
                ) : null}
              </div>
            ) : null}
          </div>
        </div>
      </CollapsibleAiSection>

      <MemorySection
        memoryProfile={memoryProfile}
        petChatState={petChatState}
        traceDiagnosticsFilters={traceDiagnosticsFilters}
        saving={saving}
        onRefreshMemoryProfile={onRefreshMemoryProfile}
        onExportAiTalkTraceDiagnostics={onExportAiTalkTraceDiagnostics}
        onClearPetPackMemories={onClearPetPackMemories}
        onChangeTraceDiagnosticsFilters={onChangeTraceDiagnosticsFilters}
        onDeleteMemory={onDeleteMemory}
      />

      <PersonaOverrideSection
        personaProfile={personaProfile}
        personaDraft={personaDraft}
        personaGenerationInstruction={personaGenerationInstruction}
        generatedPersonaDraft={generatedPersonaDraft}
        saving={saving}
        onChangePersonaDraft={onChangePersonaDraft}
        setPersonaGenerationInstruction={setPersonaGenerationInstruction}
        onSavePersonaOverride={onSavePersonaOverride}
        onResetPersonaOverride={onResetPersonaOverride}
        onGeneratePersonaDraft={onGeneratePersonaDraft}
        onApplyGeneratedPersonaDraft={onApplyGeneratedPersonaDraft}
        onDismissGeneratedPersonaDraft={onDismissGeneratedPersonaDraft}
      />

      {status ? <div className="status-line" data-testid="ai-status-line">{status}</div> : null}

      <BehaviorSection
        behavior={behavior}
        behaviorRulesText={behaviorRulesText}
        setBehaviorRulesText={setBehaviorRulesText}
        onChangeBehavior={onChangeBehavior}
        onSaveBehavior={onSaveBehavior}
        dryRunText={dryRunText}
        setDryRunText={setDryRunText}
        dryRunResult={dryRunResult}
        onDryRunBehavior={onDryRunBehavior}
        replayDraft={replayDraft}
        setReplayDraft={setReplayDraft}
        replayResult={replayResult}
        behaviorStatus={behaviorStatus}
        onReplayBehaviorDecision={onReplayBehaviorDecision}
        onExportBehaviorDiagnostics={onExportBehaviorDiagnostics}
        onClearBehaviorDecisions={onClearBehaviorDecisions}
        saving={saving}
      />

      <CollapsibleAiSection title="聊天" note="默认在这里和宠物对话；需要长历史时可打开扩展聊天面板">
        <div className="chat-panel">
          {chatStatus ? (
            <div className="provider-feedback" data-testid="ai-chat-status" aria-live="polite">
              <strong>聊天状态</strong>
              <span>{chatStatus}</span>
            </div>
          ) : null}
          <div className="chat-meta-bar">
            <div>
              <strong>{petChatState.petPack.displayName || '当前宠物'}</strong>
              <span>
                {petChatState.ai.ready
                  ? `${petChatState.ai.provider} · ${petChatState.ai.model}`
                  : (petChatState.ai.reason || '请先配置 AI Provider')}
              </span>
            </div>
            <div className="inline-action">
              <button type="button" className="ghost" onClick={onOpenBubbleChat}>
                打开默认气泡聊天
              </button>
              <button type="button" className="ghost" onClick={onOpenDesktopChat}>
                打开扩展聊天面板
              </button>
            </div>
          </div>
          {petChatState.bubble.text ? (
            <div className="chat-bubble-preview" data-testid="ai-chat-bubble-preview">
              <strong>宠物当前气泡</strong>
              <span>{petChatState.bubble.text}</span>
            </div>
          ) : null}
          <div className="readonly-row ai-conversation-toolbar" data-testid="ai-conversation-toolbar">
            <label className="provider-model-filter">
              <span className="field-label">当前宠物会话</span>
              <select
                className="text-input"
                aria-label="当前宠物会话"
                value={conversationId}
                onChange={(event) => void onSelectConversation(event.target.value)}
              >
                <option value={petChatState.conversationId || ''}>主会话</option>
                {conversations.filter((conversation) => String(conversation.conversationId || '') !== String(petChatState.conversationId || '')).map((conversation) => {
                  const id = String(conversation.conversationId || '')
                  const title = String(conversation.title || id || '会话')
                  const count = Number(conversation.messageCount || 0)
                  return <option key={id} value={id}>{title} · {count} 条</option>
                })}
              </select>
            </label>
            <div className="inline-action">
              <button type="button" className="ghost" onClick={onRefreshConversations} disabled={saving || chatting}>刷新会话</button>
              <button
                type="button"
                className="danger-text"
                onClick={() => void onDeleteConversation(conversationId)}
                disabled={saving || chatting || !conversationId || conversationId === petChatState.conversationId}
              >
                删除会话
              </button>
            </div>
            {conversationStatus ? <span data-testid="ai-conversation-status" aria-live="polite">{conversationStatus}</span> : null}
          </div>
          <div className="section" data-testid="ai-trace-summary">
            <div className="readonly-row">
              <strong>当前 Trace</strong>
              {traceSummary ? (
                <span>
                  {traceSummary.conversation.petPackDisplayName || traceSummary.conversation.petPackId || 'Unknown pet'}
                  {' · '}
                  {traceSummary.conversation.conversationId || 'no-conversation'}
                </span>
              ) : <span>暂无 AI Talk trace</span>}
            </div>
            <div className="readonly-row">
              <strong>Provider</strong>
              <span>
                {traceSummary
                  ? `${traceSummary.provider.provider || 'unknown'} · ${traceSummary.provider.baseUrl || 'n/a'} · ${traceSummary.provider.model || 'n/a'}`
                  : 'n/a'}
              </span>
            </div>
            <div className="readonly-row">
              <strong>请求摘要</strong>
              <span>
                {traceSummary
                  ? `消息数 ${traceSummary.request.messagesCount} · history ${traceSummary.request.historyCount} · tools ${traceSummary.request.toolsCount} · recent pet activity ${traceSummary.request.recentPetActivityCount}`
                  : '暂无请求摘要'}
              </span>
            </div>
            <div className="readonly-row">
              <strong>记忆摘要</strong>
              <span>
                {traceSummary
                  ? `injected ${traceSummary.memory.injectedCount} (${traceScopeLabel(traceSummary.memory.injectedScopes)}) · used ${traceSummary.memory.usedCount} (${traceScopeLabel(traceSummary.memory.usedScopes)})`
                  : '暂无记忆注入'}
              </span>
            </div>
            <div className="readonly-row">
              <strong>行为摘要</strong>
              <span>
                {traceSummary
                  ? `intent ${traceSummary.behavior.providerIntent?.intent || 'none'} · final ${traceSummary.behavior.finalDecision?.actionId || 'none'} · display ${traceSummary.result.displayMode || 'auto'}`
                  : '暂无行为结果'}
              </span>
            </div>
            <div className="readonly-row">
              <strong>结果摘要</strong>
              <span>
                {traceSummary
                  ? `reply chars ${traceSummary.result.replyChars} · persisted ${traceSummary.result.persistedMessageCount} · bubble segments ${traceSummary.result.bubbleSegmentCount}`
                  : '暂无结果摘要'}
              </span>
            </div>
            <div className="readonly-row">
              <strong>流式摘要</strong>
              <span>
                {traceSummary
                  ? [
                      `mode ${traceModeLabel(traceSummary)}`,
                      `status ${traceStatusLabel(traceSummary)}`,
                      `chunks ${traceSummary.result.chunkCount}`,
                      `partial chars ${traceSummary.result.partialReplyChars}`,
                      traceLatencyLabel(traceSummary),
                      `finish ${traceSummary.result.finishReason || 'n/a'}`,
                      `cancel ${traceSummary.result.cancelReason || 'none'}`,
                      `memory job ${traceSummary.result.memoryExtractionScheduled ? 'scheduled' : 'none'}`,
                      `behavior job ${traceSummary.result.behaviorDecisionScheduled ? 'scheduled' : 'none'}`
                    ].join(' · ')
                  : '暂无流式状态'}
              </span>
            </div>
          </div>
          <div className="readonly-row" data-testid="ai-bubble-chat-state">
            <strong>默认气泡聊天</strong>
            <span>{petChatState.bubbleChat.visible ? '当前已显示' : '当前未显示'}</span>
          </div>
          <div className="chat-transcript" aria-live="polite">
            {chatMessages.length === 0 ? (
              <div className="empty-chat">暂无对话</div>
            ) : chatMessages.map((message, index) => (
              <div className={`chat-message ${message.role}`} key={`${message.role}-${index}`}>
                <strong>{message.role === 'user' ? 'You' : 'Pet'}</strong>
                <span>{message.content}</span>
              </div>
            ))}
          </div>
          <div className="chat-input-row">
            <textarea
              className="text-input textarea chat-composer"
              value={chatDraft}
              placeholder="说点什么"
              onChange={(event) => setChatDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.shiftKey) {
                  event.preventDefault()
                  onSendChat()
                }
              }}
              disabled={!petChatState.ai.ready || chatting}
            />
            <button type="button" className="primary" onClick={onSendChat} disabled={!chatDraft.trim() || chatting || !petChatState.ai.ready}>
              {chatting ? '发送中' : '发送'}
            </button>
          </div>
        </div>
      </CollapsibleAiSection>
    </section>
  )
}
