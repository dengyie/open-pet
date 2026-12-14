const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const zlib = require('node:zlib')
const { spawn } = require('node:child_process')

const LICENSE_BOUNDARY = 'external-gpl3-process'
const DEFAULT_PROBE_TIMEOUT_MS = 10000
const DEFAULT_EXPORT_TIMEOUT_MS = 120000
const MAX_CAPTURE_BYTES = 256 * 1024
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

const hasPathSeparator = (value) => /[\\/]/.test(value) || /^[a-zA-Z]:/.test(value)

const assertSafeString = (value, fieldName) => {
  if (typeof value !== 'string') {
    throw new Error(`${fieldName} must be a non-empty string`)
  }
  if (value.includes('\0')) {
    throw new Error(`${fieldName} contains invalid NUL byte`)
  }
  const trimmed = value.trim()
  if (!trimmed) {
    throw new Error(`${fieldName} must not be empty`)
  }
  return trimmed
}

const isPathInsideOrEqual = (parentPath, childPath) => {
  const parent = path.resolve(parentPath)
  const child = path.resolve(childPath)
  const rel = path.relative(parent, child)
  return rel === '' || (!rel.startsWith(`..${path.sep}`) && rel !== '..' && !path.isAbsolute(rel))
}

const isPathStrictlyInside = (parentPath, childPath) => {
  const parent = path.resolve(parentPath)
  const child = path.resolve(childPath)
  const rel = path.relative(parent, child)
  return Boolean(rel) && !rel.startsWith(`..${path.sep}`) && rel !== '..' && !path.isAbsolute(rel)
}

const resolveExistingFile = (filePath, fieldName) => {
  const raw = assertSafeString(filePath, fieldName)
  const resolved = path.resolve(raw)
  if (!fs.existsSync(resolved)) {
    throw Object.assign(new Error(`${fieldName} does not exist: ${resolved}`), { code: 'ENOENT' })
  }
  const stat = fs.statSync(resolved)
  if (!stat.isFile()) {
    throw new Error(`${fieldName} must be a regular file: ${resolved}`)
  }
  return resolved
}

const resolveExistingDir = (dirPath, fieldName) => {
  const raw = assertSafeString(dirPath, fieldName)
  const resolved = path.resolve(raw)
  if (!fs.existsSync(resolved)) {
    throw Object.assign(new Error(`${fieldName} does not exist: ${resolved}`), { code: 'ENOENT' })
  }
  const stat = fs.statSync(resolved)
  if (!stat.isDirectory()) {
    throw new Error(`${fieldName} must be a directory: ${resolved}`)
  }
  return resolved
}

const resolveSafeRelativeInside = (rootDir, relativePath, fieldName) => {
  const raw = assertSafeString(relativePath, fieldName)
  const normalized = raw.replace(/\\/g, '/')
  if (
    normalized.startsWith('/') ||
    /^[a-zA-Z]:\//.test(normalized) ||
    normalized.split('/').includes('..')
  ) {
    throw new Error(`${fieldName} must be a safe relative path inside ${rootDir}`)
  }
  const rootReal = fs.realpathSync(rootDir)
  const candidate = path.resolve(rootReal, normalized)
  if (!isPathStrictlyInside(rootReal, candidate)) {
    throw new Error(`${fieldName} escapes pack root directory`)
  }
  if (!fs.existsSync(candidate)) {
    throw Object.assign(new Error(`${fieldName} file does not exist: ${normalized}`), { code: 'ENOENT' })
  }
  const targetReal = fs.realpathSync(candidate)
  if (!isPathStrictlyInside(rootReal, targetReal)) {
    throw new Error(`${fieldName} symlink escapes pack root directory`)
  }
  if (!fs.statSync(targetReal).isFile()) {
    throw new Error(`${fieldName} must be a regular file: ${normalized}`)
  }
  return targetReal
}

const resolveCliPath = ({ cliPath, config = {}, env = process.env } = {}) => {
  const raw = cliPath ?? config.cliPath ?? env.OPENPET_PSD2LIVE_CLI ?? ''
  if (typeof raw !== 'string') {
    throw new Error('cliPath must be a string')
  }
  if (raw.includes('\0')) {
    throw new Error('cliPath contains invalid NUL byte')
  }
  const trimmed = raw.trim()
  if (!trimmed) return ''
  return hasPathSeparator(trimmed) || /\.(?:c|m)?js$/i.test(trimmed)
    ? path.resolve(trimmed)
    : trimmed
}

const buildCliLaunchSpec = (resolvedCliPath, args = []) => {
  const target = assertSafeString(resolvedCliPath, 'cliPath')
  const isNodeScript = /\.(?:c|m)?js$/i.test(target)
  if (isNodeScript || hasPathSeparator(target)) {
    if (!fs.existsSync(target)) {
      throw Object.assign(new Error(`External psd2live CLI does not exist: ${target}`), { code: 'ENOENT' })
    }
    const stat = fs.statSync(target)
    if (!stat.isFile()) {
      throw Object.assign(new Error(`External psd2live CLI is not a file: ${target}`), { code: 'EISDIR' })
    }
  }
  if (isNodeScript) {
    return {
      command: process.execPath,
      argv: [target, ...args.map((arg) => String(arg))]
    }
  }
  return {
    command: target,
    argv: args.map((arg) => String(arg))
  }
}

