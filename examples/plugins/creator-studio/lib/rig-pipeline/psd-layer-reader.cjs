const fs = require('fs')
const path = require('path')
const zlib = require('zlib')
const sharp = require('sharp')

const BLEND_MODE_BY_PSD_KEY = {
  norm: 'normal',
  'mul ': 'multiply',
  scrn: 'screen',
  lddg: 'add',
  'add ': 'add'
}

const PSD_KEY_BY_BLEND_MODE = {
  normal: 'norm',
  multiply: 'mul ',
  screen: 'scrn',
  add: 'lddg'
}

const normalizePsdBlendMode = (rawKey) => BLEND_MODE_BY_PSD_KEY[String(rawKey || '')] || 'normal'

const resolvePsdBlendKey = (blendMode) => {
  if (!blendMode) return 'norm'
  const raw = String(blendMode)
  if (raw.length === 4 && (BLEND_MODE_BY_PSD_KEY[raw] || raw === 'pass' || raw === 'over')) {
    return raw
  }
  return PSD_KEY_BY_BLEND_MODE[raw.trim().toLowerCase()] || 'norm'
}

const encodePackBitsRow = (row) => {
  const chunks = []
  let i = 0
  while (i < row.length) {
    let runLen = 1
    while (i + runLen < row.length && runLen < 128 && row[i + runLen] === row[i]) {
      runLen += 1
    }
    if (runLen >= 3) {
      chunks.push(Buffer.from([(257 - runLen) & 0xff, row[i]]))
      i += runLen
      continue
    }
    const litStart = i
    let litLen = 0
    while (i + litLen < row.length && litLen < 128) {
      if (i + litLen + 2 < row.length && row[i + litLen] === row[i + litLen + 1] && row[i + litLen] === row[i + litLen + 2]) {
        break
      }
      litLen += 1
    }
    if (litLen === 0) litLen = 1
    const block = Buffer.alloc(1 + litLen)
    block[0] = litLen - 1
    row.copy(block, 1, litStart, litStart + litLen)
    chunks.push(block)
    i += litLen
  }
  return Buffer.concat(chunks)
}

const encodeChannelBytes = (rawChannel, width, height, compression = 0) => {
  if (compression === 1) {
    const header = Buffer.alloc(2 + height * 2)
    header.writeUInt16BE(1, 0)
    const rows = []
    for (let y = 0; y < height; y += 1) {
      const encodedRow = encodePackBitsRow(rawChannel.subarray(y * width, (y + 1) * width))
      header.writeUInt16BE(encodedRow.length, 2 + y * 2)
      rows.push(encodedRow)
    }
    return Buffer.concat([header, ...rows])
  }
  if (compression === 2) {
    const deflated = zlib.deflateSync(rawChannel)
    const header = Buffer.alloc(2)
    header.writeUInt16BE(2, 0)
    return Buffer.concat([header, deflated])
  }
  if (compression === 3) {
    const predicted = Buffer.alloc(rawChannel.length)
    for (let y = 0; y < height; y += 1) {
      const rowStart = y * width
      if (rowStart >= rawChannel.length) break
      predicted[rowStart] = rawChannel[rowStart]
      for (let x = 1; x < width; x += 1) {
        predicted[rowStart + x] = (rawChannel[rowStart + x] - rawChannel[rowStart + x - 1]) & 0xff
      }
    }
    const deflated = zlib.deflateSync(predicted)
    const header = Buffer.alloc(2)
    header.writeUInt16BE(3, 0)
    return Buffer.concat([header, deflated])
  }
  const header = Buffer.alloc(2)
  header.writeUInt16BE(0, 0)
  return Buffer.concat([header, rawChannel])
}

