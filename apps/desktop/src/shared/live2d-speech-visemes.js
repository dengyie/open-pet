(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory()
  } else {
    root.OpenPetLive2dSpeechVisemes = factory()
  }
})(typeof globalThis !== 'undefined' ? globalThis : window, function () {
  const DEFAULT_MAX_CHARS = 160
  const VOWEL_CYCLE = ['a', 'i', 'e', 'o', 'u']
  const KANA_VOWEL_MAP = new Map([
    ['あ', 'a'], ['ぁ', 'a'], ['か', 'a'], ['が', 'a'], ['さ', 'a'], ['ざ', 'a'], ['た', 'a'], ['だ', 'a'], ['な', 'a'], ['は', 'a'], ['ば', 'a'], ['ぱ', 'a'], ['ま', 'a'], ['や', 'a'], ['ゃ', 'a'], ['ら', 'a'], ['わ', 'a'],
    ['ア', 'a'], ['ァ', 'a'], ['カ', 'a'], ['ガ', 'a'], ['サ', 'a'], ['ザ', 'a'], ['タ', 'a'], ['ダ', 'a'], ['ナ', 'a'], ['ハ', 'a'], ['バ', 'a'], ['パ', 'a'], ['マ', 'a'], ['ヤ', 'a'], ['ャ', 'a'], ['ラ', 'a'], ['ワ', 'a'],
    ['い', 'i'], ['ぃ', 'i'], ['き', 'i'], ['ぎ', 'i'], ['し', 'i'], ['じ', 'i'], ['ち', 'i'], ['ぢ', 'i'], ['に', 'i'], ['ひ', 'i'], ['び', 'i'], ['ぴ', 'i'], ['み', 'i'], ['り', 'i'],
    ['イ', 'i'], ['ィ', 'i'], ['キ', 'i'], ['ギ', 'i'], ['シ', 'i'], ['ジ', 'i'], ['チ', 'i'], ['ヂ', 'i'], ['ニ', 'i'], ['ヒ', 'i'], ['ビ', 'i'], ['ピ', 'i'], ['ミ', 'i'], ['リ', 'i'],
    ['う', 'u'], ['ぅ', 'u'], ['く', 'u'], ['ぐ', 'u'], ['す', 'u'], ['ず', 'u'], ['つ', 'u'], ['っ', 'u'], ['づ', 'u'], ['ぬ', 'u'], ['ふ', 'u'], ['ぶ', 'u'], ['ぷ', 'u'], ['む', 'u'], ['ゆ', 'u'], ['ゅ', 'u'], ['る', 'u'],
    ['ウ', 'u'], ['ゥ', 'u'], ['ク', 'u'], ['グ', 'u'], ['ス', 'u'], ['ズ', 'u'], ['ツ', 'u'], ['ッ', 'u'], ['ヅ', 'u'], ['ヌ', 'u'], ['フ', 'u'], ['ブ', 'u'], ['プ', 'u'], ['ム', 'u'], ['ユ', 'u'], ['ュ', 'u'], ['ル', 'u'],
    ['え', 'e'], ['ぇ', 'e'], ['け', 'e'], ['げ', 'e'], ['せ', 'e'], ['ぜ', 'e'], ['て', 'e'], ['で', 'e'], ['ね', 'e'], ['へ', 'e'], ['べ', 'e'], ['ぺ', 'e'], ['め', 'e'], ['れ', 'e'],
    ['エ', 'e'], ['ェ', 'e'], ['ケ', 'e'], ['ゲ', 'e'], ['セ', 'e'], ['ゼ', 'e'], ['テ', 'e'], ['デ', 'e'], ['ネ', 'e'], ['ヘ', 'e'], ['ベ', 'e'], ['ペ', 'e'], ['メ', 'e'], ['レ', 'e'],
    ['お', 'o'], ['ぉ', 'o'], ['こ', 'o'], ['ご', 'o'], ['そ', 'o'], ['ぞ', 'o'], ['と', 'o'], ['ど', 'o'], ['の', 'o'], ['ほ', 'o'], ['ぼ', 'o'], ['ぽ', 'o'], ['も', 'o'], ['よ', 'o'], ['ょ', 'o'], ['ろ', 'o'], ['を', 'o'],
    ['オ', 'o'], ['ォ', 'o'], ['コ', 'o'], ['ゴ', 'o'], ['ソ', 'o'], ['ゾ', 'o'], ['ト', 'o'], ['ド', 'o'], ['ノ', 'o'], ['ホ', 'o'], ['ボ', 'o'], ['ポ', 'o'], ['モ', 'o'], ['ヨ', 'o'], ['ョ', 'o'], ['ロ', 'o'], ['ヲ', 'o']
  ])

  const SHORT_PAUSE_RE = /[，,、；;：:]/
  const LONG_PAUSE_RE = /[。！？!?…~～\.]/
  const CJK_RE = /[\u4e00-\u9fff\u3400-\u4dbf]/
  const LATIN_VOWEL_RE = /[aeiouAEIOU]/
  const LATIN_LETTER_RE = /[a-zA-Z]/

  const buildTextVisemeTimeline = (text, {
    totalDurationMs = null,
    baseLevel = 0.85,
    maxChars = DEFAULT_MAX_CHARS
  } = {}) => {
    const safeMax = Math.max(1, Math.round(Number(maxChars) || DEFAULT_MAX_CHARS))
    const raw = String(text || '').trim().slice(0, safeMax)
    if (!raw) return []

    const clampedBase = Math.max(0.05, Math.min(1, Number.isFinite(Number(baseLevel)) ? Number(baseLevel) : 0.85))
    const frames = []
    let cursorMs = 0
    let cjkCount = 0

    for (let i = 0; i < raw.length; i += 1) {
      const ch = raw[i]
      if (/\s/.test(ch)) {
        const dur = 50
        frames.push({ startMs: cursorMs, endMs: cursorMs + dur, level: 0, vowel: 'neutral' })
        cursorMs += dur
        continue
      }
      if (LONG_PAUSE_RE.test(ch)) {
        const dur = 180
        frames.push({ startMs: cursorMs, endMs: cursorMs + dur, level: 0, vowel: 'neutral' })
        cursorMs += dur
        continue
      }
      if (SHORT_PAUSE_RE.test(ch)) {
        const dur = 120
        frames.push({ startMs: cursorMs, endMs: cursorMs + dur, level: 0, vowel: 'neutral' })
        cursorMs += dur
        continue
      }
      if (KANA_VOWEL_MAP.has(ch)) {
        const vowel = KANA_VOWEL_MAP.get(ch)
        const dur = 95
        const level = Math.min(1, Number(((vowel === 'a' ? 0.92 : vowel === 'o' ? 0.84 : 0.72) * clampedBase).toFixed(3)))
        frames.push({ startMs: cursorMs, endMs: cursorMs + dur, level, vowel })
        cursorMs += dur
        continue
      }
      if (CJK_RE.test(ch)) {
        const code = ch.charCodeAt(0)
        // Deterministic vowel distribution combining code point & syllable index for natural variety
        const vowel = VOWEL_CYCLE[(code + cjkCount) % VOWEL_CYCLE.length]
        cjkCount += 1
        const dur = 95 + (code % 3) * 10
        const amp = vowel === 'a' ? 0.92 : vowel === 'o' ? 0.84 : vowel === 'e' ? 0.76 : vowel === 'i' ? 0.68 : 0.72
        const level = Math.min(1, Number((amp * clampedBase).toFixed(3)))
        frames.push({ startMs: cursorMs, endMs: cursorMs + dur, level, vowel })
        cursorMs += dur
        continue
      }
      if (LATIN_VOWEL_RE.test(ch)) {
        const vowel = ch.toLowerCase()
        const dur = 85
        const amp = vowel === 'a' ? 0.9 : vowel === 'o' ? 0.82 : vowel === 'e' ? 0.74 : vowel === 'i' ? 0.66 : 0.7
        frames.push({ startMs: cursorMs, endMs: cursorMs + dur, level: Math.min(1, Number((amp * clampedBase).toFixed(3))), vowel })
        cursorMs += dur
        continue
      }
      if (LATIN_LETTER_RE.test(ch)) {
        const dur = 48
        const vowel = ch.toLowerCase() === 'w' || ch.toLowerCase() === 'm' || ch.toLowerCase() === 'b' || ch.toLowerCase() === 'p' ? 'u' : 'neutral'
        frames.push({ startMs: cursorMs, endMs: cursorMs + dur, level: Math.min(1, Number((0.42 * clampedBase).toFixed(3))), vowel })
        cursorMs += dur
        continue
      }
      // Numbers or other printable glyphs
      const dur = 75
      frames.push({ startMs: cursorMs, endMs: cursorMs + dur, level: Math.min(1, Number((0.55 * clampedBase).toFixed(3))), vowel: 'e' })
      cursorMs += dur
    }

    if (frames.length === 0) return []
    const requestedTotal = Number(totalDurationMs)
    if (totalDurationMs != null && Number.isFinite(requestedTotal) && requestedTotal > 0 && cursorMs > 0) {
      const scale = requestedTotal / cursorMs
      return frames.map((f, idx) => {
        const startMs = Math.round(f.startMs * scale)
        const endMs = idx === frames.length - 1
          ? Math.round(requestedTotal)
          : Math.max(startMs + 1, Math.round(f.endMs * scale))
        return { startMs, endMs, level: f.level, vowel: f.vowel }
      })
    }
    return frames
  }

  const inferCompanionSpeechExpression = (text) => {
    const raw = String(text || '').trim()
    if (!raw) return null
    if (/喜欢|爱你|好爱你|抱抱|亲亲|么么|心动|最喜欢|love\s+you|adore|❤|♥/i.test(raw)) return 'love'
    if (/害羞|不好意思|脸红|才没有|傲娇|shy|blush|embarrass/i.test(raw)) return 'shy'
    if (/晚安|好困|困了|睡觉|打哈欠|迷糊|sleepy|tired|good\s*night|yawn/i.test(raw)) return 'sleepy'
    if (/担心|难过|抱歉|对不起|辛苦了|加油|没关系|安慰|sorry|sad|worry|worried|unfortunate/i.test(raw)) return 'concerned'
    if (/哇|天哪|竟然|真的吗|吓一跳|！？|wow|whoa|really\?|omg|surprise/i.test(raw)) return 'surprised'
    if (/开心|高兴|太好了|太棒了|元气|你好|早安|哈哈|嘿嘿|嘻嘻|yay|great|awesome|happy|hello|\bhi[!！]|glad|nice/i.test(raw)) return 'happy'
    return null
  }

  const computeGlobalDesktopGaze = (cursorPoint, windowBounds, {
    deadzonePx = 18,
    maxRadiusPx = 420
  } = {}) => {
    if (!cursorPoint || !windowBounds) return { x: 0, y: 0 }
    const cx = Number(windowBounds.x) + Number(windowBounds.width) * 0.5
    const cy = Number(windowBounds.y) + Number(windowBounds.height) * 0.5
    const px = Number(cursorPoint.x)
    const py = Number(cursorPoint.y)
    if (![cx, cy, px, py].every(Number.isFinite)) return { x: 0, y: 0 }
    const dx = px - cx
    const dy = py - cy
    const dist = Math.hypot(dx, dy)
    const safeDeadzone = Math.max(0, Number(deadzonePx) || 0)
    if (dist <= safeDeadzone) return { x: 0, y: 0 }
    const safeRadius = Math.max(safeDeadzone + 1, Number(maxRadiusPx) || 420)
    const mag = Math.min(1, (dist - safeDeadzone) / (safeRadius - safeDeadzone))
    const x = Math.max(-1, Math.min(1, (dx / dist) * mag))
    // Renderer/Live2D convention: cursor above window center (dy < 0) => positive lookAt Y.
    const y = Math.max(-1, Math.min(1, (-dy / dist) * mag))
    return {
      x: Math.round(x * 1000) / 1000,
      y: Math.round(y * 1000) / 1000
    }
  }

  const classifySpectralVowel = (lowEnergy, midEnergy, highEnergy) => {
    const low = Math.max(0, Number.isFinite(Number(lowEnergy)) ? Number(lowEnergy) : 0)
    const mid = Math.max(0, Number.isFinite(Number(midEnergy)) ? Number(midEnergy) : 0)
    const high = Math.max(0, Number.isFinite(Number(highEnergy)) ? Number(highEnergy) : 0)
    const total = low + mid + high
    if (total <= 1e-6) return 'neutral'
    const lowR = low / total
    const midR = mid / total
    const highR = high / total
    if (highR >= 0.42 && lowR <= 0.34) return 'i'
    if (lowR >= 0.58 && highR <= 0.16) return 'u'
    if (lowR >= 0.44 && midR >= 0.24 && highR <= 0.24) return 'o'
    if (midR >= 0.42) return 'a'
    return 'e'
  }

  const createAudioLipSyncAnalyzer = ({
    sampleRate = 48000,
    noiseFloor = 0.02,
    gain = 2.6,
    attackMs = 35,
    releaseMs = 110
  } = {}) => {
    const defaultSampleRate = Number.isFinite(Number(sampleRate)) && Number(sampleRate) > 0 ? Number(sampleRate) : 48000
    const safeNoiseFloor = Math.max(0, Number.isFinite(Number(noiseFloor)) ? Number(noiseFloor) : 0.02)
    const safeGain = Math.max(0.1, Number.isFinite(Number(gain)) ? Number(gain) : 2.6)
    const safeAttackMs = Math.max(0, Number.isFinite(Number(attackMs)) ? Number(attackMs) : 35)
    const safeReleaseMs = Math.max(0, Number.isFinite(Number(releaseMs)) ? Number(releaseMs) : 110)

    let envelope = 0
    const bandRatios = { low: 0, mid: 0, high: 0 }
    const result = { level: 0, vowel: 'neutral', rawRms: 0, bandRatios }

    const reset = () => {
      envelope = 0
      bandRatios.low = 0
      bandRatios.mid = 0
      bandRatios.high = 0
      result.level = 0
      result.vowel = 'neutral'
      result.rawRms = 0
      return result
    }

    const analyze = ({
      pcm,
      audioBins,
      sampleRate: srOverride,
      fftSize,
      dtMs = 16.67,
      rms
    } = {}) => {
      const sr = Number.isFinite(Number(srOverride)) && Number(srOverride) > 0 ? Number(srOverride) : defaultSampleRate
      const safeDtMs = Math.max(0, Number.isFinite(Number(dtMs)) ? Number(dtMs) : 16.67)
      let rawRms = 0
      let lowEnergy = 0
      let midEnergy = 0
      let highEnergy = 0
      let hasSpectrum = false

      const hasPcm = Boolean(pcm && typeof pcm.length === 'number' && pcm.length > 0)
      const hasBins = Boolean(audioBins && typeof audioBins.length === 'number' && audioBins.length > 0)

      if (hasBins) {
        const binCount = audioBins.length
        let maxVal = 0
        let sumSq = 0
        for (let i = 0; i < binCount; i += 1) {
          const raw = Number(audioBins[i])
          const val = Number.isFinite(raw) && raw > 0 ? raw : 0
          if (val > maxVal) maxVal = val
        }
        const scale = maxVal > 1.5 ? 1 / 255 : 1
        const effectiveFftSize = Number.isFinite(Number(fftSize)) && Number(fftSize) > 0 ? Number(fftSize) : binCount * 2
        const hzPerBin = sr / Math.max(2, effectiveFftSize)
        for (let i = 0; i < binCount; i += 1) {
          const raw = Number(audioBins[i])
          const mag = Number.isFinite(raw) && raw > 0 ? raw * scale : 0
          const power = mag * mag
          sumSq += power
          const freq = i * hzPerBin
          if (freq >= 150 && freq < 700) lowEnergy += power
          else if (freq >= 700 && freq < 1800) midEnergy += power
          else if (freq >= 1800 && freq <= 4500) highEnergy += power
        }
        rawRms = Math.sqrt(sumSq / binCount)
        hasSpectrum = (lowEnergy + midEnergy + highEnergy) > 1e-9
      }

      if (hasPcm) {
        const len = pcm.length
        let sumSq = 0
        let diffSq = 0
        let zeroCrossings = 0
        let prev = Number(pcm[0])
        if (!Number.isFinite(prev)) prev = 0
        sumSq += prev * prev
        for (let i = 1; i < len; i += 1) {
          let cur = Number(pcm[i])
          if (!Number.isFinite(cur)) cur = 0
          sumSq += cur * cur
          const d = cur - prev
          diffSq += d * d
          if ((prev >= 0 && cur < 0) || (prev < 0 && cur >= 0)) zeroCrossings += 1
          prev = cur
        }
        const pcmRms = Math.sqrt(sumSq / len)
        if (!hasBins) rawRms = pcmRms
        if (!hasSpectrum && len > 1 && pcmRms > 1e-6) {
          const diffRms = Math.sqrt(diffSq / (len - 1))
          const sinArg = Math.min(1, diffRms / (2 * pcmRms))
          const fDiff = Math.asin(sinArg) * (sr / Math.PI)
          const fZcr = (zeroCrossings / (len - 1)) * (sr * 0.5)
          const fEst = 0.65 * fDiff + 0.35 * fZcr
          // Soft triangular response centered across 320 Hz (low), 1150 Hz (mid), 2900 Hz (high)
          const lowDist = Math.abs(fEst - 320) / 700
          const midDist = Math.abs(fEst - 1150) / 900
          const highDist = Math.abs(fEst - 2900) / 1600
          lowEnergy = Math.max(0, 1 - lowDist)
          midEnergy = Math.max(0, 1 - midDist)
          highEnergy = Math.max(0, 1 - highDist)
          if (fEst > 4500) highEnergy = Math.max(highEnergy, 0.85)
          if (fEst < 220) lowEnergy = Math.max(lowEnergy, 0.85)
          hasSpectrum = (lowEnergy + midEnergy + highEnergy) > 1e-9
        }
      }

      if (rms !== undefined && rms !== null && Number.isFinite(Number(rms)) && Number(rms) >= 0) {
        rawRms = Number(rms)
      }

      const target = rawRms <= safeNoiseFloor ? 0 : Math.min(1, (rawRms - safeNoiseFloor) * safeGain)
      const tauMs = target > envelope ? safeAttackMs : safeReleaseMs
      const alpha = tauMs > 0 ? 1 - Math.exp(-safeDtMs / tauMs) : 1
      envelope += (target - envelope) * alpha
      if (envelope < 0.001) envelope = 0

      if (hasSpectrum) {
        const total = lowEnergy + midEnergy + highEnergy
        bandRatios.low = lowEnergy / total
        bandRatios.mid = midEnergy / total
        bandRatios.high = highEnergy / total
      } else {
        bandRatios.low = 0
        bandRatios.mid = 0
        bandRatios.high = 0
      }

      result.rawRms = rawRms
      result.level = envelope > 1 ? 1 : envelope
      result.vowel = result.level <= 0.01 ? 'neutral' : classifySpectralVowel(lowEnergy, midEnergy, highEnergy)
      return result
    }

    return { analyze, reset }
  }

  return {
    buildTextVisemeTimeline,
    inferCompanionSpeechExpression,
    computeGlobalDesktopGaze,
    classifySpectralVowel,
    createAudioLipSyncAnalyzer
  }
})