const appendBounded = (current, chunk) => {
  if (!chunk) return current
  const next = current + Buffer.from(chunk).toString('utf-8')
  return next.length > MAX_CAPTURE_BYTES ? next.slice(next.length - MAX_CAPTURE_BYTES) : next
}

const spawnExternalCli = (resolvedCliPath, args = [], { timeoutMs = DEFAULT_EXPORT_TIMEOUT_MS, signal, cwd } = {}) => new Promise((resolve, reject) => {
  if (signal?.aborted) {
    const abortError = new Error('External psd2live invocation aborted before start')
    abortError.code = 'ABORT_ERR'
    reject(abortError)
    return
  }

  let launchSpec
  try {
    launchSpec = buildCliLaunchSpec(resolvedCliPath, args)
  } catch (error) {
    reject(error)
    return
  }

  const effectiveTimeoutMs = Number.isFinite(Number(timeoutMs)) && Number(timeoutMs) > 0
    ? Math.floor(Number(timeoutMs))
    : DEFAULT_EXPORT_TIMEOUT_MS

  const child = spawn(launchSpec.command, launchSpec.argv, {
    shell: false,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
    ...(cwd ? { cwd } : {})
  })

  let stdout = ''
  let stderr = ''
  let settled = false
  let killGraceTimer = null
  let timeoutTimer = null
  let terminationReason = null

  const cleanupListeners = () => {
    if (timeoutTimer) {
      clearTimeout(timeoutTimer)
      timeoutTimer = null
    }
    if (killGraceTimer) {
      clearTimeout(killGraceTimer)
      killGraceTimer = null
    }
    if (signal) {
      signal.removeEventListener('abort', onAbort)
    }
  }

  const terminateChild = (reasonError) => {
    if (terminationReason) return
    terminationReason = reasonError
    try {
      child.kill('SIGTERM')
    } catch (_) {
      // Ignore kill errors if process already exited.
    }
    killGraceTimer = setTimeout(() => {
      try {
        if (!child.killed && child.exitCode === null) {
          child.kill('SIGKILL')
        }
      } catch (_) {
        // Ignore fallback kill errors.
      }
    }, 250)
    if (typeof killGraceTimer.unref === 'function') {
      killGraceTimer.unref()
    }
  }

  const onAbort = () => {
    const err = new Error('External psd2live process aborted via AbortSignal')
    err.code = 'ABORT_ERR'
    terminateChild(err)
  }

  if (signal) {
    signal.addEventListener('abort', onAbort, { once: true })
  }

  timeoutTimer = setTimeout(() => {
    const err = new Error(`External psd2live process timed out after ${effectiveTimeoutMs}ms`)
    err.code = 'ETIMEDOUT'
    terminateChild(err)
  }, effectiveTimeoutMs)
  if (typeof timeoutTimer.unref === 'function') {
    timeoutTimer.unref()
  }

  child.stdout?.on('data', (chunk) => {
    stdout = appendBounded(stdout, chunk)
  })

  child.stderr?.on('data', (chunk) => {
    stderr = appendBounded(stderr, chunk)
  })

  child.on('error', (error) => {
    if (settled) return
    settled = true
    cleanupListeners()
    reject(error)
  })

  child.on('close', (code, signalName) => {
    if (settled) return
    settled = true
    cleanupListeners()
    if (terminationReason) {
      terminationReason.stdout = stdout
      terminationReason.stderr = stderr
      reject(terminationReason)
      return
    }
    resolve({
      exitCode: typeof code === 'number' ? code : 1,
      signal: signalName || null,
      stdout,
      stderr
    })
  })
})

const paethPredictor = (a, b, c) => {
  const p = a + b - c
  const pa = Math.abs(p - a)
  const pb = Math.abs(p - b)
  const pc = Math.abs(p - c)
  if (pa <= pb && pa <= pc) return a
  if (pb <= pc) return b
  return c
}

