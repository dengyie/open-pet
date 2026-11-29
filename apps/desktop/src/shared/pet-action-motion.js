;(function (root, factory) {
  const api = factory()
  if (typeof module === 'object' && module.exports) module.exports = api
  else root.OpenPetActionMotion = api
})(typeof window !== 'undefined' ? window : globalThis, function () {
  const resolveMotion = action => action?.motion || (
    action?.id === 'jumping' ? { type: 'jump', height: 120 } :
      ['running-right', 'running-left'].includes(action?.id) ? { type: 'run', speed: 180 } : null
  )
  const durationOf = action => (action.frameDurations || Array.from({ length: action.frameCount || 1 }, () => action.frameMs || 100))
  const jumpHeightAt = (action, motion, elapsed) => {
    const durations = durationOf(action), total = durations.reduce((a, b) => a + b, 0)
    if (elapsed >= total) return 0
    if (!motion.trajectory) return Math.sin(Math.PI * Math.max(0, elapsed) / total)
    let frame = 0, start = 0
    while (frame < durations.length - 1 && start + durations[frame] <= elapsed) start += durations[frame++]
    const a = motion.trajectory[frame] || 0, b = motion.trajectory[frame + 1] || 0
    return a + (b - a) * Math.min(1, Math.max(0, (elapsed - start) / durations[frame]))
  }
  const createActionMotionController = ({ getBounds, moveBy, now = Date.now, schedule = setTimeout, cancel = clearTimeout,
    onTurn = () => {}, onComplete = () => {}, onError = () => {}, runDurationMs = () => 15000 } = {}) => {
    let generation = 0, current = null, timer = null, pending = Promise.resolve()
    const move = delta => {
      const result = pending.then(() => moveBy(delta))
      pending = result.catch(() => null)
      return result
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
    }
    const tick = async token => {
      timer = null
      const c = current
      if (!c || token !== generation) return
      const at = now(), elapsed = at - c.startedAt
      try {
        if (c.motion.type === 'jump') {
          const targetY = c.originY - (c.motion.height || 120) * c.scale * jumpHeightAt(c.action, c.motion, elapsed)
          const result = await move({ x: 0, y: targetY - c.y, motion: 'jump' })
          c.y = Number.isFinite(result?.y) ? result.y : targetY
        } else {
          const direction = c.direction
          const dt = Math.min(100, Math.max(0, at - c.previousAt))
          const result = await move({ x: direction * (c.motion.speed || 180) * c.scale * dt / 1000, y: 0 })
          if (result?.hitX && token === generation) {
            c.direction = -direction
            onTurn(c.direction)
          }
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
      timer = schedule(() => tick(token), 33)
    }
    return { start, stop, isActive: () => Boolean(current), snapshot: () => current ? { actionId: current.action.id, type: current.motion.type } : null }
  }
  return { createActionMotionController, resolveMotion, jumpHeightAt }
})