const decodePackBits = (src, offset, byteCount, expectedLength) => {
  const out = Buffer.alloc(expectedLength)
  let inPos = offset
  const endPos = offset + byteCount
  let outPos = 0
  while (inPos < endPos && outPos < expectedLength) {
    const header = src.readInt8(inPos)
    inPos += 1
    if (header >= 0) {
      const count = Math.min(header + 1, endPos - inPos, expectedLength - outPos)
      src.copy(out, outPos, inPos, inPos + count)
      inPos += count
      outPos += count
    } else if (header > -128) {
      const count = Math.min(1 - header, expectedLength - outPos)
      if (inPos >= endPos) break
      const val = src[inPos]
      inPos += 1
      out.fill(val, outPos, outPos + count)
      outPos += count
    }
  }
  return out
}

const decodeChannelBytes = (buf, offset, dataLength, width, height) => {
  const expected = width * height
  if (expected <= 0 || dataLength < 2 || offset + 2 > buf.length) {
    return Buffer.alloc(Math.max(0, expected))
  }
  const compression = buf.readUInt16BE(offset)
  if (compression === 0) {
    const out = Buffer.alloc(expected)
    buf.copy(out, 0, offset + 2, Math.min(buf.length, offset + dataLength, offset + 2 + expected))
    return out
  }
  if (compression === 1) {
    const lineLengths = []
    let pos = offset + 2
    for (let y = 0; y < height; y += 1) {
      lineLengths.push(buf.readUInt16BE(pos))
      pos += 2
    }
    const out = Buffer.alloc(expected)
    let outOffset = 0
    for (let y = 0; y < height; y += 1) {
      const lineBytes = lineLengths[y]
      const decoded = decodePackBits(buf, pos, lineBytes, width)
      decoded.copy(out, outOffset)
      pos += lineBytes
      outOffset += width
    }
    return out
  }
  if (compression === 2) {
    const compressedEnd = Math.min(buf.length, offset + dataLength)
    const inflated = zlib.inflateSync(buf.subarray(offset + 2, compressedEnd))
    if (inflated.length === expected) return inflated
    const out = Buffer.alloc(expected)
    inflated.copy(out, 0, 0, Math.min(expected, inflated.length))
    return out
  }
  if (compression === 3) {
    const compressedEnd = Math.min(buf.length, offset + dataLength)
    const inflated = zlib.inflateSync(buf.subarray(offset + 2, compressedEnd))
    const out = Buffer.alloc(expected)
    for (let y = 0; y < height; y += 1) {
      const rowStart = y * width
      if (rowStart >= inflated.length) break
      out[rowStart] = inflated[rowStart]
      const rowEnd = Math.min(width, inflated.length - rowStart)
      for (let x = 1; x < rowEnd; x += 1) {
        out[rowStart + x] = (inflated[rowStart + x] + out[rowStart + x - 1]) & 0xff
      }
    }
    return out
  }
  throw new Error(`Unsupported PSD channel compression mode: ${compression}`)
}

