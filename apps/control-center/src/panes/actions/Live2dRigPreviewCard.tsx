/**
 * Live2D / Spine / Non-Sprite Studio Workbench Preview Card.
 *
 * awesome-ui v3.19.0 registry checked (llms.txt): no domain-specific Live2D/Spine rig workbench,
 * 2D XY gaze crosshair pad, or Live2D parameter override studio exists in the 284-component registry;
 * mode/reset/motion icons follow UiIcon (llms.txt #0), facing and posture selectors follow
 * SegmentedControl (llms.txt #265), runtime switches follow ToggleSwitch (llms.txt #67),
 * capability & motion pills follow Tag (llms.txt #70), expression chips follow PromptChips
 * (llms.txt #9), camera framing controls follow ZoomControlBar (llms.txt #155), parameter &
 * physics tuning sliders follow StepSlider / MasonryDensityControls (llms.txt #74 / #215),
 * collapsible Rig QA diagnostics & part opacity studio follow Accordion (llms.txt #56), skin chips
 * follow PromptChips (llms.txt #9), sound volume & part opacity sliders follow StepSlider
 * (llms.txt #74), playback speed/pause controls follow SegmentedControl / StepSlider / UiIcon
 * (llms.txt #265 / #74 / #0), timeline scrubber follows RadarTimelineScrubber (llms.txt #279),
 * stage lighting tint presets & sliders follow PromptChips / StepSlider (llms.txt #9 / #74),
 * and BYO Cubism Core notice follows AlertBanner (llms.txt #62),
 * styled solely via OpenPet CSS design tokens.
 */
import { useEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent } from 'react'
import type { ActionEntry, Live2dStagePreset, PetActionPlaybackOptions } from '@openpet/shared/src/openpet-contracts.ts'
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
  savedPreset?: Live2dStagePreset | null
  onSavePreset?: (packId: string, preset: Live2dStagePreset | null) => void | Promise<void>
}

const GAZE_STEP = 0.2
const GAZE_THROTTLE_MS = 80
const PARAM_THROTTLE_MS = 80
const PHYSICS_THROTTLE_MS = 80
const CAMERA_THROTTLE_MS = 80
const EXPR_INTENSITY_THROTTLE_MS = 80

type RigCameraKey = 'zoom' | 'offsetX' | 'offsetY'

interface RigCameraSliderSpec {
  id: RigCameraKey
  label: string
  min: number
  max: number
  step: number
  defaultValue: number
  unit: string
  decimals: number
}

const RIG_CAMERA_SLIDERS: readonly RigCameraSliderSpec[] = [
  { id: 'zoom', label: '缩放', min: 0.5, max: 2.5, step: 0.05, defaultValue: 1.0, unit: 'x', decimals: 2 },
  { id: 'offsetX', label: '水平偏移', min: -1, max: 1, step: 0.05, defaultValue: 0.0, unit: '', decimals: 2 },
  { id: 'offsetY', label: '垂直偏移', min: -1, max: 1, step: 0.05, defaultValue: 0.0, unit: '', decimals: 2 }
] as const

type RigCameraValues = Record<RigCameraKey, number>

const createDefaultCameraValues = (): RigCameraValues => ({
  zoom: 1.0,
  offsetX: 0.0,
  offsetY: 0.0
})

const formatCameraValue = (value: number, spec: RigCameraSliderSpec): string => {
  const rounded = Number(value.toFixed(spec.decimals))
  const safeVal = Math.abs(rounded) < 1e-9 ? 0 : rounded
  return `${safeVal.toFixed(spec.decimals)}${spec.unit}`
}

type RigPosture = 'standing' | 'sitting' | 'peeking' | 'sleeping'

interface RigPostureOption {
  id: RigPosture
  label: string
}

const RIG_POSTURE_OPTIONS: readonly RigPostureOption[] = [
  { id: 'standing', label: '站立' },
  { id: 'sitting', label: '坐姿' },
  { id: 'peeking', label: '探头' },
  { id: 'sleeping', label: '打盹' }
] as const

type RigVisemeId = 'a' | 'i' | 'u' | 'e' | 'o'

const RIG_VISEME_OPTIONS: readonly { id: RigVisemeId; label: string }[] = [
  { id: 'a', label: 'A' },
  { id: 'i', label: 'I' },
  { id: 'u', label: 'U' },
  { id: 'e', label: 'E' },
  { id: 'o', label: 'O' }
] as const

const RIG_GAZE_CORNERS: readonly { id: string; label: string; nx: number; ny: number }[] = [
  { id: 'tl', label: '左上', nx: -1, ny: 1 },
  { id: 'tr', label: '右上', nx: 1, ny: 1 },
  { id: 'bl', label: '左下', nx: -1, ny: -1 },
  { id: 'br', label: '右下', nx: 1, ny: -1 }
] as const

const RIG_SAMPLE_SPEECH_TEXT = '你好呀！今天也要元气满满哦～'
const RIG_SPEED_PRESETS: readonly number[] = [0.5, 1, 1.5, 2] as const

type RigTintPresetId = 'default' | 'warm' | 'night' | 'ghost'

interface RigStageTintValues {
  opacity: number
  multiplyColor: [number, number, number]
  screenColor: [number, number, number]
}

const RIG_TINT_PRESETS: readonly { id: RigTintPresetId; label: string; value: RigStageTintValues }[] = [
  { id: 'default', label: '原色', value: { opacity: 1, multiplyColor: [1, 1, 1], screenColor: [0, 0, 0] } },
  { id: 'warm', label: '暖阳', value: { opacity: 1, multiplyColor: [1, 0.92, 0.82], screenColor: [0.04, 0.02, 0] } },
  { id: 'night', label: '月夜', value: { opacity: 1, multiplyColor: [0.78, 0.86, 1], screenColor: [0, 0.02, 0.06] } },
  { id: 'ghost', label: '半透明', value: { opacity: 0.65, multiplyColor: [1, 1, 1], screenColor: [0, 0, 0] } }
] as const

const createDefaultStageTint = (): RigStageTintValues => ({
  opacity: 1,
  multiplyColor: [1, 1, 1],
  screenColor: [0, 0, 0]
})

const rgb3Equals = (a: readonly number[], b: readonly number[], eps = 1e-3): boolean => (
  a.length === 3 && b.length === 3
  && Math.abs(a[0] - b[0]) <= eps
  && Math.abs(a[1] - b[1]) <= eps
  && Math.abs(a[2] - b[2]) <= eps
)

const isDefaultStageTint = (tint: RigStageTintValues): boolean => (
  Math.abs(tint.opacity - 1) <= 1e-4
  && rgb3Equals(tint.multiplyColor, [1, 1, 1], 1e-4)
  && rgb3Equals(tint.screenColor, [0, 0, 0], 1e-4)
)

type RigOverlayId = 'waving' | 'nod'

type RigPhysicsKey = 'stiffnessScale' | 'dampingScale' | 'windStrength'

interface RigPhysicsSliderSpec {
  id: RigPhysicsKey
  label: string
  min: number
  max: number
  step: number
  defaultValue: number
  decimals: number
}

const RIG_PHYSICS_SLIDERS: readonly RigPhysicsSliderSpec[] = [
  { id: 'stiffnessScale', label: '刚度', min: 0.4, max: 2.2, step: 0.1, defaultValue: 1.0, decimals: 1 },
  { id: 'dampingScale', label: '阻尼', min: 0.4, max: 2.2, step: 0.1, defaultValue: 1.0, decimals: 1 },
  { id: 'windStrength', label: '微风', min: -1.5, max: 1.5, step: 0.1, defaultValue: 0.0, decimals: 1 }
] as const

type RigPhysicsValues = Record<RigPhysicsKey, number>

const createDefaultPhysicsValues = (): RigPhysicsValues => ({
  stiffnessScale: 1.0,
  dampingScale: 1.0,
  windStrength: 0.0
})

type RigParamId =
  | 'ParamAngleX'
  | 'ParamAngleY'
  | 'ParamAngleZ'
  | 'ParamMouthOpenY'
  | 'ParamCheek'

interface RigParamSliderSpec {
  id: RigParamId
  label: string
  min: number
  max: number
  step: number
  defaultValue: number
  unit: string
  decimals: number
}

const RIG_PARAM_SLIDERS: readonly RigParamSliderSpec[] = [
  { id: 'ParamAngleX', label: '头部偏航', min: -30, max: 30, step: 1, defaultValue: 0, unit: '°', decimals: 0 },
  { id: 'ParamAngleY', label: '头部俯仰', min: -30, max: 30, step: 1, defaultValue: 0, unit: '°', decimals: 0 },
  { id: 'ParamAngleZ', label: '头部歪斜', min: -30, max: 30, step: 1, defaultValue: 0, unit: '°', decimals: 0 },
  { id: 'ParamMouthOpenY', label: '张嘴幅度', min: 0, max: 1, step: 0.05, defaultValue: 0, unit: '', decimals: 2 },
  { id: 'ParamCheek', label: '脸颊红晕', min: 0, max: 1, step: 0.05, defaultValue: 0, unit: '', decimals: 2 }
] as const

type RigParamValues = Record<RigParamId, number>

const createDefaultParamValues = (): RigParamValues => ({
  ParamAngleX: 0,
  ParamAngleY: 0,
  ParamAngleZ: 0,
  ParamMouthOpenY: 0,
  ParamCheek: 0
})

const BUILTIN_PARAM_ID_SET = new Set<string>(RIG_PARAM_SLIDERS.map((s) => s.id))

const formatParamValue = (value: number, spec: RigParamSliderSpec): string => {
  const rounded = spec.decimals === 0 ? Math.round(value) : Number(value.toFixed(spec.decimals))
  const safeVal = Math.abs(rounded) < 1e-9 ? 0 : rounded
  const text = spec.decimals === 0 ? String(safeVal) : safeVal.toFixed(spec.decimals)
  return `${text}${spec.unit}`
}

const formatPhysicsValue = (value: number, spec: RigPhysicsSliderSpec): string => {
  const rounded = Number(value.toFixed(spec.decimals))
  const safeVal = Math.abs(rounded) < 1e-9 ? 0 : rounded
  return safeVal.toFixed(spec.decimals)
}

function useThrottledPatchDispatch<K extends string>(
  throttleMs: number,
  onFlush: (patch: Partial<Record<K, number>>) => void
) {
  const onFlushRef = useRef(onFlush)
  onFlushRef.current = onFlush
  const timerRef = useRef<number | null>(null)
  const lastDispatchAtRef = useRef(0)
  const pendingRef = useRef<Partial<Record<K, number>> | null>(null)

  const clearPending = () => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current)
      timerRef.current = null
    }
    pendingRef.current = null
  }

  const resetDispatchClock = () => {
    lastDispatchAtRef.current = 0
  }

  const dispatch = (key: K, value: number) => {
    const now = Date.now()
    const elapsed = now - lastDispatchAtRef.current
    if (elapsed >= throttleMs && timerRef.current === null) {
      lastDispatchAtRef.current = now
      onFlushRef.current({ [key]: value } as Partial<Record<K, number>>)
      return
    }
    pendingRef.current = {
      ...(pendingRef.current || {}),
      [key]: value
    }
    if (timerRef.current === null) {
      const waitMs = Math.max(0, throttleMs - elapsed)
      timerRef.current = window.setTimeout(() => {
        timerRef.current = null
        const trailing = pendingRef.current
        pendingRef.current = null
        if (!trailing || Object.keys(trailing).length === 0) return
        lastDispatchAtRef.current = Date.now()
        onFlushRef.current(trailing)
      }, waitMs)
    }
  }

  return { dispatch, clearPending, resetDispatchClock }
}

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

function PauseIcon({ size = 12 }: { size?: number }) {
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
      <rect x="6" y="4" width="4" height="16" rx="1" />
      <rect x="14" y="4" width="4" height="16" rx="1" />
    </svg>
  )
}

function ReplayIcon({ size = 12 }: { size?: number }) {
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

function PettingIcon({ size = 12 }: { size?: number }) {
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
      <path d="M12 20s-7-4.5-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.5-7 10-7 10Z" />
    </svg>
  )
}

function DizzyIcon({ size = 12 }: { size?: number }) {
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
      <path d="M12 4a8 8 0 1 1-7.4 5" />
      <path d="M12 8.5a3.5 3.5 0 1 1-3.2 2.2" />
    </svg>
  )
}

function WalkIcon({ size = 12 }: { size?: number }) {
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
      <path d="M4 16h4l2.5-6 3 3.5 2.5-5 4 3.5" />
      <path d="M4 20h16" />
    </svg>
  )
}

function OverlayLayerIcon({ size = 12 }: { size?: number }) {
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
      <path d="m12 3 8 4.5-8 4.5-8-4.5L12 3Z" />
      <path d="m4 12 8 4.5 8-4.5" />
      <path d="m4 16.5 8 4.5 8-4.5" />
    </svg>
  )
}

