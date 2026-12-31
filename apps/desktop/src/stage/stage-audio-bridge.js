(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory()
  } else {
    root.OpenPetStageAudioBridge = factory()
  }
})(typeof globalThis !== 'undefined' ? globalThis : window, function () {
  const clamp = (value, min, max) => (value < min ? min : value > max ? max : value)

  const normalizeFftSize = (raw) => {
    const n = Number(raw)
    if (!Number.isFinite(n) || n < 32) return 256
    const clamped = clamp(Math.floor(n), 32, 2048)
    let pow = 32
    while (pow * 2 <= clamped) pow *= 2
    return pow
  }

  const hasParentTraversal = (value) => {
    if (typeof value !== 'string') return true
    if (value.includes('\0')) return true
    let decoded = value
    try {
      decoded = decodeURIComponent(value)
    } catch (_) {
      return true
    }
    if (decoded.includes('\0')) return true
    const checkSegments = (str) => str.split(/[\\/]+/).includes('..')
    return checkSegments(value) || checkSegments(decoded)
  }

  const isSafeAudioUrl = (rawUrl) => {
    if (typeof rawUrl !== 'string') return false
    const trimmed = rawUrl.trim()
    if (!trimmed || trimmed.includes('\0')) return false
    if (!/^file:\/\//i.test(trimmed)) return false
    if (hasParentTraversal(trimmed)) return false
    try {
      const parsed = new URL(trimmed)
      if (parsed.protocol.toLowerCase() !== 'file:') return false
      if (hasParentTraversal(parsed.pathname)) return false
      return true
    } catch (_) {
      return false
    }
  }

  const defaultFetchArrayBuffer = async (url) => {
    const res = await fetch(url)
    if (!res.ok) throw new Error(`Audio fetch failed (${res.status})`)
    return res.arrayBuffer()
  }

  const resolveDefaultAnalyzerFactory = () => {
    const globalHelper = typeof window !== 'undefined' ? window.OpenPetLive2dSpeechVisemes : null
    if (typeof globalHelper?.createAudioLipSyncAnalyzer === 'function') {
      return globalHelper.createAudioLipSyncAnalyzer
    }
    if (typeof require === 'function') {
      try {
        const mod = require('../shared/live2d-speech-visemes.js')
        if (typeof mod?.createAudioLipSyncAnalyzer === 'function') {
          return mod.createAudioLipSyncAnalyzer
        }
      } catch (_) {}
    }
    return null
  }

  const createFallbackAnalyzer = () => ({
    analyze({ audioBins }) {
      if (!audioBins || !audioBins.length) {
        return { level: 0, vowel: 'neutral', rawRms: 0 }
      }
      let sumSq = 0
      for (let i = 0; i < audioBins.length; i += 1) {
        const v = Number(audioBins[i]) || 0
        const norm = v > 1.5 ? v / 255 : Math.max(0, v)
        sumSq += norm * norm
      }
      const rawRms = Math.sqrt(sumSq / audioBins.length)
      const level = rawRms <= 0.02 ? 0 : clamp((rawRms - 0.02) * 2.6, 0, 1)
      return { level, vowel: level > 0.01 ? 'a' : 'neutral', rawRms }
    },
    reset() {}
  })

  const defaultScheduleFrame = (cb) => (
    typeof requestAnimationFrame === 'function'
      ? requestAnimationFrame(cb)
      : setTimeout(() => cb(Date.now()), 16)
  )

  const defaultCancelScheduledFrame = (id) => (
    typeof cancelAnimationFrame === 'function'
      ? cancelAnimationFrame(id)
      : clearTimeout(id)
  )

  const createStageAudioBridge = ({
    AudioContextCtor = (typeof window !== 'undefined' ? (window.AudioContext || window.webkitAudioContext) : null),
    fetchArrayBuffer = defaultFetchArrayBuffer,
    createAnalyzer = null,
    scheduleFrame = defaultScheduleFrame,
    cancelScheduledFrame = defaultCancelScheduledFrame,
    onLipSync = () => {},
    onStateChange = () => {},
    onDiagnostic = () => {},
    fftSize = 256,
    volume = 0.85,
    muted = false
  } = {}) => {
    const safeFftSize = normalizeFftSize(fftSize)
    const freqBins = new Uint8Array(Math.max(16, Math.floor(safeFftSize / 2)))
    const analyzerFactory = typeof createAnalyzer === 'function'
      ? createAnalyzer
      : (resolveDefaultAnalyzerFactory() || createFallbackAnalyzer)
    const analyzer = analyzerFactory({ sampleRate: 48000 })

    let audioCtx = null
    let analyserNode = null
    let gainNode = null
    let activeSource = null
    let activeStreamSource = null
    let rafId = 0
    let lastSampleTs = 0
    let playSeq = 0
    let playing = false
    let sourceKind = 'none'
    let disposed = false
    let currentVolume = Number.isFinite(Number(volume)) ? clamp(Number(volume), 0, 1) : 0.85
    let isMuted = Boolean(muted)
    let lipWasActive = false

    const safeDiag = (payload) => {
      try {
        onDiagnostic(payload)
      } catch (_) {}
    }

    const emitState = () => {
      try {
        onStateChange(getState())
      } catch (_) {}
    }

    const emitLipSyncZeroIfActive = () => {
      if (!lipWasActive) return
      lipWasActive = false
      try {
        onLipSync({ level: 0, vowel: 'neutral', rawRms: 0, durationMs: 0 })
      } catch (_) {}
    }

    const cancelLoop = () => {
      if (rafId) {
        try {
          cancelScheduledFrame(rafId)
        } catch (_) {}
        rafId = 0
      }
      lastSampleTs = 0
    }

    const applyGain = () => {
      if (!gainNode?.gain) return
      const nextGain = isMuted ? 0 : currentVolume
      gainNode.gain.value = nextGain
    }

    const ensureContext = () => {
      if (disposed) return null
      if (audioCtx) {
        if (audioCtx.state === 'suspended' && typeof audioCtx.resume === 'function') {
          try {
            const p = audioCtx.resume()
            if (p && typeof p.catch === 'function') {
              p.catch((err) => {
                safeDiag({
                  event: 'stage.audio.resume-blocked',
                  level: 'debug',
                  message: String(err?.message || err)
                })
              })
            }
          } catch (err) {
            safeDiag({
              event: 'stage.audio.resume-blocked',
              level: 'debug',
              message: String(err?.message || err)
            })
          }
        }
        return audioCtx
      }
      if (typeof AudioContextCtor !== 'function') {
        safeDiag({
          event: 'stage.audio.context-unavailable',
          level: 'debug',
          message: 'AudioContext constructor unavailable'
        })
        return null
      }
      try {
        const ctx = new AudioContextCtor()
        const analyser = typeof ctx.createAnalyser === 'function' ? ctx.createAnalyser() : null
        const gain = typeof ctx.createGain === 'function' ? ctx.createGain() : null
        if (analyser) {
          analyser.fftSize = safeFftSize
          analyser.smoothingTimeConstant = 0.65
        }
        if (gain && ctx.destination) {
          gain.gain.value = isMuted ? 0 : currentVolume
          gain.connect?.(ctx.destination)
        }
        audioCtx = ctx
        analyserNode = analyser
        gainNode = gain
        if (ctx.state === 'suspended' && typeof ctx.resume === 'function') {
          const p = ctx.resume()
          if (p && typeof p.catch === 'function') {
            p.catch((err) => {
              safeDiag({
                event: 'stage.audio.autoplay-blocked',
                level: 'debug',
                message: String(err?.message || err)
              })
            })
          }
        }
        return audioCtx
      } catch (err) {
        safeDiag({
          event: 'stage.audio.context-init-failed',
          level: 'warn',
          message: String(err?.message || err)
        })
        return null
      }
    }

    const teardownActiveNodes = () => {
      cancelLoop()
      if (activeSource) {
        const src = activeSource
        activeSource = null
        try { src.onended = null } catch (_) {}
        try { src.stop?.() } catch (_) {}
        try { src.disconnect?.() } catch (_) {}
      }
      if (activeStreamSource) {
        const streamSrc = activeStreamSource
        activeStreamSource = null
        try { streamSrc.disconnect?.() } catch (_) {}
      }
      analyzer?.reset?.()
      emitLipSyncZeroIfActive()
      playing = false
      sourceKind = 'none'
    }

    const sampleTick = (seq, nowTs) => {
      if (disposed || seq !== playSeq || !playing || !analyserNode) {
        rafId = 0
        return
      }
      const ts = typeof nowTs === 'number' && Number.isFinite(nowTs) ? nowTs : Date.now()
      const dtMs = lastSampleTs > 0 ? Math.min(200, Math.max(1, ts - lastSampleTs)) : 16.67
      lastSampleTs = ts
      try {
        analyserNode.getByteFrequencyData?.(freqBins)
        const analyzed = analyzer.analyze({
          audioBins: freqBins,
          sampleRate: audioCtx?.sampleRate || 48000,
          fftSize: safeFftSize,
          dtMs
        })
        if (analyzed.level > 0.005 || lipWasActive) {
          lipWasActive = analyzed.level > 0.005
          onLipSync({
            level: analyzed.level,
            vowel: analyzed.vowel,
            rawRms: analyzed.rawRms,
            durationMs: 120
          })
        }
      } catch (err) {
        safeDiag({
          event: 'stage.audio.sample-failed',
          level: 'debug',
          message: String(err?.message || err)
        })
      }
      if (!disposed && seq === playSeq && playing) {
        rafId = scheduleFrame((nextTs) => sampleTick(seq, nextTs))
      }
    }

    const startSampling = (seq) => {
      cancelLoop()
      if (!analyserNode || disposed || seq !== playSeq) return
      lastSampleTs = 0
      rafId = scheduleFrame((ts) => sampleTick(seq, ts))
    }

    const decodeBuffer = (ctx, arrayBuffer) => new Promise((resolve, reject) => {
      let settled = false
      const done = (fn, val) => {
        if (settled) return
        settled = true
        fn(val)
      }
      try {
        const ret = ctx.decodeAudioData(
          arrayBuffer,
          (decoded) => done(resolve, decoded),
          (err) => done(reject, err)
        )
        if (ret && typeof ret.then === 'function') {
          ret.then((decoded) => done(resolve, decoded), (err) => done(reject, err))
        }
      } catch (err) {
        done(reject, err)
      }
    })

    const startDecodedBuffer = (ctx, buffer, seq, kind = 'buffer') => {
      if (disposed || seq !== playSeq) return { ok: false, cancelled: true }
      const src = ctx.createBufferSource()
      src.buffer = buffer
      if (gainNode) {
        src.connect?.(gainNode)
      } else if (ctx.destination) {
        src.connect?.(ctx.destination)
      }
      if (analyserNode) {
        src.connect?.(analyserNode)
      }
      activeSource = src
      playing = true
      sourceKind = kind
      src.onended = () => {
        if (seq !== playSeq) return
        activeSource = null
        cancelLoop()
        analyzer?.reset?.()
        emitLipSyncZeroIfActive()
        playing = false
        sourceKind = 'none'
        try { src.disconnect?.() } catch (_) {}
        emitState()
      }
      try {
        src.start?.(0)
      } catch (err) {
        teardownActiveNodes()
        safeDiag({
          event: 'stage.audio.start-failed',
          level: 'warn',
          message: String(err?.message || err)
        })
        emitState()
        return { ok: false, reason: 'start-failed' }
      }
      startSampling(seq)
      emitState()
      return { ok: true, kind }
    }

    const playAudioBuffer = async (arrayBuffer, { kind = 'buffer' } = {}) => {
      if (disposed) return { ok: false, reason: 'disposed' }
      if (isMuted) return { ok: false, skipped: 'muted' }
      if (!arrayBuffer || typeof arrayBuffer.byteLength !== 'number' || arrayBuffer.byteLength === 0) {
        return { ok: false, reason: 'empty-buffer' }
      }
      const seq = ++playSeq
      teardownActiveNodes()
      const ctx = ensureContext()
      if (!ctx || typeof ctx.decodeAudioData !== 'function' || typeof ctx.createBufferSource !== 'function') {
        emitState()
        return { ok: false, reason: 'context-unavailable' }
      }
      try {
        const buffer = await decodeBuffer(ctx, arrayBuffer)
        if (disposed || seq !== playSeq) return { ok: false, cancelled: true }
        return startDecodedBuffer(ctx, buffer, seq, kind)
      } catch (err) {
        if (seq === playSeq) {
          safeDiag({
            event: 'stage.audio.decode-failed',
            level: 'warn',
            message: String(err?.message || err)
          })
          emitState()
        }
        return { ok: false, reason: 'decode-failed' }
      }
    }

    const playMotionSound = async (soundUrl) => {
      if (disposed) return { ok: false, reason: 'disposed' }
      if (!isSafeAudioUrl(soundUrl)) {
        safeDiag({
          event: 'stage.audio.unsafe-url',
          level: 'warn',
          message: 'Rejected non-file or unsafe audio URL'
        })
        return { ok: false, reason: 'unsafe-url' }
      }
      if (isMuted) return { ok: false, skipped: 'muted' }
      const seq = ++playSeq
      teardownActiveNodes()
      let arrayBuffer = null
      try {
        arrayBuffer = await fetchArrayBuffer(soundUrl)
      } catch (err) {
        if (seq === playSeq) {
          safeDiag({
            event: 'stage.audio.fetch-failed',
            level: 'warn',
            message: String(err?.message || err)
          })
          emitState()
        }
        return { ok: false, reason: 'fetch-failed' }
      }
      if (disposed || seq !== playSeq) return { ok: false, cancelled: true }
      const ctx = ensureContext()
      if (!ctx || typeof ctx.decodeAudioData !== 'function' || typeof ctx.createBufferSource !== 'function') {
        emitState()
        return { ok: false, reason: 'context-unavailable' }
      }
      try {
        const buffer = await decodeBuffer(ctx, arrayBuffer)
        if (disposed || seq !== playSeq) return { ok: false, cancelled: true }
        return startDecodedBuffer(ctx, buffer, seq, 'motion-sound')
      } catch (err) {
        if (seq === playSeq) {
          safeDiag({
            event: 'stage.audio.decode-failed',
            level: 'warn',
            message: String(err?.message || err)
          })
          emitState()
        }
        return { ok: false, reason: 'decode-failed' }
      }
    }

    const attachMediaStream = (stream) => {
      if (disposed) return { ok: false, reason: 'disposed' }
      if (!stream) return { ok: false, reason: 'missing-stream' }
      const seq = ++playSeq
      teardownActiveNodes()
      const ctx = ensureContext()
      if (!ctx || typeof ctx.createMediaStreamSource !== 'function' || !analyserNode) {
        emitState()
        return { ok: false, reason: 'stream-unavailable' }
      }
      try {
        // Connect strictly to analyserNode (never gainNode/destination) to avoid acoustic feedback.
        const streamSrc = ctx.createMediaStreamSource(stream)
        streamSrc.connect?.(analyserNode)
        activeStreamSource = streamSrc
        playing = true
        sourceKind = 'media-stream'
        startSampling(seq)
        emitState()
        return { ok: true, kind: 'media-stream' }
      } catch (err) {
        safeDiag({
          event: 'stage.audio.stream-failed',
          level: 'warn',
          message: String(err?.message || err)
        })
        emitState()
        return { ok: false, reason: 'stream-failed' }
      }
    }

    const setMuted = (nextMuted) => {
      isMuted = Boolean(nextMuted)
      applyGain()
      emitState()
      return isMuted
    }

    const setVolume = (nextVolume) => {
      if (Number.isFinite(Number(nextVolume))) {
        currentVolume = clamp(Number(nextVolume), 0, 1)
        applyGain()
        emitState()
      }
      return currentVolume
    }

    const stop = () => {
      playSeq += 1
      teardownActiveNodes()
      emitState()
      return true
    }

    const getState = () => ({
      playing,
      sourceKind,
      muted: isMuted,
      volume: currentVolume,
      fftSize: safeFftSize,
      disposed
    })

    const dispose = () => {
      if (disposed) return
      disposed = true
      playSeq += 1
      teardownActiveNodes()
      try { analyserNode?.disconnect?.() } catch (_) {}
      try { gainNode?.disconnect?.() } catch (_) {}
      const ctx = audioCtx
      audioCtx = null
      analyserNode = null
      gainNode = null
      if (ctx && typeof ctx.close === 'function') {
        try {
          const p = ctx.close()
          if (p && typeof p.catch === 'function') p.catch(() => {})
        } catch (_) {}
      }
      emitState()
    }

    return {
      playMotionSound,
      playAudioBuffer,
      attachMediaStream,
      setMuted,
      setVolume,
      stop,
      getState,
      dispose
    }
  }

  return {
    createStageAudioBridge,
    isSafeAudioUrl
  }
})
