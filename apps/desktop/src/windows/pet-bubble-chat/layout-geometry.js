'use strict'

const DEFAULT_BUBBLE_WIDTH = 340
const DEFAULT_BUBBLE_HEIGHT = 260
const MIN_BUBBLE_HEIGHT = 176
const MIN_BUBBLE_WIDTH = 240
const MAX_BUBBLE_WIDTH = 380
const MAX_BUBBLE_HEIGHT = 360
const BUBBLE_GAP_ABOVE = 2
const BUBBLE_GAP_BELOW = 8
const BUBBLE_GAP_SIDE = 4
const BUBBLE_HEAD_ANCHOR_RATIO_X = 0.5
const BUBBLE_SIDE_ANCHOR_RATIO_Y = 0.3
const BUBBLE_SIDE_WINDOW_OFFSET_RATIO_Y = 0.42
const WORK_AREA_MARGIN = 8
const BUBBLE_ANCHOR_MODE = Object.freeze({
  ANCHORED: 'anchored',
  DETACHED_TEMPORARY: 'detached-temporary'
})
const BUBBLE_ANCHOR_PROFILE = 'tight-head-anchor-v1'
const DEFAULT_WORK_AREA = Object.freeze({ x: 0, y: 0, width: 1440, height: 900 })

const clamp = (value, min, max) => Math.min(Math.max(value, min), max)

const normalizePetBounds = (bounds) => {
  if (!bounds || typeof bounds !== 'object') return null
  const x = Number(bounds.x)
  const y = Number(bounds.y)
  const width = Number(bounds.width)
  const height = Number(bounds.height)
  if (![x, y, width, height].every(Number.isFinite) || width <= 0 || height <= 0) return null
  return {
    x: Math.round(x),
    y: Math.round(y),
    width: Math.round(width),
    height: Math.round(height)
  }
}

const samePetBounds = (left, right) => {
  if (!left && !right) return true
  if (!left || !right) return false
  return left.x === right.x && left.y === right.y && left.width === right.width && left.height === right.height
}

const getWorkAreaForPetBounds = (screenService, petBounds) => {
  const display = petBounds && typeof screenService?.getDisplayMatching === 'function'
    ? screenService.getDisplayMatching(petBounds)
    : screenService?.getPrimaryDisplay?.()
  return display?.workArea || DEFAULT_WORK_AREA
}

const getWorkAreaForDragPoint = (screenService, { x, y, bounds, petBounds } = {}) => {
  const targetX = Math.round(x)
  const targetY = Math.round(y)
  const targetDisplay = typeof screenService?.getDisplayNearestPoint === 'function'
    ? screenService.getDisplayNearestPoint({ x: targetX, y: targetY })
    : (typeof screenService?.getDisplayMatching === 'function'
        ? screenService.getDisplayMatching({ ...(bounds || {}), x: targetX, y: targetY })
        : screenService?.getPrimaryDisplay?.())
  return targetDisplay?.workArea || getWorkAreaForPetBounds(screenService, petBounds)
}

const readPetViewport = (petWindow, viewportSymbol) => (
  (viewportSymbol ? petWindow?.[viewportSymbol] : null) || petWindow?.__openPetViewport
)

const getPetVisibleBounds = (petWindow, viewportSymbol) => {
  if (!petWindow || petWindow.isDestroyed?.() || typeof petWindow.getBounds !== 'function') return null
  const bounds = normalizePetBounds(petWindow.getBounds())
  if (!bounds) return null
  const viewport = readPetViewport(petWindow, viewportSymbol)
  const topInset = Math.max(0, Math.round(Number(viewport?.topInset) || 0))
  if (!topInset || topInset >= bounds.height) return bounds
  return {
    ...bounds,
    y: bounds.y + topInset,
    height: Math.max(1, bounds.height - topInset)
  }
}

const getPetAnchorDetails = (petWindow, viewportSymbol) => {
  if (!petWindow || petWindow.isDestroyed?.() || typeof petWindow.getBounds !== 'function') return {}
  const rawBounds = normalizePetBounds(petWindow.getBounds())
  if (!rawBounds) return {}
  const viewport = readPetViewport(petWindow, viewportSymbol)
  const topInset = Math.max(0, Math.round(Number(viewport?.topInset) || 0))
  const visibleBounds = getPetVisibleBounds(petWindow, viewportSymbol)
  return {
    petWindowX: rawBounds.x,
    petWindowY: rawBounds.y,
    petWindowWidth: rawBounds.width,
    petWindowHeight: rawBounds.height,
    petViewportTopInset: topInset,
    petVisibleX: visibleBounds?.x ?? rawBounds.x,
    petVisibleY: visibleBounds?.y ?? rawBounds.y,
    petVisibleWidth: visibleBounds?.width ?? rawBounds.width,
    petVisibleHeight: visibleBounds?.height ?? rawBounds.height
  }
}