function ClearOverlayIcon({ size = 12 }: { size?: number }) {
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
      <path d="M18 6 6 18" />
      <path d="m6 6 12 12" />
    </svg>
  )
}

function ChevronDownIcon({ size = 12, rotated = false }: { size?: number; rotated?: boolean }) {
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
      className={rotated ? 'rig-qa-chevron rotated' : 'rig-qa-chevron'}
    >
      <path d="m6 9 6 6 6-6" />
    </svg>
  )
}

export function Live2dRigPreviewCard({ action, activePack, onPlayLiveAction, savedPreset = null, onSavePreset }: Live2dRigPreviewCardProps) {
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
  const clipDurationMs = durationMs > 0 ? durationMs : 1000
  const timingLabel = frameCount > 0
    ? `${frameCount} ${frameCount === 1 ? 'frame' : 'frames'}${frameMs > 0 ? ` · ${frameMs}ms` : ''}`
    : (durationMs > 0 ? `Rig clip · ${durationMs}ms` : 'Rig clip')

  const capabilityChips = getRigCapabilityChips(activePack?.rigSummary)
  const expressions = normalizeStringList(activePack?.rigSummary?.expressions)
  const motionGroups = normalizeStringList(activePack?.rigSummary?.motionGroups)
  const skins = normalizeStringList(activePack?.rigSummary?.skins)
  const rigParts = (Array.isArray(activePack?.rigSummary?.parts) ? activePack.rigSummary.parts : [])
    .filter((p) => p && typeof p.id === 'string' && p.id.trim().length > 0)
    .slice(0, 24)
    .map((p) => ({
      id: p.id.trim(),
      label: nonEmptyText(p.label) || p.id.trim()
    }))
  const poseGroups = Array.isArray(activePack?.rigSummary?.poseGroups)
    ? activePack.rigSummary.poseGroups.filter((g) => g && typeof g.id === 'string' && Array.isArray(g.partIds) && g.partIds.length >= 2)
    : []
  const hitAreas = Array.isArray(activePack?.rigSummary?.hitAreas)
    ? activePack.rigSummary.hitAreas.filter((h) => h && typeof h.id === 'string' && h.id.trim().length > 0)
    : []
  const customParams = (Array.isArray(activePack?.rigSummary?.parameters) ? activePack.rigSummary.parameters : [])
    .filter((p) => p && typeof p.id === 'string' && p.id.trim().length > 0 && !BUILTIN_PARAM_ID_SET.has(p.id.trim()))
    .slice(0, 16)
    .map((p) => {
      const hasRange = typeof p.min === 'number' && Number.isFinite(p.min) && typeof p.max === 'number' && Number.isFinite(p.max) && p.max > p.min
      const min = hasRange ? p.min! : -1
      const max = hasRange ? p.max! : 1
      const defaultValue = typeof p.default === 'number' && Number.isFinite(p.default)
        ? clamp(p.default, min, max)
        : clamp(0, min, max)
      const step = (max - min) <= 2 ? 0.05 : 1
      const decimals = step < 1 ? 2 : 0
      const groupId = nonEmptyText(p.groupId)
      const groupLabel = nonEmptyText(p.groupLabel) || groupId
      return {
        id: p.id.trim(),
        label: nonEmptyText(p.label) || p.id.trim(),
        groupId,
        groupLabel,
        min,
        max,
        step,
        defaultValue,
        decimals
      }
    })
  const customParamGroups = (() => {
    const counts = new Map<string, { id: string; label: string; count: number }>()
    for (const p of customParams) {
      if (!p.groupId) continue
      const existing = counts.get(p.groupId)
      if (existing) existing.count += 1
      else counts.set(p.groupId, { id: p.groupId, label: p.groupLabel || p.groupId, count: 1 })
    }
    return Array.from(counts.values())
  })()
  const defaultExpression = actionExpression || expressions[0] || ''

  const [selectedExpression, setSelectedExpression] = useState(defaultExpression)
  const [expressionIntensity, setExpressionIntensity] = useState(1)
  const [cameraValues, setCameraValues] = useState<RigCameraValues>(createDefaultCameraValues)
  const [activePoseParts, setActivePoseParts] = useState<Record<string, string>>({})
  const [customParamValues, setCustomParamValues] = useState<Record<string, number>>({})
  const [gaze, setGaze] = useState<{ nx: number; ny: number }>({ nx: 0, ny: 0 })
  const [isDraggingGaze, setIsDraggingGaze] = useState(false)
  const [facing, setFacing] = useState<-1 | 1>(1)
  const [posture, setPosture] = useState<RigPosture>('standing')
  const [activeOverlay, setActiveOverlay] = useState<RigOverlayId | ''>('')
  const [walkPreviewActive, setWalkPreviewActive] = useState(false)
  const [runtimeOptions, setRuntimeOptions] = useState({
    autonomousMicroLife: true,
    physicsEnabled: true,
    autoBlink: true,
    debugOverlay: false
  })
  // Independent states keep Wave 20 runtimeOptions payload strictly 4 keys.
  const [lookAtEnabled, setLookAtEnabled] = useState(true)
  const [soundEnabled, setSoundEnabled] = useState(true)
  const [soundVolume, setSoundVolume] = useState(0.85)
  const [timeScale, setTimeScale] = useState(1)
  const [paused, setPaused] = useState(false)
  const [timelineMs, setTimelineMs] = useState(0)
  const [stageTint, setStageTint] = useState<RigStageTintValues>(createDefaultStageTint)
  const [selectedSkin, setSelectedSkin] = useState(skins[0] || '')
  const [selectedSkins, setSelectedSkins] = useState<string[]>(skins[0] ? [skins[0]] : [])
  const [skinMixMode, setSkinMixMode] = useState(false)
  const [skinCategoryFilter, setSkinCategoryFilter] = useState('all')
  const [skinSearchQuery, setSkinSearchQuery] = useState('')
  const [customParamSearch, setCustomParamSearch] = useState('')
  const [customParamGroupFilter, setCustomParamGroupFilter] = useState('all')
  const [partSearchQuery, setPartSearchQuery] = useState('')
  const [overlayExpressions, setOverlayExpressions] = useState<string[]>([])
  const [expressionMixMode, setExpressionMixMode] = useState(false)
  const [presetJsonOpen, setPresetJsonOpen] = useState(false)
  const [presetJsonText, setPresetJsonText] = useState('')
  const [presetJsonError, setPresetJsonError] = useState('')
  const [presetJsonNotice, setPresetJsonNotice] = useState('')
  const [partOpacityOverrides, setPartOpacityOverrides] = useState<Record<string, number>>({})
  const [partOpacityExpanded, setPartOpacityExpanded] = useState(false)
  const [activeMotionGroup, setActiveMotionGroup] = useState(motionGroup)
  const [motionPriority, setMotionPriority] = useState<'force' | 'queued'>('force')
  const [activeViseme, setActiveViseme] = useState<RigVisemeId | 'sample' | ''>('')
  const [paramValues, setParamValues] = useState<RigParamValues>(createDefaultParamValues)
  const [physicsValues, setPhysicsValues] = useState<RigPhysicsValues>(createDefaultPhysicsValues)
  const [qaExpanded, setQaExpanded] = useState(false)

  const onPlayLiveActionRef = useRef(onPlayLiveAction)
  onPlayLiveActionRef.current = onPlayLiveAction
  const gazeThrottleTimerRef = useRef<number | null>(null)
  const lastGazeDispatchAtRef = useRef(0)
  const pendingGazeRef = useRef<{ x: number; y: number } | null>(null)
  const lastDispatchedGazeRef = useRef<{ x: number; y: number } | null>(null)
  const presetDirtyRef = useRef(false)
  const appliedPresetKeyRef = useRef('')

  const applySavedPresetToState = (preset: Live2dStagePreset) => {
    if (preset.camera) {
      setCameraValues({
        zoom: typeof preset.camera.zoom === 'number' && Number.isFinite(preset.camera.zoom) ? clamp(preset.camera.zoom, 0.5, 2.5) : 1,
        offsetX: typeof preset.camera.offsetX === 'number' && Number.isFinite(preset.camera.offsetX) ? clamp(preset.camera.offsetX, -1, 1) : 0,
        offsetY: typeof preset.camera.offsetY === 'number' && Number.isFinite(preset.camera.offsetY) ? clamp(preset.camera.offsetY, -1, 1) : 0
      })
    }
    if (typeof preset.expression === 'string' && preset.expression.trim()) {
      setSelectedExpression(preset.expression.trim())
    }
    if (Array.isArray(preset.overlayExpressions)) {
      const validOv = preset.overlayExpressions
        .filter((s) => typeof s === 'string' && s.trim().length > 0 && !['__proto__', 'constructor', 'prototype'].includes(s.trim()))
        .map((s) => s.trim())
        .slice(0, 8)
      setOverlayExpressions(validOv)
      setExpressionMixMode(validOv.length > 0)
    } else {
      setOverlayExpressions([])
      setExpressionMixMode(false)
    }
    if (typeof preset.expressionIntensity === 'number' && Number.isFinite(preset.expressionIntensity)) {
      setExpressionIntensity(clamp(preset.expressionIntensity, 0, 1))
    }
    if (typeof preset.skin === 'string' && preset.skin.trim()) {
      setSelectedSkin(preset.skin.trim())
    }
    if (Array.isArray(preset.skins) && preset.skins.length > 0) {
      const valid = preset.skins.filter((s) => typeof s === 'string' && s.trim().length > 0).map((s) => s.trim())
      if (valid.length > 0) {
        setSelectedSkins(valid)
        setSelectedSkin(valid[0])
        if (valid.length > 1) setSkinMixMode(true)
      }
    } else if (typeof preset.skin === 'string' && preset.skin.trim()) {
      setSelectedSkins([preset.skin.trim()])
      setSkinMixMode(false)
    setSkinCategoryFilter('all')
    setSkinSearchQuery('')
    setCustomParamSearch('')
    setPartSearchQuery('')
    }
    if (typeof preset.soundVolume === 'number' && Number.isFinite(preset.soundVolume)) {
      setSoundVolume(clamp(preset.soundVolume, 0, 1))
    }
    if (typeof preset.timeScale === 'number' && Number.isFinite(preset.timeScale)) {
      setTimeScale(clamp(preset.timeScale, 0.1, 4))
    }
    if (preset.stageTint && typeof preset.stageTint === 'object') {
      const nextTint = createDefaultStageTint()
      if (typeof preset.stageTint.opacity === 'number' && Number.isFinite(preset.stageTint.opacity)) {
        nextTint.opacity = clamp(preset.stageTint.opacity, 0.1, 1)
      }
      if (Array.isArray(preset.stageTint.multiplyColor) && preset.stageTint.multiplyColor.length === 3) {
        const m = preset.stageTint.multiplyColor
        if (m.every((v) => typeof v === 'number' && Number.isFinite(v))) {
          nextTint.multiplyColor = [clamp(m[0], 0, 1), clamp(m[1], 0, 1), clamp(m[2], 0, 1)]
        }
      }
      if (Array.isArray(preset.stageTint.screenColor) && preset.stageTint.screenColor.length === 3) {
        const s = preset.stageTint.screenColor
        if (s.every((v) => typeof v === 'number' && Number.isFinite(v))) {
          nextTint.screenColor = [clamp(s[0], 0, 1), clamp(s[1], 0, 1), clamp(s[2], 0, 1)]
        }
      }
      setStageTint(nextTint)
    }
    if (preset.partOpacityOverrides && typeof preset.partOpacityOverrides === 'object') {
      const nextOpacities: Record<string, number> = {}
      for (const [k, v] of Object.entries(preset.partOpacityOverrides)) {
        if (typeof v === 'number' && Number.isFinite(v)) {
          nextOpacities[k] = clamp(v, 0, 1)
        }
      }
      setPartOpacityOverrides(nextOpacities)
    }
    if (preset.facing === -1 || preset.facing === 1) {
      setFacing(preset.facing)
    }
    if (preset.posture && ['standing', 'sitting', 'peeking', 'sleeping'].includes(preset.posture)) {
      setPosture(preset.posture)
    }
    if (preset.poseParts && typeof preset.poseParts === 'object') {
      setActivePoseParts({ ...preset.poseParts })
    }
    if (preset.physicsTuning && typeof preset.physicsTuning === 'object') {
      setPhysicsValues({
        stiffnessScale: typeof preset.physicsTuning.stiffnessScale === 'number' && Number.isFinite(preset.physicsTuning.stiffnessScale) ? clamp(preset.physicsTuning.stiffnessScale, 0.4, 2.2) : 1,
        dampingScale: typeof preset.physicsTuning.dampingScale === 'number' && Number.isFinite(preset.physicsTuning.dampingScale) ? clamp(preset.physicsTuning.dampingScale, 0.4, 2.2) : 1,
        windStrength: typeof preset.physicsTuning.windStrength === 'number' && Number.isFinite(preset.physicsTuning.windStrength) ? clamp(preset.physicsTuning.windStrength, -1.5, 1.5) : 0
      })
    }
    if (preset.parameterOverrides && typeof preset.parameterOverrides === 'object') {
      const nextBuiltins = createDefaultParamValues()
      const nextCustom: Record<string, number> = {}
      for (const [k, v] of Object.entries(preset.parameterOverrides)) {
        if (typeof v !== 'number' || !Number.isFinite(v)) continue
        if (BUILTIN_PARAM_ID_SET.has(k)) {
          nextBuiltins[k as RigParamId] = v
        } else {
          nextCustom[k] = v
        }
      }
      setParamValues(nextBuiltins)
      setCustomParamValues(nextCustom)
    }
    if (preset.runtimeOptions && typeof preset.runtimeOptions === 'object') {
      setRuntimeOptions((prev) => ({
        ...prev,
        ...(typeof preset.runtimeOptions?.autoBlink === 'boolean' ? { autoBlink: preset.runtimeOptions.autoBlink } : {}),
        ...(typeof preset.runtimeOptions?.physicsEnabled === 'boolean' ? { physicsEnabled: preset.runtimeOptions.physicsEnabled } : {}),
        ...(typeof preset.runtimeOptions?.autonomousMicroLife === 'boolean' ? { autonomousMicroLife: preset.runtimeOptions.autonomousMicroLife } : {})
      }))
      if (typeof preset.runtimeOptions.lookAtEnabled === 'boolean') {
        setLookAtEnabled(preset.runtimeOptions.lookAtEnabled)
      }
      if (typeof preset.runtimeOptions.soundEnabled === 'boolean') {
        setSoundEnabled(preset.runtimeOptions.soundEnabled)
      }
    }
  }

  const paramDispatcher = useThrottledPatchDispatch<RigParamId>(PARAM_THROTTLE_MS, (patch) => {
    void onPlayLiveActionRef.current?.('', { parameterOverrides: patch as Record<string, number> })
  })
  const physicsDispatcher = useThrottledPatchDispatch<RigPhysicsKey>(PHYSICS_THROTTLE_MS, (patch) => {
    void onPlayLiveActionRef.current?.('', { physicsTuning: patch })
  })
  const cameraDispatcher = useThrottledPatchDispatch<RigCameraKey>(CAMERA_THROTTLE_MS, (patch) => {
    void onPlayLiveActionRef.current?.('', { camera: patch })
  })
  const exprIntensityDispatcher = useThrottledPatchDispatch<'intensity'>(EXPR_INTENSITY_THROTTLE_MS, (patch) => {
    if (typeof patch.intensity === 'number') {
      void onPlayLiveActionRef.current?.('', { expressionIntensity: patch.intensity })
    }
  })
  const customParamDispatcher = useThrottledPatchDispatch<string>(PARAM_THROTTLE_MS, (patch) => {
    void onPlayLiveActionRef.current?.('', { parameterOverrides: patch as Record<string, number> })
  })
  const soundVolumeDispatcher = useThrottledPatchDispatch<'soundVolume'>(80, (patch) => {
    if (typeof patch.soundVolume === 'number') {
      void onPlayLiveActionRef.current?.('', { soundVolume: patch.soundVolume })
    }
  })
  const timeScaleDispatcher = useThrottledPatchDispatch<'timeScale'>(80, (patch) => {
    if (typeof patch.timeScale === 'number') {
      void onPlayLiveActionRef.current?.('', { timeScale: patch.timeScale })
    }
  })
  const timelineDispatcher = useThrottledPatchDispatch<'seekMotionMs'>(80, (patch) => {
    if (typeof patch.seekMotionMs === 'number') {
      void onPlayLiveActionRef.current?.('', { seekMotionMs: Math.round(patch.seekMotionMs) })
    }
  })
  const tintDispatcher = useThrottledPatchDispatch<'opacity' | 'screenLift'>(80, (patch) => {
    const nextTint: NonNullable<PetActionPlaybackOptions['stageTint']> = {}
    if (typeof patch.opacity === 'number') nextTint.opacity = patch.opacity
    if (typeof patch.screenLift === 'number') nextTint.screenColor = [patch.screenLift, patch.screenLift, patch.screenLift]
    if (Object.keys(nextTint).length > 0) {
      void onPlayLiveActionRef.current?.('', { stageTint: nextTint })
    }
  })
  const partOpacityDispatcher = useThrottledPatchDispatch<string>(80, (patch) => {
    void onPlayLiveActionRef.current?.('', { partOpacityOverrides: patch as Record<string, number> })
  })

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
    setActiveMotionGroup(motionGroup)
  }, [motionGroup, activePack?.id])

  useEffect(() => {
    timelineDispatcher.clearPending()
    timelineDispatcher.resetDispatchClock()
    setTimelineMs(0)
  }, [action.id, activePack?.id])

  useEffect(() => {
    clearPendingGazeTimer()
    paramDispatcher.clearPending()
    physicsDispatcher.clearPending()
    cameraDispatcher.clearPending()
    exprIntensityDispatcher.clearPending()
    customParamDispatcher.clearPending()
    soundVolumeDispatcher.clearPending()
    timeScaleDispatcher.clearPending()
    timelineDispatcher.clearPending()
    tintDispatcher.clearPending()
    partOpacityDispatcher.clearPending()
    lastDispatchedGazeRef.current = null
    paramDispatcher.resetDispatchClock()
    physicsDispatcher.resetDispatchClock()
    cameraDispatcher.resetDispatchClock()
    exprIntensityDispatcher.resetDispatchClock()
    customParamDispatcher.resetDispatchClock()
    soundVolumeDispatcher.resetDispatchClock()
    timeScaleDispatcher.resetDispatchClock()
    timelineDispatcher.resetDispatchClock()
    tintDispatcher.resetDispatchClock()
    partOpacityDispatcher.resetDispatchClock()
    setGaze({ nx: 0, ny: 0 })
    setIsDraggingGaze(false)
    setFacing(1)
    setPosture('standing')
    setActiveOverlay('')
    setWalkPreviewActive(false)
    setRuntimeOptions((prev) => (prev.debugOverlay ? { ...prev, debugOverlay: false } : prev))
    setLookAtEnabled(true)
    setSoundEnabled(true)
    setSoundVolume(0.85)
    setTimeScale(1)
    setPaused(false)
    setTimelineMs(0)
    setStageTint(createDefaultStageTint())
    setSelectedSkin(skins[0] || '')
    setSelectedSkins(skins[0] ? [skins[0]] : [])
    setSkinMixMode(false)
    setSkinCategoryFilter('all')
    setSkinSearchQuery('')
    setCustomParamSearch('')
    setCustomParamGroupFilter('all')
    setPartSearchQuery('')
    setOverlayExpressions([])
    setExpressionMixMode(false)
    setPresetJsonOpen(false)
    setPresetJsonText('')
    setPresetJsonError('')
    setPresetJsonNotice('')
    setPartOpacityOverrides({})
    setPartOpacityExpanded(false)
    setActiveMotionGroup(motionGroup)
    setMotionPriority('force')
    setActiveViseme('')
    setExpressionIntensity(1)
    setCameraValues(createDefaultCameraValues())
    setActivePoseParts({})
    setCustomParamValues({})
    setParamValues(createDefaultParamValues())
    setPhysicsValues(createDefaultPhysicsValues())
    setQaExpanded(false)
    presetDirtyRef.current = false
    if (savedPreset && activePack?.id) {
      applySavedPresetToState(savedPreset)
      appliedPresetKeyRef.current = `${activePack.id}:${JSON.stringify(savedPreset)}`
    } else {
      appliedPresetKeyRef.current = `${activePack?.id || ''}:null`
    }
    return () => {
      clearPendingGazeTimer()
      paramDispatcher.clearPending()
      physicsDispatcher.clearPending()
      cameraDispatcher.clearPending()
      exprIntensityDispatcher.clearPending()
      customParamDispatcher.clearPending()
      soundVolumeDispatcher.clearPending()
      timeScaleDispatcher.clearPending()
      timelineDispatcher.clearPending()
      tintDispatcher.clearPending()
      partOpacityDispatcher.clearPending()
    }
  }, [activePack?.id])

  useEffect(() => {
    if (!activePack?.id || !savedPreset || presetDirtyRef.current) return
    const nextKey = `${activePack.id}:${JSON.stringify(savedPreset)}`
    if (nextKey === appliedPresetKeyRef.current) return
    applySavedPresetToState(savedPreset)
    appliedPresetKeyRef.current = nextKey
  }, [activePack?.id, savedPreset])

  const qaSummary = activePack?.rigSummary?.qaSummary || null
  const qaGates = Array.isArray(qaSummary?.gates) ? qaSummary.gates : []
  const qaTotalCount = typeof qaSummary?.totalCount === 'number' ? qaSummary.totalCount : qaGates.length
  const qaPassedCount = typeof qaSummary?.passedCount === 'number'
    ? qaSummary.passedCount
    : qaGates.filter((gate) => Boolean(gate?.ok)).length
  const qaOk = typeof qaSummary?.ok === 'boolean'
    ? qaSummary.ok
    : (qaTotalCount > 0 && qaPassedCount === qaTotalCount)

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
    const nextRuntimeOptions = (lookAtEnabled && soundEnabled)
      ? runtimeOptions
      : {
          ...runtimeOptions,
          ...(!lookAtEnabled ? { lookAtEnabled: false } : {}),
          ...(!soundEnabled ? { soundEnabled: false } : {})
        }
    void onPlayLiveAction?.(action.id || '', {
      expression: selectedExpression || undefined,
      facing,
      lookAt: { x: gaze.nx, y: gaze.ny },
      runtimeOptions: nextRuntimeOptions,
      ...(motionPriority === 'queued' ? { priority: 2, queueIfBusy: true } : {})
    })
  }

  const handleChangeFacing = (nextFacing: -1 | 1) => {
    presetDirtyRef.current = true
    setFacing(nextFacing)
    if (walkPreviewActive) {
      void onPlayLiveAction?.('', {
        facing: nextFacing,
        motionState: {
          moving: true,
          velocityX: nextFacing * 140,
          velocityY: 0
        }
      })
      return
    }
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

  const handleMotionPetting = () => {
    void onPlayLiveAction?.('', {
      motionState: { petting: 1 },
      expression: 'happy',
      physicsImpulse: { x: 8, y: -4 }
    })
  }

  const handleMotionDizzy = () => {
    void onPlayLiveAction?.('', {
      motionState: { dizzy: 1 },
      physicsImpulse: { x: 26, y: -6 }
    })
  }

  const handleToggleWalkPreview = () => {
    const nextActive = !walkPreviewActive
    setWalkPreviewActive(nextActive)
    void onPlayLiveAction?.('', {
      motionState: {
        moving: nextActive,
        velocityX: nextActive ? facing * 140 : 0,
        velocityY: 0
      }
    })
  }

  const handleToggleRuntimeOption = (key: keyof typeof runtimeOptions) => {
    if (key !== 'debugOverlay') presetDirtyRef.current = true
    const nextRuntimeOptions = {
      ...runtimeOptions,
      [key]: !runtimeOptions[key]
    }
    setRuntimeOptions(nextRuntimeOptions)
    void onPlayLiveAction?.('', { runtimeOptions: nextRuntimeOptions })
  }

  const handleToggleLookAt = () => {
    presetDirtyRef.current = true
    const next = !lookAtEnabled
    setLookAtEnabled(next)
    void onPlayLiveActionRef.current?.('', { runtimeOptions: { lookAtEnabled: next } })
  }

  const handleToggleSoundEnabled = () => {
    presetDirtyRef.current = true
    const next = !soundEnabled
    setSoundEnabled(next)
    void onPlayLiveActionRef.current?.('', { runtimeOptions: { soundEnabled: next } })
  }

  const handleTriggerViseme = (vowel: RigVisemeId) => {
    setActiveViseme(vowel)
    void onPlayLiveActionRef.current?.('', {
      speechTest: { vowel, level: 0.9, durationMs: 900 }
    })
  }

  const handleTriggerSampleSpeech = () => {
    setActiveViseme('sample')
    void onPlayLiveActionRef.current?.('', {
      speechTest: { text: RIG_SAMPLE_SPEECH_TEXT, level: 0.88, durationMs: 2800 }
    })
  }

  const handleSelectExpression = (exprName: string) => {
    presetDirtyRef.current = true
    if (expressionMixMode) {
      if (exprName === selectedExpression) return
      setOverlayExpressions((prev) => {
        const exists = prev.includes(exprName)
        const next = exists
          ? prev.filter((item) => item !== exprName)
          : [...prev, exprName].slice(0, 8)
        void onPlayLiveActionRef.current?.('', { overlayExpressions: next })
        return next
      })
      return
    }
    setSelectedExpression(exprName)
    if (overlayExpressions.length > 0) {
      setOverlayExpressions([])
      void onPlayLiveAction?.('', { expression: exprName, overlayExpressions: [] })
      return
    }
    void onPlayLiveAction?.('', { expression: exprName })
  }

  const handleToggleExpressionMixMode = () => {
    setExpressionMixMode((prev) => {
      const nextMode = !prev
      if (!nextMode && overlayExpressions.length > 0) {
        setOverlayExpressions([])
        void onPlayLiveActionRef.current?.('', { overlayExpressions: [] })
      }
      return nextMode
    })
  }

  const handleSelectPosture = (nextPosture: RigPosture) => {
    presetDirtyRef.current = true
    setPosture(nextPosture)
    void onPlayLiveActionRef.current?.('', { motionState: { posture: nextPosture } })
  }

  const handleOverlayWave = () => {
    setActiveOverlay('waving')
    void onPlayLiveActionRef.current?.('', {
      overlayAction: { actionId: 'waving', weight: 0.9, blendMode: 'override' }
    })
  }

  const handleOverlayNod = () => {
    setActiveOverlay('nod')
    void onPlayLiveActionRef.current?.('', {
      overlayAction: { actionId: 'nod', weight: 0.85, blendMode: 'additive' }
    })
  }

  const handleOverlayClear = () => {
    setActiveOverlay('')
    void onPlayLiveActionRef.current?.('', { clearOverlayAction: true })
  }

  const handlePhysicsTuningChange = (spec: RigPhysicsSliderSpec, rawValue: number) => {
    if (!Number.isFinite(rawValue)) return
    presetDirtyRef.current = true
    const clamped = clamp(rawValue, spec.min, spec.max)
    const rounded = Math.round(clamped * 10) / 10
    const normalized = Math.abs(rounded) < 1e-9 ? 0 : rounded
    setPhysicsValues((prev) => ({ ...prev, [spec.id]: normalized }))
    physicsDispatcher.dispatch(spec.id, normalized)
  }

  const handlePhysicsTuningReset = () => {
    physicsDispatcher.clearPending()
    physicsDispatcher.resetDispatchClock()
    setPhysicsValues(createDefaultPhysicsValues())
    void onPlayLiveActionRef.current?.('', { physicsTuning: { reset: true } })
  }

  const handleParamChange = (spec: RigParamSliderSpec, rawValue: number) => {
    if (!Number.isFinite(rawValue)) return
    presetDirtyRef.current = true
    const clamped = clamp(rawValue, spec.min, spec.max)
    const rounded = spec.decimals === 0
      ? Math.round(clamped)
      : Math.round(clamped * 100) / 100
    const normalized = Math.abs(rounded) < 1e-9 ? 0 : rounded
    setParamValues((prev) => ({ ...prev, [spec.id]: normalized }))
    paramDispatcher.dispatch(spec.id, normalized)
  }

  const handleParamReset = () => {
    paramDispatcher.clearPending()
    paramDispatcher.resetDispatchClock()
    customParamDispatcher.clearPending()
    customParamDispatcher.resetDispatchClock()
    setParamValues(createDefaultParamValues())
    setCustomParamValues({})
    void onPlayLiveActionRef.current?.('', { resetOverrides: true })
  }

  const handleCameraChange = (spec: RigCameraSliderSpec, rawValue: number) => {
    if (!Number.isFinite(rawValue)) return
    presetDirtyRef.current = true
    const clamped = clamp(rawValue, spec.min, spec.max)
    const rounded = Math.round(clamped * 100) / 100
    const normalized = Math.abs(rounded) < 1e-9 ? 0 : rounded
    setCameraValues((prev) => ({ ...prev, [spec.id]: normalized }))
    cameraDispatcher.dispatch(spec.id, normalized)
  }

  const handleCameraReset = () => {
    presetDirtyRef.current = true
    cameraDispatcher.clearPending()
    cameraDispatcher.resetDispatchClock()
    setCameraValues(createDefaultCameraValues())
    void onPlayLiveActionRef.current?.('', { camera: { reset: true } })
  }

  const handleCameraAutoFrame = (mode: 'full' | 'portrait') => {
    presetDirtyRef.current = true
    cameraDispatcher.clearPending()
    cameraDispatcher.resetDispatchClock()
    void onPlayLiveActionRef.current?.('', { camera: { autoFrame: mode } })
  }

  const buildCurrentPreset = (): Live2dStagePreset => {
    const parameterOverrides: Record<string, number> = {}
    for (const spec of RIG_PARAM_SLIDERS) {
      const val = paramValues[spec.id]
      if (val !== spec.defaultValue) parameterOverrides[spec.id] = val
    }
    for (const spec of customParams) {
      if (Object.prototype.hasOwnProperty.call(customParamValues, spec.id)) {
        const val = customParamValues[spec.id]
        if (val !== spec.defaultValue) parameterOverrides[spec.id] = val
      }
    }
    const nonDefaultPartOpacities: Record<string, number> = {}
    for (const [partId, opacity] of Object.entries(partOpacityOverrides)) {
      if (typeof opacity === 'number' && Number.isFinite(opacity) && Math.abs(opacity - 1) > 1e-4) {
        nonDefaultPartOpacities[partId] = Number(clamp(opacity, 0, 1).toFixed(4))
      }
    }
    return {
      camera: { zoom: cameraValues.zoom, offsetX: cameraValues.offsetX, offsetY: cameraValues.offsetY },
      ...(selectedExpression ? { expression: selectedExpression } : {}),
      ...(overlayExpressions.length > 0 ? { overlayExpressions: overlayExpressions.slice(0, 8) } : {}),
      expressionIntensity,
      ...(selectedSkin ? { skin: selectedSkin } : {}),
      ...(selectedSkins.length > 1 ? { skins: selectedSkins } : {}),
      soundVolume,
      timeScale,
      ...(!isDefaultStageTint(stageTint) ? {
        stageTint: {
          opacity: stageTint.opacity,
          multiplyColor: [...stageTint.multiplyColor] as [number, number, number],
          screenColor: [...stageTint.screenColor] as [number, number, number]
        }
      } : {}),
      facing,
      posture,
      ...(Object.keys(activePoseParts).length > 0 ? { poseParts: { ...activePoseParts } } : {}),
      ...(Object.keys(nonDefaultPartOpacities).length > 0 ? { partOpacityOverrides: nonDefaultPartOpacities } : {}),
      physicsTuning: {
        stiffnessScale: physicsValues.stiffnessScale,
        dampingScale: physicsValues.dampingScale,
        windStrength: physicsValues.windStrength
      },
      ...(Object.keys(parameterOverrides).length > 0 ? { parameterOverrides } : {}),
      runtimeOptions: {
        autoBlink: runtimeOptions.autoBlink,
        physicsEnabled: runtimeOptions.physicsEnabled,
        lookAtEnabled,
        autonomousMicroLife: runtimeOptions.autonomousMicroLife,
        soundEnabled
      }
    }
  }

  const sanitizeImportedPresetJson = (rawText: string): { ok: true; value: Live2dStagePreset } | { ok: false; error: string } => {
    const forbidden = new Set(['__proto__', 'constructor', 'prototype'])
    let parsed: unknown
    try {
      parsed = JSON.parse(rawText)
    } catch {
      return { ok: false, error: 'JSON 格式无效，请检查语法后重试。' }
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ok: false, error: '预设 JSON 必须是对象。' }
    }
    const obj = parsed as Record<string, unknown>
    const out: Live2dStagePreset = {}
    const hasSafeKey = (k: string) => Boolean(k && !forbidden.has(k))
    const isFiniteNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

    if (obj.camera && typeof obj.camera === 'object' && !Array.isArray(obj.camera)) {
      const c = obj.camera as Record<string, unknown>
      const cam: NonNullable<Live2dStagePreset['camera']> = {}
      if (isFiniteNum(c.zoom)) cam.zoom = Number(clamp(c.zoom, 0.5, 2.5).toFixed(4))
      if (isFiniteNum(c.offsetX)) cam.offsetX = Number(clamp(c.offsetX, -1, 1).toFixed(4))
      if (isFiniteNum(c.offsetY)) cam.offsetY = Number(clamp(c.offsetY, -1, 1).toFixed(4))
      if (Object.keys(cam).length > 0) out.camera = cam
    }
    if (typeof obj.expression === 'string' && obj.expression.trim()) {
      const expr = obj.expression.trim().slice(0, 64)
      if (hasSafeKey(expr)) out.expression = expr
    }
    if (Array.isArray(obj.overlayExpressions)) {
      const seen = new Set<string>()
      const list: string[] = []
      for (const rawItem of obj.overlayExpressions) {
        if (list.length >= 8) break
        if (typeof rawItem !== 'string') continue
        const item = rawItem.trim().slice(0, 64)
        if (!hasSafeKey(item) || seen.has(item)) continue
        seen.add(item)
        list.push(item)
      }
      if (list.length > 0) out.overlayExpressions = list
    }
    if (isFiniteNum(obj.expressionIntensity)) out.expressionIntensity = Number(clamp(obj.expressionIntensity, 0, 1).toFixed(4))
    if (typeof obj.skin === 'string') {
      const s = obj.skin.trim().slice(0, 64)
      if (hasSafeKey(s)) out.skin = s
    }
    if (Array.isArray(obj.skins)) {
      const seen = new Set<string>()
      const list: string[] = []
      for (const rawItem of obj.skins) {
        if (list.length >= 16) break
        if (typeof rawItem !== 'string') continue
        const item = rawItem.trim().slice(0, 64)
        if (!hasSafeKey(item) || seen.has(item)) continue
        seen.add(item)
        list.push(item)
      }
      if (list.length > 0) out.skins = list
    }
    if (isFiniteNum(obj.soundVolume)) out.soundVolume = Number(clamp(obj.soundVolume, 0, 1).toFixed(4))
    if (isFiniteNum(obj.timeScale)) out.timeScale = Number(clamp(obj.timeScale, 0.1, 4).toFixed(4))
    if (obj.stageTint && typeof obj.stageTint === 'object' && !Array.isArray(obj.stageTint)) {
      const t = obj.stageTint as Record<string, unknown>
      const tint: NonNullable<Live2dStagePreset['stageTint']> = {}
      if (isFiniteNum(t.opacity)) tint.opacity = Number(clamp(t.opacity, 0.1, 1).toFixed(4))
      if (Array.isArray(t.multiplyColor) && t.multiplyColor.length === 3 && t.multiplyColor.every(isFiniteNum)) {
        tint.multiplyColor = [clamp(t.multiplyColor[0], 0, 1), clamp(t.multiplyColor[1], 0, 1), clamp(t.multiplyColor[2], 0, 1)]
      }
      if (Array.isArray(t.screenColor) && t.screenColor.length === 3 && t.screenColor.every(isFiniteNum)) {
        tint.screenColor = [clamp(t.screenColor[0], 0, 1), clamp(t.screenColor[1], 0, 1), clamp(t.screenColor[2], 0, 1)]
      }
      if (Object.keys(tint).length > 0) out.stageTint = tint
    }
    if (obj.facing === -1 || obj.facing === 1) out.facing = obj.facing
    if (typeof obj.posture === 'string' && ['standing', 'sitting', 'peeking', 'sleeping'].includes(obj.posture)) {
      out.posture = obj.posture as RigPosture
    }
    if (obj.poseParts && typeof obj.poseParts === 'object' && !Array.isArray(obj.poseParts)) {
      const poseParts: Record<string, string> = {}
      for (const [k, v] of Object.entries(obj.poseParts as Record<string, unknown>)) {
        if (Object.keys(poseParts).length >= 16) break
        const kk = k.trim().slice(0, 64)
        const vv = typeof v === 'string' ? v.trim().slice(0, 64) : ''
        if (hasSafeKey(kk) && hasSafeKey(vv)) poseParts[kk] = vv
      }
      if (Object.keys(poseParts).length > 0) out.poseParts = poseParts
    }
    if (obj.partOpacityOverrides && typeof obj.partOpacityOverrides === 'object' && !Array.isArray(obj.partOpacityOverrides)) {
      const ops: Record<string, number> = {}
      for (const [k, v] of Object.entries(obj.partOpacityOverrides as Record<string, unknown>)) {
        if (Object.keys(ops).length >= 32) break
        const kk = k.trim().slice(0, 64)
        if (hasSafeKey(kk) && isFiniteNum(v)) ops[kk] = Number(clamp(v, 0, 1).toFixed(4))
      }
      if (Object.keys(ops).length > 0) out.partOpacityOverrides = ops
    }
    if (obj.physicsTuning && typeof obj.physicsTuning === 'object' && !Array.isArray(obj.physicsTuning)) {
      const pt = obj.physicsTuning as Record<string, unknown>
      const outPt: NonNullable<Live2dStagePreset['physicsTuning']> = {}
      if (isFiniteNum(pt.stiffnessScale)) outPt.stiffnessScale = Number(clamp(pt.stiffnessScale, 0.25, 3).toFixed(4))
      if (isFiniteNum(pt.dampingScale)) outPt.dampingScale = Number(clamp(pt.dampingScale, 0.25, 3).toFixed(4))
      if (isFiniteNum(pt.gravityScale)) outPt.gravityScale = Number(clamp(pt.gravityScale, 0, 2.5).toFixed(4))
      if (isFiniteNum(pt.windStrength)) outPt.windStrength = Number(clamp(pt.windStrength, -2, 2).toFixed(4))
      if (Object.keys(outPt).length > 0) out.physicsTuning = outPt
    }
    if (obj.parameterOverrides && typeof obj.parameterOverrides === 'object' && !Array.isArray(obj.parameterOverrides)) {
      const po: Record<string, number> = {}
      for (const [k, v] of Object.entries(obj.parameterOverrides as Record<string, unknown>)) {
        if (Object.keys(po).length >= 32) break
        const kk = k.trim().slice(0, 64)
        if (hasSafeKey(kk) && isFiniteNum(v)) po[kk] = Number(clamp(v, -1000, 1000).toFixed(4))
      }
      if (Object.keys(po).length > 0) out.parameterOverrides = po
    }
    if (obj.runtimeOptions && typeof obj.runtimeOptions === 'object' && !Array.isArray(obj.runtimeOptions)) {
      const ro = obj.runtimeOptions as Record<string, unknown>
      const outRo: NonNullable<Live2dStagePreset['runtimeOptions']> = {}
      for (const key of ['autoBlink', 'physicsEnabled', 'lookAtEnabled', 'autonomousMicroLife', 'soundEnabled'] as const) {
        if (typeof ro[key] === 'boolean') outRo[key] = ro[key]
      }
      if (Object.keys(outRo).length > 0) out.runtimeOptions = outRo
    }
    if (Object.keys(out).length === 0) {
      return { ok: false, error: '预设 JSON 未包含任何有效字段。' }
    }
    return { ok: true, value: out }
  }

  const handleSavePreset = () => {
    if (!activePack?.id || !onSavePreset) return
    const preset = buildCurrentPreset()
    presetDirtyRef.current = false
    appliedPresetKeyRef.current = `${activePack.id}:${JSON.stringify(preset)}`
    void onSavePreset(activePack.id, preset)
  }

  const handleExportPresetJson = () => {
    const preset = buildCurrentPreset()
    const serialized = JSON.stringify(preset, null, 2)
    setPresetJsonText(serialized)
    setPresetJsonError('')
    setPresetJsonNotice('已导出')
    setPresetJsonOpen(true)
    try {
      const writePromise = navigator.clipboard?.writeText?.(serialized)
      if (writePromise && typeof writePromise.catch === 'function') {
        void writePromise.catch(() => {})
      }
    } catch {
      // Clipboard write is optional in restricted webviews.
    }
  }

  const handleTogglePresetImport = () => {
    setPresetJsonError('')
    setPresetJsonNotice('')
    setPresetJsonOpen((prev) => !prev)
  }

  const handleApplyImportedPresetJson = () => {
    const res = sanitizeImportedPresetJson(presetJsonText)
    if (!res.ok) {
      setPresetJsonError(res.error)
      setPresetJsonNotice('')
      return
    }
    const preset = res.value
    setPresetJsonError('')
    setPresetJsonNotice('已导入预设')
    applySavedPresetToState(preset)
    presetDirtyRef.current = false
    const livePayload: PetActionPlaybackOptions = {
      ...(preset.camera ? { camera: preset.camera } : {}),
      ...(preset.expression ? { expression: preset.expression } : {}),
      overlayExpressions: preset.overlayExpressions ?? [],
      ...(typeof preset.expressionIntensity === 'number' ? { expressionIntensity: preset.expressionIntensity } : {}),
      ...(Array.isArray(preset.skins) && preset.skins.length > 0
        ? { skins: preset.skins }
        : (preset.skin ? { skin: preset.skin } : {})),
      ...(typeof preset.soundVolume === 'number' ? { soundVolume: preset.soundVolume } : {}),
      ...(typeof preset.timeScale === 'number' ? { timeScale: preset.timeScale } : {}),
      ...(preset.stageTint ? { stageTint: preset.stageTint } : {}),
      ...(preset.facing === -1 || preset.facing === 1 ? { facing: preset.facing } : {}),
      ...(preset.posture ? { motionState: { posture: preset.posture } } : {}),
      ...(preset.partOpacityOverrides ? { partOpacityOverrides: preset.partOpacityOverrides } : {}),
      ...(preset.physicsTuning ? { physicsTuning: preset.physicsTuning } : {}),
      ...(preset.parameterOverrides ? { parameterOverrides: preset.parameterOverrides } : {})
    }
    void onPlayLiveActionRef.current?.('', livePayload)
    if (activePack?.id && onSavePreset) {
      appliedPresetKeyRef.current = `${activePack.id}:${JSON.stringify(preset)}`
      void onSavePreset(activePack.id, preset)
    }
  }

  const handleClearPreset = () => {
    if (!activePack?.id || !onSavePreset) return
    presetDirtyRef.current = false
    appliedPresetKeyRef.current = `${activePack.id}:null`
    void onSavePreset(activePack.id, null)
  }

  const handleExpressionIntensityChange = (rawValue: number) => {
    if (!Number.isFinite(rawValue)) return
    presetDirtyRef.current = true
    const normalized = Math.round(clamp(rawValue, 0, 1) * 100) / 100
    setExpressionIntensity(normalized)
    exprIntensityDispatcher.dispatch('intensity', normalized)
  }

  const handleSoundVolumeChange = (rawValue: number) => {
    if (!Number.isFinite(rawValue)) return
    presetDirtyRef.current = true
    const normalized = Math.round(clamp(rawValue, 0, 1) * 100) / 100
    setSoundVolume(normalized)
    soundVolumeDispatcher.dispatch('soundVolume', normalized)
  }

  const handleTogglePaused = () => {
    const next = !paused
    setPaused(next)
    void onPlayLiveActionRef.current?.('', { paused: next })
  }

  const handleReplayMotion = () => {
    timelineDispatcher.clearPending()
    timelineDispatcher.resetDispatchClock()
    setTimelineMs(0)
    setPaused(false)
    void onPlayLiveActionRef.current?.('', { seekMotionMs: 0, paused: false })
  }

  const handleTimelineScrub = (rawValue: number) => {
    if (!Number.isFinite(rawValue)) return
    const nextMs = Math.round(clamp(rawValue, 0, clipDurationMs))
    setTimelineMs(nextMs)
    timelineDispatcher.dispatch('seekMotionMs', nextMs)
  }

  const handleSelectTintPreset = (presetValue: RigStageTintValues) => {
    presetDirtyRef.current = true
    tintDispatcher.clearPending()
    tintDispatcher.resetDispatchClock()
    const nextTint: RigStageTintValues = {
      opacity: presetValue.opacity,
      multiplyColor: [...presetValue.multiplyColor] as [number, number, number],
      screenColor: [...presetValue.screenColor] as [number, number, number]
    }
    setStageTint(nextTint)
    void onPlayLiveActionRef.current?.('', { stageTint: nextTint })
  }

  const handleTintOpacityChange = (rawValue: number) => {
    if (!Number.isFinite(rawValue)) return
    presetDirtyRef.current = true
    const normalized = Math.round(clamp(rawValue, 0.1, 1) * 100) / 100
    setStageTint((prev) => ({ ...prev, opacity: normalized }))
    tintDispatcher.dispatch('opacity', normalized)
  }

  const handleTintScreenChange = (rawValue: number) => {
    if (!Number.isFinite(rawValue)) return
    presetDirtyRef.current = true
    const normalized = Math.round(clamp(rawValue, 0, 0.4) * 100) / 100
    setStageTint((prev) => ({ ...prev, screenColor: [normalized, normalized, normalized] }))
    tintDispatcher.dispatch('screenLift', normalized)
  }

  const handleTintReset = () => {
    presetDirtyRef.current = true
    tintDispatcher.clearPending()
    tintDispatcher.resetDispatchClock()
    setStageTint(createDefaultStageTint())
    void onPlayLiveActionRef.current?.('', { stageTint: { reset: true } })
  }

  const handleSelectSpeedPreset = (presetSpeed: number) => {
    presetDirtyRef.current = true
    timeScaleDispatcher.clearPending()
    timeScaleDispatcher.resetDispatchClock()
    setTimeScale(presetSpeed)
    void onPlayLiveActionRef.current?.('', { timeScale: presetSpeed })
  }

  const handleTimeScaleChange = (rawValue: number) => {
    if (!Number.isFinite(rawValue)) return
    presetDirtyRef.current = true
    const normalized = Math.round(clamp(rawValue, 0.25, 2) * 100) / 100
    setTimeScale(normalized)
    timeScaleDispatcher.dispatch('timeScale', normalized)
  }

  const handleSelectSkin = (skinName: string) => {
    presetDirtyRef.current = true
    if (skinMixMode) {
      setSelectedSkins((prev) => {
        const exists = prev.includes(skinName)
        let next: string[]
        if (exists) {
          if (prev.length <= 1) return prev
          next = prev.filter((s) => s !== skinName)
        } else {
          next = [...prev, skinName].slice(0, 16)
        }
        setSelectedSkin(next[0] || skinName)
        void onPlayLiveActionRef.current?.('', { skins: next })
        return next
      })
      return
    }
    setSelectedSkin(skinName)
    setSelectedSkins([skinName])
    void onPlayLiveActionRef.current?.('', { skin: skinName })
  }

  const handleToggleSkinMixMode = () => {
    setSkinMixMode((prev) => {
      const nextMode = !prev
      if (!nextMode && selectedSkins.length > 1) {
        const primary = selectedSkins[0] || skins[0] || ''
        if (primary) {
          setSelectedSkin(primary)
          setSelectedSkins([primary])
          void onPlayLiveActionRef.current?.('', { skin: primary })
        }
      }
      return nextMode
    })
  }

  const handlePartOpacityChange = (partId: string, rawValue: number) => {
    if (!Number.isFinite(rawValue)) return
    presetDirtyRef.current = true
    const normalized = Math.round(clamp(rawValue, 0, 1) * 100) / 100
    setPartOpacityOverrides((prev) => ({ ...prev, [partId]: normalized }))
    partOpacityDispatcher.dispatch(partId, normalized)
  }

  const handlePartOpacityReset = () => {
    presetDirtyRef.current = true
    partOpacityDispatcher.clearPending()
    partOpacityDispatcher.resetDispatchClock()
    setPartOpacityOverrides({})
    void onPlayLiveActionRef.current?.('', { resetPartOpacities: true })
  }

  const handleTriggerMotionGroup = (group: string) => {
    setActiveMotionGroup(group)
    void onPlayLiveActionRef.current?.('', {
      motionGroup: group,
      ...(motionPriority === 'queued' ? { priority: 2, queueIfBusy: true } : {})
    })
  }

  const handleSelectPosePart = (groupId: string, partId: string) => {
    presetDirtyRef.current = true
    setActivePoseParts((prev) => ({ ...prev, [groupId]: partId }))
    void onPlayLiveActionRef.current?.('', { posePart: { groupId, partId } })
  }

  const handleTriggerHitArea = (areaId: string) => {
    void onPlayLiveActionRef.current?.('', { hitAreaTest: areaId })
  }

  const handleCustomParamChange = (
    spec: { id: string; min: number; max: number; decimals: number },
    rawValue: number
  ) => {
    if (!Number.isFinite(rawValue)) return
    presetDirtyRef.current = true
    const clamped = clamp(rawValue, spec.min, spec.max)
    const rounded = spec.decimals === 0 ? Math.round(clamped) : Math.round(clamped * 100) / 100
    const normalized = Math.abs(rounded) < 1e-9 ? 0 : rounded
    setCustomParamValues((prev) => ({ ...prev, [spec.id]: normalized }))
    customParamDispatcher.dispatch(spec.id, normalized)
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
          <div className="rig-play-actions">
            <div className="rig-facing-segmented" role="group" aria-label="动作调度策略">
              <button
                type="button"
                className={motionPriority === 'force' ? 'rig-facing-btn active' : 'rig-facing-btn'}
                data-testid="rig-motion-priority-force"
                aria-pressed={motionPriority === 'force'}
                onClick={() => setMotionPriority('force')}
              >
                强制打断
              </button>
              <button
                type="button"
                className={motionPriority === 'queued' ? 'rig-facing-btn active' : 'rig-facing-btn'}
                data-testid="rig-motion-priority-queued"
                aria-pressed={motionPriority === 'queued'}
                onClick={() => setMotionPriority('queued')}
              >
                排队播放
              </button>
            </div>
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

          <div className="rig-physics-actions" role="group" aria-label="物理脉冲与动作触发">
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
            <button
              type="button"
              className="ghost rig-workbench-btn"
              data-testid="rig-motion-petting"
              onClick={handleMotionPetting}
            >
              <PettingIcon size={12} />
              <span>抚摸</span>
            </button>
            <button
              type="button"
              className="ghost rig-workbench-btn"
              data-testid="rig-motion-dizzy"
              onClick={handleMotionDizzy}
            >
              <DizzyIcon size={12} />
              <span>摇晕</span>
            </button>
            <button
              type="button"
              className={walkPreviewActive ? 'ghost rig-workbench-btn active' : 'ghost rig-workbench-btn'}
              data-testid="rig-motion-walk-preview"
              aria-pressed={walkPreviewActive}
              onClick={handleToggleWalkPreview}
            >
              <WalkIcon size={12} />
              <span>散步测试</span>
            </button>
          </div>
        </div>

        <div className="rig-toggle-group" role="group" aria-label="实时运行开关">
          {([
            ['autonomousMicroLife', '自然微动作', 'rig-toggle-autonomous-micro-life'],
            ['physicsEnabled', '物理', 'rig-toggle-physics-enabled'],
            ['autoBlink', '自动眨眼', 'rig-toggle-auto-blink'],
            ['debugOverlay', '骨架/热区', 'rig-toggle-debug-overlay']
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
          <button
            type="button"
            className={lookAtEnabled ? 'rig-toggle-pill active' : 'rig-toggle-pill'}
            data-testid="rig-toggle-look-at"
            role="switch"
            aria-checked={lookAtEnabled}
            aria-label="全局鼠标跟随"
            onClick={handleToggleLookAt}
          >
            <span>全局跟随</span>
            <span className={lookAtEnabled ? 'rig-toggle-switch on' : 'rig-toggle-switch'} aria-hidden="true">
              <span />
            </span>
          </button>
          <button
            type="button"
            className={soundEnabled ? 'rig-toggle-pill active' : 'rig-toggle-pill'}
            data-testid="rig-toggle-sound-enabled"
            role="switch"
            aria-checked={soundEnabled}
            aria-label="动作音效"
            onClick={handleToggleSoundEnabled}
          >
            <span>动作音效</span>
            <span className={soundEnabled ? 'rig-toggle-switch on' : 'rig-toggle-switch'} aria-hidden="true">
              <span />
            </span>
          </button>
        </div>

        <div className="rig-param-row rig-sound-volume-row">
          <div className="rig-param-row-head">
            <label className="rig-param-label" htmlFor="rig-sound-volume-input">
              <span>动作音量</span>
              <code className="rig-param-code">soundVolume</code>
            </label>
            <span className="rig-param-value" data-testid="rig-sound-volume-value">
              {`${Math.round(soundVolume * 100)}%`}
            </span>
          </div>
          <input
            id="rig-sound-volume-input"
            type="range"
            className="rig-param-slider"
            data-testid="rig-sound-volume-slider"
            min={0}
            max={1}
            step={0.05}
            value={soundVolume}
            aria-label="动作音量 soundVolume"
            onChange={(event) => handleSoundVolumeChange(Number(event.target.value))}
          />
        </div>

        <div className="rig-workbench-subrow rig-playback-transport" data-testid="rig-playback-transport">
          <div className="rig-workbench-subhead">
            <span className="rig-workbench-sublabel">播放控制</span>
            <div className="rig-physics-actions" role="group" aria-label="播放暂停与重播">
              <button
                type="button"
                className={paused ? 'ghost rig-workbench-btn active' : 'ghost rig-workbench-btn'}
                data-testid="rig-playback-pause-btn"
                aria-pressed={paused}
                onClick={handleTogglePaused}
              >
                {paused ? <PlayLiveIcon size={12} /> : <PauseIcon size={12} />}
                <span>{paused ? '继续' : '暂停'}</span>
              </button>
              <button
                type="button"
                className="ghost rig-workbench-btn"
                data-testid="rig-playback-replay-btn"
                onClick={handleReplayMotion}
              >
                <ReplayIcon size={12} />
                <span>重播</span>
              </button>
            </div>
          </div>
          <div className="rig-facing-segmented rig-speed-presets" role="group" aria-label="播放倍速预设">
            {RIG_SPEED_PRESETS.map((presetSpeed) => (
              <button
                key={presetSpeed}
                type="button"
                className={Math.abs(timeScale - presetSpeed) < 1e-3 ? 'rig-facing-btn active' : 'rig-facing-btn'}
                data-testid={`rig-speed-preset-${presetSpeed}`}
                aria-pressed={Math.abs(timeScale - presetSpeed) < 1e-3}
                onClick={() => handleSelectSpeedPreset(presetSpeed)}
              >
                {`${presetSpeed}x`}
              </button>
            ))}
          </div>
          <div className="rig-param-row">
            <div className="rig-param-row-head">
              <label className="rig-param-label" htmlFor="rig-time-scale-input">
                <span>播放倍速</span>
                <code className="rig-param-code">timeScale</code>
              </label>
              <span className="rig-param-value" data-testid="rig-time-scale-value">
                {`${timeScale.toFixed(2)}x`}
              </span>
            </div>
            <input
              id="rig-time-scale-input"
              type="range"
              className="rig-param-slider"
              data-testid="rig-time-scale-slider"
              min={0.25}
              max={2}
              step={0.05}
              value={timeScale}
              aria-label="播放倍速 timeScale"
              onChange={(event) => handleTimeScaleChange(Number(event.target.value))}
            />
          </div>
          <div className="rig-param-row rig-timeline-scrubber" data-testid="rig-timeline-scrubber">
            <div className="rig-param-row-head">
              <label className="rig-param-label" htmlFor="rig-timeline-input">
                <span>动作进度</span>
                <code className="rig-param-code">seekMotionMs</code>
              </label>
              <span className="rig-param-value" data-testid="rig-timeline-value">
                {`${timelineMs}ms / ${clipDurationMs}ms`}
              </span>
            </div>
            <input
              id="rig-timeline-input"
              type="range"
              className="rig-param-slider"
              data-testid="rig-timeline-slider"
              min={0}
              max={clipDurationMs}
              step={10}
              value={Math.min(timelineMs, clipDurationMs)}
              aria-label="动作进度 seekMotionMs"
              onChange={(event) => handleTimelineScrub(Number(event.target.value))}
            />
          </div>
        </div>

        <div className="rig-workbench-subrow">
          <span className="rig-workbench-sublabel">姿态预设</span>
          <div className="rig-facing-segmented rig-posture-segmented" role="group" aria-label="姿态预设">
            {RIG_POSTURE_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                className={posture === opt.id ? 'rig-facing-btn active' : 'rig-facing-btn'}
                data-testid={`rig-posture-${opt.id}`}
                aria-pressed={posture === opt.id}
                onClick={() => handleSelectPosture(opt.id)}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        <div className="rig-workbench-subrow">
          <div className="rig-workbench-subhead">
            <span className="rig-workbench-sublabel">叠加动作层</span>
            <span className={`badge ${activeOverlay ? 'badge-accent' : 'badge-neutral'}`} data-testid="rig-overlay-active-badge">
              {activeOverlay === 'waving' ? 'waving · override' : activeOverlay === 'nod' ? 'nod · additive' : '未叠加'}
            </span>
          </div>
          <div className="rig-physics-actions" role="group" aria-label="叠加动作层">
            <button
              type="button"
              className={activeOverlay === 'waving' ? 'ghost rig-workbench-btn active' : 'ghost rig-workbench-btn'}
              data-testid="rig-overlay-wave"
              aria-pressed={activeOverlay === 'waving'}
              onClick={handleOverlayWave}
            >
              <OverlayLayerIcon size={12} />
              <span>叠加挥手</span>
            </button>
            <button
              type="button"
              className={activeOverlay === 'nod' ? 'ghost rig-workbench-btn active' : 'ghost rig-workbench-btn'}
              data-testid="rig-overlay-nod"
              aria-pressed={activeOverlay === 'nod'}
              onClick={handleOverlayNod}
            >
              <OverlayLayerIcon size={12} />
              <span>叠加点头</span>
            </button>
            <button
              type="button"
              className="ghost rig-workbench-btn"
              data-testid="rig-overlay-clear"
              onClick={handleOverlayClear}
            >
              <ClearOverlayIcon size={12} />
              <span>清除叠加</span>
            </button>
          </div>
        </div>
      </div>

      {expressions.length > 0 ? (
        <div className="rig-workbench-section">
          <div className="rig-workbench-section-head">
            <span className="rig-workbench-label">表情预览</span>
            <div className="rig-skin-head-actions">
              {expressions.length >= 2 ? (
                <button
                  type="button"
                  className={expressionMixMode ? 'rig-chip active' : 'rig-chip'}
                  data-testid="rig-expression-mix-toggle"
                  aria-pressed={expressionMixMode}
                  onClick={handleToggleExpressionMixMode}
                >
                  {expressionMixMode ? '叠加' : '单选'}
                </button>
              ) : null}
              <span className="badge badge-accent" data-testid="rig-selected-expression">
                {expressionMixMode && overlayExpressions.length > 0
                  ? `${selectedExpression} +${overlayExpressions.length}`
                  : selectedExpression}
              </span>
            </div>
          </div>
          <div className="rig-chip-group" role="group" aria-label="表情切换" data-testid="rig-expression-chips">
            {expressions.map((exprName) => {
              const isSelected = exprName === selectedExpression || (expressionMixMode && overlayExpressions.includes(exprName))
              return (
                <button
                  key={exprName}
                  type="button"
                  className={isSelected ? 'rig-chip active' : 'rig-chip'}
                  data-testid={`rig-expression-btn-${exprName}`}
                  aria-pressed={isSelected}
                  onClick={() => handleSelectExpression(exprName)}
                >
                  {exprName}
                </button>
              )
            })}
          </div>
          <div className="rig-param-row rig-expr-intensity-row">
            <div className="rig-param-row-head">
              <label className="rig-param-label" htmlFor="rig-expression-intensity-input">
                <span>表情强度</span>
                <code className="rig-param-code">expressionIntensity</code>
              </label>
              <span className="rig-param-value" data-testid="rig-expression-intensity-value">
                {`${Math.round(expressionIntensity * 100)}%`}
              </span>
            </div>
            <input
              id="rig-expression-intensity-input"
              type="range"
              className="rig-param-slider"
              data-testid="rig-expression-intensity-slider"
              min={0}
              max={1}
              step={0.05}
              value={expressionIntensity}
              aria-label="表情强度 expressionIntensity"
              onChange={(event) => handleExpressionIntensityChange(Number(event.target.value))}
            />
          </div>
        </div>
      ) : null}

      {poseGroups.length > 0 ? (
        <div className="rig-workbench-section rig-pose-groups-section" data-testid="rig-pose-groups">
          <div className="rig-workbench-section-head">
            <span className="rig-workbench-label">装扮与姿态切换</span>
            <span className="rig-workbench-count">{poseGroups.length}</span>
          </div>
          {poseGroups.map((group) => {
            const currentPartId = activePoseParts[group.id] || group.partIds[0] || ''
            return (
              <div key={group.id} className="rig-workbench-subrow">
                <span className="rig-workbench-sublabel">{group.label || group.id}</span>
                <div className="rig-chip-group" role="group" aria-label={group.label || group.id}>
                  {group.partIds.map((partId) => {
                    const isSelected = currentPartId === partId
                    const partLabel = group.partLabels?.[partId] || partId
                    return (
                      <button
                        key={partId}
                        type="button"
                        className={isSelected ? 'rig-chip active' : 'rig-chip'}
                        data-testid={`rig-pose-part-${partId}`}
                        aria-pressed={isSelected}
                        onClick={() => handleSelectPosePart(group.id, partId)}
                      >
                        {partLabel}
                      </button>
                    )
                  })}
                </div>
              </div>
            )
          })}
        </div>
      ) : null}

      {hitAreas.length > 0 ? (
        <div className="rig-workbench-section rig-hitarea-studio" data-testid="rig-hitarea-studio">
          <div className="rig-workbench-section-head">
            <span className="rig-workbench-label">交互热区测试</span>
            <span className="rig-workbench-count">{hitAreas.length}</span>
          </div>
          <div className="rig-chip-group" role="group" aria-label="交互热区触发">
            {hitAreas.map((area) => (
              <button
                key={area.id}
                type="button"
                className="rig-chip"
                data-testid={`rig-hitarea-btn-${area.id}`}
                onClick={() => handleTriggerHitArea(area.id)}
              >
                {area.label || area.id}
              </button>
            ))}
          </div>
        </div>
      ) : null}

      {skins.length >= 2 ? (
        <div className="rig-workbench-section rig-skin-section" data-testid="rig-skin-selector">
          <div className="rig-workbench-section-head">
            <span className="rig-workbench-label">外观皮肤</span>
            <div className="rig-skin-head-actions">
              <button
                type="button"
                className={skinMixMode ? 'rig-chip active' : 'rig-chip'}
                data-testid="rig-skin-mix-toggle"
                aria-pressed={skinMixMode}
                onClick={handleToggleSkinMixMode}
              >
                {skinMixMode ? '混搭' : '单选'}
              </button>
              <span className="badge badge-accent">
                {skinMixMode && selectedSkins.length > 1 ? `${selectedSkins.length} 层` : (selectedSkin || skins[0])}
              </span>
            </div>
          </div>
          {skins.length > 6 ? (() => {
            const skinCategories: string[] = []
            const seenCats = new Set<string>()
            for (const s of skins) {
              const slashIdx = s.indexOf('/')
              if (slashIdx > 0) {
                const prefix = s.slice(0, slashIdx)
                if (!seenCats.has(prefix)) {
                  seenCats.add(prefix)
                  skinCategories.push(prefix)
                }
              }
            }
            return (
              <div className="rig-filter-bar" data-testid="rig-skin-filter-bar">
                {skinCategories.length >= 2 ? (
                  <div className="rig-chip-group rig-filter-cats" role="group" aria-label="皮肤分类筛选">
                    <button
                      type="button"
                      className={skinCategoryFilter === 'all' ? 'rig-chip active' : 'rig-chip'}
                      data-testid="rig-skin-cat-all"
                      aria-pressed={skinCategoryFilter === 'all'}
                      onClick={() => setSkinCategoryFilter('all')}
                    >
                      全部
                    </button>
                    {skinCategories.map((cat) => (
                      <button
                        key={cat}
                        type="button"
                        className={skinCategoryFilter === cat ? 'rig-chip active' : 'rig-chip'}
                        data-testid={`rig-skin-cat-${cat}`}
                        aria-pressed={skinCategoryFilter === cat}
                        onClick={() => setSkinCategoryFilter(cat)}
                      >
                        {cat}
                      </button>
                    ))}
                  </div>
                ) : null}
                <input
                  type="search"
                  className="text-input rig-filter-input"
                  data-testid="rig-skin-search-input"
                  placeholder="筛选皮肤..."
                  aria-label="筛选皮肤"
                  value={skinSearchQuery}
                  onChange={(event) => setSkinSearchQuery(event.target.value)}
                />
              </div>
            )
          })() : null}
          <div className="rig-chip-group" role="group" aria-label="外观皮肤切换">
            {(() => {
              const normalizedQuery = skinSearchQuery.trim().toLowerCase()
              const visibleSkins = skins.length > 6
                ? skins.filter((skinName) => {
                    if (skinCategoryFilter !== 'all' && !skinName.startsWith(`${skinCategoryFilter}/`)) return false
                    if (normalizedQuery && !skinName.toLowerCase().includes(normalizedQuery)) return false
                    return true
                  })
                : skins
              if (visibleSkins.length === 0) {
                return <span className="rig-filter-empty" data-testid="rig-skin-filter-empty">无匹配皮肤</span>
              }
              return visibleSkins.map((skinName) => {
                const isSelected = skinMixMode
                  ? selectedSkins.includes(skinName)
                  : (selectedSkin || skins[0]) === skinName
                return (
                  <button
                    key={skinName}
                    type="button"
                    className={isSelected ? 'rig-chip active' : 'rig-chip'}
                    data-testid={`rig-skin-btn-${skinName}`}
                    aria-pressed={isSelected}
                    onClick={() => handleSelectSkin(skinName)}
                  >
                    {skinName}
                  </button>
                )
              })
            })()}
          </div>
        </div>
      ) : null}

      {motionGroups.length > 0 ? (
        <div className="rig-workbench-section">
          <div className="rig-workbench-section-head">
            <span className="rig-workbench-label">动作分组</span>
            <span className="rig-workbench-count">{motionGroups.length}</span>
          </div>
          <div className="rig-chip-group" data-testid="rig-motion-groups" role="group" aria-label="动作分组触发">
            {motionGroups.map((group) => {
              const currentGroup = activeMotionGroup || motionGroup
              const isCurrent = Boolean(currentGroup && currentGroup.toLowerCase() === group.toLowerCase())
              return (
                <button
                  key={group}
                  type="button"
                  className={isCurrent ? 'rig-motion-pill active' : 'rig-motion-pill'}
                  data-testid={`rig-motion-group-${group}`}
                  aria-pressed={isCurrent}
                  onClick={() => handleTriggerMotionGroup(group)}
                >
                  {group}
                </button>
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

        <div className="rig-gaze-corners" role="group" aria-label="对角视线快捷测试">
          {RIG_GAZE_CORNERS.map((corner) => (
            <button
              key={corner.id}
              type="button"
              className="ghost rig-workbench-btn rig-gaze-corner-btn"
              data-testid={`rig-gaze-corner-${corner.id}`}
              onClick={() => applyGazePoint(corner.nx, corner.ny, true)}
            >
              <span>{corner.label}</span>
            </button>
          ))}
        </div>

        <div className="rig-gaze-readout" data-testid="rig-gaze-readout">
          <span><code>nx</code> {gaze.nx.toFixed(2)}</span>
          <span><code>ny</code> {gaze.ny.toFixed(2)}</span>
          <span><code>ParamAngleX</code> {simParams.angleX.toFixed(1)}°</span>
          <span><code>ParamAngleY</code> {simParams.angleY.toFixed(1)}°</span>
          <span><code>ParamBodyAngleX</code> {simParams.bodyAngleX.toFixed(1)}°</span>
        </div>
      </div>

      <div className="rig-workbench-section rig-lipsync-studio" data-testid="rig-lipsync-studio">
        <div className="rig-workbench-section-head">
          <span className="rig-workbench-label">口型与台词演练</span>
          <button
            type="button"
            className={activeViseme === 'sample' ? 'primary rig-speech-sample-btn' : 'ghost rig-workbench-btn rig-speech-sample-btn'}
            data-testid="rig-speech-sample-btn"
            onClick={handleTriggerSampleSpeech}
          >
            <PlayLiveIcon size={12} />
            <span>试听台词口型</span>
          </button>
        </div>
        <div className="rig-viseme-row" role="group" aria-label="元音口型测试">
          {RIG_VISEME_OPTIONS.map((v) => (
            <button
              key={v.id}
              type="button"
              className={activeViseme === v.id ? 'rig-chip active' : 'rig-chip'}
              data-testid={`rig-viseme-${v.id}`}
              aria-pressed={activeViseme === v.id}
              onClick={() => handleTriggerViseme(v.id)}
            >
              {v.label}
            </button>
          ))}
        </div>
      </div>

      <div className="rig-workbench-section rig-param-studio rig-camera-studio" data-testid="rig-camera-studio">
        <div className="rig-workbench-section-head">
          <span className="rig-workbench-label">镜头构图与缩放</span>
          <div className="rig-camera-actions">
            <button
              type="button"
              className="ghost rig-workbench-btn"
              data-testid="rig-camera-auto-full"
              onClick={() => handleCameraAutoFrame('full')}
            >
              <span>全身居中</span>
            </button>
            <button
              type="button"
              className="ghost rig-workbench-btn"
              data-testid="rig-camera-auto-portrait"
              onClick={() => handleCameraAutoFrame('portrait')}
            >
              <span>半身特写</span>
            </button>
            <button
              type="button"
              className="ghost rig-gaze-reset-btn rig-param-reset-btn"
              data-testid="rig-camera-reset"
              onClick={handleCameraReset}
            >
              <ResetGazeIcon size={12} />
              <span>重置镜头</span>
            </button>
          </div>
        </div>

        <div className="rig-param-list">
          {RIG_CAMERA_SLIDERS.map((spec) => {
            const currentValue = cameraValues[spec.id]
            const inputId = `rig-camera-input-${spec.id}`
            return (
              <div key={spec.id} className="rig-param-row">
                <div className="rig-param-row-head">
                  <label className="rig-param-label" htmlFor={inputId}>
                    <span>{spec.label}</span>
                    <code className="rig-param-code">{spec.id}</code>
                  </label>
                  <span className="rig-param-value" data-testid={`rig-camera-value-${spec.id}`}>
                    {formatCameraValue(currentValue, spec)}
                  </span>
                </div>
                <input
                  id={inputId}
                  type="range"
                  className="rig-param-slider"
                  data-testid={`rig-camera-slider-${spec.id}`}
                  min={spec.min}
                  max={spec.max}
                  step={spec.step}
                  value={currentValue}
                  aria-label={`${spec.label} ${spec.id}`}
                  onChange={(event) => handleCameraChange(spec, Number(event.target.value))}
                />
              </div>
            )
          })}
        </div>

        {activePack?.id && onSavePreset ? (
          <div className="rig-preset-bar" data-testid="rig-preset-bar">
            <div className="rig-preset-bar-meta">
              <span className="rig-workbench-sublabel">模型默认预设</span>
              {savedPreset ? (
                <span className="badge badge-accent" data-testid="rig-preset-saved-badge">
                  已保存预设
                </span>
              ) : null}
            </div>
            <div className="rig-preset-bar-actions">
              <button
                type="button"
                className="ghost rig-workbench-btn"
                data-testid="rig-save-preset-btn"
                onClick={handleSavePreset}
              >
                <span>保存为默认预设</span>
              </button>
              <button
                type="button"
                className="ghost rig-workbench-btn"
                data-testid="rig-preset-export-btn"
                onClick={handleExportPresetJson}
              >
                <span>导出 JSON</span>
              </button>
              <button
                type="button"
                className={presetJsonOpen ? 'ghost rig-workbench-btn active' : 'ghost rig-workbench-btn'}
                data-testid="rig-preset-import-toggle"
                aria-expanded={presetJsonOpen}
                onClick={handleTogglePresetImport}
              >
                <span>导入 JSON</span>
              </button>
              {savedPreset ? (
                <button
                  type="button"
                  className="ghost rig-workbench-btn"
                  data-testid="rig-clear-preset-btn"
                  onClick={handleClearPreset}
                >
                  <span>清除预设</span>
                </button>
              ) : null}
            </div>
            {presetJsonOpen ? (
              <div className="rig-preset-json-panel" data-testid="rig-preset-json-panel">
                <textarea
                  className="rig-preset-json-input"
                  data-testid="rig-preset-json-input"
                  aria-label="模型预设 JSON"
                  value={presetJsonText}
                  placeholder='{"camera":{"zoom":1.2},"expression":"happy"}'
                  onChange={(event) => {
                    setPresetJsonText(event.target.value)
                    if (presetJsonError) setPresetJsonError('')
                  }}
                />
                {presetJsonError ? (
                  <span className="rig-preset-json-error" data-testid="rig-preset-json-error" role="alert">
                    {presetJsonError}
                  </span>
                ) : null}
                <div className="rig-preset-json-actions">
                  <span className="rig-workbench-sublabel" data-testid="rig-preset-json-notice">
                    {presetJsonNotice || '粘贴预设 JSON 后点击应用'}
                  </span>
                  <button
                    type="button"
                    className="ghost rig-workbench-btn"
                    data-testid="rig-preset-import-apply-btn"
                    onClick={handleApplyImportedPresetJson}
                  >
                    <span>应用预设</span>
                  </button>
                </div>
              </div>
            ) : null}
          </div>
        ) : null}
      </div>

      <div className="rig-workbench-section rig-param-studio rig-tint-studio" data-testid="rig-tint-studio">
        <div className="rig-workbench-section-head">
          <span className="rig-workbench-label">舞台光影与透明度</span>
          <button
            type="button"
            className="ghost rig-gaze-reset-btn rig-param-reset-btn"
            data-testid="rig-tint-reset"
            onClick={handleTintReset}
          >
            <ResetGazeIcon size={12} />
            <span>重置光影</span>
          </button>
        </div>

        <div className="rig-facing-segmented rig-tint-presets" role="group" aria-label="光影预设">
          {RIG_TINT_PRESETS.map((preset) => {
            const isActive = (
              Math.abs(stageTint.opacity - preset.value.opacity) <= 1e-3
              && rgb3Equals(stageTint.multiplyColor, preset.value.multiplyColor)
              && rgb3Equals(stageTint.screenColor, preset.value.screenColor)
            )
            return (
              <button
                key={preset.id}
                type="button"
                className={isActive ? 'rig-facing-btn active' : 'rig-facing-btn'}
                data-testid={`rig-tint-preset-${preset.id}`}
                aria-pressed={isActive}
                onClick={() => handleSelectTintPreset(preset.value)}
              >
                {preset.label}
              </button>
            )
          })}
        </div>

        <div className="rig-param-list">
          <div className="rig-param-row">
            <div className="rig-param-row-head">
              <label className="rig-param-label" htmlFor="rig-tint-opacity-input">
                <span>全局透明度</span>
                <code className="rig-param-code">opacity</code>
              </label>
              <span className="rig-param-value" data-testid="rig-tint-opacity-value">
                {`${Math.round(stageTint.opacity * 100)}%`}
              </span>
            </div>
            <input
              id="rig-tint-opacity-input"
              type="range"
              className="rig-param-slider"
              data-testid="rig-tint-opacity-slider"
              min={0.1}
              max={1}
              step={0.05}
              value={stageTint.opacity}
              aria-label="全局透明度 opacity"
              onChange={(event) => handleTintOpacityChange(Number(event.target.value))}
            />
          </div>

          <div className="rig-param-row">
            <div className="rig-param-row-head">
              <label className="rig-param-label" htmlFor="rig-tint-screen-input">
                <span>轮廓提亮</span>
                <code className="rig-param-code">screenColor</code>
              </label>
              <span className="rig-param-value" data-testid="rig-tint-screen-value">
                {`${Math.round(Math.max(...stageTint.screenColor) * 100)}%`}
              </span>
            </div>
            <input
              id="rig-tint-screen-input"
              type="range"
              className="rig-param-slider"
              data-testid="rig-tint-screen-slider"
              min={0}
              max={0.4}
              step={0.02}
              value={Math.max(...stageTint.screenColor)}
              aria-label="轮廓提亮 screenColor"
              onChange={(event) => handleTintScreenChange(Number(event.target.value))}
            />
          </div>
        </div>
      </div>

      <div className="rig-workbench-section rig-param-studio" data-testid="rig-physics-studio">
        <div className="rig-workbench-section-head">
          <span className="rig-workbench-label">物理弹性调校</span>
          <button
            type="button"
            className="ghost rig-gaze-reset-btn rig-param-reset-btn"
            data-testid="rig-physics-reset"
            onClick={handlePhysicsTuningReset}
          >
            <ResetGazeIcon size={12} />
            <span>重置物理</span>
          </button>
        </div>

        <div className="rig-param-list">
          {RIG_PHYSICS_SLIDERS.map((spec) => {
            const currentValue = physicsValues[spec.id]
            const inputId = `rig-physics-input-${spec.id}`
            return (
              <div key={spec.id} className="rig-param-row">
                <div className="rig-param-row-head">
                  <label className="rig-param-label" htmlFor={inputId}>
                    <span>{spec.label}</span>
                    <code className="rig-param-code">{spec.id}</code>
                  </label>
                  <span className="rig-param-value" data-testid={`rig-physics-value-${spec.id}`}>
                    {formatPhysicsValue(currentValue, spec)}
                  </span>
                </div>
                <input
                  id={inputId}
                  type="range"
                  className="rig-param-slider"
                  data-testid={`rig-physics-slider-${spec.id}`}
                  min={spec.min}
                  max={spec.max}
                  step={spec.step}
                  value={currentValue}
                  aria-label={`${spec.label} ${spec.id}`}
                  onChange={(event) => handlePhysicsTuningChange(spec, Number(event.target.value))}
                />
              </div>
            )
          })}
        </div>
      </div>

      <div className="rig-workbench-section rig-param-studio" data-testid="rig-param-studio">
        <div className="rig-workbench-section-head">
          <span className="rig-workbench-label">实时参数覆盖</span>
          <button
            type="button"
            className="ghost rig-gaze-reset-btn rig-param-reset-btn"
            data-testid="rig-param-reset"
            onClick={handleParamReset}
          >
            <ResetGazeIcon size={12} />
            <span>重置参数</span>
          </button>
        </div>

        <div className="rig-param-list">
          {RIG_PARAM_SLIDERS.map((spec) => {
            const currentValue = paramValues[spec.id]
            const inputId = `rig-param-input-${spec.id}`
            return (
              <div key={spec.id} className="rig-param-row">
                <div className="rig-param-row-head">
                  <label className="rig-param-label" htmlFor={inputId}>
                    <span>{spec.label}</span>
                    <code className="rig-param-code">{spec.id}</code>
                  </label>
                  <span className="rig-param-value" data-testid={`rig-param-value-${spec.id}`}>
                    {formatParamValue(currentValue, spec)}
                  </span>
                </div>
                <input
                  id={inputId}
                  type="range"
                  className="rig-param-slider"
                  data-testid={`rig-param-slider-${spec.id}`}
                  min={spec.min}
                  max={spec.max}
                  step={spec.step}
                  value={currentValue}
                  aria-label={`${spec.label} ${spec.id}`}
                  onChange={(event) => handleParamChange(spec, Number(event.target.value))}
                />
              </div>
            )
          })}
        </div>

        {customParams.length > 0 ? (
          <div className="rig-custom-params" data-testid="rig-custom-params">
            <div className="rig-workbench-section-head">
              <span className="rig-workbench-sublabel">模型扩展参数</span>
              <span className="rig-workbench-count">{customParams.length}</span>
            </div>
            {customParamGroups.length >= 2 ? (
              <div className="rig-chip-group rig-filter-cats rig-param-group-tabs" data-testid="rig-custom-param-group-bar" role="group" aria-label="扩展参数分组筛选">
                <button
                  type="button"
                  className={customParamGroupFilter === 'all' ? 'rig-chip active' : 'rig-chip'}
                  data-testid="rig-custom-param-group-all"
                  aria-pressed={customParamGroupFilter === 'all'}
                  onClick={() => setCustomParamGroupFilter('all')}
                >
                  全部
                </button>
                {customParamGroups.map((grp) => (
                  <button
                    key={grp.id}
                    type="button"
                    className={customParamGroupFilter === grp.id ? 'rig-chip active' : 'rig-chip'}
                    data-testid={`rig-custom-param-group-${grp.id}`}
                    aria-pressed={customParamGroupFilter === grp.id}
                    onClick={() => setCustomParamGroupFilter(grp.id)}
                  >
                    {`${grp.label} (${grp.count})`}
                  </button>
                ))}
              </div>
            ) : null}
            {customParams.length > 4 ? (
              <input
                type="search"
                className="text-input rig-filter-input"
                data-testid="rig-custom-param-search"
                placeholder="筛选参数..."
                aria-label="筛选扩展参数"
                value={customParamSearch}
                onChange={(event) => setCustomParamSearch(event.target.value)}
              />
            ) : null}
            <div className="rig-param-list">
              {(() => {
                const q = customParamSearch.trim().toLowerCase()
                const visibleParams = customParams.filter((spec) => {
                  if (customParamGroups.length >= 2 && customParamGroupFilter !== 'all' && spec.groupId !== customParamGroupFilter) {
                    return false
                  }
                  if (customParams.length > 4 && q) {
                    return spec.label.toLowerCase().includes(q) || spec.id.toLowerCase().includes(q)
                  }
                  return true
                })
                if (visibleParams.length === 0) {
                  return <span className="rig-filter-empty" data-testid="rig-custom-param-filter-empty">无匹配参数</span>
                }
                return visibleParams.map((spec) => {
                  const currentValue = customParamValues[spec.id] ?? spec.defaultValue
                  const inputId = `rig-custom-param-input-${spec.id}`
                  const formattedValue = spec.decimals === 0
                    ? String(Math.round(currentValue))
                    : (Math.abs(currentValue) < 1e-9 ? 0 : currentValue).toFixed(spec.decimals)
                  return (
                    <div key={spec.id} className="rig-param-row">
                      <div className="rig-param-row-head">
                        <label className="rig-param-label" htmlFor={inputId}>
                          <span>{spec.label}</span>
                          <code className="rig-param-code">{spec.id}</code>
                        </label>
                        <span className="rig-param-value" data-testid={`rig-custom-param-value-${spec.id}`}>
                          {formattedValue}
                        </span>
                      </div>
                      <input
                        id={inputId}
                        type="range"
                        className="rig-param-slider"
                        data-testid={`rig-custom-param-slider-${spec.id}`}
                        min={spec.min}
                        max={spec.max}
                        step={spec.step}
                        value={currentValue}
                        aria-label={`${spec.label} ${spec.id}`}
                        onChange={(event) => handleCustomParamChange(spec, Number(event.target.value))}
                      />
                    </div>
                  )
                })
              })()}
            </div>
          </div>
        ) : null}
      </div>

      {rigParts.length > 0 ? (
        <div className="rig-workbench-section rig-qa-diagnostics rig-part-opacity-studio" data-testid="rig-part-opacity-studio">
          <div className="rig-workbench-section-head">
            <div className="rig-qa-summary-head">
              <span className="rig-workbench-label">部件透明度</span>
              <span className="rig-workbench-count">{rigParts.length}</span>
            </div>
            <div className="rig-camera-actions">
              <button
                type="button"
                className="ghost rig-gaze-reset-btn rig-param-reset-btn"
                data-testid="rig-part-opacity-reset"
                onClick={handlePartOpacityReset}
              >
                <ResetGazeIcon size={12} />
                <span>重置透明</span>
              </button>
              <button
                type="button"
                className="ghost rig-qa-toggle-btn"
                data-testid="rig-part-opacity-toggle"
                aria-expanded={partOpacityExpanded}
                aria-controls="rig-part-opacity-list"
                onClick={() => setPartOpacityExpanded((prev) => !prev)}
              >
                <span>{partOpacityExpanded ? '收起' : '展开'}</span>
                <ChevronDownIcon size={12} rotated={partOpacityExpanded} />
              </button>
            </div>
          </div>
          {partOpacityExpanded ? (
            <div
              id="rig-part-opacity-list"
              className="rig-param-list"
              role="region"
              aria-label="部件透明度调节"
            >
              {rigParts.length > 6 ? (
                <input
                  type="search"
                  className="text-input rig-filter-input"
                  data-testid="rig-part-opacity-search"
                  placeholder="筛选部件..."
                  aria-label="筛选部件透明度"
                  value={partSearchQuery}
                  onChange={(event) => setPartSearchQuery(event.target.value)}
                />
              ) : null}
              {(() => {
                const q = partSearchQuery.trim().toLowerCase()
                const visibleParts = rigParts.length > 6 && q
                  ? rigParts.filter((part) => part.label.toLowerCase().includes(q) || part.id.toLowerCase().includes(q))
                  : rigParts
                if (visibleParts.length === 0) {
                  return <span className="rig-filter-empty" data-testid="rig-part-opacity-filter-empty">无匹配部件</span>
                }
                return visibleParts.map((part) => {
                  const currentValue = Object.prototype.hasOwnProperty.call(partOpacityOverrides, part.id)
                    ? partOpacityOverrides[part.id]
                    : 1
                  const inputId = `rig-part-opacity-input-${part.id}`
                  return (
                    <div key={part.id} className="rig-param-row">
                      <div className="rig-param-row-head">
                        <label className="rig-param-label" htmlFor={inputId}>
                          <span>{part.label}</span>
                          <code className="rig-param-code">{part.id}</code>
                        </label>
                        <span className="rig-param-value" data-testid={`rig-part-opacity-value-${part.id}`}>
                          {`${Math.round(currentValue * 100)}%`}
                        </span>
                      </div>
                      <input
                        id={inputId}
                        type="range"
                        className="rig-param-slider"
                        data-testid={`rig-part-opacity-slider-${part.id}`}
                        min={0}
                        max={1}
                        step={0.05}
                        value={currentValue}
                        aria-label={`${part.label} ${part.id}`}
                        onChange={(event) => handlePartOpacityChange(part.id, Number(event.target.value))}
                      />
                    </div>
                  )
                })
              })()}
            </div>
          ) : null}
        </div>
      ) : null}

      {qaSummary ? (
        <div className="rig-workbench-section rig-qa-diagnostics" data-testid="rig-qa-diagnostics">
          <div className="rig-workbench-section-head">
            <div className="rig-qa-summary-head">
              <span className="rig-workbench-label">Rig QA 诊断</span>
              <span
                className={`badge ${qaOk ? 'badge-accent' : 'badge-warning'}`}
                data-testid="rig-qa-summary-badge"
              >
                {`QA ${qaPassedCount}/${qaTotalCount}`}
              </span>
            </div>
            <button
              type="button"
              className="ghost rig-qa-toggle-btn"
              data-testid="rig-qa-toggle"
              aria-expanded={qaExpanded}
              aria-controls="rig-qa-gate-list"
              onClick={() => setQaExpanded((prev) => !prev)}
            >
              <span>详情</span>
              <ChevronDownIcon size={12} rotated={qaExpanded} />
            </button>
          </div>
          {qaExpanded ? (
            <div
              id="rig-qa-gate-list"
              className="rig-qa-gate-list"
              data-testid="rig-qa-gate-list"
              role="region"
              aria-label="Rig QA 门禁详情"
            >
              {qaGates.length === 0 ? (
                <span className="rig-qa-empty">暂无门禁明细</span>
              ) : qaGates.map((gate, index) => (
                <div
                  key={`${gate.id || 'gate'}-${index}`}
                  className={`rig-qa-gate-row ${gate.ok ? 'ok' : 'error'}`}
                >
                  <div className="rig-qa-gate-row-head">
                    <code className="rig-param-code">{gate.id || `gate-${index + 1}`}</code>
                    <span className={`badge ${gate.ok ? 'badge-success' : 'badge-danger'}`}>
                      {gate.ok ? '通过' : '失败'}
                    </span>
                  </div>
                  {gate.detail ? <small className="rig-qa-gate-detail">{gate.detail}</small> : null}
                </div>
              ))}
            </div>
          ) : null}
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