const unfilterScanlines = (raw, passWidth, passHeight, bpp, stride, offsetRef) => {
  const rows = Buffer.alloc(passHeight * stride)
  let prevRow = null
  for (let y = 0; y < passHeight; y += 1) {
    const filterType = raw[offsetRef.offset]
    offsetRef.offset += 1
    const rowStart = y * stride
    const srcStart = offsetRef.offset
    offsetRef.offset += stride
    if (srcStart + stride > raw.length) {
      throw new Error('Truncated PNG image data while unfiltering scanlines')
    }
    for (let i = 0; i < stride; i += 1) {
      const val = raw[srcStart + i]
      const a = i >= bpp ? rows[rowStart + i - bpp] : 0
      const b = prevRow ? prevRow[i] : 0
      const c = (prevRow && i >= bpp) ? prevRow[i - bpp] : 0
      let outVal
      if (filterType === 0) outVal = val
      else if (filterType === 1) outVal = (val + a) & 0xff
      else if (filterType === 2) outVal = (val + b) & 0xff
      else if (filterType === 3) outVal = (val + ((a + b) >> 1)) & 0xff
      else if (filterType === 4) outVal = (val + paethPredictor(a, b, c)) & 0xff
      else throw new Error(`Unsupported PNG scanline filter type: ${filterType}`)
      rows[rowStart + i] = outVal
    }
    prevRow = rows.subarray(rowStart, rowStart + stride)
  }
  return rows
}

const readSampleBits = (row, pixelIndex, bitDepth) => {
  if (bitDepth === 8) return row[pixelIndex]
  const samplesPerByte = 8 / bitDepth
  const byteIndex = Math.floor(pixelIndex / samplesPerByte)
  const shift = 8 - bitDepth * (1 + (pixelIndex % samplesPerByte))
  const mask = (1 << bitDepth) - 1
  return (row[byteIndex] >> shift) & mask
}

const scaleGraySample = (sample, bitDepth) => {
  if (bitDepth === 8) return sample
  if (bitDepth === 16) return sample >> 8
  if (bitDepth === 4) return sample * 17
  if (bitDepth === 2) return sample * 85
  if (bitDepth === 1) return sample ? 255 : 0
  return sample
}

const writePassPixelsToRgba = ({
  rows,
  passWidth,
  passHeight,
  stride,
  colorType,
  bitDepth,
  plte,
  trns,
  rgba,
  fullWidth,
  colStart,
  colStep,
  rowStart,
  rowStep
}) => {
  for (let y = 0; y < passHeight; y += 1) {
    const row = rows.subarray(y * stride, (y + 1) * stride)
    const dstY = rowStart + y * rowStep
    for (let x = 0; x < passWidth; x += 1) {
      const dstX = colStart + x * colStep
      const dstOffset = (dstY * fullWidth + dstX) * 4

      if (colorType === 3) {
        const index = readSampleBits(row, x, bitDepth)
        if (!plte || index * 3 + 2 >= plte.length) {
          throw new Error(`PNG palette index out of range: ${index}`)
        }
        rgba[dstOffset] = plte[index * 3]
        rgba[dstOffset + 1] = plte[index * 3 + 1]
        rgba[dstOffset + 2] = plte[index * 3 + 2]
        rgba[dstOffset + 3] = trns && index < trns.length ? trns[index] : 255
      } else if (colorType === 0) {
        const rawSample = bitDepth === 16
          ? row.readUInt16BE(x * 2)
          : readSampleBits(row, x, bitDepth)
        const gray = scaleGraySample(rawSample, bitDepth)
        const transparentGray = trns && trns.length >= 2 ? trns.readUInt16BE(0) : -1
        rgba[dstOffset] = gray
        rgba[dstOffset + 1] = gray
        rgba[dstOffset + 2] = gray
        rgba[dstOffset + 3] = rawSample === transparentGray ? 0 : 255
      } else if (colorType === 2) {
        if (bitDepth === 16) {
          const r16 = row.readUInt16BE(x * 6)
          const g16 = row.readUInt16BE(x * 6 + 2)
          const b16 = row.readUInt16BE(x * 6 + 4)
          rgba[dstOffset] = r16 >> 8
          rgba[dstOffset + 1] = g16 >> 8
          rgba[dstOffset + 2] = b16 >> 8
          const isTransparent = trns && trns.length >= 6 &&
            r16 === trns.readUInt16BE(0) &&
            g16 === trns.readUInt16BE(2) &&
            b16 === trns.readUInt16BE(4)
          rgba[dstOffset + 3] = isTransparent ? 0 : 255
        } else {
          const r = row[x * 3]
          const g = row[x * 3 + 1]
          const b = row[x * 3 + 2]
          rgba[dstOffset] = r
          rgba[dstOffset + 1] = g
          rgba[dstOffset + 2] = b
          const isTransparent = trns && trns.length >= 6 &&
            r === trns.readUInt16BE(0) &&
            g === trns.readUInt16BE(2) &&
            b === trns.readUInt16BE(4)
          rgba[dstOffset + 3] = isTransparent ? 0 : 255
        }
      } else if (colorType === 4) {
        if (bitDepth === 16) {
          const gray = row[x * 4]
          const alpha = row[x * 4 + 2]
          rgba[dstOffset] = gray
          rgba[dstOffset + 1] = gray
          rgba[dstOffset + 2] = gray
          rgba[dstOffset + 3] = alpha
        } else {
          const gray = row[x * 2]
          const alpha = row[x * 2 + 1]
          rgba[dstOffset] = gray
          rgba[dstOffset + 1] = gray
          rgba[dstOffset + 2] = gray
          rgba[dstOffset + 3] = alpha
        }
      } else if (colorType === 6) {
        if (bitDepth === 16) {
          rgba[dstOffset] = row[x * 8]
          rgba[dstOffset + 1] = row[x * 8 + 2]
          rgba[dstOffset + 2] = row[x * 8 + 4]
          rgba[dstOffset + 3] = row[x * 8 + 6]
        } else {
          rgba[dstOffset] = row[x * 4]
          rgba[dstOffset + 1] = row[x * 4 + 1]
          rgba[dstOffset + 2] = row[x * 4 + 2]
          rgba[dstOffset + 3] = row[x * 4 + 3]
        }
      } else {
        throw new Error(`Unsupported PNG colorType: ${colorType}`)
      }
    }
  }
}

