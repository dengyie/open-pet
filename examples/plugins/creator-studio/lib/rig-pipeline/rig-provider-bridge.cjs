const sharp = require('sharp')

const clamp = (value, min, max) => (value < min ? min : value > max ? max : value)

const computeOpaqueBounds = (rgba, width, height) => {
  let minX = width
  let minY = height
  let maxX = -1
  let maxY = -1
  for (let y = 0; y < height; y += 1) {
    const rowOffset = y * width * 4
    for (let x = 0; x < width; x += 1) {
      if (rgba[rowOffset + x * 4 + 3] > 16) {
        if (x < minX) minX = x
        if (x > maxX) maxX = x
        if (y < minY) minY = y
        if (y > maxY) maxY = y
      }
    }
  }
  if (maxX < minX || maxY < minY) {
    return {
      x: Math.round(width * 0.2),
      y: Math.round(height * 0.12),
      width: Math.max(16, Math.round(width * 0.6)),
      height: Math.max(16, Math.round(height * 0.76))
    }
  }
  return {
    x: minX,
    y: minY,
    width: Math.max(16, maxX - minX + 1),
    height: Math.max(16, maxY - minY + 1)
  }
}

const sampleAverageRgb = (rgba, width, height, region) => {
  const x0 = clamp(Math.floor(region.x), 0, width - 1)
  const y0 = clamp(Math.floor(region.y), 0, height - 1)
  const x1 = clamp(Math.ceil(region.x + region.width), x0 + 1, width)
  const y1 = clamp(Math.ceil(region.y + region.height), y0 + 1, height)
  let rSum = 0
  let gSum = 0
  let bSum = 0
  let count = 0
  for (let y = y0; y < y1; y += 1) {
    const rowOffset = y * width * 4
    for (let x = x0; x < x1; x += 1) {
      const i = rowOffset + x * 4
      if (rgba[i + 3] > 24) {
        rSum += rgba[i]
        gSum += rgba[i + 1]
        bSum += rgba[i + 2]
        count += 1
      }
    }
  }
  if (!count) return { r: 242, g: 214, b: 201 }
  return {
    r: Math.round(rSum / count),
    g: Math.round(gSum / count),
    b: Math.round(bSum / count)
  }
}

const rgbHex = ({ r, g, b }) => `#${[r, g, b].map((c) => clamp(Math.round(c), 0, 255).toString(16).padStart(2, '0')).join('')}`

const tintRgb = ({ r, g, b }, factor) => ({
  r: clamp(Math.round(r * factor), 16, 248),
  g: clamp(Math.round(g * factor), 16, 248),
  b: clamp(Math.round(b * factor), 16, 248)
})

const extractFeatheredCrop = async ({ sourcePngBuffer, rgba = null, width, height, x, y, w, h, featherPx = 4 }) => {
  const left = clamp(Math.round(x), 0, Math.max(0, width - 2))
  const top = clamp(Math.round(y), 0, Math.max(0, height - 2))
  const extractW = clamp(Math.round(w), 2, Math.max(2, width - left))
  const extractH = clamp(Math.round(h), 2, Math.max(2, height - top))

  let data
  if (rgba && rgba.length >= width * height * 4) {
    data = Buffer.allocUnsafe(extractW * extractH * 4)
    const rowBytes = extractW * 4
    const srcStride = width * 4
    for (let py = 0; py < extractH; py += 1) {
      const srcStart = (top + py) * srcStride + left * 4
      rgba.copy(data, py * rowBytes, srcStart, srcStart + rowBytes)
    }
  } else {
    ({ data } = await sharp(sourcePngBuffer)
      .ensureAlpha()
      .extract({ left, top, width: extractW, height: extractH })
      .raw()
      .toBuffer({ resolveWithObject: true }))
  }

  let opaqueCount = 0
  const edge = Math.max(1, Math.min(featherPx, Math.floor(Math.min(extractW, extractH) / 4)))
  for (let py = 0; py < extractH; py += 1) {
    const dy = Math.min(py, extractH - 1 - py)
    const fy = dy < edge ? (dy + 1) / (edge + 1) : 1
    for (let px = 0; px < extractW; px += 1) {
      const dx = Math.min(px, extractW - 1 - px)
      const fx = dx < edge ? (dx + 1) / (edge + 1) : 1
      const idx = (py * extractW + px) * 4 + 3
      const nextAlpha = Math.round(data[idx] * Math.min(fx, fy))
      data[idx] = nextAlpha
      if (nextAlpha > 16) opaqueCount += 1
    }
  }

  const pngBuffer = await sharp(data, {
    raw: { width: extractW, height: extractH, channels: 4 }
  }).png().toBuffer()

  return {
    x: left,
    y: top,
    width: extractW,
    height: extractH,
    opaqueRatio: opaqueCount / Math.max(1, extractW * extractH),
    pngBuffer
  }
}