const parseMinimalPsd = (buffer) => {
  if (!Buffer.isBuffer(buffer) || buffer.length < 34) {
    throw new Error('PSD buffer is empty or truncated')
  }
  if (buffer.toString('ascii', 0, 4) !== '8BPS') {
    throw new Error('Invalid PSD signature')
  }
  const version = buffer.readUInt16BE(4)
  if (version !== 1) throw new Error(`Unsupported PSD version: ${version}`)
  const docHeight = buffer.readUInt32BE(14)
  const docWidth = buffer.readUInt32BE(18)
  const depth = buffer.readUInt16BE(22)
  const colorMode = buffer.readUInt16BE(24)
  if (depth !== 8 || colorMode !== 3) {
    throw new Error(`Only 8-bit RGB PSD files are supported (got depth=${depth}, colorMode=${colorMode})`)
  }

  let offset = 26
  const colorModeLen = buffer.readUInt32BE(offset)
  offset += 4 + colorModeLen
  const imageResourcesLen = buffer.readUInt32BE(offset)
  offset += 4 + imageResourcesLen
  const layerAndMaskLen = buffer.readUInt32BE(offset)
  offset += 4
  if (layerAndMaskLen === 0) {
    return { width: docWidth, height: docHeight, layers: [] }
  }

  const layerInfoLen = buffer.readUInt32BE(offset)
  offset += 4
  if (layerInfoLen === 0) {
    return { width: docWidth, height: docHeight, layers: [] }
  }

  const rawLayerCount = buffer.readInt16BE(offset)
  offset += 2
  const layerCount = Math.abs(rawLayerCount)
  const records = []

  for (let i = 0; i < layerCount; i += 1) {
    const top = buffer.readInt32BE(offset)
    const left = buffer.readInt32BE(offset + 4)
    const bottom = buffer.readInt32BE(offset + 8)
    const right = buffer.readInt32BE(offset + 12)
    const channelCount = buffer.readUInt16BE(offset + 16)
    offset += 18
    const channels = []
    for (let c = 0; c < channelCount; c += 1) {
      const id = buffer.readInt16BE(offset)
      const dataLength = buffer.readUInt32BE(offset + 2)
      channels.push({ id, dataLength })
      offset += 6
    }
    offset += 4 // blend sig '8BIM'
    const rawBlendMode = buffer.toString('ascii', offset, offset + 4)
    offset += 4 // blend key
    const blendMode = normalizePsdBlendMode(rawBlendMode)
    const opacity = buffer.readUInt8(offset)
    const clipping = buffer.readUInt8(offset + 1)
    const flags = buffer.readUInt8(offset + 2)
    const extraLen = buffer.readUInt32BE(offset + 4)
    offset += 8
    const extraEnd = offset + extraLen
    const maskLen = buffer.readUInt32BE(offset)
    offset += 4 + maskLen
    const blendingRangesLen = buffer.readUInt32BE(offset)
    offset += 4 + blendingRangesLen
    const nameLen = buffer.readUInt8(offset)
    let name = buffer.toString('utf8', offset + 1, offset + 1 + nameLen)
    const paddedLen = Math.ceil((1 + nameLen) / 4) * 4
    offset += paddedLen

    let sectionDividerType = null

    // Parse optional 'luni' UTF-16BE name and 'lsct'/'lsdk' section divider extra data blocks
    while (offset + 12 <= extraEnd) {
      const sig = buffer.toString('ascii', offset, offset + 4)
      const key = buffer.toString('ascii', offset + 4, offset + 8)
      const blockLen = buffer.readUInt32BE(offset + 8)
      offset += 12
      const safeBlockLen = Math.min(blockLen, Math.max(0, extraEnd - offset))
      if ((sig === '8BIM' || sig === '8B64') && key === 'luni' && safeBlockLen >= 4) {
        const charCount = buffer.readUInt32BE(offset)
        if (offset + 4 + charCount * 2 <= extraEnd) {
          const utf16 = buffer.subarray(offset + 4, offset + 4 + charCount * 2)
          const swapped = Buffer.alloc(utf16.length)
          for (let p = 0; p + 1 < utf16.length; p += 2) {
            swapped[p] = utf16[p + 1]
            swapped[p + 1] = utf16[p]
          }
          name = swapped.toString('utf16le').replace(/\0+$/, '') || name
        }
      } else if ((sig === '8BIM' || sig === '8B64') && (key === 'lsct' || key === 'lsdk') && safeBlockLen >= 4) {
        sectionDividerType = buffer.readUInt32BE(offset)
      }
      offset += blockLen + (blockLen % 2)
    }
    offset = extraEnd

    records.push({
      name: name || `layer_${i}`,
      left,
      top,
      width: Math.max(0, right - left),
      height: Math.max(0, bottom - top),
      opacity: opacity / 255,
      clipping: Boolean(clipping),
      visible: (flags & 2) === 0,
      blendMode,
      rawBlendMode,
      sectionDividerType,
      channels
    })
  }

  // Resolve folder group visibility inheritance (PSD records are bottom-to-top, so top-to-bottom scan opens on type 1/2 and closes on type 3)
  const groupStack = []
  for (let i = records.length - 1; i >= 0; i -= 1) {
    const rec = records[i]
    if (rec.sectionDividerType === 1 || rec.sectionDividerType === 2) {
      groupStack.push({ name: rec.name, visible: rec.visible })
      continue
    }
    if (rec.sectionDividerType === 3) {
      if (groupStack.length > 0) groupStack.pop()
      continue
    }
    rec.effectiveVisible = rec.visible && groupStack.every((g) => g.visible)
    rec.folderPath = groupStack.map((g) => g.name)
  }

  const layers = []
  let lastNonClippingVisibleName = null
  let lastNonClippingVisibleIndex = -1
  for (const rec of records) {
    const channelBuffers = {}
    for (const ch of rec.channels) {
      if (rec.width > 0 && rec.height > 0 && ch.dataLength >= 2) {
        channelBuffers[ch.id] = decodeChannelBytes(buffer, offset, ch.dataLength, rec.width, rec.height)
      }
      offset += ch.dataLength
    }
    if (rec.sectionDividerType === 1 || rec.sectionDividerType === 2 || rec.sectionDividerType === 3) {
      continue
    }
    if (rec.width <= 0 || rec.height <= 0) continue
    const pixelCount = rec.width * rec.height
    const rgbaBuffer = Buffer.alloc(pixelCount * 4)
    const r = channelBuffers[0]
    const g = channelBuffers[1] || r
    const b = channelBuffers[2] || r
    const a = channelBuffers[-1]
    for (let p = 0; p < pixelCount; p += 1) {
      rgbaBuffer[p * 4] = r ? r[p] : 0
      rgbaBuffer[p * 4 + 1] = g ? g[p] : 0
      rgbaBuffer[p * 4 + 2] = b ? b[p] : 0
      rgbaBuffer[p * 4 + 3] = a ? a[p] : 255
    }

    const effectiveVisible = rec.effectiveVisible !== undefined ? rec.effectiveVisible : rec.visible
    let clippingBaseName = null
    let clippingBaseIndex = -1
    if (rec.clipping) {
      if (lastNonClippingVisibleName) {
        clippingBaseName = lastNonClippingVisibleName
        clippingBaseIndex = lastNonClippingVisibleIndex
      }
    } else if (effectiveVisible) {
      lastNonClippingVisibleName = rec.name
      lastNonClippingVisibleIndex = layers.length
    }

    layers.push({
      name: rec.name,
      left: rec.left,
      top: rec.top,
      width: rec.width,
      height: rec.height,
      opacity: rec.opacity,
      visible: effectiveVisible,
      selfVisible: rec.visible,
      effectiveVisible,
      blendMode: rec.blendMode,
      rawBlendMode: rec.rawBlendMode,
      clipping: rec.clipping,
      clippingBaseName,
      clippingBaseIndex,
      folderPath: rec.folderPath || [],
      rgbaBuffer
    })
  }

  return { width: docWidth, height: docHeight, layers }
}