const clampBubbleWindowPosition = ({ bounds, workArea } = {}) => {
  const area = workArea || DEFAULT_WORK_AREA
  const width = Math.round(clamp(Number(bounds?.width) || DEFAULT_BUBBLE_WIDTH, MIN_BUBBLE_WIDTH, Math.max(MIN_BUBBLE_WIDTH, area.width - WORK_AREA_MARGIN * 2)))
  const height = Math.round(clamp(Number(bounds?.height) || DEFAULT_BUBBLE_HEIGHT, 1, Math.max(1, area.height - WORK_AREA_MARGIN * 2)))
  const minX = area.x + WORK_AREA_MARGIN
  const minY = area.y + WORK_AREA_MARGIN
  const maxX = Math.max(minX, area.x + area.width - width - WORK_AREA_MARGIN)
  const maxY = Math.max(minY, area.y + area.height - height - WORK_AREA_MARGIN)
  return {
    x: Math.round(clamp(Number(bounds?.x) || area.x, minX, maxX)),
    y: Math.round(clamp(Number(bounds?.y) || area.y, minY, maxY)),
    width,
    height
  }
}

const resolveBubbleBounds = ({ petBounds, workArea, width = DEFAULT_BUBBLE_WIDTH, height = DEFAULT_BUBBLE_HEIGHT } = {}) => {
  const area = workArea || DEFAULT_WORK_AREA
  const resolvedWidth = Math.round(clamp(width, MIN_BUBBLE_WIDTH, Math.min(MAX_BUBBLE_WIDTH, Math.max(MIN_BUBBLE_WIDTH, area.width - WORK_AREA_MARGIN * 2))))
  const resolvedHeight = Math.round(clamp(height, 1, Math.min(MAX_BUBBLE_HEIGHT, Math.max(1, area.height - WORK_AREA_MARGIN * 2))))
  const anchor = normalizePetBounds(petBounds) || {
    x: area.x + Math.round((area.width - resolvedWidth) / 2),
    y: area.y + Math.round((area.height - resolvedHeight) / 2),
    width: resolvedWidth,
    height: resolvedHeight
  }
  const minX = area.x + WORK_AREA_MARGIN
  const maxX = Math.max(minX, area.x + area.width - resolvedWidth - WORK_AREA_MARGIN)
  const minY = area.y + WORK_AREA_MARGIN
  const maxY = Math.max(minY, area.y + area.height - resolvedHeight - WORK_AREA_MARGIN)
  const headAnchorX = anchor.x + Math.round(anchor.width * BUBBLE_HEAD_ANCHOR_RATIO_X)
  const sideAnchorY = anchor.y + Math.round(anchor.height * BUBBLE_SIDE_ANCHOR_RATIO_Y)
  const aboveX = Math.round(clamp(headAnchorX - resolvedWidth / 2, minX, maxX))
  const belowX = Math.round(clamp(headAnchorX - resolvedWidth / 2, minX, maxX))
  const aboveY = anchor.y - resolvedHeight - BUBBLE_GAP_ABOVE
  const belowY = anchor.y + anchor.height + BUBBLE_GAP_BELOW
  const leftX = anchor.x - resolvedWidth - BUBBLE_GAP_SIDE
  const rightX = anchor.x + anchor.width + BUBBLE_GAP_SIDE
  const sideY = Math.round(clamp(sideAnchorY - resolvedHeight * BUBBLE_SIDE_WINDOW_OFFSET_RATIO_Y, minY, maxY))
  const candidates = [
    { placement: 'above', x: aboveX, y: aboveY, fits: aboveY >= minY },
    { placement: 'below', x: belowX, y: belowY, fits: belowY <= maxY },
    { placement: 'right', x: rightX, y: sideY, fits: rightX <= maxX },
    { placement: 'left', x: leftX, y: sideY, fits: leftX >= minX }
  ]
  const candidate = candidates.find((item) => item.fits)
  if (candidate) {
    return {
      x: Math.round(candidate.x),
      y: Math.round(candidate.y),
      width: resolvedWidth,
      height: resolvedHeight,
      placement: candidate.placement
    }
  }

  const availableSpaces = [
    { placement: 'above', space: Math.max(0, anchor.y - BUBBLE_GAP_ABOVE - minY), x: aboveX, y: aboveY },
    { placement: 'below', space: Math.max(0, maxY - belowY), x: belowX, y: belowY },
    { placement: 'right', space: Math.max(0, maxX - rightX), x: rightX, y: sideY },
    { placement: 'left', space: Math.max(0, leftX - minX), x: leftX, y: sideY }
  ].sort((a, b) => b.space - a.space)[0]
  return {
    x: Math.round(clamp(availableSpaces.x, minX, maxX)),
    y: Math.round(clamp(availableSpaces.y, minY, maxY)),
    width: resolvedWidth,
    height: resolvedHeight,
    placement: availableSpaces.placement
  }
}

