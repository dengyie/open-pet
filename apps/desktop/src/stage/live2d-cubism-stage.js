(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory()
  } else {
    root.OpenPetLive2DCubismStage = factory()
  }
})(typeof globalThis !== 'undefined' ? globalThis : window, function () {
  const MOTION_PRIORITY = Object.freeze({
    NONE: 0,
    IDLE: 1,
    NORMAL: 2,
    FORCE: 3
  })

  const resolveMotionPriority = (raw) => {
    if (raw === undefined || raw === null || raw === '') return MOTION_PRIORITY.FORCE
    if (typeof raw === 'string') {
      const normalized = raw.trim().toLowerCase()
      if (normalized === 'none') return MOTION_PRIORITY.NONE
      if (normalized === 'idle') return MOTION_PRIORITY.IDLE
      if (normalized === 'normal') return MOTION_PRIORITY.NORMAL
      if (normalized === 'force') return MOTION_PRIORITY.FORCE
    }
    const n = Number(raw)
    if (!Number.isFinite(n)) return MOTION_PRIORITY.FORCE
    return clamp(Math.round(n), MOTION_PRIORITY.NONE, MOTION_PRIORITY.FORCE)
  }

  const coreScriptPromises = new Map()

  const NATIVE_VOWEL_PARAM_MAP = {
    a: 'ParamA',
    i: 'ParamI',
    u: 'ParamU',
    e: 'ParamE',
    o: 'ParamO'
  }

  const VOWEL_MOUTH_PRESETS = {
    a: { openScale: 1.0, form: 0.15 },
    i: { openScale: 0.55, form: 0.85 },
    u: { openScale: 0.65, form: -0.65 },
    e: { openScale: 0.78, form: 0.45 },
    o: { openScale: 0.9, form: -0.35 }
  }

  const clamp = (v, min, max) => (v < min ? min : v > max ? max : v)
  const lerp = (a, b, t) => a + (b - a) * t
  const toFinite = (v, fallback = 0) => {
    const n = Number(v)
    return Number.isFinite(n) ? n : fallback
  }

  const CUBISM_PARAM_ALIASES = [
    ['ParamAngleX', 'PARAM_ANGLE_X'],
    ['ParamAngleY', 'PARAM_ANGLE_Y'],
    ['ParamAngleZ', 'PARAM_ANGLE_Z'],
    ['ParamEyeLOpen', 'PARAM_EYE_L_OPEN'],
    ['ParamEyeROpen', 'PARAM_EYE_R_OPEN'],
    ['ParamEyeLSmile', 'PARAM_EYE_L_SMILE'],
    ['ParamEyeRSmile', 'PARAM_EYE_R_SMILE'],
    ['ParamEyeBallX', 'PARAM_EYE_BALL_X'],
    ['ParamEyeBallY', 'PARAM_EYE_BALL_Y'],
    ['ParamMouthOpenY', 'PARAM_MOUTH_OPEN_Y'],
    ['ParamMouthForm', 'PARAM_MOUTH_FORM'],
    ['ParamCheek', 'PARAM_CHEEK'],
    ['ParamBodyAngleX', 'PARAM_BODY_ANGLE_X'],
    ['ParamBodyAngleY', 'PARAM_BODY_ANGLE_Y'],
    ['ParamBodyAngleZ', 'PARAM_BODY_ANGLE_Z'],
    ['ParamBreath', 'PARAM_BREATH']
  ]

  const SEMANTIC_PARAM_SHORTHANDS = {
    anglex: 'ParamAngleX',
    angley: 'ParamAngleY',
    anglez: 'ParamAngleZ',
    eyel: 'ParamEyeLOpen',
    eyelopen: 'ParamEyeLOpen',
    eyer: 'ParamEyeROpen',
    eyeropen: 'ParamEyeROpen',
    eyeballx: 'ParamEyeBallX',
    lookatx: 'ParamEyeBallX',
    eyebally: 'ParamEyeBallY',
    lookaty: 'ParamEyeBallY',
    mouth: 'ParamMouthOpenY',
    mouthopen: 'ParamMouthOpenY',
    lipsync: 'ParamMouthOpenY',
    mouthform: 'ParamMouthForm',
    bodyanglex: 'ParamBodyAngleX',
    breath: 'ParamBreath'
  }

  const buildParameterIndexMap = (ids, parameterMap = null) => {
    const map = new Map()
    if (Array.isArray(ids)) {
      for (let i = 0; i < ids.length; i += 1) {
        const id = ids[i]
        if (typeof id === 'string' && id && !map.has(id)) {
          map.set(id, i)
        }
      }
    }

    if (parameterMap && typeof parameterMap === 'object') {
      for (const [rawKey, rawTarget] of Object.entries(parameterMap)) {
        const key = typeof rawKey === 'string' ? rawKey.trim() : ''
        const target = typeof rawTarget === 'string' ? rawTarget.trim() : ''
        if (!key || !target) continue
        if (!map.has(key) && map.has(target)) {
          map.set(key, map.get(target))
        } else if (!map.has(target) && map.has(key)) {
          map.set(target, map.get(key))
        }
        const canonical = SEMANTIC_PARAM_SHORTHANDS[key.toLowerCase()]
        if (canonical && !map.has(canonical) && map.has(target)) {
          map.set(canonical, map.get(target))
        }
      }
    }

    for (const [v3Id, v2Id] of CUBISM_PARAM_ALIASES) {
      if (!map.has(v3Id) && map.has(v2Id)) {
        map.set(v3Id, map.get(v2Id))
      } else if (!map.has(v2Id) && map.has(v3Id)) {
        map.set(v2Id, map.get(v3Id))
      }
    }

    return map
  }

  const defaultLoadImage = (url) => new Promise((resolve, reject) => {
    const img = new window.Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error(`Failed to load Cubism image: ${url}`))
    img.src = url
  })

  const defaultFetchJson = async (url) => {
    const res = await fetch(url)
    if (!res.ok) throw new Error(`Failed to fetch JSON ${url}: ${res.status}`)
    return res.json()
  }

  const defaultFetchArrayBuffer = async (url) => {
    const res = await fetch(url)
    if (!res.ok) throw new Error(`Failed to fetch binary ${url}: ${res.status}`)
    return res.arrayBuffer()
  }

  const defaultLoadCoreScript = (url, timeoutMs = 8000) => {
    if (!url || typeof document === 'undefined' || typeof document.createElement !== 'function') {
      return Promise.reject(new Error('Cubism Core script URL or DOM document unavailable'))
    }
    if (coreScriptPromises.has(url)) {
      return coreScriptPromises.get(url)
    }
    const promise = new Promise((resolve, reject) => {
      const parent = document.head || document.body || document.documentElement
      if (!parent || typeof parent.appendChild !== 'function') {
        reject(new Error('DOM container unavailable for Cubism Core script injection'))
        return
      }
      const script = document.createElement('script')
      script.async = true
      script.src = url
      let settled = false
      const timer = setTimeout(() => {
        if (settled) return
        settled = true
        coreScriptPromises.delete(url)
        reject(new Error(`Timed out loading Cubism Core script: ${url}`))
      }, Math.max(100, Number(timeoutMs) || 8000))
      script.onload = () => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        resolve(true)
      }
      script.onerror = () => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        coreScriptPromises.delete(url)
        reject(new Error(`Failed to load Cubism Core script: ${url}`))
      }
      parent.appendChild(script)
    })
    coreScriptPromises.set(url, promise)
    return promise
  }

  const evalCubicBezier = (p0, p1, p2, p3, s) => {
    const inv = 1 - s
    return inv * inv * inv * p0 + 3 * inv * inv * s * p1 + 3 * inv * s * s * p2 + s * s * s * p3
  }

  const evalCubicBezierDeriv = (p0, p1, p2, p3, s) => {
    const inv = 1 - s
    return 3 * inv * inv * (p1 - p0) + 6 * inv * s * (p2 - p1) + 3 * s * s * (p3 - p2)
  }

  const solveCubicBezierT = (t0, c1t, c2t, t1, timeSec) => {
    const dt = t1 - t0
    if (!Number.isFinite(dt) || dt <= 1e-9) {
      return timeSec >= t1 ? 1 : 0
    }
    if (timeSec <= t0) return 0
    if (timeSec >= t1) return 1

    // Fast path for uniform Cubism control times (t0 + dt/3, t0 + 2*dt/3)
    if (
      Math.abs(c1t - (t0 + dt / 3)) <= 1e-5 &&
      Math.abs(c2t - (t0 + (2 * dt) / 3)) <= 1e-5
    ) {
      return clamp((timeSec - t0) / dt, 0, 1)
    }

    // Hybrid Newton-Raphson + bisection solver for non-uniform Cubism easing curves
    let lo = 0
    let hi = 1
    let s = clamp((timeSec - t0) / dt, 0, 1)
    const tol = 1e-6 * Math.max(1, dt)
    for (let iter = 0; iter < 12; iter += 1) {
      const ts = evalCubicBezier(t0, c1t, c2t, t1, s)
      const err = ts - timeSec
      if (Math.abs(err) <= tol) break
      if (err < 0) lo = Math.max(lo, s)
      else hi = Math.min(hi, s)
      const dts = evalCubicBezierDeriv(t0, c1t, c2t, t1, s)
      let nextS = Number.isFinite(dts) && Math.abs(dts) > 1e-9 ? s - err / dts : NaN
      if (!Number.isFinite(nextS) || nextS <= lo || nextS >= hi) {
        nextS = 0.5 * (lo + hi)
      }
      s = clamp(nextS, 0, 1)
    }
    return clamp(s, 0, 1)
  }

  const evaluateMotionSegments = (segments, timeSec) => {
    if (!Array.isArray(segments) || segments.length < 2) return 0
    let t0 = toFinite(segments[0], NaN)
    let v0 = toFinite(segments[1], NaN)
    if (!Number.isFinite(t0) || !Number.isFinite(v0)) return 0
    if (!Number.isFinite(timeSec) || timeSec <= t0) return v0

    let i = 2
    while (i < segments.length) {
      const segType = segments[i]
      if (segType === 0 && i + 2 < segments.length) {
        // Linear: [0, t1, v1]
        const t1 = toFinite(segments[i + 1], NaN)
        const v1 = toFinite(segments[i + 2], NaN)
        if (!Number.isFinite(t1) || !Number.isFinite(v1)) break
        if (timeSec <= t1) {
          const u = t1 - t0 <= 1e-9 ? 1 : clamp((timeSec - t0) / (t1 - t0), 0, 1)
          return lerp(v0, v1, u)
        }
        t0 = t1
        v0 = v1
        i += 3
      } else if (segType === 1 && i + 6 < segments.length) {
        // Bezier: [1, c1t, c1v, c2t, c2v, t1, v1]
        const c1t = toFinite(segments[i + 1], NaN)
        const c1v = toFinite(segments[i + 2], NaN)
        const c2t = toFinite(segments[i + 3], NaN)
        const c2v = toFinite(segments[i + 4], NaN)
        const t1 = toFinite(segments[i + 5], NaN)
        const v1 = toFinite(segments[i + 6], NaN)
        if (![c1t, c1v, c2t, c2v, t1, v1].every(Number.isFinite)) break
        if (timeSec <= t1) {
          const s = solveCubicBezierT(t0, c1t, c2t, t1, timeSec)
          return evalCubicBezier(v0, c1v, c2v, v1, s)
        }
        t0 = t1
        v0 = v1
        i += 7
      } else if ((segType === 2 || segType === 3) && i + 2 < segments.length) {
        // Stepped (2) / InverseStepped (3): [type, t1, v1]
        const t1 = toFinite(segments[i + 1], NaN)
        const v1 = toFinite(segments[i + 2], NaN)
        if (!Number.isFinite(t1) || !Number.isFinite(v1)) break
        if (timeSec <= t1) {
          if (segType === 2) return timeSec < t1 ? v0 : v1
          return timeSec <= t0 ? v0 : v1
        }
        t0 = t1
        v0 = v1
        i += 3
      } else {
        break
      }
    }
    return v0
  }

  const normalizePhysicsInput = (val, pMin, pDef, pMax, normRange, reflect) => {
    const normMin = toFinite(normRange?.Minimum, -10)
    const normDef = toFinite(normRange?.Default, 0)
    const normMax = toFinite(normRange?.Maximum, 10)
    const p = clamp(toFinite(val, pDef), pMin, pMax)
    let normalized = normDef
    if (p > pDef) {
      const diff = pMax - pDef
      if (diff > 1e-6) normalized = normDef + ((p - pDef) / diff) * (normMax - normDef)
    } else if (p < pDef) {
      const diff = pDef - pMin
      if (diff > 1e-6) normalized = normDef - ((pDef - p) / diff) * (normDef - normMin)
    }
    if (reflect) normalized = normDef - (normalized - normDef)
    return Number.isFinite(normalized) ? normalized : normDef
  }

  const createPhysicsRuntime = (physicsJson) => {
    const settings = Array.isArray(physicsJson?.PhysicsSettings) ? physicsJson.PhysicsSettings : []
    if (!settings.length) return null

    const rawGravity = physicsJson?.Meta?.EffectiveForces?.Gravity
    const rawWind = physicsJson?.Meta?.EffectiveForces?.Wind
    const gravity = {
      x: toFinite(rawGravity?.X, 0),
      y: toFinite(rawGravity?.Y, -1)
    }
    const wind = {
      x: toFinite(rawWind?.X, 0),
      y: toFinite(rawWind?.Y, 0)
    }
    const gLen = Math.hypot(gravity.x, gravity.y)
    const gDir = gLen > 1e-6 ? { x: gravity.x / gLen, y: gravity.y / gLen } : { x: 0, y: -1 }
    const fps = clamp(toFinite(physicsJson?.Meta?.Fps, 60), 1, 240)

    const chains = settings.map((setting) => {
      const vertices = Array.isArray(setting?.Vertices) ? setting.Vertices : []
      const normPos = setting?.Normalization?.Position || { Minimum: -10, Default: 0, Maximum: 10 }
      const normAngle = setting?.Normalization?.Angle || { Minimum: -10, Default: 0, Maximum: 10 }
      const state = []
      for (let vi = 0; vi < vertices.length; vi += 1) {
        const v = vertices[vi] || {}
        const rawX = toFinite(v?.Position?.X, vi === 0 ? 0 : state[vi - 1].rawX + gDir.x * 10)
        const rawY = toFinite(v?.Position?.Y, vi === 0 ? 0 : state[vi - 1].rawY + gDir.y * 10)
        let radius = 0
        let restX = rawX
        let restY = rawY
        if (vi > 0) {
          const prev = state[vi - 1]
          const explicitRadius = toFinite(v?.Radius, 0)
          const rawDist = Math.hypot(rawX - prev.rawX, rawY - prev.rawY)
          radius = explicitRadius > 1e-4 ? explicitRadius : (rawDist > 1e-4 ? rawDist : 5)
          restX = prev.restX + gDir.x * radius
          restY = prev.restY + gDir.y * radius
        }
        state.push({
          rawX,
          rawY,
          restX,
          restY,
          x: restX,
          y: restY,
          vx: 0,
          vy: 0,
          radius,
          angleRad: 0,
          localAngleRad: 0,
          mobility: clamp(toFinite(v?.Mobility, 1), 0, 2),
          delay: clamp(toFinite(v?.Delay, 1), 0.05, 10),
          accel: clamp(toFinite(v?.Acceleration, 1), 0.05, 10)
        })
      }
      return { setting, state, normPos, normAngle }
    })

    const getDebugVectors = () => {
      const vectors = []
      for (const { setting, state } of chains) {
        if (state.length < 2) continue
        let maxAngle = 0
        for (let vi = 1; vi < state.length; vi += 1) {
          if (Math.abs(state[vi].angleRad) > Math.abs(maxAngle)) {
            maxAngle = state[vi].angleRad
          }
        }
        if (Math.abs(maxAngle) <= 0.08) continue
        const segs = []
        for (let vi = 1; vi < state.length; vi += 1) {
          const parent = state[vi - 1]
          const cur = state[vi]
          const len = Math.max(1e-4, cur.radius || 1)
          segs.push({
            dx: (cur.x - parent.x) / len,
            dy: (cur.y - parent.y) / len,
            angleRad: cur.angleRad
          })
        }
        vectors.push({ id: setting?.Id || 'chain', angleRad: maxAngle, segments: segs })
      }
      return vectors
    }

    const evaluate = (model, paramIndexById, dtSec, impulseX = 0, impulseY = 0, tuning = null, timeMs = 0) => {
      const safeDt = clamp(toFinite(dtSec, 1 / fps), 0.001, 0.05)
      const safeImpulseX = clamp(toFinite(impulseX, 0), -30, 30)
      const safeImpulseY = clamp(toFinite(impulseY, 0), -30, 30)
      const safeTimeMs = toFinite(timeMs, 0)
      const rawTuning = tuning && typeof tuning === 'object' ? tuning : {}
      const stiffnessScale = rawTuning.stiffnessScale != null && Number.isFinite(Number(rawTuning.stiffnessScale))
        ? clamp(Number(rawTuning.stiffnessScale), 0.25, 3)
        : 1
      const dampingScale = rawTuning.dampingScale != null && Number.isFinite(Number(rawTuning.dampingScale))
        ? clamp(Number(rawTuning.dampingScale), 0.25, 3)
        : 1
      const gravityScale = rawTuning.gravityScale != null && Number.isFinite(Number(rawTuning.gravityScale))
        ? clamp(Number(rawTuning.gravityScale), 0, 2.5)
        : 1
      const windStrength = rawTuning.windStrength != null && Number.isFinite(Number(rawTuning.windStrength))
        ? clamp(Number(rawTuning.windStrength), -2, 2)
        : 0
      const effGravityScale = gravityScale === 1 ? 1 : Math.max(0.05, gravityScale)
      const effWindX = wind.x + windStrength * (0.6 + 0.4 * Math.sin(safeTimeMs * 0.0021))
      const effWindY = wind.y
      const params = model?.parameters
      if (!params?.values) return

      const steps = safeDt > 1 / fps ? Math.min(4, Math.max(1, Math.ceil(safeDt * fps))) : 1
      const stepDt = safeDt / steps
      const gMag = gLen > 1e-6 ? gLen : 1

      for (const { setting, state, normPos, normAngle } of chains) {
        if (!state.length) continue
        const normPosDef = toFinite(normPos?.Default, 0)
        const normAngleDef = toFinite(normAngle?.Default, 0)

        let totalInputX = 0
        let totalInputY = 0
        let totalInputAngle = 0
        for (const inp of setting.Input || []) {
          const pid = inp?.Source?.Id
          const idx = paramIndexById.get(pid)
          if (idx == null) continue
          const pMin = params.minimumValues ? toFinite(params.minimumValues[idx], -30) : -30
          const pMax = params.maximumValues ? toFinite(params.maximumValues[idx], 30) : 30
          const pDef = params.defaultValues ? toFinite(params.defaultValues[idx], 0) : 0
          const val = toFinite(params.values[idx], pDef)
          const w = clamp(toFinite(inp.Weight, 0) / 100, 0, 2)
          const inpType = inp.Type || 'X'
          if (inpType === 'Angle') {
            const normVal = normalizePhysicsInput(val, pMin, pDef, pMax, normAngle, Boolean(inp.Reflect))
            totalInputAngle += (normVal - normAngleDef) * w
          } else {
            const normVal = normalizePhysicsInput(val, pMin, pDef, pMax, normPos, Boolean(inp.Reflect))
            if (inpType === 'Y') totalInputY += (normVal - normPosDef) * w
            else totalInputX += (normVal - normPosDef) * w
          }
        }

        const baseAngleRad = clamp((totalInputAngle * Math.PI) / 180, -Math.PI, Math.PI)
        for (let step = 0; step < steps; step += 1) {
          state[0].x = state[0].restX + totalInputX
          state[0].y = state[0].restY + totalInputY
          state[0].angleRad = baseAngleRad
          state[0].localAngleRad = baseAngleRad

          for (let vi = 1; vi < state.length; vi += 1) {
            const parent = state[vi - 1]
            const cur = state[vi]
            const parentAngle = Number.isFinite(parent.angleRad) ? parent.angleRad : 0
            const cosA = Math.cos(parentAngle)
            const sinA = Math.sin(parentAngle)
            const px = gDir.x * cosA - gDir.y * sinA
            const py = gDir.x * sinA + gDir.y * cosA

            const effGx = lerp(px, gDir.x, cur.mobility) * gMag
            const effGy = lerp(py, gDir.y, cur.mobility) * gMag
            const baseForceScale = cur.accel * cur.radius * 90
            const springScale = baseForceScale * stiffnessScale * effGravityScale
            const forceX = effGx * springScale + effWindX * cur.mobility * baseForceScale + safeImpulseX * cur.radius * 24 * cur.mobility
            const forceY = effGy * springScale + effWindY * cur.mobility * baseForceScale + safeImpulseY * cur.radius * 24 * cur.mobility

            const prevX = cur.x
            const prevY = cur.y
            const damp = Math.exp(-stepDt * ((4.0 * dampingScale) / cur.delay))
            const vx = cur.vx * damp + (forceX / cur.delay) * stepDt
            const vy = cur.vy * damp + (forceY / cur.delay) * stepDt
            cur.x += vx * stepDt
            cur.y += vy * stepDt

            const dx = cur.x - parent.x
            const dy = cur.y - parent.y
            const dist = Math.hypot(dx, dy)
            if (Number.isFinite(dist) && dist > 1e-6) {
              const inv = cur.radius / dist
              cur.x = parent.x + dx * inv
              cur.y = parent.y + dy * inv
            } else {
              cur.x = parent.x + gDir.x * cur.radius
              cur.y = parent.y + gDir.y * cur.radius
            }

            cur.vx = clamp((cur.x - prevX) / stepDt, -500, 500)
            cur.vy = clamp((cur.y - prevY) / stepDt, -500, 500)

            if (!Number.isFinite(cur.x) || !Number.isFinite(cur.y) || !Number.isFinite(cur.vx) || !Number.isFinite(cur.vy)) {
              cur.x = parent.x + gDir.x * cur.radius
              cur.y = parent.y + gDir.y * cur.radius
              cur.vx = 0
              cur.vy = 0
              cur.angleRad = parentAngle
              cur.localAngleRad = 0
              continue
            }

            const ux = (cur.x - parent.x) / cur.radius
            const uy = (cur.y - parent.y) / cur.radius
            const worldAngle = Math.atan2(gDir.x * uy - gDir.y * ux, gDir.x * ux + gDir.y * uy)
            cur.angleRad = Number.isFinite(worldAngle) ? worldAngle : 0
            cur.localAngleRad = Number.isFinite(worldAngle - parentAngle) ? (worldAngle - parentAngle) : 0
          }
        }

        for (const out of setting.Output || []) {
          const pid = out?.Destination?.Id
          const idx = paramIndexById.get(pid)
          if (idx == null) continue
          const vIdx = clamp(Math.floor(toFinite(out.VertexIndex, 1)), 0, state.length - 1)
          const weight = clamp(toFinite(out.Weight, 100) / 100, 0, 1)
          const scale = toFinite(out.Scale, 1)
          const sign = out.Reflect ? -1 : 1
          const outType = out.Type || 'Angle'
          let rawOut = 0
          if (outType === 'X') {
            rawOut = vIdx >= 1
              ? (state[vIdx].x - state[vIdx - 1].x) - gDir.x * state[vIdx].radius
              : (state[0].x - state[0].restX)
          } else if (outType === 'Y') {
            rawOut = vIdx >= 1
              ? (state[vIdx].y - state[vIdx - 1].y) - gDir.y * state[vIdx].radius
              : (state[0].y - state[0].restY)
          } else {
            rawOut = vIdx >= 1 ? state[vIdx].localAngleRad : 0
          }
          const delta = rawOut * scale * weight * sign
          if (!Number.isFinite(delta)) continue
          const minV = params.minimumValues ? toFinite(params.minimumValues[idx], -30) : -30
          const maxV = params.maximumValues ? toFinite(params.maximumValues[idx], 30) : 30
          params.values[idx] = clamp(toFinite(params.values[idx], 0) + delta, minV, maxV)
        }
      }
    }

    return { evaluate, getDebugVectors }
  }

  const parseModelParameterGroups = (modelJson) => {
    const groups = Array.isArray(modelJson?.Groups) ? modelJson.Groups : []
    const eyeBlink = []
    const lipSync = []
    for (const group of groups) {
      if (!group || group.Target !== 'Parameter' || !Array.isArray(group.Ids)) continue
      const target = group.Name === 'EyeBlink' ? eyeBlink : group.Name === 'LipSync' ? lipSync : null
      if (!target) continue
      for (const rawId of group.Ids) {
        if (typeof rawId === 'string') {
          const trimmed = rawId.trim()
          if (trimmed && !target.includes(trimmed)) target.push(trimmed)
        }
      }
    }
    return {
      eyeBlinkIds: eyeBlink.length > 0 ? eyeBlink : ['ParamEyeLOpen', 'ParamEyeROpen'],
      lipSyncIds: lipSync.length > 0 ? lipSync : ['ParamMouthOpenY']
    }
  }

  const createPoseRuntime = (poseJson, model) => {
    const partIds = Array.isArray(model?.parts?.ids) ? model.parts.ids : []
    const partOpacities = model?.parts?.opacities
    const rawGroups = Array.isArray(poseJson?.Groups) ? poseJson.Groups : []
    if (!partIds.length || !partOpacities || !rawGroups.length) return null

    const partIndexById = new Map(partIds.map((id, i) => [id, i]))
    const rawFadeIn = poseJson?.FadeInTime
    const fadeInSec = rawFadeIn != null && Number.isFinite(Number(rawFadeIn))
      ? Math.max(0, Number(rawFadeIn))
      : 0.5

    const groups = []
    for (const rawGroup of rawGroups) {
      const items = Array.isArray(rawGroup)
        ? rawGroup
        : (Array.isArray(rawGroup?.Parts) ? rawGroup.Parts : [])
      const entries = []
      for (const item of items) {
        const id = typeof item?.Id === 'string' ? item.Id : ''
        const partIdx = partIndexById.get(id)
        if (partIdx == null) continue
        const linkIndices = []
        if (Array.isArray(item.Link)) {
          for (const lid of item.Link) {
            const lIdx = partIndexById.get(lid)
            if (lIdx != null && lIdx !== partIdx && !linkIndices.includes(lIdx)) {
              linkIndices.push(lIdx)
            }
          }
        }
        entries.push({ id, partIdx, linkIndices, opacity: 0, lastAppliedOpacity: 0 })
      }
      if (!entries.length) continue

      let initialActive = 0
      for (let i = 0; i < entries.length; i += 1) {
        if ((Number(partOpacities[entries[i].partIdx]) || 0) > 0.001) {
          initialActive = i
          break
        }
      }
      for (let i = 0; i < entries.length; i += 1) {
        const op = i === initialActive ? 1 : 0
        entries[i].opacity = op
        entries[i].lastAppliedOpacity = op
        partOpacities[entries[i].partIdx] = op
        for (const lIdx of entries[i].linkIndices) {
          partOpacities[lIdx] = op
        }
      }
      groups.push({ activeIndex: initialActive, manualPending: false, entries })
    }

    if (!groups.length) return null

    const setActivePart = (partId, groupIndex = null) => {
      const target = typeof partId === 'string' ? partId.trim() : ''
      if (!target) return false
      const lower = target.toLowerCase()
      const candidates = groupIndex != null && Number.isInteger(groupIndex) && groups[groupIndex]
        ? [groups[groupIndex]]
        : groups
      for (const group of candidates) {
        let matchIdx = group.entries.findIndex((e) => e.id === target)
        if (matchIdx < 0) matchIdx = group.entries.findIndex((e) => e.id.toLowerCase() === lower)
        if (matchIdx >= 0) {
          group.activeIndex = matchIdx
          group.manualPending = true
          return true
        }
      }
      return false
    }

    const getGroups = (partLabels = {}) => groups.map((group, idx) => ({
      id: `pose-group-${idx}`,
      activeIndex: group.activeIndex,
      activePartId: group.entries[group.activeIndex]?.id || '',
      parts: group.entries.map((e) => ({
        id: e.id,
        label: (partLabels && Object.hasOwn(partLabels, e.id) && partLabels[e.id]) ? partLabels[e.id] : e.id,
        opacity: e.opacity
      }))
    }))

    const evaluate = (targetModel, dtSec) => {
      const opacities = targetModel?.parts?.opacities
      if (!opacities) return
      const eps = 1e-4
      const step = fadeInSec <= 0 ? 1 : clamp(Math.max(0, dtSec) / fadeInSec, 0, 1)

      for (const group of groups) {
        const { entries } = group
        let nextActive = group.activeIndex
        if (!group.manualPending) {
          for (let i = 0; i < entries.length; i += 1) {
            if (i === group.activeIndex) continue
            const entry = entries[i]
            const curOp = Number(opacities[entry.partIdx]) || 0
            if (curOp > eps && Math.abs(curOp - entry.lastAppliedOpacity) > eps) {
              nextActive = i
              break
            }
          }
          if (nextActive === group.activeIndex) {
            const activeCur = Number(opacities[entries[group.activeIndex].partIdx]) || 0
            if (activeCur <= eps) {
              for (let i = 0; i < entries.length; i += 1) {
                if ((Number(opacities[entries[i].partIdx]) || 0) > eps) {
                  nextActive = i
                  break
                }
              }
            }
          }
          group.activeIndex = nextActive
        }

        let allSettled = true
        for (let i = 0; i < entries.length; i += 1) {
          const entry = entries[i]
          const targetOp = i === nextActive ? 1 : 0
          if (fadeInSec <= 0) {
            entry.opacity = targetOp
          } else {
            entry.opacity = i === nextActive
              ? clamp(entry.opacity + step, 0, 1)
              : clamp(entry.opacity - step, 0, 1)
          }
          if (Math.abs(entry.opacity - targetOp) > eps) allSettled = false
          opacities[entry.partIdx] = entry.opacity
          for (const lIdx of entry.linkIndices) {
            opacities[lIdx] = entry.opacity
          }
          entry.lastAppliedOpacity = entry.opacity
        }
        if (group.manualPending && allSettled) {
          group.manualPending = false
        }
      }
    }

    return { evaluate, setActivePart, getGroups }
  }

  const normalizeExpressionEntries = (expr) => {
    const map = new Map()
    if (!expr) return map
    if (Array.isArray(expr.Parameters)) {
      for (const p of expr.Parameters) {
        if (!p?.Id) continue
        map.set(p.Id, { value: Number(p.Value) || 0, blend: p.Blend || 'Add' })
      }
    } else if (expr.parameters && typeof expr.parameters === 'object') {
      for (const [pid, val] of Object.entries(expr.parameters)) {
        map.set(pid, { value: Number(val) || 0, blend: 'Overwrite' })
      }
    }
    return map
  }

  const evaluateExpressionEntry = (baseVal, entry, weight) => {
    const w = clamp(weight, 0, 1)
    if (entry.blend === 'Add') return baseVal + entry.value * w
    if (entry.blend === 'Multiply') return baseVal * lerp(1, entry.value, w)
    return lerp(baseVal, entry.value, w)
  }

  const parseDisplayInfoLabels = (cdiJson) => {
    const parameters = {}
    const parameterGroups = {}
    const parameterGroupByParamId = {}
    const parts = {}
    if (!cdiJson || typeof cdiJson !== 'object') {
      return { parameters, parameterGroups, parameterGroupByParamId, parts }
    }
    if (Array.isArray(cdiJson.Parameters)) {
      for (const item of cdiJson.Parameters) {
        const id = typeof item?.Id === 'string' ? item.Id.trim() : ''
        const name = typeof item?.Name === 'string' ? item.Name.trim() : ''
        const groupId = typeof item?.GroupId === 'string' ? item.GroupId.trim() : ''
        if (id && id !== '__proto__' && id !== 'constructor' && id !== 'prototype') {
          parameters[id] = name || id
          if (groupId && groupId !== '__proto__' && groupId !== 'constructor' && groupId !== 'prototype') {
            parameterGroupByParamId[id] = groupId
          }
        }
      }
    }
    if (Array.isArray(cdiJson.ParameterGroups)) {
      for (const item of cdiJson.ParameterGroups) {
        const id = typeof item?.Id === 'string' ? item.Id.trim() : ''
        const name = typeof item?.Name === 'string' ? item.Name.trim() : ''
        if (id && id !== '__proto__' && id !== 'constructor' && id !== 'prototype') parameterGroups[id] = name || id
      }
    }
    if (Array.isArray(cdiJson.Parts)) {
      for (const item of cdiJson.Parts) {
        const id = typeof item?.Id === 'string' ? item.Id.trim() : ''
        const name = typeof item?.Name === 'string' ? item.Name.trim() : ''
        if (id && id !== '__proto__' && id !== 'constructor' && id !== 'prototype') parts[id] = name || id
      }
    }
    return { parameters, parameterGroups, parameterGroupByParamId, parts }
  }

  const computeModelBottomY = (model) => {
    const positions = model?.drawables?.vertexPositions
    if (!Array.isArray(positions) || !positions.length) return null
    let minY = Infinity
    for (const verts of positions) {
      if (!verts) continue
      for (let i = 1; i < verts.length; i += 2) {
        const y = verts[i]
        if (Number.isFinite(y) && y < minY) minY = y
      }
    }
    return Number.isFinite(minY) ? minY : null
  }

  const resolveModelFrameTransform = (model, layout = null, motionTransform = null, camera = null, targetAspect = null) => {
    const info = model?.canvasinfo || {}
    const rawW = Math.max(1e-6, toFinite(info.CanvasWidth, 2))
    const rawH = Math.max(1e-6, toFinite(info.CanvasHeight, 2))
    const rawCx = info.CanvasOriginX != null
      ? toFinite(info.CanvasOriginX, rawW * 0.5)
      : (info.CentralPosX != null ? toFinite(info.CentralPosX, rawW * 0.5) : rawW * 0.5)
    const rawCy = info.CanvasOriginY != null
      ? toFinite(info.CanvasOriginY, rawH * 0.5)
      : (info.CentralPosY != null ? toFinite(info.CentralPosY, rawH * 0.5) : rawH * 0.5)
    let cw = rawW
    let ch = rawH
    let cx = rawCx
    let cy = rawCy
    if (targetAspect != null && Number.isFinite(targetAspect) && targetAspect > 1e-4) {
      const modelAspect = rawW / rawH
      if (Math.abs(modelAspect - targetAspect) > 1e-4) {
        if (targetAspect > modelAspect) {
          cw = rawH * targetAspect
          cx = rawCx + (cw - rawW) * 0.5
        } else {
          ch = rawW / targetAspect
          cy = rawCy + (ch - rawH) * 0.5
        }
      }
    }
    const basePpu = Math.max(1e-6, toFinite(info.PixelsPerUnit, 1))
    let ppu = basePpu

    if (layout && typeof layout === 'object') {
      const modelWidthUnits = rawW / basePpu
      const modelHeightUnits = rawH / basePpu
      let scale = 1
      const hasWidth = layout.Width != null && Number.isFinite(Number(layout.Width)) && Number(layout.Width) > 0
      const hasHeight = layout.Height != null && Number.isFinite(Number(layout.Height)) && Number(layout.Height) > 0
      if (hasWidth) {
        scale = Number(layout.Width) / modelWidthUnits
      }
      if (hasHeight) {
        scale = Number(layout.Height) / modelHeightUnits
      }
      if (!hasWidth && !hasHeight) {
        if (layout.Left != null && layout.Right != null && Number.isFinite(Number(layout.Left)) && Number.isFinite(Number(layout.Right))) {
          const spanW = Math.abs(Number(layout.Right) - Number(layout.Left))
          if (spanW > 1e-6) scale = spanW / modelWidthUnits
        } else if (layout.Top != null && layout.Bottom != null && Number.isFinite(Number(layout.Top)) && Number.isFinite(Number(layout.Bottom))) {
          const spanH = Math.abs(Number(layout.Top) - Number(layout.Bottom))
          if (spanH > 1e-6) scale = spanH / modelHeightUnits
        }
      }
      ppu = basePpu * scale

      let offsetX = 0
      let offsetY = 0
      if (layout.CenterX != null && Number.isFinite(Number(layout.CenterX))) {
        offsetX = Number(layout.CenterX)
      } else if (layout.Left != null && Number.isFinite(Number(layout.Left))) {
        offsetX = Number(layout.Left) + (modelWidthUnits * scale) * 0.5
      } else if (layout.Right != null && Number.isFinite(Number(layout.Right))) {
        offsetX = Number(layout.Right) - (modelWidthUnits * scale) * 0.5
      }

      if (layout.CenterY != null && Number.isFinite(Number(layout.CenterY))) {
        offsetY = Number(layout.CenterY)
      } else if (layout.Top != null && Number.isFinite(Number(layout.Top))) {
        offsetY = Number(layout.Top) - (modelHeightUnits * scale) * 0.5
      } else if (layout.Bottom != null && Number.isFinite(Number(layout.Bottom))) {
        offsetY = Number(layout.Bottom) + (modelHeightUnits * scale) * 0.5
      }

      cx += offsetX * (cw * 0.5)
      cy -= offsetY * (ch * 0.5)
    }

    if (camera && typeof camera === 'object') {
      const camZoom = Number.isFinite(Number(camera.zoom)) ? clamp(Number(camera.zoom), 0.5, 2.5) : 1
      const camOffX = Number.isFinite(Number(camera.offsetX)) ? clamp(Number(camera.offsetX), -1, 1) : 0
      const camOffY = Number.isFinite(Number(camera.offsetY)) ? clamp(Number(camera.offsetY), -1, 1) : 0
      ppu *= camZoom
      cx += camOffX * (cw * 0.5)
      cy -= camOffY * (ch * 0.5)
    }

    const scaleX = motionTransform && Number.isFinite(Number(motionTransform.scaleX))
      ? Number(motionTransform.scaleX)
      : 1
    const scaleY = motionTransform && Number.isFinite(Number(motionTransform.scaleY))
      ? Number(motionTransform.scaleY)
      : 1
    const tiltRad = motionTransform && Number.isFinite(Number(motionTransform.tiltRad))
      ? Number(motionTransform.tiltRad)
      : 0
    const modelBottomY = motionTransform && Number.isFinite(Number(motionTransform.modelBottomY))
      ? Number(motionTransform.modelBottomY)
      : null
    const anchorY = modelBottomY != null ? modelBottomY * ppu : (cy - ch)

    return { cw, ch, cx, cy, ppu, scaleX, scaleY, anchorY, tiltRad }
  }

  const projectStagePoint = (ax, ay, { cx, cy, scaleX = 1, scaleY = 1, anchorY = 0, tiltRad = 0 }) => {
    const sx = ax * scaleX
    const sy = (ay - anchorY) * scaleY
    if (tiltRad === 0) {
      return [cx + sx, cy - (sy + anchorY)]
    }
    const c = Math.cos(tiltRad)
    const s = Math.sin(tiltRad)
    const tx = sx * c + sy * s
    const ty = -sx * s + sy * c + anchorY
    return [cx + tx, cy - ty]
  }

  const inverseStagePoint = (px, py, { cx, cy, ppu, scaleX = 1, scaleY = 1, anchorY = 0, tiltRad = 0 }) => {
    const tx = px - cx
    const ty = cy - py
    const dty = ty - anchorY
    let sx = tx
    let sy = dty
    if (tiltRad !== 0) {
      const c = Math.cos(tiltRad)
      const s = Math.sin(tiltRad)
      sx = tx * c - dty * s
      sy = tx * s + dty * c
    }
    const safeScaleX = Math.abs(scaleX) < 1e-4 ? (scaleX < 0 ? -1e-4 : 1e-4) : scaleX
    const safeScaleY = Math.abs(scaleY) < 1e-4 ? (scaleY < 0 ? -1e-4 : 1e-4) : scaleY
    const ax = sx / safeScaleX
    const ay = sy / safeScaleY + anchorY
    return [ax / ppu, ay / ppu]
  }

  const VS_SOURCE = `#version 300 es
    in vec2 a_pos;
    in vec2 a_uv;
    uniform vec4 u_canvasInfo;
    uniform vec4 u_stageTransform;
    out vec2 v_uv;
    void main() {
      float cw = max(1.0, u_canvasInfo.x);
      float ch = max(1.0, u_canvasInfo.y);
      float cx = u_canvasInfo.z;
      float cy = u_canvasInfo.w;
      float sx = a_pos.x * u_stageTransform.x;
      float sy = (a_pos.y - u_stageTransform.z) * u_stageTransform.y;
      float c = cos(u_stageTransform.w);
      float s = sin(u_stageTransform.w);
      float tx = sx * c + sy * s;
      float ty = -sx * s + sy * c + u_stageTransform.z;
      float px = cx + tx;
      float py = cy - ty;
      float clipX = (px / cw) * 2.0 - 1.0;
      float clipY = 1.0 - (py / ch) * 2.0;
      gl_Position = vec4(clipX, clipY, 0.0, 1.0);
      v_uv = a_uv;
    }
  `

  const FS_SOURCE = `#version 300 es
    precision mediump float;
    in vec2 v_uv;
    uniform sampler2D u_tex;
    uniform float u_opacity;
    uniform float u_alphaCutoff;
    uniform float u_premultipliedTex;
    uniform vec4 u_multiplyColor;
    uniform vec4 u_screenColor;
    uniform sampler2D u_maskTex;
    uniform vec2 u_viewportSize;
    uniform float u_useMaskTex;
    out vec4 outColor;
    void main() {
      vec4 tex = texture(u_tex, v_uv);
      if (u_alphaCutoff > 0.0 && tex.a <= u_alphaCutoff) {
        discard;
      }
      float alpha = tex.a * u_opacity * u_multiplyColor.a;
      vec3 rgb = tex.rgb * u_multiplyColor.rgb;
      if (u_premultipliedTex > 0.5) {
        rgb = rgb + u_screenColor.rgb * tex.a - (rgb * u_screenColor.rgb);
        outColor = vec4(rgb * (u_opacity * u_multiplyColor.a), alpha);
      } else {
        rgb = rgb + u_screenColor.rgb - (rgb * u_screenColor.rgb);
        outColor = vec4(rgb * alpha, alpha);
      }
      if (u_useMaskTex > 0.5) {
        vec4 maskSample = texture(u_maskTex, gl_FragCoord.xy / max(vec2(1.0), u_viewportSize));
        float maskAlpha = u_useMaskTex > 1.5 ? (1.0 - maskSample.a) : maskSample.a;
        outColor *= clamp(maskAlpha, 0.0, 1.0);
      }
    }
  `

  const LINE_VS_SOURCE = `#version 300 es
    in vec2 a_pos;
    uniform vec2 u_res;
    void main() {
      float clipX = (a_pos.x / max(1.0, u_res.x)) * 2.0 - 1.0;
      float clipY = 1.0 - (a_pos.y / max(1.0, u_res.y)) * 2.0;
      gl_Position = vec4(clipX, clipY, 0.0, 1.0);
    }
  `

  const LINE_FS_SOURCE = `#version 300 es
    precision mediump float;
    uniform vec4 u_color;
    out vec4 outColor;
    void main() {
      outColor = u_color;
    }
  `

  const computeCubismActiveBounds = (model, stageFrame, modelOpacity = 1) => {
    const drawables = model?.drawables
    if (!drawables || !drawables.count || !stageFrame) return null
    const { ppu } = stageFrame
    let minX = Infinity
    let minY = Infinity
    let maxX = -Infinity
    let maxY = -Infinity
    for (let idx = 0; idx < drawables.count; idx += 1) {
      const dynFlag = drawables.dynamicFlags ? drawables.dynamicFlags[idx] : 1
      if ((dynFlag & 1) === 0) continue
      const opacity = (drawables.opacities ? drawables.opacities[idx] : 1) * modelOpacity
      if (opacity <= 0) continue
      const verts = drawables.vertexPositions?.[idx]
      if (!verts || verts.length < 2) continue
      for (let i = 0; i < verts.length; i += 2) {
        const [px, py] = projectStagePoint(verts[i] * ppu, verts[i + 1] * ppu, stageFrame)
        if (px < minX) minX = px
        if (py < minY) minY = py
        if (px > maxX) maxX = px
        if (py > maxY) maxY = py
      }
    }
    if (!Number.isFinite(minX) || !Number.isFinite(minY) || maxX <= minX || maxY <= minY) return null
    return { left: minX, top: minY, right: maxX, bottom: maxY, width: maxX - minX, height: maxY - minY }
  }

  const computeCubismDebugOverlay = (model, hitAreas, stageFrame, modelOpacity = 1, physicsVectors = []) => {
    const drawables = model?.drawables
    const { cx, cy, ppu, anchorY } = stageFrame
    const boundsBoxLines = []
    const hitAreaBoxes = []
    const physicsLines = []
    const anchorCrosshair = [
      cx - 5, cy - anchorY, cx + 5, cy - anchorY,
      cx, cy - anchorY - 5, cx, cy - anchorY + 5
    ]
    if (!drawables || !drawables.count) {
      return { boundsBox: null, boundsBoxLines, hitAreaBoxes, anchorCrosshair, physicsLines }
    }
    let minX = Infinity
    let minY = Infinity
    let maxX = -Infinity
    let maxY = -Infinity
    for (let idx = 0; idx < drawables.count; idx += 1) {
      const dynFlag = drawables.dynamicFlags ? drawables.dynamicFlags[idx] : 1
      if ((dynFlag & 1) === 0) continue
      const opacity = (drawables.opacities ? drawables.opacities[idx] : 1) * modelOpacity
      if (opacity <= 0) continue
      const verts = drawables.vertexPositions?.[idx]
      if (!verts || verts.length < 2) continue
      for (let i = 0; i < verts.length; i += 2) {
        const [px, py] = projectStagePoint(verts[i] * ppu, verts[i + 1] * ppu, stageFrame)
        if (px < minX) minX = px
        if (py < minY) minY = py
        if (px > maxX) maxX = px
        if (py > maxY) maxY = py
      }
    }
    let boundsBox = null
    if (Number.isFinite(minX) && Number.isFinite(minY) && maxX > minX && maxY > minY) {
      boundsBox = { x: minX, y: minY, width: maxX - minX, height: maxY - minY }
      boundsBoxLines.push(
        minX, minY, maxX, minY,
        maxX, minY, maxX, maxY,
        maxX, maxY, minX, maxY,
        minX, maxY, minX, minY
      )
    }

    const drawableIds = drawables.ids || []
    for (const area of hitAreas || []) {
      const areaId = area?.Id || area?.id || ''
      if (!areaId) continue
      const dIdx = drawableIds.indexOf(areaId)
      if (dIdx < 0) continue
      const verts = drawables.vertexPositions?.[dIdx]
      if (!verts || verts.length < 2) continue
      let hMinX = Infinity
      let hMinY = Infinity
      let hMaxX = -Infinity
      let hMaxY = -Infinity
      for (let i = 0; i < verts.length; i += 2) {
        const [px, py] = projectStagePoint(verts[i] * ppu, verts[i + 1] * ppu, stageFrame)
        if (px < hMinX) hMinX = px
        if (py < hMinY) hMinY = py
        if (px > hMaxX) hMaxX = px
        if (py > hMaxY) hMaxY = py
      }
      if (Number.isFinite(hMinX) && Number.isFinite(hMinY) && hMaxX >= hMinX && hMaxY >= hMinY) {
        const w = Math.max(1, hMaxX - hMinX)
        const h = Math.max(1, hMaxY - hMinY)
        hitAreaBoxes.push({
          id: area?.Name || area?.name || areaId,
          x: hMinX,
          y: hMinY,
          width: w,
          height: h,
          lines: [
            hMinX, hMinY, hMinX + w, hMinY,
            hMinX + w, hMinY, hMinX + w, hMinY + h,
            hMinX + w, hMinY + h, hMinX, hMinY + h,
            hMinX, hMinY + h, hMinX, hMinY
          ]
        })
      }
    }
    if (Array.isArray(physicsVectors) && physicsVectors.length > 0) {
      const originX = boundsBox ? boundsBox.x + boundsBox.width * 0.5 : cx
      const originY = boundsBox ? boundsBox.y + boundsBox.height * 0.25 : cy
      const facingDir = stageFrame.scaleX < 0 ? -1 : 1
      for (let vIdx = 0; vIdx < physicsVectors.length; vIdx += 1) {
        const vec = physicsVectors[vIdx]
        if (!vec || !Array.isArray(vec.segments) || !vec.segments.length) continue
        let vx = originX + (vIdx - (physicsVectors.length - 1) * 0.5) * 8
        let vy = originY
        for (const seg of vec.segments) {
          const nx = vx + (Number(seg.dx) || 0) * 16 * facingDir
          const ny = vy - (Number(seg.dy) || 0) * 16
          if ([vx, vy, nx, ny].every(Number.isFinite)) {
            physicsLines.push(vx, vy, nx, ny)
          }
          vx = nx
          vy = ny
        }
      }
    }
    return { boundsBox, boundsBoxLines, hitAreaBoxes, anchorCrosshair, physicsLines }
  }

  const createCubismWebGl2Renderer = (canvas) => {
    const gl = canvas?.getContext?.('webgl2', { alpha: true, premultipliedAlpha: true, antialias: true, stencil: true })
    if (!gl) return null

    const compile = (type, src) => {
      const sh = gl.createShader(type)
      if (!sh) return null
      gl.shaderSource(sh, src)
      gl.compileShader(sh)
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
        gl.deleteShader(sh)
        return null
      }
      return sh
    }

    const compileProgram = (vsSrc, fsSrc) => {
      const vs = compile(gl.VERTEX_SHADER, vsSrc)
      const fs = compile(gl.FRAGMENT_SHADER, fsSrc)
      if (!vs || !fs) {
        if (vs) gl.deleteShader?.(vs)
        if (fs) gl.deleteShader?.(fs)
        return null
      }
      const nextProgram = gl.createProgram()
      if (!nextProgram) {
        gl.deleteShader?.(vs)
        gl.deleteShader?.(fs)
        return null
      }
      gl.attachShader(nextProgram, vs)
      gl.attachShader(nextProgram, fs)
      gl.linkProgram(nextProgram)
      gl.deleteShader?.(vs)
      gl.deleteShader?.(fs)
      if (!gl.getProgramParameter(nextProgram, gl.LINK_STATUS)) {
        gl.deleteProgram?.(nextProgram)
        return null
      }
      return nextProgram
    }

    let program = null
    let posLoc = -1
    let uvLoc = -1
    let canvasInfoLoc = null
    let stageTransformLoc = null
    let opacityLoc = null
    let alphaCutoffLoc = null
    let premultipliedTexLoc = null
    let mulColorLoc = null
    let screenColorLoc = null
    let maskTexLoc = null
    let viewportSizeLoc = null
    let useMaskTexLoc = null
    let posBuf = null
    let uvBuf = null
    let idxBuf = null
    let maskFbo = null
    let maskTex = null
    let maskWidth = 0
    let maskHeight = 0
    let lastFboMaskKey = ''
    let lastMaskFboDraws = 0
    let lastMaskFboSkips = 0
    let lastDrawableCount = 0
    let lastVisibleDrawables = 0
    let lastMaskedDrawables = 0
    const anisoExt = typeof gl.getExtension === 'function'
      ? (gl.getExtension('EXT_texture_filter_anisotropic') || gl.getExtension('WEBKIT_EXT_TEXTURE_FILTER_ANISOTROPIC') || null)
      : null
    const maxAniso = anisoExt && typeof gl.getParameter === 'function' && anisoExt.MAX_TEXTURE_MAX_ANISOTROPY_EXT != null
      ? Math.min(4, Math.max(1, Number(gl.getParameter(anisoExt.MAX_TEXTURE_MAX_ANISOTROPY_EXT)) || 1))
      : 1
    let maskFboSupported = (
      typeof gl.createFramebuffer === 'function' &&
      typeof gl.bindFramebuffer === 'function' &&
      typeof gl.framebufferTexture2D === 'function' &&
      typeof gl.checkFramebufferStatus === 'function' &&
      gl.FRAMEBUFFER !== undefined &&
      gl.COLOR_ATTACHMENT0 !== undefined &&
      gl.FRAMEBUFFER_COMPLETE !== undefined &&
      gl.TEXTURE1 !== undefined &&
      typeof gl.activeTexture === 'function'
    )
    let activeMasksScratch = []
    let debugProgram = null
    let debugPosLoc = -1
    let debugResLoc = null
    let debugColorLoc = null
    let debugBuf = null
    let debugResourcesWanted = false
    const glTextures = []
    let glTextureSources = []
    let scratchVerts = new Float32Array(0)
    const scratchMul = [1, 1, 1, 1]
    const scratchScr = [0, 0, 0, 0]
    let renderOrderScratch = []
    const uvCache = new WeakMap()
    const idxCache = new WeakMap()
    const toCachedFloat32 = (arr) => {
      if (arr instanceof Float32Array) return arr
      if (arr && typeof arr === 'object') {
        const cached = uvCache.get(arr)
        if (cached && cached.length === arr.length) return cached
        const next = new Float32Array(arr)
        uvCache.set(arr, next)
        return next
      }
      return new Float32Array(arr || [])
    }
    const toCachedUint16 = (arr) => {
      if (arr instanceof Uint16Array) return arr
      if (arr && typeof arr === 'object') {
        const cached = idxCache.get(arr)
        if (cached && cached.length === arr.length) return cached
        const next = new Uint16Array(arr)
        idxCache.set(arr, next)
        return next
      }
      return new Uint16Array(arr || [])
    }
    let contextLost = Boolean(gl.isContextLost?.())
    const usesPremultipliedUpload = gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL !== undefined

    const initDebugResources = () => {
      if (debugProgram && debugBuf) return true
      const nextDebug = compileProgram(LINE_VS_SOURCE, LINE_FS_SOURCE)
      if (!nextDebug) return false
      debugProgram = nextDebug
      debugPosLoc = gl.getAttribLocation(debugProgram, 'a_pos')
      debugResLoc = gl.getUniformLocation(debugProgram, 'u_res')
      debugColorLoc = gl.getUniformLocation(debugProgram, 'u_color')
      debugBuf = gl.createBuffer()
      return Boolean(debugBuf)
    }

    const initGlResources = () => {
      const nextProgram = compileProgram(VS_SOURCE, FS_SOURCE)
      if (!nextProgram) return false

      program = nextProgram
      posLoc = gl.getAttribLocation(program, 'a_pos')
      uvLoc = gl.getAttribLocation(program, 'a_uv')
      canvasInfoLoc = gl.getUniformLocation(program, 'u_canvasInfo')
      stageTransformLoc = gl.getUniformLocation(program, 'u_stageTransform')
      opacityLoc = gl.getUniformLocation(program, 'u_opacity')
      alphaCutoffLoc = gl.getUniformLocation(program, 'u_alphaCutoff')
      premultipliedTexLoc = gl.getUniformLocation(program, 'u_premultipliedTex')
      mulColorLoc = gl.getUniformLocation(program, 'u_multiplyColor')
      screenColorLoc = gl.getUniformLocation(program, 'u_screenColor')
      maskTexLoc = gl.getUniformLocation(program, 'u_maskTex')
      viewportSizeLoc = gl.getUniformLocation(program, 'u_viewportSize')
      useMaskTexLoc = gl.getUniformLocation(program, 'u_useMaskTex')
      posBuf = gl.createBuffer()
      uvBuf = gl.createBuffer()
      idxBuf = gl.createBuffer()
      if (debugResourcesWanted) {
        initDebugResources()
      }
      return true
    }

    const destroyMaskFbo = () => {
      if (maskFbo && !gl.isContextLost?.()) {
        gl.deleteFramebuffer?.(maskFbo)
      }
      if (maskTex && !gl.isContextLost?.()) {
        gl.deleteTexture?.(maskTex)
      }
      maskFbo = null
      maskTex = null
      maskWidth = 0
      maskHeight = 0
      lastFboMaskKey = ''
    }

    const ensureMaskFbo = (w, h) => {
      if (!maskFboSupported) return false
      const targetW = Math.max(1, Math.round(w))
      const targetH = Math.max(1, Math.round(h))
      if (maskFbo && maskTex && maskWidth === targetW && maskHeight === targetH) return true
      destroyMaskFbo()
      const nextTex = gl.createTexture()
      const nextFbo = gl.createFramebuffer()
      if (!nextTex || !nextFbo) {
        if (nextTex) gl.deleteTexture?.(nextTex)
        if (nextFbo) gl.deleteFramebuffer?.(nextFbo)
        maskFboSupported = false
        return false
      }
      gl.bindTexture(gl.TEXTURE_2D, nextTex)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, targetW, targetH, 0, gl.RGBA, gl.UNSIGNED_BYTE, null)
      gl.bindTexture(gl.TEXTURE_2D, null)
      gl.bindFramebuffer(gl.FRAMEBUFFER, nextFbo)
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, nextTex, 0)
      const complete = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE
      gl.bindFramebuffer(gl.FRAMEBUFFER, null)
      if (!complete) {
        gl.deleteFramebuffer?.(nextFbo)
        gl.deleteTexture?.(nextTex)
        maskFboSupported = false
        return false
      }
      maskFbo = nextFbo
      maskTex = nextTex
      maskWidth = targetW
      maskHeight = targetH
      lastFboMaskKey = ''
      return true
    }

    if (!initGlResources()) return null

    const onContextLost = (e) => {
      e?.preventDefault?.()
      contextLost = true
      glTextures.length = 0
      glTextureSources = []
      program = null
      posBuf = null
      uvBuf = null
      idxBuf = null
      maskFbo = null
      maskTex = null
      maskWidth = 0
      maskHeight = 0
      lastFboMaskKey = ''
      if (debugBuf) gl.deleteBuffer?.(debugBuf)
      if (debugProgram) gl.deleteProgram?.(debugProgram)
      debugProgram = null
      debugPosLoc = -1
      debugResLoc = null
      debugColorLoc = null
      debugBuf = null
    }

    const onContextRestored = () => {
      contextLost = false
      glTextures.length = 0
      glTextureSources = []
      maskFboSupported = (
        typeof gl.createFramebuffer === 'function' &&
        typeof gl.bindFramebuffer === 'function' &&
        typeof gl.framebufferTexture2D === 'function' &&
        typeof gl.checkFramebufferStatus === 'function' &&
        gl.FRAMEBUFFER !== undefined &&
        gl.COLOR_ATTACHMENT0 !== undefined &&
        gl.FRAMEBUFFER_COMPLETE !== undefined &&
        gl.TEXTURE1 !== undefined &&
        typeof gl.activeTexture === 'function'
      )
      initGlResources()
    }

    if (typeof canvas?.addEventListener === 'function') {
      canvas.addEventListener('webglcontextlost', onContextLost)
      canvas.addEventListener('webglcontextrestored', onContextRestored)
    }

    const ensureTextures = (images) => {
      const sameSources = glTextures.length === images.length && images.every((img, idx) => glTextureSources[idx] === img)
      if (sameSources) return
      for (const tex of glTextures) gl.deleteTexture(tex)
      glTextures.length = 0
      glTextureSources = images.slice()
      for (const img of images) {
        const tex = gl.createTexture()
        gl.bindTexture(gl.TEXTURE_2D, tex)
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true)
        if (usesPremultipliedUpload) {
          gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true)
        }
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img)
        if (typeof gl.generateMipmap === 'function' && gl.LINEAR_MIPMAP_LINEAR !== undefined && (img?.width || 0) > 0 && (img?.height || 0) > 0) {
          gl.generateMipmap(gl.TEXTURE_2D)
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
          if (anisoExt && maxAniso > 1 && typeof gl.texParameterf === 'function' && anisoExt.TEXTURE_MAX_ANISOTROPY_EXT != null) {
            gl.texParameterf(gl.TEXTURE_2D, anisoExt.TEXTURE_MAX_ANISOTROPY_EXT, maxAniso)
          }
        } else {
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
        }
        glTextures.push(tex)
      }
    }

    const applyCulling = (constFlag, isMirrored = false) => {
      const isDoubleSided = (constFlag & 0x04) !== 0
      if (gl.CULL_FACE === undefined) return
      if (isDoubleSided) {
        if (typeof gl.disable === 'function') gl.disable(gl.CULL_FACE)
        return
      }
      if (typeof gl.enable === 'function') gl.enable(gl.CULL_FACE)
      if (typeof gl.frontFace === 'function') {
        const mode = isMirrored ? (gl.CW ?? 0x0900) : (gl.CCW ?? 0x0901)
        if (mode !== undefined) gl.frontFace(mode)
      }
      if (typeof gl.cullFace === 'function' && gl.BACK !== undefined) gl.cullFace(gl.BACK)
    }

    const drawDrawable = (drawables, idx, ppu, opacity, alphaCutoff, tintMul = null, tintScr = null) => {
      if (!program || !posBuf || !uvBuf || !idxBuf) return
      const texIdx = drawables.textureIndices?.[idx] ?? 0
      const tex = glTextures[texIdx]
      const verts = drawables.vertexPositions?.[idx]
      const uvs = drawables.vertexUvs?.[idx]
      const indices = drawables.indices?.[idx]
      if (!tex || !verts || !uvs || !indices || indices.length === 0) return

      if (scratchVerts.length < verts.length) {
        scratchVerts = new Float32Array(verts.length)
      }
      for (let i = 0; i < verts.length; i += 1) scratchVerts[i] = verts[i] * ppu
      const scaledVerts = scratchVerts.subarray(0, verts.length)

      const mc = drawables.multiplyColors
      const sc = drawables.screenColors
      const m0 = mc && mc.length >= (idx + 1) * 4 ? mc[idx * 4] : 1
      const m1 = mc && mc.length >= (idx + 1) * 4 ? mc[idx * 4 + 1] : 1
      const m2 = mc && mc.length >= (idx + 1) * 4 ? mc[idx * 4 + 2] : 1
      const m3 = mc && mc.length >= (idx + 1) * 4 ? mc[idx * 4 + 3] : 1
      if (tintMul) {
        scratchMul[0] = m0 * tintMul[0]
        scratchMul[1] = m1 * tintMul[1]
        scratchMul[2] = m2 * tintMul[2]
        scratchMul[3] = m3
        gl.uniform4f(mulColorLoc, scratchMul[0], scratchMul[1], scratchMul[2], scratchMul[3])
      } else {
        gl.uniform4f(mulColorLoc, m0, m1, m2, m3)
      }
      const s0 = sc && sc.length >= (idx + 1) * 4 ? sc[idx * 4] : 0
      const s1 = sc && sc.length >= (idx + 1) * 4 ? sc[idx * 4 + 1] : 0
      const s2 = sc && sc.length >= (idx + 1) * 4 ? sc[idx * 4 + 2] : 0
      const s3 = sc && sc.length >= (idx + 1) * 4 ? sc[idx * 4 + 3] : 0
      if (tintScr) {
        scratchScr[0] = s0 + tintScr[0] - s0 * tintScr[0]
        scratchScr[1] = s1 + tintScr[1] - s1 * tintScr[1]
        scratchScr[2] = s2 + tintScr[2] - s2 * tintScr[2]
        scratchScr[3] = s3
        gl.uniform4f(screenColorLoc, scratchScr[0], scratchScr[1], scratchScr[2], scratchScr[3])
      } else {
        gl.uniform4f(screenColorLoc, s0, s1, s2, s3)
      }

      gl.activeTexture(gl.TEXTURE0)
      gl.bindTexture(gl.TEXTURE_2D, tex)
      gl.uniform1f(opacityLoc, opacity)
      gl.uniform1f(alphaCutoffLoc, alphaCutoff)
      if (premultipliedTexLoc != null) {
        gl.uniform1f(premultipliedTexLoc, usesPremultipliedUpload ? 1.0 : 0.0)
      }

      gl.bindBuffer(gl.ARRAY_BUFFER, posBuf)
      gl.bufferData(gl.ARRAY_BUFFER, scaledVerts, gl.DYNAMIC_DRAW)
      gl.enableVertexAttribArray(posLoc)
      gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 0, 0)

      gl.bindBuffer(gl.ARRAY_BUFFER, uvBuf)
      gl.bufferData(gl.ARRAY_BUFFER, toCachedFloat32(uvs), gl.DYNAMIC_DRAW)
      gl.enableVertexAttribArray(uvLoc)
      gl.vertexAttribPointer(uvLoc, 2, gl.FLOAT, false, 0, 0)

      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, idxBuf)
      const cachedIndices = toCachedUint16(indices)
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, cachedIndices, gl.DYNAMIC_DRAW)
      gl.drawElements(gl.TRIANGLES, cachedIndices.length, gl.UNSIGNED_SHORT, 0)
    }

    const render = (model, images, renderOpts = {}) => {
      if (contextLost || gl.isContextLost?.() || !program) return
      const drawables = model?.drawables
      if (!drawables || !drawables.count) return
      ensureTextures(images)

      const rawTint = renderOpts?.stageTint
      const tintOpacity = rawTint && Number.isFinite(Number(rawTint.opacity))
        ? clamp(Number(rawTint.opacity), 0.1, 1)
        : 1
      const tintMul = rawTint && Array.isArray(rawTint.multiplyColor) && rawTint.multiplyColor.length === 3
        ? rawTint.multiplyColor
        : null
      const tintScr = rawTint && Array.isArray(rawTint.screenColor) && rawTint.screenColor.length === 3
        ? rawTint.screenColor
        : null
      const modelOpacity = (renderOpts?.modelOpacity != null ? clamp(toFinite(renderOpts.modelOpacity, 1), 0, 1) : 1) * tintOpacity
      const canvasAspect = (canvas && canvas.width > 0 && canvas.height > 0) ? (canvas.width / canvas.height) : null
      const { cw, ch, cx, cy, ppu, scaleX, scaleY, anchorY, tiltRad } = resolveModelFrameTransform(
        model,
        renderOpts?.layout ?? null,
        renderOpts?.motionTransform ?? null,
        renderOpts?.camera ?? null,
        canvasAspect
      )
      const isMirrored = scaleX < 0

      gl.viewport(0, 0, canvas.width, canvas.height)
      gl.clearColor(0, 0, 0, 0)
      gl.clearStencil(0)
      gl.clear(gl.COLOR_BUFFER_BIT | gl.STENCIL_BUFFER_BIT)
      gl.enable(gl.BLEND)
      gl.disable(gl.STENCIL_TEST)
      gl.useProgram(program)
      gl.uniform4f(canvasInfoLoc, cw, ch, cx, cy)
      if (stageTransformLoc != null) {
        gl.uniform4f(stageTransformLoc, scaleX, scaleY, anchorY, tiltRad)
      }
      if (useMaskTexLoc != null) gl.uniform1f(useMaskTexLoc, 0.0)
      if (maskTexLoc != null && typeof gl.uniform1i === 'function') gl.uniform1i(maskTexLoc, 1)
      if (viewportSizeLoc != null && typeof gl.uniform2f === 'function') {
        gl.uniform2f(viewportSizeLoc, Math.max(1, canvas.width), Math.max(1, canvas.height))
      }

      renderOrderScratch.length = drawables.count
      for (let i = 0; i < drawables.count; i += 1) renderOrderScratch[i] = i
      renderOrderScratch.sort((a, b) => (drawables.renderOrders?.[a] ?? a) - (drawables.renderOrders?.[b] ?? b))

      lastFboMaskKey = ''
      lastMaskFboDraws = 0
      lastMaskFboSkips = 0
      lastDrawableCount = drawables.count
      lastVisibleDrawables = 0
      lastMaskedDrawables = 0

      for (const idx of renderOrderScratch) {
        const dynFlag = drawables.dynamicFlags ? drawables.dynamicFlags[idx] : 1
        if ((dynFlag & 1) === 0) continue
        const rawOpacity = drawables.opacities ? drawables.opacities[idx] : 1
        const opacity = clamp(rawOpacity * modelOpacity, 0, 1)
        if (opacity <= 0) continue
        lastVisibleDrawables += 1

        const maskCount = drawables.maskCounts?.[idx] ?? (drawables.masks?.[idx]?.length || 0)
        const masks = maskCount > 0 ? drawables.masks?.[idx] : null
        const constFlag = drawables.constantFlags?.[idx] ?? 0
        const invertedMask = (constFlag & 0x08) !== 0
        let usingMaskFbo = false
        let usingStencil = false

        if (masks && maskCount > 0) {
          lastMaskedDrawables += 1
          activeMasksScratch.length = 0
          for (let m = 0; m < maskCount; m += 1) {
            const maskIdx = masks[m]
            if (maskIdx == null || maskIdx < 0 || maskIdx >= drawables.count) continue
            activeMasksScratch.push(maskIdx)
          }
          if (activeMasksScratch.length === 0) {
            if (!invertedMask) continue
          } else if (ensureMaskFbo(canvas.width, canvas.height)) {
            const maskKey = activeMasksScratch.join(',')
            gl.disable(gl.STENCIL_TEST)
            if (maskKey !== lastFboMaskKey) {
              gl.activeTexture(gl.TEXTURE1)
              gl.bindTexture(gl.TEXTURE_2D, null)
              gl.activeTexture(gl.TEXTURE0)
              gl.bindFramebuffer(gl.FRAMEBUFFER, maskFbo)
              gl.clearColor(0, 0, 0, 0)
              gl.clear(gl.COLOR_BUFFER_BIT)
              gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
              if (useMaskTexLoc != null) gl.uniform1f(useMaskTexLoc, 0.0)
              for (let m = 0; m < activeMasksScratch.length; m += 1) {
                const maskIdx = activeMasksScratch[m]
                applyCulling(drawables.constantFlags?.[maskIdx] ?? 0, isMirrored)
                drawDrawable(drawables, maskIdx, ppu, 1.0, 0.0)
              }
              gl.bindFramebuffer(gl.FRAMEBUFFER, null)
              lastFboMaskKey = maskKey
              lastMaskFboDraws += 1
            } else {
              lastMaskFboSkips += 1
            }
            gl.activeTexture(gl.TEXTURE1)
            gl.bindTexture(gl.TEXTURE_2D, maskTex)
            if (maskTexLoc != null && typeof gl.uniform1i === 'function') gl.uniform1i(maskTexLoc, 1)
            if (viewportSizeLoc != null && typeof gl.uniform2f === 'function') {
              gl.uniform2f(viewportSizeLoc, Math.max(1, canvas.width), Math.max(1, canvas.height))
            }
            if (useMaskTexLoc != null) gl.uniform1f(useMaskTexLoc, invertedMask ? 2.0 : 1.0)
            gl.activeTexture(gl.TEXTURE0)
            usingMaskFbo = true
          } else {
            gl.enable(gl.STENCIL_TEST)
            gl.clear(gl.STENCIL_BUFFER_BIT)
            gl.colorMask(false, false, false, false)
            gl.stencilFunc(gl.ALWAYS, 1, 0xFF)
            gl.stencilOp(gl.KEEP, gl.KEEP, gl.REPLACE)
            for (let m = 0; m < activeMasksScratch.length; m += 1) {
              const maskIdx = activeMasksScratch[m]
              applyCulling(drawables.constantFlags?.[maskIdx] ?? 0, isMirrored)
              drawDrawable(drawables, maskIdx, ppu, 1.0, 0.05)
            }
            gl.colorMask(true, true, true, true)
            gl.stencilFunc(invertedMask ? gl.NOTEQUAL : gl.EQUAL, 1, 0xFF)
            gl.stencilOp(gl.KEEP, gl.KEEP, gl.KEEP)
            usingStencil = true
          }
        }

        applyCulling(constFlag, isMirrored)

        if ((constFlag & 0x01) !== 0) {
          gl.blendFuncSeparate(gl.ONE, gl.ONE, gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
        } else if ((constFlag & 0x02) !== 0) {
          gl.blendFuncSeparate(gl.DST_COLOR, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
        } else {
          gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
        }

        drawDrawable(drawables, idx, ppu, opacity, 0.0, tintMul, tintScr)

        if (usingMaskFbo) {
          if (useMaskTexLoc != null) gl.uniform1f(useMaskTexLoc, 0.0)
          gl.activeTexture(gl.TEXTURE1)
          gl.bindTexture(gl.TEXTURE_2D, null)
          gl.activeTexture(gl.TEXTURE0)
        } else if (usingStencil) {
          gl.disable(gl.STENCIL_TEST)
        }
      }
      if (typeof gl.frontFace === 'function' && gl.CCW !== undefined) {
        gl.frontFace(gl.CCW)
      }
      if (gl.CULL_FACE !== undefined && typeof gl.disable === 'function') {
        gl.disable(gl.CULL_FACE)
      }

      if (renderOpts?.debugOverlay === true) {
        debugResourcesWanted = true
        if (initDebugResources() && debugProgram && debugBuf && debugPosLoc >= 0) {
          const stageFrame = resolveModelFrameTransform(model, renderOpts?.layout ?? null, renderOpts?.motionTransform ?? null, renderOpts?.camera ?? null, canvasAspect)
          const { boundsBoxLines, hitAreaBoxes, anchorCrosshair, physicsLines } = computeCubismDebugOverlay(
            model,
            renderOpts?.hitAreas || [],
            stageFrame,
            modelOpacity,
            renderOpts?.physicsVectors || []
          )
          const hitLines = []
          for (const box of hitAreaBoxes) hitLines.push(...box.lines)
          const glLines = gl.LINES !== undefined ? gl.LINES : 0x0001
          const drawLineBatch = (coords, r, g, b, a) => {
            if (!coords.length || typeof gl.drawArrays !== 'function') return
            if (debugColorLoc != null) gl.uniform4f?.(debugColorLoc, r, g, b, a)
            gl.bindBuffer(gl.ARRAY_BUFFER, debugBuf)
            gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(coords), gl.DYNAMIC_DRAW)
            gl.enableVertexAttribArray(debugPosLoc)
            gl.vertexAttribPointer(debugPosLoc, 2, gl.FLOAT, false, 0, 0)
            gl.drawArrays(glLines, 0, coords.length / 2)
          }
          if (uvLoc >= 0 && uvLoc !== debugPosLoc) {
            gl.disableVertexAttribArray?.(uvLoc)
          }
          gl.disable(gl.STENCIL_TEST)
          gl.useProgram(debugProgram)
          if (debugResLoc != null) gl.uniform2f?.(debugResLoc, cw, ch)
          gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
          drawLineBatch(boundsBoxLines, 0.0, 0.9, 1.0, 0.95)
          drawLineBatch(anchorCrosshair, 1.0, 0.72, 0.0, 0.95)
          drawLineBatch(physicsLines, 0.88, 0.3, 0.95, 0.95)
          drawLineBatch(hitLines, 0.15, 0.9, 0.45, 0.95)
          gl.useProgram(program)
          gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
        }
      }
    }

    const renderPreview = (img) => {
      if (!img) return
      const cw = Math.max(1, Number(canvas.width) || 256)
      const ch = Math.max(1, Number(canvas.height) || 256)
      const iw = Math.max(1, Number(img.width) || cw)
      const ih = Math.max(1, Number(img.height) || ch)
      const scale = Math.min(cw / iw, ch / ih)
      const w = iw * scale
      const h = ih * scale
      const left = (cw - w) / 2
      const right = left + w
      const top = ch - h
      const bottom = ch

      render({
        canvasinfo: {
          CanvasWidth: cw,
          CanvasHeight: ch,
          CentralPosX: 0,
          CentralPosY: 0,
          PixelsPerUnit: 1
        },
        drawables: {
          count: 1,
          textureIndices: new Int32Array([0]),
          renderOrders: new Int32Array([0]),
          dynamicFlags: new Uint8Array([1]),
          constantFlags: new Uint8Array([0x04]),
          opacities: new Float32Array([1]),
          maskCounts: new Int32Array([0]),
          masks: [new Int32Array([])],
          vertexPositions: [new Float32Array([left, -top, right, -top, right, -bottom, left, -bottom])],
          vertexUvs: [new Float32Array([0, 1, 1, 1, 1, 0, 0, 0])],
          indices: [new Uint16Array([0, 1, 2, 0, 2, 3])]
        }
      }, [img], { modelOpacity: 1, layout: null })
    }

    const dispose = () => {
      if (typeof canvas?.removeEventListener === 'function') {
        canvas.removeEventListener('webglcontextlost', onContextLost)
        canvas.removeEventListener('webglcontextrestored', onContextRestored)
      }
      if (!gl.isContextLost?.()) {
        if (typeof gl.frontFace === 'function' && gl.CCW !== undefined) {
          gl.frontFace(gl.CCW)
        }
        if (gl.CULL_FACE !== undefined && typeof gl.disable === 'function') {
          gl.disable(gl.CULL_FACE)
        }
        destroyMaskFbo()
        for (const tex of glTextures) gl.deleteTexture(tex)
        if (posBuf) gl.deleteBuffer(posBuf)
        if (uvBuf) gl.deleteBuffer(uvBuf)
        if (idxBuf) gl.deleteBuffer(idxBuf)
        if (program) gl.deleteProgram(program)
        if (debugBuf) gl.deleteBuffer?.(debugBuf)
        if (debugProgram) gl.deleteProgram?.(debugProgram)
      }
      glTextures.length = 0
      glTextureSources = []
      posBuf = null
      uvBuf = null
      idxBuf = null
      program = null
      maskTexLoc = null
      viewportSizeLoc = null
      useMaskTexLoc = null
      maskFbo = null
      maskTex = null
      maskWidth = 0
      maskHeight = 0
      lastFboMaskKey = ''
      debugProgram = null
      debugPosLoc = -1
      debugResLoc = null
      debugColorLoc = null
      debugBuf = null
      debugResourcesWanted = false
    }

    return {
      kind: 'webgl2',
      render,
      renderPreview,
      getRenderStats: () => ({
        maskFboDraws: lastMaskFboDraws,
        maskFboSkips: lastMaskFboSkips,
        drawableCount: lastDrawableCount,
        visibleDrawables: lastVisibleDrawables,
        maskedDrawables: lastMaskedDrawables,
        anisotropy: maxAniso
      }),
      dispose
    }
  }

  const createCubismCanvas2DRenderer = (canvas) => {
    const ctx = canvas?.getContext?.('2d')
    if (!ctx) return null
    let renderOrderScratch = []
    let lastDrawableCount = 0
    let lastVisibleDrawables = 0
    let lastMaskedDrawables = 0

    const render = (model, images, renderOpts = {}) => {
      const drawables = model?.drawables
      if (!drawables || !drawables.count) return
      ctx.clearRect(0, 0, canvas.width, canvas.height)

      const rawTint = renderOpts?.stageTint
      const tintOpacity = rawTint && Number.isFinite(Number(rawTint.opacity))
        ? clamp(Number(rawTint.opacity), 0.1, 1)
        : 1
      const modelOpacity = (renderOpts?.modelOpacity != null ? clamp(toFinite(renderOpts.modelOpacity, 1), 0, 1) : 1) * tintOpacity
      const canvasAspect = (canvas && canvas.width > 0 && canvas.height > 0) ? (canvas.width / canvas.height) : null
      const stageFrame = resolveModelFrameTransform(model, renderOpts?.layout ?? null, renderOpts?.motionTransform ?? null, renderOpts?.camera ?? null, canvasAspect)
      const { cw, ch, ppu } = stageFrame
      const sx = canvas.width / Math.max(1e-6, cw)
      const sy = canvas.height / Math.max(1e-6, ch)

      renderOrderScratch.length = drawables.count
      for (let i = 0; i < drawables.count; i += 1) renderOrderScratch[i] = i
      renderOrderScratch.sort((a, b) => (drawables.renderOrders?.[a] ?? a) - (drawables.renderOrders?.[b] ?? b))

      lastDrawableCount = drawables.count
      lastVisibleDrawables = 0
      lastMaskedDrawables = 0

      for (const idx of renderOrderScratch) {
        const dynFlag = drawables.dynamicFlags ? drawables.dynamicFlags[idx] : 1
        if ((dynFlag & 1) === 0) continue
        const rawOpacity = drawables.opacities ? drawables.opacities[idx] : 1
        const opacity = clamp(rawOpacity * modelOpacity, 0, 1)
        if (opacity <= 0) continue
        const img = images[drawables.textureIndices?.[idx] ?? 0]
        const verts = drawables.vertexPositions?.[idx]
        const uvs = drawables.vertexUvs?.[idx]
        const indices = drawables.indices?.[idx]
        if (!img || !(img.width > 0 && img.height > 0) || !verts || !uvs || !indices) continue
        lastVisibleDrawables += 1
        if ((drawables.maskCounts?.[idx] ?? (drawables.masks?.[idx]?.length || 0)) > 0) {
          lastMaskedDrawables += 1
        }

        ctx.save()
        ctx.globalAlpha = clamp(opacity, 0, 1)
        const constFlag = drawables.constantFlags?.[idx] ?? 0
        if ((constFlag & 0x01) !== 0) ctx.globalCompositeOperation = 'lighter'
        else if ((constFlag & 0x02) !== 0) ctx.globalCompositeOperation = 'multiply'
        else ctx.globalCompositeOperation = 'source-over'

        for (let t = 0; t < indices.length; t += 3) {
          const i0 = indices[t]
          const i1 = indices[t + 1]
          const i2 = indices[t + 2]
          const [px0, py0] = projectStagePoint(verts[i0 * 2] * ppu, verts[i0 * 2 + 1] * ppu, stageFrame)
          const [px1, py1] = projectStagePoint(verts[i1 * 2] * ppu, verts[i1 * 2 + 1] * ppu, stageFrame)
          const [px2, py2] = projectStagePoint(verts[i2 * 2] * ppu, verts[i2 * 2 + 1] * ppu, stageFrame)
          const x0 = px0 * sx
          const y0 = py0 * sy
          const x1 = px1 * sx
          const y1 = py1 * sy
          const x2 = px2 * sx
          const y2 = py2 * sy

          const u0 = uvs[i0 * 2] * img.width
          const v0 = (1 - uvs[i0 * 2 + 1]) * img.height
          const u1 = uvs[i1 * 2] * img.width
          const v1 = (1 - uvs[i1 * 2 + 1]) * img.height
          const u2 = uvs[i2 * 2] * img.width
          const v2 = (1 - uvs[i2 * 2 + 1]) * img.height
          const denom = u0 * (v1 - v2) - v0 * (u1 - u2) + (u1 * v2 - v1 * u2)
          if (Math.abs(denom) < 1e-6) continue

          const a = (x0 * (v1 - v2) - v0 * (x1 - x2) + (x1 * v2 - v1 * x2)) / denom
          const b = (y0 * (v1 - v2) - v0 * (y1 - y2) + (y1 * v2 - v1 * y2)) / denom
          const c = (u0 * (x1 - x2) - x0 * (u1 - u2) + (u1 * x2 - x1 * u2)) / denom
          const d = (u0 * (y1 - y2) - y0 * (u1 - u2) + (u1 * y2 - y1 * u2)) / denom
          const e = (u0 * (v1 * x2 - v2 * x1) - v0 * (u1 * x2 - u2 * x1) + x0 * (u1 * v2 - u2 * v1)) / denom
          const f = (u0 * (v1 * y2 - v2 * y1) - v0 * (u1 * y2 - u2 * y1) + y0 * (u1 * v2 - u2 * v1)) / denom

          ctx.save()
          ctx.beginPath()
          ctx.moveTo(x0, y0)
          ctx.lineTo(x1, y1)
          ctx.lineTo(x2, y2)
          ctx.closePath()
          ctx.clip()
          ctx.transform(a, b, c, d, e, f)
          ctx.drawImage(img, 0, 0)
          ctx.restore()
        }
        ctx.restore()
      }

      if (renderOpts?.debugOverlay === true) {
        const { boundsBox, hitAreaBoxes, anchorCrosshair, physicsLines } = computeCubismDebugOverlay(
          model,
          renderOpts?.hitAreas || [],
          stageFrame,
          modelOpacity,
          renderOpts?.physicsVectors || []
        )
        ctx.save()
        ctx.globalCompositeOperation = 'source-over'
        ctx.globalAlpha = 1
        ctx.lineWidth = 1.5
        if (boundsBox) {
          ctx.strokeStyle = 'rgba(0, 230, 255, 0.95)'
          ctx.beginPath()
          if (typeof ctx.strokeRect === 'function') {
            ctx.strokeRect(boundsBox.x * sx, boundsBox.y * sy, boundsBox.width * sx, boundsBox.height * sy)
          } else {
            ctx.moveTo(boundsBox.x * sx, boundsBox.y * sy)
            ctx.lineTo((boundsBox.x + boundsBox.width) * sx, boundsBox.y * sy)
            ctx.lineTo((boundsBox.x + boundsBox.width) * sx, (boundsBox.y + boundsBox.height) * sy)
            ctx.lineTo(boundsBox.x * sx, (boundsBox.y + boundsBox.height) * sy)
            ctx.closePath()
            ctx.stroke?.()
          }
        }
        if (anchorCrosshair.length >= 8) {
          ctx.strokeStyle = 'rgba(255, 184, 0, 0.95)'
          ctx.beginPath()
          ctx.arc?.(((anchorCrosshair[0] + anchorCrosshair[2]) * 0.5) * sx, anchorCrosshair[1] * sy, 3.5, 0, Math.PI * 2)
          ctx.stroke?.()
        }
        if (physicsLines.length >= 4) {
          ctx.strokeStyle = 'rgba(225, 76, 242, 0.95)'
          ctx.beginPath()
          for (let i = 0; i < physicsLines.length; i += 4) {
            ctx.moveTo(physicsLines[i] * sx, physicsLines[i + 1] * sy)
            ctx.lineTo(physicsLines[i + 2] * sx, physicsLines[i + 3] * sy)
          }
          ctx.stroke?.()
        }
        if (hitAreaBoxes.length > 0) {
          ctx.strokeStyle = 'rgba(38, 230, 115, 0.95)'
          ctx.setLineDash?.([4, 3])
          for (const box of hitAreaBoxes) {
            ctx.beginPath()
            if (typeof ctx.strokeRect === 'function') {
              ctx.strokeRect(box.x * sx, box.y * sy, box.width * sx, box.height * sy)
            } else {
              ctx.moveTo(box.x * sx, box.y * sy)
              ctx.lineTo((box.x + box.width) * sx, box.y * sy)
              ctx.lineTo((box.x + box.width) * sx, (box.y + box.height) * sy)
              ctx.lineTo(box.x * sx, (box.y + box.height) * sy)
              ctx.closePath()
              ctx.stroke?.()
            }
          }
          ctx.setLineDash?.([])
        }
        ctx.restore()
      }
    }

    return {
      kind: 'canvas2d',
      render,
      getRenderStats: () => ({
        maskFboDraws: 0,
        maskFboSkips: 0,
        drawableCount: lastDrawableCount,
        visibleDrawables: lastVisibleDrawables,
        maskedDrawables: lastMaskedDrawables,
        anisotropy: 1
      }),
      dispose() {}
    }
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

  const pointHitsDrawable = (mx, my, drawables, idx) => {
    const verts = drawables.vertexPositions?.[idx]
    if (!verts || verts.length < 4) return false
    const indices = drawables.indices?.[idx]
    if (indices && indices.length >= 3) {
      for (let t = 0; t < indices.length; t += 3) {
        const i0 = indices[t] * 2
        const i1 = indices[t + 1] * 2
        const i2 = indices[t + 2] * 2
        if (pointInTriangle(mx, my, verts[i0], verts[i0 + 1], verts[i1], verts[i1 + 1], verts[i2], verts[i2 + 1])) {
          return true
        }
      }
      return false
    }
    let minX = Infinity
    let minY = Infinity
    let maxX = -Infinity
    let maxY = -Infinity
    for (let i = 0; i < verts.length; i += 2) {
      if (verts[i] < minX) minX = verts[i]
      if (verts[i + 1] < minY) minY = verts[i + 1]
      if (verts[i] > maxX) maxX = verts[i]
      if (verts[i + 1] > maxY) maxY = verts[i + 1]
    }
    return mx >= minX && mx <= maxX && my >= minY && my <= maxY
  }

  const BLINK_INTERVALS_MS = [
    { duration: 3400, doubleBlink: false },
    { duration: 4600, doubleBlink: false },
    { duration: 2900, doubleBlink: true },
    { duration: 5100, doubleBlink: false },
    { duration: 3800, doubleBlink: false },
    { duration: 2850, doubleBlink: false },
    { duration: 4950, doubleBlink: true },
    { duration: 4200, doubleBlink: false }
  ]
  const BLINK_SLOTS = (() => {
    const slots = []
    let cursor = 0
    for (const item of BLINK_INTERVALS_MS) {
      slots.push({ start: cursor, end: cursor + item.duration, duration: item.duration, doubleBlink: item.doubleBlink })
      cursor += item.duration
    }
    return { slots, totalMs: cursor }
  })()

  const evalBlinkPulse = (u) => {
    if (u <= 0 || u >= 1) return 1
    if (u <= 0.42) return 0.5 * (1 + Math.cos(Math.PI * (u / 0.42)))
    return 0.5 * (1 - Math.cos(Math.PI * ((u - 0.42) / 0.58)))
  }

  const computeAutoBlink = (timeMs) => {
    const tInMacro = ((toFinite(timeMs, 0) % BLINK_SLOTS.totalMs) + BLINK_SLOTS.totalMs) % BLINK_SLOTS.totalMs
    for (const slot of BLINK_SLOTS.slots) {
      if (tInMacro < slot.end) {
        const localT = tInMacro - slot.start
        const firstStart = slot.duration - (slot.doubleBlink ? 520 : 220)
        const u1 = (localT - firstStart) / 220
        if (u1 > 0 && u1 < 1) return evalBlinkPulse(u1)
        if (slot.doubleBlink) {
          const u2 = (localT - (firstStart + 300)) / 220
          if (u2 > 0 && u2 < 1) return evalBlinkPulse(u2)
        }
        return 1
      }
    }
    return 1
  }

  const createLive2DCubismStage = ({
    canvas,
    loadImage = defaultLoadImage,
    fetchJson = defaultFetchJson,
    fetchArrayBuffer = defaultFetchArrayBuffer,
    loadCoreScript = defaultLoadCoreScript,
    coreLoadTimeoutMs = 8000,
    getCubismCore = () => (typeof window !== 'undefined' ? window.Live2DCubismCore || null : null),
    scheduleFrame = (cb) => (typeof requestAnimationFrame === 'function' ? requestAnimationFrame(cb) : setTimeout(() => cb(Date.now()), 16)),
    cancelScheduledFrame = (id) => (typeof cancelAnimationFrame === 'function' ? cancelAnimationFrame(id) : clearTimeout(id)),
    onActionComplete = () => {},
    onHitArea = null,
    onUserData = null,
    onMotionEvent = null,
    onDiagnostic = () => {}
  } = {}) => {
    const notifyHitArea = typeof onHitArea === 'function' ? onHitArea : () => {}
    const notifyUserData = typeof onUserData === 'function' ? onUserData : () => {}
    const notifyMotionEvent = typeof onMotionEvent === 'function' ? onMotionEvent : null
    let currentConfig = null
    let previewImg = null
    let coreAvailable = false
    let currentAction = 'idle'
    let currentMotionGroupKey = ''
    let currentMotionIndex = 0
    let motionIndexPinned = false
    let currentMotionPriority = MOTION_PRIORITY.NONE
    let currentMotionFinished = false
    let pendingMotion = null
    let timeScale = 1
    let paused = false
    let motionElapsedMs = 0
    let motionClockLastTs = 0
    let prevAction = ''
    let prevMotionGroupKey = ''
    let prevMotionIndex = 0
    let prevActionStartedTs = 0
    let motionFadeStartedTs = 0
    let motionFadeDurationMs = 0
    let currentExpression = 'normal'
    let overlayExpressions = []
    let prevExpression = ''
    let prevExprStartWeight = 1
    let exprFadeStartedTs = 0
    let exprFadeInMs = 200
    let exprFadeOutMs = 200
    let lookAtX = 0
    let lookAtY = 0
    let smoothLookAtX = 0
    let smoothLookAtY = 0
    let smoothHeadLookAtX = 0
    let smoothHeadLookAtY = 0
    let smoothBodyLookAtX = 0
    let lipSync = 0
    let lipVowel = 'neutral'
    let lipDecayTs = 0
    let visemeTimeline = null
    let impulseX = 0
    let impulseY = 0
    let targetFacing = 1
    let facingScale = 1
    const VALID_POSTURES = new Set(['standing', 'sitting', 'sleeping', 'peeking'])
    const VALID_EDGE_SIDES = new Set(['left', 'right', 'bottom', ''])
    const isValidFinite = (val) => val !== null && val !== undefined && val !== '' && typeof val !== 'boolean' && Number.isFinite(Number(val))
    const motionState = {
      moving: false,
      velocityX: 0,
      velocityY: 0,
      dragging: false,
      airborne: false,
      petting: 0,
      dizzy: 0,
      landingImpact: 0,
      posture: 'standing',
      edgeSide: '',
      moodEnergy: 0
    }
    const overlayActions = new Map()
    const physicsTuning = {
      stiffnessScale: 1,
      dampingScale: 1,
      gravityScale: 1,
      windStrength: 0
    }
    let pettingHoldRemainingMs = 0
    let dizzyHoldRemainingMs = 0
    let pendingLandingImpact = 0
    const motionDynamics = {
      squashDisp: 0,
      squashVel: 0,
      dragTiltDeg: 0,
      dragElongation: 0,
      pettingLevel: 0,
      dizzyLevel: 0
    }
    let baseModelBottomY = null
    let cssWidth = 256
    let cssHeight = 256
    let lastModelOpacity = 1

    let disposed = false
    let loadSeq = 0
    let rafId = 0
    let lastTickTs = 0
    let actionStartedTs = 0

    let moc = null
    let model = null
    let renderer = null
    let textures = []
    let expressions = new Map()
    let canonicalExpressionNames = []
    let motions = new Map()
    let motionMetaByGroup = new Map()
    let motionSoundByGroup = new Map()
    let motionAliasMap = new Map()
    let motionCycleCursor = new Map()
    let physicsRuntime = null
    let poseRuntime = null
    let eyeBlinkParamIds = ['ParamEyeLOpen', 'ParamEyeROpen']
    let lipSyncParamIds = ['ParamMouthOpenY']
    let hitAreas = []
    let paramIndexById = new Map()
    let modelLayout = null
    const displayInfoLabelsDefault = () => ({ parameters: {}, parameterGroups: {}, parameterGroupByParamId: {}, parts: {} })
    let displayInfoLabels = displayInfoLabelsDefault()
    let drawableUserData = []
    const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype'])
    const parameterOverrides = new Map()
    const partOpacityOverrides = new Map()
    let modelPartIndexById = new Map()
    let expressionIntensity = 1
    const cameraState = { zoom: 1, offsetX: 0, offsetY: 0 }
    const parseRgb3 = (raw) => {
      if (typeof raw === 'string') {
        const cleaned = raw.trim().replace(/^#/, '')
        if (/^[0-9a-fA-F]{6}$/.test(cleaned)) {
          return [
            parseInt(cleaned.slice(0, 2), 16) / 255,
            parseInt(cleaned.slice(2, 4), 16) / 255,
            parseInt(cleaned.slice(4, 6), 16) / 255
          ]
        }
        return null
      }
      if (!Array.isArray(raw) || raw.length !== 3) return null
      const out = new Array(3)
      for (let i = 0; i < 3; i += 1) {
        if (!isValidFinite(raw[i])) return null
        out[i] = clamp(Number(raw[i]), 0, 1)
      }
      return out
    }
    const stageTint = {
      opacity: 1,
      multiplyColor: [1, 1, 1],
      screenColor: [0, 0, 0]
    }
    const snapshotStageTint = () => ({
      opacity: stageTint.opacity,
      multiplyColor: stageTint.multiplyColor.slice(),
      screenColor: stageTint.screenColor.slice()
    })
    const resetStageTint = () => {
      stageTint.opacity = 1
      stageTint.multiplyColor[0] = 1
      stageTint.multiplyColor[1] = 1
      stageTint.multiplyColor[2] = 1
      stageTint.screenColor[0] = 0
      stageTint.screenColor[1] = 0
      stageTint.screenColor[2] = 0
      return snapshotStageTint()
    }
    const setStageTint = (partial = {}) => {
      if (partial && typeof partial === 'object') {
        if (partial.reset === true) return resetStageTint()
        if (isValidFinite(partial.opacity)) stageTint.opacity = clamp(Number(partial.opacity), 0.1, 1)
        const mul = parseRgb3(partial.multiplyColor)
        if (mul) {
          stageTint.multiplyColor[0] = mul[0]
          stageTint.multiplyColor[1] = mul[1]
          stageTint.multiplyColor[2] = mul[2]
        }
        const scr = parseRgb3(partial.screenColor)
        if (scr) {
          stageTint.screenColor[0] = scr[0]
          stageTint.screenColor[1] = scr[1]
          stageTint.screenColor[2] = scr[2]
        }
      }
      return snapshotStageTint()
    }
    const snapshotCamera = () => ({ zoom: cameraState.zoom, offsetX: cameraState.offsetX, offsetY: cameraState.offsetY })
    const resetCamera = () => {
      cameraState.zoom = 1
      cameraState.offsetX = 0
      cameraState.offsetY = 0
      return snapshotCamera()
    }
    const autoFrameCamera = (mode = 'full') => {
      if (!model) return snapshotCamera()
      const targetAspect = (canvas && canvas.width > 0 && canvas.height > 0)
        ? (canvas.width / canvas.height)
        : (cssWidth / Math.max(1, cssHeight))
      const baseFrame = resolveModelFrameTransform(model, modelLayout, getCurrentMotionTransform(), null, targetAspect)
      const cw = Math.max(1e-6, baseFrame.cw)
      const ch = Math.max(1e-6, baseFrame.ch)
      const activeBounds = computeCubismActiveBounds(model, baseFrame, lastModelOpacity) || {
        left: 0,
        top: 0,
        right: cw,
        bottom: ch,
        width: cw,
        height: ch
      }
      let box = activeBounds
      const isPortrait = mode === 'portrait'
      if (isPortrait) {
        const drawableIds = model?.drawables?.ids || []
        let headBox = null
        for (const area of hitAreas || []) {
          const areaLabel = String(area?.Name || area?.name || area?.Id || area?.id || '')
          if (!/head|face/i.test(areaLabel)) continue
          const dIdx = drawableIds.indexOf(area?.Id || area?.id || '')
          const verts = dIdx >= 0 ? model?.drawables?.vertexPositions?.[dIdx] : null
          if (!verts || verts.length < 2) continue
          let minX = Infinity
          let minY = Infinity
          let maxX = -Infinity
          let maxY = -Infinity
          for (let i = 0; i < verts.length; i += 2) {
            const [px, py] = projectStagePoint(verts[i] * baseFrame.ppu, verts[i + 1] * baseFrame.ppu, baseFrame)
            if (px < minX) minX = px
            if (py < minY) minY = py
            if (px > maxX) maxX = px
            if (py > maxY) maxY = py
          }
          if (Number.isFinite(minX) && Number.isFinite(minY) && maxX > minX && maxY > minY) {
            const hw = maxX - minX
            const hh = maxY - minY
            headBox = {
              left: minX - hw * 0.175,
              top: minY - hh * 0.225,
              right: maxX + hw * 0.175,
              bottom: maxY + hh * 0.225
            }
            break
          }
        }
        box = headBox || {
          left: activeBounds.left,
          top: activeBounds.top,
          right: activeBounds.right,
          bottom: activeBounds.top + activeBounds.height * 0.45
        }
      }
      const boxW = Math.max(1e-3, box.right - box.left)
      const boxH = Math.max(1e-3, box.bottom - box.top)
      const targetFill = isPortrait ? 0.78 : 0.84
      const nextZoom = clamp(Math.min(cw / boxW, ch / boxH) * targetFill, 0.5, 2.5)
      const boxCx = (box.left + box.right) * 0.5
      const boxCy = (box.top + box.bottom) * 0.5
      const nextOffX = ((cw * 0.5 - baseFrame.cx) - (boxCx - baseFrame.cx) * nextZoom) / (cw * 0.5)
      const nextOffY = ((baseFrame.cy - ch * 0.5) + (boxCy - baseFrame.cy) * nextZoom) / (ch * 0.5)
      cameraState.zoom = Number(nextZoom.toFixed(4))
      cameraState.offsetX = Number(clamp(nextOffX, -1, 1).toFixed(4))
      cameraState.offsetY = Number(clamp(nextOffY, -1, 1).toFixed(4))
      return snapshotCamera()
    }
    const setCamera = (opts = {}) => {
      if (opts && typeof opts === 'object') {
        if (opts.reset === true) return resetCamera()
        if (opts.autoFrame === 'full' || opts.autoFrame === 'portrait') {
          return autoFrameCamera(opts.autoFrame)
        }
        if (isValidFinite(opts.zoom)) cameraState.zoom = clamp(Number(opts.zoom), 0.5, 2.5)
        if (isValidFinite(opts.offsetX)) cameraState.offsetX = clamp(Number(opts.offsetX), -1, 1)
        if (isValidFinite(opts.offsetY)) cameraState.offsetY = clamp(Number(opts.offsetY), -1, 1)
      }
      return snapshotCamera()
    }
    let autonomousMicroLifeExplicit = false
    let debugOverlayExplicit = false
    let soundEnabledExplicit = false
    let soundVolume = 0.85
    const runtimeOptions = {
      autoBlink: true,
      physicsEnabled: true,
      lookAtEnabled: true,
      lipSyncEnabled: true,
      autonomousMicroLife: true,
      debugOverlay: false,
      soundEnabled: true
    }

    const snapshotRuntimeOptions = () => {
      const snap = {
        autoBlink: runtimeOptions.autoBlink,
        physicsEnabled: runtimeOptions.physicsEnabled,
        lookAtEnabled: runtimeOptions.lookAtEnabled,
        lipSyncEnabled: runtimeOptions.lipSyncEnabled
      }
      if (autonomousMicroLifeExplicit) {
        snap.autonomousMicroLife = runtimeOptions.autonomousMicroLife
      } else {
        Object.defineProperty(snap, 'autonomousMicroLife', {
          value: runtimeOptions.autonomousMicroLife,
          enumerable: false,
          configurable: true,
          writable: true
        })
      }
      if (debugOverlayExplicit) {
        snap.debugOverlay = runtimeOptions.debugOverlay
      } else {
        Object.defineProperty(snap, 'debugOverlay', {
          value: runtimeOptions.debugOverlay,
          enumerable: false,
          configurable: true,
          writable: true
        })
      }
      if (soundEnabledExplicit) {
        snap.soundEnabled = runtimeOptions.soundEnabled
      } else {
        Object.defineProperty(snap, 'soundEnabled', {
          value: runtimeOptions.soundEnabled,
          enumerable: false,
          configurable: true,
          writable: true
        })
      }
      return snap
    }

    const snapshotPhysicsTuning = () => ({ ...physicsTuning })

    const resetPhysicsTuning = () => {
      physicsTuning.stiffnessScale = 1
      physicsTuning.dampingScale = 1
      physicsTuning.gravityScale = 1
      physicsTuning.windStrength = 0
      return snapshotPhysicsTuning()
    }

    const setPhysicsTuning = (partial = {}) => {
      if (partial && typeof partial === 'object') {
        if (isValidFinite(partial.stiffnessScale)) {
          physicsTuning.stiffnessScale = clamp(Number(partial.stiffnessScale), 0.25, 3)
        }
        if (isValidFinite(partial.dampingScale)) {
          physicsTuning.dampingScale = clamp(Number(partial.dampingScale), 0.25, 3)
        }
        if (isValidFinite(partial.gravityScale)) {
          physicsTuning.gravityScale = clamp(Number(partial.gravityScale), 0, 2.5)
        }
        if (isValidFinite(partial.windStrength)) {
          physicsTuning.windStrength = clamp(Number(partial.windStrength), -2, 2)
        }
      }
      return snapshotPhysicsTuning()
    }

    const snapshotOverlayActions = () => Array.from(overlayActions.values()).map((entry) => ({
      actionId: entry.actionId,
      weight: entry.hasEvaluated ? entry.currentWeight : entry.targetWeight,
      blendMode: entry.blendMode,
      boneMask: entry.boneMask ? entry.boneMask.slice() : null,
      paramMask: entry.paramMask ? entry.paramMask.slice() : null
    }))

    const snapshotMotionState = () => ({ ...motionState })

    const resetMotionAndFacing = () => {
      targetFacing = 1
      facingScale = 1
      motionState.moving = false
      motionState.velocityX = 0
      motionState.velocityY = 0
      motionState.dragging = false
      motionState.airborne = false
      motionState.petting = 0
      motionState.dizzy = 0
      motionState.landingImpact = 0
      motionState.posture = 'standing'
      motionState.edgeSide = ''
      motionState.moodEnergy = 0
      pettingHoldRemainingMs = 0
      dizzyHoldRemainingMs = 0
      pendingLandingImpact = 0
      motionDynamics.squashDisp = 0
      motionDynamics.squashVel = 0
      motionDynamics.dragTiltDeg = 0
      motionDynamics.dragElongation = 0
      motionDynamics.pettingLevel = 0
      motionDynamics.dizzyLevel = 0
    }

    const advanceFacingScale = (current, target, stepSec) => {
      if (current === target) return target
      const alpha = 1 - Math.exp(-Math.max(0.001, stepSec) * 16)
      let next = current + (target - current) * alpha
      if (Math.abs(next) < 0.08) {
        next = target < 0 ? -0.08 : 0.08
      }
      if (Math.abs(target - next) <= 0.01) {
        next = target
      }
      return next
    }

    const getCurrentMotionTransform = () => {
      const airborneStretch = (motionState.airborne && !motionState.dragging)
        ? 1 + clamp(-motionState.velocityY / 1800, -0.06, 0.08)
        : 1
      const postureScaleY = motionState.posture === 'sitting' ? 0.96 : 1
      const postureScaleX = motionState.posture === 'sitting' ? 1.03 : 1
      const squashScaleY = clamp(clamp(1 + motionDynamics.squashDisp, 0.82, 1.18) * airborneStretch, 0.78, 1.24) * postureScaleY
      const squashScaleX = clamp(clamp(1 - motionDynamics.squashDisp * (0.10 / 0.14), 0.88, 1.12) / airborneStretch, 0.82, 1.18) * postureScaleX
      const dragScaleY = 1 + 0.04 * motionDynamics.dragElongation
      const dragScaleX = 1 - 0.015 * motionDynamics.dragElongation
      const safeFacingScale = Math.abs(facingScale) < 0.08 ? (facingScale < 0 ? -0.08 : 0.08) : facingScale
      const peekInward = motionState.posture === 'peeking'
        ? (motionState.edgeSide === 'left' ? 1 : motionState.edgeSide === 'right' ? -1 : (safeFacingScale < 0 ? -1 : 1))
        : 0
      const peekTiltDeg = peekInward * 6
      return {
        scaleX: safeFacingScale * squashScaleX * dragScaleX,
        scaleY: squashScaleY * dragScaleY,
        tiltRad: ((motionDynamics.dragTiltDeg + peekTiltDeg) * Math.PI) / 180,
        modelBottomY: baseModelBottomY
      }
    }
    const userDataState = {
      motion: null,
      cycle: -1,
      firedIndices: new Set()
    }

    const resetUserDataTracking = () => {
      userDataState.motion = null
      userDataState.cycle = -1
      userDataState.firedIndices.clear()
    }

    const releaseModelResources = () => {
      if (rafId) {
        cancelScheduledFrame(rafId)
        rafId = 0
      }
      renderer?.dispose?.()
      renderer = null
      try {
        if (typeof model?.release === 'function') model.release()
        else if (typeof model?._release === 'function') model._release()
      } catch (_) {}
      try {
        if (typeof moc?.release === 'function') moc.release()
        else if (typeof moc?._release === 'function') moc._release()
      } catch (_) {}
      model = null
      moc = null
      textures = []
      expressions = new Map()
      canonicalExpressionNames = []
      motions = new Map()
      motionMetaByGroup = new Map()
      motionSoundByGroup = new Map()
      motionAliasMap = new Map()
      motionCycleCursor = new Map()
      visemeTimeline = null
      lipSync = 0
      lipVowel = 'neutral'
      lipDecayTs = 0
      physicsRuntime = null
      poseRuntime = null
      eyeBlinkParamIds = ['ParamEyeLOpen', 'ParamEyeROpen']
      lipSyncParamIds = ['ParamMouthOpenY']
      hitAreas = []
      paramIndexById = new Map()
      modelLayout = null
      displayInfoLabels = { parameters: {}, parameterGroups: {}, parameterGroupByParamId: {}, parts: {} }
      drawableUserData = []
      parameterOverrides.clear()
      partOpacityOverrides.clear()
      modelPartIndexById = new Map()
      soundVolume = 0.85
      timeScale = 1
      paused = false
      motionElapsedMs = 0
      motionClockLastTs = 0
      expressionIntensity = 1
      resetCamera()
      resetStageTint()
      overlayActions.clear()
      resetPhysicsTuning()
      baseModelBottomY = null
      lookAtX = 0
      lookAtY = 0
      smoothLookAtX = 0
      smoothLookAtY = 0
      smoothHeadLookAtX = 0
      smoothHeadLookAtY = 0
      smoothBodyLookAtX = 0
      resetMotionAndFacing()
      currentMotionGroupKey = ''
      currentMotionIndex = 0
      motionIndexPinned = false
      currentMotionPriority = MOTION_PRIORITY.NONE
      currentMotionFinished = false
      pendingMotion = null
      prevAction = ''
      prevMotionGroupKey = ''
      prevMotionIndex = 0
      motionFadeDurationMs = 0
      overlayExpressions = []
      prevExpression = ''
      prevExprStartWeight = 1
      lastModelOpacity = 1
      resetUserDataTracking()
    }

    const ensureRenderer = () => {
      if (renderer || !canvas) return renderer
      renderer = createCubismWebGl2Renderer(canvas) || createCubismCanvas2DRenderer(canvas)
      return renderer
    }

    const drawPreviewFallback = () => {
      if (!canvas || !previewImg) return
      const activeRenderer = ensureRenderer()
      if (activeRenderer?.renderPreview) {
        activeRenderer.renderPreview(previewImg)
        return
      }
      const ctx = canvas.getContext?.('2d')
      if (!ctx) return
      ctx.clearRect(0, 0, canvas.width, canvas.height)
      const scale = Math.min(canvas.width / Math.max(1, previewImg.width), canvas.height / Math.max(1, previewImg.height))
      const w = previewImg.width * scale
      const h = previewImg.height * scale
      ctx.drawImage(previewImg, (canvas.width - w) / 2, canvas.height - h, w, h)
    }

    const resolveMotionGroupKey = (actionId) => {
      if (!motions.size) return ''
      const raw = String(actionId || '')
      if (motions.has(raw)) return raw
      const mapped = motionAliasMap.get(raw) || motionAliasMap.get(raw.toLowerCase()) || raw
      if (motions.has(mapped)) return mapped
      const lower = mapped.toLowerCase()
      for (const k of motions.keys()) {
        if (k.toLowerCase() === lower) return k
      }
      if (raw.toLowerCase() === 'idle' && motions.has('Idle')) return 'Idle'
      return ''
    }

    const resolveMotionForAction = (actionId) => {
      const key = resolveMotionGroupKey(actionId)
      return key ? motions.get(key) : null
    }

    const resolveExpressionDef = (exprName) => {
      if (!exprName) return null
      return expressions.get(exprName) || expressions.get(String(exprName).toLowerCase()) || null
    }

    const resolveExpressionFadeMs = (expr, field, defaultSec = 0.2) => {
      const raw = expr?.[field]
      if (raw != null && Number.isFinite(Number(raw))) {
        return Math.max(0, Number(raw) * 1000)
      }
      return defaultSec * 1000
    }

    const transitionExpression = (nextExpr, opts = {}) => {
      if (!nextExpr || nextExpr === currentExpression) return
      const now = Date.now()
      const prevDef = resolveExpressionDef(currentExpression)
      const nextDef = resolveExpressionDef(nextExpr)
      let currentWeight = 1
      if (prevExpression && exprFadeInMs > 0) {
        currentWeight = clamp(Math.max(0, now - exprFadeStartedTs) / exprFadeInMs, 0, 1)
      }
      const fadeOutOverride = opts.fadeOutMs ?? opts.fadeMs
      const fadeInOverride = opts.fadeInMs ?? opts.fadeMs
      exprFadeOutMs = fadeOutOverride != null
        ? Math.max(0, Number(fadeOutOverride) || 0)
        : resolveExpressionFadeMs(prevDef, 'FadeOutTime', 0.2)
      exprFadeInMs = fadeInOverride != null
        ? Math.max(0, Number(fadeInOverride) || 0)
        : resolveExpressionFadeMs(nextDef, 'FadeInTime', 0.2)
      if ((prevDef && exprFadeOutMs > 0) || (nextDef && exprFadeInMs > 0)) {
        prevExpression = currentExpression
        prevExprStartWeight = currentWeight
        exprFadeStartedTs = now
      } else {
        prevExpression = ''
        prevExprStartWeight = 1
        exprFadeStartedTs = now
      }
      currentExpression = nextExpr
    }

    const computeCurveFadeWeight = (curve, tSec, durSec) => {
      if (!curve || typeof curve !== 'object') return 1
      let weight = 1
      const fadeIn = Number(curve.FadeInTime)
      if (curve.FadeInTime != null && Number.isFinite(fadeIn) && fadeIn > 0) {
        weight = Math.min(weight, clamp(tSec / fadeIn, 0, 1))
      }
      const fadeOut = Number(curve.FadeOutTime)
      if (curve.FadeOutTime != null && Number.isFinite(fadeOut) && fadeOut > 0 && Number.isFinite(durSec) && durSec > 0) {
        weight = Math.min(weight, clamp((durSec - tSec) / fadeOut, 0, 1))
      }
      return weight
    }

    const sampleMotionCurvesAt = (motion, tSec) => {
      const paramTargets = new Map()
      const paramWeights = new Map()
      const partTargets = new Map()
      const partWeights = new Map()
      const modelTargets = new Map()
      const durSec = Number(motion?.Meta?.Duration)
      for (const curve of motion?.Curves || []) {
        if (!curve || !curve.Id) continue
        const curveWeight = computeCurveFadeWeight(curve, tSec, durSec)
        if (curve.Target === 'Parameter') {
          paramTargets.set(curve.Id, evaluateMotionSegments(curve.Segments, tSec))
          paramWeights.set(curve.Id, curveWeight)
        } else if (curve.Target === 'PartOpacity') {
          partTargets.set(curve.Id, clamp(evaluateMotionSegments(curve.Segments, tSec), 0, 1))
          partWeights.set(curve.Id, curveWeight)
        } else if (curve.Target === 'Model') {
          modelTargets.set(curve.Id, evaluateMotionSegments(curve.Segments, tSec))
        }
      }
      return { paramTargets, paramWeights, partTargets, partWeights, modelTargets }
    }

    const dispatchMotionUserData = (motion, cycleIndex, activeTSec, durSec, motionIdx) => {
      if (!Array.isArray(motion?.UserData) || motion.UserData.length === 0) return
      const entries = motion.UserData
        .map((entry, idx) => ({ idx, time: toFinite(entry?.Time, NaN), value: entry?.Value }))
        .filter((e) => Number.isFinite(e.time) && e.time >= 0)
        .sort((a, b) => a.time - b.time)
      if (!entries.length) return

      if (userDataState.motion !== motion) {
        userDataState.motion = motion
        userDataState.cycle = cycleIndex
        userDataState.firedIndices.clear()
      } else if (cycleIndex !== userDataState.cycle) {
        if (cycleIndex > userDataState.cycle && userDataState.cycle >= 0) {
          for (const item of entries) {
            if (!userDataState.firedIndices.has(item.idx) && item.time <= durSec) {
              userDataState.firedIndices.add(item.idx)
              const payload = {
                time: item.time,
                value: item.value ?? '',
                action: currentAction,
                motionIndex: motionIdx,
                cycle: userDataState.cycle
              }
              notifyUserData(payload)
              notifyMotionEvent?.(payload)
            }
          }
        }
        userDataState.cycle = cycleIndex
        userDataState.firedIndices.clear()
      }

      for (const item of entries) {
        if (!userDataState.firedIndices.has(item.idx) && item.time <= activeTSec) {
          userDataState.firedIndices.add(item.idx)
          const payload = {
            time: item.time,
            value: item.value ?? '',
            action: currentAction,
            motionIndex: motionIdx,
            cycle: cycleIndex
          }
          notifyUserData(payload)
          notifyMotionEvent?.(payload)
        }
      }
    }

    const isIdleMotionGroup = (name) => /^idle$/i.test(String(name || '').trim())

    const setOverlayExpressions = (list) => {
      if (!Array.isArray(list)) return overlayExpressions.slice()
      const seen = new Set()
      const next = []
      for (const rawName of list) {
        if (next.length >= 8) break
        if (typeof rawName !== 'string') continue
        const trimmed = rawName.trim()
        if (!trimmed || FORBIDDEN_KEYS.has(trimmed) || seen.has(trimmed)) continue
        seen.add(trimmed)
        next.push(trimmed)
      }
      overlayExpressions = next
      return overlayExpressions.slice()
    }

    const setParam = (id, val, mode = 'Overwrite') => {
      const idx = paramIndexById.get(id)
      const params = model?.parameters
      if (idx == null || !params?.values) return
      const minV = params.minimumValues ? params.minimumValues[idx] : -Infinity
      const maxV = params.maximumValues ? params.maximumValues[idx] : Infinity
      let next = Number(val)
      if (!Number.isFinite(next)) return
      if (mode === 'Add') next = params.values[idx] + next
      else if (mode === 'Multiply') next = params.values[idx] * next
      const isRepeat = Boolean(params.repeats?.[idx])
      if (isRepeat && Number.isFinite(minV) && Number.isFinite(maxV) && maxV > minV) {
        const span = maxV - minV
        next = minV + ((((next - minV) % span) + span) % span)
        params.values[idx] = next
        return
      }
      params.values[idx] = clamp(next, minV, maxV)
    }

    const applyParameterOverrides = () => {
      if (!parameterOverrides.size) return
      for (const [pid, val] of parameterOverrides.entries()) {
        setParam(pid, val, 'Overwrite')
      }
    }

    const applyActionInternal = (actionId, opts = {}, resolvedPriority = MOTION_PRIORITY.FORCE) => {
      const now = Date.now()
      const nextAction = actionId || currentAction
      const nextGroupKey = resolveMotionGroupKey(opts.motionGroup || nextAction)
      const nextList = nextGroupKey ? motions.get(nextGroupKey) : null

      let nextMotionIndex = 0
      const hasExplicitMotionIndex = opts.motionIndex != null && Number.isFinite(Number(opts.motionIndex))
      if (Array.isArray(nextList) && nextList.length > 0) {
        const len = nextList.length
        if (hasExplicitMotionIndex) {
          nextMotionIndex = ((Math.floor(Number(opts.motionIndex)) % len) + len) % len
        } else if (len > 1) {
          const cursor = motionCycleCursor.get(nextGroupKey) ?? 0
          nextMotionIndex = cursor % len
        }
        motionCycleCursor.set(nextGroupKey, (nextMotionIndex + 1) % len)
      }
      motionIndexPinned = hasExplicitMotionIndex && !opts._autoPlaylistAdvance

      const isMotionChanged =
        nextAction !== currentAction ||
        nextGroupKey !== currentMotionGroupKey ||
        nextMotionIndex !== currentMotionIndex

      if (isMotionChanged) {
        const nextMotion = Array.isArray(nextList) && nextList.length > 0 ? nextList[nextMotionIndex] : null
        const prevList = resolveMotionForAction(currentMotionGroupKey || currentAction)
        const prevMotion = Array.isArray(prevList) && prevList.length > 0
          ? (prevList[prevMotionIndex] || prevList[currentMotionIndex] || prevList[0])
          : null
        const nextMetaList = nextGroupKey ? motionMetaByGroup.get(nextGroupKey) : null
        const nextMeta = Array.isArray(nextMetaList) && nextMetaList.length > 0 ? nextMetaList[nextMotionIndex] : null
        const prevGroupKeyForMeta = currentMotionGroupKey || resolveMotionGroupKey(currentAction)
        const prevMetaList = prevGroupKeyForMeta ? motionMetaByGroup.get(prevGroupKeyForMeta) : null
        const prevMeta = Array.isArray(prevMetaList) && prevMetaList.length > 0
          ? (prevMetaList[currentMotionIndex] || prevMetaList[0])
          : null
        let resolvedFadeMs = 200
        if (opts.fadeInMs != null && Number.isFinite(Number(opts.fadeInMs))) {
          resolvedFadeMs = Math.max(0, Number(opts.fadeInMs))
        } else if (nextMeta?.fadeInMs != null && Number.isFinite(Number(nextMeta.fadeInMs))) {
          resolvedFadeMs = Math.max(0, Number(nextMeta.fadeInMs))
        } else if (nextMotion?.Meta?.FadeInTime != null && Number.isFinite(Number(nextMotion.Meta.FadeInTime))) {
          resolvedFadeMs = Math.max(0, Number(nextMotion.Meta.FadeInTime) * 1000)
        } else if (prevMeta?.fadeOutMs != null && Number.isFinite(Number(prevMeta.fadeOutMs))) {
          resolvedFadeMs = Math.max(0, Number(prevMeta.fadeOutMs))
        } else if (prevMotion?.Meta?.FadeOutTime != null && Number.isFinite(Number(prevMotion.Meta.FadeOutTime))) {
          resolvedFadeMs = Math.max(0, Number(prevMotion.Meta.FadeOutTime) * 1000)
        }
        if (resolvedFadeMs > 0) {
          prevAction = currentAction
          prevMotionGroupKey = currentMotionGroupKey
          prevMotionIndex = currentMotionIndex
          prevActionStartedTs = actionStartedTs
          motionFadeStartedTs = now
          motionFadeDurationMs = resolvedFadeMs
        } else {
          prevAction = ''
          prevMotionGroupKey = ''
          prevMotionIndex = 0
          motionFadeDurationMs = 0
        }
      }
      currentAction = nextAction
      currentMotionGroupKey = nextGroupKey
      currentMotionIndex = nextMotionIndex
      currentMotionPriority = resolvedPriority
      currentMotionFinished = false
      actionStartedTs = now
      motionElapsedMs = 0
      motionClockLastTs = now
      resetUserDataTracking()
      if (opts.expression) transitionExpression(opts.expression, opts.fadeInMs === 0 ? { fadeMs: 0 } : {})
      if (opts.facing !== undefined) setFacing(opts.facing)
      if (opts.motionState && typeof opts.motionState === 'object') setMotionState(opts.motionState)
      const soundList = nextGroupKey ? motionSoundByGroup.get(nextGroupKey) : null
      const matchedSound = Array.isArray(soundList) && typeof soundList[nextMotionIndex] === 'string'
        ? soundList[nextMotionIndex]
        : ''
      if (matchedSound) {
        notifyMotionEvent?.({
          type: 'motion-sound',
          group: nextGroupKey,
          index: nextMotionIndex,
          sound: matchedSound
        })
      }
      return true
    }

    const renderNow = (nowTs = Date.now()) => {
      if (disposed || !model) return false
      const rawDtMs = lastTickTs ? Math.max(0, nowTs - lastTickTs) : 0
      const dtMs = lastTickTs ? Math.min(33, Math.max(1, nowTs - lastTickTs)) : 16.67
      lastTickTs = nowTs
      if (!motionClockLastTs) {
        const initialDelta = Math.max(0, nowTs - actionStartedTs)
        motionClockLastTs = nowTs
        if (!paused) motionElapsedMs += initialDelta * timeScale
      } else if (nowTs >= motionClockLastTs) {
        const rawClockDelta = nowTs - motionClockLastTs
        motionClockLastTs = nowTs
        if (!paused) motionElapsedMs += rawClockDelta * timeScale
      }

      if (visemeTimeline) {
        const tMs = Math.max(0, nowTs - visemeTimeline.startedTs)
        const alpha = rawDtMs > 0 ? 1 - Math.exp(-(rawDtMs / 1000) * 28) : 1
        if (tMs >= visemeTimeline.durationMs) {
          lipSync = lipSync + (0 - lipSync) * alpha
          lipVowel = 'neutral'
          if (lipSync < 0.015) {
            visemeTimeline = null
            lipSync = 0
            lipVowel = 'neutral'
            lipDecayTs = 0
          }
        } else {
          const frames = visemeTimeline.frames
          let cursor = visemeTimeline.cursor || 0
          if (cursor >= frames.length || tMs < frames[cursor].startMs) cursor = 0
          while (cursor < frames.length && tMs >= frames[cursor].endMs) cursor += 1
          visemeTimeline.cursor = cursor
          const activeFrame = (cursor < frames.length && tMs >= frames[cursor].startMs) ? frames[cursor] : null
          const targetLevel = activeFrame ? clamp(activeFrame.level * visemeTimeline.baseLevel, 0, 1) : 0
          lipSync = lipSync + (targetLevel - lipSync) * alpha
          lipVowel = activeFrame ? activeFrame.vowel : 'neutral'
        }
      } else if (lipSync > 0 && lipDecayTs > 0 && nowTs > lipDecayTs) {
        lipSync = Math.max(0, lipSync * 0.85)
        if (lipSync < 0.02) {
          lipSync = 0
          lipVowel = 'neutral'
          lipDecayTs = 0
        }
      }

      const params = model.parameters
      if (params?.values && params?.defaultValues) {
        for (let i = 0; i < params.count; i += 1) {
          params.values[i] = params.defaultValues[i]
        }
      }

      // Ambient breath & EyeBlink parameter group
      const breathRate = motionState.posture === 'sleeping' ? 0.95 : 1.9
      setParam('ParamBreath', 0.5 + 0.5 * Math.sin((nowTs / 1000) * breathRate))
      if (motionState.posture === 'sleeping') {
        setParam('ParamEyeLOpen', 0.08)
        setParam('ParamEyeROpen', 0.08)
      } else if (runtimeOptions.autoBlink) {
        const blink = computeAutoBlink(nowTs)
        for (const pid of eyeBlinkParamIds) {
          setParam(pid, blink)
        }
      }

      // Motion curves (.motion3.json) with smooth crossfade
      const motionList = resolveMotionForAction(currentMotionGroupKey || currentAction)
      const activeIdx = Array.isArray(motionList) && motionList.length > 0
        ? clamp(currentMotionIndex, 0, motionList.length - 1)
        : 0
      let activeMotion = Array.isArray(motionList) && motionList.length > 0 ? motionList[activeIdx] : null
      let elapsedMs = motionElapsedMs
      let activeTSec = 0
      if (activeMotion) {
        const durSec = Math.max(0.01, Number(activeMotion.Meta?.Duration) || 1)
        const loopMotion = activeMotion.Meta?.Loop !== false
        const canAutoCycleIdle = (
          Array.isArray(motionList) &&
          motionList.length > 1 &&
          !motionIndexPinned &&
          currentMotionPriority <= MOTION_PRIORITY.IDLE &&
          isIdleMotionGroup(currentMotionGroupKey || currentAction)
        )
        if (canAutoCycleIdle && elapsedMs >= durSec * 1000) {
          const nextIdx = (activeIdx + 1) % motionList.length
          applyActionInternal(currentAction, {
            motionGroup: currentMotionGroupKey || currentAction,
            motionIndex: nextIdx,
            _autoPlaylistAdvance: true
          }, currentMotionPriority)
          activeMotion = motionList[nextIdx] || activeMotion
          elapsedMs = 0
          activeTSec = 0
        } else {
          const cycleIndex = loopMotion ? Math.floor((elapsedMs / 1000) / durSec) : 0
          activeTSec = loopMotion ? ((elapsedMs / 1000) % durSec) : clamp(elapsedMs / 1000, 0, durSec)
          dispatchMotionUserData(activeMotion, cycleIndex, activeTSec, durSec, activeIdx)
          if (!loopMotion && elapsedMs >= durSec * 1000 && !currentMotionFinished) {
            currentMotionFinished = true
            currentMotionPriority = MOTION_PRIORITY.NONE
            if (pendingMotion) {
              const next = pendingMotion
              pendingMotion = null
              applyActionInternal(next.actionId, next.opts, next.priority)
            } else {
              onActionComplete(currentAction)
            }
          }
        }
      }

      let motionAlpha = 1
      let prevMotion = null
      let prevTSec = 0
      if ((prevAction || prevMotionGroupKey) && motionFadeDurationMs > 0) {
        const fadeElapsed = Math.max(0, nowTs - motionFadeStartedTs)
        if (fadeElapsed < motionFadeDurationMs) {
          motionAlpha = clamp(fadeElapsed / motionFadeDurationMs, 0, 1)
          const prevList = resolveMotionForAction(prevMotionGroupKey || prevAction)
          const pIdx = Array.isArray(prevList) && prevList.length > 0
            ? clamp(prevMotionIndex, 0, prevList.length - 1)
            : 0
          prevMotion = Array.isArray(prevList) && prevList.length > 0 ? prevList[pIdx] : null
          if (prevMotion) {
            const pDur = Math.max(0.01, Number(prevMotion.Meta?.Duration) || 1)
            const pLoop = prevMotion.Meta?.Loop !== false
            const pElapsed = Math.max(0, nowTs - prevActionStartedTs)
            prevTSec = pLoop ? ((pElapsed / 1000) % pDur) : clamp(pElapsed / 1000, 0, pDur)
          }
        } else {
          prevAction = ''
          prevMotionGroupKey = ''
          prevMotionIndex = 0
          motionFadeDurationMs = 0
        }
      }

      let modelOpacity = 1
      let modelEyeBlink = null
      let modelLipSync = null
      const motionDrivenParams = new Set()

      if (motionAlpha < 1 && (prevMotion || activeMotion)) {
        const prevSample = prevMotion
          ? sampleMotionCurvesAt(prevMotion, prevTSec)
          : { paramTargets: new Map(), paramWeights: new Map(), partTargets: new Map(), partWeights: new Map(), modelTargets: new Map() }
        const nextSample = activeMotion
          ? sampleMotionCurvesAt(activeMotion, activeTSec)
          : { paramTargets: new Map(), paramWeights: new Map(), partTargets: new Map(), partWeights: new Map(), modelTargets: new Map() }
        const allParamIds = new Set([...prevSample.paramTargets.keys(), ...nextSample.paramTargets.keys()])
        for (const pid of allParamIds) {
          motionDrivenParams.add(pid)
          const idx = paramIndexById.get(pid)
          if (idx == null || !params?.values) continue
          const baseVal = params.values[idx]
          const w0 = prevSample.paramWeights.has(pid) ? prevSample.paramWeights.get(pid) : 1
          const w1 = nextSample.paramWeights.has(pid) ? nextSample.paramWeights.get(pid) : 1
          const v0 = prevSample.paramTargets.has(pid) ? lerp(baseVal, prevSample.paramTargets.get(pid), w0) : baseVal
          const v1 = nextSample.paramTargets.has(pid) ? lerp(baseVal, nextSample.paramTargets.get(pid), w1) : baseVal
          setParam(pid, lerp(v0, v1, motionAlpha))
        }
        if (model.parts?.ids && model.parts.opacities) {
          const allPartIds = new Set([...prevSample.partTargets.keys(), ...nextSample.partTargets.keys()])
          for (const partId of allPartIds) {
            const pIdx = model.parts.ids.indexOf(partId)
            if (pIdx < 0) continue
            const baseOp = model.parts.opacities[pIdx]
            const pw0 = prevSample.partWeights.has(partId) ? prevSample.partWeights.get(partId) : 1
            const pw1 = nextSample.partWeights.has(partId) ? nextSample.partWeights.get(partId) : 1
            const o0 = prevSample.partTargets.has(partId) ? lerp(baseOp, prevSample.partTargets.get(partId), pw0) : baseOp
            const o1 = nextSample.partTargets.has(partId) ? lerp(baseOp, nextSample.partTargets.get(partId), pw1) : baseOp
            model.parts.opacities[pIdx] = clamp(lerp(o0, o1, motionAlpha), 0, 1)
          }
        }
        if (prevSample.modelTargets.has('Opacity') || nextSample.modelTargets.has('Opacity')) {
          const o0 = prevSample.modelTargets.has('Opacity') ? clamp(prevSample.modelTargets.get('Opacity'), 0, 1) : 1
          const o1 = nextSample.modelTargets.has('Opacity') ? clamp(nextSample.modelTargets.get('Opacity'), 0, 1) : 1
          modelOpacity = clamp(lerp(o0, o1, motionAlpha), 0, 1)
        }
        if (prevSample.modelTargets.has('EyeBlink') || nextSample.modelTargets.has('EyeBlink')) {
          const e0 = prevSample.modelTargets.has('EyeBlink') ? Math.max(0, prevSample.modelTargets.get('EyeBlink')) : 1
          const e1 = nextSample.modelTargets.has('EyeBlink') ? Math.max(0, nextSample.modelTargets.get('EyeBlink')) : 1
          modelEyeBlink = lerp(e0, e1, motionAlpha)
        }
        if (prevSample.modelTargets.has('LipSync') || nextSample.modelTargets.has('LipSync')) {
          const l0 = prevSample.modelTargets.has('LipSync') ? prevSample.modelTargets.get('LipSync') : 0
          const l1 = nextSample.modelTargets.has('LipSync') ? nextSample.modelTargets.get('LipSync') : 0
          modelLipSync = lerp(l0, l1, motionAlpha)
        }
      } else if (activeMotion) {
        const activeSample = sampleMotionCurvesAt(activeMotion, activeTSec)
        const durSec = Number(activeMotion.Meta?.Duration)
        const loopMotion = activeMotion.Meta?.Loop !== false
        const activeMetaList = currentMotionGroupKey ? motionMetaByGroup.get(currentMotionGroupKey) : null
        const activeMeta = Array.isArray(activeMetaList) && activeMetaList.length > 0 ? activeMetaList[activeIdx] : null
        const fadeOutSec = activeMeta?.fadeOutMs != null && Number.isFinite(Number(activeMeta.fadeOutMs))
          ? Math.max(0, Number(activeMeta.fadeOutMs) / 1000)
          : (activeMotion.Meta?.FadeOutTime != null && Number.isFinite(Number(activeMotion.Meta.FadeOutTime))
              ? Math.max(0, Number(activeMotion.Meta.FadeOutTime))
              : 0)
        const motionTailFade = (!loopMotion && fadeOutSec > 0 && Number.isFinite(durSec) && fadeOutSec < durSec && activeTSec > durSec - fadeOutSec && activeTSec < durSec)
          ? clamp((durSec - activeTSec) / fadeOutSec, 0, 1)
          : 1
        const curveHasOwnFadeOut = new Map()
        if (motionTailFade < 1) {
          for (const c of activeMotion.Curves || []) {
            if (!c || !c.Id) continue
            const hasFade = c.FadeOutTime != null && Number.isFinite(Number(c.FadeOutTime)) && Number(c.FadeOutTime) > 0
            curveHasOwnFadeOut.set(`${c.Target}\0${c.Id}`, hasFade)
          }
        }
        for (const [pid, targetVal] of activeSample.paramTargets.entries()) {
          motionDrivenParams.add(pid)
          let w = activeSample.paramWeights.has(pid) ? activeSample.paramWeights.get(pid) : 1
          if (motionTailFade < 1 && !curveHasOwnFadeOut.get(`Parameter\0${pid}`)) w *= motionTailFade
          if (w >= 1) {
            setParam(pid, targetVal)
          } else {
            const idx = paramIndexById.get(pid)
            if (idx != null && params?.values) {
              setParam(pid, lerp(params.values[idx], targetVal, w))
            }
          }
        }
        if (model.parts?.ids && model.parts.opacities) {
          for (const [partId, targetOp] of activeSample.partTargets.entries()) {
            const pIdx = model.parts.ids.indexOf(partId)
            if (pIdx >= 0) {
              let w = activeSample.partWeights.has(partId) ? activeSample.partWeights.get(partId) : 1
              if (motionTailFade < 1 && !curveHasOwnFadeOut.get(`PartOpacity\0${partId}`)) w *= motionTailFade
              model.parts.opacities[pIdx] = clamp(w >= 1 ? targetOp : lerp(model.parts.opacities[pIdx], targetOp, w), 0, 1)
            }
          }
        }
        if (activeSample.modelTargets.has('Opacity')) {
          modelOpacity = clamp(activeSample.modelTargets.get('Opacity'), 0, 1)
        }
        if (activeSample.modelTargets.has('EyeBlink')) {
          modelEyeBlink = Math.max(0, activeSample.modelTargets.get('EyeBlink'))
        }
        if (activeSample.modelTargets.has('LipSync')) {
          modelLipSync = activeSample.modelTargets.get('LipSync')
        }
      }

      if (modelEyeBlink != null) {
        for (const pid of eyeBlinkParamIds) {
          setParam(pid, modelEyeBlink, 'Multiply')
        }
      }

      // Pose runtime (.pose3.json mutually-exclusive part opacity transitions)
      poseRuntime?.evaluate(model, paused ? 0 : rawDtMs / 1000)

      if (partOpacityOverrides.size > 0 && Array.isArray(model?.parts?.ids) && model.parts.opacities) {
        if (modelPartIndexById.size !== model.parts.ids.length) {
          modelPartIndexById = new Map(model.parts.ids.map((id, i) => [id, i]))
        }
        for (const [partId, op] of partOpacityOverrides.entries()) {
          const idx = modelPartIndexById.get(partId)
          if (idx != null) model.parts.opacities[idx] = op
        }
      }

      // Hierarchical exponential look-at damping (eye 22, head 11, body 5) + subtle idle micro-saccade
      const tSecNow = nowTs / 1000
      const isIdleUnsteered =
        String(currentAction || '').toLowerCase() === 'idle' &&
        lookAtX === 0 &&
        lookAtY === 0 &&
        Math.abs(smoothLookAtX) < 0.01 &&
        Math.abs(smoothLookAtY) < 0.01 &&
        Math.abs(smoothHeadLookAtX) < 0.01 &&
        Math.abs(smoothHeadLookAtY) < 0.01

      if (runtimeOptions.lookAtEnabled) {
        const lookDtSec = rawDtMs / 1000
        const eyeAlpha = rawDtMs > 0 ? 1 - Math.exp(-lookDtSec * 22) : 0
        const headAlpha = rawDtMs > 0 ? 1 - Math.exp(-lookDtSec * 11) : 0
        const bodyAlpha = rawDtMs > 0 ? 1 - Math.exp(-lookDtSec * 5) : 0
        smoothLookAtX += (lookAtX - smoothLookAtX) * eyeAlpha
        smoothLookAtY += (lookAtY - smoothLookAtY) * eyeAlpha
        smoothHeadLookAtX += (lookAtX - smoothHeadLookAtX) * headAlpha
        smoothHeadLookAtY += (lookAtY - smoothHeadLookAtY) * headAlpha
        smoothBodyLookAtX += (lookAtX - smoothBodyLookAtX) * bodyAlpha
        if (Math.abs(lookAtX - smoothLookAtX) <= 0.008) smoothLookAtX = lookAtX
        if (Math.abs(lookAtY - smoothLookAtY) <= 0.008) smoothLookAtY = lookAtY
        if (Math.abs(lookAtX - smoothHeadLookAtX) <= 0.008) smoothHeadLookAtX = lookAtX
        if (Math.abs(lookAtY - smoothHeadLookAtY) <= 0.008) smoothHeadLookAtY = lookAtY
        if (Math.abs(lookAtX - smoothBodyLookAtX) <= 0.008) smoothBodyLookAtX = lookAtX

        const saccadeEnabled = runtimeOptions.autonomousMicroLife && motionState.posture !== 'sleeping' && isIdleUnsteered
        const saccadeX = saccadeEnabled ? (0.04 * Math.sin(tSecNow * 1.1) + 0.015 * Math.sin(tSecNow * 2.7)) : 0
        const saccadeY = saccadeEnabled ? (0.025 * Math.sin(tSecNow * 0.75) + 0.01 * Math.cos(tSecNow * 2.1)) : 0
        const gazeX = clamp(smoothLookAtX + saccadeX, -1, 1)
        const gazeY = clamp(smoothLookAtY + saccadeY, -1, 1)
        const headGazeX = clamp(smoothHeadLookAtX + saccadeX, -1, 1)
        const headGazeY = clamp(smoothHeadLookAtY + saccadeY, -1, 1)
        const bodyGazeX = clamp(smoothBodyLookAtX, -1, 1)

        setParam('ParamAngleX', headGazeX * 30, 'Add')
        setParam('ParamAngleY', headGazeY * 22, 'Add')
        setParam('ParamAngleZ', headGazeX * 8, 'Add')
        if (!motionDrivenParams.has('ParamBodyAngleX') && Math.abs(bodyGazeX) > 1e-6) {
          setParam('ParamBodyAngleX', bodyGazeX * 7.5, 'Add')
        }
        setParam('ParamEyeBallX', gazeX)
        setParam('ParamEyeBallY', gazeY)
      }

      // Lip-Sync parameter group + vowel shaping (including Cubism 4/5 native ParamA/I/U/E/O) + Model/LipSync curve
      const activeMouth = runtimeOptions.lipSyncEnabled && lipSync > 0
        ? (visemeTimeline ? lipSync : Math.abs(Math.sin(nowTs * 0.024)) * lipSync)
        : 0
      const normalizedVowel = String(lipVowel || '').toLowerCase()
      const nativeVowelPid = NATIVE_VOWEL_PARAM_MAP[normalizedVowel] || ''
      const hasNativeVowelParam = Boolean(nativeVowelPid && paramIndexById.has(nativeVowelPid))
      const nativeVowelIds = new Set(Object.values(NATIVE_VOWEL_PARAM_MAP))
      const vowelPreset = VOWEL_MOUTH_PRESETS[normalizedVowel] || null
      const targetMouthOpen = vowelPreset ? clamp(activeMouth * vowelPreset.openScale, 0, 1) : activeMouth
      if (hasNativeVowelParam && activeMouth > 0) {
        const nvIdx = paramIndexById.get(nativeVowelPid)
        const baseVowel = nvIdx != null && params?.values ? toFinite(params.values[nvIdx], 0) : 0
        setParam(nativeVowelPid, clamp(baseVowel + activeMouth, 0, 1))
      }
      if (activeMouth > 0 || modelLipSync != null) {
        const motionLipOffset = modelLipSync != null ? modelLipSync : 0
        for (const pid of lipSyncParamIds) {
          if (hasNativeVowelParam && activeMouth > 0 && nativeVowelIds.has(pid) && pid !== nativeVowelPid) {
            continue
          }
          if (hasNativeVowelParam && activeMouth > 0 && pid === nativeVowelPid) {
            if (motionLipOffset !== 0) {
              const pIdx = paramIndexById.get(pid)
              const curVal = pIdx != null && params?.values ? toFinite(params.values[pIdx], 0) : 0
              setParam(pid, clamp(curVal + motionLipOffset, 0, 1))
            }
            continue
          }
          if (activeMouth > 0 || modelLipSync != null || paramIndexById.has(pid)) {
            const pIdx = paramIndexById.get(pid)
            const baseMouth = pIdx != null && params?.values ? toFinite(params.values[pIdx], 0) : 0
            setParam(pid, clamp(baseMouth + targetMouthOpen + motionLipOffset, 0, 1))
          }
        }
      }
      if (runtimeOptions.lipSyncEnabled && vowelPreset && activeMouth > 0 && !hasNativeVowelParam) {
        const mouthFormIdx = paramIndexById.get('ParamMouthForm')
        const baseForm = mouthFormIdx != null ? (params.values[mouthFormIdx] || 0) : 0
        setParam('ParamMouthForm', lerp(baseForm, vowelPreset.form, activeMouth))
      }

      // Expression overrides (.exp3.json) with smooth crossfade & intensity scaling
      const exprDrivenParams = new Set()
      const nextExprDef = resolveExpressionDef(currentExpression)
      const prevExprDef = prevExpression ? resolveExpressionDef(prevExpression) : null
      if (prevExpression) {
        const exprElapsed = Math.max(0, nowTs - exprFadeStartedTs)
        const wIn = exprFadeInMs > 0 ? clamp(exprElapsed / exprFadeInMs, 0, 1) : 1
        const wOut = exprFadeOutMs > 0 ? prevExprStartWeight * clamp(1 - exprElapsed / exprFadeOutMs, 0, 1) : 0
        if (wIn >= 1 && wOut <= 0) {
          prevExpression = ''
          prevExprStartWeight = 1
          if (nextExprDef) {
            const nextEntries = normalizeExpressionEntries(nextExprDef)
            for (const [pid, entry] of nextEntries.entries()) {
              exprDrivenParams.add(pid)
              if (expressionIntensity === 1) {
                setParam(pid, entry.value, entry.blend)
              } else {
                const idx = paramIndexById.get(pid)
                if (idx != null && params?.values) {
                  setParam(pid, evaluateExpressionEntry(params.values[idx], entry, expressionIntensity), 'Overwrite')
                }
              }
            }
          }
        } else {
          const prevEntries = normalizeExpressionEntries(prevExprDef)
          const nextEntries = normalizeExpressionEntries(nextExprDef)
          const allExprParams = new Set([...prevEntries.keys(), ...nextEntries.keys()])
          for (const pid of allExprParams) {
            exprDrivenParams.add(pid)
            const idx = paramIndexById.get(pid)
            if (idx == null || !params?.values) continue
            const baseVal = params.values[idx]
            const prevE = prevEntries.get(pid)
            const nextE = nextEntries.get(pid)
            if (prevE && nextE) {
              const vPrev = evaluateExpressionEntry(baseVal, prevE, prevExprStartWeight * expressionIntensity)
              const vNext = evaluateExpressionEntry(baseVal, nextE, expressionIntensity)
              setParam(pid, lerp(vPrev, vNext, wIn), 'Overwrite')
            } else if (prevE) {
              setParam(pid, evaluateExpressionEntry(baseVal, prevE, wOut * expressionIntensity), 'Overwrite')
            } else if (nextE) {
              setParam(pid, evaluateExpressionEntry(baseVal, nextE, wIn * expressionIntensity), 'Overwrite')
            }
          }
        }
      } else if (nextExprDef) {
        const nextEntries = normalizeExpressionEntries(nextExprDef)
        for (const [pid, entry] of nextEntries.entries()) {
          exprDrivenParams.add(pid)
          if (expressionIntensity === 1) {
            setParam(pid, entry.value, entry.blend)
          } else {
            const idx = paramIndexById.get(pid)
            if (idx != null && params?.values) {
              setParam(pid, evaluateExpressionEntry(params.values[idx], entry, expressionIntensity), 'Overwrite')
            }
          }
        }
      }

      // Stacked overlay expressions (skipping base currentExpression)
      if (overlayExpressions.length > 0 && params?.values) {
        for (const ovExprName of overlayExpressions) {
          if (!ovExprName || ovExprName === currentExpression) continue
          const ovDef = resolveExpressionDef(ovExprName)
          if (!ovDef) continue
          const ovEntries = normalizeExpressionEntries(ovDef)
          for (const [pid, entry] of ovEntries.entries()) {
            exprDrivenParams.add(pid)
            const idx = paramIndexById.get(pid)
            if (idx == null) continue
            setParam(pid, evaluateExpressionEntry(params.values[idx], entry, expressionIntensity), 'Overwrite')
          }
        }
      }

      // Layered secondary overlay actions (symmetric .motion3 / .exp3 / procedural blend)
      for (const [ovKey, entry] of overlayActions.entries()) {
        const ovElapsed = Math.max(0, nowTs - entry.startedTs)
        if (entry.resolvedDurationMs != null && ovElapsed >= entry.resolvedDurationMs) {
          overlayActions.delete(ovKey)
          continue
        }
        const fadeInGain = entry.fadeInMs > 0 ? clamp(ovElapsed / entry.fadeInMs, 0, 1) : 1
        let fadeOutGain = 1
        if (entry.resolvedDurationMs != null && entry.fadeOutMs > 0 && ovElapsed >= entry.resolvedDurationMs - entry.fadeOutMs) {
          fadeOutGain = clamp((entry.resolvedDurationMs - ovElapsed) / entry.fadeOutMs, 0, 1)
        }
        const w = clamp(entry.targetWeight * fadeInGain * fadeOutGain, 0, 1)
        entry.currentWeight = w
        entry.hasEvaluated = true
        if (w <= 0) continue

        const paramMaskSet = entry.paramMask && entry.paramMask.length > 0 ? new Set(entry.paramMask) : null
        const applyOverlayParam = (pid, oVal) => {
          if (paramMaskSet && !paramMaskSet.has(pid)) return
          const idx = paramIndexById.get(pid)
          if (idx == null || !params?.values) return
          const curVal = toFinite(params.values[idx], 0)
          const defVal = params.defaultValues ? toFinite(params.defaultValues[idx], 0) : 0
          if (entry.blendMode === 'additive') {
            setParam(pid, curVal + (oVal - defVal) * w, 'Overwrite')
          } else {
            setParam(pid, lerp(curVal, oVal, w), 'Overwrite')
          }
          motionDrivenParams.add(pid)
        }

        const ovList = entry.groupKey ? motions.get(entry.groupKey) : null
        const ovMotion = Array.isArray(ovList) && ovList.length > 0 ? ovList[0] : null
        if (ovMotion) {
          const ovDurSec = Math.max(0.01, Number(ovMotion.Meta?.Duration) || 1)
          const ovLoop = ovMotion.Meta?.Loop !== false
          const ovTSec = ovLoop ? ((ovElapsed / 1000) % ovDurSec) : clamp(ovElapsed / 1000, 0, ovDurSec)
          const ovSample = sampleMotionCurvesAt(ovMotion, ovTSec)
          for (const [pid, oVal] of ovSample.paramTargets.entries()) {
            applyOverlayParam(pid, oVal)
          }
        } else {
          const ovExpr = resolveExpressionDef(entry.actionId)
          if (ovExpr) {
            const ovEntries = normalizeExpressionEntries(ovExpr)
            for (const [pid, expEntry] of ovEntries.entries()) {
              const idx = paramIndexById.get(pid)
              if (idx == null || !params?.values) continue
              const curVal = toFinite(params.values[idx], 0)
              const targetVal = evaluateExpressionEntry(curVal, expEntry, 1)
              applyOverlayParam(pid, targetVal)
            }
          } else {
            const lowerOv = entry.actionId.toLowerCase()
            if (lowerOv === 'nod') {
              const phase = ((ovElapsed % 900) / 900) * Math.PI * 2
              applyOverlayParam('ParamAngleY', 10 * Math.sin(phase))
            } else if (lowerOv === 'waving' || lowerOv === 'wave') {
              const wave = Math.sin(ovElapsed * 0.008)
              applyOverlayParam('ParamAngleZ', 9 * wave)
              applyOverlayParam('ParamBodyAngleZ', 4.5 * wave)
            } else if (lowerOv === 'curious') {
              applyOverlayParam('ParamAngleZ', 10)
              applyOverlayParam('ParamAngleX', 6)
            } else if (lowerOv === 'happy') {
              applyOverlayParam('ParamMouthForm', 0.65)
              applyOverlayParam('ParamAngleY', 6 * Math.sin(ovElapsed * 0.008))
            }
          }
        }
      }

      // Facing interpolation, landing squash-stretch spring, drag dangle, locomotion, petting, dizzy spiral
      const motionStepMs = paused
        ? 0
        : (rawDtMs > 0
            ? Math.min(rawDtMs, 2000)
            : ((facingScale !== targetFacing || pendingLandingImpact > 0 || motionState.petting > 0 || motionState.dizzy > 0 || motionState.dragging || motionState.moving) ? 16.67 : dtMs))
      const motionStepSec = motionStepMs / 1000
      facingScale = advanceFacingScale(facingScale, targetFacing, motionStepSec)
      const facingSign = facingScale < 0 ? -1 : 1

      let activePettingTarget = motionState.petting
      if (pettingHoldRemainingMs > 0) {
        if (motionStepMs <= pettingHoldRemainingMs) {
          pettingHoldRemainingMs = Math.max(0, pettingHoldRemainingMs - motionStepMs)
        } else {
          pettingHoldRemainingMs = 0
          motionState.petting = 0
          activePettingTarget = 0
        }
      } else {
        motionState.petting = 0
        activePettingTarget = 0
      }

      let activeDizzyTarget = motionState.dizzy
      if (dizzyHoldRemainingMs > 0) {
        if (motionStepMs <= dizzyHoldRemainingMs) {
          dizzyHoldRemainingMs = Math.max(0, dizzyHoldRemainingMs - motionStepMs)
        } else {
          dizzyHoldRemainingMs = 0
          motionState.dizzy = 0
          activeDizzyTarget = 0
        }
      } else {
        motionState.dizzy = 0
        activeDizzyTarget = 0
      }

      const stepImpact = pendingLandingImpact
      pendingLandingImpact = 0
      motionState.landingImpact = 0

      if (stepImpact > 0) {
        motionDynamics.squashDisp = clamp(motionDynamics.squashDisp - stepImpact * 0.04, -0.14, 0.14)
        motionDynamics.squashVel = clamp(motionDynamics.squashVel - stepImpact * 2.55, -8, 8)
      }
      if (motionDynamics.squashDisp !== 0 || motionDynamics.squashVel !== 0) {
        const subSteps = Math.max(1, Math.min(120, Math.ceil(motionStepMs / 16.67)))
        const subDt = motionStepSec / subSteps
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

      const targetDragTilt = motionState.dragging ? clamp(-18 * Math.tanh(motionState.velocityX / 90), -18, 18) : 0
      const targetDragElong = motionState.dragging ? 1 : 0
      const dragAlpha = 1 - Math.exp(-motionStepSec * 16)
      motionDynamics.dragTiltDeg += (targetDragTilt - motionDynamics.dragTiltDeg) * dragAlpha
      motionDynamics.dragElongation += (targetDragElong - motionDynamics.dragElongation) * dragAlpha
      if (!motionState.dragging && Math.abs(motionDynamics.dragTiltDeg) < 0.02) motionDynamics.dragTiltDeg = 0
      if (!motionState.dragging && motionDynamics.dragElongation < 0.002) motionDynamics.dragElongation = 0

      if (activePettingTarget > 0) {
        motionDynamics.pettingLevel += (activePettingTarget - motionDynamics.pettingLevel) * (1 - Math.exp(-motionStepSec * 18))
      } else {
        motionDynamics.pettingLevel *= Math.exp(-motionStepSec * 5)
        if (motionDynamics.pettingLevel < 0.004) motionDynamics.pettingLevel = 0
      }
      const petLevel = clamp(motionDynamics.pettingLevel, 0, 1)

      if (activeDizzyTarget > 0) {
        motionDynamics.dizzyLevel = activeDizzyTarget
      } else {
        motionDynamics.dizzyLevel *= Math.exp(-motionStepSec * 1.1)
        if (motionDynamics.dizzyLevel < 0.004) motionDynamics.dizzyLevel = 0
      }
      const dizzyLevel = clamp(motionDynamics.dizzyLevel, 0, 1)

      const isOverridden = (pid) => {
        if (parameterOverrides.has(pid)) return true
        const idx = paramIndexById.get(pid)
        if (idx == null) return false
        for (const ovId of parameterOverrides.keys()) {
          if (paramIndexById.get(ovId) === idx) return true
        }
        return false
      }
      const getParamVal = (pid) => {
        const idx = paramIndexById.get(pid)
        return idx != null && params?.values ? toFinite(params.values[idx], 0) : 0
      }

      const localMoveVelX = motionState.moving ? motionState.velocityX * facingSign : 0
      if (motionState.moving && Math.abs(localMoveVelX) > 1) {
        if (!isOverridden('ParamBodyAngleX') && !motionDrivenParams.has('ParamBodyAngleX')) {
          setParam('ParamBodyAngleX', clamp(5 * Math.tanh(localMoveVelX / 120), -6, 6), 'Add')
        }
        if (!isOverridden('ParamAngleX') && !motionDrivenParams.has('ParamAngleX')) {
          setParam('ParamAngleX', clamp(4 * Math.tanh(localMoveVelX / 140), -5, 5), 'Add')
        }
      }

      if (Math.abs(motionDynamics.dragTiltDeg) > 0.01 && !isOverridden('ParamBodyAngleZ')) {
        setParam('ParamBodyAngleZ', clamp(motionDynamics.dragTiltDeg * 0.45 * facingSign, -10, 10), 'Add')
      }

      if (petLevel > 0) {
        if (!isOverridden('ParamEyeLSmile')) {
          setParam('ParamEyeLSmile', clamp(Math.max(getParamVal('ParamEyeLSmile'), petLevel * 0.9), 0, 1))
        }
        if (!isOverridden('ParamEyeRSmile')) {
          setParam('ParamEyeRSmile', clamp(Math.max(getParamVal('ParamEyeRSmile'), petLevel * 0.9), 0, 1))
        }
        if (!isOverridden('ParamCheek')) {
          setParam('ParamCheek', clamp(Math.max(getParamVal('ParamCheek'), petLevel * 0.9), 0, 1))
        }
        if (!isOverridden('ParamAngleZ') && !motionDrivenParams.has('ParamAngleZ')) {
          setParam('ParamAngleZ', (Math.sin(tSecNow * 4.5) * 5 + 3.5) * petLevel, 'Add')
        }
        if (!isOverridden('ParamAngleY') && !motionDrivenParams.has('ParamAngleY')) {
          setParam('ParamAngleY', 2.5 * petLevel, 'Add')
        }
        if (!isOverridden('ParamEyeLOpen') && !exprDrivenParams.has('ParamEyeLOpen') && getParamVal('ParamEyeLOpen') > 0.2) {
          setParam('ParamEyeLOpen', Math.min(getParamVal('ParamEyeLOpen'), 1 - petLevel * 0.25))
        }
        if (!isOverridden('ParamEyeROpen') && !exprDrivenParams.has('ParamEyeROpen') && getParamVal('ParamEyeROpen') > 0.2) {
          setParam('ParamEyeROpen', Math.min(getParamVal('ParamEyeROpen'), 1 - petLevel * 0.25))
        }
      }

      if (dizzyLevel > 0) {
        if (!isOverridden('ParamAngleX')) {
          setParam('ParamAngleX', 14 * Math.sin(tSecNow * 7.5) * dizzyLevel, 'Add')
        }
        if (!isOverridden('ParamAngleY')) {
          setParam('ParamAngleY', 10 * Math.cos(tSecNow * 7.5) * dizzyLevel, 'Add')
        }
        if (!isOverridden('ParamAngleZ')) {
          setParam('ParamAngleZ', 9 * Math.sin(tSecNow * 5.2) * dizzyLevel, 'Add')
        }
        if (!isOverridden('ParamEyeBallX')) {
          setParam('ParamEyeBallX', clamp(getParamVal('ParamEyeBallX') + Math.cos(tSecNow * 8.5) * 0.85 * dizzyLevel, -1, 1))
        }
        if (!isOverridden('ParamEyeBallY')) {
          setParam('ParamEyeBallY', clamp(getParamVal('ParamEyeBallY') + Math.sin(tSecNow * 8.5) * 0.85 * dizzyLevel, -1, 1))
        }
      }

      const moodEnergy = clamp(toFinite(motionState.moodEnergy, 0), -1, 1)
      const posMood = moodEnergy > 0 ? moodEnergy : 0
      const negMood = moodEnergy < 0 ? -moodEnergy : 0
      const inwardEdgeSign = motionState.edgeSide === 'left' ? 1 : (motionState.edgeSide === 'right' ? -1 : 0)

      if (motionState.posture === 'sitting') {
        if (!isOverridden('ParamBodyAngleY') && !motionDrivenParams.has('ParamBodyAngleY')) {
          setParam('ParamBodyAngleY', -4, 'Add')
        }
      } else if (motionState.posture === 'sleeping') {
        if (!isOverridden('ParamAngleY') && !motionDrivenParams.has('ParamAngleY')) {
          setParam('ParamAngleY', -10 + 2.5 * Math.sin(tSecNow * 0.95), 'Add')
        }
        if (!isOverridden('ParamBodyAngleY') && !motionDrivenParams.has('ParamBodyAngleY')) {
          const sleepBreathOffset = getParamVal('ParamBreath') - 0.5
          setParam('ParamBodyAngleY', sleepBreathOffset * 2.2, 'Add')
        }
      } else if (motionState.posture === 'peeking') {
        const peekInward = inwardEdgeSign !== 0 ? inwardEdgeSign : facingSign
        const peekDir = peekInward * facingSign
        if (motionState.edgeSide === 'bottom') {
          if (!isOverridden('ParamAngleY') && !motionDrivenParams.has('ParamAngleY')) {
            setParam('ParamAngleY', 6, 'Add')
          }
          if (runtimeOptions.lookAtEnabled && !isOverridden('ParamEyeBallY')) {
            setParam('ParamEyeBallY', clamp(getParamVal('ParamEyeBallY') + 0.2 * (1 - Math.abs(lookAtY)), -1, 1))
          }
        } else {
          if (!isOverridden('ParamAngleZ') && !motionDrivenParams.has('ParamAngleZ')) {
            setParam('ParamAngleZ', peekDir * 8, 'Add')
          }
          if (!isOverridden('ParamBodyAngleZ') && !motionDrivenParams.has('ParamBodyAngleZ')) {
            setParam('ParamBodyAngleZ', peekDir * 5, 'Add')
          }
          if (!isOverridden('ParamAngleX') && !motionDrivenParams.has('ParamAngleX')) {
            setParam('ParamAngleX', peekDir * 7, 'Add')
          }
          if (runtimeOptions.lookAtEnabled && !isOverridden('ParamEyeBallX')) {
            setParam('ParamEyeBallX', clamp(getParamVal('ParamEyeBallX') + peekDir * 0.25 * (1 - Math.abs(lookAtX)), -1, 1))
          }
        }
      } else if (motionState.edgeSide) {
        if (inwardEdgeSign !== 0) {
          const restDir = inwardEdgeSign * facingSign
          if (!isOverridden('ParamAngleX') && !motionDrivenParams.has('ParamAngleX')) {
            setParam('ParamAngleX', restDir * 4, 'Add')
          }
          if (!isOverridden('ParamBodyAngleZ') && !motionDrivenParams.has('ParamBodyAngleZ')) {
            setParam('ParamBodyAngleZ', restDir * 2.5, 'Add')
          }
          if (runtimeOptions.lookAtEnabled && !isOverridden('ParamEyeBallX')) {
            setParam('ParamEyeBallX', clamp(getParamVal('ParamEyeBallX') + restDir * 0.18 * (1 - Math.abs(lookAtX)), -1, 1))
          }
        } else if (motionState.edgeSide === 'bottom') {
          if (!isOverridden('ParamAngleY') && !motionDrivenParams.has('ParamAngleY')) {
            setParam('ParamAngleY', 3, 'Add')
          }
          if (runtimeOptions.lookAtEnabled && !isOverridden('ParamEyeBallY')) {
            setParam('ParamEyeBallY', clamp(getParamVal('ParamEyeBallY') + 0.15 * (1 - Math.abs(lookAtY)), -1, 1))
          }
        }
      }

      if (posMood > 0) {
        if (!isOverridden('ParamMouthForm') && activeMouth === 0) {
          setParam('ParamMouthForm', posMood * 0.28, 'Add')
        }
        if (!isOverridden('ParamCheek')) {
          setParam('ParamCheek', clamp(Math.max(getParamVal('ParamCheek'), posMood * 0.35), 0, 1))
        }
      } else if (negMood > 0) {
        if (!isOverridden('ParamMouthForm') && activeMouth === 0) {
          setParam('ParamMouthForm', -negMood * 0.15, 'Add')
        }
      }

      const smoothstep01 = (v) => {
        const c = clamp(v, 0, 1)
        return c * c * (3 - 2 * c)
      }
      const isIdleMicroLifeActive =
        runtimeOptions.autonomousMicroLife !== false &&
        motionState.posture !== 'sleeping' &&
        isIdleUnsteered &&
        !motionState.dragging &&
        !motionState.moving &&
        !motionState.airborne &&
        activeMouth === 0 &&
        dizzyLevel < 0.05 &&
        elapsedMs > 0
      const idleMoodAmp = 1 - negMood * 0.4
      if (isIdleMicroLifeActive) {
        const tIdleSec = elapsedMs / 1000
        const curiousCycle = Math.floor(tIdleSec / 6.8)
        const curiousDir = curiousCycle % 2 === 0 ? 1 : -1
        const curiousPhase = (((tIdleSec % 6.8) + 6.8) % 6.8) / 6.8
        let curiousEnvelope = 0
        if (curiousPhase >= 0.35 && curiousPhase <= 0.78) {
          const w = (curiousPhase - 0.35) / 0.43
          if (w < 0.25) curiousEnvelope = smoothstep01(w / 0.25)
          else if (w <= 0.65) curiousEnvelope = 1
          else curiousEnvelope = 1 - smoothstep01((w - 0.65) / 0.35)
        }
        const sighPhase = (((tIdleSec % 8.0) + 8.0) % 8.0) / 8.0
        let sighBoost = 0
        if (sighPhase >= 0.65 && sighPhase <= 0.95) {
          const sw = (sighPhase - 0.65) / 0.30
          const sBell = Math.sin(Math.PI * sw)
          sighBoost = 0.35 * sBell * sBell
        }
        if (sighBoost > 0 && !isOverridden('ParamBreath') && !motionDrivenParams.has('ParamBreath') && !exprDrivenParams.has('ParamBreath')) {
          setParam('ParamBreath', clamp(getParamVal('ParamBreath') + sighBoost, 0, 1))
        }
        if (sighBoost > 0 && !isOverridden('ParamBodyAngleY') && !motionDrivenParams.has('ParamBodyAngleY') && !exprDrivenParams.has('ParamBodyAngleY')) {
          setParam('ParamBodyAngleY', sighBoost * 1.8, 'Add')
        }
        if (runtimeOptions.lookAtEnabled) {
          if (!isOverridden('ParamAngleX') && !motionDrivenParams.has('ParamAngleX') && !exprDrivenParams.has('ParamAngleX')) {
            setParam('ParamAngleX', (2.2 * Math.sin(tIdleSec * 0.37) + curiousDir * 1.8 * curiousEnvelope) * idleMoodAmp, 'Add')
          }
          if (!isOverridden('ParamAngleY') && !motionDrivenParams.has('ParamAngleY') && !exprDrivenParams.has('ParamAngleY')) {
            setParam('ParamAngleY', (1.6 * Math.sin(tIdleSec * 0.42) + 1.2 * curiousEnvelope) * idleMoodAmp, 'Add')
          }
        }
        if (!isOverridden('ParamAngleZ') && !motionDrivenParams.has('ParamAngleZ') && !exprDrivenParams.has('ParamAngleZ')) {
          setParam('ParamAngleZ', (3.0 * Math.sin(tIdleSec * 0.55) + 1.2 * Math.sin(tIdleSec * 1.35) + curiousDir * 4.2 * curiousEnvelope) * idleMoodAmp, 'Add')
        }
        if (!isOverridden('ParamBodyAngleX') && !motionDrivenParams.has('ParamBodyAngleX') && !exprDrivenParams.has('ParamBodyAngleX')) {
          setParam('ParamBodyAngleX', 1.2 * Math.sin(tIdleSec * 0.33) * idleMoodAmp, 'Add')
        }
        if (!isOverridden('ParamBodyAngleZ') && !motionDrivenParams.has('ParamBodyAngleZ') && !exprDrivenParams.has('ParamBodyAngleZ')) {
          setParam('ParamBodyAngleZ', (1.5 * Math.sin(tIdleSec * 0.48) + 0.9 * Math.sin(tIdleSec * 0.23)) * idleMoodAmp, 'Add')
        }
        // Cubism 5-channel breath harmonics (non-commensurate periods per Cubism SDK defaults)
        const breathTau = 2 * Math.PI * tIdleSec
        if (!isOverridden('ParamAngleX') && !motionDrivenParams.has('ParamAngleX') && !exprDrivenParams.has('ParamAngleX')) {
          setParam('ParamAngleX', 1.5 * Math.sin(breathTau / 6.5345) * idleMoodAmp, 'Add')
        }
        if (!isOverridden('ParamAngleY') && !motionDrivenParams.has('ParamAngleY') && !exprDrivenParams.has('ParamAngleY')) {
          setParam('ParamAngleY', 0.9 * Math.sin(breathTau / 3.5345) * idleMoodAmp, 'Add')
        }
        if (!isOverridden('ParamAngleZ') && !motionDrivenParams.has('ParamAngleZ') && !exprDrivenParams.has('ParamAngleZ')) {
          setParam('ParamAngleZ', 1.2 * Math.sin(breathTau / 5.5345) * idleMoodAmp, 'Add')
        }
        if (!isOverridden('ParamBodyAngleX') && !motionDrivenParams.has('ParamBodyAngleX') && !exprDrivenParams.has('ParamBodyAngleX')) {
          setParam('ParamBodyAngleX', 0.8 * Math.sin(breathTau / 15.5345) * idleMoodAmp, 'Add')
        }
        if (sighBoost === 0 && !isOverridden('ParamBreath') && !motionDrivenParams.has('ParamBreath') && !exprDrivenParams.has('ParamBreath')) {
          const breathWave = 0.5 + 0.5 * Math.sin(breathTau / 3.2345)
          setParam('ParamBreath', clamp(getParamVal('ParamBreath') * 0.7 + breathWave * 0.3, 0, 1))
        }
      }

      // Apply studio parameter overrides before physics (so physics reacts to manual head/body overrides)
      applyParameterOverrides()

      // Physics evaluation
      if (runtimeOptions.physicsEnabled) {
        const moodMotionGain = posMood > 0 ? (1 + posMood * 0.35) : (1 - negMood * 0.45)
        const localDragVelX = motionState.dragging ? motionState.velocityX * facingSign : 0
        const dragPhysX = motionState.dragging ? -18 * Math.tanh(localDragVelX / 110) * moodMotionGain : 0
        const movePhysX = motionState.moving ? -16 * Math.tanh(localMoveVelX / 140) * moodMotionGain : 0
        const petPhysX = petLevel > 0 ? Math.sin(tSecNow * 8.5) * 4 * petLevel : 0
        const microPhysX = isIdleMicroLifeActive
          ? Math.pow(Math.max(0, Math.sin((elapsedMs / 1000) * 1.15) * Math.sin((elapsedMs / 1000) * 2.9)), 6) * 2.5 * moodMotionGain
          : 0
        const happyMoodPhysX = posMood > 0 && motionState.posture !== 'sleeping' ? posMood * Math.sin(tSecNow * 4.2) * 2.2 : 0
        const dizzyPhysX = dizzyLevel > 0 ? Math.sin(tSecNow * 9.5) * 18 * dizzyLevel : 0
        const dizzyPhysY = dizzyLevel > 0 ? Math.cos(tSecNow * 9.5) * 8 * dizzyLevel : 0
        const airbornePhysY = (motionState.airborne && !motionState.dragging) ? clamp(-motionState.velocityY * 0.05, -12, 12) * moodMotionGain : 0
        const combinedImpX = clamp((impulseX * moodMotionGain) + dragPhysX + movePhysX + petPhysX + microPhysX + happyMoodPhysX + dizzyPhysX, -30, 30)
        const combinedImpY = clamp(
          (impulseY * moodMotionGain) + (stepImpact > 0 ? stepImpact * 16 * moodMotionGain : 0) + (motionState.dragging ? clamp(-motionState.velocityY * 0.06, -12, 12) * moodMotionGain : 0) + airbornePhysY + dizzyPhysY,
          -30,
          30
        )
        const stepTuning = negMood > 0
          ? { ...physicsTuning, dampingScale: clamp(physicsTuning.dampingScale * (1 + negMood * 0.35), 0.25, 3) }
          : physicsTuning
        physicsRuntime?.evaluate(model, paramIndexById, paused ? 0 : dtMs / 1000, combinedImpX, combinedImpY, stepTuning, nowTs)
      }
      impulseX *= 0.72
      impulseY *= 0.72
      if (Math.abs(impulseX) < 0.05) impulseX = 0
      if (Math.abs(impulseY) < 0.05) impulseY = 0

      // Re-apply overrides after physics so explicit inspector overrides on physics output params stay authoritative
      applyParameterOverrides()

      lastModelOpacity = modelOpacity
      model.update?.()
      ensureRenderer()?.render(model, textures, {
        modelOpacity,
        layout: modelLayout,
        motionTransform: getCurrentMotionTransform(),
        camera: snapshotCamera(),
        stageTint: snapshotStageTint(),
        debugOverlay: runtimeOptions.debugOverlay,
        hitAreas,
        physicsVectors: runtimeOptions.physicsEnabled ? (physicsRuntime?.getDebugVectors?.() || []) : []
      })
      return true
    }

    const loop = (nowTs) => {
      if (disposed || !model) return
      const frameTs = typeof nowTs === 'number' && Number.isFinite(nowTs) && nowTs > 1e12 ? nowTs : Date.now()
      renderNow(frameTs)
      rafId = scheduleFrame(loop)
    }

    const load = async (config) => {
      const seq = ++loadSeq
      disposed = false
      releaseModelResources()
      currentConfig = config
      currentAction = config?.defaultAction || 'idle'
      currentExpression = 'normal'
      lookAtX = 0
      lookAtY = 0
      smoothLookAtX = 0
      smoothLookAtY = 0
      smoothHeadLookAtX = 0
      smoothHeadLookAtY = 0
      smoothBodyLookAtX = 0

      let core = getCubismCore()
      const coreUrl = config?.model?.cubismCoreUrl || config?.cubismCoreUrl || ''
      if (!core && coreUrl) {
        try {
          await loadCoreScript(coreUrl, coreLoadTimeoutMs)
          core = getCubismCore()
        } catch (err) {
          onDiagnostic({
            event: 'live2d.cubism.core-load-failed',
            level: 'warn',
            message: String(err?.message || err),
            cubismCoreUrl: coreUrl
          })
        }
      }
      if (seq !== loadSeq || disposed) return { ok: false, cancelled: true }

      coreAvailable = Boolean(core)

      if (!coreAvailable) {
        onDiagnostic({
          event: 'live2d.cubism.core-missing',
          level: 'warn',
          message: 'Live2D Cubism Core (live2dcubismcore.min.js) is not installed; displaying static preview fallback'
        })
        if (config?.model?.previewUrl) {
          try {
            previewImg = await loadImage(config.model.previewUrl)
            drawPreviewFallback()
          } catch (_) {
            previewImg = null
          }
        }
        return { ok: true, mode: 'preview-fallback', coreAvailable: false }
      }

      const hasFullCoreApi = Boolean(core.Moc?.fromArrayBuffer && core.Model?.fromMoc)
      const modelJsonUrl = config?.model?.modelJsonUrl || ''

      if (!hasFullCoreApi || !modelJsonUrl) {
        onDiagnostic({
          event: 'live2d.cubism.core-ready',
          level: 'info',
          message: 'Live2D Cubism Core detected for Track 2 model',
          modelJsonUrl
        })
        if (config?.model?.previewUrl) {
          try {
            previewImg = await loadImage(config.model.previewUrl)
            drawPreviewFallback()
          } catch (_) {
            previewImg = null
          }
        }
        return { ok: true, mode: 'cubism-core', coreAvailable: true }
      }

      try {
        const modelJson = await fetchJson(modelJsonUrl)
        if (seq !== loadSeq || disposed) return { ok: false, cancelled: true }

        const fileRefs = modelJson?.FileReferences || {}
        const baseUrl = config?.model?.baseUrl || modelJsonUrl
        const moc3Url = config?.model?.moc3Url || (fileRefs.Moc ? new URL(fileRefs.Moc, baseUrl).toString() : '')
        if (!moc3Url) throw new Error('Cubism model3.json does not specify FileReferences.Moc')

        const mocBuffer = await fetchArrayBuffer(moc3Url)
        if (seq !== loadSeq || disposed) return { ok: false, cancelled: true }

        moc = core.Moc.fromArrayBuffer(mocBuffer)
        model = core.Model.fromMoc(moc)
        baseModelBottomY = computeModelBottomY(model)

        const ids = model?.parameters?.ids || []
        paramIndexById = buildParameterIndexMap(ids, config?.model?.parameterMap)
        const paramGroups = parseModelParameterGroups(modelJson)
        eyeBlinkParamIds = paramGroups.eyeBlinkIds
        lipSyncParamIds = paramGroups.lipSyncIds
        modelLayout = modelJson?.Layout && typeof modelJson.Layout === 'object' ? modelJson.Layout : null

        if (config?.model?.motionMap && typeof config.model.motionMap === 'object') {
          for (const [alias, target] of Object.entries(config.model.motionMap)) {
            if (typeof alias === 'string' && typeof target === 'string' && alias.trim() && target.trim()) {
              motionAliasMap.set(alias.trim(), target.trim())
              motionAliasMap.set(alias.trim().toLowerCase(), target.trim())
            }
          }
        }

        const texUrls = Array.isArray(config?.model?.textureUrls) && config.model.textureUrls.length
          ? config.model.textureUrls
          : (fileRefs.Textures || []).map((rel) => new URL(rel, baseUrl).toString())
        textures = await Promise.all(texUrls.map((url) => loadImage(url)))
        if (seq !== loadSeq || disposed) {
          releaseModelResources()
          return { ok: false, cancelled: true }
        }

        // Load expressions
        const exprEntries = new Map()
        if (Array.isArray(config?.model?.expressionUrls)) {
          for (const item of config.model.expressionUrls) {
            if (item?.name && typeof item?.fileUrl === 'string' && item.fileUrl) {
              exprEntries.set(item.name, item.fileUrl)
            }
          }
        } else if (config?.model?.expressionUrls && typeof config.model.expressionUrls === 'object') {
          for (const [name, url] of Object.entries(config.model.expressionUrls)) {
            if (typeof url === 'string' && url) exprEntries.set(name, url)
          }
        }
        for (const item of fileRefs.Expressions || []) {
          if (item?.Name && item?.File && !exprEntries.has(item.Name)) {
            exprEntries.set(item.Name, new URL(item.File, baseUrl).toString())
          }
        }
        await Promise.all([...exprEntries.entries()].map(async ([name, url]) => {
          try {
            const expJson = await fetchJson(url)
            expressions.set(name, expJson)
            expressions.set(name.toLowerCase(), expJson)
            if (!canonicalExpressionNames.includes(name)) canonicalExpressionNames.push(name)
          } catch (_) {}
        }))
        if (config?.model?.expressionMap && typeof config.model.expressionMap === 'object') {
          for (const [alias, targetName] of Object.entries(config.model.expressionMap)) {
            const aliasKey = typeof alias === 'string' ? alias.trim() : ''
            const targetKey = typeof targetName === 'string' ? targetName.trim() : ''
            if (!aliasKey || !targetKey) continue
            const expJson = expressions.get(targetKey) || expressions.get(targetKey.toLowerCase())
            if (expJson) {
              if (!expressions.has(aliasKey)) expressions.set(aliasKey, expJson)
              if (!expressions.has(aliasKey.toLowerCase())) expressions.set(aliasKey.toLowerCase(), expJson)
              if (!canonicalExpressionNames.includes(aliasKey)) canonicalExpressionNames.push(aliasKey)
            }
          }
        }

        // Load motions
        const motionEntries = new Map()
        const motionFadeMeta = new Map()
        const motionSoundEntries = new Map()
        const configSoundMap = config?.model?.motionSoundUrls && typeof config.model.motionSoundUrls === 'object'
          ? config.model.motionSoundUrls
          : {}
        const configFadeMap = config?.model?.motionFadeMap && typeof config.model.motionFadeMap === 'object'
          ? config.model.motionFadeMap
          : {}
        if (config?.model?.motionUrls && typeof config.model.motionUrls === 'object') {
          for (const [group, urls] of Object.entries(config.model.motionUrls)) {
            if (Array.isArray(urls)) {
              motionEntries.set(group, urls)
              const cfgFades = Array.isArray(configFadeMap[group]) ? configFadeMap[group] : []
              const cfgSounds = Array.isArray(configSoundMap[group]) ? configSoundMap[group] : []
              motionFadeMeta.set(group, urls.map((_, idx) => ({ ...(cfgFades[idx] || {}) })))
              motionSoundEntries.set(group, urls.map((_, idx) => (typeof cfgSounds[idx] === 'string' ? cfgSounds[idx] : '')))
            }
          }
        }
        if (fileRefs.Motions && typeof fileRefs.Motions === 'object') {
          for (const [group, items] of Object.entries(fileRefs.Motions)) {
            if (!Array.isArray(items)) continue
            const filtered = items.filter((m) => m?.File)
            const cfgFades = Array.isArray(configFadeMap[group]) ? configFadeMap[group] : []
            const cfgSounds = Array.isArray(configSoundMap[group]) ? configSoundMap[group] : []
            if (!motionEntries.has(group)) {
              motionEntries.set(group, filtered.map((m) => new URL(m.File, baseUrl).toString()))
              motionSoundEntries.set(group, filtered.map((m, idx) => {
                if (typeof cfgSounds[idx] === 'string' && cfgSounds[idx]) return cfgSounds[idx]
                return typeof m?.Sound === 'string' && m.Sound.trim() ? new URL(m.Sound.trim(), baseUrl).toString() : ''
              }))
              motionFadeMeta.set(group, filtered.map((m, idx) => {
                const meta = { ...(cfgFades[idx] || {}) }
                const fIn = Number(m?.FadeInTime)
                const fOut = Number(m?.FadeOutTime)
                if (meta.fadeInMs == null && m?.FadeInTime != null && Number.isFinite(fIn) && fIn >= 0) {
                  meta.fadeInMs = Math.round(fIn * 1000)
                }
                if (meta.fadeOutMs == null && m?.FadeOutTime != null && Number.isFinite(fOut) && fOut >= 0) {
                  meta.fadeOutMs = Math.round(fOut * 1000)
                }
                return meta
              }))
            } else {
              // Merge missing FadeInTime/FadeOutTime and Sound from .model3.json into pre-populated motionUrls metadata.
              const existingMeta = motionFadeMeta.get(group) || []
              const existingSounds = motionSoundEntries.get(group) || []
              for (let idx = 0; idx < filtered.length; idx += 1) {
                const m = filtered[idx]
                const meta = { ...(existingMeta[idx] || cfgFades[idx] || {}) }
                const fIn = Number(m?.FadeInTime)
                const fOut = Number(m?.FadeOutTime)
                if (meta.fadeInMs == null && m?.FadeInTime != null && Number.isFinite(fIn) && fIn >= 0) {
                  meta.fadeInMs = Math.round(fIn * 1000)
                }
                if (meta.fadeOutMs == null && m?.FadeOutTime != null && Number.isFinite(fOut) && fOut >= 0) {
                  meta.fadeOutMs = Math.round(fOut * 1000)
                }
                existingMeta[idx] = meta
                if (!existingSounds[idx] && typeof m?.Sound === 'string' && m.Sound.trim()) {
                  existingSounds[idx] = new URL(m.Sound.trim(), baseUrl).toString()
                }
              }
              motionFadeMeta.set(group, existingMeta)
              motionSoundEntries.set(group, existingSounds)
            }
          }
        }
        await Promise.all([...motionEntries.entries()].map(async ([group, urls]) => {
          const loadedList = []
          const loadedMeta = []
          const loadedSounds = []
          const rawMetaList = motionFadeMeta.get(group) || []
          const rawSoundList = motionSoundEntries.get(group) || []
          for (let i = 0; i < urls.length; i += 1) {
            try {
              const json = await fetchJson(urls[i])
              loadedList.push(json)
              loadedMeta.push(rawMetaList[i] || {})
              loadedSounds.push(rawSoundList[i] || '')
            } catch (_) {}
          }
          if (loadedList.length > 0) {
            motions.set(group, loadedList)
            motionMetaByGroup.set(group, loadedMeta)
            if (loadedSounds.some(Boolean)) {
              motionSoundByGroup.set(group, loadedSounds)
            }
          }
        }))

        // Load physics
        const physicsUrl = config?.model?.physicsUrl || (fileRefs.Physics ? new URL(fileRefs.Physics, baseUrl).toString() : '')
        if (physicsUrl) {
          try {
            const physicsJson = await fetchJson(physicsUrl)
            physicsRuntime = createPhysicsRuntime(physicsJson)
          } catch (_) {}
        }

        // Load pose (.pose3.json)
        const poseUrl = config?.model?.poseUrl || (fileRefs.Pose ? new URL(fileRefs.Pose, baseUrl).toString() : '')
        if (poseUrl) {
          try {
            const poseJson = await fetchJson(poseUrl)
            poseRuntime = createPoseRuntime(poseJson, model)
          } catch (_) {}
        }

        // Load optional DisplayInfo (.cdi3.json) cleanly without failing on 404 or invalid JSON
        const displayInfoUrl = config?.model?.displayInfoUrl || (fileRefs.DisplayInfo ? new URL(fileRefs.DisplayInfo, baseUrl).toString() : '')
        if (displayInfoUrl) {
          try {
            const cdiJson = await fetchJson(displayInfoUrl)
            displayInfoLabels = parseDisplayInfoLabels(cdiJson)
          } catch (_) {
            displayInfoLabels = { parameters: {}, parameterGroups: {}, parameterGroupByParamId: {}, parts: {} }
          }
        }

        // Load optional UserData (.userdata3.json) cleanly without failing on 404 or invalid JSON
        const userDataUrl = config?.model?.userDataUrl || (fileRefs.UserData ? new URL(fileRefs.UserData, baseUrl).toString() : '')
        if (userDataUrl) {
          try {
            const udJson = await fetchJson(userDataUrl)
            const entries = Array.isArray(udJson?.UserData) ? udJson.UserData : []
            drawableUserData = entries
              .filter((item) => item && typeof item === 'object' && typeof item.Id === 'string' && item.Id.trim())
              .slice(0, 64)
              .map((item) => ({
                target: typeof item.Target === 'string' ? item.Target.trim() : 'ArtMesh',
                id: item.Id.trim(),
                value: typeof item.Value === 'string' ? item.Value : String(item.Value ?? '')
              }))
          } catch (_) {
            drawableUserData = []
          }
        }

        if (seq !== loadSeq || disposed) {
          releaseModelResources()
          return { ok: false, cancelled: true }
        }

        hitAreas = [
          ...(Array.isArray(modelJson?.HitAreas) ? modelJson.HitAreas : []),
          ...(Array.isArray(config?.model?.hitAreas) ? config.model.hitAreas.map((h) => ({ Id: h.id || h.Id, Name: h.name || h.Name || h.id })) : [])
        ]

        currentMotionGroupKey = resolveMotionGroupKey(currentAction)
        const initialMotionList = currentMotionGroupKey ? motions.get(currentMotionGroupKey) : null
        currentMotionIndex = 0
        if (currentMotionGroupKey && Array.isArray(initialMotionList) && initialMotionList.length > 1) {
          motionCycleCursor.set(currentMotionGroupKey, 1 % initialMotionList.length)
        }

        actionStartedTs = Date.now()
        motionElapsedMs = 0
        motionClockLastTs = actionStartedTs
        lastTickTs = actionStartedTs
        renderNow(actionStartedTs)
        rafId = scheduleFrame(loop)

        onDiagnostic({
          event: 'live2d.cubism.core-ready',
          level: 'info',
          message: 'Live2D Cubism Core model loaded and running',
          modelJsonUrl,
          drawableCount: model?.drawables?.count || 0,
          textureCount: textures.length
        })
        return {
          ok: true,
          mode: 'cubism-core',
          coreAvailable: true,
          drawableCount: model?.drawables?.count || 0,
          renderer: renderer?.kind || 'none'
        }
      } catch (err) {
        releaseModelResources()
        onDiagnostic({
          event: 'live2d.cubism.load-failed',
          level: 'warn',
          message: String(err?.message || err),
          modelJsonUrl
        })
        if (config?.model?.previewUrl) {
          try {
            previewImg = await loadImage(config.model.previewUrl)
            drawPreviewFallback()
          } catch (_) {
            previewImg = null
          }
        }
        return { ok: true, mode: 'preview-fallback', coreAvailable: true, error: String(err?.message || err) }
      }
    }

    const resize = (width, height, dpr = 1) => {
      const safeDpr = clamp(Number(dpr) || 1, 1, 2)
      cssWidth = Math.max(1, Math.round(width))
      cssHeight = Math.max(1, Math.round(height))
      if (canvas) {
        canvas.width = Math.max(1, Math.round(cssWidth * safeDpr))
        canvas.height = Math.max(1, Math.round(cssHeight * safeDpr))
        if (canvas.style) {
          canvas.style.width = `${cssWidth}px`
          canvas.style.height = `${cssHeight}px`
        }
      }
      if (model) renderNow(Date.now())
      else if (previewImg) drawPreviewFallback()
    }

    const resolveHitAreaMotionGroup = (areaId) => {
      const raw = String(areaId || '').trim()
      if (!raw || !motions.size) return ''
      const map = currentConfig?.model?.hitAreaMotionMap
      if (map && typeof map === 'object') {
        const direct = map[raw] || map[raw.toLowerCase()]
        if (direct) {
          const resolved = resolveMotionGroupKey(direct)
          if (resolved) return resolved
        }
        for (const [k, v] of Object.entries(map)) {
          if (k.toLowerCase() === raw.toLowerCase() && v) {
            const resolved = resolveMotionGroupKey(v)
            if (resolved) return resolved
          }
        }
      }
      const lower = raw.toLowerCase()
      const candidates = lower.includes('head') || lower.includes('face')
        ? ['TapHead', 'FlickHead', 'Flick']
        : lower.includes('body') || lower.includes('chest')
          ? ['TapBody', 'Tap']
          : []
      for (const candidate of candidates) {
        const resolved = resolveMotionGroupKey(candidate)
        if (resolved) return resolved
      }
      return ''
    }

    const lookupDrawableUserData = (drawableId) => {
      if (!drawableId || !Array.isArray(drawableUserData) || drawableUserData.length === 0) return ''
      const match = drawableUserData.find((d) => d && d.id === drawableId)
      return match && typeof match.value === 'string' ? match.value : ''
    }

    const hitTest = (clientX, clientY, { notify = true } = {}) => {
      const rect = canvas?.getBoundingClientRect?.() || { left: 0, top: 0, width: cssWidth, height: cssHeight }
      const inside = clientX >= rect.left && clientX <= rect.left + rect.width && clientY >= rect.top && clientY <= rect.top + rect.height
      if (!model || !model.drawables || !model.drawables.count) {
        const areaId = inside ? 'body' : ''
        const matchedMotionGroup = areaId ? resolveHitAreaMotionGroup(areaId) : ''
        const res = {
          hit: inside,
          areaId,
          partId: '',
          ...(matchedMotionGroup ? { matchedMotionGroup } : {})
        }
        if (notify && res.hit) notifyHitArea(res)
        return res
      }
      if (!inside) return { hit: false, areaId: '', partId: '' }

      const nx = (clientX - rect.left) / Math.max(1, rect.width)
      const ny = (clientY - rect.top) / Math.max(1, rect.height)
      const rectAspect = rect.width / Math.max(1, rect.height)
      const stageFrame = resolveModelFrameTransform(model, modelLayout, getCurrentMotionTransform(), cameraState, rectAspect)
      const [mx, my] = inverseStagePoint(nx * stageFrame.cw, ny * stageFrame.ch, stageFrame)

      const drawables = model.drawables
      const drawableIds = drawables.ids || []

      for (const area of hitAreas) {
        const areaDrawableId = area.Id || area.id || ''
        const dIdx = drawableIds.indexOf(areaDrawableId)
        if (dIdx >= 0 && pointHitsDrawable(mx, my, drawables, dIdx)) {
          const areaId = area.Name || area.name || areaDrawableId
          const matchedMotionGroup = resolveHitAreaMotionGroup(areaId) || resolveHitAreaMotionGroup(areaDrawableId)
          const userData = lookupDrawableUserData(areaDrawableId)
          const res = {
            hit: true,
            areaId,
            partId: areaDrawableId,
            ...(matchedMotionGroup ? { matchedMotionGroup } : {}),
            ...(userData ? { userData } : {})
          }
          if (notify) notifyHitArea(res)
          return res
        }
      }

      const order = Array.from({ length: drawables.count }, (_, i) => i)
        .sort((a, b) => (drawables.renderOrders?.[b] ?? b) - (drawables.renderOrders?.[a] ?? a))
      for (const idx of order) {
        const dynFlag = drawables.dynamicFlags ? drawables.dynamicFlags[idx] : 1
        if ((dynFlag & 1) === 0) continue
        if ((drawables.opacities ? drawables.opacities[idx] : 1) * lastModelOpacity <= 0) continue
        if (pointHitsDrawable(mx, my, drawables, idx)) {
          const id = String(drawableIds[idx] || `drawable_${idx}`)
          const lower = id.toLowerCase()
          const areaId = lower.includes('head') || lower.includes('face') ? 'head' : 'body'
          const matchedMotionGroup = resolveHitAreaMotionGroup(areaId)
          const userData = lookupDrawableUserData(id)
          const res = {
            hit: true,
            areaId,
            partId: id,
            ...(matchedMotionGroup ? { matchedMotionGroup } : {}),
            ...(userData ? { userData } : {})
          }
          if (notify) notifyHitArea(res)
          return res
        }
      }

      return { hit: false, areaId: '', partId: '' }
    }

    const setFacing = (dir, opts = {}) => {
      const next = Number(dir) < 0 ? -1 : 1
      targetFacing = next
      if (opts && opts.immediate) {
        facingScale = next
      }
      return true
    }

    const setMotionState = (partial = {}) => {
      if (!partial || typeof partial !== 'object') return false
      if (partial.moving !== undefined) motionState.moving = Boolean(partial.moving)
      if (partial.dragging !== undefined) motionState.dragging = Boolean(partial.dragging)
      if (partial.airborne !== undefined) motionState.airborne = Boolean(partial.airborne)
      if (partial.velocityX !== undefined) {
        const vx = Number(partial.velocityX)
        if (Number.isFinite(vx)) motionState.velocityX = clamp(vx, -3000, 3000)
      }
      if (partial.velocityY !== undefined) {
        const vy = Number(partial.velocityY)
        if (Number.isFinite(vy)) motionState.velocityY = clamp(vy, -3000, 3000)
      }
      if (partial.petting !== undefined) {
        const pet = Number(partial.petting)
        if (Number.isFinite(pet)) {
          motionState.petting = clamp(pet, 0, 1)
          pettingHoldRemainingMs = motionState.petting > 0 ? 600 : 0
        }
      }
      if (partial.dizzy !== undefined) {
        const diz = Number(partial.dizzy)
        if (Number.isFinite(diz)) {
          motionState.dizzy = clamp(diz, 0, 1)
          dizzyHoldRemainingMs = motionState.dizzy > 0 ? 1800 : 0
        }
      }
      if (partial.landingImpact !== undefined) {
        const impact = Number(partial.landingImpact)
        if (Number.isFinite(impact) && impact > 0) {
          const clampedImpact = clamp(impact, 0, 2)
          motionState.landingImpact = clampedImpact
          pendingLandingImpact = Math.max(pendingLandingImpact, clampedImpact)
        } else if (impact === 0) {
          motionState.landingImpact = 0
        }
      }
      if (partial.posture !== undefined) {
        const rawPosture = typeof partial.posture === 'string' ? partial.posture.trim().toLowerCase() : ''
        if (VALID_POSTURES.has(rawPosture)) motionState.posture = rawPosture
      }
      if (partial.edgeSide !== undefined) {
        if (partial.edgeSide === null || partial.edgeSide === '') {
          motionState.edgeSide = ''
        } else if (typeof partial.edgeSide === 'string') {
          const rawEdge = partial.edgeSide.trim().toLowerCase()
          if (VALID_EDGE_SIDES.has(rawEdge)) motionState.edgeSide = rawEdge
        }
      }
      if (partial.moodEnergy !== undefined && isValidFinite(partial.moodEnergy)) {
        motionState.moodEnergy = clamp(Number(partial.moodEnergy), -1, 1)
      }
      return true
    }

    const setOverlayAction = (actionId, {
      weight = 1,
      blendMode = 'override',
      fadeInMs = 140,
      fadeOutMs = 180,
      durationMs = null,
      boneMask = null,
      paramMask = null
    } = {}) => {
      if (!currentConfig || typeof actionId !== 'string') return false
      const id = actionId.trim()
      if (!id) return false
      const rawWeight = weight === undefined || weight === null ? 1 : Number(weight)
      if (!Number.isFinite(rawWeight) || rawWeight <= 0) {
        overlayActions.delete(id)
        return true
      }
      const targetWeight = clamp(rawWeight, 0, 1)
      const resolvedBlendMode = blendMode === 'additive' ? 'additive' : 'override'
      const resolvedFadeIn = isValidFinite(fadeInMs) ? Math.max(0, Number(fadeInMs)) : 140
      const resolvedFadeOut = isValidFinite(fadeOutMs) ? Math.max(0, Number(fadeOutMs)) : 180
      const groupKey = resolveMotionGroupKey(id)
      const groupList = groupKey ? motions.get(groupKey) : null
      const matchedMotion = Array.isArray(groupList) && groupList.length > 0 ? groupList[0] : null
      let resolvedDurationMs = null
      if (isValidFinite(durationMs) && Number(durationMs) > 0) {
        resolvedDurationMs = Number(durationMs)
      } else if (matchedMotion && matchedMotion.Meta?.Loop === false) {
        resolvedDurationMs = Math.max(10, (Number(matchedMotion.Meta?.Duration) || 1) * 1000)
      }
      const resolvedBoneMask = Array.isArray(boneMask) && boneMask.length > 0
        ? boneMask.filter((s) => typeof s === 'string' && s.trim()).map((s) => s.trim())
        : null
      const resolvedParamMask = Array.isArray(paramMask) && paramMask.length > 0
        ? paramMask.filter((s) => typeof s === 'string' && s.trim()).map((s) => s.trim())
        : null
      overlayActions.set(id, {
        actionId: id,
        groupKey,
        targetWeight,
        currentWeight: targetWeight,
        hasEvaluated: false,
        blendMode: resolvedBlendMode,
        fadeInMs: resolvedFadeIn,
        fadeOutMs: resolvedFadeOut,
        resolvedDurationMs,
        boneMask: resolvedBoneMask && resolvedBoneMask.length > 0 ? resolvedBoneMask : null,
        paramMask: resolvedParamMask && resolvedParamMask.length > 0 ? resolvedParamMask : null,
        startedTs: Date.now()
      })
      return true
    }

    const clearOverlayAction = (actionId) => {
      if (actionId === undefined || actionId === null || actionId === '') {
        overlayActions.clear()
        return true
      }
      if (typeof actionId !== 'string') return false
      const id = actionId.trim()
      if (!id) {
        overlayActions.clear()
        return true
      }
      overlayActions.delete(id)
      return true
    }

    const getActiveMotionDurationMs = () => {
      const motionList = resolveMotionForAction(currentMotionGroupKey || currentAction)
      if (!Array.isArray(motionList) || motionList.length === 0) return 0
      const activeIdx = clamp(currentMotionIndex, 0, motionList.length - 1)
      const activeMotion = motionList[activeIdx]
      const durSec = Number(activeMotion?.Meta?.Duration)
      return Number.isFinite(durSec) && durSec > 0 ? Math.round(durSec * 1000) : 0
    }

    const getState = () => ({
      loaded: Boolean(currentConfig),
      modelLoaded: Boolean(model),
      coreAvailable,
      rendererKind: renderer?.kind || 'none',
      currentAction,
      currentMotionPriority,
      motionFinished: currentMotionFinished,
      hasPendingMotion: Boolean(pendingMotion),
      currentExpression,
      overlayExpressions: overlayExpressions.slice(),
      lookAtX,
      lookAtY,
      lipSync,
      facing: targetFacing,
      facingScale,
      expressionIntensity,
      soundVolume,
      timeScale,
      paused,
      motionElapsedMs,
      motionDurationMs: getActiveMotionDurationMs(),
      camera: snapshotCamera(),
      stageTint: snapshotStageTint(),
      motionState: snapshotMotionState(),
      overlayActions: snapshotOverlayActions(),
      physicsTuning: snapshotPhysicsTuning(),
      runtimeOptions: snapshotRuntimeOptions()
    })

    const getInspectorState = () => {
      const motionGroups = {}
      for (const [group, list] of motions.entries()) {
        motionGroups[group] = Array.isArray(list) ? list.length : 0
      }
      const parameters = []
      const p = model?.parameters
      if (p?.ids && Number(p.count) > 0) {
        const limit = Math.min(160, Number(p.count))
        for (let i = 0; i < limit; i += 1) {
          const id = String(p.ids[i] || '')
          if (!id) continue
          const groupId = Object.hasOwn(displayInfoLabels.parameterGroupByParamId, id)
            ? displayInfoLabels.parameterGroupByParamId[id]
            : ''
          const groupLabel = groupId && Object.hasOwn(displayInfoLabels.parameterGroups, groupId)
            ? displayInfoLabels.parameterGroups[groupId]
            : ''
          parameters.push({
            id,
            label: displayInfoLabels.parameters[id] || id,
            ...(groupId ? { groupId } : {}),
            ...(groupLabel ? { groupLabel } : {}),
            min: Number(p.minimumValues?.[i] ?? -1),
            default: Number(p.defaultValues?.[i] ?? 0),
            max: Number(p.maximumValues?.[i] ?? 1),
            value: Number(p.values?.[i] ?? p.defaultValues?.[i] ?? 0)
          })
        }
      }
      const parts = []
      const modelParts = model?.parts
      if (Array.isArray(modelParts?.ids) && modelParts.ids.length > 0) {
        const pLimit = Math.min(64, modelParts.ids.length)
        for (let i = 0; i < pLimit; i += 1) {
          const pid = String(modelParts.ids[i] || '')
          if (!pid) continue
          parts.push({
            id: pid,
            label: displayInfoLabels.parts[pid] || pid,
            opacity: Number(modelParts.opacities?.[i] ?? 1)
          })
        }
      }
      return {
        ...getState(),
        currentMotionIndex,
        parameterOverrides: Object.fromEntries(parameterOverrides.entries()),
        partOpacityOverrides: Object.fromEntries(partOpacityOverrides.entries()),
        poseGroups: poseRuntime?.getGroups ? poseRuntime.getGroups(displayInfoLabels.parts) : [],
        parts,
        runtimeOptions: snapshotRuntimeOptions(),
        motionGroups,
        expressionNames: canonicalExpressionNames.slice(),
        hitAreaIds: hitAreas
          .map((h) => String(h?.Id || h?.id || h?.Name || h?.name || ''))
          .filter(Boolean),
        parameters,
        displayInfoLabels: {
          parameters: { ...displayInfoLabels.parameters },
          parameterGroups: { ...displayInfoLabels.parameterGroups },
          parameterGroupByParamId: { ...displayInfoLabels.parameterGroupByParamId },
          parts: { ...displayInfoLabels.parts }
        },
        drawableUserData: drawableUserData.map((d) => ({ ...d })),
        renderStats: renderer?.getRenderStats ? renderer.getRenderStats() : { maskFboDraws: 0, maskFboSkips: 0, drawableCount: 0, visibleDrawables: 0, maskedDrawables: 0, anisotropy: 1 }
      }
    }

    return {
      load,
      renderNow,
      setAction(actionId, opts = {}) {
        const resolvedPriority = resolveMotionPriority(opts?.priority)
        if (resolvedPriority === MOTION_PRIORITY.FORCE) {
          pendingMotion = null
        } else if (
          currentMotionPriority > MOTION_PRIORITY.NONE &&
          !currentMotionFinished &&
          resolvedPriority < currentMotionPriority
        ) {
          if (opts?.queueIfBusy === true) {
            if (!pendingMotion || resolvedPriority >= pendingMotion.priority) {
              pendingMotion = {
                actionId,
                opts: { ...opts },
                priority: resolvedPriority
              }
            }
          }
          return false
        }
        return applyActionInternal(actionId, opts, resolvedPriority)
      },
      setExpression(expr, opts = {}) {
        if (opts && typeof opts === 'object' && isValidFinite(opts.intensity)) {
          expressionIntensity = clamp(Number(opts.intensity), 0, 1)
        }
        transitionExpression(expr, opts)
      },
      setOverlayExpressions,
      setExpressionIntensity(value) {
        if (!isValidFinite(value)) return expressionIntensity
        expressionIntensity = clamp(Number(value), 0, 1)
        return expressionIntensity
      },
      setCamera,
      resetCamera,
      autoFrameCamera,
      setStageTint,
      resetStageTint,
      setPosePart(partIdOrOpts, maybeGroupId = null) {
        if (!poseRuntime?.setActivePart) return false
        const isObj = Boolean(partIdOrOpts && typeof partIdOrOpts === 'object')
        const rawPartId = isObj ? partIdOrOpts.partId : partIdOrOpts
        const rawGroupId = isObj ? (partIdOrOpts.groupId ?? maybeGroupId) : maybeGroupId
        const partId = typeof rawPartId === 'string' ? rawPartId.trim() : ''
        if (!partId || FORBIDDEN_KEYS.has(partId)) return false
        let groupIndex = null
        if (typeof rawGroupId === 'number' && Number.isInteger(rawGroupId)) {
          groupIndex = rawGroupId
        } else if (typeof rawGroupId === 'string') {
          const match = /^pose-group-(\d+)$/.exec(rawGroupId.trim())
          if (match) groupIndex = Number(match[1])
        }
        return poseRuntime.setActivePart(partId, groupIndex)
      },
      setPartOpacity(partId, opacity) {
        if (typeof partId !== 'string') return false
        const id = partId.trim()
        if (!id || FORBIDDEN_KEYS.has(id) || !isValidFinite(opacity)) return false
        partOpacityOverrides.set(id, clamp(Number(opacity), 0, 1))
        return true
      },
      clearPartOpacityOverrides() {
        partOpacityOverrides.clear()
        return true
      },
      setSoundVolume(value) {
        if (!isValidFinite(value)) return soundVolume
        soundVolume = clamp(Number(value), 0, 1)
        return soundVolume
      },
      setTimeScale(scale) {
        if (!isValidFinite(scale)) return timeScale
        timeScale = clamp(Number(scale), 0.1, 4)
        return timeScale
      },
      setPaused(nextPaused) {
        const next = Boolean(nextPaused)
        if (paused && !next) {
          const now = Date.now()
          motionClockLastTs = now
          lastTickTs = now
        }
        paused = next
        return paused
      },
      seekMotion(timeMs) {
        if (!isValidFinite(timeMs)) return motionElapsedMs
        const motionList = resolveMotionForAction(currentMotionGroupKey || currentAction)
        const activeIdx = Array.isArray(motionList) && motionList.length > 0 ? clamp(currentMotionIndex, 0, motionList.length - 1) : 0
        const activeMotion = Array.isArray(motionList) && motionList.length > 0 ? motionList[activeIdx] : null
        const durMs = Math.max(1, getActiveMotionDurationMs() || 1000)
        const raw = Math.max(0, Number(timeMs))
        const loopMotion = activeMotion ? activeMotion.Meta?.Loop !== false : true
        motionElapsedMs = loopMotion ? (raw % durMs) : clamp(raw, 0, durMs)
        motionClockLastTs = Date.now()
        lastTickTs = motionClockLastTs
        currentMotionFinished = false
        resetUserDataTracking()
        if (model) renderNow(motionClockLastTs)
        return motionElapsedMs
      },
      triggerHitArea(areaId, { notify = true } = {}) {
        if (typeof areaId !== 'string') return { hit: false, areaId: '', partId: '' }
        const target = areaId.trim().toLowerCase()
        if (!target) return { hit: false, areaId: '', partId: '' }
        const matched = hitAreas.find((h) => (
          String(h?.Name || h?.name || '').trim().toLowerCase() === target ||
          String(h?.Id || h?.id || '').trim().toLowerCase() === target
        ))
        if (!matched) return { hit: false, areaId: '', partId: '' }
        const matchedDrawableId = String(matched.Id || matched.id || '')
        const matchedAreaId = String(matched.Name || matched.name || matchedDrawableId)
        const matchedMotionGroup = resolveHitAreaMotionGroup(matchedAreaId) || resolveHitAreaMotionGroup(matchedDrawableId)
        const userData = lookupDrawableUserData(matchedDrawableId)
        const res = {
          hit: true,
          areaId: matchedAreaId,
          partId: matchedDrawableId,
          ...(matchedMotionGroup ? { matchedMotionGroup } : {}),
          ...(userData ? { userData } : {})
        }
        if (notify) notifyHitArea(res)
        return res
      },
      setLookAt(nx, ny) {
        lookAtX = clamp(Number(nx) || 0, -1, 1)
        lookAtY = clamp(Number(ny) || 0, -1, 1)
      },
      setLipSync(level, durationMs = 1800, vowel = 'neutral') {
        visemeTimeline = null
        lipSync = clamp(Number(level) || 0, 0, 1)
        lipVowel = typeof vowel === 'string' && vowel ? vowel : 'neutral'
        lipDecayTs = durationMs > 0 ? Date.now() + durationMs : 0
      },
      playVisemeTimeline(timeline, { baseLevel = 1, startedTs = null } = {}) {
        const rawFrames = Array.isArray(timeline) ? timeline : (Array.isArray(timeline?.frames) ? timeline.frames : [])
        const frames = []
        let maxEndMs = 0
        for (const item of rawFrames) {
          const startMs = Number(item?.startMs)
          const endMs = Number(item?.endMs)
          if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) continue
          const s = Math.max(0, startMs)
          const e = Math.max(s + 1, endMs)
          const level = clamp(Number(item?.level ?? 0), 0, 1)
          const vowel = typeof item?.vowel === 'string' && item.vowel ? item.vowel : 'neutral'
          frames.push({ startMs: s, endMs: e, level, vowel })
          if (e > maxEndMs) maxEndMs = e
        }
        if (!frames.length) {
          visemeTimeline = null
          lipSync = 0
          lipVowel = 'neutral'
          lipDecayTs = 0
          return false
        }
        frames.sort((a, b) => a.startMs - b.startMs)
        visemeTimeline = {
          frames,
          cursor: 0,
          startedTs: startedTs != null && Number.isFinite(Number(startedTs)) ? Number(startedTs) : Date.now(),
          baseLevel: clamp(Number(baseLevel) || 1, 0, 1),
          durationMs: maxEndMs
        }
        lipDecayTs = 0
        return true
      },
      clearVisemeTimeline() {
        visemeTimeline = null
        lipSync = 0
        lipVowel = 'neutral'
        lipDecayTs = 0
        return true
      },
      setPhysicsImpulse(vx, vy) {
        impulseX = clamp(Number(vx) || 0, -30, 30)
        impulseY = clamp(Number(vy) || 0, -30, 30)
      },
      setOverlayAction,
      clearOverlayAction,
      setPhysicsTuning,
      resetPhysicsTuning,
      setFacing,
      setMotionState,
      setParameterOverride(paramId, value) {
        if (typeof paramId !== 'string' || !paramId.trim()) return false
        const num = Number(value)
        if (!Number.isFinite(num)) return false
        parameterOverrides.set(paramId.trim(), num)
        return true
      },
      clearParameterOverride(paramId) {
        if (typeof paramId !== 'string') return false
        return parameterOverrides.delete(paramId.trim())
      },
      clearParameterOverrides() {
        parameterOverrides.clear()
        return true
      },
      setRuntimeOptions(opts = {}) {
        if (opts && typeof opts === 'object') {
          if (opts.autoBlink !== undefined) {
            runtimeOptions.autoBlink = Boolean(opts.autoBlink)
          } else if (opts.eyeBlink !== undefined) {
            runtimeOptions.autoBlink = Boolean(opts.eyeBlink)
          }
          for (const key of ['physicsEnabled', 'lookAtEnabled', 'lipSyncEnabled']) {
            if (opts[key] !== undefined) runtimeOptions[key] = Boolean(opts[key])
          }
          if (opts.autonomousMicroLife !== undefined) {
            runtimeOptions.autonomousMicroLife = Boolean(opts.autonomousMicroLife)
            autonomousMicroLifeExplicit = true
          }
          if (opts.debugOverlay !== undefined) {
            runtimeOptions.debugOverlay = Boolean(opts.debugOverlay)
            debugOverlayExplicit = true
          }
          if (opts.soundEnabled !== undefined) {
            runtimeOptions.soundEnabled = Boolean(opts.soundEnabled)
            soundEnabledExplicit = true
          }
        }
        return snapshotRuntimeOptions()
      },
      hitTest,
      resize,
      getCanvasMetrics() {
        const info = model?.canvasinfo
        if (!info) return null
        const rawW = Number(info.CanvasWidth)
        const rawH = Number(info.CanvasHeight)
        if (!Number.isFinite(rawW) || rawW <= 0 || !Number.isFinite(rawH) || rawH <= 0) return null
        const aspect = rawW / rawH
        const scaleBase = Math.max(rawW, rawH)
        const targetLongSide = 512
        const canvasWidth = scaleBase > 64 ? Math.round(rawW) : Math.max(64, Math.round((rawW / scaleBase) * targetLongSide))
        const canvasHeight = scaleBase > 64 ? Math.round(rawH) : Math.max(64, Math.round((rawH / scaleBase) * targetLongSide))
        return { canvasWidth, canvasHeight, aspect }
      },
      getState,
      getInspectorState,
      dispose() {
        disposed = true
        loadSeq += 1
        releaseModelResources()
        currentConfig = null
        previewImg = null
      }
    }
  }

  return {
    createLive2DCubismStage,
    resetCoreScriptCache: () => coreScriptPromises.clear(),
    MOTION_PRIORITY,
    resolveMotionPriority
  }
})