const writeMinimalPsd = ({ width, height, layers = [] }) => {
  const header = Buffer.alloc(26)
  header.write('8BPS', 0, 'ascii')
  header.writeUInt16BE(1, 4)
  header.writeUInt16BE(4, 12) // RGBA document channels
  header.writeUInt32BE(height, 14)
  header.writeUInt32BE(width, 18)
  header.writeUInt16BE(8, 22)
  header.writeUInt16BE(3, 24) // RGB color mode

  const emptySection = Buffer.alloc(4) // length = 0
  const layerRecords = []
  const channelPayloads = []

  for (const layer of layers) {
    const isDivider = layer.sectionDividerType === 1 || layer.sectionDividerType === 2 || layer.sectionDividerType === 3
    const emptyDivider = isDivider && (!layer.rgbaBuffer || !layer.width || !layer.height)
    const lw = emptyDivider ? 0 : Math.max(1, Math.round(layer.width))
    const lh = emptyDivider ? 0 : Math.max(1, Math.round(layer.height))
    const left = emptyDivider ? 0 : Math.round(layer.left || 0)
    const top = emptyDivider ? 0 : Math.round(layer.top || 0)
    const pixelCount = lw * lh
    const rgba = layer.rgbaBuffer
    const compression = Number.isInteger(layer.compression) ? layer.compression : 0

    const chIds = [-1, 0, 1, 2]
    const chPerLayer = []
    for (const chId of chIds) {
      if (emptyDivider) {
        const buf = Buffer.alloc(2)
        buf.writeUInt16BE(0, 0)
        channelPayloads.push(buf)
        chPerLayer.push({ id: chId, len: buf.length })
        continue
      }
      const rawChannel = Buffer.alloc(pixelCount)
      const srcOffset = chId === -1 ? 3 : chId
      for (let p = 0; p < pixelCount; p += 1) {
        rawChannel[p] = rgba[p * 4 + srcOffset] ?? (chId === -1 ? 255 : 0)
      }
      const buf = encodeChannelBytes(rawChannel, lw, lh, compression)
      channelPayloads.push(buf)
      chPerLayer.push({ id: chId, len: buf.length })
    }

    const fullName = String(layer.name || 'layer')
    const nameBytes = Buffer.from(fullName.slice(0, 255), 'utf8').subarray(0, 255)
    const paddedNameLen = Math.ceil((1 + nameBytes.length) / 4) * 4
    const nameBlock = Buffer.alloc(paddedNameLen)
    nameBlock.writeUInt8(nameBytes.length, 0)
    nameBytes.copy(nameBlock, 1)

    const extraBlocks = []
    if (/[^\x00-\x7F]/.test(fullName) || layer.forceLuni) {
      const utf16le = Buffer.from(fullName, 'utf16le')
      const utf16be = Buffer.alloc(utf16le.length)
      for (let idx = 0; idx + 1 < utf16le.length; idx += 2) {
        utf16be[idx] = utf16le[idx + 1]
        utf16be[idx + 1] = utf16le[idx]
      }
      const luniLen = 4 + utf16be.length
      const luniBlock = Buffer.alloc(12 + luniLen)
      luniBlock.write('8BIM', 0, 'ascii')
      luniBlock.write('luni', 4, 'ascii')
      luniBlock.writeUInt32BE(luniLen, 8)
      luniBlock.writeUInt32BE(fullName.length, 12)
      utf16be.copy(luniBlock, 16)
      extraBlocks.push(luniBlock)
    }
    if (isDivider) {
      const lsctBlock = Buffer.alloc(16)
      lsctBlock.write('8BIM', 0, 'ascii')
      lsctBlock.write('lsct', 4, 'ascii')
      lsctBlock.writeUInt32BE(4, 8)
      lsctBlock.writeUInt32BE(layer.sectionDividerType, 12)
      extraBlocks.push(lsctBlock)
    }
    const extraBlocksBuf = extraBlocks.length ? Buffer.concat(extraBlocks) : Buffer.alloc(0)

    const extraLen = 8 + nameBlock.length + extraBlocksBuf.length
    const rec = Buffer.alloc(18 + 6 * 4 + 16 + extraLen)
    let p = 0
    rec.writeInt32BE(top, p); p += 4
    rec.writeInt32BE(left, p); p += 4
    rec.writeInt32BE(top + lh, p); p += 4
    rec.writeInt32BE(left + lw, p); p += 4
    rec.writeUInt16BE(4, p); p += 2
    for (const ch of chPerLayer) {
      rec.writeInt16BE(ch.id, p); p += 2
      rec.writeUInt32BE(ch.len, p); p += 4
    }
    rec.write('8BIM', p, 'ascii'); p += 4
    rec.write(resolvePsdBlendKey(layer.blendMode), p, 'ascii'); p += 4
    rec.writeUInt8(Math.round(Math.max(0, Math.min(1, layer.opacity ?? 1)) * 255), p); p += 1
    rec.writeUInt8(layer.clipping ? 1 : 0, p); p += 1
    rec.writeUInt8(layer.visible === false ? 2 : 0, p); p += 1
    rec.writeUInt8(0, p); p += 1
    rec.writeUInt32BE(extraLen, p); p += 4
    rec.writeUInt32BE(0, p); p += 4 // mask len
    rec.writeUInt32BE(0, p); p += 4 // blending ranges len
    nameBlock.copy(rec, p); p += nameBlock.length
    if (extraBlocksBuf.length) extraBlocksBuf.copy(rec, p)
    layerRecords.push(rec)
  }

  const layerCountBuf = Buffer.alloc(2)
  layerCountBuf.writeInt16BE(layers.length, 0)
  const layerInfoBody = Buffer.concat([layerCountBuf, ...layerRecords, ...channelPayloads])
  const paddedBody = layerInfoBody.length % 2 === 1 ? Buffer.concat([layerInfoBody, Buffer.alloc(1)]) : layerInfoBody
  const layerInfoLenBuf = Buffer.alloc(4)
  layerInfoLenBuf.writeUInt32BE(paddedBody.length, 0)
  const layerAndMaskLenBuf = Buffer.alloc(4)
  layerAndMaskLenBuf.writeUInt32BE(4 + paddedBody.length, 0)

  const mergedPixels = width * height
  const merged = Buffer.alloc(2 + mergedPixels * 4)
  merged.writeUInt16BE(0, 0)

  return Buffer.concat([
    header,
    emptySection,
    emptySection,
    layerAndMaskLenBuf,
    layerInfoLenBuf,
    paddedBody,
    merged
  ])
}

