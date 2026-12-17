/**
 * Live2D / Spine / Non-Sprite Studio Workbench Preview Card.
 *
 * awesome-ui v3.19.0 registry checked (llms.txt): no domain-specific Live2D/Spine rig workbench
 * or 2D XY gaze crosshair pad exists in the 284-component registry; mode/reset/motion icons
 * follow UiIcon (llms.txt #0), facing selector follows SegmentedControl (llms.txt #265),
 * runtime switches follow ToggleSwitch (llms.txt #67), capability & motion pills follow Tag
 * (llms.txt #70), expression chips follow PromptChips (llms.txt #9), and BYO Cubism Core
 * notice follows AlertBanner (llms.txt #62), styled solely via OpenPet CSS design tokens.
 */
import { useEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent } from 'react'
import type { ActionEntry, PetActionPlaybackOptions } from '@openpet/shared/src/openpet-contracts.ts'
import {
  getRigCapabilityChips,
  resolveRenderModeBadge,
  shouldShowByoCubismNotice,
  type PetPackWithV2
} from './PetPacksSection.tsx'

export interface Live2dRigPreviewCardProps {
  action: ActionEntry
  activePack?: PetPackWithV2
  onPlayLiveAction?: (actionId: string, options?: PetActionPlaybackOptions) => void | Promise<void>
}

const GAZE_STEP = 0.2
const GAZE_THROTTLE_MS = 80

const nonEmptyText = (value: unknown): string => (
  typeof value === 'string' && value.trim() ? value.trim() : ''
)

const clamp = (value: number, min: number, max: number): number => (
  value < min ? min : value > max ? max : value
)

const roundGaze = (value: number): number => Math.round(value * 100) / 100

const normalizeStringList = (raw: unknown): string[] => {
  if (!Array.isArray(raw)) return []
  const seen = new Set<string>()
  const result: string[] = []
  for (const item of raw) {
    const text = nonEmptyText(item)
    if (!text || seen.has(text)) continue
    seen.add(text)
    result.push(text)
  }
  return result
}

const computeSimulatedGazeParams = (nx: number, ny: number, renderMode?: string) => {
  const isCubism = renderMode === 'live2d-cubism'
  const angleXScale = isCubism ? 30 : 24
  const angleYScale = isCubism ? 22 : 18
  const angleX = nx * angleXScale
  const angleY = ny * angleYScale
  const bodyAngleX = angleX * 0.25
  return { angleX, angleY, bodyAngleX }
}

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

function ResetGazeIcon({ size = 12 }: { size?: number }) {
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
      <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
      <path d="M3 3v5h5" />
    </svg>
  )
}

function PlayLiveIcon({ size = 12 }: { size?: number }) {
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
      <path d="M7 4v16l13-8-13-8Z" />
    </svg>
  )
}

function ImpulseIcon({ size = 12 }: { size?: number }) {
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
      <path d="M3 12h4l3-7 4 14 3-7h4" />
    </svg>
  )
}

function BounceIcon({ size = 12 }: { size?: number }) {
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
      <path d="M12 4v11" />
      <path d="m8 11 4 4 4-4" />
      <path d="M4 20h16" />
    </svg>
  )
}