const decodePngToRgba = (buffer) => {
  if (!Buffer.isBuffer(buffer) || buffer.length < 33) {
    throw new Error('PNG buffer is empty or truncated')
  }
  if (!buffer.subarray(0, 8).equals(PNG_SIGNATURE)) {
    throw new Error('Invalid PNG signature')
  }

  let offset = 8
  let ihdr = null
  let plte = null
  let trns = null
  const idatChunks = []

  while (offset + 12 <= buffer.length) {
    const length = buffer.readUInt32BE(offset)
    const type = buffer.toString('ascii', offset + 4, offset + 8)
    const dataStart = offset + 8
    const dataEnd = dataStart + length
    if (dataEnd + 4 > buffer.length) {
      throw new Error(`Truncated PNG chunk: ${type}`)
    }
    const chunkData = buffer.subarray(dataStart, dataEnd)

    if (type === 'IHDR') {
      if (length !== 13) throw new Error('Invalid PNG IHDR chunk length')
      ihdr = {
        width: chunkData.readUInt32BE(0),
        height: chunkData.readUInt32BE(4),
        bitDepth: chunkData[8],
        colorType: chunkData[9],
        compression: chunkData[10],
        filter: chunkData[11],
        interlace: chunkData[12]
      }
    } else if (type === 'PLTE') {
      plte = chunkData
    } else if (type === 'tRNS') {
      trns = chunkData
    } else if (type === 'IDAT') {
      idatChunks.push(chunkData)
    } else if (type === 'IEND') {
      break
    }

    offset = dataEnd + 4
  }

  if (!ihdr || ihdr.width <= 0 || ihdr.height <= 0) {
    throw new Error('PNG is missing valid IHDR metadata')
  }
  if (ihdr.compression !== 0 || ihdr.filter !== 0) {
    throw new Error('Unsupported PNG compression or filter method')
  }
  if (ihdr.interlace !== 0 && ihdr.interlace !== 1) {
    throw new Error(`Unsupported PNG interlace method: ${ihdr.interlace}`)
  }

  const channelMap = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }
  const channels = channelMap[ihdr.colorType]
  if (!channels) {
    throw new Error(`Unsupported PNG color type: ${ihdr.colorType}`)
  }

  const inflated = zlib.inflateSync(Buffer.concat(idatChunks))
  const rgba = Buffer.alloc(ihdr.width * ihdr.height * 4)
  const bpp = Math.max(1, Math.ceil((channels * ihdr.bitDepth) / 8))
  const offsetRef = { offset: 0 }

  if (ihdr.interlace === 0) {
    const stride = Math.ceil((ihdr.width * channels * ihdr.bitDepth) / 8)
    const rows = unfilterScanlines(inflated, ihdr.width, ihdr.height, bpp, stride, offsetRef)
    writePassPixelsToRgba({
      rows,
      passWidth: ihdr.width,
      passHeight: ihdr.height,
      stride,
      colorType: ihdr.colorType,
      bitDepth: ihdr.bitDepth,
      plte,
      trns,
      rgba,
      fullWidth: ihdr.width,
      colStart: 0,
      colStep: 1,
      rowStart: 0,
      rowStep: 1
    })
  } else {
    const adam7 = [
      [0, 8, 0, 8],
      [4, 8, 0, 8],
      [0, 4, 4, 8],
      [2, 4, 0, 4],
      [0, 2, 2, 4],
      [1, 2, 0, 2],
      [0, 1, 1, 2]
    ]
    for (const [colStart, colStep, rowStart, rowStep] of adam7) {
      const passWidth = Math.ceil((ihdr.width - colStart) / colStep)
      const passHeight = Math.ceil((ihdr.height - rowStart) / rowStep)
      if (passWidth <= 0 || passHeight <= 0) continue
      const stride = Math.ceil((passWidth * channels * ihdr.bitDepth) / 8)
      const rows = unfilterScanlines(inflated, passWidth, passHeight, bpp, stride, offsetRef)
      writePassPixelsToRgba({
        rows,
        passWidth,
        passHeight,
        stride,
        colorType: ihdr.colorType,
        bitDepth: ihdr.bitDepth,
        plte,
        trns,
        rgba,
        fullWidth: ihdr.width,
        colStart,
        colStep,
        rowStart,
        rowStep
      })
    }
  }

  return {
    width: ihdr.width,
    height: ihdr.height,
    rgbaBuffer: rgba
  }
}

