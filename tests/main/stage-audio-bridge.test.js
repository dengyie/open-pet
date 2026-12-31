'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const { createStageAudioBridge, isSafeAudioUrl } = require('../../apps/desktop/src/stage/stage-audio-bridge')

const createFakeAudioEnv = () => {
  const events = []
  let activeBins = new Uint8Array(128)
  let nextSource = null
  let ctxCount = 0
  let closedCount = 0
  let streamConnectedToDestination = false
  let streamConnectedToGain = false
  let streamConnectedToAnalyser = false

  class FakeAudioContext {
    constructor() {
      ctxCount += 1
      this.sampleRate = 48000
      this.state = 'running'
      this.destination = { kind: 'destination' }
      this.gainNode = {
        kind: 'gain',
        gain: { value: 1 },
        connectedTo: [],
        connect(target) { this.connectedTo.push(target); events.push(['gain.connect', target.kind]) },
        disconnect() { events.push(['gain.disconnect']) }
      }
      this.analyserNode = {
        kind: 'analyser',
        fftSize: 256,
        smoothingTimeConstant: 0.5,
        lastBinsRef: null,
        seenBinsRefs: [],
        getByteFrequencyData: (arr) => {
          this.analyserNode.lastBinsRef = arr
          this.analyserNode.seenBinsRefs.push(arr)
          arr.set(activeBins.subarray(0, arr.length))
        },
        connect(target) { events.push(['analyser.connect', target.kind]) },
        disconnect() { events.push(['analyser.disconnect']) }
      }
      this.lastCtx = this
      env.ctx = this
    }
    createGain() { return this.gainNode }
    createAnalyser() { return this.analyserNode }
    async decodeAudioData(buf) {
      if (buf && buf.byteLength === 1) throw new Error('corrupt audio')
      return { duration: 1, length: 48000 }
    }
    createBufferSource() {
      const src = {
        buffer: null,
        onended: null,
        connectedTo: [],
        stopped: false,
        connect(target) { this.connectedTo.push(target); events.push(['source.connect', target.kind]) },
        start() { events.push(['source.start']) },
        stop() { this.stopped = true; events.push(['source.stop']) },
        disconnect() { events.push(['source.disconnect']) }
      }
      nextSource = src
      return src
    }
    createMediaStreamSource(_stream) {
      return {
        connect(target) {
          if (target?.kind === 'destination') streamConnectedToDestination = true
          if (target?.kind === 'gain') streamConnectedToGain = true
          if (target?.kind === 'analyser') streamConnectedToAnalyser = true
          events.push(['stream.connect', target?.kind])
        },
        disconnect() { events.push(['stream.disconnect']) }
      }
    }
    async resume() { this.state = 'running' }
    async close() { closedCount += 1; this.state = 'closed' }
  }

  const frames = []
  let nextFrameId = 1
  const scheduleFrame = (cb) => {
    const id = nextFrameId++
    frames.push({ id, cb, cancelled: false })
    return id
  }
  const cancelScheduledFrame = (id) => {
    const hit = frames.find((f) => f.id === id)
    if (hit) hit.cancelled = true
  }
  const flushFrame = (ts) => {
    const pending = frames.filter((f) => !f.cancelled)
    frames.length = 0
    for (const f of pending) f.cb(ts)
  }

  const env = {
    FakeAudioContext,
    scheduleFrame,
    cancelScheduledFrame,
    flushFrame,
    events,
    ctx: null,
    setBins: (fn) => {
      const next = new Uint8Array(128)
      fn(next)
      activeBins = next
    },
    getSource: () => nextSource,
    getCounts: () => ({
      ctxCount,
      closedCount,
      streamConnectedToDestination,
      streamConnectedToGain,
      streamConnectedToAnalyser
    })
  }
  return env
}

test('StageAudioBridge: isSafeAudioUrl allows only safe file:// URLs', () => {
  assert.equal(isSafeAudioUrl('file:///pack/sounds/wave.wav'), true)
  assert.equal(isSafeAudioUrl('FILE:///C:/pet/wave.wav'), true)
  assert.equal(isSafeAudioUrl('https://example.com/wave.wav'), false)
  assert.equal(isSafeAudioUrl('http://127.0.0.1/wave.wav'), false)
  assert.equal(isSafeAudioUrl('data:audio/wav;base64,AAAA'), false)
  assert.equal(isSafeAudioUrl('file:///pack/../secret.wav'), false)
  assert.equal(isSafeAudioUrl('file:///pack/%2e%2e/secret.wav'), false)
  assert.equal(isSafeAudioUrl('file:///pack/wave.wav\0.png'), false)
  assert.equal(isSafeAudioUrl(''), false)
})