const renderSvgPart = async (width, height, svgBody) => {
  const w = Math.max(12, Math.round(width))
  const h = Math.max(12, Math.round(height))
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${svgBody}</svg>`
  return sharp(Buffer.from(svg)).png().toBuffer()
}

const buildFacialRefinementLayers = async ({ landmarks, canvas, palette }) => {
  const headW = Math.max(72, Math.round(canvas.width * 0.31))
  const headH = Math.max(68, Math.round(canvas.height * 0.29))
  const headX = clamp(Math.round(landmarks.headCenter.x - headW / 2), 0, Math.max(0, canvas.width - headW))
  const headY = clamp(Math.round(landmarks.headCenter.y - headH / 2), 0, Math.max(0, canvas.height - headH))

  const eyeW = Math.max(22, Math.round(headW * 0.26))
  const eyeH = Math.max(18, Math.round(headH * 0.22))
  const eyeLX = clamp(Math.round(landmarks.eyeL.x - eyeW / 2), 0, Math.max(0, canvas.width - eyeW))
  const eyeLY = clamp(Math.round(landmarks.eyeL.y - eyeH / 2), 0, Math.max(0, canvas.height - eyeH))
  const eyeRX = clamp(Math.round(landmarks.eyeR.x - eyeW / 2), 0, Math.max(0, canvas.width - eyeW))
  const eyeRY = clamp(Math.round(landmarks.eyeR.y - eyeH / 2), 0, Math.max(0, canvas.height - eyeH))

  const pupilSize = Math.max(14, Math.round(Math.min(eyeW, eyeH) * 0.72))
  const pupilLX = clamp(Math.round(landmarks.eyeL.x - pupilSize / 2), 0, Math.max(0, canvas.width - pupilSize))
  const pupilLY = clamp(Math.round(landmarks.eyeL.y - pupilSize / 2), 0, Math.max(0, canvas.height - pupilSize))
  const pupilRX = clamp(Math.round(landmarks.eyeR.x - pupilSize / 2), 0, Math.max(0, canvas.width - pupilSize))
  const pupilRY = clamp(Math.round(landmarks.eyeR.y - pupilSize / 2), 0, Math.max(0, canvas.height - pupilSize))

  const mouthW = Math.max(24, Math.round(headW * 0.26))
  const mouthH = Math.max(14, Math.round(headH * 0.16))
  const mouthX = clamp(Math.round(landmarks.mouth.x - mouthW / 2), 0, Math.max(0, canvas.width - mouthW))
  const mouthY = clamp(Math.round(landmarks.mouth.y - mouthH / 2), 0, Math.max(0, canvas.height - mouthH))

  const hairHex = rgbHex(palette.hair)
  const hairDarkHex = rgbHex(tintRgb(palette.hair, 0.82))
  const skinHex = rgbHex(palette.skin)
  const irisHex = rgbHex(palette.iris)
  const accentHex = rgbHex(palette.accent)

  const eyeSvg = `<ellipse cx="${eyeW / 2}" cy="${eyeH / 2}" rx="${eyeW * 0.41}" ry="${eyeH * 0.39}" fill="#ffffff" stroke="#343a4d" stroke-width="${Math.max(2, Math.round(eyeH * 0.1))}"/>`
  const pupilSvg = `<circle cx="${pupilSize / 2}" cy="${pupilSize / 2}" r="${pupilSize * 0.38}" fill="${irisHex}"/><circle cx="${pupilSize * 0.62}" cy="${pupilSize * 0.38}" r="${pupilSize * 0.14}" fill="#ffffff"/>`
  const mouthSvg = `<path d="M ${mouthW * 0.15} ${mouthH * 0.35} Q ${mouthW * 0.5} ${mouthH * 0.86} ${mouthW * 0.85} ${mouthH * 0.35}" fill="${accentHex}" stroke="#593f3b" stroke-width="${Math.max(2, Math.round(mouthH * 0.14))}" stroke-linecap="round"/>`
  const hairW = Math.round(headW * 1.1)
  const hairH = Math.round(headH * 0.62)
  const hairX = clamp(Math.round(landmarks.headCenter.x - hairW / 2), 0, Math.max(0, canvas.width - hairW))
  const hairY = clamp(Math.round(headY - hairH * 0.16), 0, Math.max(0, canvas.height - hairH))
  const frontHairSvg = `<path d="M ${hairW * 0.05} ${hairH * 0.78} Q ${hairW * 0.1} ${hairH * 0.12} ${hairW * 0.5} ${hairH * 0.08} Q ${hairW * 0.9} ${hairH * 0.12} ${hairW * 0.95} ${hairH * 0.78} Q ${hairW * 0.8} ${hairH * 0.36} ${hairW * 0.69} ${hairH * 0.72} Q ${hairW * 0.55} ${hairH * 0.28} ${hairW * 0.43} ${hairH * 0.72} Q ${hairW * 0.26} ${hairH * 0.34} ${hairW * 0.05} ${hairH * 0.78} Z" fill="${hairHex}" stroke="${hairDarkHex}" stroke-width="${Math.max(2, Math.round(hairH * 0.04))}"/>`

  const [eyeLPng, eyeRPng, pupilLPng, pupilRPng, mouthPng, frontHairPng] = await Promise.all([
    renderSvgPart(eyeW, eyeH, eyeSvg),
    renderSvgPart(eyeW, eyeH, eyeSvg),
    renderSvgPart(pupilSize, pupilSize, pupilSvg),
    renderSvgPart(pupilSize, pupilSize, pupilSvg),
    renderSvgPart(mouthW, mouthH, mouthSvg),
    renderSvgPart(hairW, hairH, frontHairSvg)
  ])

  return [
    { id: 'eye_l', name: 'eye_l', role: 'eye_l', x: eyeLX, y: eyeLY, width: eyeW, height: eyeH, zIndex: 10, pngBuffer: eyeLPng },
    { id: 'eye_r', name: 'eye_r', role: 'eye_r', x: eyeRX, y: eyeRY, width: eyeW, height: eyeH, zIndex: 11, pngBuffer: eyeRPng },
    { id: 'pupil_l', name: 'pupil_l', role: 'pupil_l', x: pupilLX, y: pupilLY, width: pupilSize, height: pupilSize, zIndex: 12, clippingMask: ['eye_l'], pngBuffer: pupilLPng },
    { id: 'pupil_r', name: 'pupil_r', role: 'pupil_r', x: pupilRX, y: pupilRY, width: pupilSize, height: pupilSize, zIndex: 13, clippingMask: ['eye_r'], pngBuffer: pupilRPng },
    { id: 'mouth', name: 'mouth', role: 'mouth', x: mouthX, y: mouthY, width: mouthW, height: mouthH, zIndex: 14, pngBuffer: mouthPng },
    { id: 'front_hair', name: 'front_hair', role: 'front_hair', x: hairX, y: hairY, width: hairW, height: hairH, zIndex: 15, pngBuffer: frontHairPng }
  ].map((layer) => ({ ...layer, paletteSkin: skinHex }))
}

const sourceDecodeCache = new WeakMap()

const derivePaletteAndLandmarks = async (sourcePngBuffer, fallbackCanvas = null) => {
  const canCache = Boolean(sourcePngBuffer && typeof sourcePngBuffer === 'object')
  if (canCache && sourceDecodeCache.has(sourcePngBuffer)) {
    return sourceDecodeCache.get(sourcePngBuffer)
  }
  const { data, info } = await sharp(sourcePngBuffer).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  const width = info?.width || fallbackCanvas?.width || 512
  const height = info?.height || fallbackCanvas?.height || 512
  const bounds = computeOpaqueBounds(data, width, height)
  const cx = bounds.x + bounds.width * 0.5
  const headCenterY = bounds.y + bounds.height * 0.28
  const eyeY = bounds.y + bounds.height * 0.27
  const eyeSpan = Math.max(18, bounds.width * 0.16)
  const mouthY = bounds.y + bounds.height * 0.39
  const neckY = bounds.y + bounds.height * 0.46
  const torsoY = bounds.y + bounds.height * 0.66
  const pelvisY = bounds.y + bounds.height * 0.80

  const landmarks = {
    headCenter: { x: Math.round(cx), y: Math.round(headCenterY) },
    eyeL: { x: Math.round(cx - eyeSpan), y: Math.round(eyeY) },
    eyeR: { x: Math.round(cx + eyeSpan), y: Math.round(eyeY) },
    mouth: { x: Math.round(cx), y: Math.round(mouthY) },
    neck: { x: Math.round(cx), y: Math.round(neckY) },
    torsoCenter: { x: Math.round(cx), y: Math.round(torsoY) },
    pelvis: { x: Math.round(cx), y: Math.round(pelvisY) }
  }

  const hairSample = sampleAverageRgb(data, width, height, {
    x: cx - bounds.width * 0.28,
    y: bounds.y,
    width: bounds.width * 0.56,
    height: bounds.height * 0.18
  })
  const bodySample = sampleAverageRgb(data, width, height, {
    x: cx - bounds.width * 0.25,
    y: bounds.y + bounds.height * 0.48,
    width: bounds.width * 0.5,
    height: bounds.height * 0.32
  })
  const palette = {
    hair: hairSample,
    body: bodySample,
    skin: { r: 252, g: 229, b: 215 },
    iris: tintRgb(hairSample, 0.72),
    accent: { r: 224, g: 122, b: 112 }
  }

  const decoded = { rgba: data, width, height, bounds, landmarks, palette }
  if (canCache) sourceDecodeCache.set(sourcePngBuffer, decoded)
  return decoded
}

const createRigProviderBridge = () => ({
  async detectLandmarks({ sourcePngBuffer, canvas, signal }) {
    if (signal?.aborted) throw new Error('Landmark detection aborted')
    const { landmarks } = await derivePaletteAndLandmarks(sourcePngBuffer, canvas)
    if (signal?.aborted) throw new Error('Landmark detection aborted')
    return landmarks
  },

  async decomposeSingleHopLayers({ sourcePngBuffer, canvas, landmarks: providedLandmarks, signal }) {
    if (signal?.aborted) throw new Error('Single-hop layer decomposition aborted')
    const info = await derivePaletteAndLandmarks(sourcePngBuffer, canvas)
    if (signal?.aborted) throw new Error('Single-hop layer decomposition aborted')
    const width = canvas?.width || info.width
    const height = canvas?.height || info.height
    const bounds = info.bounds
    const landmarks = {
      ...info.landmarks,
      ...(providedLandmarks && typeof providedLandmarks === 'object' ? providedLandmarks : {})
    }
    const { palette } = info

    const bodyW = Math.max(64, Math.round(bounds.width * 0.58))
    const bodyH = Math.max(64, Math.round(bounds.height * 0.52))
    const bodyX = clamp(Math.round(landmarks.torsoCenter.x - bodyW / 2), 0, Math.max(0, width - bodyW))
    const bodyY = clamp(Math.round(landmarks.neck.y - bodyH * 0.08), 0, Math.max(0, height - bodyH))

    const backHairW = Math.max(84, Math.round(width * 0.42))
    const backHairH = Math.max(88, Math.round(height * 0.48))
    const backHairX = clamp(Math.round(landmarks.headCenter.x - backHairW / 2), 0, Math.max(0, width - backHairW))
    const backHairY = clamp(Math.round(landmarks.headCenter.y - backHairH * 0.36), 0, Math.max(0, height - backHairH))

    const headW = Math.max(72, Math.round(width * 0.31))
    const headH = Math.max(68, Math.round(height * 0.29))
    const headX = clamp(Math.round(landmarks.headCenter.x - headW / 2), 0, Math.max(0, width - headW))
    const headY = clamp(Math.round(landmarks.headCenter.y - headH / 2), 0, Math.max(0, height - headH))

    const croppedBody = await extractFeatheredCrop({
      sourcePngBuffer,
      rgba: info.rgba,
      width,
      height,
      x: bodyX,
      y: bodyY,
      w: bodyW,
      h: bodyH,
      featherPx: 6
    })
    if (signal?.aborted) throw new Error('Single-hop layer decomposition aborted')
    const bodyPng = croppedBody.opaqueRatio >= 0.15
      ? croppedBody.pngBuffer
      : await renderSvgPart(
        bodyW,
        bodyH,
        `<path d="M ${bodyW * 0.25} ${bodyH * 0.06} L ${bodyW * 0.75} ${bodyH * 0.06} L ${bodyW * 0.92} ${bodyH * 0.94} L ${bodyW * 0.08} ${bodyH * 0.94} Z" fill="${rgbHex(palette.body)}" stroke="${rgbHex(tintRgb(palette.body, 0.7))}" stroke-width="4"/>`
      )

    const [backHairPng, facePng, facialLayers] = await Promise.all([
      renderSvgPart(
        backHairW,
        backHairH,
        `<ellipse cx="${backHairW / 2}" cy="${backHairH * 0.44}" rx="${backHairW * 0.42}" ry="${backHairH * 0.42}" fill="${rgbHex(tintRgb(palette.hair, 0.88))}"/>`
      ),
      renderSvgPart(
        headW,
        headH,
        `<ellipse cx="${headW / 2}" cy="${headH / 2}" rx="${headW * 0.45}" ry="${headH * 0.44}" fill="${rgbHex(palette.skin)}" stroke="#6d4c3d" stroke-width="3"/><ellipse cx="${headW * 0.24}" cy="${headH * 0.62}" rx="${headW * 0.09}" ry="${headH * 0.05}" fill="#f28482" opacity="0.45"/><ellipse cx="${headW * 0.76}" cy="${headH * 0.62}" rx="${headW * 0.09}" ry="${headH * 0.05}" fill="#f28482" opacity="0.45"/>`
      ),
      buildFacialRefinementLayers({ landmarks, canvas: { width, height }, palette })
    ])

    return {
      layers: [
        { id: 'back_hair', name: 'back_hair', role: 'back_hair', x: backHairX, y: backHairY, width: backHairW, height: backHairH, zIndex: 0, pngBuffer: backHairPng },
        { id: 'body', name: 'body', role: 'body', x: bodyX, y: bodyY, width: bodyW, height: bodyH, zIndex: 1, pngBuffer: bodyPng },
        { id: 'face', name: 'face', role: 'face', x: headX, y: headY, width: headW, height: headH, zIndex: 5, pngBuffer: facePng },
        ...facialLayers.map(({ paletteSkin: _ignored, ...layer }) => layer)
      ]
    }
  },

  async refineFacialLayers({ sourcePngBuffer, canvas, landmarks: providedLandmarks, signal }) {
    if (signal?.aborted) throw new Error('Facial refinement aborted')
    const info = await derivePaletteAndLandmarks(sourcePngBuffer, canvas)
    if (signal?.aborted) throw new Error('Facial refinement aborted')
    const width = canvas?.width || info.width
    const height = canvas?.height || info.height
    const landmarks = {
      ...info.landmarks,
      ...(providedLandmarks && typeof providedLandmarks === 'object' ? providedLandmarks : {})
    }
    const facialLayers = await buildFacialRefinementLayers({ landmarks, canvas: { width, height }, palette: info.palette })
    return {
      landmarks,
      layers: facialLayers.map(({ paletteSkin: _ignored, ...layer }) => layer)
    }
  }
})

module.exports = {
  createRigProviderBridge
}