const encodeLuniExtraBlock = (name) => {
  const str = String(name || 'layer')
  const utf16le = Buffer.from(str, 'utf16le')
  const utf16be = Buffer.alloc(utf16le.length)
  for (let i = 0; i + 1 < utf16le.length; i += 2) {
    utf16be[i] = utf16le[i + 1]
    utf16be[i + 1] = utf16le[i]
  }
  const blockLen = 4 + utf16be.length
  const block = Buffer.alloc(12 + blockLen + (blockLen % 2))
  block.write('8BIM', 0, 'ascii')
  block.write('luni', 4, 'ascii')
  block.writeUInt32BE(blockLen, 8)
  block.writeUInt32BE(str.length, 12)
  utf16be.copy(block, 16)
  return block
}

const compositeLayersToMergedRgba = (width, height, layers) => {
  const canvas = Buffer.alloc(width * height * 4)
  for (const layer of layers) {
    if (layer.visible === false) continue
    const layerOpacity = Math.max(0, Math.min(1, layer.opacity ?? 1))
    if (layerOpacity <= 0) continue
    const lw = layer.width
    const lh = layer.height
    const left = Math.round(layer.left || 0)
    const top = Math.round(layer.top || 0)
    const src = layer.rgbaBuffer

    for (let y = 0; y < lh; y += 1) {
      const cy = top + y
      if (cy < 0 || cy >= height) continue
      for (let x = 0; x < lw; x += 1) {
        const cx = left + x
        if (cx < 0 || cx >= width) continue
        const sIdx = (y * lw + x) * 4
        const dIdx = (cy * width + cx) * 4
        const sa = ((src[sIdx + 3] ?? 255) / 255) * layerOpacity
        if (sa <= 0) continue
        const da = canvas[dIdx + 3] / 255
        const outA = sa + da * (1 - sa)
        if (outA <= 0) continue
        for (let c = 0; c < 3; c += 1) {
          canvas[dIdx + c] = Math.round((src[sIdx + c] * sa + canvas[dIdx + c] * da * (1 - sa)) / outA)
        }
        canvas[dIdx + 3] = Math.round(outA * 255)
      }
    }
  }
  return canvas
}

const writeMinimalPsd = ({ width, height, layers = [] }) => {
  const docWidth = Math.max(1, Math.round(Number(width) || 1))
  const docHeight = Math.max(1, Math.round(Number(height) || 1))

  const header = Buffer.alloc(26)
  header.write('8BPS', 0, 'ascii')
  header.writeUInt16BE(1, 4)
  header.writeUInt16BE(4, 12) // RGBA document channels
  header.writeUInt32BE(docHeight, 14)
  header.writeUInt32BE(docWidth, 18)
  header.writeUInt16BE(8, 22)
  header.writeUInt16BE(3, 24) // RGB color mode

  const emptySection = Buffer.alloc(4)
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
      buf.writeUInt16BE(0, 0)
      const srcOffset = chId === -1 ? 3 : chId
      for (let p = 0; p < pixelCount; p += 1) {
        buf[2 + p] = rgba[p * 4 + srcOffset] ?? (chId === -1 ? 255 : 0)
      }
      channelPayloads.push(buf)
      chPerLayer.push({ id: chId, len: buf.length })
    }

    const layerName = String(layer.name || 'layer')
    const asciiBytes = Buffer.from(layerName, 'utf8').subarray(0, 255)
    const paddedNameLen = Math.ceil((1 + asciiBytes.length) / 4) * 4
    const nameBlock = Buffer.alloc(paddedNameLen)
    nameBlock.writeUInt8(asciiBytes.length, 0)
    asciiBytes.copy(nameBlock, 1)

    const luniBlock = encodeLuniExtraBlock(layerName)
    const extraLen = 8 + nameBlock.length + luniBlock.length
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
    rec.writeUInt32BE(0, p); p += 4
    rec.writeUInt32BE(0, p); p += 4
    nameBlock.copy(rec, p); p += nameBlock.length
    luniBlock.copy(rec, p)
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

  const mergedRgba = compositeLayersToMergedRgba(docWidth, docHeight, layers)
  const pixelCount = docWidth * docHeight
  const merged = Buffer.alloc(2 + pixelCount * 4)
  merged.writeUInt16BE(0, 0)
  for (let p = 0; p < pixelCount; p += 1) {
    merged[2 + p] = mergedRgba[p * 4]
    merged[2 + pixelCount + p] = mergedRgba[p * 4 + 1]
    merged[2 + pixelCount * 2 + p] = mergedRgba[p * 4 + 2]
    merged[2 + pixelCount * 3 + p] = mergedRgba[p * 4 + 3]
  }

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