const resolveDraggedBubbleBounds = ({ currentBounds, x, y, screenService, workArea, petBounds } = {}) => {
  const targetX = Math.round(x)
  const targetY = Math.round(y)
  const resolvedWorkArea = workArea || getWorkAreaForDragPoint(screenService, {
    x: targetX,
    y: targetY,
    bounds: currentBounds,
    petBounds
  })
  return clampBubbleWindowPosition({
    bounds: {
      ...(currentBounds || {}),
      x: targetX,
      y: targetY
    },
    workArea: resolvedWorkArea
  })
}

const resolveSyncedBubbleLayout = ({
  petBounds,
  workArea,
  anchorMode = BUBBLE_ANCHOR_MODE.ANCHORED,
  currentWindowBounds = null,
  lastPetBoundsSnapshot = null,
  width = DEFAULT_BUBBLE_WIDTH,
  height = DEFAULT_BUBBLE_HEIGHT
} = {}) => {
  const anchoredBounds = resolveBubbleBounds({
    petBounds,
    workArea,
    width,
    height
  })
  const petMoved = !samePetBounds(petBounds, lastPetBoundsSnapshot)
  const shouldPreserveDetachedPosition =
    anchorMode === BUBBLE_ANCHOR_MODE.DETACHED_TEMPORARY &&
    !petMoved
  let nextBounds = anchoredBounds
  let nextPlacement = anchoredBounds.placement
  let nextAnchorMode = anchorMode
  let reanchored = false

  if (shouldPreserveDetachedPosition) {
    const normalizedCurrent = normalizePetBounds(currentWindowBounds)
    if (normalizedCurrent) {
      nextBounds = {
        ...anchoredBounds,
        x: normalizedCurrent.x,
        y: normalizedCurrent.y
      }
      nextPlacement = BUBBLE_ANCHOR_MODE.DETACHED_TEMPORARY
    }
  } else if (anchorMode === BUBBLE_ANCHOR_MODE.DETACHED_TEMPORARY) {
    nextAnchorMode = BUBBLE_ANCHOR_MODE.ANCHORED
    nextPlacement = anchoredBounds.placement
    reanchored = true
  }

  return {
    anchoredBounds,
    bounds: nextBounds,
    placement: nextPlacement,
    anchorMode: nextAnchorMode,
    petMoved,
    reanchored
  }
}

const estimateBubbleHeight = (state = {}) => {
  if (state.mode === 'speech') {
    const visualLength = Array.from(String(state.message?.text || '')).reduce((total, character) => {
      if (/\s/.test(character)) return total + 0.3
      return total + (character.codePointAt(0) > 0x2e7f ? 1 : 0.55)
    }, 0)
    const lineCount = Math.max(1, Math.ceil(visualLength / 28))
    return clamp(68 + lineCount * 22, 90, MAX_BUBBLE_HEIGHT - 20)
  }
  const items = Array.isArray(state.items) ? state.items : []
  const estimatedItemsHeight = items.slice(-8).reduce((total, item) => {
    const text = String(item?.text || '')
    const estimatedLines = Math.max(1, Math.ceil(text.length / 14))
    const baseHeight = item?.kind === 'notice' ? 30 : 36
    return total + baseHeight + (estimatedLines - 1) * 18
  }, 0)
  const waitingExtra = state.awaitingReply || state.error ? 30 : 0
  const composerHeight = 72
  const verticalGaps = items.length > 0 ? Math.min(items.length, 8) * 8 : 8
  return clamp(estimatedItemsHeight + waitingExtra + composerHeight + verticalGaps, MIN_BUBBLE_HEIGHT, MAX_BUBBLE_HEIGHT)
}

module.exports = {
  DEFAULT_BUBBLE_WIDTH,
  DEFAULT_BUBBLE_HEIGHT,
  MIN_BUBBLE_HEIGHT,
  MIN_BUBBLE_WIDTH,
  MAX_BUBBLE_WIDTH,
  MAX_BUBBLE_HEIGHT,
  BUBBLE_GAP_ABOVE,
  BUBBLE_GAP_BELOW,
  BUBBLE_GAP_SIDE,
  BUBBLE_HEAD_ANCHOR_RATIO_X,
  BUBBLE_SIDE_ANCHOR_RATIO_Y,
  BUBBLE_SIDE_WINDOW_OFFSET_RATIO_Y,
  WORK_AREA_MARGIN,
  BUBBLE_ANCHOR_MODE,
  BUBBLE_ANCHOR_PROFILE,
  DEFAULT_WORK_AREA,
  clamp,
  normalizePetBounds,
  samePetBounds,
  getWorkAreaForPetBounds,
  getWorkAreaForDragPoint,
  getPetVisibleBounds,
  getPetAnchorDetails,
  clampBubbleWindowPosition,
  resolveBubbleBounds,
  resolveDraggedBubbleBounds,
  resolveSyncedBubbleLayout,
  estimateBubbleHeight
}