test('StageAudioBridge: FFT lip-sync drives 5 vowels, reuses freqBins, cancels stale fetches, supports mute/volume/stop/dispose', async () => {
  const env = createFakeAudioEnv()
  const lipEvents = []
  const diagEvents = []
  const fetchResolvers = []
  const bridge = createStageAudioBridge({
    AudioContextCtor: env.FakeAudioContext,
    scheduleFrame: env.scheduleFrame,
    cancelScheduledFrame: env.cancelScheduledFrame,
    fetchArrayBuffer: () => new Promise((resolve) => fetchResolvers.push(resolve)),
    onLipSync: (ev) => lipEvents.push(ev),
    onDiagnostic: (ev) => diagEvents.push(ev),
    fftSize: 256,
    volume: 0.7
  })

  // Unsafe URL rejected with diagnostic and zero throws
  const unsafeRes = await bridge.playMotionSound('https://evil.example/a.wav')
  assert.equal(unsafeRes.ok, false)
  assert.equal(unsafeRes.reason, 'unsafe-url')
  assert.ok(diagEvents.some((d) => d.event === 'stage.audio.unsafe-url'))

  // Stale cancellation: start #1, start #2 before #1 resolves, resolve #2 then #1
  const p1 = bridge.playMotionSound('file:///pack/one.wav')
  const p2 = bridge.playMotionSound('file:///pack/two.wav')
  fetchResolvers[1](new ArrayBuffer(16))
  const r2 = await p2
  assert.equal(r2.ok, true)
  fetchResolvers[0](new ArrayBuffer(16))
  const r1 = await p1
  assert.equal(r1.ok, false)
  assert.equal(r1.cancelled, true)

  // Low-frequency -> 'u', mid -> 'a', high -> 'i' (sr=48000, fft=256 => 187.5 Hz/bin)
  env.setBins((b) => { b[2] = 240 }) // ~375 Hz
  env.flushFrame(1000)
  env.setBins((b) => { b[6] = 240 }) // ~1125 Hz
  env.flushFrame(1060)
  env.setBins((b) => { b[14] = 240 }) // ~2625 Hz
  env.flushFrame(1120)
  // Low+Mid -> 'o' (power ratio: 200^2 / (200^2 + 185^2) ~= 0.539 low, 0.461 mid)
  env.setBins((b) => { b[2] = 200; b[6] = 185 })
  env.flushFrame(1180)
  // Low+High balanced -> 'e'
  env.setBins((b) => { b[2] = 180; b[14] = 180 })
  env.flushFrame(1240)

  const vowels = new Set(lipEvents.map((e) => e.vowel))
  for (const expected of ['u', 'a', 'i', 'o', 'e']) {
    assert.ok(vowels.has(expected), `expected vowel "${expected}" in ${JSON.stringify([...vowels])}`)
  }

  // Zero-GC freqBins buffer reuse across frames
  const refs = env.ctx.analyserNode.seenBinsRefs
  assert.ok(refs.length >= 5)
  assert.ok(refs.every((r) => r === refs[0]), 'expected identical freqBins Uint8Array reused across all frames')

  // Volume & mute control gain node cleanly
  assert.equal(bridge.setVolume(0.4), 0.4)
  assert.equal(env.ctx.gainNode.gain.value, 0.4)
  assert.equal(bridge.setMuted(true), true)
  assert.equal(env.ctx.gainNode.gain.value, 0)
  assert.equal(bridge.setMuted(false), false)
  assert.equal(env.ctx.gainNode.gain.value, 0.4)

  // Stop emits zero lipSync once and resets state
  bridge.stop()
  assert.equal(bridge.getState().playing, false)
  assert.equal(lipEvents.at(-1).level, 0)

  // playAudioBuffer path + corrupt buffer handled cleanly via diagnostic
  const badBuf = await bridge.playAudioBuffer(new ArrayBuffer(1))
  assert.equal(badBuf.ok, false)
  assert.equal(badBuf.reason, 'decode-failed')
  const okBuf = await bridge.playAudioBuffer(new ArrayBuffer(32))
  assert.equal(okBuf.ok, true)
  assert.equal(bridge.getState().sourceKind, 'buffer')

  // attachMediaStream connects strictly to analyserNode (never gain or destination!)
  const streamRes = bridge.attachMediaStream({ id: 'mic-1' })
  assert.equal(streamRes.ok, true)
  assert.equal(bridge.getState().sourceKind, 'media-stream')
  const counts = env.getCounts()
  assert.equal(counts.streamConnectedToAnalyser, true)
  assert.equal(counts.streamConnectedToGain, false)
  assert.equal(counts.streamConnectedToDestination, false)

  bridge.dispose()
  assert.equal(bridge.getState().disposed, true)
  assert.equal(env.getCounts().closedCount, 1)
})
