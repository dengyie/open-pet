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
        if (c.motion.type === 'jump') {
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
    return { start, stop, isActive: () => Boolean(current), snapshot: () => current ? { actionId: current.action.id, type: current.motion.type } : null }
  }
  return { createActionMotionController, resolveMotion, jumpHeightAt }
})
