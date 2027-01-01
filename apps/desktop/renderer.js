/**
 * OpenPet 渲染进程 — 桌面小猫的动画、交互与行为逻辑。
 *
 * 为什么是单文件：
 * Electron 沙盒环境下，preload 脚本的 require 路径解析受限，
 * <script type="module"> 在 file:// 协议下有 CORS 问题。
 * 因此所有渲染逻辑内联在此文件中，按依赖顺序组织。
 *
 * 内部模块顺序：DOM & 状态 → 气泡 → 动画 → 散步 → 拖拽 → 右键菜单 → 入口
 */

// ═══════════════════════════════════════════
// 1. DOM 引用 & 全局状态
// ═══════════════════════════════════════════

const pet = document.getElementById('pet')       // 主容器，承载所有指针事件
const catEl = document.getElementById('cat')     // 小猫元素，精灵图渲染目标
const petStageCanvas = document.getElementById('pet-stage-canvas')
const bubble = document.getElementById('bubble') // 头顶气泡
const cursorOverlay = document.getElementById('custom-cursor-overlay') || {
  style: {},
  classList: { add() {}, remove() {}, contains() { return false } },
  removeAttribute() {},
  src: ''
}
const MAX_DISPLAY_SIZE = 260                     // 帧显示最大尺寸（px），超出按比例缩小
const PET_BASE_SCALE = 0.5                       // UI 100% 对应旧版视觉大小的 50%
const BUBBLE_TOP_INSET = 64                      // 给头顶聊天气泡预留窗口空间，避免被宠物裁剪或覆盖。
const MIN_INLINE_BUBBLE_DURATION = 4000          // 兼容旧配置，避免 1 秒级气泡闪退到不可读。
const SINGLE_CLICK_ACTION_DELAY_MS = 220         // 延迟执行单击动作，给原生 dblclick 留出取消窗口。
const IDLE_CURIOUS_MS = 45000
const IDLE_SLEEPY_MS = 120000
const FALLBACK_ANIMATION = {
  sprite: '../../cat_anime/sprites/bai_no_bg.png',
  frameWidth: 191,
  frameHeight: 453,
  frameCount: 16,
  frameMs: 95
}
const cursorStyle = {
  resolvePetCursorStyle: () => '',
  resolvePetCursorOverlayState: () => ({ visible: false, assetUrl: '', nativeCursor: '' }),
  ...(window.OpenPetCursorStyle || {})
}
const petHitbox = window.OpenPetHitbox || {
  getFrameHitbox: () => null,
  getWindowHitbox: ({ windowWidth, windowHeight }) => ({
    left: 0,
    top: 0,
    right: Math.max(0, Number(windowWidth) || 0),
    bottom: Math.max(0, Number(windowHeight) || 0)
  }),
  isPointInHitbox: (point, hitbox) => {
    if (!hitbox) return true
    return point.x >= hitbox.left && point.x <= hitbox.right && point.y >= hitbox.top && point.y <= hitbox.bottom
  }
}

const state = {
  // ── 动画 ──
  action: '',            // 当前播放的动作 id
  defaultAction: '',     // 待机动作 id（循环播放）
  clickAction: '',       // 点击触发的一次性动作 id
  renderMode: 'sprite-atlas',
  expressions: [],
  animations: {},        // 动作查找表 { id → { sprite, frameCount, frameMs, … } }
  currentAnimation: null,
  spriteRequest: 0,
  spritePending: false,
  loadedSprites: new Set(),
  frameIndex: 0,         // 当前帧序号
  frameTimer: 0,         // setInterval id，用于播放帧
  scale: PET_BASE_SCALE,
  committedScale: PET_BASE_SCALE,
  scalePreview: false,

  // ── 散步 ──
  walking: false,        // 是否正在移动
  walkGeneration: 0,
  walkReady: false,
  walkDirection: -1,     // 水平方向：-1 左 / 1 右
  walkMoving: false,     // 并发锁，防止 IPC moveBy 请求堆积
  walkTimer: 0,          // setInterval id，每 40ms 触发 tickWalk
  walkSpeed: 2,          // 每次移动像素数（由设置同步）
  walkDuration: 15000,   // 自动停止时长 ms（由设置同步）
  walkDurationTimer: 0,  // setTimeout id，到期后自动结束散步
  walkRampTicks: 0,

  // ── 拖拽 ──
  drag: null,
  mousePassthrough: false,
  currentLayout: null,
  customCursor: { enabled: false, assetPath: '', assetUrl: '', fileName: '', width: 0, height: 0, hotspotX: 0, hotspotY: 0 },
  customCursorScope: 'openpet',
  customCursorOverlayVisible: false,
  cursorFocusRequested: false,
  windowFocused: typeof document.hasFocus === 'function' ? document.hasFocus() : true,
  nativeCursor: '',
  lastPointerPoint: null,
  lastMouseDiagnostic: null,
  lastMouseDiagnosticAt: 0,

  // ── 气泡 ──
  bubbleTimer: 0,        // setTimeout id，到期后隐藏气泡
  bubbleDuration: 6000,  // 气泡显示时长 ms（由设置同步）
  clickActionTimer: 0,   // 延迟执行单击动作，双击时可取消
  expressionResetTimer: 0,
  petStrokeSamples: [],
  pettingActive: false,
  pettingTimer: 0,
  moodEnergy: 0,
  idleCuriousTimer: 0,
  idleSleepTimer: 0,
  autonomousPosture: '',
  soundEnabled: true,
  soundVolume: 0.85,
  timeScale: 1,
  paused: false
}

const actionMotion = window.OpenPetActionMotion?.createActionMotionController({
  getBounds: () => window.petAPI.getBounds(),
  moveBy: delta => window.petAPI.moveBy(delta),
  schedule: (callback, delay) => window.setTimeout(callback, delay),
  cancel: timer => window.clearTimeout(timer),
  runDurationMs: () => state.walkDuration,
  onTurn: direction => {
    const next = direction < 0 ? 'running-left' : 'running-right'
    if (petStage && !petStage.isSpriteMode()) {
      petStage.setFacing?.(direction)
      if (state.animations[next]) setAction(next, { announce: false, preserveMotion: true })
      return
    }
    if (state.animations[next]) setAction(next, { announce: false, preserveMotion: true })
    else setAction(state.defaultAction, { announce: false })
  },
  onTick: tick => {
    if (!tick || !petStage || petStage.isSpriteMode() || state.drag) return
    if (tick.type === 'throw') {
      petStage.setFacing?.(tick.direction)
      petStage.setMotionState?.({
        moving: false,
        airborne: Boolean(tick.airborne),
        velocityX: tick.vx,
        velocityY: tick.vy,
        landingImpact: tick.landingImpact || 0
      })
      if (tick.phase === 'bounce') {
        petStage.setPhysicsImpulse?.(-tick.direction * 14, -4)
      } else if (tick.phase === 'landed') {
        petStage.setPhysicsImpulse?.(0, 18)
        syncScreenEdgePosture()
      }
      return
    }
    if (tick.phase === 'move') {
      petStage.setFacing?.(tick.direction)
      petStage.setMotionState?.({ moving: true, velocityX: tick.vx, velocityY: 0, airborne: false })
      return
    }
    if (tick.type === 'jump') {
      petStage.setMotionState?.({
        moving: false,
        airborne: Boolean(tick.airborne),
        velocityY: tick.vy,
        landingImpact: tick.landingImpact || 0
      })
      if (tick.landed) petStage.setPhysicsImpulse?.(0, 22)
      return
    }
    if (tick.phase === 'stop') {
      petStage.setMotionState?.({ moving: false, velocityX: 0, velocityY: 0, airborne: false })
    }
  },
  onComplete: actionId => {
    if (actionId === 'throw') return
    // Non-looping clips own their return to idle. The independent motion
    // clock can finish before the last sprite has received its display time.
    if (state.action === actionId && state.animations[actionId]?.loop === false) return
    setAction(state.defaultAction, { announce: false })
  },
  onError: error => logPetEvent('pet.motion.failed', { message: String(error?.message || error) }, { level: 'warn' })
})

const stageAudioBridge = window.OpenPetStageAudioBridge?.createStageAudioBridge?.({
  onLipSync: ({ level, durationMs, vowel }) => {
    if (petStage && !petStage.isSpriteMode()) {
      petStage.setLipSync?.(level, durationMs, vowel)
    }
  },
  onDiagnostic: (diag) => {
    if (diag?.event) {
      logPetEvent(diag.event, { message: diag.message || diag.event }, { level: diag.level || 'debug', message: diag.message || diag.event })
    }
  }
}) || null

const FORBIDDEN_DIRECTIVE_KEYS = new Set(['__proto__', 'constructor', 'prototype'])

