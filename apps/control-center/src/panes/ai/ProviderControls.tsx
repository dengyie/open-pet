import { useState } from 'react'
import type { ReactNode } from 'react'
import type {
  ImageGenerationHealthCheckResult,
  ProviderModelCatalogViewState,
  ProviderModelDiscoveryResult
} from '@openpet/shared/src/openpet-contracts.ts'
import {
  buildProviderModelSelectorGroups,
  describeCurrentModelSource,
  formatProviderModelCatalogMeta
} from '../../lib/provider-model-catalog.ts'

export type ProviderStatusItemProps = {
  label: string
  value: string
  tone?: 'default' | 'ok' | 'warn'
}

export function ProviderStatusItem({ label, value, tone = 'default' }: ProviderStatusItemProps) {
  return (
    <div className={`provider-status-item provider-status-item-${tone}`}>
      <strong>{label}</strong>
      <span>{value}</span>
    </div>
  )
}

export type ProviderModelSelectorProps = {
  ariaLabel: string
  currentModel: string
  cachedCatalog: ProviderModelCatalogViewState
  recommendedModels?: string[]
  saving?: boolean
  statusText?: string
  onSelectModel: (model: string) => void
  onRefreshModels?: () => void | Promise<void>
}

export function ProviderModelSelector({
  ariaLabel,
  currentModel,
  cachedCatalog,
  recommendedModels = [],
  saving = false,
  statusText = '',
  onSelectModel,
  onRefreshModels
}: ProviderModelSelectorProps) {
  const [expanded, setExpanded] = useState(false)
  const [filterText, setFilterText] = useState('')
  const normalizedCurrentModel = String(currentModel || '').trim()
  const currentSource = describeCurrentModelSource({
    currentModel,
    recommendedModels,
    cachedModels: cachedCatalog.models
  })
  const groups = buildProviderModelSelectorGroups({
    currentModel,
    filterText,
    recommendedModels,
    cachedModels: cachedCatalog.models
  })
  const allModels = [
    ...groups.recommended.map((row) => ({ ...row, source: 'recommended' as const })),
    ...groups.cached.map((row) => ({ ...row, source: 'cached' as const })),
    ...groups.manual.map((row) => ({ ...row, source: 'manual' as const }))
  ]
  const cachedCount = Array.isArray(cachedCatalog.models) ? cachedCatalog.models.length : 0
  const datalistId = `${ariaLabel.replace(/\s+/g, '-')}-options`
  const sourceListId = `${ariaLabel.replace(/\s+/g, '-')}-sources`
  const sourceListTestId = `${ariaLabel}-sources`
  const searchLabelPrefix = ariaLabel.replace(/\s*Model\s*$/i, '').trim()
  const searchAriaLabel = searchLabelPrefix
    ? `搜索${searchLabelPrefix === 'Vision' ? ' Vision ' : searchLabelPrefix}模型`
    : '搜索模型'
  const refreshAriaLabel = searchLabelPrefix
    ? `刷新${searchLabelPrefix === 'Vision' ? ' Vision ' : searchLabelPrefix}模型`
    : '刷新模型'
  const listButtonLabel = expanded
    ? '收起模型列表'
    : `查看模型列表${cachedCount ? ` ${cachedCount}` : ''}`
  const normalizedStatusText = String(statusText || '').trim()
  const getSourceLabel = (source: 'recommended' | 'cached' | 'manual') => {
    if (source === 'recommended') return '推荐模型'
    if (source === 'cached') return '缓存模型'
    return '手动输入'
  }
  const renderRows = (rows: typeof groups.recommended, emptyLabel: string) => (
    rows.length
      ? rows.map((row) => (
        <button
          key={row.id}
          type="button"
          aria-label={row.id}
          className={`provider-model-pill${row.selected ? ' active' : ''}`}
          onClick={() => onSelectModel(row.id)}
        >
          <span>{row.id}</span>
          {row.cached ? <span className="provider-model-pill-badge" aria-hidden="true">已缓存</span> : null}
        </button>
      ))
      : <span className="field-note">{emptyLabel}</span>
  )

  return (
    <div className="provider-model-picker">
      <input
        aria-label={ariaLabel}
        className="text-input"
        list={datalistId}
        value={normalizedCurrentModel}
        placeholder="输入以搜索模型，也可直接手填"
        onChange={(event) => onSelectModel(event.target.value)}
      />
      <datalist id={datalistId}>
        {allModels.map((option) => (
          <option key={`${option.source}:${option.id}`} value={option.id} label={getSourceLabel(option.source)} />
        ))}
      </datalist>
      <div className="provider-model-picker-meta">
        <span className={`provider-model-source-badge provider-model-source-${currentSource.source}`}>{currentSource.label}</span>
        {normalizedCurrentModel && currentSource.source === 'manual' ? <span className="field-note">当前值不依赖 /models，可直接保存使用。</span> : null}
      </div>
      <div className="provider-model-picker-toolbar">
        {onRefreshModels ? (
          <button type="button" className="ghost" aria-label={refreshAriaLabel} onClick={onRefreshModels} disabled={saving}>
            刷新模型
          </button>
        ) : null}
        <button
          type="button"
          className="ghost"
          aria-expanded={expanded}
          aria-controls={sourceListId}
          onClick={() => setExpanded((current) => !current)}
        >
          {listButtonLabel}
        </button>
      </div>
      <div className="field-note">{formatProviderModelCatalogMeta(cachedCatalog)}</div>
      {normalizedStatusText ? (
        <div className="provider-model-status" data-testid={`${ariaLabel}-status`} aria-live="polite">
          {normalizedStatusText}
        </div>
      ) : null}
      <div className="provider-model-option-groups" id={sourceListId} data-testid={sourceListTestId} hidden={!expanded}>
        <label className="provider-model-filter">
          <span className="field-label">搜索模型</span>
          <input
            aria-label={searchAriaLabel}
            className="text-input"
            value={filterText}
            placeholder="输入关键词过滤模型"
            onChange={(event) => setFilterText(event.target.value)}
          />
        </label>
        <div className="provider-model-options-scroll">
          <div className="provider-model-option-group">
            <strong>推荐模型</strong>
            <div className="provider-model-pill-row">
              {renderRows(groups.recommended, '暂无推荐模型')}
            </div>
          </div>
          <div className="provider-model-option-group">
            <strong>缓存模型</strong>
            <div className="provider-model-pill-row">
              {renderRows(groups.cached, '暂无缓存模型')}
            </div>
          </div>
          {groups.manual.length ? (
            <div className="provider-model-option-group">
              <strong>手动输入</strong>
              <div className="provider-model-pill-row">
                {renderRows(groups.manual, '当前过滤没有匹配手动模型')}
              </div>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  )
}

export function ProviderCapabilityPanelSummary({
  title,
  description,
  hostSummary,
  modelSummary,
  draftSummary,
  hasApiKey
}: {
  title: string
  description: string
  hostSummary: string
  modelSummary: string
  draftSummary: string
  hasApiKey: boolean
}) {
  return (
    <summary className="provider-capability-summary">
      <div className="provider-capability-summary-main">
        <div>
          <h3>{title}</h3>
          <p>{description}</p>
        </div>
        <div className="provider-inline-summary provider-inline-summary-compact">
          <code>{hostSummary || '未设置 host'}</code>
          <span>{modelSummary || '未设置模型'}</span>
          <span>{hasApiKey ? 'API Key 已保存' : 'API Key 未保存'}</span>
          <span>{draftSummary || '无未保存草稿'}</span>
        </div>
      </div>
      <span className="provider-capability-caret" aria-hidden="true">⌄</span>
    </summary>
  )
}

export function CollapsibleAiSection({
  title,
  note,
  defaultOpen = false,
  children
}: {
  title: string
  note: string
  defaultOpen?: boolean
  children: ReactNode
}) {
  return (
    <details className="ai-section" open={defaultOpen}>
      <summary className="ai-section-summary">
        <div>
          <h2>{title}</h2>
          <p>{note}</p>
        </div>
        <span className="ai-section-caret" aria-hidden="true">⌄</span>
      </summary>
      <div className="ai-section-body">
        {children}
      </div>
    </details>
  )
}

const formatDiscoveryFailure = (result: ProviderModelDiscoveryResult) => {
  const normalizedCode = String(result.code || '').trim().toLowerCase()
  const title = normalizedCode.includes('timeout')
    ? '模型列表探测超时'
    : normalizedCode === 'rate_limited'
      ? 'Provider 已触发限流'
      : normalizedCode === 'provider_unavailable'
        ? 'Provider 暂时不可用'
        : '模型列表探测失败'
  const message = String(result.message || '')
    .replace(/^AI provider rate limit exceeded$/, 'Provider 已触发限流，请稍后重试。')
    .replace(/^AI provider is temporarily unavailable$/, 'Provider 暂时不可用，请检查 Provider 状态后重试。')
    .replace(/^AI provider model discovery timed out$/, 'Provider 模型列表探测超时。')
    .replace(/^AI provider model discovery failed$/, 'Provider 未能返回模型列表。')
  return { title, message }
}

/** Shared model discovery status card for chat, vision, and image providers. */
export function ModelDiscoveryFeedback({
  result,
  currentModel,
  hasUnsavedDraft,
  testId,
  label,
  emptyHint,
  unsavedSuccessNote,
  unsavedUnavailableNote,
  failureFallbackMessage
}: {
  result: ProviderModelDiscoveryResult | null
  currentModel: string
  hasUnsavedDraft: boolean
  testId: string
  label: string
  emptyHint: string
  unsavedSuccessNote: string
  unsavedUnavailableNote: string
  failureFallbackMessage: string
}) {
  const normalizedCurrentModel = String(currentModel || '').trim()
  if (!result) {
    return (
      <div className="provider-feedback" data-testid={testId}>
        <strong>模型列表探测</strong>
        <span>{emptyHint}</span>
      </div>
    )
  }

  const discoveredModels = Array.isArray(result.models) ? result.models : []
  if (result.ok && result.code !== 'provider_reachable_models_unavailable') {
    const currentModelIncluded = normalizedCurrentModel ? discoveredModels.includes(normalizedCurrentModel) : false
    return (
      <div className={`provider-feedback ${result.ok ? 'ok' : ''}`} data-testid={testId}>
        <strong>模型列表探测成功</strong>
        {hasUnsavedDraft ? <span>{unsavedSuccessNote}</span> : null}
        <span>共发现 {discoveredModels.length} 个模型。</span>
        <span>{hasUnsavedDraft ? '当前草稿模型是否在列表中仍未重新验证' : (currentModelIncluded ? '已包含当前模型' : `当前保存的${label} Model 未出现在探测列表中`)}</span>
        {discoveredModels.length ? (
          <div className="model-chip-list">
            {discoveredModels.map((modelName) => (
              <code key={modelName} className="model-chip">{modelName}</code>
            ))}
          </div>
        ) : (
          <span>Provider 可达，但没有返回模型列表内容。</span>
        )}
      </div>
    )
  }

  if (result.ok && result.code === 'provider_reachable_models_unavailable') {
    return (
      <div className="provider-feedback" data-testid={testId}>
        <strong>模型列表探测不可用</strong>
        {hasUnsavedDraft ? <span>{unsavedUnavailableNote}</span> : null}
        <span>当前 Provider 可达，但没有开放 /models；请手动确认模型名称。</span>
      </div>
    )
  }

  const { title, message } = formatDiscoveryFailure(result)
  return (
    <div className={`provider-feedback ${result.ok ? 'ok' : 'error'}`} data-testid={testId}>
      <strong>{title}</strong>
      {hasUnsavedDraft ? <span>当前有未保存的{label}草稿；下面的探测状态仍对应已保存配置。</span> : null}
      <span>{message || failureFallbackMessage}</span>
    </div>
  )
}

export function ImageUsageSummary({
  result,
  hasUnsavedDraft
}: {
  result: ImageGenerationHealthCheckResult | null
  hasUnsavedDraft: boolean
}) {
  const estimatedCost = result?.usage?.estimatedCostUsd
  const hasUsage = result != null && result.usage != null && typeof estimatedCost === 'number'

  if (!hasUsage) {
    return (
      <div className="provider-feedback" data-testid="image-usage-summary">
        <strong>使用量摘要</strong>
        <span>运行“检查图片健康”后，这里会显示本次健康检查返回的 usage 摘要（如有）。</span>
      </div>
    )
  }

  const formattedCost = Number.isFinite(estimatedCost) ? estimatedCost.toFixed(2) : '0.00'

  return (
    <div className={`provider-feedback ${result?.ok ? 'ok' : ''}`} data-testid="image-usage-summary">
      <strong>使用量摘要</strong>
      {hasUnsavedDraft ? <span>当前有未保存的图片草稿；下面的 usage 结果仍对应已保存配置，保存后请重新检查图片健康。</span> : null}
      <span>{`当前健康检查返回的 usage.estimatedCostUsd：USD ${formattedCost}`}</span>
      <span>这只是健康检查返回值，不代表完整生成流程的真实计费结算。</span>
    </div>
  )
}
