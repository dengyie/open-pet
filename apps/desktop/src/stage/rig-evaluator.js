(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory()
  } else {
    root.OpenPetRigEvaluator = factory()
  }
})(typeof globalThis !== 'undefined' ? globalThis : window, function () {
  const DEG_TO_RAD = Math.PI / 180
  const RAD_TO_DEG = 180 / Math.PI
  const clamp = (value, min, max) => (value < min ? min : value > max ? max : value)
  const lerp = (a, b, t) => a + (b - a) * t

  const createMat2D = (a = 1, b = 0, c = 0, d = 1, tx = 0, ty = 0) => [a, b, c, d, tx, ty]

  const composeLocalMatrix = (x, y, rotationDeg, scaleX, scaleY) => {
    const rad = rotationDeg * DEG_TO_RAD
    const cos = Math.cos(rad)
    const sin = Math.sin(rad)
    return [cos * scaleX, sin * scaleX, -sin * scaleY, cos * scaleY, x, y]
  }

  const mulMat2D = (p, c) => [
    p[0] * c[0] + p[2] * c[1],
    p[1] * c[0] + p[3] * c[1],
    p[0] * c[2] + p[2] * c[3],
    p[1] * c[2] + p[3] * c[3],
    p[0] * c[4] + p[2] * c[5] + p[4],
    p[1] * c[4] + p[3] * c[5] + p[5]
  ]

  const invertMat2D = (m) => {
    const det = m[0] * m[3] - m[1] * m[2]
    if (!Number.isFinite(det) || Math.abs(det) < 1e-8) return createMat2D()
    const inv = 1 / det
    return [
      m[3] * inv,
      -m[1] * inv,
      -m[2] * inv,
      m[0] * inv,
      (m[2] * m[5] - m[3] * m[4]) * inv,
      (m[1] * m[4] - m[0] * m[5]) * inv
    ]
  }

  const transformPoint = (m, x, y) => [
    m[0] * x + m[2] * y + m[4],
    m[1] * x + m[3] * y + m[5]
  ]

  const applyInterpolation = (t, mode = 'linear') => {
    if (mode === 'step') return t >= 1 ? 1 : 0
    if (mode === 'ease-in-out') {
      return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2
    }
    return t
  }

  const sampleScalarTrack = (keyframes, timeMs, field, fallback, defaultInterpolation = 'linear') => {
    if (!Array.isArray(keyframes) || keyframes.length === 0) return fallback
    if (timeMs <= keyframes[0].timeMs) return Number(keyframes[0][field] ?? fallback)
    const last = keyframes[keyframes.length - 1]
    if (timeMs >= last.timeMs) return Number(last[field] ?? fallback)
    for (let i = 0; i < keyframes.length - 1; i += 1) {
      const k0 = keyframes[i]
      const k1 = keyframes[i + 1]
      if (timeMs >= k0.timeMs && timeMs <= k1.timeMs) {
        const span = Math.max(1, k1.timeMs - k0.timeMs)
        const rawT = clamp((timeMs - k0.timeMs) / span, 0, 1)
        const t = applyInterpolation(rawT, k0.interpolation || defaultInterpolation)
        return lerp(Number(k0[field] ?? fallback), Number(k1[field] ?? fallback), t)
      }
    }
    return fallback
  }

  const sampleTranslateTrack = (keyframes, timeMs, defaultInterpolation = 'linear') => {
    if (!Array.isArray(keyframes) || keyframes.length === 0) return [0, 0]
    if (timeMs <= keyframes[0].timeMs) return [Number(keyframes[0].x || 0), Number(keyframes[0].y || 0)]
    const last = keyframes[keyframes.length - 1]
    if (timeMs >= last.timeMs) return [Number(last.x || 0), Number(last.y || 0)]
    for (let i = 0; i < keyframes.length - 1; i += 1) {
      const k0 = keyframes[i]
      const k1 = keyframes[i + 1]
      if (timeMs >= k0.timeMs && timeMs <= k1.timeMs) {
        const span = Math.max(1, k1.timeMs - k0.timeMs)
        const rawT = clamp((timeMs - k0.timeMs) / span, 0, 1)
        const t = applyInterpolation(rawT, k0.interpolation || defaultInterpolation)
        return [
          lerp(Number(k0.x || 0), Number(k1.x || 0), t),
          lerp(Number(k0.y || 0), Number(k1.y || 0), t)
        ]
      }
    }
    return [0, 0]
  }

  const solveTwoBoneIk = ({ rootX, rootY, len1, len2, targetX, targetY, bendDirection = 1 }) => {
    const l1 = Math.max(1, Number(len1) || 1)
    const l2 = Math.max(1, Number(len2) || 1)
    const dx = targetX - rootX
    const dy = targetY - rootY
    const rawDist = Math.hypot(dx, dy)
    const minDist = Math.abs(l1 - l2) + 0.001
    const maxDist = l1 + l2 - 0.001
    const dist = clamp(rawDist < 1e-5 ? minDist : rawDist, minDist, maxDist)
    const baseAngle = Math.atan2(dy, dx)
    const cosA1 = clamp((l1 * l1 + dist * dist - l2 * l2) / (2 * l1 * dist), -1, 1)
    const cosA2 = clamp((l1 * l1 + l2 * l2 - dist * dist) / (2 * l1 * l2), -1, 1)
    const bend = bendDirection === -1 ? -1 : 1
    const a1 = baseAngle + bend * Math.acos(cosA1)
    const jointWorldDeg = a1 * RAD_TO_DEG
    const endWorldDeg = (a1 - bend * (Math.PI - Math.acos(cosA2))) * RAD_TO_DEG
    return {
      parentWorldDeg: jointWorldDeg,
      childLocalDeg: endWorldDeg - jointWorldDeg,
      midX: rootX + Math.cos(a1) * l1,
      midY: rootY + Math.sin(a1) * l1
    }
  }

  const VOWEL_MOUTH_PRESETS = {
    a: { openScale: 1.0, form: 0.15 },
    i: { openScale: 0.55, form: 0.85 },
    u: { openScale: 0.65, form: -0.65 },
    e: { openScale: 0.78, form: 0.45 },
    o: { openScale: 0.9, form: -0.35 }
  }

  const MICRO_EXPRESSION_PRESETS = {
    happy: { ParamEyeLSmile: 0.85, ParamEyeRSmile: 0.85, ParamCheek: 0.6 },
    shy: { ParamEyeLSmile: 0.45, ParamEyeRSmile: 0.45, ParamCheek: 0.95 },
    love: { ParamEyeLSmile: 0.95, ParamEyeRSmile: 0.95, ParamCheek: 1.0 }
  }

  // Deterministic multi-phase blink schedule (~2.95s-5.05s intervals + occasional gentle double-blink)
  const BLINK_SCHEDULE_PHASES = [
    { durationMs: 3200, doubleBlink: false },
    { durationMs: 4400, doubleBlink: false },
    { durationMs: 3650, doubleBlink: true },
    { durationMs: 5050, doubleBlink: false },
    { durationMs: 2950, doubleBlink: false },
    { durationMs: 4150, doubleBlink: true },
    { durationMs: 4750, doubleBlink: false }
  ]
  const BLINK_SCHEDULE_TOTAL_MS = BLINK_SCHEDULE_PHASES.reduce((sum, p) => sum + p.durationMs, 0)

  const smoothstep01 = (t) => {
    const c = clamp(t, 0, 1)
    return c * c * (3 - 2 * c)
  }

  const evalBlinkPulse = (offsetMs, startMs, pulseDurationMs, minOpen = 0) => {
    if (offsetMs < startMs || offsetMs > startMs + pulseDurationMs) return 1
    const u = (offsetMs - startMs) / Math.max(1, pulseDurationMs)
    if (u <= 0.36) return lerp(1, minOpen, smoothstep01(u / 0.36))
    if (u <= 0.46) return minOpen
    return lerp(minOpen, 1, smoothstep01((u - 0.46) / 0.54))
  }

  const computeAutoBlink = (timeMs) => {
    const wrapped = ((timeMs % BLINK_SCHEDULE_TOTAL_MS) + BLINK_SCHEDULE_TOTAL_MS) % BLINK_SCHEDULE_TOTAL_MS
    let cursor = 0
    for (let i = 0; i < BLINK_SCHEDULE_PHASES.length; i += 1) {
      const phase = BLINK_SCHEDULE_PHASES[i]
      if (wrapped < cursor + phase.durationMs || i === BLINK_SCHEDULE_PHASES.length - 1) {
        const offset = wrapped - cursor
        if (!phase.doubleBlink) {
          return evalBlinkPulse(offset, phase.durationMs - 260, 260, 0)
        }
        const firstPulse = evalBlinkPulse(offset, phase.durationMs - 560, 240, 0)
        const secondPulse = evalBlinkPulse(offset, phase.durationMs - 230, 230, 0.08)
        return Math.min(firstPulse, secondPulse)
      }
      cursor += phase.durationMs
    }
    return 1
  }

  const interpolateWarpGrid = (g0, g1, t) => {
    if (!g0 && !g1) return null
    const ref = g1 || g0
    const cols = Math.max(1, Math.floor(Number(ref.cols) || 1))
    const rows = Math.max(1, Math.floor(Number(ref.rows) || 1))
    const expectedLen = (cols + 1) * (rows + 1) * 2
    const d0 = Array.isArray(g0?.deltas) ? g0.deltas : null
    const d1 = Array.isArray(g1?.deltas) ? g1.deltas : null
    const deltas = new Array(expectedLen)
    for (let i = 0; i < expectedLen; i += 1) {
      deltas[i] = lerp(Number(d0?.[i] || 0), Number(d1?.[i] || 0), t)
    }
    const b0 = g0?.bounds || ref.bounds
    const b1 = g1?.bounds || ref.bounds
    const bounds = b0 && b1
      ? {
          x: lerp(Number(b0.x) || 0, Number(b1.x) || 0, t),
          y: lerp(Number(b0.y) || 0, Number(b1.y) || 0, t),
          width: Math.max(1e-6, lerp(Number(b0.width) || 1, Number(b1.width) || 1, t)),
          height: Math.max(1e-6, lerp(Number(b0.height) || 1, Number(b1.height) || 1, t))
        }
      : null
    return { cols, rows, bounds, deltas }
  }

  const evaluateWarpGrid = (grid, vx, vy, part) => {
    if (!grid || !Array.isArray(grid.deltas) || grid.deltas.length < 8) return [0, 0]
    const cols = Math.max(1, Math.floor(Number(grid.cols) || 1))
    const rows = Math.max(1, Math.floor(Number(grid.rows) || 1))
    const bounds = grid.bounds || {
      x: part.x - part.pivotX * part.width,
      y: part.y - part.pivotY * part.height,
      width: part.width,
      height: part.height
    }
    const bx = Number(bounds.x) || 0
    const by = Number(bounds.y) || 0
    const bw = Math.max(1e-6, Number(bounds.width) || part.width || 1)
    const bh = Math.max(1e-6, Number(bounds.height) || part.height || 1)
    const gx = clamp((vx - bx) / bw, 0, 1) * cols
    const gy = clamp((vy - by) / bh, 0, 1) * rows
    const cx0 = Math.min(cols - 1, Math.max(0, Math.floor(gx)))
    const cy0 = Math.min(rows - 1, Math.max(0, Math.floor(gy)))
    const cx1 = cx0 + 1
    const cy1 = cy0 + 1
    const fx = gx - cx0
    const fy = gy - cy0
    const stride = cols + 1
    const deltas = grid.deltas
    const i00 = (cy0 * stride + cx0) * 2
    const i10 = (cy0 * stride + cx1) * 2
    const i01 = (cy1 * stride + cx0) * 2
    const i11 = (cy1 * stride + cx1) * 2
    const dx = lerp(lerp(Number(deltas[i00] || 0), Number(deltas[i10] || 0), fx), lerp(Number(deltas[i01] || 0), Number(deltas[i11] || 0), fx), fy)
    const dy = lerp(lerp(Number(deltas[i00 + 1] || 0), Number(deltas[i10 + 1] || 0), fx), lerp(Number(deltas[i01 + 1] || 0), Number(deltas[i11 + 1] || 0), fx), fy)
    return [dx, dy]
  }

  const interpolateDeformerPoint = (points, paramVal) => {
    if (!points.length) return { offsetX: 0, offsetY: 0, scaleX: 1, scaleY: 1, rotation: 0, vertexDeltas: null, warpGrid: null }
    if (paramVal <= points[0].value) return points[0]
    const last = points[points.length - 1]
    if (paramVal >= last.value) return last
    for (let i = 0; i < points.length - 1; i += 1) {
      const p0 = points[i]
      const p1 = points[i + 1]
      if (paramVal >= p0.value && paramVal <= p1.value) {
        const span = Math.max(1e-6, p1.value - p0.value)
        const t = (paramVal - p0.value) / span
        let vertexDeltas = null
        if (Array.isArray(p0.vertexDeltas) && Array.isArray(p1.vertexDeltas)) {
          vertexDeltas = p0.vertexDeltas.map((v0, idx) => lerp(v0, p1.vertexDeltas[idx] ?? 0, t))
        }
        const warpGrid = (p0.warpGrid || p1.warpGrid)
          ? interpolateWarpGrid(p0.warpGrid || null, p1.warpGrid || null, t)
          : null
        return {
          offsetX: lerp(p0.offsetX || 0, p1.offsetX || 0, t),
          offsetY: lerp(p0.offsetY || 0, p1.offsetY || 0, t),
          scaleX: lerp(p0.scaleX ?? 1, p1.scaleX ?? 1, t),
          scaleY: lerp(p0.scaleY ?? 1, p1.scaleY ?? 1, t),
          rotation: lerp(p0.rotation || 0, p1.rotation || 0, t),
          vertexDeltas,
          warpGrid
        }
      }
    }
    return points[0]
  }

  const pointInTriangle = (px, py, ax, ay, bx, by, cx, cy) => {
    const v0x = cx - ax
    const v0y = cy - ay
    const v1x = bx - ax
    const v1y = by - ay
    const v2x = px - ax
    const v2y = py - ay
    const dot00 = v0x * v0x + v0y * v0y
    const dot01 = v0x * v1x + v0y * v1y
    const dot02 = v0x * v2x + v0y * v2y
    const dot11 = v1x * v1x + v1y * v1y
    const dot12 = v1x * v2x + v1y * v2y
    const denom = dot00 * dot11 - dot01 * dot01
    if (Math.abs(denom) < 1e-8) return false
    const inv = 1 / denom
    const u = (dot11 * dot02 - dot01 * dot12) * inv
    const v = (dot00 * dot12 - dot01 * dot02) * inv
    return u >= 0 && v >= 0 && u + v <= 1
  }

  const createQuadMeshForPart = (part) => {
    const x = part.x - part.pivotX * part.width
    const y = part.y - part.pivotY * part.height
    const w = part.width
    const h = part.height
    return {
      vertices: [x, y, x + w, y, x + w, y + h, x, y + h],
      uvs: [0, 0, 1, 0, 1, 1, 0, 1],
      triangles: [0, 1, 2, 0, 2, 3],
      boneWeights: part.parentBoneId
        ? [[{ boneId: part.parentBoneId, weight: 1 }], [{ boneId: part.parentBoneId, weight: 1 }], [{ boneId: part.parentBoneId, weight: 1 }], [{ boneId: part.parentBoneId, weight: 1 }]]
        : null
    }
  }

  const createRigEvaluator = (rig) => {
    const bones = Array.isArray(rig.bones) ? rig.bones : []
    const boneById = new Map(bones.map((b) => [b.id, b]))
    const boneOrder = []
    const visited = new Set()
    const visitBone = (bone) => {
      if (visited.has(bone.id)) return
      if (bone.parentId && boneById.has(bone.parentId)) visitBone(boneById.get(bone.parentId))
      visited.add(bone.id)
      boneOrder.push(bone)
    }
    bones.forEach(visitBone)

    // Bind matrices for linear blend skinning (LBS)
    const bindWorld = new Map()
    const bindInvWorld = new Map()
    for (const bone of boneOrder) {
      const local = composeLocalMatrix(bone.x, bone.y, bone.rotation, bone.scaleX, bone.scaleY)
      const parentM = bone.parentId ? bindWorld.get(bone.parentId) : createMat2D()
      const world = mulMat2D(parentM, local)
      bindWorld.set(bone.id, world)
      bindInvWorld.set(bone.id, invertMat2D(world))
    }

    const paramById = new Map((rig.parameters || []).map((p) => [p.id, p]))
    const partCheekDeformer = new Map((rig.parts || []).map((part) => [
      part.id,
      Boolean(part.deformers?.some((def) => def.parameterId === 'ParamCheek'))
    ]))
    const partMeshes = (rig.parts || []).map((part) => ({
      part,
      mesh: part.mesh || createQuadMeshForPart(part)
    }))

    const createPhysicsChainState = (chain) => {
      const segCount = Math.max(1, Math.min(8, Math.floor(Number(chain.segments) || (Array.isArray(chain.boneIds) ? chain.boneIds.length : 1))))
      const segments = Array.from({ length: segCount }, () => ({ angle: 0, velocity: 0, swayX: 0 }))
      return { angle: 0, velocity: 0, swayX: 0, segments }
    }

    const physicsState = new Map((rig.physics || []).map((chain) => [
      chain.id,
      createPhysicsChainState(chain)
    ]))

    const reset = () => {
      for (const state of physicsState.values()) {
        state.angle = 0
        state.velocity = 0
        state.swayX = 0
        for (const seg of state.segments) {
          seg.angle = 0
          seg.velocity = 0
          seg.swayX = 0
        }
      }
    }

    const resolveClipTime = (anim, tMs) => {
      if (!anim) return 0
      const dur = Math.max(1, Number(anim.durationMs) || 1)
      return anim.loop ? ((tMs % dur) + dur) % dur : clamp(tMs, 0, dur)
    }

    const resolveMicroExprParam = (exprName, exprDef, paramId, baseVal) => {
      if (exprDef?.parameters && Object.hasOwn(exprDef.parameters, paramId)) {
        return Number(exprDef.parameters[paramId])
      }
      const preset = MICRO_EXPRESSION_PRESETS[String(exprName || '').toLowerCase()]
      if (preset && Object.hasOwn(preset, paramId)) {
        return preset[paramId]
      }
      return baseVal
    }

    let lastEval = null

    const step = ({
      timeMs = 0,
      dtMs = 16.67,
      actionId = '',
      previousActionId = '',
      previousTimeMs = 0,
      crossfadeAlpha = 1,
      expression = '',
      previousExpression = '',
      expressionBlendAlpha = 1,
      lookAtX = 0,
      lookAtY = 0,
      lipSync = 0,
      vowel = 'neutral',
      impulseX = 0,
      impulseY = 0,
      autoBlink = true,
      physicsEnabled = true,
      lookAtEnabled = true,
      lipSyncEnabled = true,
      parameterOverrides = {}
    } = {}) => {
      const safeTimeMs = Number.isFinite(timeMs) ? timeMs : 0
      const safeDt = clamp((Number.isFinite(dtMs) ? dtMs : 16.67) / 1000, 0.001, 0.033)
      const params = {}
      for (const p of rig.parameters || []) params[p.id] = p.default

      // Ambient breath
      if (Object.hasOwn(params, 'ParamBreath')) {
        params.ParamBreath = 0.5 + 0.5 * Math.sin((safeTimeMs / 1000) * 1.9)
      }

      // Gaze & mouth lip-sync (with optional vowel hint)
      if (lookAtEnabled !== false) {
        const lx = clamp(Number(lookAtX) || 0, -1, 1)
        const ly = clamp(Number(lookAtY) || 0, -1, 1)
        if (Object.hasOwn(params, 'ParamAngleX')) params.ParamAngleX += lx * 24
        if (Object.hasOwn(params, 'ParamAngleY')) params.ParamAngleY += ly * 18
        if (Object.hasOwn(params, 'ParamEyeBallX')) params.ParamEyeBallX = lx
        if (Object.hasOwn(params, 'ParamEyeBallY')) params.ParamEyeBallY = ly
      }

      const activeLipLevel = lipSyncEnabled !== false ? clamp(Number(lipSync) || 0, 0, 1) : 0
      if (lipSyncEnabled !== false) {
        const vowelKey = typeof vowel === 'string' ? vowel.toLowerCase() : 'neutral'
        const vowelPreset = VOWEL_MOUTH_PRESETS[vowelKey] || null
        if (Object.hasOwn(params, 'ParamMouthOpenY')) {
          params.ParamMouthOpenY = vowelPreset ? clamp(activeLipLevel * vowelPreset.openScale, 0, 1) : activeLipLevel
        }
        if (vowelPreset && activeLipLevel > 0 && Object.hasOwn(params, 'ParamMouthForm')) {
          params.ParamMouthForm = lerp(params.ParamMouthForm, vowelPreset.form, activeLipLevel)
        }
      }

      // Active animation clip (+ optional smooth crossfade from previous clip)
      const anim = rig.animations?.[actionId] || null
      const clipTime = resolveClipTime(anim, safeTimeMs)
      const fadeAlpha = clamp(Number(crossfadeAlpha) ?? 1, 0, 1)
      const prevAnim = (fadeAlpha < 1 && previousActionId && rig.animations?.[previousActionId]) || null
      const prevClipTime = resolveClipTime(prevAnim, Number.isFinite(previousTimeMs) ? previousTimeMs : 0)
      const animInterp = anim?.interpolation || 'linear'
      const prevAnimInterp = prevAnim?.interpolation || 'linear'
      const clipDrivenParams = new Set()

      if (prevAnim?.parameters || anim?.parameters) {
        const animatedParamIds = new Set([
          ...Object.keys(prevAnim?.parameters || {}),
          ...Object.keys(anim?.parameters || {})
        ])
        for (const paramId of animatedParamIds) {
          if (!Object.hasOwn(params, paramId)) continue
          clipDrivenParams.add(paramId)
          const baseVal = params[paramId]
          const nextVal = anim?.parameters?.[paramId]
            ? sampleScalarTrack(anim.parameters[paramId], clipTime, 'value', baseVal, animInterp)
            : baseVal
          if (prevAnim && fadeAlpha < 1) {
            const prevVal = prevAnim.parameters?.[paramId]
              ? sampleScalarTrack(prevAnim.parameters[paramId], prevClipTime, 'value', baseVal, prevAnimInterp)
              : baseVal
            params[paramId] = lerp(prevVal, nextVal, fadeAlpha)
          } else {
            params[paramId] = nextVal
          }
        }
      }

      // Expression layer overrides (with optional smooth crossfade)
      const exprDef = expression ? rig.expressions?.[expression] : null
      const exprAlpha = expressionBlendAlpha == null || !Number.isFinite(Number(expressionBlendAlpha))
        ? 1
        : clamp(Number(expressionBlendAlpha), 0, 1)
      const isExprCrossfade = Boolean(previousExpression) && previousExpression !== expression && exprAlpha < 1
      const prevExprDef = isExprCrossfade ? rig.expressions?.[previousExpression] : null
      const exprDrivenParams = new Set()
      const microKeys = ['ParamEyeLSmile', 'ParamEyeRSmile', 'ParamCheek']

      if (isExprCrossfade) {
        const exprParamIds = new Set([
          ...Object.keys(prevExprDef?.parameters || {}),
          ...Object.keys(exprDef?.parameters || {}),
          ...microKeys.filter((k) => Object.hasOwn(params, k))
        ])
        for (const paramId of exprParamIds) {
          const isExplicit = Boolean(
            (prevExprDef?.parameters && Object.hasOwn(prevExprDef.parameters, paramId)) ||
            (exprDef?.parameters && Object.hasOwn(exprDef.parameters, paramId))
          )
          if (isExplicit) exprDrivenParams.add(paramId)
          const baseVal = Number(params[paramId] ?? 0)
          const prevVal = resolveMicroExprParam(previousExpression, prevExprDef, paramId, baseVal)
          const nextVal = resolveMicroExprParam(expression, exprDef, paramId, baseVal)
          params[paramId] = lerp(prevVal, nextVal, exprAlpha)
        }
      } else {
        if (exprDef?.parameters) {
          for (const [paramId, val] of Object.entries(exprDef.parameters)) {
            exprDrivenParams.add(paramId)
            params[paramId] = Number(val)
          }
        }
        const microPreset = MICRO_EXPRESSION_PRESETS[String(expression || '').toLowerCase()]
        if (microPreset) {
          for (const paramId of microKeys) {
            if (Object.hasOwn(params, paramId) && !exprDrivenParams.has(paramId)) {
              params[paramId] = microPreset[paramId]
            }
          }
        }
      }

      // Naturalized auto-blink (suppressed when autoBlink === false or expression closes eyes <= 0.2)
      const exprClosesLeft = Boolean(
        exprDef?.parameters &&
        Object.hasOwn(exprDef.parameters, 'ParamEyeLOpen') &&
        Number(exprDef.parameters.ParamEyeLOpen) <= 0.2
      ) || (Object.hasOwn(params, 'ParamEyeLOpen') && Number(params.ParamEyeLOpen) <= 0.2)
      const exprClosesRight = Boolean(
        exprDef?.parameters &&
        Object.hasOwn(exprDef.parameters, 'ParamEyeROpen') &&
        Number(exprDef.parameters.ParamEyeROpen) <= 0.2
      ) || (Object.hasOwn(params, 'ParamEyeROpen') && Number(params.ParamEyeROpen) <= 0.2)

      if (autoBlink !== false) {
        const blink = computeAutoBlink(safeTimeMs)
        if (!exprClosesLeft && Object.hasOwn(params, 'ParamEyeLOpen')) {
          params.ParamEyeLOpen = clamp(Number(params.ParamEyeLOpen) * blink, 0, 1)
        }
        if (!exprClosesRight && Object.hasOwn(params, 'ParamEyeROpen')) {
          params.ParamEyeROpen = clamp(Number(params.ParamEyeROpen) * blink, 0, 1)
        }
      }

      // Explicit overrides
      const overrideKeys = new Set()
      for (const [paramId, val] of Object.entries(parameterOverrides || {})) {
        if (Number.isFinite(Number(val))) {
          params[paramId] = Number(val)
          overrideKeys.add(paramId)
        }
      }

      // 2.5D head-to-body follow-through when not explicitly driven by clip/expression/override
      if (
        Object.hasOwn(params, 'ParamBodyAngleX') &&
        !clipDrivenParams.has('ParamBodyAngleX') &&
        !exprDrivenParams.has('ParamBodyAngleX') &&
        !overrideKeys.has('ParamBodyAngleX')
      ) {
        const bodyXDef = paramById.get('ParamBodyAngleX')
        const minX = bodyXDef ? bodyXDef.min : -10
        const maxX = bodyXDef ? bodyXDef.max : 10
        params.ParamBodyAngleX = clamp((Number(params.ParamAngleX) || 0) * 0.25, minX, maxX)
      }
      if (
        Object.hasOwn(params, 'ParamBodyAngleZ') &&
        !clipDrivenParams.has('ParamBodyAngleZ') &&
        !exprDrivenParams.has('ParamBodyAngleZ') &&
        !overrideKeys.has('ParamBodyAngleZ')
      ) {
        const bodyZDef = paramById.get('ParamBodyAngleZ')
        const minZ = bodyZDef ? bodyZDef.min : -10
        const maxZ = bodyZDef ? bodyZDef.max : 10
        params.ParamBodyAngleZ = clamp((Number(params.ParamAngleZ) || 0) * 0.35, minZ, maxZ)
      }

      // Micro-expression coupling (eye smile squint & gentle mouth warmth)
      if (
        Object.hasOwn(params, 'ParamEyeLOpen') &&
        (Number(params.ParamEyeLSmile) || 0) > 0 &&
        !overrideKeys.has('ParamEyeLOpen') &&
        !(exprDef?.parameters && Object.hasOwn(exprDef.parameters, 'ParamEyeLOpen'))
      ) {
        const smileL = clamp(Number(params.ParamEyeLSmile) || 0, 0, 1)
        params.ParamEyeLOpen = clamp(Math.min(Number(params.ParamEyeLOpen), 1 - smileL * 0.28), 0, 1)
      }
      if (
        Object.hasOwn(params, 'ParamEyeROpen') &&
        (Number(params.ParamEyeRSmile) || 0) > 0 &&
        !overrideKeys.has('ParamEyeROpen') &&
        !(exprDef?.parameters && Object.hasOwn(exprDef.parameters, 'ParamEyeROpen'))
      ) {
        const smileR = clamp(Number(params.ParamEyeRSmile) || 0, 0, 1)
        params.ParamEyeROpen = clamp(Math.min(Number(params.ParamEyeROpen), 1 - smileR * 0.28), 0, 1)
      }
      if (
        Object.hasOwn(params, 'ParamMouthForm') &&
        !clipDrivenParams.has('ParamMouthForm') &&
        !exprDrivenParams.has('ParamMouthForm') &&
        !overrideKeys.has('ParamMouthForm') &&
        activeLipLevel === 0
      ) {
        const avgSmile = (
          clamp(Number(params.ParamEyeLSmile) || 0, 0, 1) +
          clamp(Number(params.ParamEyeRSmile) || 0, 0, 1)
        ) * 0.5
        if (avgSmile > 0) {
          params.ParamMouthForm = clamp((Number(params.ParamMouthForm) || 0) + avgSmile * 0.25, -1, 1)
        }
      }

      // Gentle chest breath coupling
      const breathOffset = Object.hasOwn(params, 'ParamBreath')
        ? clamp(Number(params.ParamBreath) || 0, 0, 1) - 0.5
        : 0
      if (
        breathOffset !== 0 &&
        Object.hasOwn(params, 'ParamBodyAngleY') &&
        !clipDrivenParams.has('ParamBodyAngleY') &&
        !exprDrivenParams.has('ParamBodyAngleY') &&
        !overrideKeys.has('ParamBodyAngleY')
      ) {
        const bodyYDef = paramById.get('ParamBodyAngleY')
        const minY = bodyYDef ? bodyYDef.min : -10
        const maxY = bodyYDef ? bodyYDef.max : 10
        params.ParamBodyAngleY = clamp((Number(params.ParamBodyAngleY) || 0) + breathOffset * 1.5, minY, maxY)
      }

      // Multi-segment spring-damper physics chains
      const resolvedPhysics = {}
      const boneExtraRotation = new Map()
      if (physicsEnabled === false) {
        reset()
        for (const chain of rig.physics || []) {
          const st = physicsState.get(chain.id)
          resolvedPhysics[chain.id] = {
            angle: 0,
            swayX: 0,
            ...(st.segments.length > 1
              ? { segments: st.segments.map(() => ({ angle: 0, swayX: 0 })) }
              : {})
          }
        }
      } else {
        for (const chain of rig.physics || []) {
          const st = physicsState.get(chain.id)
          const maxDeg = Math.max(1, Number(chain.maxAngleDeg) || 25)
          const stiffness = Math.max(1, Number(chain.stiffness) || 22)
          const damping = clamp(Number(chain.damping) || 0.35, 0.05, 1)
          const gravity = Number.isFinite(Number(chain.gravity)) ? Number(chain.gravity) : 1
          const windScale = Number.isFinite(Number(chain.windScale)) ? Number(chain.windScale) : 0
          let rootTargetInput = 0
          for (const inp of chain.inputParams || []) {
            rootTargetInput += (Number(params[inp.id]) || 0) * (Number(inp.weight) || 0)
          }
          rootTargetInput += clamp(Number(impulseX) || 0, -30, 30) * 0.45
          if (windScale !== 0) {
            rootTargetInput += windScale * Math.sin(safeTimeMs * 0.0023) * 4
          }

          let angleSum = 0
          for (let sIdx = 0; sIdx < st.segments.length; sIdx += 1) {
            const seg = st.segments[sIdx]
            const segTarget = sIdx === 0
              ? rootTargetInput
              : st.segments[sIdx - 1].angle * 0.85 + st.segments[sIdx - 1].velocity * 0.02
            const segStiffness = stiffness * (1 + sIdx * 0.15) * Math.max(0.25, Math.abs(gravity))
            const accel = -segStiffness * (seg.angle - segTarget) - damping * 14 * seg.velocity + (Number(impulseY) || 0) * 0.1
            seg.velocity = clamp(seg.velocity + accel * safeDt, -720, 720)
            seg.angle = clamp(seg.angle + seg.velocity * safeDt, -maxDeg, maxDeg)
            if (!Number.isFinite(seg.angle) || !Number.isFinite(seg.velocity)) {
              seg.angle = 0
              seg.velocity = 0
            }
            seg.swayX = Math.sin(seg.angle * DEG_TO_RAD) * 28
            angleSum += seg.angle
            if (Array.isArray(chain.boneIds) && chain.boneIds[sIdx]) {
              const bid = chain.boneIds[sIdx]
              boneExtraRotation.set(bid, (boneExtraRotation.get(bid) || 0) + seg.angle)
            }
          }

          st.angle = clamp(angleSum / st.segments.length, -maxDeg, maxDeg)
          st.velocity = st.segments[0].velocity
          st.swayX = Math.sin(st.angle * DEG_TO_RAD) * 28
          resolvedPhysics[chain.id] = {
            angle: st.angle,
            swayX: st.swayX,
            ...(st.segments.length > 1
              ? { segments: st.segments.map((seg) => ({ angle: seg.angle, swayX: seg.swayX })) }
              : {})
          }
          if (chain.boneId && (!Array.isArray(chain.boneIds) || !chain.boneIds.includes(chain.boneId))) {
            boneExtraRotation.set(chain.boneId, (boneExtraRotation.get(chain.boneId) || 0) + st.angle)
          }
        }
      }

      // Pose bones local
      const boneLocalPose = new Map()
      for (const bone of boneOrder) {
        const track = anim?.bones?.[bone.id]
        const nextRot = track?.rotate ? sampleScalarTrack(track.rotate, clipTime, 'angle', 0, animInterp) : 0
        const [nextTx, nextTy] = track?.translate ? sampleTranslateTrack(track.translate, clipTime, animInterp) : [0, 0]
        const [nextSx, nextSy] = track?.scale ? sampleTranslateTrack(track.scale, clipTime, animInterp) : [1, 1]

        let rotTrack = nextRot
        let txOffset = nextTx
        let tyOffset = nextTy
        let sxMul = nextSx
        let syMul = nextSy

        if (prevAnim && fadeAlpha < 1) {
          const prevTrack = prevAnim.bones?.[bone.id]
          const prevRot = prevTrack?.rotate ? sampleScalarTrack(prevTrack.rotate, prevClipTime, 'angle', 0, prevAnimInterp) : 0
          const [prevTx, prevTy] = prevTrack?.translate ? sampleTranslateTrack(prevTrack.translate, prevClipTime, prevAnimInterp) : [0, 0]
          const [prevSx, prevSy] = prevTrack?.scale ? sampleTranslateTrack(prevTrack.scale, prevClipTime, prevAnimInterp) : [1, 1]
          rotTrack = lerp(prevRot, nextRot, fadeAlpha)
          txOffset = lerp(prevTx, nextTx, fadeAlpha)
          tyOffset = lerp(prevTy, nextTy, fadeAlpha)
          sxMul = lerp(prevSx, nextSx, fadeAlpha)
          syMul = lerp(prevSy, nextSy, fadeAlpha)
        }

        const rotOffset = rotTrack + (boneExtraRotation.get(bone.id) || 0)
        if (
          rig.rigType === 'live2d-open' &&
          bone.id === 'torso' &&
          breathOffset !== 0 &&
          !track?.translate &&
          !track?.scale &&
          !(prevAnim && fadeAlpha < 1 && (prevAnim.bones?.[bone.id]?.translate || prevAnim.bones?.[bone.id]?.scale))
        ) {
          tyOffset -= breathOffset * 1.8
          syMul *= 1 + breathOffset * 0.015
        }
        boneLocalPose.set(bone.id, {
          x: bone.x + txOffset,
          y: bone.y + tyOffset,
          rotation: bone.rotation + rotOffset,
          scaleX: bone.scaleX * sxMul,
          scaleY: bone.scaleY * syMul
        })
      }

      // Forward Kinematics
      const worldMatrices = new Map()
      const rebuildFk = () => {
        for (const bone of boneOrder) {
          const pose = boneLocalPose.get(bone.id)
          const local = composeLocalMatrix(pose.x, pose.y, pose.rotation, pose.scaleX, pose.scaleY)
          const parentM = bone.parentId ? worldMatrices.get(bone.parentId) : createMat2D()
          worldMatrices.set(bone.id, mulMat2D(parentM, local))
        }
      }
      rebuildFk()

      // 2-bone IK pass
      for (const ik of rig.ikConstraints || []) {
        if (ik.mix <= 0) continue
        const [b1Id, b2Id] = ik.bones
        const b1 = boneById.get(b1Id)
        const b2 = boneById.get(b2Id)
        const m1 = worldMatrices.get(b1Id)
        const mParent = b1.parentId ? worldMatrices.get(b1.parentId) : createMat2D()
        let tx = ik.targetX
        let ty = ik.targetY
        if (ik.targetBoneId && worldMatrices.has(ik.targetBoneId)) {
          const tm = worldMatrices.get(ik.targetBoneId)
          tx = tm[4]
          ty = tm[5]
        }
        const solved = solveTwoBoneIk({
          rootX: m1[4],
          rootY: m1[5],
          len1: b1.length || 40,
          len2: b2.length || 40,
          targetX: tx,
          targetY: ty,
          bendDirection: ik.bendDirection
        })
        const parentWorldDeg = Math.atan2(mParent[1], mParent[0]) * RAD_TO_DEG
        const pose1 = boneLocalPose.get(b1Id)
        const pose2 = boneLocalPose.get(b2Id)
        pose1.rotation = lerp(pose1.rotation, solved.parentWorldDeg - parentWorldDeg, ik.mix)
        pose2.rotation = lerp(pose2.rotation, solved.childLocalDeg, ik.mix)
        rebuildFk()
      }

      const bonesWorld = {}
      for (const bone of boneOrder) {
        const m = worldMatrices.get(bone.id)
        bonesWorld[bone.id] = { x: m[4], y: m[5], matrix: m }
      }

      // Evaluate parts & build sorted drawList
      let minX = Infinity
      let minY = Infinity
      let maxX = -Infinity
      let maxY = -Infinity
      const drawList = []

      for (const { part, mesh } of partMeshes) {
        let opacity = exprDef?.partOpacity?.[part.id] ?? part.opacity
        if (isExprCrossfade) {
          const prevOpacity = prevExprDef?.partOpacity && Object.hasOwn(prevExprDef.partOpacity, part.id)
            ? Number(prevExprDef.partOpacity[part.id])
            : part.opacity
          const nextOpacity = exprDef?.partOpacity && Object.hasOwn(exprDef.partOpacity, part.id)
            ? Number(exprDef.partOpacity[part.id])
            : part.opacity
          opacity = clamp(lerp(prevOpacity, nextOpacity, exprAlpha), 0, 1)
        }
        if (partCheekDeformer.get(part.id) && (Number(params.ParamCheek) || 0) > 0) {
          opacity = clamp(Math.max(opacity, clamp(Number(params.ParamCheek) || 0, 0, 1)), 0, 1)
        }
        if (!part.visible || opacity <= 0) continue

        let dOffX = 0
        let dOffY = 0
        let dScaleX = 1
        let dScaleY = 1
        let dRot = 0
        const vertCount = mesh.vertices.length / 2
        const accumDeltas = new Float32Array(mesh.vertices.length)

        for (const def of part.deformers || []) {
          const val = params[def.parameterId] ?? 0
          const sampled = interpolateDeformerPoint(def.points, val)
          dOffX += sampled.offsetX || 0
          dOffY += sampled.offsetY || 0
          dScaleX *= sampled.scaleX ?? 1
          dScaleY *= sampled.scaleY ?? 1
          dRot += sampled.rotation || 0
          if (sampled.vertexDeltas) {
            for (let k = 0; k < accumDeltas.length; k += 1) {
              accumDeltas[k] += sampled.vertexDeltas[k] || 0
            }
          }
          if (sampled.warpGrid) {
            for (let vi = 0; vi < vertCount; vi += 1) {
              const [gdx, gdy] = evaluateWarpGrid(sampled.warpGrid, mesh.vertices[vi * 2], mesh.vertices[vi * 2 + 1], part)
              accumDeltas[vi * 2] += gdx
              accumDeltas[vi * 2 + 1] += gdy
            }
          }
        }

        // Physics sway tied directly to partId when no bone handles it
        const partTop = part.y - part.pivotY * part.height
        const partH = Math.max(1, Number(part.height) || 1)
        if (physicsEnabled !== false) {
          for (const chain of rig.physics || []) {
            if (chain.partId === part.id) {
              const pState = resolvedPhysics[chain.id]
              if (Array.isArray(pState.segments) && pState.segments.length > 1) {
                const segs = pState.segments
                dRot += pState.angle * 0.25
                for (let vi = 0; vi < vertCount; vi += 1) {
                  const ratio = clamp((mesh.vertices[vi * 2 + 1] - partTop) / partH, 0, 1)
                  const sf = ratio * (segs.length - 1)
                  const s0 = Math.min(segs.length - 1, Math.floor(sf))
                  const s1 = Math.min(segs.length - 1, s0 + 1)
                  const segSway = lerp(segs[s0].swayX, segs[s1].swayX, sf - s0)
                  accumDeltas[vi * 2] += segSway * ratio
                }
              } else {
                dOffX += pState.swayX
                dRot += pState.angle * 0.45
              }
            }
          }
        }

        const defMat = composeLocalMatrix(dOffX, dOffY, dRot, dScaleX, dScaleY)
        const outVertices = new Float32Array(mesh.vertices.length)

        for (let vi = 0; vi < vertCount; vi += 1) {
          const lx = mesh.vertices[vi * 2] + accumDeltas[vi * 2]
          const ly = mesh.vertices[vi * 2 + 1] + accumDeltas[vi * 2 + 1]
          const [dx, dy] = transformPoint(defMat, lx - part.x, ly - part.y)
          const bx = dx + part.x
          const by = dy + part.y

          const weights = mesh.boneWeights?.[vi]
          let wx = bx
          let wy = by
          if (weights && weights.length > 0) {
            wx = 0
            wy = 0
            let wSum = 0
            for (const bw of weights) {
              const worldM = worldMatrices.get(bw.boneId)
              const invM = bindInvWorld.get(bw.boneId)
              if (!worldM || !invM) continue
              const [blx, bly] = transformPoint(invM, bx, by)
              const [twx, twy] = transformPoint(worldM, blx, bly)
              wx += twx * bw.weight
              wy += twy * bw.weight
              wSum += bw.weight
            }
            if (wSum > 1e-6) {
              wx /= wSum
              wy /= wSum
            } else {
              wx = bx
              wy = by
            }
          }
          outVertices[vi * 2] = wx
          outVertices[vi * 2 + 1] = wy
          if (wx < minX) minX = wx
          if (wy < minY) minY = wy
          if (wx > maxX) maxX = wx
          if (wy > maxY) maxY = wy
        }

        drawList.push({
          id: part.id,
          image: part.image,
          zIndex: part.zIndex,
          opacity,
          blendMode: part.blendMode || 'normal',
          clippingMask: Array.isArray(part.clippingMask) ? [...part.clippingMask] : [],
          vertices: outVertices,
          uvs: mesh.uvs,
          triangles: mesh.triangles
        })
      }

      drawList.sort((a, b) => a.zIndex - b.zIndex)

      const hitAreasWorld = (rig.hitAreas || []).map((area) => {
        if (area.boneId && bonesWorld[area.boneId]) {
          const m = bonesWorld[area.boneId].matrix
          const inv = bindInvWorld.get(area.boneId)
          const [p0x, p0y] = transformPoint(mulMat2D(m, inv), area.x, area.y)
          return { ...area, x: p0x, y: p0y }
        }
        return { ...area }
      })

      lastEval = {
        canvas: rig.canvas,
        parameters: params,
        bonesWorld,
        physicsState: resolvedPhysics,
        drawList,
        hitAreasWorld,
        bounds: Number.isFinite(minX)
          ? { left: minX, top: minY, right: maxX, bottom: maxY }
          : { left: 0, top: 0, right: rig.canvas.width, bottom: rig.canvas.height }
      }
      return lastEval
    }

    const hitTest = (x, y) => {
      if (!lastEval) return { hit: false, areaId: '', partId: '' }
      for (let i = lastEval.drawList.length - 1; i >= 0; i -= 1) {
        const item = lastEval.drawList[i]
        const verts = item.vertices
        const tris = item.triangles
        for (let t = 0; t < tris.length; t += 3) {
          const i0 = tris[t] * 2
          const i1 = tris[t + 1] * 2
          const i2 = tris[t + 2] * 2
          if (pointInTriangle(x, y, verts[i0], verts[i0 + 1], verts[i1], verts[i1 + 1], verts[i2], verts[i2 + 1])) {
            const matchedArea = lastEval.hitAreasWorld.find((a) => (
              (!Array.isArray(a.partIds) || a.partIds.length === 0 || a.partIds.includes(item.id)) &&
              x >= a.x && x <= a.x + a.width && y >= a.y && y <= a.y + a.height
            )) || lastEval.hitAreasWorld.find((a) => x >= a.x && x <= a.x + a.width && y >= a.y && y <= a.y + a.height)
            return {
              hit: true,
              areaId: matchedArea?.id || '',
              partId: item.id,
              ...(matchedArea?.reaction ? { reaction: matchedArea.reaction } : {})
            }
          }
        }
      }
      return { hit: false, areaId: '', partId: '' }
    }

    return { reset, step, hitTest }
  }

  return {
    createRigEvaluator,
    solveTwoBoneIk
  }
})