const applyStageDirective = (rawValue, sourceLabel = 'motion-event') => {
  if (typeof rawValue !== 'string') return { matched: false }
  const text = rawValue.trim().slice(0, 160)
  if (!text) return { matched: false }
  if (!petStage || petStage.isSpriteMode()) return { matched: false }
  const colonIdx = text.indexOf(':')
  if (colonIdx <= 0) return { matched: false }
  const prefix = text.slice(0, colonIdx).trim().toLowerCase()
  const arg = text.slice(colonIdx + 1).trim()
  if (!arg) return { matched: false }
  if (prefix === 'expr' || prefix === 'expression') {
    const exprName = arg.slice(0, 64)
    if (!exprName || FORBIDDEN_DIRECTIVE_KEYS.has(exprName)) return { matched: false }
    scheduleTemporaryExpression(exprName, 1800)
    logPetEvent('pet.motion.directive', { source: sourceLabel, kind: 'expression', value: exprName }, { level: 'debug', message: 'Stage expression directive applied' })
    return { matched: true, kind: 'expression' }
  }
  if (prefix === 'impulse') {
    const parts = arg.split(',').map((p) => p.trim())
    if (parts.length !== 2) return { matched: false }
    const vx = Number(parts[0])
    const vy = Number(parts[1])
    if (!Number.isFinite(vx) || !Number.isFinite(vy)) return { matched: false }
    const cx = Math.max(-30, Math.min(30, vx))
    const cy = Math.max(-30, Math.min(30, vy))
    petStage.setPhysicsImpulse?.(cx, cy)
    logPetEvent('pet.motion.directive', { source: sourceLabel, kind: 'impulse', x: cx, y: cy }, { level: 'debug', message: 'Stage impulse directive applied' })
    return { matched: true, kind: 'impulse' }
  }
  if (prefix === 'say') {
    const message = arg.slice(0, 120)
    say(message)
    logPetEvent('pet.motion.directive', { source: sourceLabel, kind: 'say', chars: message.length }, { level: 'debug', message: 'Stage say directive applied' })
    return { matched: true, kind: 'say' }
  }
  if (prefix === 'skin') {
    const skinName = arg.slice(0, 64)
    if (!skinName || FORBIDDEN_DIRECTIVE_KEYS.has(skinName)) return { matched: false }
    petStage.setSkin?.(skinName)
    logPetEvent('pet.motion.directive', { source: sourceLabel, kind: 'skin', value: skinName }, { level: 'debug', message: 'Stage skin directive applied' })
    return { matched: true, kind: 'skin' }
  }
  if (prefix === 'skins') {
    const seen = new Set()
    const list = []
    for (const rawPart of arg.split('+')) {
      if (list.length >= 16) break
      const item = rawPart.trim().slice(0, 64)
      if (!item || FORBIDDEN_DIRECTIVE_KEYS.has(item) || seen.has(item)) continue
      seen.add(item)
      list.push(item)
    }
    if (list.length === 0) return { matched: false }
    petStage.setSkins?.(list)
    logPetEvent('pet.motion.directive', { source: sourceLabel, kind: 'skins', count: list.length }, { level: 'debug', message: 'Stage skins directive applied' })
    return { matched: true, kind: 'skins' }
  }
  if (prefix === 'expr+' || prefix === 'overlay-expr') {
    const lowerArg = arg.toLowerCase()
    if (!arg || lowerArg === 'none' || lowerArg === 'clear' || lowerArg === 'reset') {
      petStage.setOverlayExpressions?.([])
      logPetEvent('pet.motion.directive', { source: sourceLabel, kind: 'overlay-expr', count: 0 }, { level: 'debug', message: 'Stage overlay expressions cleared' })
      return { matched: true, kind: 'overlay-expr' }
    }
    const seen = new Set()
    const list = []
    for (const rawPart of arg.split('+')) {
      if (list.length >= 8) break
      const item = rawPart.trim().slice(0, 64)
      if (!item || FORBIDDEN_DIRECTIVE_KEYS.has(item) || seen.has(item)) continue
      seen.add(item)
      list.push(item)
    }
    if (list.length === 0) return { matched: false }
    petStage.setOverlayExpressions?.(list)
    logPetEvent('pet.motion.directive', { source: sourceLabel, kind: 'overlay-expr', count: list.length }, { level: 'debug', message: 'Stage overlay expressions directive applied' })
    return { matched: true, kind: 'overlay-expr' }
  }
  if (prefix === 'pose') {
    const segments = arg.split(':').map((p) => p.trim())
    if (segments.length === 1) {
      const partId = segments[0].slice(0, 64)
      if (!partId || FORBIDDEN_DIRECTIVE_KEYS.has(partId)) return { matched: false }
      petStage.setPosePart?.(partId)
      logPetEvent('pet.motion.directive', { source: sourceLabel, kind: 'pose', partId }, { level: 'debug', message: 'Stage pose directive applied' })
      return { matched: true, kind: 'pose' }
    }
    if (segments.length === 2) {
      const groupId = segments[0].slice(0, 64)
      const partId = segments[1].slice(0, 64)
      if (!groupId || !partId || FORBIDDEN_DIRECTIVE_KEYS.has(groupId) || FORBIDDEN_DIRECTIVE_KEYS.has(partId)) return { matched: false }
      petStage.setPosePart?.({ groupId, partId })
      logPetEvent('pet.motion.directive', { source: sourceLabel, kind: 'pose', groupId, partId }, { level: 'debug', message: 'Stage pose directive applied' })
      return { matched: true, kind: 'pose' }
    }
    return { matched: false }
  }
  if (prefix === 'tint') {
    const tintArg = arg.trim()
    if (tintArg.toLowerCase() === 'reset') {
      petStage.resetStageTint?.()
      logPetEvent('pet.motion.directive', { source: sourceLabel, kind: 'tint', value: 'reset' }, { level: 'debug', message: 'Stage tint reset directive applied' })
      return { matched: true, kind: 'tint' }
    }
    if (/^#[0-9a-fA-F]{6}$/.test(tintArg)) {
      petStage.setStageTint?.({ multiplyColor: tintArg })
      logPetEvent('pet.motion.directive', { source: sourceLabel, kind: 'tint', value: tintArg }, { level: 'debug', message: 'Stage tint directive applied' })
      return { matched: true, kind: 'tint' }
    }
    return { matched: false }
  }
  if (prefix === 'camera') {
    const camMode = arg.trim().toLowerCase()
    if (camMode === 'reset') {
      petStage.resetCamera?.()
      logPetEvent('pet.motion.directive', { source: sourceLabel, kind: 'camera', value: 'reset' }, { level: 'debug', message: 'Stage camera reset directive applied' })
      return { matched: true, kind: 'camera' }
    }
    if (camMode === 'full' || camMode === 'portrait') {
      petStage.autoFrameCamera?.(camMode)
      logPetEvent('pet.motion.directive', { source: sourceLabel, kind: 'camera', value: camMode }, { level: 'debug', message: 'Stage camera autoFrame directive applied' })
      return { matched: true, kind: 'camera' }
    }
    return { matched: false }
  }
  return { matched: false }
}

const petStage = window.OpenPetPetStage?.createPetStageController({
  canvas: petStageCanvas,
  catEl,
  onViewport: (viewport) => {
    window.petAPI.setViewport?.(viewport)
  },
  onActionComplete: (fallbackAction) => {
    const fromAutonomous = Boolean(state.autonomousPosture)
    if (fallbackAction) setAction(fallbackAction, { announce: false, resetIdle: !fromAutonomous })
  },
  onMotionEvent: (event) => {
    if (event?.type === 'motion-sound' && event.sound && state.soundEnabled && stageAudioBridge) {
      logPetEvent('pet.motion.sound', { group: event.group || '', index: event.index ?? 0 }, { level: 'debug', message: 'Motion sound triggered' })
      stageAudioBridge.playMotionSound(event.sound).catch(() => {})
      return
    }
    const rawDirective = typeof event?.value === 'string' && event.value.trim()
      ? event.value
      : (typeof event?.string === 'string' && event.string.trim()
          ? event.string
          : (typeof event?.name === 'string' && event.name.trim() ? event.name : ''))
    if (rawDirective) {
      logPetEvent('pet.motion.event', {
        name: typeof event?.name === 'string' ? event.name.slice(0, 64) : '',
        action: typeof event?.action === 'string' ? event.action.slice(0, 64) : '',
        value: rawDirective.slice(0, 128)
      }, { level: 'debug', message: 'Motion event received' })
      applyStageDirective(rawDirective, 'motion-event')
    }
  },
  onDiagnostic: (diag) => {
    if (diag?.event) logPetEvent(diag.event, diag, { level: diag.level || 'info', message: diag.message || diag.event })
  }
})

const roundNumber = (value) => Math.round((Number(value) || 0) * 100) / 100
const normalizePetScale = (scale) => Math.max((Number(scale) || 1) * PET_BASE_SCALE, Number.EPSILON)
const logPetEvent = (event, details = {}, { level = 'debug', actor = 'system', message = event } = {}) => {
  window.petAPI.recordAppLog?.({
    level,
    actor,
    event,
    message,
    details: {
      action: state.action,
      frameIndex: state.frameIndex,
      windowWidth: window.innerWidth,
      windowHeight: window.innerHeight,
      scale: state.scale,
      ...details
    }
  })
}

const createPointDetails = (event) => ({
  clientX: roundNumber(event.clientX),
  clientY: roundNumber(event.clientY),
  screenX: roundNumber(event.screenX),
  screenY: roundNumber(event.screenY)
})

const maybeLogMouseDiagnostic = (event, diagnostic) => {
  const now = Date.now()
  const previous = state.lastMouseDiagnostic
  const changed = !previous ||
    previous.insideFrame !== diagnostic.insideFrame ||
    previous.insideCursorRegion !== diagnostic.insideCursorRegion ||
    previous.passthrough !== diagnostic.passthrough ||
    previous.cursorApplied !== diagnostic.cursorApplied ||
    previous.cursorOverlayVisible !== diagnostic.cursorOverlayVisible ||
    previous.dragging !== diagnostic.dragging ||
    previous.windowFocused !== diagnostic.windowFocused
  if (!changed) return
  state.lastMouseDiagnosticAt = now
  state.lastMouseDiagnostic = diagnostic
  logPetEvent('pet.pointer.diagnostic', {
    ...createPointDetails(event),
    ...diagnostic
  }, { actor: 'user', message: 'Pointer hitbox diagnostic' })
}

// ═══════════════════════════════════════════
// 2. 气泡 — 宠物窗口不再承载聊天 UI，统一交给独立 BubbleChatWindow
// ═══════════════════════════════════════════

const hideLegacyBubble = () => {
  window.clearTimeout(state.bubbleTimer)
  bubble.textContent = ''
  bubble.classList.remove('show')
}

const clearPendingClickAction = () => {
  window.clearTimeout(state.clickActionTimer)
  state.clickActionTimer = 0
}

const clampMoodEnergy = (value) => {
  const numeric = Number(value)
  if (!Number.isFinite(numeric)) return state.moodEnergy
  return Math.round(Math.max(-1, Math.min(1, numeric)) * 10000) / 10000
}

const clearIdleBehaviorTimers = () => {
  if (state.idleCuriousTimer) {
    window.clearTimeout(state.idleCuriousTimer)
    state.idleCuriousTimer = 0
  }
  if (state.idleSleepTimer) {
    window.clearTimeout(state.idleSleepTimer)
    state.idleSleepTimer = 0
  }
}

const scheduleIdleBehaviorTimers = ({ wake = true } = {}) => {
  clearIdleBehaviorTimers()
  if (!petStage || petStage.isSpriteMode()) return
  if (wake && state.autonomousPosture) {
    state.autonomousPosture = ''
    petStage.setMotionState?.({ posture: 'standing' })
  }
  if (state.drag || state.walking) return

  const curiousTimer = window.setTimeout(() => {
    state.idleCuriousTimer = 0
    if (state.drag || state.walking || !petStage || petStage.isSpriteMode()) return
    if (state.action !== state.defaultAction) return
    state.autonomousPosture = 'sitting'
    petStage.setMotionState?.({ posture: 'sitting' })
    if (state.animations.curious) {
      setAction('curious', { announce: false, expression: 'curious', resetIdle: false, priority: 1 })
    } else {
      scheduleTemporaryExpression('curious', 2400)
    }
  }, IDLE_CURIOUS_MS)
  curiousTimer?.unref?.()
  state.idleCuriousTimer = curiousTimer

  const sleepTimer = window.setTimeout(() => {
    state.idleSleepTimer = 0
    if (state.drag || state.walking || !petStage || petStage.isSpriteMode()) return
    if (state.action !== state.defaultAction && state.action !== 'curious') return
    state.autonomousPosture = 'sleeping'
    petStage.setMotionState?.({ posture: 'sleeping' })
    scheduleTemporaryExpression('sleepy', 4000)
    if (state.animations.stretch) {
      setAction('stretch', { announce: false, expression: 'sleepy', resetIdle: false, priority: 1 })
    }
  }, IDLE_SLEEPY_MS)
  sleepTimer?.unref?.()
  state.idleSleepTimer = sleepTimer
}

const syncScreenEdgePosture = () => {
  if (state.drag || state.walking || !petStage || petStage.isSpriteMode()) return
  if (typeof window.petAPI?.getMovementState !== 'function') return
  const revision = state.spriteRequest
  Promise.resolve(window.petAPI.getMovementState())
    .then((ms) => {
      if (revision !== state.spriteRequest) return
      if (state.drag || state.walking || state.autonomousPosture || !petStage || petStage.isSpriteMode()) return
      if (ms?.atLeft || ms?.atRight) {
        petStage.setMotionState?.({
          edgeSide: ms.atLeft ? 'left' : 'right',
          posture: 'peeking'
        })
      } else {
        petStage.setMotionState?.({
          edgeSide: '',
          posture: 'standing'
        })
      }
    })
    .catch(() => {})
}

let audioLipSyncAnalyzer = null
let audioLipSyncLastTs = 0

