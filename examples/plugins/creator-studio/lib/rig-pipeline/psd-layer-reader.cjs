const fs = require('fs')
const path = require('path')
const sharp = require('sharp')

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
  const compression = buf.readUInt16BE(offset)
  const expected = width * height
  if (compression === 0) {
    const out = Buffer.alloc(expected)
    buf.copy(out, 0, offset + 2, Math.min(offset + dataLength, offset + 2 + expected))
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
    offset += 4 // blend key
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

    // Parse optional UTF-16BE 'luni' extra data block if present
    while (offset + 12 <= extraEnd) {
      const sig = buffer.toString('ascii', offset, offset + 4)
      const key = buffer.toString('ascii', offset + 4, offset + 8)
      const blockLen = buffer.readUInt32BE(offset + 8)
      offset += 12
      if ((sig === '8BIM' || sig === '8B64') && key === 'luni' && blockLen >= 4) {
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
      channels
    })
  }

  const layers = []
  for (const rec of records) {
    const channelBuffers = {}
    for (const ch of rec.channels) {
      if (rec.width > 0 && rec.height > 0 && ch.dataLength >= 2) {
        channelBuffers[ch.id] = decodeChannelBytes(buffer, offset, ch.dataLength, rec.width, rec.height)
      }
      offset += ch.dataLength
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
    layers.push({
      name: rec.name,
      left: rec.left,
      top: rec.top,
      width: rec.width,
      height: rec.height,
      opacity: rec.opacity,
      visible: rec.visible,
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
    const lw = Math.max(1, Math.round(layer.width))
    const lh = Math.max(1, Math.round(layer.height))
    const left = Math.round(layer.left || 0)
    const top = Math.round(layer.top || 0)
    const pixelCount = lw * lh
    const rgba = layer.rgbaBuffer

    const chIds = [-1, 0, 1, 2]
    const chPerLayer = []
    for (const chId of chIds) {
      const buf = Buffer.alloc(2 + pixelCount)
      buf.writeUInt16BE(0, 0) // raw compression
      const srcOffset = chId === -1 ? 3 : chId
      for (let p = 0; p < pixelCount; p += 1) {
        buf[2 + p] = rgba[p * 4 + srcOffset] ?? (chId === -1 ? 255 : 0)
      }
      channelPayloads.push(buf)
      chPerLayer.push({ id: chId, len: buf.length })
    }

    const nameBytes = Buffer.from(String(layer.name || 'layer').slice(0, 255), 'utf8')
    const paddedNameLen = Math.ceil((1 + nameBytes.length) / 4) * 4
    const nameBlock = Buffer.alloc(paddedNameLen)
    nameBlock.writeUInt8(nameBytes.length, 0)
    nameBytes.copy(nameBlock, 1)

    const extraLen = 8 + nameBlock.length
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
    rec.write('norm', p, 'ascii'); p += 4
    rec.writeUInt8(Math.round(Math.max(0, Math.min(1, layer.opacity ?? 1)) * 255), p); p += 1
    rec.writeUInt8(0, p); p += 1
    rec.writeUInt8(layer.visible === false ? 2 : 0, p); p += 1
    rec.writeUInt8(0, p); p += 1
    rec.writeUInt32BE(extraLen, p); p += 4
    rec.writeUInt32BE(0, p); p += 4 // mask len
    rec.writeUInt32BE(0, p); p += 4 // blending ranges len
    nameBlock.copy(rec, p)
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
