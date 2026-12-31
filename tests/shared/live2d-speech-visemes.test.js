const test = require('node:test')
const assert = require('node:assert/strict')

const {
  buildTextVisemeTimeline,
  inferCompanionSpeechExpression,
  computeGlobalDesktopGaze,
  classifySpectralVowel,
  createAudioLipSyncAnalyzer
} = require('../../apps/desktop/src/shared/live2d-speech-visemes.js')

test('buildTextVisemeTimeline generates multi-vowel CJK/EN/JP frames with punctuation pauses and respects truncation & scaling', () => {
  assert.deepEqual(buildTextVisemeTimeline(''), [])
  assert.deepEqual(buildTextVisemeTimeline('   '), [])

  const cjk = buildTextVisemeTimeline('你好呀！今天也要元气满满哦～')
  assert.ok(cjk.length >= 10)
  const vowels = new Set(cjk.filter((f) => f.level > 0).map((f) => f.vowel))
  assert.ok(vowels.size >= 3, `expected >= 3 distinct vowels, got ${[...vowels].join(',')}`)
  assert.ok(cjk.some((f) => f.level === 0 && f.vowel === 'neutral'), 'punctuation emits pause frame')
  for (let i = 1; i < cjk.length; i += 1) {
    assert.ok(cjk[i].startMs >= cjk[i - 1].endMs, 'frames must be monotonic non-overlapping')
  }

  const en = buildTextVisemeTimeline('Hello, world!')
  assert.ok(en.some((f) => f.vowel === 'e'))
  assert.ok(en.some((f) => f.vowel === 'o'))
  assert.ok(en.some((f) => f.level === 0 && f.endMs - f.startMs >= 120))

  const jp = buildTextVisemeTimeline('あいうえお')
  assert.deepEqual(jp.map((f) => f.vowel), ['a', 'i', 'u', 'e', 'o'])

  const scaled = buildTextVisemeTimeline('你好呀！今天也要元气满满哦～', { totalDurationMs: 2400 })
  assert.equal(scaled.at(-1).endMs, 2400)

  const longText = '你'.repeat(300)
  const capped = buildTextVisemeTimeline(longText)
  assert.equal(capped.length, 160)
})

test('inferCompanionSpeechExpression classifies Chinese and English companion emotions', () => {
  assert.equal(inferCompanionSpeechExpression('最喜欢你了，抱抱！'), 'love')
  assert.equal(inferCompanionSpeechExpression('才没有脸红呢，好害羞'), 'shy')
  assert.equal(inferCompanionSpeechExpression('晚安呀，我好困了'), 'sleepy')
  assert.equal(inferCompanionSpeechExpression('辛苦了，别担心，没关系'), 'concerned')
  assert.equal(inferCompanionSpeechExpression('哇！真的吗？太惊喜了'), 'surprised')
  assert.equal(inferCompanionSpeechExpression('你好呀！今天也要元气满满哦～'), 'happy')
  assert.equal(inferCompanionSpeechExpression('Hello! Great to see you'), 'happy')
  assert.equal(inferCompanionSpeechExpression('files saved to disk'), null)
  assert.equal(inferCompanionSpeechExpression(''), null)
})

test('computeGlobalDesktopGaze applies deadzone, Y-up inversion, and radius saturation', () => {
  const bounds = { x: 100, y: 200, width: 200, height: 200 } // center (200, 300)
  assert.deepEqual(computeGlobalDesktopGaze({ x: 200, y: 300 }, bounds), { x: 0, y: 0 })
  assert.deepEqual(computeGlobalDesktopGaze({ x: 210, y: 305 }, bounds, { deadzonePx: 18 }), { x: 0, y: 0 })

  const upperRight = computeGlobalDesktopGaze({ x: 800, y: -300 }, bounds, { deadzonePx: 18, maxRadiusPx: 420 })
  assert.ok(upperRight.x > 0 && upperRight.x <= 1)
  assert.ok(upperRight.y > 0 && upperRight.y <= 1, 'cursor above window center maps to positive Y')

  const lowerLeft = computeGlobalDesktopGaze({ x: -500, y: 1000 }, bounds, { deadzonePx: 18, maxRadiusPx: 420 })
  assert.ok(lowerLeft.x < 0 && lowerLeft.x >= -1)
  assert.ok(lowerLeft.y < 0 && lowerLeft.y >= -1)
  assert.ok(Math.hypot(lowerLeft.x, lowerLeft.y) <= 1.001)
})