const forwardCompanionLipSync = (payload = {}) => {
  if (!petStage || petStage.isSpriteMode()) return
  const speechHelper = typeof window !== 'undefined' ? window.OpenPetLive2dSpeechVisemes : null
  const hasSpectralAudio = Boolean(
    (payload.audioBins && typeof payload.audioBins.length === 'number' && payload.audioBins.length > 0) ||
    (payload.pcm && typeof payload.pcm.length === 'number' && payload.pcm.length > 0)
  )
  if (hasSpectralAudio && typeof speechHelper?.createAudioLipSyncAnalyzer === 'function') {
    if (!audioLipSyncAnalyzer) audioLipSyncAnalyzer = speechHelper.createAudioLipSyncAnalyzer()
    const nowTs = Date.now()
    const dtMs = Number.isFinite(Number(payload.dtMs))
      ? Math.max(0, Number(payload.dtMs))
      : (audioLipSyncLastTs > 0 ? Math.min(200, Math.max(1, nowTs - audioLipSyncLastTs)) : 16.67)
    audioLipSyncLastTs = nowTs
    const analyzed = audioLipSyncAnalyzer.analyze({
      pcm: payload.pcm,
      audioBins: payload.audioBins,
      sampleRate: payload.sampleRate,
      fftSize: payload.fftSize,
      dtMs,
      rms: payload.rms ?? payload.audioLevel
    })
    const durationMs = Number.isFinite(Number(payload.durationMs)) ? Math.max(80, Number(payload.durationMs)) : 240
    petStage.setLipSync?.(analyzed.level, durationMs, analyzed.vowel)
    if (analyzed.level > 0 && state.walking && state.animations.nod) {
      petStage.setOverlayAction?.('nod', { weight: 0.7, blendMode: 'additive', durationMs: 900 })
    }
    return
  }
  const rawLevel = payload.rms ?? payload.level ?? payload.audioLevel
  const hasExplicitLevel = rawLevel !== undefined && rawLevel !== null && Number.isFinite(Number(rawLevel))
  const hasAudioRms = (
    (payload.rms !== undefined && payload.rms !== null && Number.isFinite(Number(payload.rms))) ||
    (payload.audioLevel !== undefined && payload.audioLevel !== null && Number.isFinite(Number(payload.audioLevel)))
  )
  const level = hasExplicitLevel
    ? Math.max(0, Math.min(1, Number(rawLevel)))
    : (payload.text ? 0.85 : 0)
  if (level <= 0 && !hasExplicitLevel) return
  const durationMs = Number.isFinite(Number(payload.durationMs))
    ? Math.max(80, Number(payload.durationMs))
    : Math.min(4000, Math.max(800, String(payload.text || '').length * 90))
  const vowel = typeof payload.vowel === 'string' && payload.vowel ? payload.vowel : 'neutral'
  if (payload.text && !hasAudioRms && typeof speechHelper?.buildTextVisemeTimeline === 'function' && typeof petStage.playVisemeTimeline === 'function') {
    const timeline = speechHelper.buildTextVisemeTimeline(payload.text, {
      totalDurationMs: Number.isFinite(Number(payload.durationMs)) ? durationMs : null,
      baseLevel: level
    })
    if (timeline.length > 0) {
      petStage.playVisemeTimeline(timeline, { baseLevel: 1 })
    } else {
      petStage.setLipSync(level, durationMs, vowel)
    }
  } else {
    petStage.setLipSync(level, durationMs, vowel)
  }
  if (
    payload.text &&
    !payload.expression &&
    !state.drag &&
    typeof speechHelper?.inferCompanionSpeechExpression === 'function'
  ) {
    const inferredExpr = speechHelper.inferCompanionSpeechExpression(payload.text)
    if (inferredExpr) {
      scheduleTemporaryExpression(inferredExpr, Math.min(3500, Math.max(1200, durationMs)))
    }
  }
  if (level > 0 && state.walking && state.animations.nod) {
    petStage.setOverlayAction?.('nod', { weight: 0.7, blendMode: 'additive', durationMs: 900 })
  }
}

const scheduleTemporaryExpression = (expression, durationMs = 1800) => {
  if (!petStage || petStage.isSpriteMode() || !expression) return
  window.clearTimeout(state.expressionResetTimer)
  petStage.setExpression?.(expression)
  state.expressionResetTimer = window.setTimeout(() => {
    state.expressionResetTimer = 0
    if (petStage && !petStage.isSpriteMode()) {
      petStage.setExpression?.('normal')
    }
  }, durationMs)
}

const isFiniteScalar = (value) => (
  value !== null &&
  value !== undefined &&
  value !== '' &&
  typeof value !== 'boolean' &&
  typeof value !== 'object' &&
  Number.isFinite(Number(value))
)

const clearHeadPettingState = ({ resetMotion = true } = {}) => {
  window.clearTimeout(state.pettingTimer)
  state.pettingTimer = 0
  state.petStrokeSamples = []
  if (state.pettingActive) {
    state.pettingActive = false
    if (resetMotion && petStage && !petStage.isSpriteMode()) {
      petStage.setMotionState?.({ petting: 0 })
    }
  }
}

const countPetStrokeReversals = (samples, minAmplitude = 6) => {
  if (!Array.isArray(samples) || samples.length < 2) return 0
  let reversals = 0
  let dir = 0
  let pivotX = samples[0].x
  for (let i = 1; i < samples.length; i += 1) {
    const x = samples[i].x
    if (dir === 0) {
      if (Math.abs(x - pivotX) >= minAmplitude) {
        dir = x > pivotX ? 1 : -1
        pivotX = x
      }
    } else if (dir > 0) {
      if (x > pivotX) pivotX = x
      else if (pivotX - x >= minAmplitude) {
        reversals += 1
        dir = -1
        pivotX = x
      }
    } else if (x < pivotX) {
      pivotX = x
    } else if (x - pivotX >= minAmplitude) {
      reversals += 1
      dir = 1
      pivotX = x
    }
  }
  return reversals
}

const updateHeadPettingGesture = (event, stageHit) => {
  if (state.drag || !petStage || petStage.isSpriteMode()) return
  const areaLower = String(stageHit?.areaId || '').toLowerCase()
  const partLower = String(stageHit?.partId || '').toLowerCase()
  const isHeadOrFace = Boolean(stageHit?.hit) && (
    areaLower.includes('head') ||
    areaLower.includes('face') ||
    partLower.includes('head') ||
    partLower.includes('face')
  )
  if (!isHeadOrFace || !isFiniteScalar(event?.clientX)) {
    state.petStrokeSamples = []
    return
  }
  const nowTs = Date.now()
  const samples = state.petStrokeSamples.filter((s) => nowTs - s.ts <= 1500)
  samples.push({ x: Number(event.clientX), ts: nowTs })
  if (samples.length > 48) samples.splice(0, samples.length - 48)
  state.petStrokeSamples = samples
  const petStrokeReversals = countPetStrokeReversals(samples, 6)
  if (petStrokeReversals < 3) return

  const wasPetting = state.pettingActive
  state.pettingActive = true
  if (!wasPetting) {
    state.moodEnergy = clampMoodEnergy(state.moodEnergy + 0.15)
  }
  petStage.setMotionState?.({ petting: 1, moodEnergy: state.moodEnergy })
  if (!wasPetting || !state.expressionResetTimer) {
    scheduleTemporaryExpression('happy', 1800)
    if (!wasPetting && state.animations.petted && state.action === state.defaultAction) {
      setAction('petted', { announce: false, expression: 'happy' })
    }
  }
  window.clearTimeout(state.pettingTimer)
  state.pettingTimer = window.setTimeout(() => {
    state.pettingTimer = 0
    state.pettingActive = false
    state.petStrokeSamples = []
    if (petStage && !petStage.isSpriteMode()) {
      petStage.setMotionState?.({ petting: 0 })
    }
  }, 700)
}

const handleStageHitAreaClick = (event, precomputedHitResult = null) => {
  const hitResult = precomputedHitResult || (
    event && Number.isFinite(Number(event.clientX)) && Number.isFinite(Number(event.clientY))
      ? petStage.hitTest(event.clientX, event.clientY, { notify: true })
      : null
  )
  state.moodEnergy = clampMoodEnergy(state.moodEnergy + 0.12)
  petStage.setMotionState?.({ moodEnergy: state.moodEnergy })
  if (event && isFiniteScalar(event.clientX)) {
    const dxNorm = Math.max(-1, Math.min(1, ((Number(event.clientX) / Math.max(1, window.innerWidth)) - 0.5) * 2))
    const impulseX = (-dxNorm * 16) || 0
    petStage.setPhysicsImpulse?.(impulseX, -6)
  }
  const areaLower = String(hitResult?.areaId || '').toLowerCase()
  const partLower = String(hitResult?.partId || '').toLowerCase()
  const reaction = hitResult?.reaction || null
  const matchedGroup = typeof hitResult?.matchedMotionGroup === 'string' ? hitResult.matchedMotionGroup.trim() : ''
  const matchedAnimEntry = matchedGroup
    ? Object.entries(state.animations || {}).find(([id, anim]) => (
        id === matchedGroup ||
        id.toLowerCase() === matchedGroup.toLowerCase() ||
        String(anim?.motionGroup || '').toLowerCase() === matchedGroup.toLowerCase()
      ))
    : null
  if (reaction?.actionId) {
    setAction(reaction.actionId, { expression: reaction.expression })
  } else if (matchedAnimEntry) {
    const matchedExpr = (areaLower.includes('head') || areaLower.includes('face') || partLower.includes('head') || partLower.includes('face'))
      ? 'happy'
      : 'surprised'
    scheduleTemporaryExpression(matchedExpr, 1800)
    setAction(matchedAnimEntry[0], { expression: matchedExpr })
  } else if (areaLower.includes('head') || areaLower.includes('face') || partLower.includes('head') || partLower.includes('face')) {
    scheduleTemporaryExpression('happy', 1800)
    if (state.animations.happy) {
      setAction('happy', { expression: 'happy' })
    } else if (state.clickAction) {
      setAction(state.clickAction, { expression: 'happy' })
    }
  } else if (state.animations.surprised) {
    setAction('surprised', { expression: 'surprised' })
  } else {
    scheduleTemporaryExpression('surprised', 1400)
    if (state.clickAction) setAction(state.clickAction)
  }
  if (typeof hitResult?.userData === 'string' && hitResult.userData.trim()) {
    applyStageDirective(hitResult.userData, 'hitarea-userdata')
  }
  logPetEvent('pet.hitarea.clicked', {
    areaId: hitResult?.areaId || '',
    partId: hitResult?.partId || '',
    hit: Boolean(hitResult?.hit),
    ...(typeof hitResult?.userData === 'string' && hitResult.userData.trim()
      ? { userData: hitResult.userData.trim().slice(0, 128) }
      : {})
  }, { level: 'info', actor: 'user', message: 'Pet HitArea clicked' })
}

/**
 * 汇总轻量文本到独立气泡聊天框，避免宠物窗口里再出现第二个聊天框。
 * @param {string} text 显示的文本
 * @param {number} [duration] 显示时长 ms，默认取 state.bubbleDuration
 */
const say = (text, duration = state.bubbleDuration) => {
  const normalizedText = String(text || '').trim()
  const displayDuration = Math.max(MIN_INLINE_BUBBLE_DURATION, Number(duration) || state.bubbleDuration)
  hideLegacyBubble()
  if (!normalizedText) return
  forwardCompanionLipSync({
    text: normalizedText,
    durationMs: Math.min(3500, Math.max(600, normalizedText.length * 80)),
    vowel: 'a'
  })
  try {
    const request = window.petAPI.showBubbleChatMessage?.({
      text: normalizedText,
      ttlMs: displayDuration,
      source: 'pet-renderer'
    })
    request?.catch?.(() => {})
  } catch (_) {
    // Speech is decorative; never let a popup IPC failure break animation input.
  }
}

