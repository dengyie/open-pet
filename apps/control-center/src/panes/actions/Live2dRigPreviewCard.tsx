/**
 * Live2D / Spine / Non-Sprite Action Preview Card.
 *
 * awesome-ui v3.19.0 registry checked: no domain-specific Live2D/Spine rig preview card;
 * mode icons follow UiIcon (llms.txt #0), pill tags follow Badge/Tag (llms.txt #70),
 * and BYO Cubism Core notice follows AlertBanner (llms.txt #62), styled via OpenPet tokens.
 */
import type { ActionEntry } from '@openpet/shared/src/openpet-contracts.ts'
import {
  getRigCapabilityChips,
  resolveRenderModeBadge,
  shouldShowByoCubismNotice,
  type PetPackWithV2
} from './PetPacksSection.tsx'

export interface Live2dRigPreviewCardProps {
  action: ActionEntry
  activePack?: PetPackWithV2
}

const nonEmptyText = (value: unknown): string => (
  typeof value === 'string' && value.trim() ? value.trim() : ''
)

function RigModeIcon({ mode, size = 12 }: { mode?: string; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {mode === 'live2d-open' ? (
        <path d="m12 3 9 5-9 5-9-5 9-5Zm-9 9 9 5 9-5m-18 4 9 5 9-5" />
      ) : mode === 'skeleton-spine' ? (
        <>
          <path d="M6 3v12a3 3 0 0 0 3 3h6a3 3 0 0 0 3-3V9" />
          <circle cx="6" cy="3" r="2" />
          <circle cx="18" cy="7" r="2" />
          <circle cx="12" cy="18" r="2" />
        </>
      ) : mode === 'live2d-cubism' ? (
        <>
          <path d="m12 3-1.2 4.8L6 9l4.8 1.2L12 15l1.2-4.8L18 9l-4.8-1.2L12 3Z" />
          <path d="m19 15-.6 2.4L16 18l2.4.6L19 21l.6-2.4L22 18l-2.4-.6L19 15Z" />
        </>
      ) : (
        <>
          <rect x="3" y="4" width="18" height="16" rx="2" />
          <circle cx="8.5" cy="9" r="1.5" />
          <path d="m21 15-4-4L5 20" />
        </>
      )}
    </svg>
  )
}

export function Live2dRigPreviewCard({ action, activePack }: Live2dRigPreviewCardProps) {
  const renderMode = activePack?.renderMode
  const renderBadge = resolveRenderModeBadge(renderMode)
  const previewSrc =
    nonEmptyText(action.previewSprite)
    || nonEmptyText(activePack?.previewSprite)
    || nonEmptyText(action.sprite)
  const actionTitle = nonEmptyText(action.label) || nonEmptyText(action.id) || 'Rig Action'
  const previewAlt = nonEmptyText(activePack?.displayName) || actionTitle

  const clipId = nonEmptyText(action.clipId)
  const motionGroup = nonEmptyText(action.motionGroup)
  const motionIndex = typeof action.motionIndex === 'number' && Number.isFinite(action.motionIndex)
    ? action.motionIndex
    : null
  const expression = nonEmptyText(action.expression)

  const frameCount = Number(action.frameCount || 0)
  const frameMs = Number(action.frameMs || 0)
  const durationMs = typeof action.durationMs === 'number' && Number.isFinite(action.durationMs) && action.durationMs > 0
    ? Math.round(action.durationMs)
    : 0
  const timingLabel = frameCount > 0
    ? `${frameCount} ${frameCount === 1 ? 'frame' : 'frames'}${frameMs > 0 ? ` · ${frameMs}ms` : ''}`
    : (durationMs > 0 ? `Rig clip · ${durationMs}ms` : 'Rig clip')

  const capabilityChips = getRigCapabilityChips(activePack?.rigSummary)
  const showByoCubismNote = shouldShowByoCubismNotice(activePack)

  return (
    <div className="action-preview rig-action-preview" data-testid="rig-action-preview">
      <div className="preview-stage rig-preview-stage">
        <div className="rig-preview-stage-header">
          <span className={`badge ${renderBadge.tone}`} data-testid="rig-action-preview-mode">
            <RigModeIcon mode={renderMode} />
            <span>{renderBadge.label}</span>
          </span>
          <span className="badge badge-neutral" data-testid="rig-action-preview-loop">
            {action.loop ? 'Loop' : 'One-shot'}
          </span>
        </div>

        <div className="rig-preview-viewport">
          {previewSrc ? (
            <img className="rig-preview-image" src={previewSrc} alt={previewAlt} />
          ) : (
            <div className="rig-preview-placeholder" data-testid="rig-action-preview-placeholder">
              <span className="rig-preview-avatar" aria-hidden="true">
                <RigModeIcon mode={renderMode} size={28} />
              </span>
              <span className="rig-preview-placeholder-label">
                {nonEmptyText(activePack?.displayName) || renderBadge.label}
              </span>
            </div>
          )}
        </div>
      </div>

      <div className="preview-meta rig-preview-meta">
        <div className="rig-preview-title-row">
          <strong>{actionTitle}</strong>
          {activePack?.displayName ? (
            <span className="rig-preview-pack-name">{activePack.displayName}</span>
          ) : null}
        </div>
        <div className="rig-preview-motion-meta" data-testid="rig-action-preview-motion">
          <span>{timingLabel}</span>
          {clipId ? <code>clip: {clipId}</code> : null}
          {motionGroup ? (
            <code>
              motion: {motionGroup}
              {motionIndex !== null ? ` #${motionIndex}` : ''}
            </code>
          ) : null}
          {expression ? <code>expr: {expression}</code> : null}
          {!clipId && !motionGroup && action.id ? <code>id: {action.id}</code> : null}
        </div>
      </div>

      {capabilityChips.length > 0 ? (
        <div className="pet-pack-rig-stats rig-preview-capabilities" data-testid="rig-action-preview-capabilities">
          {capabilityChips.map((chip) => (
            <span key={chip.key}>{chip.label}</span>
          ))}
        </div>
      ) : null}

      {showByoCubismNote ? (
        <div className="pet-pack-byo-cubism-note" data-testid="rig-action-preview-byo-cubism-note" role="status">
          <strong>BYO Cubism Core</strong>
          <span>尚未配置专有 live2dcubismcore.min.js。当前预览使用静态预览图；可在 Service -&gt; Live2D &amp; Rig Worker 配置本地 Core JS。</span>
        </div>
      ) : null}
    </div>
  )
}