test('Wave 24: classifySpectralVowel and createAudioLipSyncAnalyzer support FFT 3-band, PCM fallback, gating, envelope, and reset', () => {
  assert.equal(classifySpectralVowel(0, 0, 0), 'neutral')
  assert.equal(classifySpectralVowel(0.1, 0.2, 0.7), 'i')
  assert.equal(classifySpectralVowel(0.8, 0.15, 0.05), 'u')
  assert.equal(classifySpectralVowel(0.52, 0.35, 0.13), 'o')
  assert.equal(classifySpectralVowel(0.2, 0.6, 0.2), 'a')
  assert.equal(classifySpectralVowel(0.35, 0.35, 0.3), 'e')

  const analyzer = createAudioLipSyncAnalyzer({ sampleRate: 48000, noiseFloor: 0.02, gain: 2.6, attackMs: 20, releaseMs: 100 })
  // Silence stays gated at neutral
  const silent = analyzer.analyze({ audioBins: new Uint8Array(64), fftSize: 128, dtMs: 16 })
  assert.equal(silent.level, 0)
  assert.equal(silent.vowel, 'neutral')

  // Helper builds byte FFT bins with energy concentrated at targetHz
  const makeBins = (targetHz, amp = 220, binCount = 64, sampleRate = 48000) => {
    const bins = new Uint8Array(binCount)
    const hzPerBin = sampleRate / (binCount * 2)
    const idx = Math.max(1, Math.min(binCount - 1, Math.round(targetHz / hzPerBin)))
    bins[idx] = amp
    if (idx + 1 < binCount) bins[idx + 1] = Math.round(amp * 0.8)
    return bins
  }
  // Low band (~375 Hz -> u), high band (~3000 Hz -> i), mid band (~1125 Hz -> a)
  const firstRef = analyzer.analyze({ audioBins: makeBins(375), fftSize: 128, dtMs: 40 })
  assert.ok(firstRef.level > 0)
  assert.equal(firstRef.vowel, 'u')
  const secondRef = analyzer.analyze({ audioBins: makeBins(3000), fftSize: 128, dtMs: 40 })
  assert.equal(secondRef, firstRef, 'analyzer must reuse result object with zero per-frame allocations')
  assert.equal(secondRef.vowel, 'i')
  const midRef = analyzer.analyze({ audioBins: makeBins(1125), fftSize: 128, dtMs: 40 })
  assert.equal(midRef.vowel, 'a')

  // Release envelope decays gradually
  const prevLevel = midRef.level
  const decay = analyzer.analyze({ audioBins: new Uint8Array(64), fftSize: 128, dtMs: 20 })
  assert.ok(decay.level > 0 && decay.level < prevLevel)

  analyzer.reset()
  assert.equal(decay.level, 0)
  assert.equal(decay.vowel, 'neutral')

  // PCM fallback distinguishes low vs high sine frequencies
  const makeSine = (freqHz, len = 1024, sr = 48000, amp = 0.45) => {
    const buf = new Float32Array(len)
    for (let i = 0; i < len; i += 1) buf[i] = Math.sin((2 * Math.PI * freqHz * i) / sr) * amp
    return buf
  }
  const lowPcm = analyzer.analyze({ pcm: makeSine(300), sampleRate: 48000, dtMs: 50 })
  assert.ok(lowPcm.bandRatios.low > lowPcm.bandRatios.high)
  assert.ok(lowPcm.level > 0.2)
  analyzer.reset()
  const highPcm = analyzer.analyze({ pcm: makeSine(3000), sampleRate: 48000, dtMs: 50 })
  assert.ok(highPcm.bandRatios.high > highPcm.bandRatios.low)
  assert.equal(highPcm.vowel, 'i')
})