export function Live2dRigPreviewCard({ action, activePack, onPlayLiveAction }: Live2dRigPreviewCardProps) {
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
  const actionExpression = nonEmptyText(action.expression)

  const frameCount = Number(action.frameCount || 0)
  const frameMs = Number(action.frameMs || 0)
  const durationMs = typeof action.durationMs === 'number' && Number.isFinite(action.durationMs) && action.durationMs > 0
    ? Math.round(action.durationMs)
    : 0
  const timingLabel = frameCount > 0
    ? `${frameCount} ${frameCount === 1 ? 'frame' : 'frames'}${frameMs > 0 ? ` · ${frameMs}ms` : ''}`
    : (durationMs > 0 ? `Rig clip · ${durationMs}ms` : 'Rig clip')

  const capabilityChips = getRigCapabilityChips(activePack?.rigSummary)
  const expressions = normalizeStringList(activePack?.rigSummary?.expressions)
  const motionGroups = normalizeStringList(activePack?.rigSummary?.motionGroups)
  const defaultExpression = actionExpression || expressions[0] || ''

  const [selectedExpression, setSelectedExpression] = useState(defaultExpression)
  const [gaze, setGaze] = useState<{ nx: number; ny: number }>({ nx: 0, ny: 0 })
  const [isDraggingGaze, setIsDraggingGaze] = useState(false)
  const [facing, setFacing] = useState<-1 | 1>(1)
  const [runtimeOptions, setRuntimeOptions] = useState({
    autonomousMicroLife: true,
    physicsEnabled: true,
    autoBlink: true
  })

  const onPlayLiveActionRef = useRef(onPlayLiveAction)
  onPlayLiveActionRef.current = onPlayLiveAction
  const gazeThrottleTimerRef = useRef<number | null>(null)
  const lastGazeDispatchAtRef = useRef(0)
  const pendingGazeRef = useRef<{ x: number; y: number } | null>(null)
  const lastDispatchedGazeRef = useRef<{ x: number; y: number } | null>(null)

  const clearPendingGazeTimer = () => {
    if (gazeThrottleTimerRef.current !== null) {
      window.clearTimeout(gazeThrottleTimerRef.current)
      gazeThrottleTimerRef.current = null
    }
    pendingGazeRef.current = null
  }

  useEffect(() => {
    setSelectedExpression(defaultExpression)
  }, [action.id, actionExpression, activePack?.id, defaultExpression])

  useEffect(() => {
    clearPendingGazeTimer()
    lastDispatchedGazeRef.current = null
    setGaze({ nx: 0, ny: 0 })
    setIsDraggingGaze(false)
    setFacing(1)
    return clearPendingGazeTimer
  }, [activePack?.id])

  const showByoCubismNote = shouldShowByoCubismNotice(activePack)
  const simParams = computeSimulatedGazeParams(gaze.nx, gaze.ny, renderMode)

  const dispatchGazeLookAt = (nx: number, ny: number, immediate = false) => {
    const callback = onPlayLiveActionRef.current
    if (!callback) return
    const nextPoint = { x: roundGaze(nx), y: roundGaze(ny) }
    if (immediate) {
      clearPendingGazeTimer()
      lastGazeDispatchAtRef.current = Date.now()
      lastDispatchedGazeRef.current = nextPoint
      void callback('', { lookAt: nextPoint })
      return
    }
    const prevSent = lastDispatchedGazeRef.current
    if (
      prevSent
      && prevSent.x === nextPoint.x
      && prevSent.y === nextPoint.y
      && !pendingGazeRef.current
    ) {
      return
    }
    const now = Date.now()
    const elapsed = now - lastGazeDispatchAtRef.current
    if (elapsed >= GAZE_THROTTLE_MS && gazeThrottleTimerRef.current === null) {
      lastGazeDispatchAtRef.current = now
      lastDispatchedGazeRef.current = nextPoint
      void callback('', { lookAt: nextPoint })
      return
    }
    pendingGazeRef.current = nextPoint
    if (gazeThrottleTimerRef.current === null) {
      const waitMs = Math.max(0, GAZE_THROTTLE_MS - elapsed)
      gazeThrottleTimerRef.current = window.setTimeout(() => {
        gazeThrottleTimerRef.current = null
        const trailing = pendingGazeRef.current
        pendingGazeRef.current = null
        if (!trailing) return
        lastGazeDispatchAtRef.current = Date.now()
        lastDispatchedGazeRef.current = trailing
        void onPlayLiveActionRef.current?.('', { lookAt: trailing })
      }, waitMs)
    }
  }

  const applyGazePoint = (nx: number, ny: number, immediate = false) => {
    const nextGaze = { nx: roundGaze(nx), ny: roundGaze(ny) }
    setGaze(nextGaze)
    dispatchGazeLookAt(nextGaze.nx, nextGaze.ny, immediate)
  }

  const updateGazeFromClientPoint = (clientX: number, clientY: number, rect: DOMRect) => {
    const width = Math.max(1, rect.width)
    const height = Math.max(1, rect.height)
    const nx = clamp(((clientX - rect.left) / width - 0.5) * 2, -1, 1)
    const ny = clamp(-(((clientY - rect.top) / height - 0.5) * 2), -1, 1)
    applyGazePoint(nx, ny)
  }

  const handleGazePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    event.preventDefault()
    setIsDraggingGaze(true)
    try {
      event.currentTarget.setPointerCapture?.(event.pointerId)
    } catch {
      // Ignore synthetic pointer ids in headless environments
    }
    updateGazeFromClientPoint(event.clientX, event.clientY, event.currentTarget.getBoundingClientRect())
  }

  const handleGazePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (event.pointerType === 'touch' && !isDraggingGaze) return
    updateGazeFromClientPoint(event.clientX, event.clientY, event.currentTarget.getBoundingClientRect())
  }

  const handleGazePointerUp = (event: PointerEvent<HTMLDivElement>) => {
    setIsDraggingGaze(false)
    try {
      if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId)
      }
    } catch {
      // Ignore synthetic pointer release failures
    }
  }

  const handleGazeClick = (event: MouseEvent<HTMLDivElement>) => {
    updateGazeFromClientPoint(event.clientX, event.clientY, event.currentTarget.getBoundingClientRect())
  }

  const handleGazeKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    switch (event.key) {
      case 'ArrowLeft':
        event.preventDefault()
        applyGazePoint(clamp(gaze.nx - GAZE_STEP, -1, 1), gaze.ny)
        break
      case 'ArrowRight':
        event.preventDefault()
        applyGazePoint(clamp(gaze.nx + GAZE_STEP, -1, 1), gaze.ny)
        break
      case 'ArrowUp':
        event.preventDefault()
        applyGazePoint(gaze.nx, clamp(gaze.ny + GAZE_STEP, -1, 1))
        break
      case 'ArrowDown':
        event.preventDefault()
        applyGazePoint(gaze.nx, clamp(gaze.ny - GAZE_STEP, -1, 1))
        break
      case 'Home':
        event.preventDefault()
        applyGazePoint(0, 0, true)
        break
      case 'Enter':
      case ' ':
        event.preventDefault()
        if (gaze.nx === 0 && gaze.ny === 0) {
          applyGazePoint(0.4, 0.2, true)
        } else {
          applyGazePoint(0, 0, true)
        }
        break
      default:
        break
    }
  }

  const handlePlayLive = () => {
    void onPlayLiveAction?.(action.id || '', {
      expression: selectedExpression || undefined,
      facing,
      lookAt: { x: gaze.nx, y: gaze.ny },
      runtimeOptions
    })
  }

  const handleChangeFacing = (nextFacing: -1 | 1) => {
    setFacing(nextFacing)
    void onPlayLiveAction?.('', { facing: nextFacing })
  }

  const handlePhysicsShake = () => {
    void onPlayLiveAction?.('', { physicsImpulse: { x: 24, y: -12 } })
  }

  const handlePhysicsBounce = () => {
    void onPlayLiveAction?.('', {
      motionState: { landingImpact: 0.9 },
      physicsImpulse: { x: 0, y: 20 }
    })
  }

  const handleToggleRuntimeOption = (key: keyof typeof runtimeOptions) => {
    const nextRuntimeOptions = {
      ...runtimeOptions,
      [key]: !runtimeOptions[key]
    }
    setRuntimeOptions(nextRuntimeOptions)
    void onPlayLiveAction?.('', { runtimeOptions: nextRuntimeOptions })
  }

  const handleSelectExpression = (exprName: string) => {
    setSelectedExpression(exprName)
    void onPlayLiveAction?.('', { expression: exprName })
  }

  const previewTransformStyle = {
    transform: `scaleX(${facing}) translate3d(${(gaze.nx * 7 * facing).toFixed(1)}px, ${(-gaze.ny * 5).toFixed(1)}px, 0) rotate(${(gaze.nx * 2.5 * facing).toFixed(1)}deg)`
  }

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
            <img
              className="rig-preview-image"
              src={previewSrc}
              alt={previewAlt}
              style={previewTransformStyle}
            />
          ) : (
            <div
              className="rig-preview-placeholder"
              data-testid="rig-action-preview-placeholder"
              style={previewTransformStyle}
            >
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
          {actionExpression ? <code>expr: {actionExpression}</code> : null}
          {!clipId && !motionGroup && action.id ? <code>id: {action.id}</code> : null}
        </div>
      </div>

      {capabilityChips.length > 0 ? (
        <div className="pet-pack-rig-stats rig-preview-capabilities" data-testid="rig-action-preview-capabilities">
          {capabilityChips.map((chip) => (
            <span key={chip.key} data-chip-kind={chip.kind || 'stat'}>
              {chip.label}
            </span>
          ))}
        </div>
      ) : null}

      <div className="rig-workbench-section rig-motion-workbench" data-testid="rig-motion-workbench">
        <div className="rig-workbench-section-head">
          <span className="rig-workbench-label">实时动作与物理调试条</span>
          <button
            type="button"
            className="primary rig-play-live-btn"
            data-testid="rig-play-live-btn"
            onClick={handlePlayLive}
          >
            <PlayLiveIcon size={12} />
            <span>在桌宠播放</span>
          </button>
        </div>

        <div className="rig-workbench-toolbar">
          <div className="rig-facing-segmented" role="group" aria-label="角色朝向">
            <button
              type="button"
              className={facing === -1 ? 'rig-facing-btn active' : 'rig-facing-btn'}
              data-testid="rig-facing-left"
              aria-pressed={facing === -1}
              onClick={() => handleChangeFacing(-1)}
            >
              朝左
            </button>
            <button
              type="button"
              className={facing === 1 ? 'rig-facing-btn active' : 'rig-facing-btn'}
              data-testid="rig-facing-right"
              aria-pressed={facing === 1}
              onClick={() => handleChangeFacing(1)}
            >
              朝右
            </button>
          </div>

          <div className="rig-physics-actions" role="group" aria-label="物理脉冲触发">
            <button
              type="button"
              className="ghost rig-workbench-btn"
              data-testid="rig-physics-shake"
              onClick={handlePhysicsShake}
            >
              <ImpulseIcon size={12} />
              <span>轻晃</span>
            </button>
            <button
              type="button"
              className="ghost rig-workbench-btn"
              data-testid="rig-physics-bounce"
              onClick={handlePhysicsBounce}
            >
              <BounceIcon size={12} />
              <span>落地弹跳</span>
            </button>
          </div>
        </div>

        <div className="rig-toggle-group" role="group" aria-label="实时运行开关">
          {([
            ['autonomousMicroLife', '自然微动作', 'rig-toggle-autonomous-micro-life'],
            ['physicsEnabled', '物理', 'rig-toggle-physics-enabled'],
            ['autoBlink', '自动眨眼', 'rig-toggle-auto-blink']
          ] as const).map(([key, label, testId]) => {
            const checked = runtimeOptions[key]
            return (
              <button
                key={key}
                type="button"
                className={checked ? 'rig-toggle-pill active' : 'rig-toggle-pill'}
                data-testid={testId}
                role="switch"
                aria-checked={checked}
                aria-label={label}
                onClick={() => handleToggleRuntimeOption(key)}
              >
                <span>{label}</span>
                <span className={checked ? 'rig-toggle-switch on' : 'rig-toggle-switch'} aria-hidden="true">
                  <span />
                </span>
              </button>
            )
          })}
        </div>
      </div>

      {expressions.length > 0 ? (
        <div className="rig-workbench-section">
          <div className="rig-workbench-section-head">
            <span className="rig-workbench-label">表情预览</span>
            <span className="badge badge-accent" data-testid="rig-selected-expression">
              {selectedExpression}
            </span>
          </div>
          <div className="rig-chip-group" role="group" aria-label="表情切换" data-testid="rig-expression-chips">
            {expressions.map((exprName) => {
              const isSelected = exprName === selectedExpression
              return (
                <button
                  key={exprName}
                  type="button"
                  className={isSelected ? 'rig-chip active' : 'rig-chip'}
                  aria-pressed={isSelected}
                  onClick={() => handleSelectExpression(exprName)}
                >
                  {exprName}
                </button>
              )
            })}
          </div>
        </div>
      ) : null}

      {motionGroups.length > 0 ? (
        <div className="rig-workbench-section">
          <div className="rig-workbench-section-head">
            <span className="rig-workbench-label">动作分组</span>
            <span className="rig-workbench-count">{motionGroups.length}</span>
          </div>
          <div className="rig-chip-group" data-testid="rig-motion-groups">
            {motionGroups.map((group) => {
              const isCurrent = Boolean(motionGroup && motionGroup.toLowerCase() === group.toLowerCase())
              return (
                <span key={group} className={isCurrent ? 'rig-motion-pill active' : 'rig-motion-pill'}>
                  {group}
                </span>
              )
            })}
          </div>
        </div>
      ) : null}

      <div className="rig-workbench-section rig-gaze-section">
        <div className="rig-workbench-section-head">
          <span className="rig-workbench-label">视线追踪预览</span>
          <button
            type="button"
            className="ghost rig-gaze-reset-btn"
            data-testid="rig-gaze-reset"
            onClick={() => applyGazePoint(0, 0, true)}
          >
            <ResetGazeIcon size={12} />
            <span>重置视角</span>
          </button>
        </div>

        <div
          className={isDraggingGaze ? 'rig-gaze-pad dragging' : 'rig-gaze-pad'}
          data-testid="rig-gaze-pad"
          role="group"
          aria-roledescription="2D gaze preview pad"
          aria-label="视线追踪十字预览板"
          tabIndex={0}
          onPointerDown={handleGazePointerDown}
          onPointerMove={handleGazePointerMove}
          onPointerUp={handleGazePointerUp}
          onPointerCancel={handleGazePointerUp}
          onLostPointerCapture={() => setIsDraggingGaze(false)}
          onClick={handleGazeClick}
          onKeyDown={handleGazeKeyDown}
        >
          <div className="rig-gaze-axis-x" aria-hidden="true" />
          <div className="rig-gaze-axis-y" aria-hidden="true" />
          <div className="rig-gaze-center-dot" aria-hidden="true" />
          <div
            className="rig-gaze-reticle"
            aria-hidden="true"
            style={{
              left: `${((gaze.nx + 1) * 50).toFixed(2)}%`,
              top: `${((1 - gaze.ny) * 50).toFixed(2)}%`
            }}
          />
        </div>

        <div className="rig-gaze-readout" data-testid="rig-gaze-readout">
          <span><code>nx</code> {gaze.nx.toFixed(2)}</span>
          <span><code>ny</code> {gaze.ny.toFixed(2)}</span>
          <span><code>ParamAngleX</code> {simParams.angleX.toFixed(1)}°</span>
          <span><code>ParamAngleY</code> {simParams.angleY.toFixed(1)}°</span>
          <span><code>ParamBodyAngleX</code> {simParams.bodyAngleX.toFixed(1)}°</span>
        </div>
      </div>

      {showByoCubismNote ? (
        <div className="pet-pack-byo-cubism-note" data-testid="rig-action-preview-byo-cubism-note" role="status">
          <strong>BYO Cubism Core</strong>
          <span>尚未配置专有 live2dcubismcore.min.js。当前预览使用静态预览图；可在 Service -&gt; Live2D &amp; Rig Worker 配置本地 Core JS。</span>
        </div>
      ) : null}
    </div>
  )
}
