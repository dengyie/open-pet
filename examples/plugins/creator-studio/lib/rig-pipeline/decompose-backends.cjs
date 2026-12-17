const fs = require('fs')
const sharp = require('sharp')
const { parseMinimalPsd, readLayeredPngDirectory } = require('./psd-layer-reader.cjs')
const { classifyLayerRole } = require('../../../../../packages/shared/runtime/rig/auto-rigger.cjs')

const computeAlphaBboxFromRgba = (rgbaData, width, height) => {
  const w = Math.max(1, Math.round(Number(width) || 1))
  const h = Math.max(1, Math.round(Number(height) || 1))
  if (!rgbaData || rgbaData.length < w * h * 4) {
    return { x: 0, y: 0, width: w, height: h }
  }
  let minX = w
  let minY = h
  let maxX = -1
  let maxY = -1
  for (let y = 0; y < h; y += 1) {
    const rowOffset = y * w * 4
    for (let x = 0; x < w; x += 1) {
      if (rgbaData[rowOffset + x * 4 + 3] > 16) {
        if (x < minX) minX = x
        if (x > maxX) maxX = x
        if (y < minY) minY = y
        if (y > maxY) maxY = y
      }
    }
  }
  if (maxX < minX || maxY < minY) {
    return { x: 0, y: 0, width: w, height: h }
  }
  const bw = maxX - minX + 1
  const bh = maxY - minY + 1
  if (bw < 2 && bh < 2 && (w > 4 || h > 4)) {
    return { x: 0, y: 0, width: w, height: h }
  }
  return { x: minX, y: minY, width: bw, height: bh }
}

/**
 * Computes a binary 2D alpha occupancy grid over an RGBA pixel buffer and dilates occupied cells by 1 Moore neighbor.
 * @param {Uint8Array|Buffer} rgbaData
 * @param {number} width
 * @param {number} height
 * @param {number} [cols=8]
 * @param {number} [rows=8]
 * @returns {{ cols: number, rows: number, cells: number[] }}
 */
const computeAlphaOccupancyGrid = (rgbaData, width, height, cols = 8, rows = 8) => {
  const c = Math.max(1, Math.round(Number(cols) || 8))
  const r = Math.max(1, Math.round(Number(rows) || 8))
  const w = Math.max(1, Math.round(Number(width) || 1))
  const h = Math.max(1, Math.round(Number(height) || 1))
  if (!rgbaData || rgbaData.length < w * h * 4) {
    return { cols: c, rows: r, cells: new Array(c * r).fill(1) }
  }

  const rawCells = new Uint8Array(c * r)
  let anyOpaque = false
  for (let y = 0; y < h; y += 1) {
    const rowOffset = y * w * 4
    const row0 = Math.min(r - 1, Math.max(0, Math.floor((y * r) / h)))
    const row1 = Math.min(r - 1, Math.max(row0, Math.ceil(((y + 1) * r) / h) - 1))
    for (let x = 0; x < w; x += 1) {
      if (rgbaData[rowOffset + x * 4 + 3] > 16) {
        anyOpaque = true
        const col0 = Math.min(c - 1, Math.max(0, Math.floor((x * c) / w)))
        const col1 = Math.min(c - 1, Math.max(col0, Math.ceil(((x + 1) * c) / w) - 1))
        for (let ry = row0; ry <= row1; ry += 1) {
          for (let cx = col0; cx <= col1; cx += 1) {
            rawCells[ry * c + cx] = 1
          }
        }
      }
    }
  }

  if (!anyOpaque) {
    return { cols: c, rows: r, cells: new Array(c * r).fill(1) }
  }

  const dilated = new Array(c * r).fill(0)
  for (let ry = 0; ry < r; ry += 1) {
    for (let cx = 0; cx < c; cx += 1) {
      if (!rawCells[ry * c + cx]) continue
      const yMin = Math.max(0, ry - 1)
      const yMax = Math.min(r - 1, ry + 1)
      const xMin = Math.max(0, cx - 1)
      const xMax = Math.min(c - 1, cx + 1)
      for (let ny = yMin; ny <= yMax; ny += 1) {
        for (let nx = xMin; nx <= xMax; nx += 1) {
          dilated[ny * c + nx] = 1
        }
      }
    }
  }
  return { cols: c, rows: r, cells: dilated }
}