const readLayeredPngDirectory = async (dirPath) => {
  if (!dirPath || !fs.existsSync(dirPath) || !fs.statSync(dirPath).isDirectory()) {
    throw new Error('Layered PNG directory does not exist')
  }
  const dirReal = fs.realpathSync(dirPath)
  const manifestPath = path.join(dirReal, 'layers.json')
  let canvas = null
  let specs = []
  if (fs.existsSync(manifestPath)) {
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf-8'))
    canvas = manifest.canvas || null
    specs = Array.isArray(manifest.layers) ? manifest.layers : []
  } else {
    const files = fs.readdirSync(dirReal).filter((f) => /\.png$/i.test(f)).sort()
    specs = files.map((file, idx) => ({
      name: path.basename(file, path.extname(file)).replace(/^\d+[-_.]*/, ''),
      file,
      zIndex: idx
    }))
  }

  const layers = []
  for (let i = 0; i < specs.length; i += 1) {
    const spec = specs[i]
    const rel = String(spec.file || '').replace(/\\/g, '/')
    if (!rel || rel.startsWith('/') || rel.split('/').includes('..')) {
      throw new Error(`Unsafe layer file path: ${spec.file}`)
    }
    const abs = path.join(dirReal, rel)
    const { data, info } = await sharp(abs).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
    const pngBuffer = await sharp(abs).png().toBuffer()
    layers.push({
      id: spec.id || spec.name || `layer_${i}`,
      name: spec.name || `layer_${i}`,
      role: spec.role,
      left: Number(spec.left ?? spec.x ?? 0),
      top: Number(spec.top ?? spec.y ?? 0),
      width: Number(spec.width ?? info.width),
      height: Number(spec.height ?? info.height),
      zIndex: Number(spec.zIndex ?? i),
      opacity: Number(spec.opacity ?? 1),
      visible: spec.visible !== false,
      ...(spec.blendMode ? { blendMode: spec.blendMode } : {}),
      ...(spec.clippingBaseName ? { clippingBaseName: spec.clippingBaseName } : {}),
      ...(Array.isArray(spec.clippingMask) ? { clippingMask: spec.clippingMask } : {}),
      rgbaBuffer: data,
      pngBuffer
    })
  }

  const maxW = layers.reduce((acc, l) => Math.max(acc, l.left + l.width), 512)
  const maxH = layers.reduce((acc, l) => Math.max(acc, l.top + l.height), 512)
  return {
    width: canvas?.width || maxW,
    height: canvas?.height || maxH,
    layers
  }
}

module.exports = {
  parseMinimalPsd,
  readLayeredPngDirectory,
  writeMinimalPsd
}
