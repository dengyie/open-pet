import { useState } from 'react'
import type {
  CreatorActionAssetViewState,
  CreatorActionAttemptViewState
} from '@openpet/shared/src/openpet-contracts.ts'

export const formatActionAttemptStatus = (status: CreatorActionAttemptViewState['status']) => {
  if (status === 'passed') return '通过'
  if (status === 'mirrored') return '镜像'
  if (status === 'failed') return '失败'
  if (status === 'running') return '生成中'
  if (status === 'omitted') return '省略'
  return '等待中'
}

export const actionToneClass = (status: CreatorActionAttemptViewState['status']) => {
  if (status === 'passed' || status === 'mirrored') return 'ok'
  if (status === 'failed') return 'error'
  return ''
}

const formatFailurePlain = (code: string, message: string, score?: number | null) => {
  const parts = [message || code || '动作未通过质量检查']
  if (code) parts.push(`错误码 ${code}`)
  if (typeof score === 'number') parts.push(`分数 ${score}`)
  return parts.join(' · ')
}

export const LazyAssetThumb = ({
  asset,
  actionId,
  onLoadAssetPreview
}: {
  asset: CreatorActionAssetViewState
  actionId: string
  onLoadAssetPreview?: (relativePath: string) => Promise<string>
}) => {
  const [src, setSrc] = useState(asset.previewDataUrl || '')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  const load = async () => {
    if (src || loading) return
    if (!asset.previewable || !asset.relativePath || !onLoadAssetPreview) {
      setError('不可预览')
      return
    }
    setLoading(true)
    setError('')
    try {
      const next = await onLoadAssetPreview(asset.relativePath)
      if (next) setSrc(next)
      else setError('加载失败')
    } catch (_) {
      setError('加载失败')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="creator-asset-thumb" data-kind={asset.kind}>
      {src ? (
        <img src={src} alt={`${actionId} ${asset.label}`} />
      ) : (
        <button
          type="button"
          className="creator-asset-thumb-fallback"
          data-testid={`creator-load-preview-${actionId}-${asset.kind}`}
          onClick={() => { void load() }}
          disabled={loading || !asset.previewable}
          title={asset.previewable ? '点击加载预览' : '该资源不可预览'}
        >
          {loading ? '加载中…' : (error || asset.label || asset.kind)}
        </button>
      )}
      <span>{asset.label || asset.kind}</span>
      <code title={asset.relativePath}>{asset.relativePath}</code>
    </div>
  )
}

export const ActionMatrix = ({
  actions,
  running,
  canRepair,
  onRetryFullPetAction
}: {
  actions: CreatorActionAttemptViewState[]
  running: boolean
  canRepair: boolean
  onRetryFullPetAction: (actionId: string, retainedCandidateId?: string) => void | Promise<void>
}) => (
  <div className="creator-action-matrix" data-testid="creator-action-matrix">
    {actions.map((action) => (
      <div
        key={action.actionId}
        className={`creator-action-chip ${actionToneClass(action.status)}`.trim()}
        data-testid={`creator-action-chip-${action.actionId}`}
        data-status={action.status}
      >
        <strong>{action.actionId}</strong>
        <span>{formatActionAttemptStatus(action.status)}</span>
        {action.reason ? <span className="creator-action-reason">{action.reason}</span> : null}
        {action.importable ? <span className="creator-action-flag">可导入</span> : null}
        {action.status === 'failed' && canRepair && action.actionId !== 'running-left' ? (
          <button
            type="button"
            className="ghost"
            disabled={running}
            data-testid={`creator-retry-action-${action.actionId}`}
            onClick={() => onRetryFullPetAction(action.actionId)}
          >
            重新生成
          </button>
        ) : null}
      </div>
    ))}
  </div>
)

export const AssetReviewBench = ({
  actions,
  actionAssets,
  processAssets = [],
  onCopyText,
  onRetryFullPetAction,
  running,
  canRepair,
  onLoadAssetPreview,
  copiedPromptKey = ''
}: {
  actions: CreatorActionAttemptViewState[]
  actionAssets: CreatorActionAssetViewState[]
  processAssets?: CreatorActionAssetViewState[]
  onCopyText?: (text: string, label?: string, key?: string) => void | Promise<void>
  onRetryFullPetAction: (actionId: string, retainedCandidateId?: string) => void | Promise<void>
  running: boolean
  canRepair: boolean
  onLoadAssetPreview?: (relativePath: string) => Promise<string>
  copiedPromptKey?: string
}) => {
  const assets = actionAssets.length
    ? actionAssets
    : actions.flatMap((action) => action.assets || [])
  const archivedProcessAssets = processAssets.filter((asset) => asset.role === 'repair-archive')
  const archivedPromptAssets = archivedProcessAssets.filter((asset) => asset.kind === 'prompt' && asset.promptText)
  const archivedVisualAssets = archivedProcessAssets.filter((asset) => asset.kind !== 'prompt')
  const currentProcessAssets = processAssets.filter((asset) => asset.role !== 'repair-archive')
  if (!actions.length && !assets.length && !processAssets.length) return null

  return (
    <div className="creator-asset-review" data-testid="creator-asset-review">
      <strong>本次生成资产审查台</strong>
      <span className="field-note" data-testid="creator-asset-review-guide">
        推荐流程：先导入可用动作 → 在此审查坏资产（对照参考身份/失败帧）→ 一键重生成红项。
      </span>
      {currentProcessAssets.length ? (
        <div className="creator-process-assets" data-testid="creator-process-assets">
          <strong>过程资产</strong>
          <span className="field-note">anchor / conditioning board / sprite sheet 在失败时也会保留，可按需加载大图。</span>
          <div className="creator-asset-thumbs">
            {currentProcessAssets.map((asset) => (
              <LazyAssetThumb
                key={`process-${asset.kind}-${asset.relativePath}`}
                asset={asset}
                actionId={asset.actionId || 'process'}
                onLoadAssetPreview={onLoadAssetPreview}
              />
            ))}
          </div>
        </div>
      ) : null}
      {archivedProcessAssets.length ? (
        <div className="creator-process-assets creator-repair-assets" data-testid="creator-repair-assets">
          <strong>历史重试资产（付费产物）</strong>
          <span className="field-note">这些资产来自之前的 Provider 调用，重新生成不会删除；请对照它们查看为什么失败。</span>
          {archivedVisualAssets.length ? <div className="creator-asset-thumbs">
            {archivedVisualAssets.map((asset) => (
              <LazyAssetThumb
                key={`repair-${asset.kind}-${asset.relativePath}`}
                asset={asset}
                actionId={asset.actionId || 'process'}
                onLoadAssetPreview={onLoadAssetPreview}
              />
            ))}
          </div> : null}
          {archivedPromptAssets.map((asset) => {
            const copyKey = `repair:${asset.relativePath}`
            return (
              <div className="creator-repair-prompt" key={copyKey}>
                <details data-testid={`creator-repair-prompt-${asset.actionId}`}>
                  <summary>查看历史提示词 · {asset.actionId}</summary>
                  <pre className="creator-prompt-pre">{asset.promptText}</pre>
                </details>
                <button
                  type="button"
                  className="ghost"
                  onClick={() => onCopyText?.(asset.promptText || '', `${asset.actionId} 历史提示词`, copyKey)}
                >
                  {copiedPromptKey === copyKey ? '已复制' : '复制历史提示词'}
                </button>
              </div>
            )
          })}
        </div>
      ) : null}
      <div className="creator-asset-review-list">
        {actions.map((action) => {
          const related = (action.assets && action.assets.length
            ? action.assets
            : assets.filter((asset) => asset.actionId === action.actionId))
          const evidence = action.failureEvidence || []
          const promptText = action.promptText || related.find((asset) => asset.promptText)?.promptText || ''
          const identityAssets = related.filter((asset) => asset.kind === 'identity' || asset.kind === 'anchor')
          const failedFrameAssets = related.filter((asset) => ['frame', 'keyframe', 'row'].includes(asset.kind))
          const otherAssets = related.filter((asset) => !['prompt', 'identity', 'anchor', 'frame', 'keyframe', 'row'].includes(asset.kind))
          const copyKey = `${action.actionId}:prompt`
          const copied = copiedPromptKey === copyKey
          return (
            <div
              key={action.actionId}
              className={`creator-asset-card ${actionToneClass(action.status)}`.trim()}
              data-testid={`creator-asset-card-${action.actionId}`}
            >
              <div className="creator-asset-card-header">
                <strong>{action.actionId}</strong>
                <span>{formatActionAttemptStatus(action.status)}</span>
                {action.quality ? <span>{action.quality}</span> : null}
                {typeof action.score === 'number' ? <span>分数 {action.score}</span> : null}
              </div>
              {action.reason ? <span data-testid={`creator-asset-reason-${action.actionId}`}>{action.reason}</span> : null}
              {evidence.length ? (
                <div className="creator-asset-evidence" data-testid={`creator-asset-evidence-${action.actionId}`}>
                  {evidence.map((item, index) => (
                    <span key={`${item.code}-${index}`}>
                      <strong>坏在哪</strong> {formatFailurePlain(item.code, item.message, item.score)}
                    </span>
                  ))}
                </div>
              ) : null}
              {(identityAssets.length || failedFrameAssets.length) ? (
                <div className="creator-asset-compare" data-testid={`creator-asset-compare-${action.actionId}`}>
                  <div className="creator-asset-compare-col">
                    <strong>参考身份</strong>
                    <div className="creator-asset-thumbs">
                      {identityAssets.length ? identityAssets.map((asset) => (
                        <LazyAssetThumb
                          key={`id-${asset.relativePath}`}
                          asset={asset}
                          actionId={action.actionId}
                          onLoadAssetPreview={onLoadAssetPreview}
                        />
                      )) : <span className="field-note">无身份参考落盘</span>}
                    </div>
                  </div>
                  <div className="creator-asset-compare-col">
                    <strong>失败/生成帧</strong>
                    <div className="creator-asset-thumbs" data-testid={`creator-asset-thumbs-${action.actionId}`}>
                      {failedFrameAssets.length ? failedFrameAssets.map((asset) => (
                        <LazyAssetThumb
                          key={`frame-${asset.kind}-${asset.relativePath}`}
                          asset={asset}
                          actionId={action.actionId}
                          onLoadAssetPreview={onLoadAssetPreview}
                        />
                      )) : <span className="field-note">暂无失败帧（可能未落盘）</span>}
                    </div>
                  </div>
                </div>
              ) : related.length ? (
                <div className="creator-asset-thumbs" data-testid={`creator-asset-thumbs-${action.actionId}`}>
                  {related.filter((asset) => asset.kind !== 'prompt').map((asset) => (
                    <LazyAssetThumb
                      key={`${asset.kind}-${asset.relativePath}`}
                      asset={asset}
                      actionId={action.actionId}
                      onLoadAssetPreview={onLoadAssetPreview}
                    />
                  ))}
                </div>
              ) : (
                <span className="field-note">暂无缩略图（可能仍在生成或未落盘）</span>
              )}
              {otherAssets.length ? (
                <div className="creator-asset-thumbs" data-testid={`creator-asset-extra-${action.actionId}`}>
                  {otherAssets.map((asset) => (
                    <LazyAssetThumb
                      key={`extra-${asset.kind}-${asset.relativePath}`}
                      asset={asset}
                      actionId={action.actionId}
                      onLoadAssetPreview={onLoadAssetPreview}
                    />
                  ))}
                </div>
              ) : null}
              <div className="header-actions">
                {promptText ? (
                  <>
                    <details data-testid={`creator-asset-prompt-${action.actionId}`}>
                      <summary>查看提示词</summary>
                      <pre className="creator-prompt-pre">{promptText}</pre>
                    </details>
                    <button
                      type="button"
                      className="ghost"
                      data-testid={`creator-copy-prompt-${action.actionId}`}
                      onClick={() => onCopyText?.(promptText, `${action.actionId} 提示词`, copyKey)}
                    >
                      {copied ? '已复制' : '复制提示词'}
                    </button>
                  </>
                ) : null}
                {action.status === 'failed' && canRepair && action.actionId !== 'running-left' ? (
                  <button
                    type="button"
                    className="ghost"
                    disabled={running}
                    onClick={() => onRetryFullPetAction(action.actionId)}
                  >
                    重新生成 {action.actionId}
                  </button>
                ) : null}
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}