const computeAlphaBboxFromPng = async (pngBuffer, fallbackWidth = 1, fallbackHeight = 1) => {
  const { data, info } = await sharp(pngBuffer).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  const metaW = info?.width || fallbackWidth
  const metaH = info?.height || fallbackHeight
  return {
    width: metaW,
    height: metaH,
    alphaBbox: computeAlphaBboxFromRgba(data, metaW, metaH),
    alphaGrid: computeAlphaOccupancyGrid(data, metaW, metaH)
  }
}

const renderSvgLayer = async ({ width, height, svgBody }) => {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${svgBody}</svg>`
  return sharp(Buffer.from(svg)).png().toBuffer()
}

const buildFixtureMascotLayers = async () => {
  const specs = [
    { id: 'back_hair', role: 'back_hair', x: 146, y: 80, width: 220, height: 260, svg: '<ellipse cx="110" cy="130" rx="92" ry="118" fill="#5c4d7d"/><path d="M22 140 Q15 245 45 255 L175 255 Q205 245 198 140 Z" fill="#4f416c"/>' },
    { id: 'tail', role: 'tail', x: 118, y: 292, width: 110, height: 120, svg: '<path d="M98 92 Q25 102 18 42 Q14 14 40 20 Q52 72 102 68 Z" fill="#f7b267" stroke="#6d4c3d" stroke-width="5"/>' },
    { id: 'leg_l', role: 'leg_l', x: 204, y: 360, width: 46, height: 96, svg: '<rect x="8" y="4" width="30" height="84" rx="14" fill="#ffe5d9" stroke="#6d4c3d" stroke-width="4"/><ellipse cx="23" cy="82" rx="18" ry="11" fill="#3d405b"/>' },
    { id: 'leg_r', role: 'leg_r', x: 262, y: 360, width: 46, height: 96, svg: '<rect x="8" y="4" width="30" height="84" rx="14" fill="#ffe5d9" stroke="#6d4c3d" stroke-width="4"/><ellipse cx="23" cy="82" rx="18" ry="11" fill="#3d405b"/>' },
    { id: 'body', role: 'body', x: 184, y: 242, width: 144, height: 146, svg: '<path d="M36 12 L108 12 L134 134 L10 134 Z" fill="#729ea1" stroke="#3d405b" stroke-width="5"/><polygon points="72,14 54,48 90,48" fill="#f4f1de"/><circle cx="72" cy="58" r="7" fill="#e07a5f"/>' },
    { id: 'arm_l', role: 'arm_l', x: 144, y: 248, width: 52, height: 110, svg: '<rect x="12" y="6" width="28" height="94" rx="14" fill="#729ea1" stroke="#3d405b" stroke-width="4"/><circle cx="26" cy="96" r="11" fill="#ffe5d9"/>' },
    { id: 'arm_r', role: 'arm_r', x: 316, y: 248, width: 52, height: 110, svg: '<rect x="12" y="6" width="28" height="94" rx="14" fill="#729ea1" stroke="#3d405b" stroke-width="4"/><circle cx="26" cy="96" r="11" fill="#ffe5d9"/>' },
    { id: 'ear_l', role: 'ear_l', x: 162, y: 66, width: 56, height: 70, svg: '<polygon points="10,64 20,6 52,44" fill="#f7b267" stroke="#6d4c3d" stroke-width="4"/><polygon points="18,56 23,20 44,44" fill="#f4a261"/>' },
    { id: 'ear_r', role: 'ear_r', x: 294, y: 66, width: 56, height: 70, svg: '<polygon points="46,64 36,6 4,44" fill="#f7b267" stroke="#6d4c3d" stroke-width="4"/><polygon points="38,56 33,20 12,44" fill="#f4a261"/>' },
    { id: 'face', role: 'face', x: 176, y: 98, width: 160, height: 152, svg: '<ellipse cx="80" cy="78" rx="72" ry="68" fill="#ffe5d9" stroke="#6d4c3d" stroke-width="5"/><ellipse cx="38" cy="96" rx="14" ry="7" fill="#f28482" opacity="0.45"/><ellipse cx="122" cy="96" rx="14" ry="7" fill="#f28482" opacity="0.45"/>' },
    { id: 'eye_l', role: 'eye_l', x: 198, y: 152, width: 42, height: 34, svg: '<ellipse cx="21" cy="17" rx="17" ry="13" fill="#ffffff" stroke="#3d405b" stroke-width="4"/>' },
    { id: 'eye_r', role: 'eye_r', x: 272, y: 152, width: 42, height: 34, svg: '<ellipse cx="21" cy="17" rx="17" ry="13" fill="#ffffff" stroke="#3d405b" stroke-width="4"/>' },
    { id: 'pupil_l', role: 'pupil_l', x: 207, y: 157, width: 24, height: 24, svg: '<circle cx="12" cy="12" r="9" fill="#3d405b"/><circle cx="15" cy="9" r="3.2" fill="#ffffff"/>' },
    { id: 'pupil_r', role: 'pupil_r', x: 281, y: 157, width: 24, height: 24, svg: '<circle cx="12" cy="12" r="9" fill="#3d405b"/><circle cx="15" cy="9" r="3.2" fill="#ffffff"/>' },
    { id: 'mouth', role: 'mouth', x: 236, y: 204, width: 40, height: 24, svg: '<path d="M6 8 Q20 20 34 8" fill="#e07a5f" stroke="#6d4c3d" stroke-width="3.5" stroke-linecap="round"/>' },
    { id: 'front_hair', role: 'front_hair', x: 168, y: 84, width: 176, height: 96, svg: '<path d="M8 76 Q14 14 88 10 Q162 14 168 76 Q142 36 122 68 Q98 28 74 68 Q46 32 8 76 Z" fill="#6d597a" stroke="#3d405b" stroke-width="4"/>' }
  ]

  const layers = []
  for (let i = 0; i < specs.length; i += 1) {
    const s = specs[i]
    const pngBuffer = await renderSvgLayer({ width: s.width, height: s.height, svgBody: s.svg })
    const { alphaBbox, alphaGrid } = await computeAlphaBboxFromPng(pngBuffer, s.width, s.height)
    layers.push({
      id: s.id,
      name: s.id,
      role: s.role,
      x: s.x,
      y: s.y,
      width: s.width,
      height: s.height,
      alphaBbox,
      alphaGrid,
      zIndex: i,
      pngBuffer
    })
  }

  return {
    backend: 'fixture',
    canvas: { width: 512, height: 512 },
    landmarks: {
      headCenter: { x: 256, y: 174 },
      eyeL: { x: 219, y: 169 },
      eyeR: { x: 293, y: 169 },
      mouth: { x: 256, y: 216 },
      neck: { x: 256, y: 244 },
      torsoCenter: { x: 256, y: 315 },
      pelvis: { x: 256, y: 365 }
    },
    layers
  }
}

const assertSafeWorkerUrl = (rawUrl) => {
  let parsed
  try {
    parsed = new URL(String(rawUrl || ''))
  } catch (_) {
    throw new Error('see-through worker URL is invalid')
  }
  if (!['http:', 'https:'].includes(parsed.protocol)) {
    throw new Error('see-through worker URL must use http or https')
  }
  return parsed.toString()
}

const VALID_BLEND_MODES = new Set(['normal', 'multiply', 'screen', 'add'])

const normalizeBlendMode = (blendMode) => {
  const b = typeof blendMode === 'string' ? blendMode.trim().toLowerCase() : ''
  return VALID_BLEND_MODES.has(b) ? b : 'normal'
}

const normalizeWorkerLayers = async (payload, canvasWidth, canvasHeight) => {
  const rawLayers = Array.isArray(payload?.layers) ? payload.layers : []
  if (!rawLayers.length) throw new Error('Layer decomposition returned empty layers')
  const layers = []
  const usedIds = new Set()
  for (let i = 0; i < rawLayers.length; i += 1) {
    const entry = rawLayers[i]
    const rawName = String(entry.name || entry.id || `layer_${i}`)
    const role = entry.role || classifyLayerRole(rawName)
    const sanitizedBase = String(entry.id || entry.name || '')
      .replace(/[^a-zA-Z0-9_-]+/g, '_')
      .replace(/^_+|_+$/g, '')
    const seed = sanitizedBase || (role !== 'accessory' ? role : `layer_${i}`)
    let id = seed
    if (usedIds.has(id)) {
      let suffix = 1
      while (usedIds.has(`${seed}_${suffix}`)) suffix += 1
      id = `${seed}_${suffix}`
    }
    usedIds.add(id)

    let pngBuffer
    if (Buffer.isBuffer(entry.pngBuffer)) {
      pngBuffer = entry.pngBuffer
    } else if (typeof entry.pngBase64 === 'string' && entry.pngBase64) {
      pngBuffer = Buffer.from(entry.pngBase64, 'base64')
    } else if (Buffer.isBuffer(entry.rgbaBuffer) && entry.width && entry.height) {
      pngBuffer = await sharp(entry.rgbaBuffer, {
        raw: { width: entry.width, height: entry.height, channels: 4 }
      }).png().toBuffer()
    } else {
      throw new Error(`Decomposed layer "${id}" is missing image bytes`)
    }
    const { width: metaWidth, height: metaHeight, alphaBbox, alphaGrid } = await computeAlphaBboxFromPng(
      pngBuffer,
      entry.width ?? canvasWidth,
      entry.height ?? canvasHeight
    )
    layers.push({
      id,
      name: entry.name || id,
      role,
      x: Number(entry.x ?? entry.left ?? 0),
      y: Number(entry.y ?? entry.top ?? 0),
      width: Number(entry.width ?? metaWidth ?? canvasWidth),
      height: Number(entry.height ?? metaHeight ?? canvasHeight),
      alphaBbox,
      alphaGrid,
      zIndex: Number(entry.zIndex ?? i),
      opacity: Number(entry.opacity ?? 1),
      visible: entry.visible !== false,
      blendMode: normalizeBlendMode(entry.blendMode),
      ...(entry.clipping ? { clipping: true } : {}),
      ...(typeof entry.clippingBaseName === 'string' && entry.clippingBaseName ? { clippingBaseName: entry.clippingBaseName } : {}),
      ...(Array.isArray(entry.clippingMask) ? { clippingMask: entry.clippingMask } : {}),
      pngBuffer
    })
  }
  return layers
}

const runSeeThroughHttpDecompose = async ({ sourcePngBuffer, workerConfig = {}, signal }) => {
  const endpoint = assertSafeWorkerUrl(workerConfig.endpointUrl)
  const fetchImpl = workerConfig.fetchImpl || globalThis.fetch
  if (typeof fetchImpl !== 'function') throw new Error('fetch implementation is required for see-through-http')

  const timeoutMs = Number(workerConfig.timeoutMs)
  const timeoutSignal = Number.isFinite(timeoutMs) && timeoutMs > 0
    ? AbortSignal.timeout(Math.min(600000, Math.max(1000, Math.round(timeoutMs))))
    : null
  const requestSignal = signal && timeoutSignal
    ? AbortSignal.any([signal, timeoutSignal])
    : (signal || timeoutSignal || undefined)

  const headers = { 'content-type': 'application/json' }
  if (workerConfig.bearerToken) headers.authorization = `Bearer ${workerConfig.bearerToken}`
  const response = await fetchImpl(endpoint, {
    method: 'POST',
    headers,
    signal: requestSignal,
    body: JSON.stringify({
      imageBase64: sourcePngBuffer.toString('base64'),
      maxLayers: Number(workerConfig.maxLayers || 23)
    })
  })
  if (!response.ok) {
    throw new Error(`See-through worker HTTP ${response.status}`)
  }
  const data = await response.json()
  const canvasWidth = Number(data?.canvas?.width || 512)
  const canvasHeight = Number(data?.canvas?.height || 512)
  return {
    backend: 'see-through-http',
    canvas: { width: canvasWidth, height: canvasHeight },
    landmarks: data.landmarks || {},
    layers: await normalizeWorkerLayers(data, canvasWidth, canvasHeight)
  }
}

const runApiMultiscaleDecompose = async ({ sourcePngBuffer, providerBridge, signal }) => {
  if (!providerBridge || typeof providerBridge.detectLandmarks !== 'function' || typeof providerBridge.decomposeSingleHopLayers !== 'function') {
    throw new Error('api-multiscale backend requires providerBridge.detectLandmarks and decomposeSingleHopLayers')
  }
  const meta = await sharp(sourcePngBuffer).metadata()
  const canvas = { width: meta.width || 512, height: meta.height || 512 }
  const landmarks = await providerBridge.detectLandmarks({ sourcePngBuffer, canvas, signal })
  if (signal?.aborted) throw new Error('Layer decomposition aborted')
  const partResponse = await providerBridge.decomposeSingleHopLayers({ sourcePngBuffer, canvas, landmarks, signal })
  const layers = await normalizeWorkerLayers(partResponse, canvas.width, canvas.height)
  return {
    backend: 'api-multiscale',
    canvas,
    landmarks: landmarks || {},
    layers
  }
}

const runPsdOrDirectoryImport = async ({ psdPath, layersDir }) => {
  if (psdPath) {
    const parsed = parseMinimalPsd(fs.readFileSync(psdPath))
    const visibleByOrigIndex = new Map()
    const visibleEntries = []
    parsed.layers.forEach((l, origIdx) => {
      if (l.visible === false || l.effectiveVisible === false) return
      visibleByOrigIndex.set(origIdx, visibleEntries.length)
      visibleEntries.push(l)
    })
    const converted = await normalizeWorkerLayers({
      layers: visibleEntries.map((l, idx) => ({
        id: l.name,
        name: l.name,
        left: l.left,
        top: l.top,
        width: l.width,
        height: l.height,
        opacity: l.opacity,
        visible: l.visible,
        blendMode: l.blendMode,
        clipping: l.clipping,
        clippingBaseName: l.clippingBaseName,
        zIndex: idx,
        rgbaBuffer: l.rgbaBuffer
      }))
    }, parsed.width, parsed.height)

    // Resolve exact clippingMask base part ID via original PSD index when available
    for (let idx = 0; idx < visibleEntries.length; idx += 1) {
      const src = visibleEntries[idx]
      if (src.clipping && Number.isInteger(src.clippingBaseIndex) && src.clippingBaseIndex >= 0) {
        const baseVisIdx = visibleByOrigIndex.get(src.clippingBaseIndex)
        if (baseVisIdx !== undefined && converted[baseVisIdx] && converted[baseVisIdx].id !== converted[idx].id) {
          converted[idx].clippingMask = [converted[baseVisIdx].id]
        }
      }
    }

    return {
      backend: 'psd-import',
      canvas: { width: parsed.width, height: parsed.height },
      landmarks: {},
      layers: converted
    }
  }
  if (layersDir) {
    const parsed = await readLayeredPngDirectory(layersDir)
    const layers = []
    for (const l of parsed.layers) {
      let alphaBbox = l.alphaBbox
      let alphaGrid = l.alphaGrid
      if (!alphaBbox || !alphaGrid) {
        if (Buffer.isBuffer(l.rgbaBuffer) && l.rgbaBuffer.length === l.width * l.height * 4) {
          if (!alphaBbox) alphaBbox = computeAlphaBboxFromRgba(l.rgbaBuffer, l.width, l.height)
          if (!alphaGrid) alphaGrid = computeAlphaOccupancyGrid(l.rgbaBuffer, l.width, l.height)
        } else if (Buffer.isBuffer(l.pngBuffer)) {
          const alphaMetrics = await computeAlphaBboxFromPng(l.pngBuffer, l.width, l.height)
          if (!alphaBbox) alphaBbox = alphaMetrics.alphaBbox
          if (!alphaGrid) alphaGrid = alphaMetrics.alphaGrid
        }
      }
      layers.push({
        id: l.id,
        name: l.name,
        role: l.role || classifyLayerRole(l.name || l.id),
        x: l.left,
        y: l.top,
        width: l.width,
        height: l.height,
        ...(alphaBbox ? { alphaBbox } : {}),
        ...(alphaGrid ? { alphaGrid } : {}),
        zIndex: l.zIndex,
        opacity: l.opacity,
        visible: l.visible,
        blendMode: normalizeBlendMode(l.blendMode),
        ...(l.clippingBaseName ? { clippingBaseName: l.clippingBaseName } : {}),
        ...(Array.isArray(l.clippingMask) ? { clippingMask: l.clippingMask } : {}),
        pngBuffer: l.pngBuffer
      })
    }
    return {
      backend: 'psd-import',
      canvas: { width: parsed.width, height: parsed.height },
      landmarks: {},
      layers
    }
  }
  throw new Error('psd-import backend requires psdPath or layersDir')
}

const decomposeCharacterToLayers = async ({
  backend = 'fixture',
  sourceImagePath = '',
  psdPath = '',
  layersDir = '',
  workerConfig = {},
  providerBridge = null,
  signal = null
} = {}) => {
  if (signal?.aborted) throw new Error('Layer decomposition aborted')

  if (backend === 'fixture') {
    return buildFixtureMascotLayers()
  }
  if (backend === 'psd-import') {
    return runPsdOrDirectoryImport({ psdPath, layersDir })
  }

  if (!sourceImagePath || !fs.existsSync(sourceImagePath)) {
    throw new Error(`Source portrait does not exist: ${sourceImagePath}`)
  }
  const sourcePngBuffer = await sharp(sourceImagePath).ensureAlpha().png().toBuffer()

  if (backend === 'see-through-http') {
    return runSeeThroughHttpDecompose({ sourcePngBuffer, workerConfig, signal })
  }
  if (backend === 'api-multiscale') {
    return runApiMultiscaleDecompose({ sourcePngBuffer, providerBridge, signal })
  }
  if (backend === 'hybrid-quality') {
    const base = await runSeeThroughHttpDecompose({ sourcePngBuffer, workerConfig, signal })
    if (signal?.aborted) throw new Error('Layer decomposition aborted')
    if (providerBridge?.refineFacialLayers) {
      const refinement = await providerBridge.refineFacialLayers({
        sourcePngBuffer,
        canvas: base.canvas,
        landmarks: base.landmarks,
        existingLayerIds: base.layers.map((l) => l.id),
        signal
      })
      const extraLayers = refinement?.layers ? await normalizeWorkerLayers(refinement, base.canvas.width, base.canvas.height) : []
      const byId = new Map(base.layers.map((l) => [l.id, l]))
      for (const layer of extraLayers) byId.set(layer.id, layer)
      base.layers = Array.from(byId.values()).sort((a, b) => a.zIndex - b.zIndex)
      if (refinement?.landmarks) base.landmarks = { ...base.landmarks, ...refinement.landmarks }
    }
    base.backend = 'hybrid-quality'
    return base
  }

  throw new Error(`Unsupported decomposeBackend: ${backend}`)
}

module.exports = {
  buildFixtureMascotLayers,
  computeAlphaBboxFromRgba,
  computeAlphaOccupancyGrid,
  decomposeCharacterToLayers,
  normalizeWorkerLayers
}
