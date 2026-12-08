import type {
  AiConfigViewState,
  AiConnectionTestResult,
  ImageGenerationConfigViewState,
  ImageGenerationHealthCheckResult,
  ProviderModelDiscoveryResult,
  VideoGenerationConfigViewState,
  VisionConfigViewState
} from '@openpet/shared/src/openpet-contracts.ts'
import { Toggle } from '../../components/Toggle.tsx'
import {
  CollapsibleAiSection,
  ImageUsageSummary,
  ModelDiscoveryFeedback,
  ProviderCapabilityPanelSummary,
  ProviderModelSelector,
  ProviderStatusItem
} from './ProviderControls.tsx'
import {
  chatProviderPresets,
  describeChatModelCompatibility,
  describeImageModelCompatibility,
  detailedChatProviderPresets,
  getProviderHostSummary,
  imageProviderPresets,
  quickChatProviderPresets
} from './presets.ts'

export type ProviderConfigSectionProps = {
  config: AiConfigViewState
  activeConfig: AiConfigViewState
  imageGenerationConfig: ImageGenerationConfigViewState
  activeImageGenerationConfig: ImageGenerationConfigViewState
  videoGenerationConfig: VideoGenerationConfigViewState
  activeVideoGenerationConfig: VideoGenerationConfigViewState
  videoRecommendedModels: string[]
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
  saving: boolean
  connectionStatus: string
  visionStatus: string
  imageStatus: string
  imageHealthStatus: string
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
  onChange: (partial: Partial<AiConfigViewState>) => void
  onChangeVision: (partial: Partial<VisionConfigViewState>) => void
  onChangeImageGeneration: (partial: Partial<ImageGenerationConfigViewState>) => void
  onChangeVideoGeneration: (partial: Partial<VideoGenerationConfigViewState>) => void
  onSave: () => void | Promise<void>
  onSaveApiKey: () => void | Promise<void>
  onSaveVisionApiKey: () => void | Promise<void>
  onClearVisionApiKey: () => void | Promise<void>
  onTest: () => void | Promise<void>
  onDiscoverAiModels: () => void | Promise<void>
  onDiscoverVisionModels: () => void | Promise<void>
  onSaveImageGeneration: () => void | Promise<void>
  onSaveVideoGeneration: () => void | Promise<void>
  onSaveImageGenerationApiKey: () => void | Promise<void>
  onClearImageGenerationApiKey: () => void | Promise<void>
  onSaveVideoGenerationApiKey: () => void | Promise<void>
  onClearVideoGenerationApiKey: () => void | Promise<void>
  onCheckImageGenerationHealth: () => void | Promise<void>
  onDiscoverImageGenerationModels: () => void | Promise<void>
  onDiscoverVideoGenerationModels: () => void | Promise<void>
}