const openBubbleChat = () => {
  clearPendingClickAction()
  hideLegacyBubble()
  try {
    const request = window.petAPI.openBubbleChat?.()
    request?.catch?.(() => {})
  } catch (_) {
    // Opening chat is best-effort from the renderer; main-process logs cover failures.
  }
}

const scheduleClickAction = (event) => {
  clearPendingClickAction()
  state.clickActionTimer = window.setTimeout(() => {
    state.clickActionTimer = 0
    if (petStage && !petStage.isSpriteMode()) {
      handleStageHitAreaClick(event)
      return
    }
    setAction(state.clickAction)
  }, SINGLE_CLICK_ACTION_DELAY_MS)
}

const handlePetClick = (event) => {
  scheduleIdleBehaviorTimers()
  scheduleClickAction(event)
}

const onPetDoubleClick = (event) => {
  logPetEvent('pet.pointer.double-click-detected', {
    ...createPointDetails(event)
  }, { level: 'info', actor: 'user', message: 'Pet double-click detected' })
  openBubbleChat()
}

// ═══════════════════════════════════════════
// 3. 动画引擎 — 精灵图 background-position 逐帧播放
// ═══════════════════════════════════════════

// 动画引擎内部状态，外部模块不感知
let frameStepX = 0  // 每帧的 background-position-x 偏移量（px）
let frameStepY = 0  // 每帧的 background-position-y 偏移量（px）
let frameColumn = 0 // 当前动作在 atlas 内的起始列
let frameRow = 0    // 当前动作在 atlas 内的行
let frameCount = 0  // 当前动作总帧数

/**
 * 根据原始帧尺寸计算实际 CSS 显示尺寸。
 * 跳跃使用高度限制，给横向展开的姿势留空间，避免宽画布缩小主体。
 */
const getDisplayDimensions = (animation) => {
  const jumping = animation.motion?.type === 'jump' || animation.id === 'jumping'
  const s = Math.min(1, MAX_DISPLAY_SIZE / animation.frameHeight, jumping ? 1 : MAX_DISPLAY_SIZE / animation.frameWidth)
  return { width: Math.round(animation.frameWidth * s), height: Math.round(animation.frameHeight * s), fitScale: s }
}

const getActionViewport = (animation, dims) => {
  const viewport = animation.viewport || { x: 0, y: 0, width: animation.frameWidth, height: animation.frameHeight, padding: 8 }
  const fitScale = dims.fitScale || 1
  const padding = Number(viewport.padding ?? 8)
  return {
    x: Math.round((Number(viewport.x) || 0) * fitScale),
    y: Math.round((Number(viewport.y) || 0) * fitScale),
    width: Math.max(1, Math.round((Number(viewport.width) || dims.width) * fitScale)),
    height: Math.max(1, Math.round((Number(viewport.height) || dims.height) * fitScale)),
    padding: Math.max(0, Math.round(padding * fitScale)),
    topInset: BUBBLE_TOP_INSET,
    scale: state.scale
  }
}

const getScaledViewportSize = (viewport) => {
  const padding = Math.max(0, Number(viewport?.padding) || 0)
  const scale = Math.max(Number(viewport?.scale) || state.scale, Number.EPSILON)
  return {
    width: Math.max(1, Math.round(((Number(viewport?.width) || 1) + padding * 2) * scale)),
    height: Math.max(1, Math.round(((Number(viewport?.height) || 1) + padding * 2) * scale) + Math.max(0, Number(viewport?.topInset) || 0))
  }
}

const applyCatPositionForWindowWidth = (layout, windowWidth) => {
  if (!layout?.viewport || !layout?.dims) return
  const { viewport, dims } = layout
  const catLeft = Math.round((windowWidth / 2) - ((viewport.x + viewport.width / 2) * state.scale))
  const catBottom = Math.round((viewport.padding - (dims.height - viewport.y - viewport.height)) * state.scale)

  catEl.style.left = catLeft + 'px'
  catEl.style.bottom = catBottom + 'px'
  layout.catLeft = catLeft
  layout.catBottom = catBottom
}

const applyActionLayout = (animation, dims) => {
  const viewport = getActionViewport(animation, dims)
  state.currentLayout = { viewport, dims, catLeft: 0, catBottom: 0 }
  applyCatPositionForWindowWidth(state.currentLayout, getScaledViewportSize(viewport).width)
  window.petAPI.setViewport?.(viewport)
}

const applySpriteGeometry = (animation, dims) => {
  const scaledWidth = Math.max(1, Math.round(dims.width * state.scale))
  const scaledHeight = Math.max(1, Math.round(dims.height * state.scale))
  catEl.style.width = scaledWidth + 'px'
  catEl.style.height = scaledHeight + 'px'
  frameStepX = Math.max(1, Math.round(animation.frameWidth * dims.fitScale * state.scale))
  frameStepY = Math.max(1, Math.round(animation.frameHeight * dims.fitScale * state.scale))
  const atlasColumns = animation.atlas?.columns || animation.frameCount
  const atlasRows = animation.atlas?.rows || 1
  catEl.style.backgroundSize = `${Math.round(atlasColumns * frameStepX)}px ${Math.round(atlasRows * frameStepY)}px`
}

/**
 * 帧 tick：偏移 background-position-x 切换到下一帧。
 * 循环动作播完后从头开始；一次性动作播完后切回待机。
 */
const tickFrame = () => {
  state.frameIndex += 1
  if (state.frameIndex >= frameCount) {
    const a = state.currentAnimation
    if (a?.loop) { state.frameIndex = 0 } else { setAction(state.defaultAction); return }
  }
  renderCurrentFrame()
  refreshMouseStateFromLastPoint()
  scheduleFrameTick()
}

const getFrameDuration = (animation, frameIndex) => {
  const durations = Array.isArray(animation?.frameDurations) ? animation.frameDurations : []
  return durations[frameIndex] || animation?.frameMs || 100
}

const renderCurrentFrame = () => {
  const columns = state.currentAnimation?.atlas?.columns || frameCount
  const index = frameColumn + state.frameIndex
  catEl.style.backgroundPositionX = -((index % columns) * frameStepX) + 'px'
  catEl.style.backgroundPositionY = -((frameRow + Math.floor(index / columns)) * frameStepY) + 'px'
}

const applyCurrentActionScale = () => {
  if (petStage && !petStage.isSpriteMode()) {
    petStage.setScale(state.scale)
    refreshMouseStateFromLastPoint()
    return
  }
  const currentAction = state.currentAnimation
  if (!currentAction) return
  const dims = getDisplayDimensions(currentAction)
  applyActionLayout(currentAction, dims)
  applySpriteGeometry(currentAction, dims)
  renderCurrentFrame()
  refreshMouseStateFromLastPoint()
}

const freezeActionForScalePreview = () => {
  if (state.spritePending || state.action !== state.defaultAction) {
    stopWalk()
    setAction(state.defaultAction, { scheduleFrame: false })
    return
  }
  state.frameIndex = 0
  window.clearTimeout(state.frameTimer)
  applyCurrentActionScale()
  actionMotion?.stop().catch(() => {})
}

const scheduleFrameTick = () => {
  const a = state.currentAnimation
  window.clearTimeout(state.frameTimer)
  state.frameTimer = window.setTimeout(tickFrame, getFrameDuration(a, state.frameIndex))
}

const setMousePassthrough = (passthrough) => {
  const next = Boolean(passthrough)
  if (state.mousePassthrough === next) return
  state.mousePassthrough = next
  window.petAPI.setMousePassthrough?.(next)
  logPetEvent('pet.mouse.passthrough.changed', {
    passthrough: next
  }, { message: 'Mouse passthrough changed' })
}

const isPointInsideCurrentFrame = (clientX, clientY, precomputedStageHit = null) => {
  if (state.drag || state.walking) return true
  if (petStage && !petStage.isSpriteMode()) {
    const hit = precomputedStageHit || petStage.hitTest(clientX, clientY, { notify: false })
    return hit ? Boolean(hit.hit) : true
  }
  const animation = state.currentAnimation
  const layout = state.currentLayout
  if (!animation || !layout) return true

  const hitbox = petHitbox.getFrameHitbox({
    animation,
    layout,
    frameIndex: state.frameIndex,
    windowHeight: window.innerHeight,
    scale: state.scale,
    mirrored: state.walkDirection > 0
  })
  return petHitbox.isPointInHitbox({ x: clientX, y: clientY }, hitbox)
}

const isPointInsideCursorRegion = (clientX, clientY) => {
  if (state.drag) return true
  const hitbox = petHitbox.getWindowHitbox({
    windowWidth: window.innerWidth,
    windowHeight: window.innerHeight
  })
  return petHitbox.isPointInHitbox({ x: clientX, y: clientY }, hitbox)
}

const setNativeCursor = (nextCursor) => {
  const value = nextCursor || ''
  const priority = value ? 'important' : ''
  document.documentElement.style.setProperty('cursor', value, priority)
  document.body.style.setProperty('cursor', value, priority)
  pet.style.setProperty('cursor', value, priority)
  state.nativeCursor = value
}

const isPointInsidePetWindow = (clientX, clientY) => (
  clientX >= 0 &&
  clientY >= 0 &&
  clientX <= window.innerWidth &&
  clientY <= window.innerHeight
)

const isPetWindowFocused = () => {
  return Boolean(state.windowFocused)
}

const moveCursorOverlay = (clientX, clientY) => {
  const hotspotX = Number.isFinite(Number(state.customCursor.hotspotX)) ? Number(state.customCursor.hotspotX) : 0
  const hotspotY = Number.isFinite(Number(state.customCursor.hotspotY)) ? Number(state.customCursor.hotspotY) : 0
  cursorOverlay.style.transform = `translate3d(${Math.round(clientX - hotspotX)}px, ${Math.round(clientY - hotspotY)}px, 0)`
}

const getCursorOverlayDimension = (configuredSize, naturalSize) => {
  const configured = Number(configuredSize)
  if (Number.isFinite(configured) && configured > 0) return configured
  const natural = Number(naturalSize)
  return Number.isFinite(natural) && natural > 0 ? natural : 48
}

const applyCursorOverlaySize = () => {
  const width = getCursorOverlayDimension(state.customCursor.width, cursorOverlay.naturalWidth)
  const height = getCursorOverlayDimension(state.customCursor.height, cursorOverlay.naturalHeight)
  cursorOverlay.style.width = `${Math.round(width)}px`
  cursorOverlay.style.height = `${Math.round(height)}px`
}

const hideCursorOverlay = () => {
  if (!state.customCursorOverlayVisible) return
  state.customCursorOverlayVisible = false
  cursorOverlay.classList.remove('visible')
}

const showCursorOverlay = (assetUrl, clientX, clientY) => {
  if (cursorOverlay.src !== assetUrl) cursorOverlay.src = assetUrl
  applyCursorOverlaySize()
  moveCursorOverlay(clientX, clientY)
  if (state.customCursorOverlayVisible) return
  state.customCursorOverlayVisible = true
  cursorOverlay.classList.add('visible')
}

const requestFocusForCursorIfNeeded = (overlayVisible, windowFocused) => {
  if (!overlayVisible || windowFocused || state.cursorFocusRequested) return
  state.cursorFocusRequested = true
  window.petAPI.requestFocusForCursor?.()
}

