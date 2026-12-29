const test = require('node:test')
const assert = require('node:assert/strict')

const {
  buildTextVisemeTimeline,
  inferCompanionSpeechExpression,
  computeGlobalDesktopGaze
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