export function ProviderConfigSection({
  config,
  activeConfig,
  imageGenerationConfig,
  activeImageGenerationConfig,
  videoGenerationConfig,
  activeVideoGenerationConfig,
  videoRecommendedModels,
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
  saving,
  connectionStatus,
  visionStatus,
  imageStatus,
  imageHealthStatus,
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
  onChange,
  onChangeVision,
  onChangeImageGeneration,
  onChangeVideoGeneration,
  onSave,
  onSaveApiKey,
  onSaveVisionApiKey,
  onClearVisionApiKey,
  onTest,
  onDiscoverAiModels,
  onDiscoverVisionModels,
  onSaveImageGeneration,
  onSaveVideoGeneration,
  onSaveImageGenerationApiKey,
  onClearImageGenerationApiKey,
  onSaveVideoGenerationApiKey,
  onClearVideoGenerationApiKey,
  onCheckImageGenerationHealth,
  onDiscoverImageGenerationModels,
  onDiscoverVideoGenerationModels
}: ProviderConfigSectionProps) {
  const saveDisabled = saving || Boolean(providerConfigValidationError)
  const imageSaveDisabled = saving || Boolean(imageProviderValidationError)
  const videoSaveDisabled = saving || !videoGenerationConfig?.baseUrl.trim() || !videoGenerationConfig?.model.trim()
  const apiKeyDraftReady = Boolean(apiKeyDraft.trim())
  const visionApiKeyDraftReady = Boolean(visionApiKeyDraft.trim())
  const visionConfigChanges = providerConfigChanges.filter((item) => item.startsWith('Vision'))
  const draftSummary = [
    hasUnsavedConfigChanges ? '配置草稿未保存' : '',
    hasUnsavedApiKeyDraft ? '密钥草稿未保存' : ''
  ].filter(Boolean).join(' · ')
  const visionDraftSummary = [
    visionConfigChanges.length ? visionConfigChanges.join(' / ') : '',
    hasUnsavedVisionApiKeyDraft ? 'Vision 密钥草稿未保存' : ''
  ].filter(Boolean).join(' · ')
  const imageDraftSummary = [
    hasUnsavedImageGenerationChanges ? '图片配置草稿未保存' : '',
    hasUnsavedImageApiKeyDraft ? '图片密钥草稿未保存' : ''
  ].filter(Boolean).join(' · ')
  const imageModelCompatibility = describeImageModelCompatibility(imageGenerationConfig.baseUrl, imageGenerationConfig.model)
  const chatModelCompatibility = describeChatModelCompatibility(config.baseUrl, config.model)
  const chatRecommendedModels = chatProviderPresets
    .map((preset) => String(preset.model || '').trim())
    .filter(Boolean)
  const visionRecommendedModels = Array.from(new Set(['gpt-4.1-mini', 'gpt-4o', 'gpt-4o-mini', ...chatRecommendedModels]))
  const imageRecommendedModels = imageProviderPresets
    .map((preset) => String(preset.model || '').trim())
    .filter(Boolean)
  const hasUnsavedChatProbeInputs = hasUnsavedConfigChanges || hasUnsavedApiKeyDraft
  const hasUnsavedVisionProbeInputs = hasUnsavedConfigChanges || hasUnsavedVisionApiKeyDraft
  const hasUnsavedImageProbeInputs = hasUnsavedImageGenerationChanges || hasUnsavedImageApiKeyDraft
  const chatConnectionHasPartialProbeIssue = Boolean(
    connectionTestResult?.ok
    && ['timed_out', 'failed', 'rate_limited', 'provider_unavailable'].includes(String(connectionTestResult.modelsProbe || ''))
  )
  const chatModelDiscoverySummary = [
    chatModelDiscoveryStatus,
    chatModelDiscovery?.models?.length ? `models: ${chatModelDiscovery.models.join(', ')}` : '',
    hasUnsavedChatProbeInputs && (chatModelDiscoveryStatus || chatModelDiscovery) ? '仍对应已保存配置' : ''
  ].filter(Boolean).join(' · ')
  const imageModelDiscoverySummary = [
    imageModelDiscoveryStatus,
    imageModelDiscovery?.models?.length ? `models: ${imageModelDiscovery.models.join(', ')}` : '',
    hasUnsavedImageProbeInputs && (imageModelDiscoveryStatus || imageModelDiscovery) ? '仍对应已保存配置' : ''
  ].filter(Boolean).join(' · ')
  const videoModelDiscoverySummary = [
    videoModelDiscoveryStatus,
    videoModelDiscovery?.models?.length ? `models: ${videoModelDiscovery.models.join(', ')}` : ''
  ].filter(Boolean).join(' · ')
  const activeChatHostSummary = getProviderHostSummary(activeConfig.baseUrl)
  const activeVisionHostSummary = getProviderHostSummary(activeConfig.vision.effectiveBaseUrl)
  const activeImageHostSummary = getProviderHostSummary(activeImageGenerationConfig.baseUrl)
  const chatConnectionSummary = connectionTestResult
    ? ((connectionTestResult.ok && !chatConnectionHasPartialProbeIssue) ? '最近测试通过' : '最近测试失败')
    : (connectionStatus || '尚未测试')
  const imageHealthSummary = imageHealthResult
    ? (imageHealthResult.ok ? '最近健康检查通过' : '最近健康检查失败')
    : (imageHealthStatus || '尚未检查')

  const applyChatProviderPreset = (preset: typeof chatProviderPresets[number]) => onChange({
    provider: 'openai-compatible',
    baseUrl: preset.baseUrl,
    ...(preset.model ? { model: preset.model } : {})
  })

  const applyImageProviderPreset = (preset: typeof imageProviderPresets[number]) => onChangeImageGeneration({
    provider: 'openai-compatible',
    baseUrl: preset.baseUrl,
    ...(preset.model ? { model: preset.model } : {}),
    timeoutMs: preset.timeoutMs,
    maxConcurrentJobs: preset.maxConcurrentJobs
  })

  return (
    <CollapsibleAiSection title="模型 Provider" note="统一管理聊天与图片生成模型；本地、代理、云端都使用 Base URL + API Key + Model" defaultOpen>
      <div className="provider-hub" data-testid="ai-provider-hub">
        <div className="provider-hub-intro">
          <div>
            <strong>Provider 总览</strong>
            <span>OpenPet 把模型能力拆成两张卡：聊天模型负责宠物对话，图片模型负责 Creator Studio 生成。两者都必须显式配置 Base URL、API Key 和 Model，不再区分本地/cloud 模式。</span>
          </div>
          <div className="provider-hub-badges" aria-label="Provider capability summary">
            <ProviderStatusItem label="聊天模型" value={activeConfig.model || '未设置'} tone={activeConfig.hasApiKey ? 'ok' : 'warn'} />
            <ProviderStatusItem label="图片模型" value={activeImageGenerationConfig.model || '未设置'} tone={activeImageGenerationConfig.hasApiKey ? 'ok' : 'warn'} />
            <ProviderStatusItem
              label="聊天连接"
              value={chatConnectionSummary}
              tone={(connectionTestResult?.ok && !chatConnectionHasPartialProbeIssue) ? 'ok' : 'warn'}
            />
            <ProviderStatusItem label="图片健康" value={imageHealthSummary} tone={imageHealthResult?.ok ? 'ok' : 'default'} />
          </div>
        </div>

        <div className="provider-capability-grid">
          <details className="provider-capability-card provider-capability-panel" data-testid="chat-provider-card" open>
            <ProviderCapabilityPanelSummary
              title="聊天模型"
              description="用于宠物气泡聊天、扩展聊天面板、人格生成、记忆抽取和行为编排。"
              hostSummary={activeChatHostSummary}
              modelSummary={activeConfig.model}
              draftSummary={draftSummary}
              hasApiKey={activeConfig.hasApiKey}
            />
            <div className="provider-capability-body">
              <div className="section provider-summary provider-core-summary" data-testid="ai-provider-summary">
                {providerConfigDirty ? (
                  <div className="provider-warning" data-testid="ai-provider-dirty-warning">
                    <strong>未保存修改：</strong> {providerConfigChanges.join(' / ') || 'Provider 草稿'}
                    <br />
                    保存只写入配置；测试只检查已保存配置，不会偷用草稿。
                  </div>
                ) : null}
                {providerConfigValidationError ? (
                  <div className="provider-warning error" data-testid="ai-provider-validation-error">{providerConfigValidationError}</div>
                ) : null}

                <label className="field-row">
                  <span className="field-label">Base URL</span>
                  <input
                    aria-label="聊天 Base URL"
                    className="text-input"
                    value={config.baseUrl}
                    onChange={(event) => onChange({ baseUrl: event.target.value })}
                  />
                </label>

                <div className="field-row">
                  <span className="field-label">Model</span>
                  <ProviderModelSelector
                    ariaLabel="聊天 Model"
                    currentModel={config.model}
                    cachedCatalog={activeConfig.modelCatalog}
                    recommendedModels={chatRecommendedModels}
                    saving={saving}
                    statusText={chatModelDiscoveryStatus}
                    onSelectModel={(model) => onChange({ model })}
                    onRefreshModels={onDiscoverAiModels}
                  />
                </div>

                <div className="field-row">
                  <div>
                    <div className="field-label">API Key</div>
                    <div className="field-note">{config.hasApiKey ? '已保存' : '未保存'}</div>
                  </div>
                  <div className="inline-action">
                    <input
                      aria-label="聊天 API Key"
                      className="text-input"
                      type="password"
                      value={apiKeyDraft}
                      placeholder={config.hasApiKey ? '输入新密钥覆盖' : '输入 API Key'}
                      onChange={(event) => setApiKeyDraft(event.target.value)}
                    />
                    <button type="button" className="ghost" aria-label="保存聊天密钥" onClick={onSaveApiKey} disabled={!apiKeyDraftReady || saving}>
                      保存
                    </button>
                  </div>
                </div>

                <div className="provider-card-actions provider-card-actions-inline">
                  <button type="button" className="primary" aria-label="保存聊天 Provider" onClick={onSave} disabled={saveDisabled}>
                    {saving ? '保存中' : '保存'}
                  </button>
                  <div className="provider-card-secondary-actions">
                    <button type="button" className="ghost" aria-label="测试已保存配置" onClick={onTest} disabled={saving}>
                      测试
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </details>

          <details className="provider-capability-card provider-capability-panel" data-testid="image-provider-card" open>
            <ProviderCapabilityPanelSummary
              title="图片模型"
              description="用于 Creator Studio 生成宠物立绘、动作帧和导入前图片资产。"
              hostSummary={activeImageHostSummary}
              modelSummary={activeImageGenerationConfig.model}
              draftSummary={imageDraftSummary}
              hasApiKey={activeImageGenerationConfig.hasApiKey}
            />
            <div className="provider-capability-body">
              <div className="section provider-core-summary">
                {imageProviderValidationError ? (
                  <div className="provider-warning error">{imageProviderValidationError}</div>
                ) : null}

                <label className="field-row">
                  <span className="field-label">Base URL</span>
                  <input
                    aria-label="图片 Base URL"
                    className="text-input"
                    value={imageGenerationConfig.baseUrl}
                    onChange={(event) => onChangeImageGeneration({ baseUrl: event.target.value })}
                  />
                </label>

                <div className="field-row">
                  <span className="field-label">Model</span>
                  <ProviderModelSelector
                    ariaLabel="图片 Model"
                    currentModel={imageGenerationConfig.model}
                    cachedCatalog={activeImageGenerationConfig.modelCatalog}
                    recommendedModels={imageRecommendedModels}
                    saving={saving}
                    statusText={imageModelDiscoveryStatus}
                    onSelectModel={(model) => onChangeImageGeneration({ model })}
                    onRefreshModels={onDiscoverImageGenerationModels}
                  />
                </div>

                <div className="field-row">
                  <div>
                    <div className="field-label">API Key</div>
                    <div className="field-note">
                      {imageGenerationConfig.hasApiKey ? '已保存' : '未保存'}
                      {imageGenerationConfig.apiKeyPreview ? ` · ${imageGenerationConfig.apiKeyPreview}` : ''}
                    </div>
                  </div>
                  <div className="inline-action">
                    <input
                      aria-label="图片 API Key"
                      className="text-input"
                      type="password"
                      value={imageApiKeyDraft}
                      placeholder={imageGenerationConfig.hasApiKey ? '输入新密钥覆盖' : '输入图片 API Key'}
                      onChange={(event) => setImageApiKeyDraft(event.target.value)}
                    />
                    <button type="button" className="ghost" aria-label="保存图片密钥" onClick={onSaveImageGenerationApiKey} disabled={!imageApiKeyDraft.trim() || saving}>
                      保存
                    </button>
                    <button type="button" className="danger-text" aria-label="清除图片密钥" onClick={onClearImageGenerationApiKey} disabled={saving || !imageGenerationConfig.hasApiKey}>
                      清除
                    </button>
                  </div>
                </div>

                <div className="provider-card-actions provider-card-actions-inline">
                  <button type="button" className="primary" aria-label="保存图片 Provider" onClick={onSaveImageGeneration} disabled={imageSaveDisabled}>
                    保存
                  </button>
                  <div className="provider-card-secondary-actions">
                    <button type="button" className="ghost" aria-label="检查图片健康" onClick={onCheckImageGenerationHealth} disabled={saving}>
                      健康检查
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </details>

          <details className="provider-capability-card provider-capability-panel" data-testid="video-provider-card" open>
            <ProviderCapabilityPanelSummary
              title="视频模型"
              description="用于 Creator Studio 生成动作视频、抽帧和绿幕抠图素材。"
              hostSummary={getProviderHostSummary(activeVideoGenerationConfig?.baseUrl || '')}
              modelSummary={activeVideoGenerationConfig?.model || ''}
              draftSummary={videoModelDiscoverySummary}
              hasApiKey={Boolean(activeVideoGenerationConfig?.hasApiKey)}
            />
            <div className="provider-capability-body">
              <div className="section provider-core-summary">
                <label className="field-row">
                  <span className="field-label">Base URL</span>
                  <input aria-label="视频 Base URL" className="text-input" value={videoGenerationConfig?.baseUrl || ''} onChange={(event) => onChangeVideoGeneration({ baseUrl: event.target.value })} />
                </label>
                <div className="field-row">
                  <span className="field-label">Model</span>
                  <ProviderModelSelector
                    ariaLabel="视频 Model"
                    currentModel={videoGenerationConfig?.model || ''}
                    cachedCatalog={activeVideoGenerationConfig?.modelCatalog || { cacheKey: '', models: [], fetchedAt: '', source: 'none' }}
                    recommendedModels={videoRecommendedModels}
                    saving={saving}
                    statusText={videoModelDiscoverySummary}
                    onSelectModel={(model) => onChangeVideoGeneration({ model })}
                    onRefreshModels={onDiscoverVideoGenerationModels}
                  />
                </div>
                <div className="field-row">
                  <div><div className="field-label">API Key</div><div className="field-note">{videoGenerationConfig?.hasApiKey ? '已保存' : '未保存'}{videoGenerationConfig?.apiKeyPreview ? ` · ${videoGenerationConfig.apiKeyPreview}` : ''}</div></div>
                  <div className="inline-action">
                    <input aria-label="视频 API Key" className="text-input" type="password" value={videoApiKeyDraft} placeholder={videoGenerationConfig?.hasApiKey ? '输入新密钥覆盖' : '输入视频 API Key'} onChange={(event) => setVideoApiKeyDraft(event.target.value)} />
                    <button type="button" className="ghost" aria-label="保存视频密钥" onClick={onSaveVideoGenerationApiKey} disabled={!videoApiKeyDraft.trim() || saving}>保存</button>
                    <button type="button" className="danger-text" aria-label="清除视频密钥" onClick={onClearVideoGenerationApiKey} disabled={saving || !videoGenerationConfig?.hasApiKey}>清除</button>
                  </div>
                </div>
                <div className="provider-card-actions provider-card-actions-inline">
                  <button type="button" className="primary" aria-label="保存视频 Provider" onClick={onSaveVideoGeneration} disabled={videoSaveDisabled}>保存</button>
                  <button type="button" className="ghost" aria-label="刷新视频模型" onClick={onDiscoverVideoGenerationModels} disabled={saving}>刷新模型</button>
                </div>
              </div>
            </div>
          </details>
        </div>

        <details className="provider-disclosure provider-hub-diagnostics" data-testid="provider-hub-diagnostics">
          <summary>高级 / 诊断</summary>
          <div className="provider-disclosure-body provider-hub-diagnostics-body">
            <section className="provider-diagnostics-group" aria-label="聊天 Provider 高级诊断">
              <h3>聊天 Provider</h3>
              <div className="provider-status-strip">
                <ProviderStatusItem label="当前模型" value={activeConfig.model || '未设置'} tone={activeConfig.hasApiKey ? 'ok' : 'warn'} />
                <ProviderStatusItem label="当前 Endpoint" value={activeConfig.baseUrl || '未设置'} />
                <ProviderStatusItem label="密钥状态" value={activeConfig.hasApiKey ? '已保存' : '未保存'} tone={activeConfig.hasApiKey ? 'ok' : 'warn'} />
                <ProviderStatusItem label="草稿状态" value={draftSummary || '当前没有未保存修改'} tone={draftSummary ? 'warn' : 'default'} />
              </div>

              <div className="readonly-row">
                <strong>当前生效配置</strong>
                <div className="provider-inline-summary" data-testid="ai-provider-active-summary">
                  <code>{activeChatHostSummary}</code>
                  <span>{activeConfig.model || '未设置模型'}</span>
                  <span>{activeConfig.hasApiKey ? 'API Key 已保存' : 'API Key 未保存'}</span>
                </div>
              </div>

              <div className="field-row">
                <div className="field-label">启用聊天</div>
                <Toggle ariaLabel="Enable AI chat" checked={config.enabled} onChange={(enabled) => onChange({ enabled })} />
              </div>

              <label className="field-row">
                <span className="field-label">Provider</span>
                <select
                  className="text-input"
                  value={config.provider}
                  onChange={(event) => onChange({ provider: event.target.value })}
                >
                  <option value="openai-compatible">OpenAI compatible</option>
                </select>
              </label>

              <div className="field-row">
                <div>
                  <div className="field-label">长期记忆</div>
                  <div className="field-note">主回复不阻塞，后台自动抽取用户与宠物关系记忆</div>
                </div>
                <Toggle
                  ariaLabel="Enable AI memory"
                  checked={config.memory.enabled}
                  onChange={(enabled) => onChange({ memory: { ...config.memory, enabled } })}
                />
              </div>

              <details className="provider-disclosure">
                <summary>查看聊天 Provider 边界</summary>
                <div className="provider-disclosure-body">
                  <div className="provider-feedback" data-testid="chat-provider-boundary">
                    <strong>聊天 Provider 边界</strong>
                    <span>本地网关、代理服务和云端接口共用同一套 OpenAI-compatible 聊天 Provider 契约；切换环境只需要改 Base URL 和 Model。</span>
                    <span>“保存聊天 Provider”只写入当前配置；“测试已保存配置”只测试已保存的生效配置，不会偷用草稿。</span>
                    <span>API Key 只保存在 OpenPet host；renderer、dashboard 和普通插件都不能直接读取。</span>
                  </div>
                </div>
              </details>

              <details className="provider-disclosure">
                <summary>显示常用聊天 Provider 预设</summary>
                <div className="provider-disclosure-body">
                  <div className="field-note">预设只填充 Base URL / 可安全默认的 Model；不会读取或覆盖 API Key。除 OpenPet 8317 外，预设只是 endpoint 模板，需要保存后测试确认。</div>
                  <div className="provider-preset-grid">
                    {detailedChatProviderPresets.map((preset) => (
                      <button
                        type="button"
                        key={preset.id}
                        className="provider-preset-card"
                        onClick={() => applyChatProviderPreset(preset)}
                        disabled={saving}
                      >
                        <strong>{preset.title}</strong>
                        <span>{preset.description}</span>
                        <code>{preset.baseUrl}</code>
                      </button>
                    ))}
                  </div>
                </div>
              </details>

              <details className="provider-disclosure">
                <summary>显示高级聊天配置</summary>
                <div className="provider-disclosure-body">
                  <label className="field-row tall">
                    <span className="field-label">System Prompt</span>
                    <textarea
                      aria-label="System Prompt"
                      className="text-input textarea"
                      value={config.systemPrompt}
                      onChange={(event) => onChange({ systemPrompt: event.target.value })}
                    />
                  </label>
                </div>
              </details>

              <div className="provider-diagnostics">
                <div className="provider-diagnostics-heading">诊断与兼容性</div>
                {(connectionStatus || connectionTestResult) ? (
                  <div
                    className={`provider-feedback ${connectionTestResult ? ((connectionTestResult.ok && !chatConnectionHasPartialProbeIssue) ? 'ok' : 'error') : ''}`}
                    data-testid="ai-provider-feedback"
                    aria-live="polite"
                  >
                    <strong>聊天 Provider 状态</strong>
                    {connectionStatus ? <span>{connectionStatus}</span> : null}
                    {connectionTestResult ? (
                      <div className="connection-result" data-testid="ai-connection-result">
                        <strong>{connectionTestResult.ok ? (chatConnectionHasPartialProbeIssue ? '连接测试部分通过' : '连接测试通过') : '连接测试失败'}</strong>
                        <span>Provider: {connectionTestResult.provider}</span>
                        <span>Base URL: {connectionTestResult.baseUrl}</span>
                        <span>Model: {connectionTestResult.model}</span>
                        <span>API Key: {connectionTestResult.hasApiKey ? '已保存' : '未保存'}</span>
                        <span>耗时: {connectionTestResult.elapsedMs}ms</span>
                        {connectionTestResult.ok ? <span>回复: {connectionTestResult.reply || 'ok'}</span> : null}
                        {!connectionTestResult.ok ? <span>错误: {connectionTestResult.code || 'unknown'} · {connectionTestResult.message || '连接失败'}</span> : null}
                      </div>
                    ) : null}
                  </div>
                ) : null}

                {(chatModelDiscoveryStatus || chatModelDiscovery) ? (
                  <div className="readonly-row" data-testid="ai-chat-model-discovery">
                    <strong>聊天模型探测</strong>
                    <span>{chatModelDiscoverySummary}</span>
                  </div>
                ) : null}

                <ModelDiscoveryFeedback
                  result={chatModelDiscovery}
                  currentModel={config.model}
                  hasUnsavedDraft={hasUnsavedChatProbeInputs}
                  testId="chat-model-discovery"
                  label="聊天"
                  emptyHint="运行“测试已保存配置”后，这里会显示聊天 Provider 的 /models 探测结果。"
                  unsavedSuccessNote="当前有未保存的聊天草稿；下面的模型列表结果仍对应已保存配置，保存后请重新运行“测试已保存配置”。"
                  unsavedUnavailableNote="当前有未保存的聊天草稿；下面的探测状态仍对应已保存配置，保存后请重新运行“测试已保存配置”。"
                  failureFallbackMessage="本次连接测试没有拿到模型列表。"
                />

                <div className="provider-feedback" data-testid="chat-model-compatibility">
                  <strong>{chatModelCompatibility.title}</strong>
                  <span>{chatModelCompatibility.summary}</span>
                </div>
                <div className="provider-preset-grid">
                  {quickChatProviderPresets.map((preset) => (
                    <button
                      type="button"
                      key={preset.id}
                      className="provider-preset-card"
                      onClick={() => applyChatProviderPreset(preset)}
                      disabled={saving}
                    >
                      <strong>{preset.title}</strong>
                      <span>{preset.description}</span>
                      <code>{preset.baseUrl}</code>
                    </button>
                  ))}
                </div>
              </div>
            </section>

            <section className="provider-diagnostics-group" aria-label="Vision Provider 高级配置">
              <h3>Vision / 多模态文本模型</h3>
              <details className="provider-disclosure">
                <summary>Vision / 多模态文本模型</summary>
                <div className="provider-disclosure-body">
                  <div className="readonly-row" data-testid="vision-provider-effective-summary">
                    <strong>当前生效 Vision Provider</strong>
                    <div className="provider-inline-summary">
                      <code>{activeVisionHostSummary}</code>
                      <span>{activeConfig.vision.effectiveModel || '未设置模型'}</span>
                      <span>{activeConfig.vision.effectiveHasApiKey ? 'API Key 已保存' : 'API Key 未保存'}</span>
                      <span>{activeConfig.vision.mode === 'override' ? '单独配置' : '跟随聊天模型'}</span>
                    </div>
                  </div>

                  <label className="field-row">
                    <span className="field-label">Vision 模式</span>
                    <select
                      aria-label="Vision Provider Mode"
                      className="text-input"
                      value={config.vision.mode}
                      onChange={(event) => onChangeVision({ mode: event.target.value === 'override' ? 'override' : 'follow-chat' })}
                    >
                      <option value="follow-chat">跟随聊天模型</option>
                      <option value="override">单独配置</option>
                    </select>
                  </label>

                  {config.vision.mode === 'follow-chat' ? (
                    <div className="provider-feedback" data-testid="vision-provider-follow-chat">
                      <strong>当前跟随聊天模型</strong>
                      <span>Vision / 多模态文本任务默认复用聊天 Provider，不单独保存 endpoint、模型或密钥。</span>
                      <span>当前继承：{activeConfig.provider} · {activeConfig.baseUrl} · {activeConfig.model}</span>
                    </div>
                  ) : (
                    <>
                      <label className="field-row">
                        <span className="field-label">Vision Provider</span>
                        <select
                          className="text-input"
                          value={config.vision.provider}
                          onChange={(event) => onChangeVision({ provider: event.target.value })}
                        >
                          <option value="openai-compatible">OpenAI compatible</option>
                        </select>
                      </label>

                      <label className="field-row">
                        <span className="field-label">Vision Base URL</span>
                        <input
                          aria-label="Vision Base URL"
                          className="text-input"
                          value={config.vision.baseUrl}
                          onChange={(event) => onChangeVision({ baseUrl: event.target.value })}
                        />
                      </label>

                      <div className="field-row">
                        <span className="field-label">Vision Model</span>
                        <ProviderModelSelector
                          ariaLabel="Vision Model"
                          currentModel={config.vision.model}
                          cachedCatalog={activeConfig.vision.modelCatalog}
                          recommendedModels={visionRecommendedModels}
                          saving={saving}
                          statusText={visionModelDiscoveryStatus}
                          onSelectModel={(model) => onChangeVision({ model })}
                          onRefreshModels={onDiscoverVisionModels}
                        />
                      </div>

                      <div className="field-row">
                        <div>
                          <div className="field-label">Vision API Key</div>
                          <div className="field-note">{config.vision.hasApiKey ? '已保存' : '未保存'}</div>
                        </div>
                        <div className="inline-action">
                          <input
                            aria-label="Vision API Key"
                            className="text-input"
                            type="password"
                            value={visionApiKeyDraft}
                            placeholder={config.vision.hasApiKey ? '输入新密钥覆盖' : '输入 Vision API Key'}
                            onChange={(event) => setVisionApiKeyDraft(event.target.value)}
                          />
                          <button type="button" className="ghost" onClick={onSaveVisionApiKey} disabled={!visionApiKeyDraftReady || saving}>
                            保存 Vision 密钥
                          </button>
                          <button type="button" className="danger-text" onClick={onClearVisionApiKey} disabled={saving || !config.vision.hasApiKey}>
                            清除
                          </button>
                        </div>
                      </div>

                      {(visionStatus || visionModelDiscoveryStatus || visionModelDiscovery) ? (
                        <div className="provider-feedback" data-testid="vision-provider-status">
                          <strong>Vision Provider 状态</strong>
                          {visionStatus ? <span>{visionStatus}</span> : null}
                          {visionModelDiscoveryStatus ? <span>{visionModelDiscoveryStatus}</span> : null}
                          {visionModelDiscovery?.models?.length ? (
                            <span>models: {visionModelDiscovery.models.join(', ')}</span>
                          ) : null}
                        </div>
                      ) : null}

                      <ModelDiscoveryFeedback
                        result={visionModelDiscovery}
                        currentModel={config.vision.model}
                        hasUnsavedDraft={hasUnsavedVisionProbeInputs}
                        testId="chat-model-discovery"
                        label="Vision"
                        emptyHint="运行“刷新 Vision 模型”后，这里会显示Vision Provider 的 /models 探测结果。"
                        unsavedSuccessNote="当前有未保存的Vision草稿；下面的模型列表结果仍对应已保存配置，保存后请重新运行“刷新 Vision 模型”。"
                        unsavedUnavailableNote="当前有未保存的Vision草稿；下面的探测状态仍对应已保存配置，保存后请重新运行“刷新 Vision 模型”。"
                        failureFallbackMessage="本次连接测试没有拿到模型列表。"
                      />
                    </>
                  )}

                  {visionDraftSummary ? (
                    <div className="field-note">{visionDraftSummary}</div>
                  ) : null}
                </div>
              </details>
            </section>

            <section className="provider-diagnostics-group" aria-label="图片 Provider 高级诊断">
              <h3>图片 Provider</h3>
              <div className="provider-status-strip">
                <ProviderStatusItem label="当前模型" value={activeImageGenerationConfig.model || '未设置'} tone={activeImageGenerationConfig.hasApiKey ? 'ok' : 'warn'} />
                <ProviderStatusItem label="当前 Endpoint" value={activeImageGenerationConfig.baseUrl || '未设置'} />
                <ProviderStatusItem label="密钥状态" value={activeImageGenerationConfig.hasApiKey ? '已保存' : '未保存'} tone={activeImageGenerationConfig.hasApiKey ? 'ok' : 'warn'} />
                <ProviderStatusItem label="草稿状态" value={imageDraftSummary || '当前没有未保存修改'} tone={imageDraftSummary ? 'warn' : 'default'} />
              </div>

              <div className="readonly-row">
                <strong>图片当前 Provider</strong>
                <div className="provider-inline-summary">
                  <code>{activeImageHostSummary}</code>
                  <span>{activeImageGenerationConfig.model || '未设置模型'}</span>
                  <span>{activeImageGenerationConfig.hasApiKey ? 'API Key 已保存' : 'API Key 未保存'}</span>
                </div>
              </div>

              <div className="readonly-row">
                <strong>生成边界</strong>
                <span>Creator Studio 只提交提示词和输出目录；Provider 调用、API Key、图片写入都由 OpenPet host 执行。</span>
              </div>

              <details className="provider-disclosure">
                <summary>查看图片 Provider 边界</summary>
                <div className="provider-disclosure-body">
                  <div className="provider-feedback" data-testid="image-provider-boundary">
                    <strong>图片 Provider 边界</strong>
                    <span>本地网关、代理服务和云端接口共用同一套 OpenAI-compatible 图片 Provider 契约；切换环境只需要改 Base URL、Model 和超时配置。</span>
                    <span>“保存图片 Provider”只更新 host 配置；“检查图片健康”只检查当前已保存的图片 Provider，不会偷用草稿。</span>
                    <span>Creator Studio 只提交提示词和输出目录；Provider 调用、API Key、图片写入都由 OpenPet host 执行。</span>
                  </div>
                </div>
              </details>

              <details className="provider-disclosure">
                <summary>显示常用图片 Provider 预设</summary>
                <div className="provider-disclosure-body">
                  <div className="field-note">预设只填充 Base URL / 可安全默认的 Model / 超时；不会读取或覆盖 API Key。除 OpenPet 8317 外，预设只是 endpoint 模板，需要保存后健康检查确认。</div>
                  <div className="provider-preset-grid">
                    {imageProviderPresets.map((preset) => (
                      <button
                        type="button"
                        key={preset.id}
                        className="provider-preset-card"
                        onClick={() => applyImageProviderPreset(preset)}
                        disabled={saving}
                      >
                        <strong>{preset.title}</strong>
                        <span>{preset.description}</span>
                        <code>{preset.baseUrl}</code>
                      </button>
                    ))}
                  </div>
                </div>
              </details>

              <details className="provider-disclosure">
                <summary>显示高级图片配置</summary>
                <div className="provider-disclosure-body">
                  <label className="field-row">
                    <div>
                      <div className="field-label">图片 Timeout</div>
                      <div className="field-note">Provider 生成请求的最长等待时间，单位毫秒。</div>
                    </div>
                    <input
                      aria-label="图片 Timeout MS"
                      className="text-input"
                      type="number"
                      min={1000}
                      step={1000}
                      value={imageGenerationConfig.timeoutMs}
                      onChange={(event) => onChangeImageGeneration({ timeoutMs: Number(event.target.value) })}
                    />
                  </label>

                  <label className="field-row">
                    <div>
                      <div className="field-label">图片最大并发</div>
                      <div className="field-note">当前建议保持 1，避免桌宠生成任务互相抢占。</div>
                    </div>
                    <input
                      aria-label="图片最大并发"
                      className="text-input"
                      type="number"
                      min={1}
                      step={1}
                      value={imageGenerationConfig.maxConcurrentJobs}
                      onChange={(event) => onChangeImageGeneration({ maxConcurrentJobs: Number(event.target.value) })}
                    />
                  </label>
                </div>
              </details>

              <div className="provider-diagnostics">
                <div className="provider-diagnostics-heading">诊断与兼容性</div>
                {imageHealthStatus ? (
                  <div className="readonly-row">
                    <strong>图片健康状态</strong>
                    <span>{imageHealthStatus}</span>
                  </div>
                ) : null}

                {imageStatus ? (
                  <div className="provider-feedback" data-testid="ai-image-status" aria-live="polite">
                    <strong>图片 Provider 状态</strong>
                    <span>{imageStatus}</span>
                  </div>
                ) : null}

                <ModelDiscoveryFeedback
                  result={imageModelDiscovery}
                  currentModel={imageGenerationConfig.model}
                  hasUnsavedDraft={hasUnsavedImageProbeInputs}
                  testId="image-model-discovery"
                  label="图片"
                  emptyHint="运行“检查图片健康”后，这里会显示 /models 探测结果。"
                  unsavedSuccessNote="当前有未保存的图片草稿；下面的模型列表结果仍对应已保存配置，保存后请重新检查图片健康。"
                  unsavedUnavailableNote="当前有未保存的图片草稿；下面的探测状态仍对应已保存配置，保存后请重新检查图片健康。"
                  failureFallbackMessage="本次健康检查没有拿到模型列表。"
                />

                <ImageUsageSummary result={imageHealthResult} hasUnsavedDraft={hasUnsavedImageProbeInputs} />

                <div className="provider-feedback" data-testid="image-model-compatibility">
                  <strong>{imageModelCompatibility.title}</strong>
                  <span>{imageModelCompatibility.summary}</span>
                </div>

                {(imageModelDiscoveryStatus || imageModelDiscovery) ? (
                  <div className="readonly-row" data-testid="ai-image-model-discovery">
                    <strong>图片模型探测</strong>
                    <span>{imageModelDiscoverySummary}</span>
                  </div>
                ) : null}

                <div className="readonly-row" data-testid="ai-image-compatibility-hint">
                  <strong>透明背景兼容性</strong>
                  <span>{imageTransparencyCompatibilityHint}</span>
                </div>
              </div>
            </section>
          </div>
        </details>
      </div>
    </CollapsibleAiSection>
  )
}