cursorOverlay.addEventListener?.('load', () => {
  applyCursorOverlaySize()
  if (state.customCursorOverlayVisible && state.lastPointerPoint) {
    moveCursorOverlay(state.lastPointerPoint.clientX, state.lastPointerPoint.clientY)
  }
})

const applyPetCursorStyle = (insideFrame, point = state.lastPointerPoint, insideCursorRegion = insideFrame) => {
  const context = {
    scope: state.customCursorScope,
    insideFrame,
    insideCursorRegion,
    windowFocused: isPetWindowFocused(),
    dragging: Boolean(state.drag)
  }
  const overlayState = cursorStyle.resolvePetCursorOverlayState(state.customCursor, context)

  if (overlayState.visible && !context.windowFocused) {
    hideCursorOverlay()
    setNativeCursor('')
    requestFocusForCursorIfNeeded(true, context.windowFocused)
    return { visible: false, assetUrl: overlayState.assetUrl, nativeCursor: '' }
  }

  setNativeCursor(overlayState.visible ? overlayState.nativeCursor : '')
  if (overlayState.visible && point) showCursorOverlay(overlayState.assetUrl, point.clientX, point.clientY)
  else hideCursorOverlay()
  if (context.windowFocused) state.cursorFocusRequested = false
  requestFocusForCursorIfNeeded(overlayState.visible, context.windowFocused)
  return overlayState
}

const preservePetCursorStyle = () => {
  hideCursorOverlay()
  state.cursorFocusRequested = false
  setNativeCursor('')
  return { visible: false, assetUrl: '', nativeCursor: state.nativeCursor }
}

const refreshMouseStateFromLastPoint = () => {
  if (!state.lastPointerPoint) {
    applyPetCursorStyle(false)
    return
  }
  updateMousePassthroughFromPoint(state.lastPointerPoint)
}

const updateMousePassthroughFromPoint = (event) => {
  state.lastPointerPoint = { clientX: event.clientX, clientY: event.clientY, screenX: event.screenX, screenY: event.screenY }
  const isNonSprite = Boolean(petStage && !petStage.isSpriteMode())
  if (isNonSprite) {
    const nx = ((Number(event.clientX) || 0) / Math.max(1, window.innerWidth) - 0.5) * 2
    const ny = -(((Number(event.clientY) || 0) / Math.max(1, window.innerHeight) - 0.5) * 2)
    petStage.setLookAt(nx, ny)
  }
  const stageHit = (!state.drag && isNonSprite)
    ? petStage.hitTest(event.clientX, event.clientY, { notify: false })
    : null
  if (stageHit) updateHeadPettingGesture(event, stageHit)
  const insideFrame = isPointInsideCurrentFrame(event.clientX, event.clientY, stageHit)
  const insideCursorRegion = isPointInsideCursorRegion(event.clientX, event.clientY)
  const isInsideWindow = isPointInsidePetWindow(event.clientX, event.clientY)
  const cursorState = isInsideWindow
    ? applyPetCursorStyle(insideFrame, state.lastPointerPoint, insideCursorRegion)
    : preservePetCursorStyle()
  setMousePassthrough(!insideFrame)
  maybeLogMouseDiagnostic(event, {
    insideFrame,
    insideCursorRegion,
    insideWindow: isInsideWindow,
    passthrough: !insideFrame,
    cursorApplied: Boolean(cursorState.visible || state.nativeCursor),
    cursorOverlayVisible: cursorState.visible,
    nativeCursor: state.nativeCursor,
    windowFocused: isPetWindowFocused(),
    customCursorEnabled: Boolean(state.customCursor.enabled),
    dragging: Boolean(state.drag)
  })
}

const clearPointerHoverState = (event = {}) => {
  state.lastPointerPoint = null
  state.cursorFocusRequested = false
  clearHeadPettingState()
  if (petStage && !petStage.isSpriteMode()) {
    petStage.setLookAt(0, 0)
  }
  hideCursorOverlay()
  setNativeCursor('')
  maybeLogMouseDiagnostic({
    clientX: event.clientX ?? -1,
    clientY: event.clientY ?? -1,
    screenX: event.screenX ?? -1,
    screenY: event.screenY ?? -1
  }, {
    insideFrame: false,
    insideCursorRegion: false,
    insideWindow: false,
    passthrough: true,
    cursorApplied: false,
    cursorOverlayVisible: false,
    nativeCursor: '',
    windowFocused: isPetWindowFocused(),
    customCursorEnabled: Boolean(state.customCursor.enabled),
    dragging: Boolean(state.drag)
  })
}

/**
 * 切换到指定动作，启动帧播放定时器。
 * — 动作无 sprite 时静默返回（防御性编程）。
 * — 点击动作（非待机）会先停止散步防止窗口移动干扰。
 * @param {string} action 动作 id
 */
const setAction = (action, options = {}) => {
  const a = state.animations[action]
  if (petStage && !petStage.isSpriteMode()) {
    const explicitMotionGroup = typeof options.motionGroup === 'string' ? options.motionGroup.trim() : ''
    const targetAction = a || (explicitMotionGroup
      ? { id: explicitMotionGroup, label: explicitMotionGroup, motionGroup: explicitMotionGroup }
      : state.animations[state.defaultAction])
    if (!targetAction) return
    const resolvedMotionGroup = explicitMotionGroup || targetAction.motionGroup || targetAction.clipId || targetAction.id
    const actionOpts = {
      expression: options.expression || targetAction.expression,
      motionIndex: options.motionIndex !== undefined ? options.motionIndex : targetAction.motionIndex
    }
    if (explicitMotionGroup) actionOpts.motionGroup = explicitMotionGroup
    if (options.priority !== undefined) actionOpts.priority = options.priority
    if (options.queueIfBusy !== undefined) actionOpts.queueIfBusy = options.queueIfBusy
    const accepted = petStage.setAction(resolvedMotionGroup, actionOpts)
    if (options.priority !== undefined && accepted === false) {
      logPetEvent('pet.action.rejected', {
        requestedAction: targetAction.id,
        priority: options.priority,
        queueIfBusy: Boolean(options.queueIfBusy)
      }, { level: 'debug', message: 'Pet rig action rejected by priority' })
      return
    }
    const previousAction = state.action
    state.action = targetAction.id
    state.currentAnimation = targetAction
    state.spritePending = false
    window.clearTimeout(state.frameTimer)
    if (!state.walking) {
      if (targetAction.id === 'running-left' || targetAction.motion?.direction === -1) {
        petStage.setFacing?.(-1)
      } else if (targetAction.id === 'running-right' || targetAction.motion?.direction === 1) {
        petStage.setFacing?.(1)
      }
    }
    if (!options.preserveMotion) {
      if (options.scheduleFrame === false || state.walking) actionMotion?.stop().catch(() => {})
      else actionMotion?.start(targetAction, state.scale).catch(() => {})
    }
    if (options.resetIdle !== false && !state.walking && !state.drag) {
      scheduleIdleBehaviorTimers()
    }
    if (options.announce !== false && targetAction.id === state.clickAction && targetAction.id !== state.defaultAction) {
      stopWalk()
      say(targetAction.label)
    }
    logPetEvent('pet.action.changed', {
      previousAction,
      nextAction: targetAction.id,
      renderMode: petStage.getMode()
    }, { level: 'info', message: 'Pet rig action changed' })
    return
  }
  if (!a?.sprite) {
    logPetEvent('pet.action.ignored', {
      requestedAction: action,
      reason: 'missing-sprite'
    }, { level: 'info', message: 'Pet action ignored' })
    return
  }

  const request = ++state.spriteRequest
  state.spritePending = true
  window.clearTimeout(state.frameTimer)
  const preload = (animation, onLoad, onError) => {
    if (state.loadedSprites.has(animation.sprite)) {
      onLoad()
      return
    }
    const image = new window.Image()
    image.onload = () => {
      if (request !== state.spriteRequest) return
      state.loadedSprites.add(animation.sprite)
      onLoad()
    }
    image.onerror = () => {
      if (request === state.spriteRequest) onError?.()
    }
    image.src = animation.sprite
  }
  preload(a, () => applyLoadedAction(action, a, options), () => {
    logPetEvent('pet.action.ignored', {
      requestedAction: action,
      reason: 'sprite-load-failed'
    }, { level: 'warn', message: 'Pet sprite failed to load' })
    const fallback = { ...FALLBACK_ANIMATION, loop: a.loop || action === state.defaultAction }
    preload(fallback, () => applyLoadedAction(action, fallback, { ...options, announce: false }), () => {
      state.spritePending = false
      if (state.currentAnimation && !state.scalePreview) scheduleFrameTick()
    })
  })
}

