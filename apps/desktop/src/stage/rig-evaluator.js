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

  const composeLocalMatrix = (x, y, rotationDeg, scaleX, scaleY, shearXDeg = 0, shearYDeg = 0) => {
    const rx = (rotationDeg + shearXDeg) * DEG_TO_RAD
    const ry = (rotationDeg + shearYDeg) * DEG_TO_RAD
    return [
      Math.cos(rx) * scaleX,
      Math.sin(rx) * scaleX,
      -Math.sin(ry) * scaleY,
      Math.cos(ry) * scaleY,
      x,
      y
    ]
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

  const evalUnitBezier = (c1, c2, s) => {
    const inv = 1 - s
    return 3 * inv * inv * s * c1 + 3 * inv * s * s * c2 + s * s * s
  }

  const evalUnitBezierDeriv = (c1, c2, s) => {
    const inv = 1 - s
    return 3 * inv * inv * c1 + 6 * inv * s * (c2 - c1) + 3 * s * s * (1 - c2)
  }

  const solveUnitCubicBezier = (cx1, cy1, cx2, cy2, x) => {
    const tx = Number(x)
    if (!Number.isFinite(tx) || tx <= 0) return 0
    if (tx >= 1) return 1
    const c1x = clamp(Number.isFinite(Number(cx1)) ? Number(cx1) : 0, 0, 1)
    const c2x = clamp(Number.isFinite(Number(cx2)) ? Number(cx2) : 1, 0, 1)
    if (Math.abs(c1x - 1 / 3) <= 1e-5 && Math.abs(c2x - 2 / 3) <= 1e-5) {
      return tx
    }
    let lo = 0
    let hi = 1
    let s = tx
    for (let iter = 0; iter < 12; iter += 1) {
      const bx = evalUnitBezier(c1x, c2x, s)
      const err = bx - tx
      if (Math.abs(err) <= 1e-6) break
      if (err < 0) lo = Math.max(lo, s)
      else hi = Math.min(hi, s)
      const dbx = evalUnitBezierDeriv(c1x, c2x, s)
      let nextS = Number.isFinite(dbx) && Math.abs(dbx) > 1e-7 ? s - err / dbx : NaN
      if (!Number.isFinite(nextS) || nextS <= lo || nextS >= hi) {
        nextS = 0.5 * (lo + hi)
      }
      s = clamp(nextS, 0, 1)
    }
    return clamp(s, 0, 1)
  }

  const applyInterpolation = (t, mode = 'linear', curveHandles = null, spanSec = 0, k0TimeSec = 0, y0 = 0, y1 = 1, curveAbsolute = false) => {
    const u = clamp(Number(t) || 0, 0, 1)
    if (mode === 'step') return u >= 1 ? 1 : 0
    if (Array.isArray(curveHandles) && curveHandles.length >= 4) {
      const rawCx1 = Number(curveHandles[0])
      const rawCy1 = Number(curveHandles[1])
      const rawCx2 = Number(curveHandles[2])
      const rawCy2 = Number(curveHandles[3])
      if ([rawCx1, rawCy1, rawCx2, rawCy2].every(Number.isFinite)) {
        const isSpine4Abs = spanSec > 1e-8 && (
          Boolean(curveAbsolute) ||
          rawCx1 < 0 || rawCx1 > 1 || rawCx2 < 0 || rawCx2 > 1 ||
          rawCy1 < -1.5 || rawCy1 > 2.5 || rawCy2 < -1.5 || rawCy2 > 2.5
        )
        let cx1 = rawCx1
        let cy1 = rawCy1
        let cx2 = rawCx2
        let cy2 = rawCy2
        if (isSpine4Abs) {
          cx1 = clamp((rawCx1 - k0TimeSec) / spanSec, 0, 1)
          cx2 = clamp((rawCx2 - k0TimeSec) / spanSec, 0, 1)
          const dy = y1 - y0
          if (Math.abs(dy) > 1e-8) {
            cy1 = (rawCy1 - y0) / dy
            cy2 = (rawCy2 - y0) / dy
          } else {
            cy1 = 0
            cy2 = 0
          }
        } else {
          cx1 = clamp(rawCx1, 0, 1)
          cx2 = clamp(rawCx2, 0, 1)
        }
        const s = solveUnitCubicBezier(cx1, cy1, cx2, cy2, u)
        const inv = 1 - s
        return 3 * inv * inv * s * cy1 + 3 * inv * s * s * cy2 + s * s * s
      }
    }
    if (mode === 'ease-in') return u * u * u
    if (mode === 'ease-out') return 1 - Math.pow(1 - u, 3)
    if (mode === 'ease-in-out') {
      return u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2
    }
    return u
  }

  const evalKeyframeSegment = (k0TimeMs, k1TimeMs, y0, y1, timeMs, mode, handles, curveAbsolute = false) => {
    const spanMs = k1TimeMs - k0TimeMs
    if (spanMs <= 1e-6) return y1
    const rawT = clamp((timeMs - k0TimeMs) / spanMs, 0, 1)
    if (mode === 'step') return rawT >= 1 ? y1 : y0
    const spanSec = spanMs / 1000
    const k0TimeSec = k0TimeMs / 1000
    if (Array.isArray(handles) && handles.length >= 4) {
      const rawCx1 = Number(handles[0])
      const rawCy1 = Number(handles[1])
      const rawCx2 = Number(handles[2])
      const rawCy2 = Number(handles[3])
      if (
        [rawCx1, rawCy1, rawCx2, rawCy2].every(Number.isFinite) &&
        spanSec > 1e-8 &&
        (
          Boolean(curveAbsolute) ||
          rawCx1 < 0 || rawCx1 > 1 || rawCx2 < 0 || rawCx2 > 1 ||
          rawCy1 < -1.5 || rawCy1 > 2.5 || rawCy2 < -1.5 || rawCy2 > 2.5
        )
      ) {
        const nx1 = clamp((rawCx1 - k0TimeSec) / spanSec, 0, 1)
        const nx2 = clamp((rawCx2 - k0TimeSec) / spanSec, 0, 1)
        const s = solveUnitCubicBezier(nx1, 0, nx2, 1, rawT)
        const inv = 1 - s
        return inv * inv * inv * y0 + 3 * inv * inv * s * rawCy1 + 3 * inv * s * s * rawCy2 + s * s * s * y1
      }
    }
    const t = applyInterpolation(rawT, mode, handles, spanSec, k0TimeSec, y0, y1, curveAbsolute)
    return lerp(y0, y1, t)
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
        return evalKeyframeSegment(
          k0.timeMs,
          k1.timeMs,
          Number(k0[field] ?? fallback),
          Number(k1[field] ?? fallback),
          timeMs,
          k0.interpolation || defaultInterpolation,
          k0.curveHandles || null,
          Boolean(k0.curveAbsolute)
        )
      }
    }
    return fallback
  }

  const sampleTranslateTrack = (keyframes, timeMs, defaultInterpolation = 'linear', fallbackX = 0, fallbackY = 0) => {
    if (!Array.isArray(keyframes) || keyframes.length === 0) return [fallbackX, fallbackY]
    if (timeMs <= keyframes[0].timeMs) return [Number(keyframes[0].x ?? fallbackX), Number(keyframes[0].y ?? fallbackY)]
    const last = keyframes[keyframes.length - 1]
    if (timeMs >= last.timeMs) return [Number(last.x ?? fallbackX), Number(last.y ?? fallbackY)]
    for (let i = 0; i < keyframes.length - 1; i += 1) {
      const k0 = keyframes[i]
      const k1 = keyframes[i + 1]
      if (timeMs >= k0.timeMs && timeMs <= k1.timeMs) {
        const mode = k0.interpolation || defaultInterpolation
        const handles = Array.isArray(k0.curveHandles) ? k0.curveHandles : null
        const handlesX = handles && handles.length >= 4 ? handles.slice(0, 4) : null
        const handlesY = handles && handles.length >= 8 ? handles.slice(4, 8) : handlesX
        const isAbs = Boolean(k0.curveAbsolute)
        return [
          evalKeyframeSegment(k0.timeMs, k1.timeMs, Number(k0.x ?? fallbackX), Number(k1.x ?? fallbackX), timeMs, mode, handlesX, isAbs),
          evalKeyframeSegment(k0.timeMs, k1.timeMs, Number(k0.y ?? fallbackY), Number(k1.y ?? fallbackY), timeMs, mode, handlesY, isAbs)
        ]
      }
    }
    return [fallbackX, fallbackY]
  }

  const solveTwoBoneIk = ({
    rootX,
    rootY,
    len1,
    len2,
    targetX,
    targetY,
    bendDirection = 1,
    compress = false,
    stretch = false,
    uniform = false,
    softness = 0
  }) => {
    const l1 = Math.max(1, Number(len1) || 1)
    const l2 = Math.max(1, Number(len2) || 1)
    const dx = targetX - rootX
    const dy = targetY - rootY
    const rawDist = Math.hypot(dx, dy)
    const minDist = Math.abs(l1 - l2) + 0.001
    const rawMax = l1 + l2
    const maxDist = rawMax - 0.001
    let effL1 = l1
    let effL2 = l2
    let scaleX1 = 1
    let scaleY1 = 1
    let scaleX2 = 1
    let scaleY2 = 1
    let dist = rawDist < 1e-5 ? minDist : rawDist

    if (stretch && rawDist > rawMax && rawMax > 1e-4) {
      const s = rawDist / rawMax
      effL1 = l1 * s
      effL2 = l2 * s
      scaleX1 = s
      scaleX2 = s
      if (uniform) {
        scaleY1 = s
        scaleY2 = s
      }
      dist = effL1 + effL2 - 0.001
    } else if (compress && rawDist < minDist && rawDist > 1e-4) {
      const s = Math.max(0.05, rawDist / Math.max(1e-4, Math.abs(l1 - l2) || rawMax))
      effL1 = Math.max(0.5, l1 * s)
      scaleX1 = s
      if (uniform) scaleY1 = s
      dist = clamp(rawDist, Math.abs(effL1 - effL2) + 0.001, effL1 + effL2 - 0.001)
    } else {
      const soft = Math.max(0, Number(softness) || 0)
      if (soft > 0 && rawDist > rawMax - soft && rawMax > soft) {
        const minSoft = rawMax - soft
        const dd = rawDist - minSoft
        dist = clamp(minSoft + soft * (1 - Math.exp(-dd / soft)), minDist, maxDist)
      } else {
        dist = clamp(dist, minDist, maxDist)
      }
    }

    const baseAngle = Math.atan2(dy, dx)
    const cosA1 = clamp((effL1 * effL1 + dist * dist - effL2 * effL2) / (2 * effL1 * dist), -1, 1)
    const cosA2 = clamp((effL1 * effL1 + effL2 * effL2 - dist * dist) / (2 * effL1 * effL2), -1, 1)
    const bend = bendDirection === -1 ? -1 : 1
    const a1 = baseAngle + bend * Math.acos(cosA1)
    const jointWorldDeg = a1 * RAD_TO_DEG
    const endWorldDeg = (a1 - bend * (Math.PI - Math.acos(cosA2))) * RAD_TO_DEG
    return {
      parentWorldDeg: jointWorldDeg,
      childLocalDeg: endWorldDeg - jointWorldDeg,
      midX: rootX + Math.cos(a1) * effL1,
      midY: rootY + Math.sin(a1) * effL1,
      scaleX1,
      scaleY1,
      scaleX2,
      scaleY2
    }
  }

  const solveOneBoneIk = ({ boneMatrix, parentMatrix, boneLength = 0, targetX, targetY, compress = false, stretch = false, uniform = false }) => {
    const bx = boneMatrix[4]
    const by = boneMatrix[5]
    const dx = targetX - bx
    const dy = targetY - by
    const dist = Math.hypot(dx, dy)
    if (dist < 1e-3) return { deltaLocalDeg: 0, scaleXMul: 1, scaleYMul: 1 }
    const targetDeg = Math.atan2(dy, dx) * RAD_TO_DEG
    const curDeg = Math.atan2(boneMatrix[1], boneMatrix[0]) * RAD_TO_DEG
    const dWorldDeg = ((((targetDeg - curDeg) % 360) + 540) % 360) - 180
    const detParent = parentMatrix ? (parentMatrix[0] * parentMatrix[3] - parentMatrix[1] * parentMatrix[2]) : 1
    const deltaLocalDeg = detParent < 0 ? -dWorldDeg : dWorldDeg
    let scaleXMul = 1
    let scaleYMul = 1
    const len = Math.max(0, Number(boneLength) || 0)
    if (len > 1e-4) {
      const curSx = Math.max(1e-4, Math.hypot(boneMatrix[0], boneMatrix[1]))
      const effLen = len * curSx
      if (stretch && dist > effLen) {
        scaleXMul = clamp(dist / effLen, 1, 8)
        if (uniform) scaleYMul = scaleXMul
      } else if (compress && dist < effLen) {
        scaleXMul = clamp(dist / effLen, 0.05, 1)
        if (uniform) scaleYMul = scaleXMul
      }
    }
    return { deltaLocalDeg, scaleXMul, scaleYMul }
  }

  const sampleAnimTransformConstraint = (targetAnim, targetClipTimeMs, tc) => {
    const kfs = targetAnim?.transform && Object.hasOwn(targetAnim.transform, tc.id) ? targetAnim.transform[tc.id] : null
    if (!Array.isArray(kfs) || kfs.length === 0) return null
    const kfTime = (kf) => Number(kf?.timeMs ?? (kf?.time != null ? Number(kf.time) * 1000 : 0))
    const pick = (kf) => {
      const tMix = Number.isFinite(Number(kf.translateMix)) ? clamp(Number(kf.translateMix), -2, 2) : (tc.translateMix ?? 1)
      const sMix = Number.isFinite(Number(kf.scaleMix)) ? clamp(Number(kf.scaleMix), -2, 2) : (tc.scaleMix ?? 1)
      return {
        rotateMix: Number.isFinite(Number(kf.rotateMix)) ? clamp(Number(kf.rotateMix), -2, 2) : (tc.rotateMix ?? 1),
        translateMix: tMix,
        translateMixY: Number.isFinite(Number(kf.translateMixY)) ? clamp(Number(kf.translateMixY), -2, 2) : (tc.translateMixY ?? tMix),
        scaleMix: sMix,
        scaleMixY: Number.isFinite(Number(kf.scaleMixY)) ? clamp(Number(kf.scaleMixY), -2, 2) : (tc.scaleMixY ?? sMix),
        shearMix: Number.isFinite(Number(kf.shearMix)) ? clamp(Number(kf.shearMix), -2, 2) : (tc.shearMix ?? 0)
      }
    }
    const sorted = kfs.slice().sort((a, b) => kfTime(a) - kfTime(b))
    if (targetClipTimeMs <= kfTime(sorted[0])) return pick(sorted[0])
    if (targetClipTimeMs >= kfTime(sorted[sorted.length - 1])) return pick(sorted[sorted.length - 1])
    for (let i = 0; i < sorted.length - 1; i += 1) {
      const a = sorted[i]
      const b = sorted[i + 1]
      const ta = kfTime(a)
      const tb = kfTime(b)
      if (targetClipTimeMs >= ta && targetClipTimeMs <= tb) {
        const pa = pick(a)
        const pb = pick(b)
        const mode = a.interpolation || 'linear'
        const handles = a.curveHandles || null
        const isAbs = Boolean(a.curveAbsolute)
        return {
          rotateMix: clamp(evalKeyframeSegment(ta, tb, pa.rotateMix, pb.rotateMix, targetClipTimeMs, mode, handles, isAbs), -2, 2),
          translateMix: clamp(evalKeyframeSegment(ta, tb, pa.translateMix, pb.translateMix, targetClipTimeMs, mode, handles, isAbs), -2, 2),
          translateMixY: clamp(evalKeyframeSegment(ta, tb, pa.translateMixY, pb.translateMixY, targetClipTimeMs, mode, handles, isAbs), -2, 2),
          scaleMix: clamp(evalKeyframeSegment(ta, tb, pa.scaleMix, pb.scaleMix, targetClipTimeMs, mode, handles, isAbs), -2, 2),
          scaleMixY: clamp(evalKeyframeSegment(ta, tb, pa.scaleMixY, pb.scaleMixY, targetClipTimeMs, mode, handles, isAbs), -2, 2),
          shearMix: clamp(evalKeyframeSegment(ta, tb, pa.shearMix, pb.shearMix, targetClipTimeMs, mode, handles, isAbs), -2, 2)
        }
      }
    }
    return null
  }

  const sampleAnimPathConstraint = (targetAnim, targetClipTimeMs, pc) => {
    const entry = targetAnim?.path && Object.hasOwn(targetAnim.path, pc.id) ? targetAnim.path[pc.id] : null
    if (!entry || typeof entry !== 'object') return null
    const kfTime = (kf) => Number(kf?.timeMs ?? (kf?.time != null ? Number(kf.time) * 1000 : 0))
    const sampleScalarProp = (arr, fallback) => {
      if (!Array.isArray(arr) || arr.length === 0) return fallback
      const sorted = arr.slice().sort((a, b) => kfTime(a) - kfTime(b))
      const valOf = (kf) => (Number.isFinite(Number(kf?.value)) ? Number(kf.value) : fallback)
      if (targetClipTimeMs <= kfTime(sorted[0])) return valOf(sorted[0])
      if (targetClipTimeMs >= kfTime(sorted[sorted.length - 1])) return valOf(sorted[sorted.length - 1])
      for (let i = 0; i < sorted.length - 1; i += 1) {
        const a = sorted[i]
        const b = sorted[i + 1]
        const ta = kfTime(a)
        const tb = kfTime(b)
        if (targetClipTimeMs >= ta && targetClipTimeMs <= tb) {
          return evalKeyframeSegment(ta, tb, valOf(a), valOf(b), targetClipTimeMs, a.interpolation || 'linear', a.curveHandles || null, Boolean(a.curveAbsolute))
        }
      }
      return fallback
    }
    const out = {
      position: sampleScalarProp(entry.position, Number(pc.position) || 0),
      spacing: sampleScalarProp(entry.spacing, Number(pc.spacing) || 0),
      rotateMix: Number(pc.rotateMix ?? 1),
      translateMix: Number(pc.translateMix ?? 1)
    }
    if (Array.isArray(entry.mix) && entry.mix.length > 0) {
      const sorted = entry.mix.slice().sort((a, b) => kfTime(a) - kfTime(b))
      const pickMix = (kf) => ({
        r: Number.isFinite(Number(kf.rotateMix)) ? clamp(Number(kf.rotateMix), 0, 1) : out.rotateMix,
        t: Number.isFinite(Number(kf.translateMix)) ? clamp(Number(kf.translateMix), 0, 1) : out.translateMix
      })
      if (targetClipTimeMs <= kfTime(sorted[0])) {
        const p = pickMix(sorted[0])
        out.rotateMix = p.r
        out.translateMix = p.t
      } else if (targetClipTimeMs >= kfTime(sorted[sorted.length - 1])) {
        const p = pickMix(sorted[sorted.length - 1])
        out.rotateMix = p.r
        out.translateMix = p.t
      } else {
        for (let i = 0; i < sorted.length - 1; i += 1) {
          const a = sorted[i]
          const b = sorted[i + 1]
          const ta = kfTime(a)
          const tb = kfTime(b)
          if (targetClipTimeMs >= ta && targetClipTimeMs <= tb) {
            const pa = pickMix(a)
            const pb = pickMix(b)
            out.rotateMix = evalKeyframeSegment(ta, tb, pa.r, pb.r, targetClipTimeMs, a.interpolation || 'linear', a.curveHandles || null, Boolean(a.curveAbsolute))
            out.translateMix = evalKeyframeSegment(ta, tb, pa.t, pb.t, targetClipTimeMs, a.interpolation || 'linear', a.curveHandles || null, Boolean(a.curveAbsolute))
            break
          }
        }
      }
    }
    return out
  }

  const sampleAnimPhysicsConstraint = (targetAnim, targetClipTimeMs, chain) => {
    const entry = targetAnim?.physics && Object.hasOwn(targetAnim.physics, chain.id) ? targetAnim.physics[chain.id] : null
    if (!entry || typeof entry !== 'object') return null
    const kfTime = (kf) => Number(kf?.timeMs ?? (kf?.time != null ? Number(kf.time) * 1000 : 0))
    const sampleProp = (arr, fallback) => {
      if (!Array.isArray(arr) || arr.length === 0) return null
      const sorted = arr.slice().sort((a, b) => kfTime(a) - kfTime(b))
      const valOf = (kf) => (Number.isFinite(Number(kf?.value)) ? Number(kf.value) : fallback)
      if (targetClipTimeMs <= kfTime(sorted[0])) return valOf(sorted[0])
      if (targetClipTimeMs >= kfTime(sorted[sorted.length - 1])) return valOf(sorted[sorted.length - 1])
      for (let i = 0; i < sorted.length - 1; i += 1) {
        const a = sorted[i]
        const b = sorted[i + 1]
        const ta = kfTime(a)
        const tb = kfTime(b)
        if (targetClipTimeMs >= ta && targetClipTimeMs <= tb) {
          return evalKeyframeSegment(ta, tb, valOf(a), valOf(b), targetClipTimeMs, a.interpolation || 'linear', a.curveHandles || null, Boolean(a.curveAbsolute))
        }
      }
      return null
    }
    return {
      wind: sampleProp(entry.wind, 0),
      gravity: sampleProp(entry.gravity, Number(chain.gravity) || 1),
      strength: sampleProp(entry.strength, Number(chain.stiffness) || 22),
      damping: sampleProp(entry.damping, Number(chain.damping) || 0.35),
      mix: sampleProp(entry.mix, 1)
    }
  }

  const isConstraintActiveForSkins = (constraint, activeSkinSet) => {
    if (!Array.isArray(constraint?.skins) || constraint.skins.length === 0) return true
    if (!activeSkinSet) return false
    return constraint.skins.some((s) => activeSkinSet.has(s))
  }

  const sampleAnimIkConstraint = (targetAnim, targetClipTimeMs, ik) => {
    const kfs = targetAnim?.ik && Object.hasOwn(targetAnim.ik, ik.id) ? targetAnim.ik[ik.id] : null
    if (!Array.isArray(kfs) || kfs.length === 0) return null
    const kfTime = (kf) => Number(kf?.timeMs ?? (kf?.time != null ? Number(kf.time) * 1000 : 0))
    const sorted = kfs.slice().sort((a, b) => kfTime(a) - kfTime(b))
    const first = sorted[0]
    const last = sorted[sorted.length - 1]
    if (targetClipTimeMs <= kfTime(first)) {
      return {
        mix: Number.isFinite(Number(first.mix)) ? clamp(Number(first.mix), 0, 1) : ik.mix,
        softness: Number.isFinite(Number(first.softness)) ? Math.max(0, Number(first.softness)) : (ik.softness || 0),
        bendDirection: first.bendDirection === -1 || first.bendDirection === 1 ? first.bendDirection : ik.bendDirection,
        compress: typeof first.compress === 'boolean' ? first.compress : Boolean(ik.compress),
        stretch: typeof first.stretch === 'boolean' ? first.stretch : Boolean(ik.stretch)
      }
    }
    if (targetClipTimeMs >= kfTime(last)) {
      return {
        mix: Number.isFinite(Number(last.mix)) ? clamp(Number(last.mix), 0, 1) : ik.mix,
        softness: Number.isFinite(Number(last.softness)) ? Math.max(0, Number(last.softness)) : (ik.softness || 0),
        bendDirection: last.bendDirection === -1 || last.bendDirection === 1 ? last.bendDirection : ik.bendDirection,
        compress: typeof last.compress === 'boolean' ? last.compress : Boolean(ik.compress),
        stretch: typeof last.stretch === 'boolean' ? last.stretch : Boolean(ik.stretch)
      }
    }
    for (let i = 0; i < sorted.length - 1; i += 1) {
      const a = sorted[i]
      const b = sorted[i + 1]
      const ta = kfTime(a)
      const tb = kfTime(b)
      if (targetClipTimeMs >= ta && targetClipTimeMs <= tb) {
        const mixA = Number.isFinite(Number(a.mix)) ? clamp(Number(a.mix), 0, 1) : ik.mix
        const mixB = Number.isFinite(Number(b.mix)) ? clamp(Number(b.mix), 0, 1) : ik.mix
        const softA = Number.isFinite(Number(a.softness)) ? Math.max(0, Number(a.softness)) : (ik.softness || 0)
        const softB = Number.isFinite(Number(b.softness)) ? Math.max(0, Number(b.softness)) : (ik.softness || 0)
        const mode = a.interpolation || 'linear'
        const handles = a.curveHandles || null
        const isAbs = Boolean(a.curveAbsolute)
        return {
          mix: clamp(evalKeyframeSegment(ta, tb, mixA, mixB, targetClipTimeMs, mode, handles, isAbs), 0, 1),
          softness: Math.max(0, evalKeyframeSegment(ta, tb, softA, softB, targetClipTimeMs, mode, handles, isAbs)),
          bendDirection: a.bendDirection === -1 || a.bendDirection === 1 ? a.bendDirection : ik.bendDirection,
          compress: typeof a.compress === 'boolean' ? a.compress : Boolean(ik.compress),
          stretch: typeof a.stretch === 'boolean' ? a.stretch : Boolean(ik.stretch)
        }
      }
    }
    return null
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

  const interpolateColorRgba = (c0, c1, t, fallback = null) => {
    if (!c0 && !c1) return fallback
    const base0 = Array.isArray(c0) && c0.length === 4 ? c0 : fallback
    const base1 = Array.isArray(c1) && c1.length === 4 ? c1 : fallback
    if (!base0 || !base1) return base1 || base0 || fallback
    return [
      clamp(lerp(Number(base0[0]), Number(base1[0]), t), 0, 1),
      clamp(lerp(Number(base0[1]), Number(base1[1]), t), 0, 1),
      clamp(lerp(Number(base0[2]), Number(base1[2]), t), 0, 1),
      clamp(lerp(Number(base0[3]), Number(base1[3]), t), 0, 1)
    ]
  }

  const blendTwoDeformerPoints = (p0, p1, t) => {
    let vertexDeltas = null
    if (Array.isArray(p0.vertexDeltas) && Array.isArray(p1.vertexDeltas)) {
      vertexDeltas = p0.vertexDeltas.map((v0, idx) => lerp(v0, p1.vertexDeltas[idx] ?? 0, t))
    } else if (Array.isArray(p0.vertexDeltas)) {
      vertexDeltas = p0.vertexDeltas.map((v0) => lerp(v0, 0, t))
    } else if (Array.isArray(p1.vertexDeltas)) {
      vertexDeltas = p1.vertexDeltas.map((v1) => lerp(0, v1, t))
    }
    const warpGrid = (p0.warpGrid || p1.warpGrid)
      ? interpolateWarpGrid(p0.warpGrid || null, p1.warpGrid || null, t)
      : null
    const hasOpacity = p0.opacity != null || p1.opacity != null
    const opacity = hasOpacity
      ? clamp(lerp(p0.opacity ?? 1, p1.opacity ?? 1, t), 0, 1)
      : undefined
    const zIndexOffset = lerp(Number(p0.zIndexOffset) || 0, Number(p1.zIndexOffset) || 0, t)
    const multiplyColor = (p0.multiplyColor || p1.multiplyColor)
      ? interpolateColorRgba(p0.multiplyColor || null, p1.multiplyColor || null, t, [1, 1, 1, 1])
      : undefined
    const screenColor = (p0.screenColor || p1.screenColor)
      ? interpolateColorRgba(p0.screenColor || null, p1.screenColor || null, t, [0, 0, 0, 0])
      : undefined
    return {
      offsetX: lerp(p0.offsetX || 0, p1.offsetX || 0, t),
      offsetY: lerp(p0.offsetY || 0, p1.offsetY || 0, t),
      scaleX: lerp(p0.scaleX ?? 1, p1.scaleX ?? 1, t),
      scaleY: lerp(p0.scaleY ?? 1, p1.scaleY ?? 1, t),
      rotation: lerp(p0.rotation || 0, p1.rotation || 0, t),
      vertexDeltas,
      warpGrid,
      ...(opacity !== undefined ? { opacity } : {}),
      ...(zIndexOffset !== 0 ? { zIndexOffset } : {}),
      ...(multiplyColor ? { multiplyColor } : {}),
      ...(screenColor ? { screenColor } : {})
    }
  }

  const EMPTY_DEFORMER_POINT = { offsetX: 0, offsetY: 0, scaleX: 1, scaleY: 1, rotation: 0, vertexDeltas: null, warpGrid: null }

  const interpolateDeformerPoint = (points, paramVal) => {
    if (!points.length) return EMPTY_DEFORMER_POINT
    if (paramVal <= points[0].value) return points[0]
    const last = points[points.length - 1]
    if (paramVal >= last.value) return last
    for (let i = 0; i < points.length - 1; i += 1) {
      const p0 = points[i]
      const p1 = points[i + 1]
      if (paramVal >= p0.value && paramVal <= p1.value) {
        const span = Math.max(1e-6, p1.value - p0.value)
        const t = (paramVal - p0.value) / span
        return blendTwoDeformerPoints(p0, p1, t)
      }
    }
    return points[0]
  }

  const grid2DCache = new WeakMap()

  const buildGrid2DCacheEntry = (gridPoints) => {
    const xsSet = new Set()
    const ysSet = new Set()
    const lookup = new Map()
    for (const pt of gridPoints) {
      const px = Number(pt.x)
      const py = Number(pt.y)
      if (!Number.isFinite(px) || !Number.isFinite(py)) continue
      xsSet.add(px)
      ysSet.add(py)
      lookup.set(`${px},${py}`, pt)
    }
    const xs = Array.from(xsSet).sort((a, b) => a - b)
    const ys = Array.from(ysSet).sort((a, b) => a - b)
    if (xs.length === 0 || ys.length === 0) return null
    const xSpan = Math.max(1e-6, xs[xs.length - 1] - xs[0])
    const ySpan = Math.max(1e-6, ys[ys.length - 1] - ys[0])
    const cols = xs.length
    const rows = ys.length
    const cells = new Array(rows * cols)
    for (let yi = 0; yi < rows; yi += 1) {
      const cy = ys[yi]
      for (let xi = 0; xi < cols; xi += 1) {
        const cx = xs[xi]
        let resolved = lookup.get(`${cx},${cy}`)
        if (!resolved) {
          let best = gridPoints[0]
          let bestDist = Infinity
          for (const candidate of gridPoints) {
            const d = Math.abs((Number(candidate.x) || 0) - cx) / xSpan + Math.abs((Number(candidate.y) || 0) - cy) / ySpan
            if (d < bestDist) {
              bestDist = d
              best = candidate
            }
          }
          resolved = best || EMPTY_DEFORMER_POINT
        }
        cells[yi * cols + xi] = resolved
      }
    }
    return { len: gridPoints.length, xs, ys, cols, rows, cells }
  }

  const findGridBracket = (axis, rawVal) => {
    const v = Number.isFinite(Number(rawVal)) ? Number(rawVal) : 0
    const lastIdx = axis.length - 1
    if (v <= axis[0]) return [0, 0, 0]
    if (v >= axis[lastIdx]) return [lastIdx, lastIdx, 0]
    for (let i = 0; i < lastIdx; i += 1) {
      if (v >= axis[i] && v <= axis[i + 1]) {
        const span = Math.max(1e-6, axis[i + 1] - axis[i])
        return [i, i + 1, clamp((v - axis[i]) / span, 0, 1)]
      }
    }
    return [0, 0, 0]
  }

  const interpolate2DDeformerGrid = (gridPoints, xVal, yVal) => {
    if (!Array.isArray(gridPoints) || gridPoints.length === 0) return EMPTY_DEFORMER_POINT
    let entry = grid2DCache.get(gridPoints)
    if (!entry || entry.len !== gridPoints.length) {
      entry = buildGrid2DCacheEntry(gridPoints)
      if (!entry) return EMPTY_DEFORMER_POINT
      grid2DCache.set(gridPoints, entry)
    }
    const { xs, ys, cols, cells } = entry
    const [ix0, ix1, tx] = findGridBracket(xs, xVal)
    const [iy0, iy1, ty] = findGridBracket(ys, yVal)
    const q00 = cells[iy0 * cols + ix0]
    const q10 = ix1 === ix0 ? q00 : cells[iy0 * cols + ix1]
    const q01 = iy1 === iy0 ? q00 : cells[iy1 * cols + ix0]
    const q11 = (ix1 === ix0 && iy1 === iy0) ? q00 : (ix1 === ix0 ? q01 : (iy1 === iy0 ? q10 : cells[iy1 * cols + ix1]))
    const top = tx === 0 ? q00 : blendTwoDeformerPoints(q00, q10, tx)
    if (ty === 0) return top
    const bottom = tx === 0 ? q01 : blendTwoDeformerPoints(q01, q11, tx)
    return blendTwoDeformerPoints(top, bottom, ty)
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

  const pointInPolygon = (px, py, poly) => {
    if (!Array.isArray(poly) || poly.length < 6) return false
    let inside = false
    const count = Math.floor(poly.length / 2)
    for (let i = 0, j = count - 1; i < count; j = i++) {
      const xi = poly[i * 2]
      const yi = poly[i * 2 + 1]
      const xj = poly[j * 2]
      const yj = poly[j * 2 + 1]
      const intersect = ((yi > py) !== (yj > py)) && (px < ((xj - xi) * (py - yi)) / ((yj - yi) || 1e-12) + xi)
      if (intersect) inside = !inside
    }
    return inside
  }

  const createQuadMeshForPart = (part) => {
    const px = Number.isFinite(Number(part.pivotX)) ? Number(part.pivotX) : 0.5
    const py = Number.isFinite(Number(part.pivotY)) ? Number(part.pivotY) : 0.5
    const x = part.x - px * part.width
    const y = part.y - py * part.height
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

  const applyDrawOrderOffsets = (slotOrder, offsets) => {
    const count = slotOrder.length
    if (!count || !Array.isArray(offsets) || offsets.length === 0) return slotOrder
    const indexBySlot = new Map()
    for (let i = 0; i < count; i += 1) {
      if (!indexBySlot.has(slotOrder[i].slotKey)) indexBySlot.set(slotOrder[i].slotKey, i)
    }
    const moves = []
    const seen = new Set()
    for (const entry of offsets) {
      if (!entry || typeof entry.slot !== 'string') continue
      const slotIndex = indexBySlot.get(entry.slot)
      if (slotIndex == null || seen.has(slotIndex)) continue
      seen.add(slotIndex)
      moves.push({ slotIndex, offset: Math.trunc(Number(entry.offset) || 0) })
    }
    if (moves.length === 0) return slotOrder
    moves.sort((a, b) => a.slotIndex - b.slotIndex)

    const result = new Array(count).fill(null)
    const unchanged = []
    let origIdx = 0
    for (const move of moves) {
      while (origIdx < move.slotIndex) {
        unchanged.push(slotOrder[origIdx])
        origIdx += 1
      }
      let targetIdx = clamp(origIdx + move.offset, 0, count - 1)
      while (result[targetIdx] != null) {
        targetIdx = (targetIdx + 1) % count
      }
      result[targetIdx] = slotOrder[origIdx]
      origIdx += 1
    }
    while (origIdx < count) {
      unchanged.push(slotOrder[origIdx])
      origIdx += 1
    }
    let uIdx = unchanged.length
    for (let i = count - 1; i >= 0; i -= 1) {
      if (result[i] == null) result[i] = unchanged[--uIdx]
    }
    return result
  }

  const expandDeformKeyframe = (kf, len) => {
    const out = new Float32Array(len)
    if (!kf || !Array.isArray(kf.vertices) || kf.vertices.length === 0) return out
    const off = Math.max(0, Math.floor(Number(kf.offset) || 0))
    const count = Math.min(kf.vertices.length, Math.max(0, len - off))
    for (let i = 0; i < count; i += 1) {
      const v = Number(kf.vertices[i])
      out[off + i] = Number.isFinite(v) ? v : 0
    }
    return out
  }

  const resolveDeformTrackForPart = (deformMap, part, activeSkinName = '') => {
    if (!deformMap || typeof deformMap !== 'object') return null
    const skinNames = []
    if (activeSkinName && Object.hasOwn(deformMap, activeSkinName)) skinNames.push(activeSkinName)
    if (Object.hasOwn(deformMap, 'default') && !skinNames.includes('default')) skinNames.push('default')
    for (const k of Object.keys(deformMap)) {
      if (!skinNames.includes(k)) skinNames.push(k)
    }
    const slotCandidates = []
    if (part.slot) slotCandidates.push(part.slot)
    if (part.id && !slotCandidates.includes(part.id)) slotCandidates.push(part.id)
    const attachCandidates = []
    if (part.attachment) attachCandidates.push(part.attachment)
    if (part.id && !attachCandidates.includes(part.id)) attachCandidates.push(part.id)

    for (const skinName of skinNames) {
      const skinObj = deformMap[skinName]
      if (!skinObj || typeof skinObj !== 'object' || Array.isArray(skinObj)) continue
      for (const sKey of slotCandidates) {
        const slotObj = skinObj[sKey]
        if (!slotObj || typeof slotObj !== 'object') continue
        if (Array.isArray(slotObj)) return slotObj
        for (const aKey of attachCandidates) {
          if (Array.isArray(slotObj[aKey])) return slotObj[aKey]
        }
        if (!part.attachment) {
          const keys = Object.keys(slotObj)
          if (keys.length === 1 && Array.isArray(slotObj[keys[0]])) {
            return slotObj[keys[0]]
          }
        }
      }
    }
    for (const sKey of slotCandidates) {
      const slotObj = deformMap[sKey]
      if (!slotObj || typeof slotObj !== 'object' || Array.isArray(slotObj)) continue
      for (const aKey of attachCandidates) {
        if (Array.isArray(slotObj[aKey])) return slotObj[aKey]
      }
      if (!part.attachment) {
        const keys = Object.keys(slotObj)
        if (keys.length === 1 && Array.isArray(slotObj[keys[0]])) {
          return slotObj[keys[0]]
        }
      }
    }
    return null
  }

  const sampleDeformTrack = (anim, clipTimeMs, defaultInterp, part, len, activeSkinName = '') => {
    const kfs = resolveDeformTrackForPart(anim?.deform, part, activeSkinName)
    if (!Array.isArray(kfs) || kfs.length === 0) return null
    const kfTime = (kf) => Number(kf?.timeMs ?? (kf?.time != null ? Number(kf.time) * 1000 : 0))
    const tFirst = kfTime(kfs[0])
    if (clipTimeMs <= tFirst) return expandDeformKeyframe(kfs[0], len)
    const last = kfs[kfs.length - 1]
    if (clipTimeMs >= kfTime(last)) return expandDeformKeyframe(last, len)
    for (let i = 0; i < kfs.length - 1; i += 1) {
      const k0 = kfs[i]
      const k1 = kfs[i + 1]
      const t0 = kfTime(k0)
      const t1 = kfTime(k1)
      if (clipTimeMs >= t0 && clipTimeMs <= t1) {
        const spanMs = t1 - t0
        if (spanMs <= 1e-6) return expandDeformKeyframe(k1, len)
        const rawT = clamp((clipTimeMs - t0) / spanMs, 0, 1)
        const u = applyInterpolation(rawT, k0.interpolation || defaultInterp, k0.curveHandles || null, spanMs / 1000, t0 / 1000, 0, 1, Boolean(k0.curveAbsolute))
        const d0 = expandDeformKeyframe(k0, len)
        const d1 = expandDeformKeyframe(k1, len)
        const out = new Float32Array(len)
        for (let k = 0; k < len; k += 1) out[k] = lerp(d0[k], d1[k], u)
        return out
      }
    }
    return null
  }

  const sampleAnimPartOpacity = (targetAnim, targetClipTimeMs, targetInterp, part, fallbackOpacity) => {
    const map = targetAnim?.partOpacity
    if (!map || typeof map !== 'object') return { hasTrack: false, value: fallbackOpacity }
    let entry
    if (Object.hasOwn(map, part.id)) entry = map[part.id]
    else if (part.slot && Object.hasOwn(map, part.slot)) entry = map[part.slot]
    if (entry === undefined) return { hasTrack: false, value: fallbackOpacity }
    if (Array.isArray(entry)) {
      if (entry.length === 0) return { hasTrack: false, value: fallbackOpacity }
      const field = entry[0]?.value === undefined && entry[0]?.opacity !== undefined ? 'opacity' : 'value'
      return {
        hasTrack: true,
        value: clamp(sampleScalarTrack(entry, targetClipTimeMs, field, fallbackOpacity, targetInterp), 0, 1)
      }
    }
    const num = Number(entry)
    if (Number.isFinite(num)) return { hasTrack: true, value: clamp(num, 0, 1) }
    return { hasTrack: false, value: fallbackOpacity }
  }

  const parseSlotHexRgb = (raw) => {
    if (typeof raw !== 'string') return null
    const cleaned = raw.trim().replace(/^#/, '')
    if (!/^[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/.test(cleaned)) return null
    return [
      parseInt(cleaned.slice(0, 2), 16) / 255,
      parseInt(cleaned.slice(2, 4), 16) / 255,
      parseInt(cleaned.slice(4, 6), 16) / 255
    ]
  }

  const resolveSlotTimelineEntry = (targetAnim, part) => {
    const slots = targetAnim?.slots
    if (!slots || typeof slots !== 'object' || Array.isArray(slots)) return null
    if (part.slot && Object.hasOwn(slots, part.slot) && slots[part.slot] && typeof slots[part.slot] === 'object') {
      return slots[part.slot]
    }
    if (part.id && Object.hasOwn(slots, part.id) && slots[part.id] && typeof slots[part.id] === 'object') {
      return slots[part.id]
    }
    return null
  }

  const sampleAnimSlotRgb = (targetAnim, targetClipTimeMs, targetInterp, part) => {
    const slotEntry = resolveSlotTimelineEntry(targetAnim, part)
    if (!slotEntry) return null
    const kfs = Array.isArray(slotEntry.rgb)
      ? slotEntry.rgb
      : (Array.isArray(slotEntry.rgba)
          ? slotEntry.rgba
          : (Array.isArray(slotEntry.color) ? slotEntry.color : null))
    if (!kfs || kfs.length === 0) return null
    const kfTime = (kf) => Number(kf?.timeMs ?? (kf?.time != null ? Number(kf.time) * 1000 : 0))
    const kfRgb = (kf) => parseSlotHexRgb(kf?.color ?? kf?.rgb ?? kf?.rgba)
    const firstRgb = kfRgb(kfs[0])
    if (targetClipTimeMs <= kfTime(kfs[0])) return firstRgb
    const last = kfs[kfs.length - 1]
    if (targetClipTimeMs >= kfTime(last)) return kfRgb(last)
    for (let i = 0; i < kfs.length - 1; i += 1) {
      const k0 = kfs[i]
      const k1 = kfs[i + 1]
      const t0 = kfTime(k0)
      const t1 = kfTime(k1)
      if (targetClipTimeMs >= t0 && targetClipTimeMs <= t1) {
        const c0 = kfRgb(k0)
        const c1 = kfRgb(k1)
        if (!c0 || !c1) return c0 || c1
        const mode = k0.interpolation || (k0.curve === 'stepped' ? 'step' : targetInterp)
        const handles = Array.isArray(k0.curveHandles) ? k0.curveHandles : null
        const handlesR = handles && handles.length >= 4 ? handles.slice(0, 4) : null
        const handlesG = handles && handles.length >= 8 ? handles.slice(4, 8) : handlesR
        const handlesB = handles && handles.length >= 12 ? handles.slice(8, 12) : handlesR
        const isAbs = Boolean(k0.curveAbsolute)
        return [
          clamp(evalKeyframeSegment(t0, t1, c0[0], c1[0], targetClipTimeMs, mode, handlesR, isAbs), 0, 1),
          clamp(evalKeyframeSegment(t0, t1, c0[1], c1[1], targetClipTimeMs, mode, handlesG, isAbs), 0, 1),
          clamp(evalKeyframeSegment(t0, t1, c0[2], c1[2], targetClipTimeMs, mode, handlesB, isAbs), 0, 1)
        ]
      }
    }
    return null
  }

  const sampleAnimSlotDark = (targetAnim, targetClipTimeMs, targetInterp, part) => {
    const slotEntry = resolveSlotTimelineEntry(targetAnim, part)
    if (!slotEntry) return null
    const kfs = Array.isArray(slotEntry.dark)
      ? slotEntry.dark
      : (Array.isArray(slotEntry.rgb2)
          ? slotEntry.rgb2
          : (Array.isArray(slotEntry.rgba2) ? slotEntry.rgba2 : null))
    if (!kfs || kfs.length === 0) return null
    const kfTime = (kf) => Number(kf?.timeMs ?? (kf?.time != null ? Number(kf.time) * 1000 : 0))
    const kfDark = (kf) => parseSlotHexRgb(kf?.dark ?? kf?.color ?? kf?.rgb)
    const firstDark = kfDark(kfs[0])
    if (targetClipTimeMs <= kfTime(kfs[0])) return firstDark
    const last = kfs[kfs.length - 1]
    if (targetClipTimeMs >= kfTime(last)) return kfDark(last)
    for (let i = 0; i < kfs.length - 1; i += 1) {
      const k0 = kfs[i]
      const k1 = kfs[i + 1]
      const t0 = kfTime(k0)
      const t1 = kfTime(k1)
      if (targetClipTimeMs >= t0 && targetClipTimeMs <= t1) {
        const c0 = kfDark(k0)
        const c1 = kfDark(k1)
        if (!c0 || !c1) return c0 || c1
        const mode = k0.interpolation || (k0.curve === 'stepped' ? 'step' : targetInterp)
        const handles = Array.isArray(k0.curveHandles) ? k0.curveHandles : null
        const handlesR = handles && handles.length >= 4 ? handles.slice(0, 4) : null
        const handlesG = handles && handles.length >= 8 ? handles.slice(4, 8) : handlesR
        const handlesB = handles && handles.length >= 12 ? handles.slice(8, 12) : handlesR
        const isAbs = Boolean(k0.curveAbsolute)
        return [
          clamp(evalKeyframeSegment(t0, t1, c0[0], c1[0], targetClipTimeMs, mode, handlesR, isAbs), 0, 1),
          clamp(evalKeyframeSegment(t0, t1, c0[1], c1[1], targetClipTimeMs, mode, handlesG, isAbs), 0, 1),
          clamp(evalKeyframeSegment(t0, t1, c0[2], c1[2], targetClipTimeMs, mode, handlesB, isAbs), 0, 1)
        ]
      }
    }
    return null
  }

  const composeBoneWorldMatrix = (parentM, pose, inheritMode = '') => {
    if (!inheritMode || inheritMode === 'normal') {
      const local = composeLocalMatrix(pose.x, pose.y, pose.rotation, pose.scaleX, pose.scaleY, pose.shearX || 0, pose.shearY || 0)
      return mulMat2D(parentM, local)
    }
    if (inheritMode === 'onlyTranslation') {
      const [wx, wy] = transformPoint(parentM, pose.x, pose.y)
      return composeLocalMatrix(wx, wy, pose.rotation, pose.scaleX, pose.scaleY, pose.shearX || 0, pose.shearY || 0)
    }
    if (inheritMode === 'noRotationOrReflection') {
      const [wx, wy] = transformPoint(parentM, pose.x, pose.y)
      const pSx = Math.hypot(parentM[0], parentM[1])
      const pSy = Math.hypot(parentM[2], parentM[3])
      return composeLocalMatrix(wx, wy, pose.rotation, pose.scaleX * pSx, pose.scaleY * pSy, pose.shearX || 0, pose.shearY || 0)
    }
    if (inheritMode === 'noScale' || inheritMode === 'noScaleOrReflection') {
      const pSx = Math.max(1e-6, Math.hypot(parentM[0], parentM[1]))
      const pSy = Math.max(1e-6, Math.hypot(parentM[2], parentM[3]))
      let m2 = parentM[2] / pSy
      let m3 = parentM[3] / pSy
      const m0 = parentM[0] / pSx
      const m1 = parentM[1] / pSx
      if (inheritMode === 'noScaleOrReflection' && (m0 * m3 - m1 * m2) < 0) {
        m2 = -m2
        m3 = -m3
      }
      const normParent = [m0, m1, m2, m3, parentM[4], parentM[5]]
      const local = composeLocalMatrix(pose.x, pose.y, pose.rotation, pose.scaleX, pose.scaleY, pose.shearX || 0, pose.shearY || 0)
      return mulMat2D(normParent, local)
    }
    const local = composeLocalMatrix(pose.x, pose.y, pose.rotation, pose.scaleX, pose.scaleY, pose.shearX || 0, pose.shearY || 0)
    return mulMat2D(parentM, local)
  }

  const buildPathArcTable = (verts, closed, stepsPerSeg = 16) => {
    const knotCount = Math.floor(verts.length / 6)
    if (knotCount < 2) return null
    const segCount = closed ? knotCount : knotCount - 1
    const pts = []
    let totalLen = 0
    for (let s = 0; s < segCount; s += 1) {
      const j = (s + 1) % knotCount
      const p0x = verts[s * 6 + 2]
      const p0y = verts[s * 6 + 3]
      const c1x = verts[s * 6 + 4]
      const c1y = verts[s * 6 + 5]
      const c2x = verts[j * 6]
      const c2y = verts[j * 6 + 1]
      const p3x = verts[j * 6 + 2]
      const p3y = verts[j * 6 + 3]
      const startK = s === 0 ? 0 : 1
      for (let k = startK; k <= stepsPerSeg; k += 1) {
        const t = k / stepsPerSeg
        const u = 1 - t
        const x = u * u * u * p0x + 3 * u * u * t * c1x + 3 * u * t * t * c2x + t * t * t * p3x
        const y = u * u * u * p0y + 3 * u * u * t * c1y + 3 * u * t * t * c2y + t * t * t * p3y
        const tx = 3 * u * u * (c1x - p0x) + 6 * u * t * (c2x - c1x) + 3 * t * t * (p3x - c2x)
        const ty = 3 * u * u * (c1y - p0y) + 6 * u * t * (c2y - c1y) + 3 * t * t * (p3y - c2y)
        if (pts.length > 0) {
          const prev = pts[pts.length - 1]
          totalLen += Math.hypot(x - prev.x, y - prev.y)
        }
        pts.push({ x, y, tx, ty, s: totalLen })
      }
    }
    return pts.length >= 2 && totalLen > 1e-6 ? { pts, totalLen } : null
  }

  const samplePathAtDistance = (table, rawDist, closed) => {
    const { pts, totalLen } = table
    let d = Number(rawDist) || 0
    if (closed) {
      d = ((d % totalLen) + totalLen) % totalLen
    } else {
      d = clamp(d, 0, totalLen)
    }
    if (d <= 0) return { x: pts[0].x, y: pts[0].y, tangentDeg: Math.atan2(pts[0].ty, pts[0].tx) * RAD_TO_DEG }
    if (d >= totalLen) {
      const last = pts[pts.length - 1]
      return { x: last.x, y: last.y, tangentDeg: Math.atan2(last.ty, last.tx) * RAD_TO_DEG }
    }
    let lo = 0
    let hi = pts.length - 1
    while (lo + 1 < hi) {
      const mid = (lo + hi) >> 1
      if (pts[mid].s <= d) lo = mid
      else hi = mid
    }
    const a = pts[lo]
    const b = pts[hi]
    const segLen = Math.max(1e-6, b.s - a.s)
    const frac = clamp((d - a.s) / segLen, 0, 1)
    const tx = lerp(a.tx, b.tx, frac)
    const ty = lerp(a.ty, b.ty, frac)
    return {
      x: lerp(a.x, b.x, frac),
      y: lerp(a.y, b.y, frac),
      tangentDeg: Math.atan2(ty, tx) * RAD_TO_DEG
    }
  }

  const shortestAngleLerp = (fromDeg, toDeg, t) => {
    const delta = ((((toDeg - fromDeg) % 360) + 540) % 360) - 180
    return fromDeg + delta * t
  }

  const applyPathConstraintsToWorldMatrices = (worldMatrices, pathConstraints, {
    boneById,
    boneOrder,
    boneLocalPose = null,
    bindInvWorld = null,
    rawBindInvWorld = null,
    overridesById = null,
    activeSkinSet = null
  }) => {
    if (!Array.isArray(pathConstraints) || pathConstraints.length === 0) return
    const constrainedBones = new Set()
    const dirtyBones = new Set()

    for (const pc of pathConstraints) {
      if (!pc || !Array.isArray(pc.vertices) || pc.vertices.length < 6 || !Array.isArray(pc.bones) || pc.bones.length === 0) continue
      if (activeSkinSet && !isConstraintActiveForSkins(pc, activeSkinSet)) continue
      const ov = overridesById ? overridesById.get(pc.id) : null
      const vCount = Math.floor(pc.vertices.length / 2)
      let verts = pc.vertices
      if (Array.isArray(pc.vertexWeights) && pc.vertexWeights.length === vCount && rawBindInvWorld) {
        verts = new Array(vCount * 2)
        for (let vi = 0; vi < vCount; vi += 1) {
          const bx = pc.vertices[vi * 2]
          const by = pc.vertices[vi * 2 + 1]
          const infs = pc.vertexWeights[vi]
          let wx = 0
          let wy = 0
          let wSum = 0
          for (let ii = 0; ii < infs.length; ii += 1) {
            const inf = infs[ii]
            const bm = worldMatrices.get(inf.boneId)
            const inv = rawBindInvWorld.get(inf.boneId)
            if (!bm || !inv) continue
            const dm = mulMat2D(bm, inv)
            const [tx, ty] = transformPoint(dm, bx, by)
            wx += tx * inf.weight
            wy += ty * inf.weight
            wSum += inf.weight
          }
          if (wSum > 1e-6) {
            verts[vi * 2] = wx / wSum
            verts[vi * 2 + 1] = wy / wSum
          } else {
            verts[vi * 2] = bx
            verts[vi * 2 + 1] = by
          }
        }
      } else {
        const targetWorld = bindInvWorld && pc.targetBoneId ? worldMatrices.get(pc.targetBoneId) : null
        const targetBindInv = bindInvWorld && pc.targetBoneId ? bindInvWorld.get(pc.targetBoneId) : null
        const pathDelta = (targetWorld && targetBindInv) ? mulMat2D(targetWorld, targetBindInv) : null
        if (pathDelta) {
          verts = pc.vertices.reduce((acc, _v, i) => {
            if (i % 2 === 0 && i + 1 < pc.vertices.length) {
              const [wx, wy] = transformPoint(pathDelta, pc.vertices[i], pc.vertices[i + 1])
              acc.push(wx, wy)
            }
            return acc
          }, [])
        }
      }
      const table = buildPathArcTable(verts, Boolean(pc.closed), 16)
      if (!table) continue
      const rMix = clamp(Number(ov ? ov.rotateMix : (pc.rotateMix ?? 1)), 0, 1)
      const tMix = clamp(Number(ov ? ov.translateMix : (pc.translateMix ?? 1)), 0, 1)
      const offRot = Number(pc.offsetRotation) || 0
      const isChain = pc.rotateMode === 'chain' || pc.rotateMode === 'chainScale'
      const posVal = ov ? (Number(ov.position) || 0) : (Number(pc.position) || 0)
      const spacingVal = ov ? (Number(ov.spacing) || 0) : (Number(pc.spacing) || 0)
      let cursorDist = pc.positionMode === 'fixed' ? posVal : posVal * table.totalLen

      const stepLen = (bone) => {
        if (pc.spacingMode === 'percent') return spacingVal * table.totalLen
        if (pc.spacingMode === 'proportional') return table.totalLen / Math.max(1, pc.bones.length)
        if (pc.spacingMode === 'fixed') return spacingVal
        return (Number(bone?.length) || 20) + spacingVal
      }

      const sampleCount = isChain ? pc.bones.length + 1 : pc.bones.length
      const pts = new Array(sampleCount)
      for (let i = 0; i < sampleCount; i += 1) {
        pts[i] = samplePathAtDistance(table, cursorDist, Boolean(pc.closed))
        if (i < pc.bones.length) {
          cursorDist += stepLen(boneById.get(pc.bones[i]))
        }
      }

      for (let bi = 0; bi < pc.bones.length; bi += 1) {
        const bId = pc.bones[bi]
        const bone = boneById.get(bId)
        const m = worldMatrices.get(bId)
        if (!bone || !m) continue
        const sx = Math.hypot(m[0], m[1]) || 1
        const syMag = Math.hypot(m[2], m[3]) || 1
        const det = m[0] * m[3] - m[1] * m[2]
        const sy = det < 0 ? -syMag : syMag
        const oldDeg = Math.atan2(m[1], m[0]) * RAD_TO_DEG
        const p0 = pts[bi]
        let targetDeg = p0.tangentDeg + offRot
        let nextSx = sx
        if (isChain) {
          const p1 = pts[bi + 1]
          const dx = p1.x - p0.x
          const dy = p1.y - p0.y
          const segDist = Math.hypot(dx, dy)
          if (segDist > 1e-5) {
            targetDeg = Math.atan2(dy, dx) * RAD_TO_DEG + offRot
            if (pc.rotateMode === 'chainScale' && bone.length > 1e-4) {
              nextSx = sx + ((segDist / bone.length) - sx) * rMix
            }
          }
        }
        const finalDeg = shortestAngleLerp(oldDeg, targetDeg, rMix)
        const rad = finalDeg * DEG_TO_RAD
        const wx = m[4] + (p0.x - m[4]) * tMix
        const wy = m[5] + (p0.y - m[5]) * tMix
        worldMatrices.set(bId, [Math.cos(rad) * nextSx, Math.sin(rad) * nextSx, -Math.sin(rad) * sy, Math.cos(rad) * sy, wx, wy])
        constrainedBones.add(bId)
        dirtyBones.add(bId)
      }
    }

    for (const bone of boneOrder) {
      if (constrainedBones.has(bone.id) || !bone.parentId || !dirtyBones.has(bone.parentId)) continue
      const parentM = worldMatrices.get(bone.parentId)
      if (!parentM) continue
      const pose = boneLocalPose
        ? boneLocalPose.get(bone.id)
        : {
            x: bone.x || 0,
            y: bone.y || 0,
            rotation: bone.rotation || 0,
            scaleX: bone.scaleX ?? 1,
            scaleY: bone.scaleY ?? 1,
            shearX: bone.shearX || 0,
            shearY: bone.shearY || 0
          }
      if (!pose) continue
      worldMatrices.set(bone.id, composeBoneWorldMatrix(parentM, pose, bone.inherit))
      dirtyBones.add(bone.id)
    }
  }

  const sampleAnimSlotAttachment = (targetAnim, targetClipTimeMs, part) => {
    const slotEntry = resolveSlotTimelineEntry(targetAnim, part)
    const kfs = slotEntry && Array.isArray(slotEntry.attachment) ? slotEntry.attachment : null
    if (!kfs || kfs.length === 0) return { hasTrack: false, visible: Boolean(part.visible), attachmentName: '' }
    const kfTime = (kf) => Number(kf?.timeMs ?? (kf?.time != null ? Number(kf.time) * 1000 : 0))
    let activeKf = null
    let bestTime = -Infinity
    for (const kf of kfs) {
      if (!kf || typeof kf !== 'object') continue
      const t = kfTime(kf)
      if (Number.isFinite(t) && t <= targetClipTimeMs && t >= bestTime) {
        bestTime = t
        activeKf = kf
      }
    }
    if (!activeKf) return { hasTrack: false, visible: Boolean(part.visible), attachmentName: '' }
    const name = Object.hasOwn(activeKf, 'name') ? activeKf.name : activeKf.attachment
    const trimmed = typeof name === 'string' ? name.trim() : ''
    const visible = trimmed.length > 0 && trimmed !== 'null'
    return {
      hasTrack: true,
      visible,
      attachmentName: visible ? trimmed : ''
    }
  }

  const createRigEvaluator = (rig) => {
    const bones = Array.isArray(rig.bones) ? rig.bones : []
    const FORBIDDEN_POSE_KEYS = new Set(['__proto__', 'constructor', 'prototype'])
    const partDeltaScratch = new Map()
    const mergedSkinsCache = new Map()
    const allSkinManagedSlots = new Set()
    if (rig.skins && typeof rig.skins === 'object' && !Array.isArray(rig.skins)) {
      for (const [sn, slotEntries] of Object.entries(rig.skins)) {
        if (FORBIDDEN_POSE_KEYS.has(sn) || !slotEntries || typeof slotEntries !== 'object') continue
        for (const [slotId, entry] of Object.entries(slotEntries)) {
          if (FORBIDDEN_POSE_KEYS.has(slotId) || !entry || typeof entry !== 'object') continue
          if (entry.own !== false) allSkinManagedSlots.add(slotId)
        }
      }
    }
    const resolveCombinedSkinSlotMap = (skinNames) => {
      if (!rig.skins || typeof rig.skins !== 'object' || Array.isArray(rig.skins)) return null
      const cacheKey = skinNames.join('\0')
      if (mergedSkinsCache.has(cacheKey)) return mergedSkinsCache.get(cacheKey)
      const merged = {}
      const defMap = Object.hasOwn(rig.skins, 'default') ? rig.skins.default : null
      if (defMap && typeof defMap === 'object') {
        for (const [slotId, entry] of Object.entries(defMap)) {
          if (FORBIDDEN_POSE_KEYS.has(slotId) || !entry || typeof entry !== 'object') continue
          if (entry.own !== false) merged[slotId] = entry
        }
      }
      for (const sn of skinNames) {
        if (!sn || FORBIDDEN_POSE_KEYS.has(sn) || !Object.hasOwn(rig.skins, sn)) continue
        const sMap = rig.skins[sn]
        if (!sMap || typeof sMap !== 'object') continue
        for (const [slotId, entry] of Object.entries(sMap)) {
          if (FORBIDDEN_POSE_KEYS.has(slotId) || !entry || typeof entry !== 'object') continue
          if (entry.own !== false) merged[slotId] = entry
        }
      }
      for (const slotId of allSkinManagedSlots) {
        if (!Object.hasOwn(merged, slotId)) {
          merged[slotId] = { visible: false }
        }
      }
      if (mergedSkinsCache.size >= 32) {
        const oldestKey = mergedSkinsCache.keys().next().value
        mergedSkinsCache.delete(oldestKey)
      }
      mergedSkinsCache.set(cacheKey, merged)
      return merged
    }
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
      const pose = {
        x: bone.x || 0,
        y: bone.y || 0,
        rotation: bone.rotation || 0,
        scaleX: bone.scaleX ?? 1,
        scaleY: bone.scaleY ?? 1,
        shearX: bone.shearX || 0,
        shearY: bone.shearY || 0
      }
      const parentM = bone.parentId ? bindWorld.get(bone.parentId) : createMat2D()
      const world = composeBoneWorldMatrix(parentM, pose, bone.inherit)
      bindWorld.set(bone.id, world)
    }
    const rawBindInvWorld = new Map()
    for (const bone of boneOrder) {
      rawBindInvWorld.set(bone.id, invertMat2D(bindWorld.get(bone.id)))
    }
    if (Array.isArray(rig.pathConstraints) && rig.pathConstraints.length > 0) {
      applyPathConstraintsToWorldMatrices(bindWorld, rig.pathConstraints, {
        boneById,
        boneOrder,
        boneLocalPose: null,
        bindInvWorld: null,
        rawBindInvWorld: null
      })
    }
    for (const bone of boneOrder) {
      bindInvWorld.set(bone.id, invertMat2D(bindWorld.get(bone.id)))
    }

    const partById = new Map((rig.parts || []).map((part) => [part.id, part]))
    const paramById = new Map((rig.parameters || []).map((p) => [p.id, p]))
    const partCheekDeformer = new Map((rig.parts || []).map((part) => [
      part.id,
      Boolean(part.deformers?.some((def) => def.parameterId === 'ParamCheek'))
    ]))
    const partIsBlush = new Map((rig.parts || []).map((part) => [
      part.id,
      Boolean(part.deformers?.some((def) => def.parameterId === 'ParamCheek') || /blush|cheek/i.test(String(part.id || '')))
    ]))
    const partMeshes = (rig.parts || []).map((part) => ({
      part,
      mesh: part.mesh || createQuadMeshForPart(part)
    }))
    const baseSortedPartMeshes = partMeshes
      .map((pm, idx) => ({ pm, idx }))
      .sort((a, b) => (Number(a.pm.part.zIndex || 0) - Number(b.pm.part.zIndex || 0)) || (a.idx - b.idx))
      .map((entry) => entry.pm)
    const baseSlotOrder = (() => {
      const buckets = []
      const bySlot = new Map()
      for (const pm of baseSortedPartMeshes) {
        const slotKey = pm.part.slot || pm.part.id
        let bucket = bySlot.get(slotKey)
        if (!bucket) {
          bucket = { slotKey, items: [] }
          bySlot.set(slotKey, bucket)
          buckets.push(bucket)
        }
        bucket.items.push(pm)
      }
      return buckets
    })()

    const createPhysicsChainState = (chain) => {
      const segCount = Math.max(1, Math.min(8, Math.floor(Number(chain.segments) || (Array.isArray(chain.boneIds) ? chain.boneIds.length : 1))))
      const segments = Array.from({ length: segCount }, () => ({ angle: 0, velocity: 0, swayX: 0 }))
      return { angle: 0, velocity: 0, swayX: 0, segments }
    }

    const physicsState = new Map((rig.physics || []).map((chain) => [
      chain.id,
      createPhysicsChainState(chain)
    ]))
    const spinePhysicsState = new Map(
      (rig.physics || [])
        .filter((chain) => chain && chain.mode === 'spine42' && chain.boneId)
        .map((chain) => [chain.id, {
          prevParentX: null,
          prevParentY: null,
          x: 0,
          vx: 0,
          y: 0,
          vy: 0,
          rot: 0,
          vrot: 0,
          sx: 0,
          vsx: 0,
          shx: 0,
          vshx: 0
        }])
    )
    const orderedConstraints = (() => {
      const list = []
      const hasAnyOrder = (
        (rig.transformConstraints || []).some((c) => c && Number.isFinite(Number(c.order))) ||
        (rig.ikConstraints || []).some((c) => c && Number.isFinite(Number(c.order))) ||
        (rig.pathConstraints || []).some((c) => c && Number.isFinite(Number(c.order))) ||
        (rig.physics || []).some((c) => c && c.mode === 'spine42' && Number.isFinite(Number(c.order)))
      )
      if (!hasAnyOrder) return null
      const pushList = (arr, kind, rank) => {
        if (!Array.isArray(arr)) return
        for (let i = 0; i < arr.length; i += 1) {
          const item = arr[i]
          if (!item) continue
          if (kind === 'physics' && item.mode !== 'spine42') continue
          list.push({
            kind,
            rank,
            order: Number.isFinite(Number(item.order)) ? Math.trunc(Number(item.order)) : 0,
            index: i,
            item
          })
        }
      }
      pushList(rig.transformConstraints, 'transform', 0)
      pushList(rig.ikConstraints, 'ik', 1)
      pushList(rig.pathConstraints, 'path', 2)
      pushList(rig.physics, 'physics', 3)
      list.sort((a, b) => (a.order - b.order) || (a.rank - b.rank) || (a.index - b.index))
      return list
    })()

    const poseGroupsState = (Array.isArray(rig.poseGroups) ? rig.poseGroups : [])
      .filter((group) => group && typeof group.id === 'string' && Array.isArray(group.partIds) && group.partIds.length >= 2)
      .map((group) => {
        const opacities = new Float32Array(group.partIds.length)
        opacities[0] = 1
        return {
          id: group.id,
          label: group.label || group.id,
          partIds: group.partIds.slice(),
          fadeInMs: Number.isFinite(Number(group.fadeInMs)) ? Math.max(0, Number(group.fadeInMs)) : 220,
          activeIndex: 0,
          opacities
        }
      })

    const motionDynamics = {
      squashDisp: 0,
      squashVel: 0,
      dragTiltDeg: 0,
      dragElongation: 0,
      pettingLevel: 0,
      dizzyLevel: 0
    }
    let lastEventActionId = ''
    let lastEventClipTimeMs = null

    const resetPhysicsState = () => {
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
      for (const st of spinePhysicsState.values()) {
        st.prevParentX = null
        st.prevParentY = null
        st.x = 0
        st.vx = 0
        st.y = 0
        st.vy = 0
        st.rot = 0
        st.vrot = 0
        st.sx = 0
        st.vsx = 0
        st.shx = 0
        st.vshx = 0
      }
    }

    const reset = () => {
      resetPhysicsState()
      motionDynamics.squashDisp = 0
      motionDynamics.squashVel = 0
      motionDynamics.dragTiltDeg = 0
      motionDynamics.dragElongation = 0
      motionDynamics.pettingLevel = 0
      motionDynamics.dizzyLevel = 0
      lastEventActionId = ''
      lastEventClipTimeMs = null
      for (const group of poseGroupsState) {
        group.activeIndex = 0
        group.opacities.fill(0)
        if (group.opacities.length > 0) group.opacities[0] = 1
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

    const VALID_POSTURES = new Set(['standing', 'sitting', 'sleeping', 'peeking'])
    const VALID_EDGE_SIDES = new Set(['left', 'right', 'bottom', ''])
    const isFiniteInput = (val) => val !== null && val !== undefined && val !== '' && typeof val !== 'boolean' && Number.isFinite(Number(val))

    const step = ({
      timeMs = 0,
      dtMs = 16.67,
      rawDtMs = null,
      actionId = '',
      previousActionId = '',
      previousTimeMs = 0,
      crossfadeAlpha = 1,
      expression = '',
      previousExpression = '',
      expressionBlendAlpha = 1,
      overlayExpressions = null,
      lookAtX = 0,
      lookAtY = 0,
      headLookAtX = null,
      headLookAtY = null,
      bodyLookAtX = null,
      lipSync = 0,
      vowel = 'neutral',
      impulseX = 0,
      impulseY = 0,
      facing = 1,
      facingScale = null,
      motionState = null,
      overlayTracks = null,
      physicsTuning = null,
      autoBlink = true,
      physicsEnabled = true,
      lookAtEnabled = true,
      lipSyncEnabled = true,
      autonomousMicroLife = true,
      parameterOverrides = {},
      poseSelections = null,
      partOpacityOverrides = null,
      expressionIntensity = 1,
      skin = '',
      skins = null
    } = {}) => {
      const safeTimeMs = Number.isFinite(timeMs) ? timeMs : 0
      const safeDt = clamp((Number.isFinite(dtMs) ? dtMs : 16.67) / 1000, 0.001, 0.033)
      const effectiveDtMs = rawDtMs != null && Number.isFinite(Number(rawDtMs)) && Number(rawDtMs) > 0
        ? Math.min(2000, Number(rawDtMs))
        : (Number.isFinite(dtMs) ? clamp(dtMs, 1, 2000) : 16.67)
      const effectiveDtSec = effectiveDtMs / 1000

      const resolvedFacing = Number(facing) < 0 ? -1 : 1
      let resolvedFacingScale = facingScale != null && Number.isFinite(Number(facingScale))
        ? Number(facingScale)
        : resolvedFacing
      if (Math.abs(resolvedFacingScale) < 0.08) {
        resolvedFacingScale = resolvedFacingScale < 0 ? -0.08 : (resolvedFacing < 0 && facingScale == null ? -0.08 : 0.08)
      }
      resolvedFacingScale = clamp(resolvedFacingScale, -1, 1)
      const facingSign = resolvedFacingScale < 0 ? -1 : 1

      const mState = motionState && typeof motionState === 'object' ? motionState : {}
      const isMoving = Boolean(mState.moving)
      const isDragging = Boolean(mState.dragging)
      const isAirborne = Boolean(mState.airborne)
      const velX = Number.isFinite(Number(mState.velocityX)) ? clamp(Number(mState.velocityX), -3000, 3000) : 0
      const velY = Number.isFinite(Number(mState.velocityY)) ? clamp(Number(mState.velocityY), -3000, 3000) : 0
      const targetPetting = Number.isFinite(Number(mState.petting)) ? clamp(Number(mState.petting), 0, 1) : 0
      const targetDizzy = Number.isFinite(Number(mState.dizzy)) ? clamp(Number(mState.dizzy), 0, 1) : 0
      const rawImpact = Number.isFinite(Number(mState.landingImpact)) ? clamp(Number(mState.landingImpact), 0, 2) : 0
      const rawPosture = typeof mState.posture === 'string' ? mState.posture.trim().toLowerCase() : ''
      const posture = VALID_POSTURES.has(rawPosture) ? rawPosture : 'standing'
      const rawEdgeSide = typeof mState.edgeSide === 'string' ? mState.edgeSide.trim().toLowerCase() : ''
      const edgeSide = VALID_EDGE_SIDES.has(rawEdgeSide) ? rawEdgeSide : ''
      const moodEnergy = isFiniteInput(mState.moodEnergy) ? clamp(Number(mState.moodEnergy), -1, 1) : 0
      const posMood = moodEnergy > 0 ? moodEnergy : 0
      const negMood = moodEnergy < 0 ? -moodEnergy : 0
      const inwardEdgeSign = edgeSide === 'left' ? 1 : (edgeSide === 'right' ? -1 : 0)

      const rawTuning = physicsTuning && typeof physicsTuning === 'object' ? physicsTuning : {}
      const tuningStiffnessScale = isFiniteInput(rawTuning.stiffnessScale) ? clamp(Number(rawTuning.stiffnessScale), 0.25, 3) : 1
      const tuningDampingScale = isFiniteInput(rawTuning.dampingScale) ? clamp(Number(rawTuning.dampingScale), 0.25, 3) : 1
      const tuningGravityScale = isFiniteInput(rawTuning.gravityScale) ? clamp(Number(rawTuning.gravityScale), 0, 2.5) : 1
      const tuningWindStrength = isFiniteInput(rawTuning.windStrength) ? clamp(Number(rawTuning.windStrength), -2, 2) : 0

      const activeOverlayTracks = []
      if (Array.isArray(overlayTracks) && overlayTracks.length > 0) {
        for (const track of overlayTracks) {
          if (!track || typeof track !== 'object') continue
          const overlayAnim = track.actionId ? rig.animations?.[track.actionId] : null
          if (!overlayAnim) continue
          const rawWeight = track.weight === undefined || track.weight === null ? 1 : Number(track.weight)
          if (!Number.isFinite(rawWeight) || rawWeight <= 0) continue
          const weight = clamp(rawWeight, 0, 1)
          const blendMode = track.blendMode === 'additive' ? 'additive' : 'override'
          const rawTrackTime = track.timeMs === undefined || track.timeMs === null ? safeTimeMs : Number(track.timeMs)
          const ovTimeMs = resolveClipTime(overlayAnim, Number.isFinite(rawTrackTime) ? rawTrackTime : safeTimeMs)
          const interp = overlayAnim.interpolation || 'linear'
          const boneMaskList = Array.isArray(track.boneMask) && track.boneMask.length > 0
            ? track.boneMask
            : (Array.isArray(overlayAnim.boneMask) && overlayAnim.boneMask.length > 0
                ? overlayAnim.boneMask
                : Object.keys(overlayAnim.bones || {}))
          const paramMaskList = Array.isArray(track.paramMask) && track.paramMask.length > 0
            ? track.paramMask
            : (Array.isArray(overlayAnim.paramMask) && overlayAnim.paramMask.length > 0
                ? overlayAnim.paramMask
                : Object.keys(overlayAnim.parameters || {}))
          activeOverlayTracks.push({
            actionId: track.actionId,
            anim: overlayAnim,
            weight,
            blendMode,
            clipTimeMs: ovTimeMs,
            interp,
            boneMask: new Set(boneMaskList),
            paramMask: new Set(paramMaskList)
          })
        }
      }

      if (rawImpact > 0) {
        motionDynamics.squashDisp = clamp(motionDynamics.squashDisp - rawImpact * 0.04, -0.14, 0.14)
        motionDynamics.squashVel = clamp(motionDynamics.squashVel - rawImpact * 2.55, -8, 8)
      }
      if (motionDynamics.squashDisp !== 0 || motionDynamics.squashVel !== 0) {
        const subSteps = Math.max(1, Math.min(120, Math.ceil(effectiveDtMs / 16.67)))
        const subDt = effectiveDtSec / subSteps
        const springK = 220
        const springDamp = 10
        for (let s = 0; s < subSteps; s += 1) {
          const acc = -springK * motionDynamics.squashDisp - springDamp * motionDynamics.squashVel
          motionDynamics.squashVel += acc * subDt
          motionDynamics.squashDisp += motionDynamics.squashVel * subDt
        }
        motionDynamics.squashDisp = clamp(motionDynamics.squashDisp, -0.14, 0.14)
        if (Math.abs(motionDynamics.squashDisp) < 0.001 && Math.abs(motionDynamics.squashVel) < 0.01) {
          motionDynamics.squashDisp = 0
          motionDynamics.squashVel = 0
        }
      }

      const targetDragTilt = isDragging ? clamp(-18 * Math.tanh(velX / 90), -18, 18) : 0
      const targetDragElong = isDragging ? 1 : 0
      const dragAlpha = 1 - Math.exp(-effectiveDtSec * 16)
      motionDynamics.dragTiltDeg += (targetDragTilt - motionDynamics.dragTiltDeg) * dragAlpha
      motionDynamics.dragElongation += (targetDragElong - motionDynamics.dragElongation) * dragAlpha
      if (!isDragging && Math.abs(motionDynamics.dragTiltDeg) < 0.02) motionDynamics.dragTiltDeg = 0
      if (!isDragging && motionDynamics.dragElongation < 0.002) motionDynamics.dragElongation = 0

      if (targetPetting > 0) {
        const petAlpha = 1 - Math.exp(-effectiveDtSec * 18)
        motionDynamics.pettingLevel += (targetPetting - motionDynamics.pettingLevel) * petAlpha
      } else {
        motionDynamics.pettingLevel *= Math.exp(-effectiveDtSec * 5)
        if (motionDynamics.pettingLevel < 0.004) motionDynamics.pettingLevel = 0
      }
      const petLevel = clamp(motionDynamics.pettingLevel, 0, 1)

      if (targetDizzy > 0) {
        motionDynamics.dizzyLevel = targetDizzy
      } else {
        motionDynamics.dizzyLevel *= Math.exp(-effectiveDtSec * 1.1)
        if (motionDynamics.dizzyLevel < 0.004) motionDynamics.dizzyLevel = 0
      }
      const dizzyLevel = clamp(motionDynamics.dizzyLevel, 0, 1)

      const airborneStretch = (isAirborne && !isDragging)
        ? 1 + clamp(-velY / 1800, -0.06, 0.08)
        : 1
      const squashScaleY = clamp(clamp(1 + motionDynamics.squashDisp, 0.82, 1.18) * airborneStretch, 0.78, 1.24)
      const squashScaleX = clamp(clamp(1 - motionDynamics.squashDisp * (0.10 / 0.14), 0.88, 1.12) / airborneStretch, 0.82, 1.18)
      const dragScaleY = 1 + 0.04 * motionDynamics.dragElongation
      const dragScaleX = 1 - 0.015 * motionDynamics.dragElongation

      const params = {}
      for (const p of rig.parameters || []) params[p.id] = p.default

      // Ambient breath
      if (Object.hasOwn(params, 'ParamBreath')) {
        const breathRate = posture === 'sleeping' ? 0.95 : 1.9
        params.ParamBreath = 0.5 + 0.5 * Math.sin((safeTimeMs / 1000) * breathRate)
      }

      // Gaze & mouth lip-sync (with optional hierarchical headLookAt and vowel hint)
      const eyeLx = clamp(Number(lookAtX) || 0, -1, 1)
      const eyeLy = clamp(Number(lookAtY) || 0, -1, 1)
      const resolvedHeadLx = isFiniteInput(headLookAtX) ? clamp(Number(headLookAtX), -1, 1) : eyeLx
      const resolvedHeadLy = isFiniteInput(headLookAtY) ? clamp(Number(headLookAtY), -1, 1) : eyeLy
      if (lookAtEnabled !== false) {
        if (Object.hasOwn(params, 'ParamAngleX')) params.ParamAngleX += resolvedHeadLx * 24
        if (Object.hasOwn(params, 'ParamAngleY')) params.ParamAngleY += resolvedHeadLy * 18
        if (Object.hasOwn(params, 'ParamEyeBallX')) params.ParamEyeBallX = eyeLx
        if (Object.hasOwn(params, 'ParamEyeBallY')) params.ParamEyeBallY = eyeLy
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

      const firedEvents = []
      const normalizedActionId = String(actionId || '')
      if (normalizedActionId !== lastEventActionId) {
        lastEventActionId = normalizedActionId
        lastEventClipTimeMs = null
      }
      if (anim && Array.isArray(anim.events) && anim.events.length > 0) {
        const durMs = Math.max(1, Number(anim.durationMs) || 1)
        const prevTime = lastEventClipTimeMs
        const sortedEvents = anim.events
          .filter((ev) => ev && Number.isFinite(Number(ev.timeMs)))
          .slice()
          .sort((a, b) => Number(a.timeMs) - Number(b.timeMs))
        if (prevTime === null) {
          for (const ev of sortedEvents) {
            const evT = Number(ev.timeMs)
            if (evT >= 0 && evT <= clipTime) firedEvents.push({ ...ev })
          }
        } else if (clipTime !== prevTime) {
          if (clipTime > prevTime) {
            for (const ev of sortedEvents) {
              const evT = Number(ev.timeMs)
              if (evT > prevTime && evT <= clipTime) firedEvents.push({ ...ev })
            }
          } else if (anim.loop) {
            for (const ev of sortedEvents) {
              const evT = Number(ev.timeMs)
              if (evT > prevTime && evT <= durMs) firedEvents.push({ ...ev })
            }
            for (const ev of sortedEvents) {
              const evT = Number(ev.timeMs)
              if (evT >= 0 && evT <= clipTime) firedEvents.push({ ...ev })
            }
          }
        }
        lastEventClipTimeMs = clipTime
      } else {
        lastEventClipTimeMs = anim ? clipTime : null
      }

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

      // Expression layer overrides (with optional smooth crossfade & intensity scaling)
      const exprIntensity = isFiniteInput(expressionIntensity) ? clamp(Number(expressionIntensity), 0, 1) : 1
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
          const targetVal = lerp(prevVal, nextVal, exprAlpha)
          params[paramId] = exprIntensity === 1 ? targetVal : lerp(baseVal, targetVal, exprIntensity)
        }
      } else {
        if (exprDef?.parameters) {
          for (const [paramId, val] of Object.entries(exprDef.parameters)) {
            exprDrivenParams.add(paramId)
            const baseVal = Number(params[paramId] ?? 0)
            const targetVal = Number(val)
            params[paramId] = exprIntensity === 1 ? targetVal : lerp(baseVal, targetVal, exprIntensity)
          }
        }
        const microPreset = MICRO_EXPRESSION_PRESETS[String(expression || '').toLowerCase()]
        if (microPreset) {
          for (const paramId of microKeys) {
            if (Object.hasOwn(params, paramId) && !exprDrivenParams.has(paramId)) {
              const baseVal = Number(params[paramId] ?? 0)
              const targetVal = microPreset[paramId]
              params[paramId] = exprIntensity === 1 ? targetVal : lerp(baseVal, targetVal, exprIntensity)
            }
          }
        }
      }

      const safeOverlayExprDefs = []
      if (Array.isArray(overlayExpressions) && overlayExpressions.length > 0) {
        const seenOvExpr = new Set()
        for (const rawOv of overlayExpressions) {
          if (safeOverlayExprDefs.length >= 8) break
          const ovName = typeof rawOv === 'string' ? rawOv.trim() : ''
          if (!ovName || ovName === expression || FORBIDDEN_POSE_KEYS.has(ovName) || seenOvExpr.has(ovName)) continue
          seenOvExpr.add(ovName)
          const ovDef = rig.expressions && Object.hasOwn(rig.expressions, ovName) ? rig.expressions[ovName] : null
          if (ovDef) safeOverlayExprDefs.push({ name: ovName, def: ovDef })
        }
      }
      for (const { def: ovDef } of safeOverlayExprDefs) {
        if (ovDef?.parameters) {
          for (const [paramId, val] of Object.entries(ovDef.parameters)) {
            if (FORBIDDEN_POSE_KEYS.has(paramId)) continue
            exprDrivenParams.add(paramId)
            const baseVal = Number(params[paramId] ?? 0)
            const targetVal = Number(val)
            params[paramId] = exprIntensity === 1 ? targetVal : lerp(baseVal, targetVal, exprIntensity)
          }
        }
      }

      // Overlay parameter blending (after base animation/expression sampling and before explicit parameterOverrides)
      const overlayDrivenParams = new Set()
      for (const ov of activeOverlayTracks) {
        if (!ov.anim.parameters) continue
        for (const paramId of ov.paramMask) {
          if (!Object.hasOwn(params, paramId)) continue
          const pTrack = ov.anim.parameters[paramId]
          const isArrayTrack = Array.isArray(pTrack) && pTrack.length > 0
          const isScalarTrack = !Array.isArray(pTrack) && isFiniteInput(pTrack)
          if (!isArrayTrack && !isScalarTrack) continue
          const oVal = isArrayTrack
            ? sampleScalarTrack(pTrack, ov.clipTimeMs, 'value', params[paramId], ov.interp)
            : Number(pTrack)
          const paramDef = paramById.get(paramId)
          const minV = paramDef ? paramDef.min : -Infinity
          const maxV = paramDef ? paramDef.max : Infinity
          if (ov.blendMode === 'additive') {
            const defVal = paramDef?.default ?? 0
            params[paramId] = clamp((Number(params[paramId]) || 0) + (oVal - defVal) * ov.weight, minV, maxV)
          } else {
            params[paramId] = clamp(lerp(Number(params[paramId]) || 0, oVal, ov.weight), minV, maxV)
          }
          overlayDrivenParams.add(paramId)
        }
      }

      if (posture === 'sleeping') {
        if (Object.hasOwn(params, 'ParamEyeLOpen')) params.ParamEyeLOpen = 0.08
        if (Object.hasOwn(params, 'ParamEyeROpen')) params.ParamEyeROpen = 0.08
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

      // Locomotion velocity lean
      const localMoveVelX = isMoving ? velX * facingSign : 0
      if (isMoving && Math.abs(localMoveVelX) > 1) {
        const leanBody = clamp(5 * Math.tanh(localMoveVelX / 120), -6, 6)
        const leanHead = clamp(4 * Math.tanh(localMoveVelX / 140), -5, 5)
        if (Object.hasOwn(params, 'ParamBodyAngleX') && !overrideKeys.has('ParamBodyAngleX') && !clipDrivenParams.has('ParamBodyAngleX') && !overlayDrivenParams.has('ParamBodyAngleX')) {
          const def = paramById.get('ParamBodyAngleX')
          params.ParamBodyAngleX = clamp((Number(params.ParamBodyAngleX) || 0) + leanBody, def ? def.min : -10, def ? def.max : 10)
        }
        if (Object.hasOwn(params, 'ParamAngleX') && !overrideKeys.has('ParamAngleX') && !clipDrivenParams.has('ParamAngleX') && !overlayDrivenParams.has('ParamAngleX')) {
          const def = paramById.get('ParamAngleX')
          params.ParamAngleX = clamp((Number(params.ParamAngleX) || 0) + leanHead, def ? def.min : -30, def ? def.max : 30)
        }
      }

      // Posture & edgeSide parameter modulation (respecting explicit parameterOverrides)
      if (posture === 'sleeping') {
        if (Object.hasOwn(params, 'ParamAngleY') && !overrideKeys.has('ParamAngleY') && !clipDrivenParams.has('ParamAngleY') && !overlayDrivenParams.has('ParamAngleY')) {
          const def = paramById.get('ParamAngleY')
          const sleepPitch = -10 + 2.5 * Math.sin((safeTimeMs / 1000) * 0.95)
          params.ParamAngleY = clamp((Number(params.ParamAngleY) || 0) + sleepPitch, def ? def.min : -25, def ? def.max : 25)
        }
      } else if (posture === 'peeking') {
        const peekInward = inwardEdgeSign !== 0 ? inwardEdgeSign : facingSign
        const peekDir = peekInward * facingSign
        if (edgeSide === 'bottom') {
          if (Object.hasOwn(params, 'ParamAngleY') && !overrideKeys.has('ParamAngleY') && !clipDrivenParams.has('ParamAngleY') && !overlayDrivenParams.has('ParamAngleY')) {
            const def = paramById.get('ParamAngleY')
            params.ParamAngleY = clamp((Number(params.ParamAngleY) || 0) + 6, def ? def.min : -25, def ? def.max : 25)
          }
          if (lookAtEnabled !== false && Object.hasOwn(params, 'ParamEyeBallY') && !overrideKeys.has('ParamEyeBallY')) {
            params.ParamEyeBallY = clamp((Number(params.ParamEyeBallY) || 0) + 0.2 * (1 - Math.abs(eyeLy)), -1, 1)
          }
        } else {
          if (Object.hasOwn(params, 'ParamAngleZ') && !overrideKeys.has('ParamAngleZ') && !clipDrivenParams.has('ParamAngleZ') && !overlayDrivenParams.has('ParamAngleZ')) {
            const def = paramById.get('ParamAngleZ')
            params.ParamAngleZ = clamp((Number(params.ParamAngleZ) || 0) + peekDir * 8, def ? def.min : -15, def ? def.max : 15)
          }
          if (Object.hasOwn(params, 'ParamBodyAngleZ') && !overrideKeys.has('ParamBodyAngleZ') && !clipDrivenParams.has('ParamBodyAngleZ') && !overlayDrivenParams.has('ParamBodyAngleZ')) {
            const def = paramById.get('ParamBodyAngleZ')
            params.ParamBodyAngleZ = clamp((Number(params.ParamBodyAngleZ) || 0) + peekDir * 5, def ? def.min : -10, def ? def.max : 10)
          }
          if (Object.hasOwn(params, 'ParamAngleX') && !overrideKeys.has('ParamAngleX') && !clipDrivenParams.has('ParamAngleX') && !overlayDrivenParams.has('ParamAngleX')) {
            const def = paramById.get('ParamAngleX')
            params.ParamAngleX = clamp((Number(params.ParamAngleX) || 0) + peekDir * 7, def ? def.min : -30, def ? def.max : 30)
          }
          if (lookAtEnabled !== false && Object.hasOwn(params, 'ParamEyeBallX') && !overrideKeys.has('ParamEyeBallX')) {
            params.ParamEyeBallX = clamp((Number(params.ParamEyeBallX) || 0) + peekDir * 0.25 * (1 - Math.abs(eyeLx)), -1, 1)
          }
        }
      } else if (edgeSide !== '') {
        if (inwardEdgeSign !== 0) {
          const restDir = inwardEdgeSign * facingSign
          if (Object.hasOwn(params, 'ParamAngleX') && !overrideKeys.has('ParamAngleX') && !clipDrivenParams.has('ParamAngleX') && !overlayDrivenParams.has('ParamAngleX')) {
            const def = paramById.get('ParamAngleX')
            params.ParamAngleX = clamp((Number(params.ParamAngleX) || 0) + restDir * 4, def ? def.min : -30, def ? def.max : 30)
          }
          if (Object.hasOwn(params, 'ParamBodyAngleZ') && !overrideKeys.has('ParamBodyAngleZ') && !clipDrivenParams.has('ParamBodyAngleZ') && !overlayDrivenParams.has('ParamBodyAngleZ')) {
            const def = paramById.get('ParamBodyAngleZ')
            params.ParamBodyAngleZ = clamp((Number(params.ParamBodyAngleZ) || 0) + restDir * 2.5, def ? def.min : -10, def ? def.max : 10)
          }
          if (lookAtEnabled !== false && Object.hasOwn(params, 'ParamEyeBallX') && !overrideKeys.has('ParamEyeBallX')) {
            params.ParamEyeBallX = clamp((Number(params.ParamEyeBallX) || 0) + restDir * 0.18 * (1 - Math.abs(eyeLx)), -1, 1)
          }
        } else if (edgeSide === 'bottom') {
          if (Object.hasOwn(params, 'ParamAngleY') && !overrideKeys.has('ParamAngleY') && !clipDrivenParams.has('ParamAngleY') && !overlayDrivenParams.has('ParamAngleY')) {
            const def = paramById.get('ParamAngleY')
            params.ParamAngleY = clamp((Number(params.ParamAngleY) || 0) + 3, def ? def.min : -25, def ? def.max : 25)
          }
          if (lookAtEnabled !== false && Object.hasOwn(params, 'ParamEyeBallY') && !overrideKeys.has('ParamEyeBallY')) {
            params.ParamEyeBallY = clamp((Number(params.ParamEyeBallY) || 0) + 0.15 * (1 - Math.abs(eyeLy)), -1, 1)
          }
        }
      }

      // MoodEnergy micro-smile warmth / soft drop (always respecting explicit parameterOverrides)
      if (posMood > 0) {
        if (Object.hasOwn(params, 'ParamMouthForm') && !overrideKeys.has('ParamMouthForm') && activeLipLevel === 0) {
          const def = paramById.get('ParamMouthForm')
          params.ParamMouthForm = clamp((Number(params.ParamMouthForm) || 0) + posMood * 0.28, def ? def.min : -1, def ? def.max : 1)
        }
        if (Object.hasOwn(params, 'ParamCheek') && !overrideKeys.has('ParamCheek')) {
          const def = paramById.get('ParamCheek')
          params.ParamCheek = clamp(Math.max(Number(params.ParamCheek) || 0, posMood * 0.35), def ? def.min : 0, def ? def.max : 1)
        }
      } else if (negMood > 0) {
        if (Object.hasOwn(params, 'ParamMouthForm') && !overrideKeys.has('ParamMouthForm') && activeLipLevel === 0) {
          const def = paramById.get('ParamMouthForm')
          params.ParamMouthForm = clamp((Number(params.ParamMouthForm) || 0) - negMood * 0.15, def ? def.min : -1, def ? def.max : 1)
        }
      }

      // Head-petting expression elevation (respecting explicit parameterOverrides)
      if (petLevel > 0) {
        if (Object.hasOwn(params, 'ParamEyeLSmile') && !overrideKeys.has('ParamEyeLSmile')) {
          params.ParamEyeLSmile = clamp(Math.max(Number(params.ParamEyeLSmile) || 0, petLevel * 0.9), 0, 1)
        }
        if (Object.hasOwn(params, 'ParamEyeRSmile') && !overrideKeys.has('ParamEyeRSmile')) {
          params.ParamEyeRSmile = clamp(Math.max(Number(params.ParamEyeRSmile) || 0, petLevel * 0.9), 0, 1)
        }
        if (Object.hasOwn(params, 'ParamCheek') && !overrideKeys.has('ParamCheek')) {
          params.ParamCheek = clamp(Math.max(Number(params.ParamCheek) || 0, petLevel * 0.9), 0, 1)
        }
        if (Object.hasOwn(params, 'ParamAngleZ') && !overrideKeys.has('ParamAngleZ') && !clipDrivenParams.has('ParamAngleZ') && !overlayDrivenParams.has('ParamAngleZ')) {
          const def = paramById.get('ParamAngleZ')
          const petTilt = (Math.sin(safeTimeMs * 0.0045) * 5 + 3.5) * petLevel
          params.ParamAngleZ = clamp((Number(params.ParamAngleZ) || 0) + petTilt, def ? def.min : -15, def ? def.max : 15)
        }
        if (Object.hasOwn(params, 'ParamAngleY') && !overrideKeys.has('ParamAngleY') && !clipDrivenParams.has('ParamAngleY') && !overlayDrivenParams.has('ParamAngleY')) {
          const def = paramById.get('ParamAngleY')
          params.ParamAngleY = clamp((Number(params.ParamAngleY) || 0) + 2.5 * petLevel, def ? def.min : -25, def ? def.max : 25)
        }
      }

      // Dizzy spiral head & eyeball modulation (respecting explicit parameterOverrides)
      if (dizzyLevel > 0) {
        const tDizzy = safeTimeMs / 1000
        if (Object.hasOwn(params, 'ParamAngleX') && !overrideKeys.has('ParamAngleX')) {
          const def = paramById.get('ParamAngleX')
          params.ParamAngleX = clamp((Number(params.ParamAngleX) || 0) + 14 * Math.sin(tDizzy * 7.5) * dizzyLevel, def ? def.min : -30, def ? def.max : 30)
        }
        if (Object.hasOwn(params, 'ParamAngleY') && !overrideKeys.has('ParamAngleY')) {
          const def = paramById.get('ParamAngleY')
          params.ParamAngleY = clamp((Number(params.ParamAngleY) || 0) + 10 * Math.cos(tDizzy * 7.5) * dizzyLevel, def ? def.min : -25, def ? def.max : 25)
        }
        if (Object.hasOwn(params, 'ParamAngleZ') && !overrideKeys.has('ParamAngleZ')) {
          const def = paramById.get('ParamAngleZ')
          params.ParamAngleZ = clamp((Number(params.ParamAngleZ) || 0) + 9 * Math.sin(tDizzy * 5.2) * dizzyLevel, def ? def.min : -15, def ? def.max : 15)
        }
        if (Object.hasOwn(params, 'ParamEyeBallX') && !overrideKeys.has('ParamEyeBallX')) {
          params.ParamEyeBallX = clamp((Number(params.ParamEyeBallX) || 0) + Math.cos(tDizzy * 8.5) * 0.85 * dizzyLevel, -1, 1)
        }
        if (Object.hasOwn(params, 'ParamEyeBallY') && !overrideKeys.has('ParamEyeBallY')) {
          params.ParamEyeBallY = clamp((Number(params.ParamEyeBallY) || 0) + Math.sin(tDizzy * 8.5) * 0.85 * dizzyLevel, -1, 1)
        }
      }

      // Organic autonomous idle micro-life (head tilt waves, curious head-tilt pulses, deep-sigh breath)
      const isUnsteeredGaze = Math.abs(Number(lookAtX) || 0) < 0.08 && Math.abs(Number(lookAtY) || 0) < 0.08
      const isIdleMicroLifeActive =
        autonomousMicroLife !== false &&
        posture !== 'sleeping' &&
        String(actionId || '').toLowerCase() === 'idle' &&
        !isDragging &&
        !isMoving &&
        !isAirborne &&
        activeLipLevel === 0 &&
        isUnsteeredGaze &&
        dizzyLevel < 0.05
      const idleMoodAmp = 1 - negMood * 0.4
      let idleSighBoost = 0
      if (isIdleMicroLifeActive) {
        const tSec = safeTimeMs / 1000
        const curiousCycle = Math.floor(tSec / 6.8)
        const curiousDir = curiousCycle % 2 === 0 ? 1 : -1
        const curiousPhase = (((tSec % 6.8) + 6.8) % 6.8) / 6.8
        let curiousEnvelope = 0
        if (curiousPhase >= 0.35 && curiousPhase <= 0.78) {
          const w = (curiousPhase - 0.35) / 0.43
          if (w < 0.25) curiousEnvelope = smoothstep01(w / 0.25)
          else if (w <= 0.65) curiousEnvelope = 1
          else curiousEnvelope = 1 - smoothstep01((w - 0.65) / 0.35)
        }
        const sighPhase = (((tSec % 8.0) + 8.0) % 8.0) / 8.0
        if (sighPhase >= 0.65 && sighPhase <= 0.95) {
          const sw = (sighPhase - 0.65) / 0.30
          const sBell = Math.sin(Math.PI * sw)
          idleSighBoost = 0.35 * sBell * sBell
        }
        if (idleSighBoost > 0 && Object.hasOwn(params, 'ParamBreath') && !overrideKeys.has('ParamBreath') && !clipDrivenParams.has('ParamBreath') && !exprDrivenParams.has('ParamBreath') && !overlayDrivenParams.has('ParamBreath')) {
          params.ParamBreath = clamp((Number(params.ParamBreath) || 0) + idleSighBoost, 0, 1)
        }
        if (lookAtEnabled !== false) {
          if (Object.hasOwn(params, 'ParamAngleX') && !overrideKeys.has('ParamAngleX') && !clipDrivenParams.has('ParamAngleX') && !exprDrivenParams.has('ParamAngleX') && !overlayDrivenParams.has('ParamAngleX')) {
            const def = paramById.get('ParamAngleX')
            params.ParamAngleX = clamp((Number(params.ParamAngleX) || 0) + (2.2 * Math.sin(tSec * 0.37) + curiousDir * 1.8 * curiousEnvelope) * idleMoodAmp, def ? def.min : -30, def ? def.max : 30)
          }
          if (Object.hasOwn(params, 'ParamAngleY') && !overrideKeys.has('ParamAngleY') && !clipDrivenParams.has('ParamAngleY') && !exprDrivenParams.has('ParamAngleY') && !overlayDrivenParams.has('ParamAngleY')) {
            const def = paramById.get('ParamAngleY')
            params.ParamAngleY = clamp((Number(params.ParamAngleY) || 0) + (1.6 * Math.sin(tSec * 0.42) + 1.2 * curiousEnvelope) * idleMoodAmp, def ? def.min : -25, def ? def.max : 25)
          }
        }
        if (Object.hasOwn(params, 'ParamAngleZ') && !overrideKeys.has('ParamAngleZ') && !clipDrivenParams.has('ParamAngleZ') && !exprDrivenParams.has('ParamAngleZ') && !overlayDrivenParams.has('ParamAngleZ')) {
          const def = paramById.get('ParamAngleZ')
          const headTiltWave = (3.2 * Math.sin(tSec * 0.55) + 1.4 * Math.sin(tSec * 1.35) + curiousDir * 4.2 * curiousEnvelope) * idleMoodAmp
          params.ParamAngleZ = clamp((Number(params.ParamAngleZ) || 0) + headTiltWave, def ? def.min : -15, def ? def.max : 15)
        }
      }

      // 2.5D head-to-body follow-through when not explicitly driven by clip/expression/override
      if (
        Object.hasOwn(params, 'ParamBodyAngleX') &&
        !clipDrivenParams.has('ParamBodyAngleX') &&
        !exprDrivenParams.has('ParamBodyAngleX') &&
        !overlayDrivenParams.has('ParamBodyAngleX') &&
        !overrideKeys.has('ParamBodyAngleX')
      ) {
        const bodyXDef = paramById.get('ParamBodyAngleX')
        const minX = bodyXDef ? bodyXDef.min : -10
        const maxX = bodyXDef ? bodyXDef.max : 10
        const microBodyX = isIdleMicroLifeActive ? 1.2 * Math.sin((safeTimeMs / 1000) * 0.33) * idleMoodAmp : 0
        const hasBodyLookAt = lookAtEnabled !== false && isFiniteInput(bodyLookAtX)
        const bodyTargetX = hasBodyLookAt
          ? clamp(Number(bodyLookAtX), -1, 1) * 6 + ((Number(params.ParamAngleX) || 0) - resolvedHeadLx * 24) * 0.25
          : (Number(params.ParamAngleX) || 0) * 0.25
        params.ParamBodyAngleX = clamp(bodyTargetX + microBodyX, minX, maxX)
      }
      if (
        Object.hasOwn(params, 'ParamBodyAngleZ') &&
        !clipDrivenParams.has('ParamBodyAngleZ') &&
        !exprDrivenParams.has('ParamBodyAngleZ') &&
        !overlayDrivenParams.has('ParamBodyAngleZ') &&
        !overrideKeys.has('ParamBodyAngleZ')
      ) {
        const bodyZDef = paramById.get('ParamBodyAngleZ')
        const minZ = bodyZDef ? bodyZDef.min : -10
        const maxZ = bodyZDef ? bodyZDef.max : 10
        const microWeightShift = isIdleMicroLifeActive ? (1.8 * Math.sin((safeTimeMs / 1000) * 0.48) + 0.9 * Math.sin((safeTimeMs / 1000) * 0.23)) * idleMoodAmp : 0
        const existingBodyZ = posture === 'peeking' || edgeSide !== '' ? (Number(params.ParamBodyAngleZ) || 0) : 0
        params.ParamBodyAngleZ = clamp(existingBodyZ + (Number(params.ParamAngleZ) || 0) * 0.35 + microWeightShift, minZ, maxZ)
      }

      // Micro-expression coupling (eye smile squint & gentle mouth warmth)
      if (
        Object.hasOwn(params, 'ParamEyeLOpen') &&
        (Number(params.ParamEyeLSmile) || 0) > 0 &&
        !overrideKeys.has('ParamEyeLOpen') &&
        !overlayDrivenParams.has('ParamEyeLOpen') &&
        !(exprDef?.parameters && Object.hasOwn(exprDef.parameters, 'ParamEyeLOpen'))
      ) {
        const smileL = clamp(Number(params.ParamEyeLSmile) || 0, 0, 1)
        params.ParamEyeLOpen = clamp(Math.min(Number(params.ParamEyeLOpen), 1 - smileL * 0.28), 0, 1)
      }
      if (
        Object.hasOwn(params, 'ParamEyeROpen') &&
        (Number(params.ParamEyeRSmile) || 0) > 0 &&
        !overrideKeys.has('ParamEyeROpen') &&
        !overlayDrivenParams.has('ParamEyeROpen') &&
        !(exprDef?.parameters && Object.hasOwn(exprDef.parameters, 'ParamEyeROpen'))
      ) {
        const smileR = clamp(Number(params.ParamEyeRSmile) || 0, 0, 1)
        params.ParamEyeROpen = clamp(Math.min(Number(params.ParamEyeROpen), 1 - smileR * 0.28), 0, 1)
      }
      if (
        Object.hasOwn(params, 'ParamMouthForm') &&
        !clipDrivenParams.has('ParamMouthForm') &&
        !exprDrivenParams.has('ParamMouthForm') &&
        !overlayDrivenParams.has('ParamMouthForm') &&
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
        (breathOffset !== 0 || posture === 'sleeping') &&
        Object.hasOwn(params, 'ParamBodyAngleY') &&
        !clipDrivenParams.has('ParamBodyAngleY') &&
        !exprDrivenParams.has('ParamBodyAngleY') &&
        !overlayDrivenParams.has('ParamBodyAngleY') &&
        !overrideKeys.has('ParamBodyAngleY')
      ) {
        const bodyYDef = paramById.get('ParamBodyAngleY')
        const minY = bodyYDef ? bodyYDef.min : -10
        const maxY = bodyYDef ? bodyYDef.max : 10
        const breathGain = posture === 'sleeping' ? 2.2 : 1.5
        params.ParamBodyAngleY = clamp((Number(params.ParamBodyAngleY) || 0) + breathOffset * breathGain + idleSighBoost * 1.4, minY, maxY)
      }

      // Active skins set for skin-scoped constraints (transform, ik, path, physics)
      const validMultiSkins = Array.isArray(skins)
        ? skins.filter((s) => typeof s === 'string' && s.trim() && !FORBIDDEN_POSE_KEYS.has(s.trim()) && rig.skins && Object.hasOwn(rig.skins, s.trim())).map((s) => s.trim())
        : []
      const explicitSkin = typeof skin === 'string' ? skin.trim() : ''
      const rawEffectiveSkin = validMultiSkins.length > 0
        ? validMultiSkins[0]
        : ((explicitSkin && !FORBIDDEN_POSE_KEYS.has(explicitSkin))
          ? explicitSkin
          : (typeof rig.activeSkin === 'string' && rig.activeSkin && !FORBIDDEN_POSE_KEYS.has(rig.activeSkin)
              ? rig.activeSkin
              : (typeof rig.skin === 'string' && rig.skin && !FORBIDDEN_POSE_KEYS.has(rig.skin) ? rig.skin : '')))
      const activeSkinName = rawEffectiveSkin
      const activeSkinSet = new Set(['default'])
      if (validMultiSkins.length > 0) {
        for (const sn of validMultiSkins) activeSkinSet.add(sn)
      } else if (activeSkinName) {
        activeSkinSet.add(activeSkinName)
      }

      // Multi-segment spring-damper physics chains
      const resolvedPhysics = {}
      const boneExtraRotation = new Map()
      if (physicsEnabled === false) {
        resetPhysicsState()
        for (const chain of rig.physics || []) {
          const st = physicsState.get(chain.id)
          if (chain.mode === 'spine42') {
            resolvedPhysics[chain.id] = { angle: 0, swayX: 0, swayY: 0 }
          } else {
            resolvedPhysics[chain.id] = {
              angle: 0,
              swayX: 0,
              ...(st.segments.length > 1
                ? { segments: st.segments.map(() => ({ angle: 0, swayX: 0 })) }
                : {})
            }
          }
        }
      } else {
        const moodMotionGain = 1 - negMood * 0.45
        for (const chain of rig.physics || []) {
          if (chain.mode === 'spine42') continue
          if (!isConstraintActiveForSkins(chain, activeSkinSet)) continue
          const st = physicsState.get(chain.id)
          const animPhys = sampleAnimPhysicsConstraint(anim, clipTime, chain)
          const prevPhys = prevAnim && fadeAlpha < 1 ? sampleAnimPhysicsConstraint(prevAnim, prevClipTime, chain) : null
          const physWind = animPhys?.wind != null
            ? (prevPhys?.wind != null ? lerp(prevPhys.wind, animPhys.wind, fadeAlpha) : animPhys.wind)
            : (prevPhys?.wind ?? null)
          const physGravity = animPhys?.gravity != null
            ? (prevPhys?.gravity != null ? lerp(prevPhys.gravity, animPhys.gravity, fadeAlpha) : animPhys.gravity)
            : (prevPhys?.gravity ?? null)
          const physStrength = animPhys?.strength != null
            ? (prevPhys?.strength != null ? lerp(prevPhys.strength, animPhys.strength, fadeAlpha) : animPhys.strength)
            : (prevPhys?.strength ?? null)
          const physDamping = animPhys?.damping != null
            ? (prevPhys?.damping != null ? lerp(prevPhys.damping, animPhys.damping, fadeAlpha) : animPhys.damping)
            : (prevPhys?.damping ?? null)
          const physMix = animPhys?.mix != null
            ? clamp(prevPhys?.mix != null ? lerp(prevPhys.mix, animPhys.mix, fadeAlpha) : animPhys.mix, 0, 1)
            : (prevPhys?.mix != null ? clamp(prevPhys.mix, 0, 1) : 1)
          const maxDeg = Math.max(1, Number(chain.maxAngleDeg) || 25)
          const baseStiffness = physStrength != null ? Math.max(1, Math.min(120, physStrength * 0.55)) : Math.max(1, Number(chain.stiffness) || 22)
          const stiffness = baseStiffness * tuningStiffnessScale
          const rawDamp = physDamping != null ? physDamping : (Number(chain.damping) || 0.35)
          const baseDamping = clamp(rawDamp * tuningDampingScale, 0.05, 1)
          const damping = negMood > 0 ? clamp(baseDamping * (1 + negMood * 0.35), 0.05, 1) : baseDamping
          const gravity = physGravity != null ? physGravity : (Number.isFinite(Number(chain.gravity)) ? Number(chain.gravity) : 1)
          const effectiveGravity = tuningGravityScale === 1
            ? Math.max(0.25, Math.abs(gravity))
            : Math.max(0.15, Math.abs(gravity * tuningGravityScale))
          const windScale = Number.isFinite(Number(chain.windScale)) ? Number(chain.windScale) : 0
          let rootTargetInput = 0
          for (const inp of chain.inputParams || []) {
            rootTargetInput += (Number(params[inp.id]) || 0) * (Number(inp.weight) || 0)
          }
          rootTargetInput += clamp(Number(impulseX) || 0, -30, 30) * 0.45 * moodMotionGain
          const localDragVelX = isDragging ? velX * facingSign : 0
          const dragChainTarget = isDragging ? -18 * Math.tanh(localDragVelX / 110) * moodMotionGain : 0
          const moveChainTarget = isMoving ? -16 * Math.tanh(localMoveVelX / 140) * moodMotionGain : 0
          const tSecPhys = safeTimeMs / 1000
          const isEarOrTail = /ear|tail/i.test(String(chain.id || ''))
          const earTailMoodScale = isEarOrTail && posMood > 0 ? (1 + posMood * 0.45) : 1
          const microTwitch = isIdleMicroLifeActive && isEarOrTail
            ? Math.pow(Math.max(0, Math.sin(tSecPhys * 1.15) * Math.sin(tSecPhys * 2.9)), 6) * 8.5 * earTailMoodScale * moodMotionGain
            : 0
          const happyEarTailWave = isEarOrTail && posMood > 0 && posture !== 'sleeping'
            ? posMood * Math.sin(tSecPhys * 4.2) * 3.5
            : 0
          const pettingEarSway = petLevel > 0 && /ear/i.test(String(chain.id || ''))
            ? Math.sin(tSecPhys * 9) * 8 * petLevel
            : 0
          const dizzyWhipX = dizzyLevel > 0 ? Math.sin(tSecPhys * 9.5) * 18 * dizzyLevel : 0
          const dizzyWhipY = dizzyLevel > 0 ? Math.cos(tSecPhys * 9.5) * 8 * dizzyLevel : 0
          rootTargetInput += dragChainTarget + moveChainTarget + microTwitch + happyEarTailWave + pettingEarSway + dizzyWhipX
          if (physWind != null) {
            rootTargetInput += clamp(physWind * 0.45, -40, 40) * moodMotionGain
          } else if (windScale !== 0) {
            rootTargetInput += windScale * Math.sin(safeTimeMs * 0.0023) * 4 * moodMotionGain
          }
          const tuningWindForce = tuningWindStrength !== 0
            ? tuningWindStrength * (windScale || 0.6) * (6 + 4 * Math.sin(safeTimeMs * 0.0021))
            : 0
          rootTargetInput += tuningWindForce
          const landingVertPulse = rawImpact > 0 ? rawImpact * 14 * moodMotionGain : 0
          const dragVertPulse = isDragging ? clamp(-velY * 0.05, -10, 10) * moodMotionGain : 0
          const airborneVertPulse = (isAirborne && !isDragging) ? clamp(-velY * 0.05, -12, 12) * moodMotionGain : 0

          let angleSum = 0
          for (let sIdx = 0; sIdx < st.segments.length; sIdx += 1) {
            const seg = st.segments[sIdx]
            const segWindPhase = sIdx > 0 && tuningWindForce !== 0
              ? tuningWindForce * 0.15 * Math.exp(-sIdx * 0.35) * (0.7 + 0.3 * Math.sin(safeTimeMs * 0.0021 - sIdx * 0.6))
              : 0
            const segTarget = sIdx === 0
              ? rootTargetInput
              : st.segments[sIdx - 1].angle * 0.85 + st.segments[sIdx - 1].velocity * 0.02 + segWindPhase
            const segStiffness = stiffness * (1 + sIdx * 0.15) * effectiveGravity
            const accel = -segStiffness * (seg.angle - segTarget) - damping * 14 * seg.velocity + (Number(impulseY) || 0) * 0.1 * moodMotionGain + landingVertPulse + dragVertPulse + airborneVertPulse + dizzyWhipY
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
              boneExtraRotation.set(bid, (boneExtraRotation.get(bid) || 0) + seg.angle * physMix)
            }
          }

          st.angle = clamp((angleSum / st.segments.length) * physMix, -maxDeg, maxDeg)
          st.velocity = st.segments[0].velocity
          st.swayX = Math.sin(st.angle * DEG_TO_RAD) * 28
          resolvedPhysics[chain.id] = {
            angle: st.angle,
            swayX: st.swayX,
            ...(st.segments.length > 1
              ? { segments: st.segments.map((seg) => ({ angle: seg.angle * physMix, swayX: seg.swayX * physMix })) }
              : {})
          }
          if (chain.boneId && (!Array.isArray(chain.boneIds) || !chain.boneIds.includes(chain.boneId))) {
            boneExtraRotation.set(chain.boneId, (boneExtraRotation.get(chain.boneId) || 0) + st.angle)
          }
        }
      }

      // Pose bones local
      const hasRootBone = boneById.has('root')
      const hasTorsoBone = boneById.has('torso')
      const hasPelvisBone = boneById.has('pelvis')
      const dragTiltTargetBoneId = hasRootBone ? 'root' : (hasTorsoBone ? 'torso' : '')
      const strideBobBoneId = hasPelvisBone ? 'pelvis' : (hasTorsoBone ? 'torso' : '')
      const peekLeanBoneId = hasPelvisBone ? 'pelvis' : (hasTorsoBone ? 'torso' : (hasRootBone ? 'root' : ''))
      const strideBobIntensity = isMoving ? clamp(Math.abs(velX) / 80, 0.25, 1) * (1 - negMood * 0.35) : 0
      const boneLocalPose = new Map()
      for (const bone of boneOrder) {
        const track = anim?.bones?.[bone.id]
        const nextRot = track?.rotate ? sampleScalarTrack(track.rotate, clipTime, 'angle', 0, animInterp) : 0
        const [nextTxU, nextTyU] = track?.translate ? sampleTranslateTrack(track.translate, clipTime, animInterp, 0, 0) : [0, 0]
        const nextTx = nextTxU + (track?.translateX ? sampleScalarTrack(track.translateX, clipTime, 'value', 0, animInterp) : 0)
        const nextTy = nextTyU + (track?.translateY ? sampleScalarTrack(track.translateY, clipTime, 'value', 0, animInterp) : 0)
        const [nextSxU, nextSyU] = track?.scale ? sampleTranslateTrack(track.scale, clipTime, animInterp, 1, 1) : [1, 1]
        const nextSx = nextSxU * (track?.scaleX ? sampleScalarTrack(track.scaleX, clipTime, 'value', 1, animInterp) : 1)
        const nextSy = nextSyU * (track?.scaleY ? sampleScalarTrack(track.scaleY, clipTime, 'value', 1, animInterp) : 1)
        const [nextShXU, nextShYU] = track?.shear ? sampleTranslateTrack(track.shear, clipTime, animInterp, 0, 0) : [0, 0]
        const nextShX = nextShXU + (track?.shearX ? sampleScalarTrack(track.shearX, clipTime, 'value', 0, animInterp) : 0)
        const nextShY = nextShYU + (track?.shearY ? sampleScalarTrack(track.shearY, clipTime, 'value', 0, animInterp) : 0)

        let rotTrack = nextRot
        let txOffset = nextTx
        let tyOffset = nextTy
        let sxMul = nextSx
        let syMul = nextSy
        let shXOffset = nextShX
        let shYOffset = nextShY

        if (prevAnim && fadeAlpha < 1) {
          const prevTrack = prevAnim.bones?.[bone.id]
          const prevRot = prevTrack?.rotate ? sampleScalarTrack(prevTrack.rotate, prevClipTime, 'angle', 0, prevAnimInterp) : 0
          const [prevTxU, prevTyU] = prevTrack?.translate ? sampleTranslateTrack(prevTrack.translate, prevClipTime, prevAnimInterp, 0, 0) : [0, 0]
          const prevTx = prevTxU + (prevTrack?.translateX ? sampleScalarTrack(prevTrack.translateX, prevClipTime, 'value', 0, prevAnimInterp) : 0)
          const prevTy = prevTyU + (prevTrack?.translateY ? sampleScalarTrack(prevTrack.translateY, prevClipTime, 'value', 0, prevAnimInterp) : 0)
          const [prevSxU, prevSyU] = prevTrack?.scale ? sampleTranslateTrack(prevTrack.scale, prevClipTime, prevAnimInterp, 1, 1) : [1, 1]
          const prevSx = prevSxU * (prevTrack?.scaleX ? sampleScalarTrack(prevTrack.scaleX, prevClipTime, 'value', 1, prevAnimInterp) : 1)
          const prevSy = prevSyU * (prevTrack?.scaleY ? sampleScalarTrack(prevTrack.scaleY, prevClipTime, 'value', 1, prevAnimInterp) : 1)
          const [prevShXU, prevShYU] = prevTrack?.shear ? sampleTranslateTrack(prevTrack.shear, prevClipTime, prevAnimInterp, 0, 0) : [0, 0]
          const prevShX = prevShXU + (prevTrack?.shearX ? sampleScalarTrack(prevTrack.shearX, prevClipTime, 'value', 0, prevAnimInterp) : 0)
          const prevShY = prevShYU + (prevTrack?.shearY ? sampleScalarTrack(prevTrack.shearY, prevClipTime, 'value', 0, prevAnimInterp) : 0)
          rotTrack = lerp(prevRot, nextRot, fadeAlpha)
          txOffset = lerp(prevTx, nextTx, fadeAlpha)
          tyOffset = lerp(prevTy, nextTy, fadeAlpha)
          sxMul = lerp(prevSx, nextSx, fadeAlpha)
          syMul = lerp(prevSy, nextSy, fadeAlpha)
          shXOffset = lerp(prevShX, nextShX, fadeAlpha)
          shYOffset = lerp(prevShY, nextShY, fadeAlpha)
        }

        let overlayHasRotate = false
        let overlayHasTranslate = false
        let overlayHasScale = false
        for (const ov of activeOverlayTracks) {
          if (!ov.boneMask.has(bone.id)) continue
          const oTrack = ov.anim.bones?.[bone.id]
          if (!oTrack) continue
          if (oTrack.rotate) {
            const oRot = sampleScalarTrack(oTrack.rotate, ov.clipTimeMs, 'angle', 0, ov.interp)
            rotTrack = ov.blendMode === 'additive' ? (rotTrack + oRot * ov.weight) : lerp(rotTrack, oRot, ov.weight)
            overlayHasRotate = true
          }
          if (oTrack.translate) {
            const [oTx, oTy] = sampleTranslateTrack(oTrack.translate, ov.clipTimeMs, ov.interp, 0, 0)
            if (ov.blendMode === 'additive') {
              txOffset += oTx * ov.weight
              tyOffset += oTy * ov.weight
            } else {
              txOffset = lerp(txOffset, oTx, ov.weight)
              tyOffset = lerp(tyOffset, oTy, ov.weight)
            }
            overlayHasTranslate = true
          }
          if (oTrack.scale) {
            const [oSx, oSy] = sampleTranslateTrack(oTrack.scale, ov.clipTimeMs, ov.interp, 1, 1)
            if (ov.blendMode === 'additive') {
              sxMul *= lerp(1, oSx, ov.weight)
              syMul *= lerp(1, oSy, ov.weight)
            } else {
              sxMul = lerp(sxMul, oSx, ov.weight)
              syMul = lerp(syMul, oSy, ov.weight)
            }
            overlayHasScale = true
          }
          if (oTrack.shear) {
            const [oShX, oShY] = sampleTranslateTrack(oTrack.shear, ov.clipTimeMs, ov.interp, 0, 0)
            if (ov.blendMode === 'additive') {
              shXOffset += oShX * ov.weight
              shYOffset += oShY * ov.weight
            } else {
              shXOffset = lerp(shXOffset, oShX, ov.weight)
              shYOffset = lerp(shYOffset, oShY, ov.weight)
            }
          }
        }

        if (posture === 'sitting' && !isAirborne) {
          if (bone.id === strideBobBoneId && !overlayHasTranslate) {
            tyOffset += 12
          }
          if (!track?.rotate && !overlayHasRotate) {
            if (bone.id === 'thigh_l') rotTrack -= 22
            else if (bone.id === 'shin_l') rotTrack -= 32
            else if (bone.id === 'thigh_r') rotTrack += 22
            else if (bone.id === 'shin_r') rotTrack += 32
          }
        } else if (posture === 'sleeping') {
          if (!track?.rotate && !overlayHasRotate) {
            if (bone.id === 'head') {
              rotTrack += 6 + 2 * Math.sin((safeTimeMs / 1000) * 0.95)
            } else if (bone.id === 'torso') {
              rotTrack += 1.5 * Math.sin((safeTimeMs / 1000) * 0.95)
            }
          }
        } else if (posture === 'peeking' && bone.id === peekLeanBoneId) {
          const peekInward = inwardEdgeSign !== 0 ? inwardEdgeSign : facingSign
          const peekDir = peekInward * facingSign
          if (edgeSide === 'bottom') {
            if (!overlayHasTranslate) tyOffset -= 6
          } else {
            if (!overlayHasTranslate) txOffset += peekDir * 8
            if (!track?.rotate && !overlayHasRotate) rotTrack += peekDir * 6
          }
        }

        const dragBoneTilt = bone.id === dragTiltTargetBoneId ? motionDynamics.dragTiltDeg * facingSign : 0
        const rotOffset = rotTrack + (boneExtraRotation.get(bone.id) || 0) + dragBoneTilt
        if (isMoving && bone.id === strideBobBoneId && !track?.translate && !overlayHasTranslate) {
          tyOffset -= Math.abs(Math.sin(safeTimeMs * 0.011)) * 2.5 * strideBobIntensity
        }
        if (
          rig.rigType === 'live2d-open' &&
          bone.id === 'torso' &&
          breathOffset !== 0 &&
          !track?.translate &&
          !track?.scale &&
          !overlayHasTranslate &&
          !overlayHasScale &&
          !(prevAnim && fadeAlpha < 1 && (prevAnim.bones?.[bone.id]?.translate || prevAnim.bones?.[bone.id]?.scale))
        ) {
          tyOffset -= breathOffset * 1.8
          syMul *= 1 + breathOffset * 0.015
        }
        boneLocalPose.set(bone.id, {
          x: (bone.x || 0) + txOffset,
          y: (bone.y || 0) + tyOffset,
          rotation: (bone.rotation || 0) + rotOffset,
          scaleX: (bone.scaleX ?? 1) * sxMul,
          scaleY: (bone.scaleY ?? 1) * syMul,
          shearX: (bone.shearX || 0) + shXOffset,
          shearY: (bone.shearY || 0) + shYOffset
        })
      }

      // Forward Kinematics
      const worldMatrices = new Map()
      const rebuildFk = () => {
        for (const bone of boneOrder) {
          const pose = boneLocalPose.get(bone.id)
          const parentM = bone.parentId ? worldMatrices.get(bone.parentId) : createMat2D()
          worldMatrices.set(bone.id, composeBoneWorldMatrix(parentM, pose, bone.inherit))
        }
      }
      const recomputeBonesAndDescendants = (rootIds) => {
        if (!rootIds || rootIds.length === 0) return
        const dirty = new Set(rootIds)
        for (const bone of boneOrder) {
          if (!dirty.has(bone.id) && !(bone.parentId && dirty.has(bone.parentId))) continue
          const pose = boneLocalPose.get(bone.id)
          if (!pose) continue
          const parentM = bone.parentId ? worldMatrices.get(bone.parentId) : createMat2D()
          worldMatrices.set(bone.id, composeBoneWorldMatrix(parentM, pose, bone.inherit))
          dirty.add(bone.id)
        }
      }
      const propagateChildrenOf = (rootIds) => {
        if (!rootIds || rootIds.length === 0) return
        const seed = new Set(rootIds)
        const dirty = new Set(rootIds)
        for (const bone of boneOrder) {
          if (seed.has(bone.id) || !bone.parentId || !dirty.has(bone.parentId)) continue
          const pose = boneLocalPose.get(bone.id)
          if (!pose) continue
          worldMatrices.set(bone.id, composeBoneWorldMatrix(worldMatrices.get(bone.parentId), pose, bone.inherit))
          dirty.add(bone.id)
        }
      }
      rebuildFk()

      const applySingleTransformConstraint = (tc, useScopedUpdate) => {
        if (!tc || !tc.targetBoneId) return
        if (!isConstraintActiveForSkins(tc, activeSkinSet)) return
        const targetWorld = worldMatrices.get(tc.targetBoneId)
        const targetPose = boneLocalPose.get(tc.targetBoneId)
        if (!targetWorld || !targetPose) return
        const sampledTc = sampleAnimTransformConstraint(anim, clipTime, tc)
        const prevTc = prevAnim && fadeAlpha < 1 ? sampleAnimTransformConstraint(prevAnim, prevClipTime, tc) : null
        const baseTX = tc.translateMix ?? 1
        const baseTY = tc.translateMixY ?? baseTX
        const baseSX = tc.scaleMix ?? 1
        const baseSY = tc.scaleMixY ?? baseSX
        const baseR = tc.rotateMix ?? 1
        const baseSh = tc.shearMix ?? 0
        const rMix = clamp(Number(sampledTc ? (prevTc ? lerp(prevTc.rotateMix, sampledTc.rotateMix, fadeAlpha) : sampledTc.rotateMix) : (prevTc ? lerp(prevTc.rotateMix, baseR, fadeAlpha) : baseR)), -2, 2)
        const tMixX = clamp(Number(sampledTc ? (prevTc ? lerp(prevTc.translateMix, sampledTc.translateMix, fadeAlpha) : sampledTc.translateMix) : (prevTc ? lerp(prevTc.translateMix, baseTX, fadeAlpha) : baseTX)), -2, 2)
        const tMixY = clamp(Number(sampledTc ? (prevTc ? lerp(prevTc.translateMixY, sampledTc.translateMixY, fadeAlpha) : sampledTc.translateMixY) : (prevTc ? lerp(prevTc.translateMixY, baseTY, fadeAlpha) : baseTY)), -2, 2)
        const sMixX = clamp(Number(sampledTc ? (prevTc ? lerp(prevTc.scaleMix, sampledTc.scaleMix, fadeAlpha) : sampledTc.scaleMix) : (prevTc ? lerp(prevTc.scaleMix, baseSX, fadeAlpha) : baseSX)), -2, 2)
        const sMixY = clamp(Number(sampledTc ? (prevTc ? lerp(prevTc.scaleMixY, sampledTc.scaleMixY, fadeAlpha) : sampledTc.scaleMixY) : (prevTc ? lerp(prevTc.scaleMixY, baseSY, fadeAlpha) : baseSY)), -2, 2)
        const shMix = clamp(Number(sampledTc ? (prevTc ? lerp(prevTc.shearMix, sampledTc.shearMix, fadeAlpha) : sampledTc.shearMix) : (prevTc ? lerp(prevTc.shearMix, baseSh, fadeAlpha) : baseSh)), -2, 2)
        const offRot = Number(tc.offsetRotation) || 0
        const offX = Number(tc.offsetX) || 0
        const offY = Number(tc.offsetY) || 0
        const offSx = Number(tc.offsetScaleX) || 0
        const offSy = Number(tc.offsetScaleY) || 0
        const offShY = Number(tc.offsetShearY) || 0
        const tDegWorld = Math.atan2(targetWorld[1], targetWorld[0]) * RAD_TO_DEG
        const tSxWorld = Math.hypot(targetWorld[0], targetWorld[1])
        const tSyWorld = Math.hypot(targetWorld[2], targetWorld[3])
        const touched = []
        for (const bId of tc.bones || []) {
          const bone = boneById.get(bId)
          const pose = boneLocalPose.get(bId)
          const bWorld = worldMatrices.get(bId)
          if (!bone || !pose || !bWorld) continue
          if (tc.local) {
            if (Math.abs(tMixX) > 1e-6) {
              const tx = tc.relative ? pose.x + targetPose.x + offX : targetPose.x + offX
              if (Number.isFinite(tx)) pose.x = pose.x + (tx - pose.x) * tMixX
            }
            if (Math.abs(tMixY) > 1e-6) {
              const ty = tc.relative ? pose.y + targetPose.y + offY : targetPose.y + offY
              if (Number.isFinite(ty)) pose.y = pose.y + (ty - pose.y) * tMixY
            }
            if (Math.abs(rMix) > 1e-6) {
              const tr = tc.relative ? pose.rotation + targetPose.rotation + offRot : targetPose.rotation + offRot
              if (Number.isFinite(tr)) {
                const dRot = ((((tr - pose.rotation) % 360) + 540) % 360) - 180
                pose.rotation += dRot * rMix
              }
            }
            if (Math.abs(sMixX) > 1e-6) {
              const tsx = tc.relative ? pose.scaleX * (targetPose.scaleX + offSx) : targetPose.scaleX + offSx
              if (Number.isFinite(tsx)) pose.scaleX = clamp(pose.scaleX + (tsx - pose.scaleX) * sMixX, -10, 10)
            }
            if (Math.abs(sMixY) > 1e-6) {
              const tsy = tc.relative ? pose.scaleY * (targetPose.scaleY + offSy) : targetPose.scaleY + offSy
              if (Number.isFinite(tsy)) pose.scaleY = clamp(pose.scaleY + (tsy - pose.scaleY) * sMixY, -10, 10)
            }
            if (Math.abs(shMix) > 1e-6) {
              const tsh = tc.relative ? (pose.shearY || 0) + (targetPose.shearY || 0) + offShY : (targetPose.shearY || 0) + offShY
              if (Number.isFinite(tsh)) pose.shearY = (pose.shearY || 0) + (tsh - (pose.shearY || 0)) * shMix
            }
          } else {
            const parentM = bone.parentId ? (worldMatrices.get(bone.parentId) || createMat2D()) : createMat2D()
            if (Math.abs(tMixX) > 1e-6 || Math.abs(tMixY) > 1e-6) {
              const invParent = invertMat2D(parentM)
              const [twx, twy] = transformPoint(targetWorld, offX, offY)
              const desiredWx = tc.relative ? bWorld[4] + twx : twx
              const desiredWy = tc.relative ? bWorld[5] + twy : twy
              const nextWx = Math.abs(tMixX) > 1e-6 ? bWorld[4] + (desiredWx - bWorld[4]) * tMixX : bWorld[4]
              const nextWy = Math.abs(tMixY) > 1e-6 ? bWorld[5] + (desiredWy - bWorld[5]) * tMixY : bWorld[5]
              const [lx, ly] = transformPoint(invParent, nextWx, nextWy)
              if (Number.isFinite(lx) && Number.isFinite(ly)) {
                pose.x = lx
                pose.y = ly
              }
            }
            if (Math.abs(rMix) > 1e-6) {
              const pDeg = Math.atan2(parentM[1], parentM[0]) * RAD_TO_DEG
              const desiredLocalRot = tc.relative
                ? pose.rotation + tDegWorld + offRot
                : (tDegWorld - pDeg) + offRot
              if (Number.isFinite(desiredLocalRot)) {
                const dRot = ((((desiredLocalRot - pose.rotation) % 360) + 540) % 360) - 180
                pose.rotation += dRot * rMix
              }
            }
            if (Math.abs(sMixX) > 1e-6) {
              const pSx = Math.max(1e-6, Math.hypot(parentM[0], parentM[1]))
              const desiredSx = tc.relative ? pose.scaleX * (tSxWorld + offSx) : (tSxWorld + offSx) / pSx
              if (Number.isFinite(desiredSx)) pose.scaleX = clamp(pose.scaleX + (desiredSx - pose.scaleX) * sMixX, -10, 10)
            }
            if (Math.abs(sMixY) > 1e-6) {
              const pSy = Math.max(1e-6, Math.hypot(parentM[2], parentM[3]))
              const desiredSy = tc.relative ? pose.scaleY * (tSyWorld + offSy) : (tSyWorld + offSy) / pSy
              if (Number.isFinite(desiredSy)) pose.scaleY = clamp(pose.scaleY + (desiredSy - pose.scaleY) * sMixY, -10, 10)
            }
            if (Math.abs(shMix) > 1e-6) {
              const desiredShY = tc.relative ? (pose.shearY || 0) + (targetPose.shearY || 0) + offShY : (targetPose.shearY || 0) + offShY
              if (Number.isFinite(desiredShY)) pose.shearY = (pose.shearY || 0) + (desiredShY - (pose.shearY || 0)) * shMix
            }
          }
          touched.push(bId)
        }
        if (touched.length > 0) {
          if (useScopedUpdate) recomputeBonesAndDescendants(touched)
          else return true
        }
        return false
      }

      const applySingleIkConstraint = (ik, useScopedUpdate) => {
        if (!ik || !isConstraintActiveForSkins(ik, activeSkinSet)) return
        const sampledIk = sampleAnimIkConstraint(anim, clipTime, ik)
        let effMix = sampledIk ? sampledIk.mix : ik.mix
        let effSoftness = sampledIk ? sampledIk.softness : (ik.softness || 0)
        const effBend = sampledIk ? sampledIk.bendDirection : ik.bendDirection
        const effCompress = sampledIk ? sampledIk.compress : Boolean(ik.compress)
        const effStretch = sampledIk ? sampledIk.stretch : Boolean(ik.stretch)
        if (prevAnim && fadeAlpha < 1) {
          const prevIk = sampleAnimIkConstraint(prevAnim, prevClipTime, ik)
          if (prevIk || sampledIk) {
            effMix = lerp(prevIk ? prevIk.mix : ik.mix, effMix, fadeAlpha)
            effSoftness = lerp(prevIk ? prevIk.softness : (ik.softness || 0), effSoftness, fadeAlpha)
          }
        }
        if (effMix <= 0) return
        let tx = ik.targetX
        let ty = ik.targetY
        if (ik.targetBoneId && worldMatrices.has(ik.targetBoneId)) {
          const tm = worldMatrices.get(ik.targetBoneId)
          tx = tm[4]
          ty = tm[5]
        }
        if (ik.bones.length === 1) {
          const b1Id = ik.bones[0]
          const b1 = boneById.get(b1Id)
          const m1 = worldMatrices.get(b1Id)
          if (!b1 || !m1) return
          const mParent = b1.parentId ? worldMatrices.get(b1.parentId) : createMat2D()
          const solved = solveOneBoneIk({
            boneMatrix: m1,
            parentMatrix: mParent,
            boneLength: b1.length || 0,
            targetX: tx,
            targetY: ty,
            compress: effCompress,
            stretch: effStretch,
            uniform: Boolean(ik.uniform)
          })
          const pose1 = boneLocalPose.get(b1Id)
          pose1.rotation += solved.deltaLocalDeg * effMix
          if (solved.scaleXMul !== 1) pose1.scaleX = clamp(pose1.scaleX * lerp(1, solved.scaleXMul, effMix), -10, 10)
          if (solved.scaleYMul !== 1) pose1.scaleY = clamp(pose1.scaleY * lerp(1, solved.scaleYMul, effMix), -10, 10)
          if (useScopedUpdate) recomputeBonesAndDescendants([b1Id])
          else rebuildFk()
          return
        }
        const [b1Id, b2Id] = ik.bones
        const b1 = boneById.get(b1Id)
        const b2 = boneById.get(b2Id)
        const m1 = worldMatrices.get(b1Id)
        if (!b1 || !b2 || !m1) return
        const mParent = b1.parentId ? worldMatrices.get(b1.parentId) : createMat2D()
        const detParent = mParent[0] * mParent[3] - mParent[1] * mParent[2]
        const isReflected = detParent < 0
        const solved = solveTwoBoneIk({
          rootX: m1[4],
          rootY: m1[5],
          len1: b1.length || 40,
          len2: b2.length || 40,
          targetX: tx,
          targetY: ty,
          bendDirection: isReflected ? -effBend : effBend,
          compress: effCompress,
          stretch: effStretch,
          uniform: Boolean(ik.uniform),
          softness: effSoftness
        })
        const pose1 = boneLocalPose.get(b1Id)
        const pose2 = boneLocalPose.get(b2Id)
        if (isReflected) {
          const curB1WorldDeg = Math.atan2(m1[1], m1[0]) * RAD_TO_DEG
          const d1 = ((((solved.parentWorldDeg - curB1WorldDeg) % 360) + 540) % 360) - 180
          pose1.rotation += (-d1) * effMix
          pose2.rotation = lerp(pose2.rotation, -solved.childLocalDeg, effMix)
        } else {
          const parentWorldDeg = Math.atan2(mParent[1], mParent[0]) * RAD_TO_DEG
          pose1.rotation = lerp(pose1.rotation, solved.parentWorldDeg - parentWorldDeg, effMix)
          pose2.rotation = lerp(pose2.rotation, solved.childLocalDeg, effMix)
        }
        if (solved.scaleX1 !== 1 || solved.scaleY1 !== 1) {
          pose1.scaleX = lerp(pose1.scaleX, pose1.scaleX * solved.scaleX1, effMix)
          pose1.scaleY = lerp(pose1.scaleY, pose1.scaleY * solved.scaleY1, effMix)
        }
        if (solved.scaleX2 !== 1 || solved.scaleY2 !== 1) {
          pose2.scaleX = lerp(pose2.scaleX, pose2.scaleX * solved.scaleX2, effMix)
          pose2.scaleY = lerp(pose2.scaleY, pose2.scaleY * solved.scaleY2, effMix)
        }
        if (useScopedUpdate) recomputeBonesAndDescendants([b1Id, b2Id])
        else rebuildFk()
      }

      const applySinglePathConstraint = (pc) => {
        if (!pc || !isConstraintActiveForSkins(pc, activeSkinSet)) return
        const sampledPath = sampleAnimPathConstraint(anim, clipTime, pc)
        const prevPath = prevAnim && fadeAlpha < 1 ? sampleAnimPathConstraint(prevAnim, prevClipTime, pc) : null
        let pathOverrides = null
        if (sampledPath || prevPath) {
          pathOverrides = new Map()
          const base = {
            position: Number(pc.position) || 0,
            spacing: Number(pc.spacing) || 0,
            rotateMix: Number(pc.rotateMix ?? 1),
            translateMix: Number(pc.translateMix ?? 1)
          }
          const next = sampledPath || base
          const prev = prevPath || base
          pathOverrides.set(pc.id, fadeAlpha < 1 && prevPath ? {
            position: lerp(prev.position, next.position, fadeAlpha),
            spacing: lerp(prev.spacing, next.spacing, fadeAlpha),
            rotateMix: lerp(prev.rotateMix, next.rotateMix, fadeAlpha),
            translateMix: lerp(prev.translateMix, next.translateMix, fadeAlpha)
          } : next)
        }
        applyPathConstraintsToWorldMatrices(worldMatrices, [pc], {
          boneById,
          boneOrder,
          boneLocalPose,
          bindInvWorld,
          rawBindInvWorld,
          overridesById: pathOverrides,
          activeSkinSet
        })
      }

      const applySingleSpinePhysicsConstraint = (chain) => {
        if (!chain || chain.mode !== 'spine42' || !chain.boneId || physicsEnabled === false) return
        if (!isConstraintActiveForSkins(chain, activeSkinSet)) return
        const st = spinePhysicsState.get(chain.id)
        const bone = boneById.get(chain.boneId)
        const m = worldMatrices.get(chain.boneId)
        if (!st || !bone || !m) return
        const pm = bone.parentId ? worldMatrices.get(bone.parentId) : null
        const px = pm ? pm[4] : m[4]
        const py = pm ? pm[5] : m[5]
        const parentDx = st.prevParentX == null ? 0 : clamp(px - st.prevParentX, -60, 60)
        const parentDy = st.prevParentY == null ? 0 : clamp(py - st.prevParentY, -60, 60)
        st.prevParentX = px
        st.prevParentY = py

        const animPhys = sampleAnimPhysicsConstraint(anim, clipTime, chain)
        const prevPhys = prevAnim && fadeAlpha < 1 ? sampleAnimPhysicsConstraint(prevAnim, prevClipTime, chain) : null
        const physWind = animPhys?.wind != null
          ? (prevPhys?.wind != null ? lerp(prevPhys.wind, animPhys.wind, fadeAlpha) : animPhys.wind)
          : (prevPhys?.wind ?? null)
        const physGravity = animPhys?.gravity != null
          ? (prevPhys?.gravity != null ? lerp(prevPhys.gravity, animPhys.gravity, fadeAlpha) : animPhys.gravity)
          : (prevPhys?.gravity ?? null)
        const physStrength = animPhys?.strength != null
          ? (prevPhys?.strength != null ? lerp(prevPhys.strength, animPhys.strength, fadeAlpha) : animPhys.strength)
          : (prevPhys?.strength ?? null)
        const physDamping = animPhys?.damping != null
          ? (prevPhys?.damping != null ? lerp(prevPhys.damping, animPhys.damping, fadeAlpha) : animPhys.damping)
          : (prevPhys?.damping ?? null)
        const physMix = animPhys?.mix != null
          ? clamp(prevPhys?.mix != null ? lerp(prevPhys.mix, animPhys.mix, fadeAlpha) : animPhys.mix, 0, 1)
          : (prevPhys?.mix != null ? clamp(prevPhys.mix, 0, 1) : clamp(Number(chain.mix ?? 1), 0, 1))

        const inertia = Number.isFinite(Number(chain.inertia)) ? clamp(Number(chain.inertia), 0, 4) : 0.5
        const strength = Math.max(1, Math.min(400, (physStrength != null ? physStrength : (Number(chain.strength) || 100)) * tuningStiffnessScale))
        const damping = clamp((physDamping != null ? physDamping : (Number(chain.damping) || 0.85)) * tuningDampingScale, 0.05, 1.5)
        const massInv = Number.isFinite(Number(chain.massInverse)) ? clamp(Number(chain.massInverse), 0.1, 10) : 1
        const wind = (physWind != null ? physWind : (Number(chain.wind) || 0)) + tuningWindStrength * 10 + clamp(Number(impulseX) || 0, -40, 40) * 0.5
        const gravity = (physGravity != null ? physGravity : (Number(chain.gravity) || 0)) * tuningGravityScale
        const dofX = Number.isFinite(Number(chain.x)) ? Number(chain.x) : 0
        const dofY = Number.isFinite(Number(chain.y)) ? Number(chain.y) : 0
        const dofRot = Number.isFinite(Number(chain.rotate)) ? Number(chain.rotate) : 0
        const dofSx = Number.isFinite(Number(chain.scaleX)) ? Number(chain.scaleX) : 0
        const dofShx = Number.isFinite(Number(chain.shearX)) ? Number(chain.shearX) : 0

        const steps = Math.max(1, Math.min(4, Math.ceil(safeDt * 60)))
        const subDt = safeDt / steps
        const k = strength * 0.6 * massInv
        const c = damping * 10
        const fx = (-parentDx * inertia * 4.5 + wind * 0.6) * massInv
        const fy = (-parentDy * inertia * 4.5 + gravity * 3.0 + clamp(Number(impulseY) || 0, -40, 40) * 0.25) * massInv
        const fRot = (-parentDx * 0.4 + wind * 0.15) * inertia * 35
        const fSx = (-parentDx * 0.01 + wind * 0.005) * inertia * 6
        const fShx = (-parentDx * 0.3 + wind * 0.1) * inertia * 25
        for (let s = 0; s < steps; s += 1) {
          st.vx = clamp(st.vx + (-k * st.x - c * st.vx + fx * 12) * subDt, -600, 600)
          st.x = clamp(st.x + st.vx * subDt, -120, 120)
          st.vy = clamp(st.vy + (-k * st.y - c * st.vy + fy * 12) * subDt, -600, 600)
          st.y = clamp(st.y + st.vy * subDt, -120, 120)
          st.vrot = clamp(st.vrot + (-k * st.rot - c * st.vrot + fRot) * subDt, -720, 720)
          st.rot = clamp(st.rot + st.vrot * subDt, -45, 45)
          st.vsx = clamp(st.vsx + (-k * st.sx - c * st.vsx + fSx) * subDt, -10, 10)
          st.sx = clamp(st.sx + st.vsx * subDt, -0.35, 0.35)
          st.vshx = clamp(st.vshx + (-k * st.shx - c * st.vshx + fShx) * subDt, -360, 360)
          st.shx = clamp(st.shx + st.vshx * subDt, -30, 30)
        }
        const offX = st.x * dofX * physMix
        const offY = st.y * dofY * physMix
        const offRotDeg = st.rot * dofRot * physMix
        const offSx = st.sx * dofSx * physMix
        const offShxDeg = st.shx * dofShx * physMix
        if ([offX, offY, offRotDeg, offSx, offShxDeg].every(Number.isFinite)) {
          const rotRad = (offRotDeg + offShxDeg) * DEG_TO_RAD
          const yRad = offRotDeg * DEG_TO_RAD
          const sxMul = Math.max(0.2, 1 + offSx)
          const cosR = Math.cos(rotRad)
          const sinR = Math.sin(rotRad)
          const cosY = Math.cos(yRad)
          const sinY = Math.sin(yRad)
          const nextM = [
            (m[0] * cosR - m[1] * sinR) * sxMul,
            (m[0] * sinR + m[1] * cosR) * sxMul,
            m[2] * cosY - m[3] * sinY,
            m[2] * sinY + m[3] * cosY,
            m[4] + offX,
            m[5] + offY
          ]
          worldMatrices.set(chain.boneId, nextM)
          propagateChildrenOf([chain.boneId])
          resolvedPhysics[chain.id] = { angle: offRotDeg, swayX: offX, swayY: offY }
        }
      }

      if (orderedConstraints) {
        for (const entry of orderedConstraints) {
          if (entry.kind === 'transform') applySingleTransformConstraint(entry.item, true)
          else if (entry.kind === 'ik') applySingleIkConstraint(entry.item, true)
          else if (entry.kind === 'path') applySinglePathConstraint(entry.item)
          else if (entry.kind === 'physics') applySingleSpinePhysicsConstraint(entry.item)
        }
      } else {
        // Spine transform constraints pass (before IK, skin-scoped + animated mix timelines)
        if (Array.isArray(rig.transformConstraints) && rig.transformConstraints.length > 0) {
          let appliedTransform = false
          for (const tc of rig.transformConstraints) {
            if (applySingleTransformConstraint(tc, false)) appliedTransform = true
          }
          if (appliedTransform) rebuildFk()
        }

        // 1-bone & 2-bone IK pass (with Spine softness, compress, stretch, uniform, skin-scope & animated ik timelines)
        for (const ik of rig.ikConstraints || []) {
          applySingleIkConstraint(ik, false)
        }

        // Spine path constraints pass (after IK so direct world-matrix updates are preserved, skin-scoped + animated timelines)
        if (Array.isArray(rig.pathConstraints) && rig.pathConstraints.length > 0) {
          for (const pc of rig.pathConstraints) {
            applySinglePathConstraint(pc)
          }
        }

        // Spine 4.2 multi-DOF world-space physics pass (when unordered)
        if (spinePhysicsState.size > 0 && physicsEnabled !== false) {
          for (const chain of rig.physics || []) {
            if (chain.mode === 'spine42') applySingleSpinePhysicsConstraint(chain)
          }
        }
      }

      // Evaluate parts & build sorted drawList (supporting anim.drawOrder, anim.partOpacity, anim.deform)
      const cw = Math.max(1, Number(rig.canvas?.width) || 256)
      const ch = Math.max(1, Number(rig.canvas?.height) || 256)
      const stageCx = cw * 0.5
      const stageBottomY = ch
      const postureScaleX = posture === 'sitting' ? 1.03 : 1
      const postureScaleY = posture === 'sitting' ? 0.96 : 1
      const stageScaleX = resolvedFacingScale * squashScaleX * dragScaleX * postureScaleX
      const stageScaleY = squashScaleY * dragScaleY * postureScaleY
      const fallbackTiltRad = (!dragTiltTargetBoneId ? motionDynamics.dragTiltDeg : 0) * DEG_TO_RAD
      const cosTilt = Math.cos(fallbackTiltRad)
      const sinTilt = Math.sin(fallbackTiltRad)
      const applyStagePostTransform = (vx, vy) => {
        const sx = (vx - stageCx) * stageScaleX
        const sy = (vy - stageBottomY) * stageScaleY
        if (fallbackTiltRad === 0) {
          return [stageCx + sx, stageBottomY + sy]
        }
        const tiltPivotY = ch * 0.5 - stageBottomY
        const dx = sx
        const dy = sy - tiltPivotY
        return [
          stageCx + (dx * cosTilt - dy * sinTilt),
          stageBottomY + tiltPivotY + (dx * sinTilt + dy * cosTilt)
        ]
      }

      const bonesWorld = {}
      for (const bone of boneOrder) {
        const m = worldMatrices.get(bone.id)
        const len = Number(bone.length) || 0
        const [stageX, stageY] = applyStagePostTransform(m[4], m[5])
        const [endX, endY] = len !== 0 ? transformPoint(m, len, 0) : [m[4], m[5]]
        const [stageEndX, stageEndY] = len !== 0 ? applyStagePostTransform(endX, endY) : [stageX, stageY]
        bonesWorld[bone.id] = {
          x: m[4],
          y: m[5],
          matrix: m,
          parentId: bone.parentId || null,
          length: len,
          stageX,
          stageY,
          stageEndX,
          stageEndY
        }
      }

      let activeDrawOrderKf = null
      if (Array.isArray(anim?.drawOrder) && anim.drawOrder.length > 0) {
        let bestTime = -Infinity
        for (const kf of anim.drawOrder) {
          if (!kf) continue
          const kfT = Number(kf.timeMs ?? (kf.time != null ? Number(kf.time) * 1000 : 0))
          if (Number.isFinite(kfT) && kfT <= clipTime && kfT >= bestTime) {
            bestTime = kfT
            activeDrawOrderKf = kf
          }
        }
      }
      const orderedSlotBuckets = activeDrawOrderKf
        ? applyDrawOrderOffsets(baseSlotOrder, activeDrawOrderKf.offsets)
        : baseSlotOrder
      const orderedPartMeshes = activeDrawOrderKf
        ? orderedSlotBuckets.flatMap((bucket) => bucket.items)
        : baseSortedPartMeshes
      const skinSlotMap = validMultiSkins.length >= 2
        ? resolveCombinedSkinSlotMap(validMultiSkins)
        : ((activeSkinName && rig.skins && typeof rig.skins === 'object' && Object.hasOwn(rig.skins, activeSkinName))
          ? rig.skins[activeSkinName]
          : null)

      // Update mutual-exclusion pose groups before evaluating parts
      const partPoseWeight = poseGroupsState.length > 0 ? new Map() : null
      if (partPoseWeight) {
        const isMapSel = poseSelections instanceof Map
        const isArrSel = Array.isArray(poseSelections)
        const isSetSel = poseSelections instanceof Set
        const isObjSel = Boolean(poseSelections && typeof poseSelections === 'object' && !isMapSel && !isArrSel && !isSetSel)
        for (const group of poseGroupsState) {
          let requestedPartId = ''
          if (isMapSel && poseSelections.has(group.id)) {
            requestedPartId = String(poseSelections.get(group.id) || '')
          } else if (isObjSel && Object.hasOwn(poseSelections, group.id) && !FORBIDDEN_POSE_KEYS.has(group.id)) {
            requestedPartId = String(poseSelections[group.id] || '')
          } else if (isArrSel) {
            requestedPartId = group.partIds.find((pid) => poseSelections.includes(pid)) || ''
          } else if (isSetSel) {
            requestedPartId = group.partIds.find((pid) => poseSelections.has(pid)) || ''
          }
          if (requestedPartId) {
            const matchedIdx = group.partIds.indexOf(requestedPartId)
            if (matchedIdx >= 0) group.activeIndex = matchedIdx
          }
          const fadeStep = group.fadeInMs <= 0 ? 1 : clamp(effectiveDtMs / group.fadeInMs, 0, 1)
          for (let pi = 0; pi < group.partIds.length; pi += 1) {
            const targetOp = pi === group.activeIndex ? 1 : 0
            if (fadeStep >= 1) {
              group.opacities[pi] = targetOp
            } else if (group.opacities[pi] < targetOp) {
              group.opacities[pi] = Math.min(targetOp, group.opacities[pi] + fadeStep)
            } else if (group.opacities[pi] > targetOp) {
              group.opacities[pi] = Math.max(targetOp, group.opacities[pi] - fadeStep)
            }
            const pid = group.partIds[pi]
            const prevWeight = partPoseWeight.has(pid) ? partPoseWeight.get(pid) : 1
            partPoseWeight.set(pid, prevWeight * group.opacities[pi])
          }
        }
      }

      const resolvePartOpacityOverride = (partId) => {
        if (!partOpacityOverrides || FORBIDDEN_POSE_KEYS.has(partId)) return null
        if (partOpacityOverrides instanceof Map) {
          if (!partOpacityOverrides.has(partId)) return null
          const v = partOpacityOverrides.get(partId)
          return isFiniteInput(v) ? clamp(Number(v), 0, 1) : null
        }
        if (typeof partOpacityOverrides === 'object' && Object.hasOwn(partOpacityOverrides, partId)) {
          const v = partOpacityOverrides[partId]
          return isFiniteInput(v) ? clamp(Number(v), 0, 1) : null
        }
        return null
      }

      let minX = Infinity
      let minY = Infinity
      let maxX = -Infinity
      let maxY = -Infinity
      const drawEntries = []
      let hasZOffset = false

      for (let orderIdx = 0; orderIdx < orderedPartMeshes.length; orderIdx += 1) {
        const { part: basePart, mesh: baseMesh } = orderedPartMeshes[orderIdx]
        const skinOv = skinSlotMap
          ? (basePart.slot && Object.hasOwn(skinSlotMap, basePart.slot)
              ? skinSlotMap[basePart.slot]
              : (Object.hasOwn(skinSlotMap, basePart.id) ? skinSlotMap[basePart.id] : null))
          : null
        const rawPart = skinOv ? { ...basePart, ...skinOv, id: basePart.id, slot: basePart.slot } : basePart
        const rawMesh = (skinOv && skinOv.mesh) ? skinOv.mesh : baseMesh
        const slotAtt = sampleAnimSlotAttachment(anim, clipTime, rawPart)
        const partVisible = slotAtt.hasTrack ? slotAtt.visible : Boolean(rawPart.visible)
        if (!partVisible) continue
        let part = rawPart
        let mesh = rawMesh
        if (slotAtt.hasTrack && slotAtt.visible && slotAtt.attachmentName && !FORBIDDEN_POSE_KEYS.has(slotAtt.attachmentName)) {
          const swappedAtt = (skinOv?.attachments && Object.hasOwn(skinOv.attachments, slotAtt.attachmentName))
            ? skinOv.attachments[slotAtt.attachmentName]
            : (basePart.attachments && Object.hasOwn(basePart.attachments, slotAtt.attachmentName)
                ? basePart.attachments[slotAtt.attachmentName]
                : null)
          if (swappedAtt) {
            part = {
              ...rawPart,
              image: swappedAtt.image || rawPart.image,
              width: swappedAtt.width ?? rawPart.width,
              height: swappedAtt.height ?? rawPart.height,
              attachment: slotAtt.attachmentName
            }
            if (swappedAtt.mesh) mesh = swappedAtt.mesh
          }
        }
        const basePartOpacity = part.opacity ?? 1
        const nextAnimOp = sampleAnimPartOpacity(anim, clipTime, animInterp, part, basePartOpacity)
        let animOpacity = nextAnimOp.hasTrack ? nextAnimOp.value : basePartOpacity
        if (prevAnim && fadeAlpha < 1) {
          const prevAnimOp = sampleAnimPartOpacity(prevAnim, prevClipTime, prevAnimInterp, part, basePartOpacity)
          if (nextAnimOp.hasTrack || prevAnimOp.hasTrack) {
            animOpacity = lerp(
              prevAnimOp.hasTrack ? prevAnimOp.value : basePartOpacity,
              nextAnimOp.hasTrack ? nextAnimOp.value : basePartOpacity,
              fadeAlpha
            )
          }
        }
        let targetExprOpacity = exprDef?.partOpacity && Object.hasOwn(exprDef.partOpacity, part.id)
          ? Number(exprDef.partOpacity[part.id])
          : animOpacity
        if (isExprCrossfade) {
          const prevOpacity = prevExprDef?.partOpacity && Object.hasOwn(prevExprDef.partOpacity, part.id)
            ? Number(prevExprDef.partOpacity[part.id])
            : animOpacity
          const nextOpacity = exprDef?.partOpacity && Object.hasOwn(exprDef.partOpacity, part.id)
            ? Number(exprDef.partOpacity[part.id])
            : animOpacity
          targetExprOpacity = clamp(lerp(prevOpacity, nextOpacity, exprAlpha), 0, 1)
        }
        let opacity = exprIntensity === 1 ? targetExprOpacity : clamp(lerp(animOpacity, targetExprOpacity, exprIntensity), 0, 1)
        for (const { def: ovDef } of safeOverlayExprDefs) {
          if (ovDef?.partOpacity && Object.hasOwn(ovDef.partOpacity, part.id)) {
            const ovOp = Number(ovDef.partOpacity[part.id])
            opacity = exprIntensity === 1 ? clamp(ovOp, 0, 1) : clamp(lerp(opacity, ovOp, exprIntensity), 0, 1)
          }
        }
        const effectiveCheek = overrideKeys.has('ParamCheek')
          ? clamp(Number(params.ParamCheek) || 0, 0, 1)
          : clamp(Math.max(Number(params.ParamCheek) || 0, petLevel * 0.9), 0, 1)
        if ((partCheekDeformer.get(part.id) || partIsBlush.get(part.id)) && effectiveCheek > 0) {
          if (partCheekDeformer.get(part.id) || petLevel > 0) {
            opacity = clamp(Math.max(opacity, effectiveCheek), 0, 1)
          }
        }

        let dOffX = 0
        let dOffY = 0
        let dScaleX = 1
        let dScaleY = 1
        let dRot = 0
        let dOpacity = 1
        let dZOffset = 0
        const partMul = Array.isArray(part.multiplyColor) && part.multiplyColor.length === 4
          ? [part.multiplyColor[0], part.multiplyColor[1], part.multiplyColor[2], part.multiplyColor[3]]
          : [1, 1, 1, 1]
        const partScr = Array.isArray(part.screenColor) && part.screenColor.length === 4
          ? [part.screenColor[0], part.screenColor[1], part.screenColor[2], part.screenColor[3]]
          : [0, 0, 0, 0]
        const vertCount = mesh.vertices.length / 2
        let accumDeltas = partDeltaScratch.get(part.id)
        if (!accumDeltas || accumDeltas.length !== mesh.vertices.length) {
          accumDeltas = new Float32Array(mesh.vertices.length)
          partDeltaScratch.set(part.id, accumDeltas)
        } else {
          accumDeltas.fill(0)
        }

        for (const def of part.deformers || []) {
          const sampled = Array.isArray(def.parameterIds) && def.parameterIds.length === 2
            ? interpolate2DDeformerGrid(def.gridPoints, params[def.parameterIds[0]] ?? 0, params[def.parameterIds[1]] ?? 0)
            : interpolateDeformerPoint(def.points, params[def.parameterId] ?? 0)
          dOffX += sampled.offsetX || 0
          dOffY += sampled.offsetY || 0
          dScaleX *= sampled.scaleX ?? 1
          dScaleY *= sampled.scaleY ?? 1
          dRot += sampled.rotation || 0
          if (sampled.opacity != null && Number.isFinite(Number(sampled.opacity))) {
            dOpacity *= clamp(Number(sampled.opacity), 0, 1)
          }
          if (sampled.zIndexOffset && Number.isFinite(Number(sampled.zIndexOffset))) {
            dZOffset += Number(sampled.zIndexOffset)
          }
          if (Array.isArray(sampled.multiplyColor) && sampled.multiplyColor.length === 4) {
            partMul[0] *= sampled.multiplyColor[0]
            partMul[1] *= sampled.multiplyColor[1]
            partMul[2] *= sampled.multiplyColor[2]
            partMul[3] *= sampled.multiplyColor[3]
          }
          if (Array.isArray(sampled.screenColor) && sampled.screenColor.length === 4) {
            const sc = sampled.screenColor
            partScr[0] = clamp(partScr[0] + sc[0] - partScr[0] * sc[0], 0, 1)
            partScr[1] = clamp(partScr[1] + sc[1] - partScr[1] * sc[1], 0, 1)
            partScr[2] = clamp(partScr[2] + sc[2] - partScr[2] * sc[2], 0, 1)
            partScr[3] = Math.max(partScr[3], sc[3])
          }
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

        opacity = clamp(opacity * dOpacity, 0, 1)
        if (partPoseWeight && partPoseWeight.has(part.id)) {
          opacity = clamp(opacity * partPoseWeight.get(part.id), 0, 1)
        }
        const manualPartOpacity = resolvePartOpacityOverride(part.id)
        if (manualPartOpacity !== null) {
          opacity = manualPartOpacity
        }
        if (opacity <= 0) continue

        const nextSlotRgb = sampleAnimSlotRgb(anim, clipTime, animInterp, part)
        if (prevAnim && fadeAlpha < 1) {
          const prevSlotRgb = sampleAnimSlotRgb(prevAnim, prevClipTime, prevAnimInterp, part)
          if (nextSlotRgb || prevSlotRgb) {
            const c0 = prevSlotRgb || [1, 1, 1]
            const c1 = nextSlotRgb || [1, 1, 1]
            partMul[0] *= clamp(lerp(c0[0], c1[0], fadeAlpha), 0, 1)
            partMul[1] *= clamp(lerp(c0[1], c1[1], fadeAlpha), 0, 1)
            partMul[2] *= clamp(lerp(c0[2], c1[2], fadeAlpha), 0, 1)
          }
        } else if (nextSlotRgb) {
          partMul[0] *= nextSlotRgb[0]
          partMul[1] *= nextSlotRgb[1]
          partMul[2] *= nextSlotRgb[2]
        }

        const nextSlotDark = sampleAnimSlotDark(anim, clipTime, animInterp, part)
        if (prevAnim && fadeAlpha < 1) {
          const prevSlotDark = sampleAnimSlotDark(prevAnim, prevClipTime, prevAnimInterp, part)
          if (nextSlotDark || prevSlotDark) {
            const d0 = prevSlotDark || [0, 0, 0]
            const d1 = nextSlotDark || [0, 0, 0]
            const dr = clamp(lerp(d0[0], d1[0], fadeAlpha), 0, 1)
            const dg = clamp(lerp(d0[1], d1[1], fadeAlpha), 0, 1)
            const db = clamp(lerp(d0[2], d1[2], fadeAlpha), 0, 1)
            partScr[0] = clamp(partScr[0] + dr - partScr[0] * dr, 0, 1)
            partScr[1] = clamp(partScr[1] + dg - partScr[1] * dg, 0, 1)
            partScr[2] = clamp(partScr[2] + db - partScr[2] * db, 0, 1)
            partScr[3] = Math.max(partScr[3], 1)
          }
        } else if (nextSlotDark) {
          partScr[0] = clamp(partScr[0] + nextSlotDark[0] - partScr[0] * nextSlotDark[0], 0, 1)
          partScr[1] = clamp(partScr[1] + nextSlotDark[1] - partScr[1] * nextSlotDark[1], 0, 1)
          partScr[2] = clamp(partScr[2] + nextSlotDark[2] - partScr[2] * nextSlotDark[2], 0, 1)
          partScr[3] = Math.max(partScr[3], 1)
        }

        if (isExprCrossfade) {
          const prevMul = prevExprDef?.multiplyColor && Object.hasOwn(prevExprDef.multiplyColor, part.id)
            ? prevExprDef.multiplyColor[part.id]
            : null
          const nextMul = exprDef?.multiplyColor && Object.hasOwn(exprDef.multiplyColor, part.id)
            ? exprDef.multiplyColor[part.id]
            : null
          if (prevMul || nextMul) {
            const blendedMul = interpolateColorRgba(prevMul, nextMul, exprAlpha, [1, 1, 1, 1])
            for (let c = 0; c < 4; c += 1) {
              const effMul = exprIntensity === 1 ? blendedMul[c] : lerp(1, blendedMul[c], exprIntensity)
              partMul[c] *= effMul
            }
          }
          const prevScr = prevExprDef?.screenColor && Object.hasOwn(prevExprDef.screenColor, part.id)
            ? prevExprDef.screenColor[part.id]
            : null
          const nextScr = exprDef?.screenColor && Object.hasOwn(exprDef.screenColor, part.id)
            ? exprDef.screenColor[part.id]
            : null
          if (prevScr || nextScr) {
            const blendedScr = interpolateColorRgba(prevScr, nextScr, exprAlpha, [0, 0, 0, 0])
            const scR = blendedScr[0] * exprIntensity
            const scG = blendedScr[1] * exprIntensity
            const scB = blendedScr[2] * exprIntensity
            const scA = blendedScr[3] * exprIntensity
            partScr[0] = clamp(partScr[0] + scR - partScr[0] * scR, 0, 1)
            partScr[1] = clamp(partScr[1] + scG - partScr[1] * scG, 0, 1)
            partScr[2] = clamp(partScr[2] + scB - partScr[2] * scB, 0, 1)
            partScr[3] = Math.max(partScr[3], scA)
          }
        } else {
          const exprMul = exprDef?.multiplyColor && Object.hasOwn(exprDef.multiplyColor, part.id)
            ? exprDef.multiplyColor[part.id]
            : null
          if (Array.isArray(exprMul) && exprMul.length === 4) {
            for (let c = 0; c < 4; c += 1) {
              const effMul = exprIntensity === 1 ? exprMul[c] : lerp(1, exprMul[c], exprIntensity)
              partMul[c] *= effMul
            }
          }
          const exprScr = exprDef?.screenColor && Object.hasOwn(exprDef.screenColor, part.id)
            ? exprDef.screenColor[part.id]
            : null
          if (Array.isArray(exprScr) && exprScr.length === 4) {
            const scR = exprScr[0] * exprIntensity
            const scG = exprScr[1] * exprIntensity
            const scB = exprScr[2] * exprIntensity
            const scA = exprScr[3] * exprIntensity
            partScr[0] = clamp(partScr[0] + scR - partScr[0] * scR, 0, 1)
            partScr[1] = clamp(partScr[1] + scG - partScr[1] * scG, 0, 1)
            partScr[2] = clamp(partScr[2] + scB - partScr[2] * scB, 0, 1)
            partScr[3] = Math.max(partScr[3], scA)
          }
        }

        for (const { def: ovDef } of safeOverlayExprDefs) {
          const ovMul = ovDef?.multiplyColor && Object.hasOwn(ovDef.multiplyColor, part.id)
            ? ovDef.multiplyColor[part.id]
            : null
          if (Array.isArray(ovMul) && ovMul.length === 4) {
            for (let c = 0; c < 4; c += 1) {
              partMul[c] *= exprIntensity === 1 ? ovMul[c] : lerp(1, ovMul[c], exprIntensity)
            }
          }
          const ovScr = ovDef?.screenColor && Object.hasOwn(ovDef.screenColor, part.id)
            ? ovDef.screenColor[part.id]
            : null
          if (Array.isArray(ovScr) && ovScr.length === 4) {
            const scR = ovScr[0] * exprIntensity
            const scG = ovScr[1] * exprIntensity
            const scB = ovScr[2] * exprIntensity
            const scA = ovScr[3] * exprIntensity
            partScr[0] = clamp(partScr[0] + scR - partScr[0] * scR, 0, 1)
            partScr[1] = clamp(partScr[1] + scG - partScr[1] * scG, 0, 1)
            partScr[2] = clamp(partScr[2] + scB - partScr[2] * scB, 0, 1)
            partScr[3] = Math.max(partScr[3], scA)
          }
        }

        if (partMul[3] <= 0) continue

        if (dZOffset !== 0) hasZOffset = true

        // Spine FFD deform timeline (skin -> slot -> attachment) before LBS
        const nextDeform = sampleDeformTrack(anim, clipTime, animInterp, part, accumDeltas.length, activeSkinName)
        if (prevAnim && fadeAlpha < 1) {
          const prevDeform = sampleDeformTrack(prevAnim, prevClipTime, prevAnimInterp, part, accumDeltas.length, activeSkinName)
          if (nextDeform || prevDeform) {
            for (let k = 0; k < accumDeltas.length; k += 1) {
              accumDeltas[k] += lerp(prevDeform ? prevDeform[k] : 0, nextDeform ? nextDeform[k] : 0, fadeAlpha)
            }
          }
        } else if (nextDeform) {
          for (let k = 0; k < accumDeltas.length; k += 1) {
            accumDeltas[k] += nextDeform[k]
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
          const [finalX, finalY] = (stageScaleX === 1 && stageScaleY === 1 && fallbackTiltRad === 0)
            ? [wx, wy]
            : applyStagePostTransform(wx, wy)
          outVertices[vi * 2] = finalX
          outVertices[vi * 2 + 1] = finalY
          if (finalX < minX) minX = finalX
          if (finalY < minY) minY = finalY
          if (finalX > maxX) maxX = finalX
          if (finalY > maxY) maxY = finalY
        }

        drawEntries.push({
          orderIdx,
          effectiveZIndex: orderIdx + dZOffset,
          item: {
            id: part.id,
            image: part.image,
            zIndex: part.zIndex,
            opacity,
            blendMode: part.blendMode || 'normal',
            clippingMask: Array.isArray(part.clippingMask) ? [...part.clippingMask] : [],
            invertedMask: part.invertedMask === true,
            ...(part.maskOnly === true ? { maskOnly: true } : {}),
            multiplyColor: partMul,
            screenColor: partScr,
            vertices: outVertices,
            uvs: mesh.uvs,
            triangles: mesh.triangles
          }
        })
      }

      if (hasZOffset) {
        drawEntries.sort((a, b) => (a.effectiveZIndex - b.effectiveZIndex) || (a.orderIdx - b.orderIdx))
      }
      const drawList = drawEntries.map((entry) => entry.item)

      // drawList is already ordered by base zIndex and active anim.drawOrder offsets
      const hitAreasWorld = (rig.hitAreas || []).map((area) => {
        const hasBone = Boolean(area.boneId && bonesWorld[area.boneId])
        const boneXform = hasBone ? mulMat2D(bonesWorld[area.boneId].matrix, bindInvWorld.get(area.boneId)) : null
        const needsStageTransform = stageScaleX !== 1 || stageScaleY !== 1 || fallbackTiltRad !== 0
        if (Array.isArray(area.polygon) && area.polygon.length >= 6) {
          const transformedPoly = new Array(area.polygon.length)
          let pMinX = Infinity
          let pMinY = Infinity
          let pMaxX = -Infinity
          let pMaxY = -Infinity
          for (let i = 0; i + 1 < area.polygon.length; i += 2) {
            const [bx, by] = boneXform ? transformPoint(boneXform, area.polygon[i], area.polygon[i + 1]) : [area.polygon[i], area.polygon[i + 1]]
            const [sx, sy] = needsStageTransform ? applyStagePostTransform(bx, by) : [bx, by]
            transformedPoly[i] = sx
            transformedPoly[i + 1] = sy
            if (sx < pMinX) pMinX = sx
            if (sy < pMinY) pMinY = sy
            if (sx > pMaxX) pMaxX = sx
            if (sy > pMaxY) pMaxY = sy
          }
          return {
            ...area,
            x: pMinX,
            y: pMinY,
            width: Math.max(1, pMaxX - pMinX),
            height: Math.max(1, pMaxY - pMinY),
            polygon: transformedPoly
          }
        }
        if (!hasBone && !needsStageTransform) {
          return { ...area }
        }
        if (hasBone && !needsStageTransform) {
          const [p0x, p0y] = transformPoint(boneXform, area.x, area.y)
          return { ...area, x: p0x, y: p0y }
        }
        const x0 = Number(area.x) || 0
        const y0 = Number(area.y) || 0
        const w = Math.max(0, Number(area.width) || 0)
        const h = Math.max(0, Number(area.height) || 0)
        const corners = [
          [x0, y0],
          [x0 + w, y0],
          [x0 + w, y0 + h],
          [x0, y0 + h]
        ]
        let aMinX = Infinity
        let aMinY = Infinity
        let aMaxX = -Infinity
        let aMaxY = -Infinity
        for (const [cx0, cy0] of corners) {
          const [bx, by] = boneXform ? transformPoint(boneXform, cx0, cy0) : [cx0, cy0]
          const [sx, sy] = applyStagePostTransform(bx, by)
          if (sx < aMinX) aMinX = sx
          if (sy < aMinY) aMinY = sy
          if (sx > aMaxX) aMaxX = sx
          if (sy > aMaxY) aMaxY = sy
        }
        return {
          ...area,
          x: aMinX,
          y: aMinY,
          width: Math.max(1, aMaxX - aMinX),
          height: Math.max(1, aMaxY - aMinY)
        }
      })

      const physicsVectors = []
      if (physicsEnabled !== false) {
        for (const chain of rig.physics || []) {
          const pState = resolvedPhysics[chain.id]
          if (!pState) continue
          const anchorBoneId = (Array.isArray(chain.boneIds) && chain.boneIds[0]) || chain.boneId || ''
          const anchorBone = anchorBoneId ? bonesWorld[anchorBoneId] : null
          const anchorPart = !anchorBone && chain.partId ? partById.get(chain.partId) : null
          let ax = stageCx
          let ay = stageBottomY * 0.5
          if (anchorBone && Number.isFinite(anchorBone.stageX) && Number.isFinite(anchorBone.stageY)) {
            ax = anchorBone.stageX
            ay = anchorBone.stageY
          } else if (anchorPart) {
            ;[ax, ay] = applyStagePostTransform(Number(anchorPart.x) || 0, Number(anchorPart.y) || 0)
          }
          if (Array.isArray(pState.segments) && pState.segments.length > 1) {
            const segments = []
            let cxSeg = ax
            let cySeg = ay
            for (let sIdx = 0; sIdx < pState.segments.length; sIdx += 1) {
              const seg = pState.segments[sIdx]
              const nextBone = Array.isArray(chain.boneIds) && chain.boneIds[sIdx + 1] ? bonesWorld[chain.boneIds[sIdx + 1]] : null
              let nxSeg = cxSeg + (Number(seg.swayX) || 0) * resolvedFacingScale * 0.65
              let nySeg = cySeg + 12 * Math.abs(stageScaleY)
              if (nextBone && Number.isFinite(nextBone.stageX) && Number.isFinite(nextBone.stageY)) {
                nxSeg = nextBone.stageX + (Number(seg.swayX) || 0) * resolvedFacingScale * 0.35
                nySeg = nextBone.stageY
              }
              segments.push({ x1: cxSeg, y1: cySeg, x2: nxSeg, y2: nySeg })
              cxSeg = nxSeg
              cySeg = nySeg
            }
            physicsVectors.push({
              id: chain.id,
              x: ax,
              y: ay,
              tipX: cxSeg,
              tipY: cySeg,
              angle: pState.angle,
              swayX: pState.swayX,
              segments
            })
          } else {
            const tipX = ax + (Number(pState.swayX) || 0) * resolvedFacingScale
            const tipY = ay + 16 * Math.abs(stageScaleY)
            physicsVectors.push({
              id: chain.id,
              x: ax,
              y: ay,
              tipX,
              tipY,
              angle: pState.angle,
              swayX: pState.swayX
            })
          }
        }
      }

      lastEval = {
        canvas: rig.canvas,
        parameters: params,
        bonesWorld,
        physicsState: resolvedPhysics,
        physicsVectors,
        drawList,
        hitAreasWorld,
        firedEvents,
        motionTransform: {
          facing: resolvedFacing,
          facingScale: resolvedFacingScale,
          squashScaleX,
          squashScaleY,
          dragTiltDeg: motionDynamics.dragTiltDeg,
          dragElongation: motionDynamics.dragElongation,
          petting: petLevel,
          dizzy: dizzyLevel,
          posture,
          edgeSide,
          moodEnergy
        },
        bounds: Number.isFinite(minX)
          ? { left: minX, top: minY, right: maxX, bottom: maxY }
          : { left: 0, top: 0, right: rig.canvas.width, bottom: rig.canvas.height },
        ...(rig.skins ? { activeSkin: activeSkinName } : {}),
        ...(poseGroupsState.length > 0
          ? {
              poseGroups: poseGroupsState.map((g) => ({
                id: g.id,
                label: g.label,
                activeIndex: g.activeIndex,
                activePartId: g.partIds[g.activeIndex] || '',
                partIds: g.partIds.slice(),
                opacities: Array.from(g.opacities)
              }))
            }
          : {})
      }
      return lastEval
    }

    const hitTest = (x, y) => {
      if (!lastEval) return { hit: false, areaId: '', partId: '' }
      const pointInsideArea = (a) => (
        Array.isArray(a.polygon) && a.polygon.length >= 6
          ? pointInPolygon(x, y, a.polygon)
          : (x >= a.x && x <= a.x + a.width && y >= a.y && y <= a.y + a.height)
      )
      for (let i = lastEval.drawList.length - 1; i >= 0; i -= 1) {
        const item = lastEval.drawList[i]
        if (item.maskOnly === true) continue
        const verts = item.vertices
        const tris = item.triangles
        for (let t = 0; t < tris.length; t += 3) {
          const i0 = tris[t] * 2
          const i1 = tris[t + 1] * 2
          const i2 = tris[t + 2] * 2
          if (pointInTriangle(x, y, verts[i0], verts[i0 + 1], verts[i1], verts[i1 + 1], verts[i2], verts[i2 + 1])) {
            const matchedArea = lastEval.hitAreasWorld.find((a) => (
              (!Array.isArray(a.partIds) || a.partIds.length === 0 || a.partIds.includes(item.id)) &&
              pointInsideArea(a)
            )) || lastEval.hitAreasWorld.find(pointInsideArea)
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
    solveTwoBoneIk,
    solveUnitCubicBezier,
    applyInterpolation,
    composeLocalMatrix,
    interpolate2DDeformerGrid
  }
})