const resolveRigSource = ({ packDir, rigPath }) => {
  if (rigPath) {
    const resolvedRig = resolveExistingFile(rigPath, 'rigPath')
    return {
      packRoot: path.dirname(resolvedRig),
      rigFilePath: resolvedRig
    }
  }
  const resolvedPack = resolveExistingDir(packDir, 'packDir')
  const directRig = path.join(resolvedPack, 'rig.json')
  if (fs.existsSync(directRig) && fs.statSync(directRig).isFile()) {
    return {
      packRoot: resolvedPack,
      rigFilePath: directRig
    }
  }
  const petJsonPath = path.join(resolvedPack, 'pet.json')
  if (fs.existsSync(petJsonPath) && fs.statSync(petJsonPath).isFile()) {
    const pet = JSON.parse(fs.readFileSync(petJsonPath, 'utf-8'))
    const entry = pet?.model?.entry
    if (entry) {
      const resolvedEntry = resolveSafeRelativeInside(resolvedPack, entry, 'pet.json model.entry')
      return {
        packRoot: resolvedPack,
        rigFilePath: resolvedEntry
      }
    }
  }
  throw new Error(`Could not locate rig.json inside pack directory: ${resolvedPack}`)
}

const buildPsdFromRigPack = ({ packDir, rigPath, outputPsdPath } = {}) => {
  const { packRoot, rigFilePath } = resolveRigSource({ packDir, rigPath })
  const rig = JSON.parse(fs.readFileSync(rigFilePath, 'utf-8'))
  if (!rig || !Array.isArray(rig.parts) || rig.parts.length === 0) {
    throw new Error(`Rig file contains no parts: ${rigFilePath}`)
  }

  const petJsonPath = path.join(packRoot, 'pet.json')
  let petMeta = null
  if (fs.existsSync(petJsonPath) && fs.statSync(petJsonPath).isFile()) {
    try {
      petMeta = JSON.parse(fs.readFileSync(petJsonPath, 'utf-8'))
    } catch (_) {
      petMeta = null
    }
  }

  const orderedParts = rig.parts
    .map((part, idx) => ({ part, idx }))
    .sort((a, b) => Number(a.part?.zIndex ?? a.idx) - Number(b.part?.zIndex ?? b.idx))

  const layers = []
  for (const { part, idx } of orderedParts) {
    if (!part?.image) continue
    const imagePath = resolveSafeRelativeInside(packRoot, String(part.image), `part[${idx}].image`)
    const decoded = decodePngToRgba(fs.readFileSync(imagePath))
    const width = decoded.width
    const height = decoded.height
    const left = Number.isFinite(Number(part.left))
      ? Math.round(Number(part.left))
      : Math.round(Number(part.x ?? 0) - Number(part.pivotX ?? 0.5) * width)
    const top = Number.isFinite(Number(part.top))
      ? Math.round(Number(part.top))
      : Math.round(Number(part.y ?? 0) - Number(part.pivotY ?? 0.5) * height)

    layers.push({
      name: String(part.slot || part.id || `layer_${idx}`),
      left,
      top,
      width,
      height,
      opacity: part.opacity == null ? 1 : Number(part.opacity),
      visible: part.visible !== false,
      rgbaBuffer: decoded.rgbaBuffer
    })
  }

  if (layers.length === 0) {
    throw new Error(`Rig file contains no valid image layers: ${rigFilePath}`)
  }

  const canvasWidth = Number(rig.canvas?.width) || Number(petMeta?.model?.canvasWidth) || 256
  const canvasHeight = Number(rig.canvas?.height) || Number(petMeta?.model?.canvasHeight) || 256
  const psdBuffer = writeMinimalPsd({
    width: canvasWidth,
    height: canvasHeight,
    layers
  })

  const targetPsdPath = assertSafeString(outputPsdPath, 'outputPsdPath')
  const resolvedOut = path.resolve(targetPsdPath)
  fs.mkdirSync(path.dirname(resolvedOut), { recursive: true })
  fs.writeFileSync(resolvedOut, psdBuffer)

  return {
    psdPath: resolvedOut,
    packRoot,
    rigFilePath,
    rigFormat: String(rig.format || 'openpet-rig-v1'),
    width: canvasWidth,
    height: canvasHeight,
    layerCount: layers.length,
    modelNameFallback: String(petMeta?.id || path.basename(packRoot) || 'openpet-model')
  }
}

