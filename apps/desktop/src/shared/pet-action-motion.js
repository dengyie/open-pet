;(function (root, factory) {
  const api = factory()
  if (typeof module === 'object' && module.exports) module.exports = api
  else root.OpenPetActionMotion = api
})(typeof window !== 'undefined' ? window : globalThis, function () {
  const resolveMotion = action => action?.motion || (
    action?.id === 'jumping' ? { type: 'jump', height: 120 } :
      ['running-right', 'running-left'].includes(action?.id) ? { type: 'run', speed: 180 } : null
  )
  const durationOf = action => {
    if (Array.isArray(action?.frameDurations)) return action.frameDurations
    if (!(Number(action?.frameCount) > 0) && Number(action?.durationMs) > 0) {
      return [Math.max(1, Math.round(Number(action.durationMs)))]
    }
    return Array.from({ length: Number(action?.frameCount) > 0 ? action.frameCount : 1 }, () => action?.frameMs || 100)
  }
  const jumpHeightAt = (action, motion, elapsed) => {
    const durations = durationOf(action), total = durations.reduce((a, b) => a + b, 0)
    if (elapsed >= total) return 0
    if (!motion?.trajectory) {
      const progress = Math.min(1, Math.max(0, elapsed / Math.max(1, total)))
      if (progress <= 0.14 || progress >= 0.86) return 0
      const u = (progress - 0.14) / 0.72
      return 4 * u * (1 - u)
    }
    let frame = 0, start = 0
    while (frame < durations.length - 1 && start + durations[frame] <= elapsed) start += durations[frame++]
    const a = motion.trajectory[frame] || 0, b = motion.trajectory[frame + 1] || 0
    return a + (b - a) * Math.min(1, Math.max(0, (elapsed - start) / durations[frame]))
  }
  const horizontalSpeedOf = motion => motion.speed || (motion.type === 'walk' ? 85 : 180)
  const clampNumber = (value, min, max) => Math.max(min, Math.min(max, value))
  const computeThrowGlideStep = ({ vx = 0, vy = 0, dtMs = 33, gravity = 980, drag = 4.2, maxSpeed = 1400 } = {}) => {
    const safeMaxSpeed = Number.isFinite(Number(maxSpeed)) && Number(maxSpeed) > 0 ? Number(maxSpeed) : 1400
    const safeGravity = Number.isFinite(Number(gravity)) ? Number(gravity) : 980
    const safeDrag = Number.isFinite(Number(drag)) && Number(drag) >= 0 ? Number(drag) : 4.2
    const rawDtMs = Number.isFinite(Number(dtMs)) ? Number(dtMs) : 0
    const dtSec = Math.min(0.1, Math.max(0, rawDtMs / 1000))

    let curVx = Number.isFinite(Number(vx)) ? Number(vx) : 0
    let curVy = Number.isFinite(Number(vy)) ? Number(vy) : 0
    const curSpeed = Math.hypot(curVx, curVy)
    if (curSpeed > safeMaxSpeed && curSpeed > 0) {
      const ratio = safeMaxSpeed / curSpeed
      curVx *= ratio
      curVy *= ratio
    }

    const damping = Math.exp(-safeDrag * dtSec)
    let nextVx = curVx * damping
    let nextVy = (curVy + safeGravity * dtSec) * damping
    const nextSpeed = Math.hypot(nextVx, nextVy)
    if (nextSpeed > safeMaxSpeed && nextSpeed > 0) {
      const ratio = safeMaxSpeed / nextSpeed
      nextVx *= ratio
      nextVy *= ratio
    }

    const maxStep = safeMaxSpeed * 0.1
    const dx = clampNumber(((curVx + nextVx) * 0.5) * dtSec, -maxStep, maxStep)
    const dy = clampNumber(((curVy + nextVy) * 0.5) * dtSec, -maxStep, maxStep)
    return { dx, dy, nextVx, nextVy }
  }
  const createActionMotionController = ({ getBounds, moveBy, now = Date.now, schedule = setTimeout, cancel = clearTimeout,
    onTurn = () => {}, onTick = () => {}, onComplete = () => {}, onError = () => {}, runDurationMs = () => 15000 } = {}) => {
    let generation = 0, current = null, timer = null, pending = Promise.resolve()
    const move = delta => {
      const result = pending.then(() => moveBy(delta))
      pending = result.catch(() => null)
      return result
    }
    const emitJumpTick = (c, elapsed, vy) => {
      const progress = Math.min(1, Math.max(0, elapsed / Math.max(1, c.duration)))
      const phase = progress < 0.16 ? 'anticipation' : progress < 0.5 ? 'ascent' : progress < 0.85 ? 'descent' : 'land'
      onTick({
        actionId: c.action.id,
        type: 'jump',
        phase,
        progress,
        direction: c.direction || 1,
        vx: 0,
        vy,
        airborne: elapsed < c.duration,
        landed: false,
        landingImpact: 0
      })
    }
    const stop = async ({ restore = true } = {}) => {
      generation += 1
      if (timer !== null) cancel(timer)
      timer = null
      const stopped = current
      current = null
      const landing = pending.then(async () => {
        if (restore && stopped?.motion.type === 'jump' && Number.isFinite(stopped.originY)) {
          const bounds = await getBounds()
          const y = stopped.originY - bounds.y
          if (y) await moveBy({ x: 0, y, motion: 'jump' })
        }
      })
      pending = landing.catch(() => null)
      await landing
      if (!stopped) return
      if (stopped.motion.type === 'jump') {
        if (restore) {
          onTick({
            actionId: stopped.action.id,
            type: 'jump',
            phase: 'landed',
            progress: 1,
            direction: stopped.direction || 1,
            vx: 0,
            vy: 0,
            airborne: false,
            landed: true,
            landingImpact: 0.75
          })
        }
      } else {
        onTick({
          actionId: stopped.action.id,
          type: stopped.motion.type,
          phase: 'stop',
          progress: 1,
          direction: stopped.direction,
          vx: 0,
          vy: 0,
          airborne: false,
          landed: false,
          landingImpact: 0
        })
      }
    }
    const tick = async token => {
      timer = null
      const c = current
      if (!c || token !== generation) return
      const at = now(), elapsed = at - c.startedAt
      try {
        if (c.motion.type === 'throw') {
          const dtMs = Math.min(100, Math.max(0, at - c.previousAt))
          const step = computeThrowGlideStep({ vx: c.vx, vy: c.vy, dtMs })
          c.vx = step.nextVx
          c.vy = step.nextVy
          if (Math.abs(c.vx) > 1) c.direction = c.vx < 0 ? -1 : 1
          const result = await move({ x: step.dx * c.scale, y: step.dy * c.scale })
          if (token !== generation) return
          const progress = Math.min(1, Math.max(0, elapsed / Math.max(1, c.duration)))
          let bounced = false
          if (result?.hitX) {
            c.vx = -c.vx * 0.5
            c.direction = Math.abs(c.vx) > 0.01 ? (c.vx < 0 ? -1 : 1) : -c.direction
            bounced = true
            onTurn(c.direction)
            onTick({
              actionId: 'throw',
              type: 'throw',
              phase: 'bounce',
              progress,
              direction: c.direction,
              vx: c.vx,
              vy: c.vy,
              airborne: true,
              landed: false,
              landingImpact: 0.4
            })
          }
          if (result?.hitY && c.vy > 0) {
            c.vy = 0
          }
          if (!bounced) {
            onTick({
              actionId: 'throw',
              type: 'throw',
              phase: 'glide',
              progress,
              direction: c.direction,
              vx: c.vx,
              vy: c.vy,
              airborne: true,
              landed: false,
              landingImpact: 0
            })
          }
          c.previousAt = at
          const speed = Math.hypot(c.vx, c.vy)
          if ((speed < 45 && elapsed >= 120) || elapsed >= c.duration) {
            generation += 1
            if (timer !== null) cancel(timer)
            timer = null
            current = null
            const landingImpact = Math.min(1, Math.max(0.25, 0.35 + c.initialSpeed / 1400))
            onTick({
              actionId: 'throw',
              type: 'throw',
              phase: 'landed',
              progress: 1,
              direction: c.direction,
              vx: 0,
              vy: 0,
              airborne: false,
              landed: true,
              landingImpact
            })
            onComplete('throw')
            return
          }
          timer = schedule(() => tick(token), 33)
          return
        } else if (c.motion.type === 'jump') {
          const targetY = c.originY - (c.motion.height || 120) * c.scale * jumpHeightAt(c.action, c.motion, elapsed)
          const dy = targetY - c.y
          const dtMs = Math.max(1, at - c.previousAt)
          const vy = (dy * 1000) / dtMs
          const result = await move({ x: 0, y: dy, motion: 'jump' })
          if (token !== generation) return
          c.y = Number.isFinite(result?.y) ? result.y : targetY
          emitJumpTick(c, elapsed, vy)
        } else {
          const direction = c.direction
          const dt = Math.min(100, Math.max(0, at - c.previousAt))
          const speed = horizontalSpeedOf(c.motion)
          const rawAccelMs = (c.motion.accelMs === null || c.motion.accelMs === undefined || typeof c.motion.accelMs === 'boolean' || c.motion.accelMs === '')
            ? 0
            : Number(c.motion.accelMs)
          const accelMs = Number.isFinite(rawAccelMs) && rawAccelMs > 0 ? rawAccelMs : 0
          const ramp = accelMs > 0 ? Math.min(1, Math.max(0.25, elapsed / accelMs)) : 1
          const effectiveSpeed = accelMs > 0 ? speed * ramp : speed
          const result = await move({ x: direction * effectiveSpeed * c.scale * dt / 1000, y: 0 })
          if (token !== generation) return
          if (result?.hitX) {
            c.direction = -direction
            onTurn(c.direction)
          }
          onTick({
            actionId: c.action.id,
            type: c.motion.type,
            phase: 'move',
            progress: Math.min(1, Math.max(0, elapsed / Math.max(1, c.duration))),
            direction: c.direction,
            vx: c.direction * effectiveSpeed * c.scale,
            vy: 0,
            airborne: false,
            landed: false,
            landingImpact: 0
          })
        }
        if (token !== generation) return
        c.previousAt = at
        if (elapsed >= c.duration) {
          await stop()
          onComplete(c.action.id)
          return
        }
        timer = schedule(() => tick(token), 33)
      } catch (error) {
        if (token === generation) {
          await stop().catch(() => {})
          onError(error)
        }
      }
    }
    const start = async (action, scale = 1) => {
      const stopping = stop(), token = generation
      await stopping
      if (token !== generation) return
      const motion = resolveMotion(action)
      if (!motion || motion.type === 'none') return
      const c = { action, motion, scale, startedAt: now(), previousAt: now(),
        direction: action.id === 'running-left' ? -1 : (motion.direction || 1),
        duration: motion.type === 'jump' ? durationOf(action).reduce((a, b) => a + b, 0) : runDurationMs() }
      if (motion.type === 'jump') {
        const bounds = await getBounds()
        if (token !== generation) return
        c.originY = bounds.y
        c.y = bounds.y
      }
      current = c
      if (motion.type === 'jump') emitJumpTick(c, 0, 0)
      timer = schedule(() => tick(token), 33)
    }
    const startThrowGlide = async ({ vx = 0, vy = 0, scale = 1, maxDurationMs = 650 } = {}) => {
      const stopping = stop({ restore: false }), token = generation
      await stopping
      if (token !== generation) return
      const safeScale = Number.isFinite(Number(scale)) && Number(scale) > 0 ? Number(scale) : 1
      const safeMaxDuration = Number.isFinite(Number(maxDurationMs)) && Number(maxDurationMs) > 0
        ? Math.min(5000, Number(maxDurationMs))
        : 650
      const clamped = computeThrowGlideStep({ vx, vy, dtMs: 0 })
      const startAt = now()
      const c = {
        action: { id: 'throw' },
        motion: { type: 'throw' },
        scale: safeScale,
        startedAt: startAt,
        previousAt: startAt,
        direction: clamped.nextVx < 0 ? -1 : 1,
        vx: clamped.nextVx,
        vy: clamped.nextVy,
        initialSpeed: Math.hypot(clamped.nextVx, clamped.nextVy),
        duration: safeMaxDuration
      }
      current = c
      onTick({
        actionId: 'throw',
        type: 'throw',
        phase: 'glide',
        progress: 0,
        direction: c.direction,
        vx: c.vx,
        vy: c.vy,
        airborne: true,
        landed: false,
        landingImpact: 0
      })
      timer = schedule(() => tick(token), 33)
    }
    return { start, startThrowGlide, stop, isActive: () => Boolean(current), snapshot: () => current ? { actionId: current.action.id, type: current.motion.type } : null }
  }
  return { createActionMotionController, resolveMotion, jumpHeightAt, computeThrowGlideStep }
})