const formatSpriteCssUrl = (rawUrl) => String(rawUrl || '')
  .replace(/\(/g, '%28')
  .replace(/\)/g, '%29')
  .replace(/'/g, '%27')
  .replace(/"/g, '%22')
  .replace(/\s/g, (ch) => encodeURIComponent(ch))

const withFileSpriteRevision = (rawUrl, revision) => {
  const value = String(rawUrl || '')
  if (!value.startsWith('file:')) return value
  const clean = value.replace(/([?&])r=\d+(&|$)/, (_, sep, tail) => (tail ? sep : ''))
  const separator = clean.includes('?') ? '&' : '?'
  return `${clean}${separator}r=${revision}`
}

const applyLoadedAction = (action, a, options) => {
  const previousAction = state.action
  state.action = action
  state.currentAnimation = a
  state.spritePending = false
  state.frameIndex = 0

  const dims = getDisplayDimensions(a)
  applyActionLayout(a, dims)
  applySpriteGeometry(a, dims)
  catEl.style.backgroundImage = 'url(' + formatSpriteCssUrl(a.sprite) + ')'
  frameColumn = a.frameColumn || 0
  frameRow = a.frameRow || 0
  frameCount = a.frameCount
  renderCurrentFrame()
  setMousePassthrough(false)
  refreshMouseStateFromLastPoint()

  if (options.scheduleFrame === false || state.scalePreview) window.clearTimeout(state.frameTimer)
  else scheduleFrameTick()
  if (!options.preserveMotion) {
    if (options.scheduleFrame === false || state.walking) actionMotion?.stop().catch(() => {})
    else actionMotion?.start(a, state.scale).catch(() => {})
  }
  if (['running-right', 'running-left'].includes(action)) catEl.style.setProperty('--cat-direction', '1')

  // 用户本地点击/菜单触发的非待机动作才提示动作名，避免 AI 回复被动作 label 覆盖。
  if (options.announce !== false && action === state.clickAction && action !== state.defaultAction) {
    stopWalk()
    say(a.label)
  }
  logPetEvent('pet.action.changed', {
    previousAction,
    nextAction: action,
    defaultAction: state.defaultAction,
    clickAction: state.clickAction,
    frameCount,
    frameWidth: a.frameWidth,
    frameHeight: a.frameHeight,
    viewportWidth: state.currentLayout?.viewport?.width,
    viewportHeight: state.currentLayout?.viewport?.height
  }, { level: 'info', message: 'Pet action changed' })
}

// ═══════════════════════════════════════════
// 4. 散步系统 — 水平移动 + 碰壁掉头 + 自动停止
// ═══════════════════════════════════════════

/** 设置散步方向并翻转猫咪图片（CSS 变量 --cat-direction）。 */
const setWalkDirection = (d) => {
  const nextDirection = d < 0 ? -1 : 1
  const changed = state.walkDirection !== nextDirection
  state.walkDirection = nextDirection
  const directional = nextDirection < 0 ? 'running-left' : 'running-right'
  if (petStage && !petStage.isSpriteMode()) {
    petStage.setFacing?.(nextDirection)
    if (state.walking) {
      if (changed) {
        petStage.setPhysicsImpulse?.(-nextDirection * 12, -3)
      }
      const velocityX = nextDirection * state.walkSpeed * 25
      petStage.setMotionState?.({ moving: true, velocityX, velocityY: 0 })
      const walkAction = state.animations[directional]
        ? directional
        : (state.animations.walking ? 'walking' : '')
      if (walkAction && state.action !== walkAction) {
        setAction(walkAction, { announce: false })
      }
    }
    if (changed) refreshMouseStateFromLastPoint()
    return
  }
  if (!changed) return
  if (state.walking && state.animations[directional]?.sprite) {
    setAction(directional, { announce: false })
    return
  }
  catEl.style.setProperty('--cat-direction', state.walkDirection < 0 ? '1' : '-1')
  refreshMouseStateFromLastPoint()
}

/** 掉头：方向取反。 */
const turnWalk = () => setWalkDirection(state.walkDirection * -1)

/**
 * 停止散步并清理自动停止定时器。
 * 多处调用：点击动作、菜单切换动作、自动停止到期。
 */
const stopWalk = () => {
  const wasWalking = state.walking
  state.walking = false
  state.walkReady = false
  state.walkRampTicks = 0
  state.walkGeneration += 1
  window.clearTimeout(state.walkDurationTimer)
  if (state.walkTimer) {
    window.clearInterval?.(state.walkTimer)
    state.walkTimer = 0
  }
  if (wasWalking && petStage && !petStage.isSpriteMode()) {
    petStage.setMotionState?.({ moving: false, velocityX: 0, velocityY: 0 })
    syncScreenEdgePosture()
    scheduleIdleBehaviorTimers({ wake: false })
  }
  if (wasWalking) refreshMouseStateFromLastPoint()
}

/**
 * 散步移动 tick，每 40ms 由 setInterval 驱动。
 * — walkMoving 并发锁防止 IPC 堆积。
 * — 撞到屏幕边缘自动掉头。
 * — 约 1.2% 概率随机掉头增加自然感。
 */
const tickWalk = async () => {
  if (!state.walkReady || state.drag || state.walkMoving) return
  const generation = state.walkGeneration
  state.walkMoving = true
  try {
    let stepX = state.walkDirection * state.walkSpeed
    if (petStage && !petStage.isSpriteMode()) {
      const rampFactor = Math.min(1, 0.45 + state.walkRampTicks * 0.18)
      state.walkRampTicks += 1
      stepX *= rampFactor
      petStage.setMotionState?.({
        moving: true,
        velocityX: state.walkDirection * state.walkSpeed * 25 * rampFactor,
        velocityY: 0
      })
    }
    const r = await window.petAPI.moveBy({ x: stepX, y: 0 })
    if (generation !== state.walkGeneration) return
    if (r?.hitX || Math.random() < 0.012) turnWalk()
  } catch (_) {
    if (generation === state.walkGeneration) stopWalk()
  } finally {
    state.walkMoving = false
  }
}

/**
 * 切换散步模式（右键菜单触发）。
 * — 启动时查询贴边状态选择安全方向。
 * — 设置自动停止定时器（默认 15 秒）。
 */
const toggleWalk = async () => {
  const wasWalking = state.walking
  if (state.walking) {
    stopWalk()
  } else {
    state.walking = true
    state.walkRampTicks = 0
    state.autonomousPosture = ''
    clearIdleBehaviorTimers()
    if (petStage && !petStage.isSpriteMode()) {
      petStage.setMotionState?.({ edgeSide: '', posture: 'standing' })
    }
    if (!state.walkTimer) {
      state.walkTimer = window.setInterval(tickWalk, 40)
    }
    const generation = ++state.walkGeneration
    let ms
    try {
      ms = await window.petAPI.getMovementState()
    } catch (_) {}
    if (generation !== state.walkGeneration) return
    if (ms?.atRight) setWalkDirection(-1)
    else if (ms?.atLeft) setWalkDirection(1)
    else setWalkDirection(Math.random() > 0.5 ? 1 : -1)

    state.walkReady = true
    state.walkDurationTimer = window.setTimeout(() => {
      if (generation !== state.walkGeneration) return
      stopWalk(); setAction(state.defaultAction); say('散步结束')
    }, state.walkDuration)
  }

  if (!state.walking && wasWalking) setAction(state.defaultAction)
  else if (state.walking) {
    const directional = state.walkDirection < 0 ? 'running-left' : 'running-right'
    if (petStage && !petStage.isSpriteMode()) {
      if (state.animations[directional]) {
        if (state.action !== directional) setAction(directional, { announce: false })
      } else if (state.animations.walking) {
        if (state.action !== 'walking') setAction('walking', { announce: false })
      } else {
        setAction(state.defaultAction)
      }
    } else if (!state.animations[directional]) {
      setAction(state.defaultAction)
    }
  }
  say(state.walking ? '出发' : '休息一下')
  logPetEvent('pet.walk.toggled', {
    walking: state.walking,
    walkDirection: state.walkDirection,
    walkSpeed: state.walkSpeed,
    walkDuration: state.walkDuration
  }, { level: 'info', actor: 'user', message: 'Walk toggled' })
}

// ═══════════════════════════════════════════
// 5. 拖拽 — 鼠标移动窗口，主进程负责边界钳制
// ═══════════════════════════════════════════

/**
 * pointerdown：记录鼠标相对窗口偏移，进入拖拽状态。
 * 忽略右键（button !== 0）。
 */
const onPointerDown = async (event) => {
  if (event.button !== 0 || state.drag) return
  clearHeadPettingState()
  const insideFrame = isPointInsideCurrentFrame(event.clientX, event.clientY)
  const insideCursorRegion = isPointInsideCursorRegion(event.clientX, event.clientY)
  try {
    pet.setPointerCapture(event.pointerId)
  } catch (_) {
    return
  }
  const drag = {
    pointerId: event.pointerId,
    offset: null,
    lastMove: null,
    downPoint: { screenX: event.screenX, screenY: event.screenY },
    lastAt: Date.now(),
    vx: 0,
    vy: 0,
    shakeSamples: [],
    dizzyTriggeredAt: 0
  }
  state.drag = drag
  state.autonomousPosture = ''
  clearIdleBehaviorTimers()
  if (petStage && !petStage.isSpriteMode()) {
    petStage.setMotionState?.({ edgeSide: '', posture: 'standing' })
  }
  // Publish capture synchronously so pointerup can cancel this exact gesture
  // while either native motion or the bounds query is still pending.
  const stoppedMotion = actionMotion?.stop({ restore: false }).catch(() => {})
  pet.classList.add('dragging')
  updateMousePassthroughFromPoint(event)

  let bounds
  try {
    await stoppedMotion
    if (state.drag !== drag) return
    bounds = await window.petAPI.getBounds()
  } catch (_) {
    if (state.drag === drag) cancelDrag(event)
    return
  }
  if (state.drag !== drag) return
  if (!bounds) {
    cancelDrag(event)
    return
  }
  drag.offset = { x: event.screenX - bounds.x, y: event.screenY - bounds.y }
  if (drag.lastMove) moveDragTo(drag)
  logPetEvent('pet.pointer.down', {
    ...createPointDetails(event),
    button: event.button,
    insideFrame,
    insideCursorRegion,
    mousePassthrough: state.mousePassthrough,
    cursorApplied: Boolean(pet.style.cursor),
    cursorOverlayVisible: state.customCursorOverlayVisible,
    nativeCursor: state.nativeCursor,
    boundsWidth: bounds.width,
    boundsHeight: bounds.height
  }, { actor: 'user', message: 'Pointer down' })
}

const moveDragTo = ({ offset, lastMove }) => {
  window.petAPI.setPosition({ x: lastMove.screenX - offset.x, y: lastMove.screenY - offset.y })
}

const onPointerMove = (event) => {
  const drag = state.drag
  if (!drag || event.pointerId !== drag.pointerId) return
  const nowTs = Date.now()
  const prevMove = drag.lastMove || drag.downPoint
  if (prevMove && isFiniteScalar(event.screenX) && isFiniteScalar(event.screenY) && isFiniteScalar(prevMove.screenX) && isFiniteScalar(prevMove.screenY)) {
    const dx = Number(event.screenX) - Number(prevMove.screenX)
    const dy = Number(event.screenY) - Number(prevMove.screenY)
    const dtSec = Math.max(0.008, Math.min(0.25, (nowTs - (drag.lastAt || nowTs)) / 1000))
    const instVx = dx / dtSec
    const instVy = dy / dtSec
    drag.vx = drag.vx * 0.45 + instVx * 0.55
    drag.vy = drag.vy * 0.45 + instVy * 0.55
    if (petStage && !petStage.isSpriteMode()) {
      if (drag.lastMove) petStage.setPhysicsImpulse?.(dx, dy)
      petStage.setMotionState?.({ dragging: true, airborne: true, velocityX: drag.vx, velocityY: drag.vy })
    }
  } else if (petStage && !petStage.isSpriteMode()) {
    petStage.setMotionState?.({ dragging: true, airborne: true, velocityX: 0, velocityY: 0 })
  }
  if (petStage && !petStage.isSpriteMode() && isFiniteScalar(event.screenX)) {
    const shakeSamples = (drag.shakeSamples || []).filter((s) => nowTs - s.ts <= 900)
    shakeSamples.push({ x: Number(event.screenX), ts: nowTs })
    if (shakeSamples.length > 32) shakeSamples.splice(0, shakeSamples.length - 32)
    drag.shakeSamples = shakeSamples
    const reversals = countPetStrokeReversals(shakeSamples, 28)
    if (reversals >= 4 && (!drag.dizzyTriggeredAt || nowTs - drag.dizzyTriggeredAt >= 2000)) {
      drag.dizzyTriggeredAt = nowTs
      drag.shakeSamples = []
      state.moodEnergy = clampMoodEnergy(state.moodEnergy - 0.35)
      petStage.setMotionState?.({ dizzy: 1, moodEnergy: state.moodEnergy })
      petStage.setPhysicsImpulse?.(Math.sign(drag.vx || 1) * 24, -6)
      if (state.animations.dizzy) {
        window.clearTimeout(state.expressionResetTimer)
        state.expressionResetTimer = 0
        setAction('dizzy', { announce: false, expression: 'dizzy' })
      } else {
        scheduleTemporaryExpression('surprised', 1800)
      }
      logPetEvent('pet.gesture.drag-shake-dizzy', { reversals }, {
        level: 'info',
        actor: 'user',
        message: 'Pet drag-shake dizzy triggered'
      })
    }
  }
  drag.lastAt = nowTs
  drag.lastMove = { screenX: event.screenX, screenY: event.screenY }
  if (drag.offset) moveDragTo(drag)
}

const clearDrag = () => {
  const drag = state.drag
  if (!drag) return
  state.drag = null
  pet.classList.remove('dragging')
  if (pet.hasPointerCapture?.(drag.pointerId)) pet.releasePointerCapture(drag.pointerId)
}

const cancelDrag = (event) => {
  if (event.pointerId !== state.drag?.pointerId) return
  const hadMoved = Boolean(state.drag.lastMove)
  clearDrag()
  if (hadMoved && petStage && !petStage.isSpriteMode()) {
    petStage.setMotionState?.({ dragging: false, airborne: false, velocityX: 0, velocityY: 0, landingImpact: 0.25 })
    syncScreenEdgePosture()
  }
  scheduleIdleBehaviorTimers({ wake: false })
  refreshMouseStateFromLastPoint()
}

/** pointerup：未移动 → 视为点击 → 触发 clickAction。 */
const onPointerUp = (event) => {
  if (!state.drag || event.pointerId !== state.drag.pointerId) return
  const dragRef = state.drag
  const hadMoved = Boolean(dragRef.lastMove)
  const wasClick = !hadMoved
  const wasDrag = Boolean(hadMoved && dragRef.offset)
  const insideFrame = isPointInsideCurrentFrame(event.clientX, event.clientY)
  const insideCursorRegion = isPointInsideCursorRegion(event.clientX, event.clientY)
  clearDrag()
  if (wasDrag) {
    window.petAPI.dragEnded?.()
    if (petStage && !petStage.isSpriteMode()) {
      const releaseSpeed = Math.hypot(dragRef.vx, dragRef.vy)
      if (releaseSpeed >= 420 && typeof actionMotion?.startThrowGlide === 'function') {
        petStage.setMotionState?.({
          dragging: false,
          airborne: true,
          velocityX: dragRef.vx,
          velocityY: dragRef.vy,
          posture: 'standing',
          edgeSide: ''
        })
        Promise.resolve(actionMotion.startThrowGlide({
          vx: dragRef.vx,
          vy: dragRef.vy,
          scale: state.scale
        })).catch(() => {})
      } else {
        const impact = Math.min(1, 0.35 + Math.max(Math.abs(dragRef.vy), Math.abs(dragRef.vx)) / 1200)
        petStage.setMotionState?.({ dragging: false, airborne: false, velocityX: 0, velocityY: 0, landingImpact: impact })
        petStage.setPhysicsImpulse?.(0, 18)
        syncScreenEdgePosture()
      }
    }
  } else if (hadMoved && petStage && !petStage.isSpriteMode()) {
    petStage.setMotionState?.({ dragging: false, airborne: false, velocityX: 0, velocityY: 0, landingImpact: 0.25 })
    syncScreenEdgePosture()
  }
  if (!wasClick && !state.walking) {
    scheduleIdleBehaviorTimers({ wake: false })
  }
  updateMousePassthroughFromPoint(event)
  logPetEvent('pet.pointer.up', {
    ...createPointDetails(event),
    wasClick,
    wasDrag,
    insideFrame,
    insideCursorRegion,
    cursorOverlayVisible: state.customCursorOverlayVisible,
    nativeCursor: state.nativeCursor,
    clickAction: state.clickAction
  }, { actor: 'user', message: 'Pointer up' })
  if (wasClick) {
    if (state.walking) toggleWalk()
    else handlePetClick(event)
  }
}

// ═══════════════════════════════════════════
// 6. 右键菜单 — 主进程原生菜单 + 命令分发
// ═══════════════════════════════════════════

const applyAnimationsConfig = (config = {}) => {
  const { actions = [], defaultAction, clickAction, renderMode = 'sprite-atlas', model = null } = config
  state.spriteRequest += 1
  const spriteRevision = state.spriteRequest
  state.spritePending = false
  state.loadedSprites.clear()
  window.clearTimeout(state.expressionResetTimer)
  state.expressionResetTimer = 0
  clearIdleBehaviorTimers()
  state.autonomousPosture = ''
  clearHeadPettingState({ resetMotion: false })
  stageAudioBridge?.stop?.()
  if (config?.stagePreset?.runtimeOptions?.soundEnabled !== undefined) {
    state.soundEnabled = Boolean(config.stagePreset.runtimeOptions.soundEnabled)
    stageAudioBridge?.setMuted?.(!state.soundEnabled)
  }
  state.soundVolume = isFiniteScalar(config?.stagePreset?.soundVolume)
    ? Math.max(0, Math.min(1, Number(config.stagePreset.soundVolume)))
    : 0.85
  stageAudioBridge?.setVolume?.(state.soundVolume)
  state.timeScale = isFiniteScalar(config?.stagePreset?.timeScale)
    ? Math.max(0.1, Math.min(4, Number(config.stagePreset.timeScale)))
    : 1
  state.paused = false
  state.walkRampTicks = 0
  state.renderMode = renderMode
  state.expressions = Array.isArray(model?.expressions) ? model.expressions.slice() : []
  state.defaultAction = defaultAction
  state.clickAction = clickAction
  state.animations = Object.fromEntries(actions.map((a) => [
    a.id,
    typeof a?.sprite === 'string' && a.sprite.startsWith('file:')
      ? { ...a, sprite: formatSpriteCssUrl(withFileSpriteRevision(a.sprite, spriteRevision)) }
      : a
  ]))
  if (petStage && renderMode !== 'sprite-atlas') {
    Promise.resolve(petStage.configure(config, state.scale))
      .then(() => {
        if (spriteRevision !== state.spriteRequest) return
        if (state.defaultAction) setAction(state.defaultAction, { announce: false })
        syncScreenEdgePosture()
        scheduleIdleBehaviorTimers({ wake: false })
      })
      .catch((error) => {
        logPetEvent('pet.stage.configure.failed', {
          renderMode,
          message: String(error?.message || error)
        }, { level: 'error', message: 'Pet stage configure failed' })
      })
    return
  }
  if (petStage && !petStage.isSpriteMode()) {
    Promise.resolve(petStage.configure({ ...config, renderMode: 'sprite-atlas' }, state.scale)).catch(() => {})
  }
  if (state.defaultAction) setAction(state.defaultAction)
}

const showContextMenu = (event) => {
  event.preventDefault()
  setMousePassthrough(false)
  applyPetCursorStyle(false)
  window.petAPI.showContextMenu?.({ x: event.clientX, y: event.clientY })
}

const runMenuCommand = (payload) => {
  logPetEvent('pet.menu.action.selected', {
    selectedAction: payload?.command === 'action' ? payload.actionId : payload?.command,
    ...(payload?.command === 'expression' && payload.expression ? { expression: payload.expression } : {})
  }, { level: 'info', actor: 'user', message: 'Pet menu action selected' })
  if (payload?.command === 'walk') toggleWalk()
  else if (payload?.command === 'action' && payload.actionId) {
    stopWalk()
    setAction(payload.actionId)
  } else if (payload?.command === 'expression' && payload.expression) {
    window.clearTimeout(state.expressionResetTimer)
    state.expressionResetTimer = 0
    if (petStage && !petStage.isSpriteMode()) {
      petStage.setExpression?.(payload.expression)
    }
  } else if (payload?.command === 'pose' && payload.partId) {
    if (petStage && !petStage.isSpriteMode()) {
      petStage.setPosePart?.(payload.groupId ? { groupId: payload.groupId, partId: payload.partId } : payload.partId)
    }
  } else if (payload?.command === 'skin' && payload.skin) {
    if (petStage && !petStage.isSpriteMode()) {
      petStage.setSkin?.(payload.skin)
    }
  } else if (payload?.command === 'camera' && payload.mode) {
    if (petStage && !petStage.isSpriteMode()) {
      if (payload.mode === 'reset') petStage.resetCamera?.()
      else if (payload.mode === 'full' || payload.mode === 'portrait') petStage.autoFrameCamera?.(payload.mode)
    }
  }
}

// ═══════════════════════════════════════════
// 7. 入口 — 绑定事件、同步设置、启动应用
// ═══════════════════════════════════════════

// 监听主进程推送的设置变更，同步到渲染状态
const applyScaleSettings = ({ scale, scalePreview }) => {
  if (scale == null) return
  const nextScale = normalizePetScale(scale)
  if (scalePreview === true) {
    if (state.scale !== nextScale) {
      state.scale = nextScale
      state.scalePreview = true
      freezeActionForScalePreview()
    }
    return
  }
  if (scalePreview !== false && state.scalePreview && nextScale === state.committedScale) return
  state.committedScale = nextScale
  const wasPreview = state.scalePreview
  state.scalePreview = false
  if (nextScale !== state.scale) {
    state.scale = nextScale
    applyCurrentActionScale()
  }
  if (wasPreview && !state.spritePending && state.currentAnimation) scheduleFrameTick()
}

window.petAPI.onSettingsChanged((s) => {
  applyScaleSettings(s)
  if (s.walkSpeed != null) state.walkSpeed = s.walkSpeed
  if (s.walkDuration != null) state.walkDuration = s.walkDuration
  if (s.bubbleDuration != null) state.bubbleDuration = s.bubbleDuration
  if (s.customCursorScope === 'system' || s.customCursorScope === 'openpet') {
    state.customCursorScope = s.customCursorScope
  }
  if (s.customCursor) {
    state.customCursor = {
      enabled: Boolean(s.customCursor.enabled && s.customCursor.assetUrl),
      assetPath: s.customCursor.assetPath || '',
      assetUrl: s.customCursor.assetUrl || '',
      fileName: s.customCursor.fileName || '',
      width: Number(s.customCursor.width) || 0,
      height: Number(s.customCursor.height) || 0,
      hotspotX: Number(s.customCursor.hotspotX) || 0,
      hotspotY: Number(s.customCursor.hotspotY) || 0
    }
    refreshMouseStateFromLastPoint()
  }
  logPetEvent('pet.settings.applied', {
    scaleUpdated: s.scale != null,
    walkSpeedUpdated: s.walkSpeed != null,
    walkDurationUpdated: s.walkDuration != null,
    bubbleDurationUpdated: s.bubbleDuration != null,
    customCursorUpdated: Boolean(s.customCursor),
    customCursorScope: state.customCursorScope,
    customCursorEnabled: Boolean(state.customCursor.enabled),
    customCursorFileName: state.customCursor.fileName || ''
  }, { level: 'info', message: 'Pet renderer settings applied' })
})

window.petAPI.onPetSay((payload) => {
  forwardCompanionLipSync(payload)
  if (!payload?.text) return
  hideLegacyBubble()
  logPetEvent('pet.say.legacy-ignored', {
    source: payload.source || '',
    textChars: String(payload.text || '').length
  }, { message: 'Legacy inline pet speech ignored by renderer' })
})

window.petAPI.onPetSpeech?.(forwardCompanionLipSync)
window.petAPI.onCompanionSpeech?.(forwardCompanionLipSync)
window.petAPI.onSpeechRms?.(forwardCompanionLipSync)

window.petAPI.onPetAction((payload) => {
  const isNonSprite = Boolean(petStage && !petStage.isSpriteMode())
  if (payload?.source === 'desktop-gaze-tracker') {
    if (
      isNonSprite &&
      !state.drag &&
      !state.lastPointerPoint &&
      state.autonomousPosture !== 'sleeping' &&
      payload.lookAt &&
      typeof payload.lookAt === 'object' &&
      isFiniteScalar(payload.lookAt.x) &&
      isFiniteScalar(payload.lookAt.y)
    ) {
      petStage.setLookAt?.(Number(payload.lookAt.x), Number(payload.lookAt.y))
    }
    return
  }
  if (payload?.rms != null || payload?.level != null || payload?.audioLevel != null) {
    forwardCompanionLipSync(payload)
  }
  if (isNonSprite && payload?.speechTest === null) {
    petStage.clearVisemeTimeline?.()
    petStage.setLipSync?.(0, 0)
  } else if (isNonSprite && payload?.speechTest && typeof payload.speechTest === 'object') {
    const st = payload.speechTest
    if (typeof st.text === 'string' && st.text.trim()) {
      forwardCompanionLipSync({
        text: st.text.trim(),
        ...(isFiniteScalar(st.level) ? { level: Number(st.level) } : {}),
        ...(Number.isFinite(Number(st.durationMs)) ? { durationMs: Number(st.durationMs) } : {})
      })
    } else if (typeof st.vowel === 'string' && st.vowel) {
      const level = Number.isFinite(Number(st.level)) ? Math.max(0, Math.min(1, Number(st.level))) : 0.85
      const durationMs = Number.isFinite(Number(st.durationMs)) ? Math.max(120, Number(st.durationMs)) : 900
      petStage.setLipSync?.(level, durationMs, st.vowel)
    }
  }
  if (isNonSprite && payload && typeof payload === 'object') {
    if (payload.resetOverrides === true) {
      petStage.clearParameterOverrides?.()
    }
    if (payload.parameterOverrides && typeof payload.parameterOverrides === 'object' && !Array.isArray(payload.parameterOverrides)) {
      for (const [key, value] of Object.entries(payload.parameterOverrides)) {
        if (isFiniteScalar(value)) {
          petStage.setParameterOverride?.(key, Number(value))
        }
      }
    }
    if (payload.runtimeOptions && typeof payload.runtimeOptions === 'object' && !Array.isArray(payload.runtimeOptions)) {
      if (payload.runtimeOptions.soundEnabled !== undefined) {
        state.soundEnabled = Boolean(payload.runtimeOptions.soundEnabled)
        stageAudioBridge?.setMuted?.(!state.soundEnabled)
        if (!state.soundEnabled) stageAudioBridge?.stop?.()
      }
      petStage.setRuntimeOptions?.(payload.runtimeOptions)
    }
    if (payload.facing === -1 || payload.facing === 1) {
      petStage.setFacing?.(payload.facing)
    }
    if (payload.lookAt && typeof payload.lookAt === 'object' && isFiniteScalar(payload.lookAt.x) && isFiniteScalar(payload.lookAt.y)) {
      petStage.setLookAt?.(Number(payload.lookAt.x), Number(payload.lookAt.y))
    }
    if (payload.physicsImpulse && typeof payload.physicsImpulse === 'object' && isFiniteScalar(payload.physicsImpulse.x) && isFiniteScalar(payload.physicsImpulse.y)) {
      petStage.setPhysicsImpulse?.(Number(payload.physicsImpulse.x), Number(payload.physicsImpulse.y))
    }
    if (payload.clearOverlayAction === true) {
      petStage.clearOverlayAction?.()
    } else if (typeof payload.clearOverlayAction === 'string' && payload.clearOverlayAction.trim()) {
      petStage.clearOverlayAction?.(payload.clearOverlayAction.trim())
    }
    if (payload.overlayAction === null) {
      petStage.clearOverlayAction?.()
    } else if (payload.overlayAction && typeof payload.overlayAction === 'object' && !Array.isArray(payload.overlayAction) && typeof payload.overlayAction.actionId === 'string' && payload.overlayAction.actionId.trim()) {
      petStage.setOverlayAction?.(payload.overlayAction.actionId.trim(), payload.overlayAction)
    }
    if (payload.physicsTuning && typeof payload.physicsTuning === 'object' && !Array.isArray(payload.physicsTuning)) {
      if (payload.physicsTuning.reset === true) {
        petStage.resetPhysicsTuning?.()
      } else {
        petStage.setPhysicsTuning?.(payload.physicsTuning)
      }
    }
    if (payload.motionState && typeof payload.motionState === 'object' && !Array.isArray(payload.motionState)) {
      if (isFiniteScalar(payload.motionState.moodEnergy)) {
        state.moodEnergy = clampMoodEnergy(payload.motionState.moodEnergy)
      }
      petStage.setMotionState?.(payload.motionState)
    }
    if (payload.camera && typeof payload.camera === 'object' && !Array.isArray(payload.camera)) {
      if (payload.camera.reset === true) {
        petStage.resetCamera?.()
      } else if (payload.camera.autoFrame === 'full' || payload.camera.autoFrame === 'portrait') {
        petStage.autoFrameCamera?.(payload.camera.autoFrame)
      } else {
        petStage.setCamera?.(payload.camera)
      }
    }
    if (payload.posePart !== undefined && payload.posePart !== null) {
      petStage.setPosePart?.(payload.posePart)
    }
    if (payload.resetPartOpacities === true) {
      petStage.clearPartOpacityOverrides?.()
    }
    if (payload.partOpacityOverrides && typeof payload.partOpacityOverrides === 'object' && !Array.isArray(payload.partOpacityOverrides)) {
      for (const [key, value] of Object.entries(payload.partOpacityOverrides)) {
        if (isFiniteScalar(value)) {
          petStage.setPartOpacity?.(key, Number(value))
        }
      }
    }
    if (isFiniteScalar(payload.expressionIntensity)) {
      petStage.setExpressionIntensity?.(Number(payload.expressionIntensity))
    }
    if (isFiniteScalar(payload.soundVolume)) {
      const nextVol = Math.max(0, Math.min(1, Number(payload.soundVolume)))
      state.soundVolume = nextVol
      stageAudioBridge?.setVolume?.(nextVol)
      petStage.setSoundVolume?.(nextVol)
    }
    if (typeof payload.skin === 'string' && payload.skin.trim()) {
      petStage.setSkin?.(payload.skin.trim())
    }
    if (Array.isArray(payload.skins) && payload.skins.length > 0) {
      petStage.setSkins?.(payload.skins)
    }
    if (Array.isArray(payload.overlayExpressions)) {
      petStage.setOverlayExpressions?.(payload.overlayExpressions)
    }
    if (isFiniteScalar(payload.timeScale)) {
      const nextScale = Math.max(0.1, Math.min(4, Number(payload.timeScale)))
      state.timeScale = nextScale
      petStage.setTimeScale?.(nextScale)
    }
    if (typeof payload.paused === 'boolean') {
      state.paused = payload.paused
      petStage.setPaused?.(payload.paused)
    }
    if (isFiniteScalar(payload.seekMotionMs)) {
      const nextMs = Math.max(0, Math.min(600000, Number(payload.seekMotionMs)))
      petStage.seekMotion?.(nextMs)
    }
    if (payload.stageTint && typeof payload.stageTint === 'object' && !Array.isArray(payload.stageTint)) {
      if (payload.stageTint.reset === true) {
        petStage.resetStageTint?.()
      } else {
        petStage.setStageTint?.(payload.stageTint)
      }
    }
    if (typeof payload.hitAreaTest === 'string' && payload.hitAreaTest.trim()) {
      const hitResult = petStage.triggerHitArea?.(payload.hitAreaTest.trim(), { notify: true })
      if (hitResult?.hit) {
        handleStageHitAreaClick(null, hitResult)
      }
    }
  }
  if (payload?.actionId) {
    if (payload.expression && isNonSprite) {
      window.clearTimeout(state.expressionResetTimer)
      state.expressionResetTimer = 0
    }
    stopWalk()
    const nextOpts = { announce: false, expression: payload.expression }
    if (payload.priority !== undefined) nextOpts.priority = payload.priority
    if (payload.queueIfBusy !== undefined) nextOpts.queueIfBusy = payload.queueIfBusy
    setAction(payload.actionId, nextOpts)
  } else if (isNonSprite && typeof payload?.motionGroup === 'string' && payload.motionGroup.trim()) {
    const motionGroup = payload.motionGroup.trim()
    if (payload.expression) {
      window.clearTimeout(state.expressionResetTimer)
      state.expressionResetTimer = 0
    }
    stopWalk()
    const nextOpts = { motionGroup }
    if (payload.motionIndex !== undefined) nextOpts.motionIndex = payload.motionIndex
    if (payload.expression) nextOpts.expression = payload.expression
    if (payload.priority !== undefined) nextOpts.priority = payload.priority
    if (payload.queueIfBusy !== undefined) nextOpts.queueIfBusy = payload.queueIfBusy
    petStage.setAction(motionGroup, nextOpts)
  } else {
    if (isNonSprite) {
      if (payload?.motionState?.posture) state.autonomousPosture = ''
      scheduleIdleBehaviorTimers({ wake: !payload?.motionState?.posture })
    }
    if (payload?.expression && isNonSprite) {
      window.clearTimeout(state.expressionResetTimer)
      state.expressionResetTimer = 0
      petStage.setExpression?.(payload.expression)
    }
  }
})

window.petAPI.onAnimationsChanged((config) => {
  if (config?.actions) applyAnimationsConfig(config)
})

window.petAPI.onPetMenuCommand?.(runMenuCommand)

// DOM 事件绑定
pet.addEventListener('pointerdown', onPointerDown)
pet.addEventListener('pointermove', updateMousePassthroughFromPoint)
pet.addEventListener('pointermove', onPointerMove)
pet.addEventListener('pointerup', onPointerUp)
pet.addEventListener('pointercancel', cancelDrag)
pet.addEventListener('lostpointercapture', cancelDrag)
pet.addEventListener('pointerleave', clearPointerHoverState)
pet.addEventListener('dblclick', onPetDoubleClick)
pet.addEventListener('contextmenu', showContextMenu)
pet.addEventListener('wheel', (event) => {
  if (!(event?.ctrlKey || event?.altKey) || !petStage || petStage.isSpriteMode()) return
  const deltaY = Number(event.deltaY) || 0
  if (deltaY === 0) return
  event.preventDefault?.()
  const curZoomRaw = Number(petStage.getInspectorState?.()?.camera?.zoom)
  const curZoom = Number.isFinite(curZoomRaw) ? curZoomRaw : 1
  const nextZoom = Math.max(0.5, Math.min(2.5, Math.round((curZoom + (deltaY < 0 ? 0.1 : -0.1)) * 100) / 100))
  petStage.setCamera?.({ zoom: nextZoom })
}, { passive: false })
window.addEventListener('focus', () => {
  state.windowFocused = true
  state.cursorFocusRequested = false
  refreshMouseStateFromLastPoint()
  if (petStage && !petStage.isSpriteMode() && !state.drag && !state.walking && !state.idleCuriousTimer && !state.idleSleepTimer) {
    scheduleIdleBehaviorTimers({ wake: false })
  }
})
window.addEventListener('blur', () => {
  state.windowFocused = false
  clearIdleBehaviorTimers()
  const hadMoved = Boolean(state.drag?.lastMove)
  clearDrag()
  if (hadMoved && petStage && !petStage.isSpriteMode()) {
    petStage.setMotionState?.({ dragging: false, airborne: false, velocityX: 0, velocityY: 0, landingImpact: 0.25 })
  }
  clearPointerHoverState()
})  // 窗口失焦时清理 hover 态
window.addEventListener('resize', refreshMouseStateFromLastPoint)
const cleanupRendererResources = () => {
  clearIdleBehaviorTimers()
  stageAudioBridge?.dispose?.()
}
window.addEventListener('beforeunload', cleanupRendererResources)
window.addEventListener('unload', cleanupRendererResources)

/**
 * 启动流程：
 * 1. 从主进程获取动作配置
 * 2. 缓存动作表供菜单命令使用
 * 3. 播放待机动画
 * 4. 启动散步 tick 循环（40ms ≈ 25fps）
 */
const start = async () => {
  const config = await window.petAPI.getAnimations()
  applyAnimationsConfig(config)
  logPetEvent('pet.renderer.started', {
    actionsCount: Array.isArray(config?.actions) ? config.actions.length : 0,
    defaultAction: state.defaultAction,
    clickAction: state.clickAction
  }, { level: 'info', message: 'Pet renderer started' })

  if (!state.defaultAction) { say('没有找到动作图片'); return }
}

start()