const findCubismArtifacts = (outputDir) => {
  const found = {
    moc3: null,
    cmo3: null,
    model3Json: null
  }
  const visit = (dir, depth) => {
    if (depth > 3 || !fs.existsSync(dir)) return
    const entries = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))
    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        visit(fullPath, depth + 1)
      } else if (entry.isFile()) {
        const lower = entry.name.toLowerCase()
        if (!found.moc3 && lower.endsWith('.moc3')) found.moc3 = fullPath
        else if (!found.cmo3 && lower.endsWith('.cmo3')) found.cmo3 = fullPath
        else if (!found.model3Json && lower.endsWith('.model3.json')) found.model3Json = fullPath
      }
    }
  }
  visit(outputDir, 0)
  return found
}

const checkRuntime = async (options = {}) => {
  const config = options.config || {}
  const cliPath = resolveCliPath({
    cliPath: options.cliPath,
    config,
    env: options.env || process.env
  })
  const probeArg = String(options.probeArg ?? config.probeArg ?? '--version').trim() || '--version'
  if (probeArg.includes('\0')) {
    throw new Error('probeArg contains invalid NUL byte')
  }

  if (!cliPath) {
    return {
      ok: true,
      available: false,
      cliPath: '',
      version: null,
      licenseBoundary: LICENSE_BOUNDARY,
      error: 'External psd2live CLI path is not configured'
    }
  }

  const timeoutMs = options.timeoutMs ?? DEFAULT_PROBE_TIMEOUT_MS
  try {
    const res = await spawnExternalCli(cliPath, [probeArg], {
      timeoutMs,
      signal: options.signal
    })
    if (res.exitCode !== 0) {
      return {
        ok: true,
        available: false,
        cliPath,
        version: null,
        licenseBoundary: LICENSE_BOUNDARY,
        error: (res.stderr || res.stdout || `Probe exited with code ${res.exitCode}`).trim()
      }
    }
    const outputText = (res.stdout || res.stderr || '').trim()
    const version = outputText ? outputText.split(/\r?\n/)[0].trim() : 'unknown'
    return {
      ok: true,
      available: true,
      cliPath,
      version,
      licenseBoundary: LICENSE_BOUNDARY
    }
  } catch (error) {
    if (error?.code === 'ABORT_ERR') throw error
    return {
      ok: true,
      available: false,
      cliPath,
      version: null,
      licenseBoundary: LICENSE_BOUNDARY,
      error: error?.message || 'External psd2live probe failed'
    }
  }
}

const exportCubism = async (options = {}) => {
  const startMs = Date.now()
  const config = options.config || {}
  const cliPath = resolveCliPath({
    cliPath: options.cliPath,
    config,
    env: options.env || process.env
  })
  if (!cliPath) {
    throw new Error('External psd2live CLI path is required (configure cliPath or OPENPET_PSD2LIVE_CLI)')
  }

  const hasPsdInput = options.psdPath !== undefined && options.psdPath !== null && String(options.psdPath) !== ''
  const hasPackInput = (options.packDir !== undefined && options.packDir !== null && String(options.packDir) !== '') ||
    (options.rigPath !== undefined && options.rigPath !== null && String(options.rigPath) !== '')

  if (!hasPsdInput && !hasPackInput) {
    throw new Error('Either psdPath, packDir, or rigPath must be provided')
  }
  if (hasPsdInput && hasPackInput) {
    throw new Error('Provide either psdPath or packDir/rigPath, not both')
  }

  const rawOutputDir = options.outputDir ?? config.defaultOutputDir
  const safeOutputDirRaw = assertSafeString(rawOutputDir, 'outputDir')
  const resolvedOutputDir = path.resolve(safeOutputDirRaw)
  if (fs.existsSync(resolvedOutputDir) && !fs.statSync(resolvedOutputDir).isDirectory()) {
    throw new Error(`outputDir exists and is not a directory: ${resolvedOutputDir}`)
  }

  let mode = 'psd'
  let inputPsdPath = ''
  let tempDir = ''
  let modelName = options.modelName ? String(options.modelName) : ''
  if (modelName.includes('\0')) {
    throw new Error('modelName contains invalid NUL byte')
  }

  if (hasPsdInput) {
    inputPsdPath = resolveExistingFile(options.psdPath, 'psdPath')
    if (resolvedOutputDir === inputPsdPath) {
      throw new Error('outputDir must not collide with inputPsdPath')
    }
    if (!modelName) {
      modelName = path.basename(inputPsdPath, path.extname(inputPsdPath))
    }
  } else {
    mode = 'rig-pack'
    const rigSource = resolveRigSource({
      packDir: options.packDir,
      rigPath: options.rigPath
    })
    if (isPathInsideOrEqual(rigSource.packRoot, resolvedOutputDir)) {
      throw new Error('outputDir must be outside the input rig pack directory')
    }
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-psd2live-'))
    const tempPsdPath = path.join(tempDir, `${path.basename(rigSource.packRoot) || 'rig'}.psd`)
    const assembled = buildPsdFromRigPack({
      packDir: options.packDir,
      rigPath: options.rigPath,
      outputPsdPath: tempPsdPath
    })
    inputPsdPath = assembled.psdPath
    if (!modelName) {
      modelName = assembled.modelNameFallback
    }
  }

  const keepTempPsd = Boolean(options.keepTempPsd ?? config.keepTempPsd ?? false)
  let result = null

  try {
    fs.mkdirSync(resolvedOutputDir, { recursive: true })

    const argv = ['--input', inputPsdPath, '--output', resolvedOutputDir]
    if (modelName) {
      argv.push('--model-name', modelName)
    }

    const scaleValue = options.scale ?? config.defaultScale
    if (scaleValue !== undefined && scaleValue !== null && scaleValue !== '') {
      const numericScale = Number(scaleValue)
      if (!Number.isFinite(numericScale) || numericScale <= 0) {
        throw new Error('scale must be a positive finite number')
      }
      argv.push('--scale', String(numericScale))
    }

    const fpsValue = options.fps ?? config.defaultFps
    if (fpsValue !== undefined && fpsValue !== null && fpsValue !== '') {
      const numericFps = Number(fpsValue)
      if (!Number.isFinite(numericFps) || numericFps <= 0) {
        throw new Error('fps must be a positive finite number')
      }
      argv.push('--fps', String(numericFps))
    }

    const timeoutMs = options.timeoutMs ?? config.timeoutMs ?? DEFAULT_EXPORT_TIMEOUT_MS
    const res = await spawnExternalCli(cliPath, argv, {
      timeoutMs,
      signal: options.signal
    })
    if (res.exitCode !== 0) {
      throw new Error(
        `External psd2live exited with code ${res.exitCode}: ${(res.stderr || res.stdout || 'no output').trim()}`
      )
    }

    const artifacts = findCubismArtifacts(resolvedOutputDir)
    result = {
      ok: true,
      mode,
      cliPath,
      inputPsdPath,
      outputDir: resolvedOutputDir,
      tempPsdCleaned: false,
      artifacts,
      licenseBoundary: LICENSE_BOUNDARY,
      durationMs: Date.now() - startMs
    }
  } finally {
    if (tempDir && !keepTempPsd) {
      fs.rmSync(tempDir, { recursive: true, force: true })
      if (result) {
        result.tempPsdCleaned = !fs.existsSync(inputPsdPath)
      }
    }
  }

  return result
}

const readStdinJsonIfPiped = async () => {
  if (process.stdin.isTTY) return {}
  const chunks = []
  for await (const chunk of process.stdin) {
    chunks.push(Buffer.from(chunk))
  }
  const text = Buffer.concat(chunks).toString('utf-8').trim()
  if (!text) return {}
  try {
    const parsed = JSON.parse(text)
    return parsed && typeof parsed === 'object' ? parsed : {}
  } catch (_) {
    throw new Error('Command stdin input must be valid JSON')
  }
}

const parseCliFlags = (argv = [], booleanFlags = []) => {
  const boolSet = new Set(booleanFlags)
  const flags = {}
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i]
    if (!token.startsWith('--')) {
      throw new Error(`Unexpected positional argument: ${token}`)
    }
    const eqIndex = token.indexOf('=')
    if (eqIndex !== -1) {
      const key = token.slice(2, eqIndex)
      flags[key] = token.slice(eqIndex + 1)
      continue
    }
    const key = token.slice(2)
    if (boolSet.has(key)) {
      flags[key] = true
      continue
    }
    const next = argv[i + 1]
    if (next === undefined) {
      throw new Error(`Flag --${key} requires a value`)
    }
    flags[key] = next
    i += 1
  }
  return flags
}

const runCliEntrypoint = async (handler, { booleanFlags = [] } = {}) => {
  try {
    const stdinInput = await readStdinJsonIfPiped()
    const payload = stdinInput.payload && typeof stdinInput.payload === 'object'
      ? stdinInput.payload
      : stdinInput
    const config = stdinInput.config && typeof stdinInput.config === 'object'
      ? stdinInput.config
      : {}
    const flags = parseCliFlags(process.argv.slice(2), booleanFlags)
    const result = await handler({ payload, config, flags })
    process.stdout.write(`${JSON.stringify(result)}\n`)
  } catch (error) {
    process.stdout.write(`${JSON.stringify({
      ok: false,
      licenseBoundary: LICENSE_BOUNDARY,
      error: error?.message || 'Command failed',
      ...(error?.code ? { code: String(error.code) } : {})
    })}\n`)
    process.exitCode = 1
  }
}

module.exports = {
  LICENSE_BOUNDARY,
  DEFAULT_PROBE_TIMEOUT_MS,
  DEFAULT_EXPORT_TIMEOUT_MS,
  assertSafeString,
  isPathInsideOrEqual,
  isPathStrictlyInside,
  resolveCliPath,
  buildCliLaunchSpec,
  spawnExternalCli,
  decodePngToRgba,
  writeMinimalPsd,
  buildPsdFromRigPack,
  findCubismArtifacts,
  checkRuntime,
  exportCubism,
  runCliEntrypoint
}
