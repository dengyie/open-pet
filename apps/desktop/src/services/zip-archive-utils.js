/**
 * 共享 ZIP 加固模块 —— 插件包与宠物包导入共用的解压安全策略。
 *
 * 统一覆盖：路径穿越、绝对路径、Windows 盘符、软链接条目、加密条目、
 * zip 炸弹（条目数 / 展开体积 / 单文件体积 / 压缩比）与解压超时。
 * 各服务通过 subject 参数保持自己的错误文案（"Plugin package ..." / "Pet pack package ..."）。
 */
const fs = require('fs')
const os = require('os')
const path = require('path')
const zlib = require('zlib')
const { Transform } = require('stream')
const { pipeline } = require('stream/promises')
const yauzl = require('yauzl')
const yazl = require('yazl')

const SAFE_ZIP_ENTRY_PATTERN = /^[^/\\\0][^\\\0]*$/

const DEFAULT_ZIP_LIMITS = Object.freeze({
  maxEntries: 1000,
  maxExpandedBytes: 100 * 1024 * 1024,
  maxFileBytes: 25 * 1024 * 1024,
  maxCompressionRatio: 100,
  timeoutMs: 15000
})

const assertSafeZipEntry = (entryName, { subject = 'Archive' } = {}) => {
  if (
    !SAFE_ZIP_ENTRY_PATTERN.test(entryName) ||
    path.isAbsolute(entryName) ||
    /^[a-zA-Z]:[\\/]/.test(entryName) ||
    entryName.split('/').includes('..')
  ) {
    throw new Error(`${subject} contains unsafe paths`)
  }
}

const assertNoSymlinks = (rootPath, { subject = 'Archive' } = {}) => {
  if (fs.lstatSync(rootPath).isSymbolicLink()) {
    throw new Error(`${subject} folders must not contain symlinks`)
  }

  const walk = (currentPath) => {
    const entries = fs.readdirSync(currentPath, { withFileTypes: true })
    for (const entry of entries) {
      const entryPath = path.join(currentPath, entry.name)
      const stats = fs.lstatSync(entryPath)
      if (stats.isSymbolicLink()) throw new Error(`${subject} folders must not contain symlinks`)
      if (stats.isDirectory()) walk(entryPath)
    }
  }
  walk(rootPath)
}

const getUnixFileType = (entry) => {
  const platform = (Number(entry.versionMadeBy) >>> 8) & 0xff
  if (platform !== 3) return 0
  return (Number(entry.externalFileAttributes) >>> 16) & 0o170000
}

const isUnsupportedLinkEntry = (entry) => {
  const fileType = getUnixFileType(entry)
  return fileType !== 0 && fileType !== 0o040000 && fileType !== 0o100000
}

const closeZipQuietly = (zipFile) => {
  try {
    zipFile?.close?.()
  } catch (_) {}
}

const normalizeZipError = (error, subject) => {
  if (/invalid relative path|absolute path|backslash/i.test(String(error?.message || ''))) {
    return new Error(`${subject} contains unsafe paths`)
  }
  return error
}

const openZipArchive = (zipPath) => yauzl.openPromise(zipPath, {
  autoClose: false,
  decodeStrings: true,
  strictFileNames: true,
  validateEntrySizes: true
})

const inspectZipArchive = async ({ zipPath, signal, subject = 'Archive', limits = null }) => {
  if (signal?.aborted) throw signal.reason || new Error(`${subject} inspection aborted`)
  const zipFile = await openZipArchive(zipPath)
  const abort = () => closeZipQuietly(zipFile)
  signal?.addEventListener?.('abort', abort, { once: true })
  const entries = []
  try {
    for await (const entry of zipFile.eachEntry()) {
      if (signal?.aborted) throw signal.reason || new Error(`${subject} inspection aborted`)
      entries.push({
        name: entry.fileName,
        compressedSize: entry.compressedSize,
        uncompressedSize: entry.uncompressedSize,
        isLink: isUnsupportedLinkEntry(entry),
        encrypted: entry.isEncrypted()
      })
      if (limits?.maxEntries && entries.length > limits.maxEntries) {
        throw new Error(`${subject} exceeds ZIP entry count limit`)
      }
    }
    return entries
  } catch (error) {
    throw normalizeZipError(error, subject)
  } finally {
    signal?.removeEventListener?.('abort', abort)
    closeZipQuietly(zipFile)
  }
}

const resolveEntryDestination = (destination, entryName, subject = 'Archive') => {
  assertSafeZipEntry(entryName, { subject })
  const root = path.resolve(destination)
  const targetPath = path.resolve(root, ...entryName.split('/'))
  const relative = path.relative(root, targetPath)
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) {
    throw new Error(`${subject} contains unsafe paths`)
  }
  return targetPath
}

const extractZipArchive = async ({
  zipPath,
  destination,
  signal,
  subject = 'Archive',
  limits = DEFAULT_ZIP_LIMITS
}) => {
  if (signal?.aborted) throw signal.reason || new Error(`${subject} extraction aborted`)
  const zipFile = await openZipArchive(zipPath)
  let activeStream = null
  const abort = () => {
    activeStream?.destroy?.(signal.reason)
    closeZipQuietly(zipFile)
  }
  signal?.addEventListener?.('abort', abort, { once: true })
  const extractedPaths = new Set()
  let expandedBytes = 0
  try {
    for await (const entry of zipFile.eachEntry()) {
      if (signal?.aborted) throw signal.reason || new Error(`${subject} extraction aborted`)
      const entryName = entry.fileName
      const targetPath = resolveEntryDestination(destination, entryName, subject)
      const normalizedTarget = process.platform === 'win32' ? targetPath.toLowerCase() : targetPath
      if (extractedPaths.has(normalizedTarget)) throw new Error(`${subject} contains duplicate paths`)
      extractedPaths.add(normalizedTarget)
      if (entry.isEncrypted()) throw new Error(`Encrypted ${subject.toLowerCase()}s are not supported`)
      if (isUnsupportedLinkEntry(entry)) throw new Error(`${subject} must not contain links`)
      assertArchiveLimits([{
        name: entryName,
        compressedSize: entry.compressedSize,
        uncompressedSize: entry.uncompressedSize,
        isLink: false,
        encrypted: false
      }], { ...limits, maxEntries: 1, maxExpandedBytes: limits.maxFileBytes }, { subject })
      if (entryName.endsWith('/')) {
        fs.mkdirSync(targetPath, { recursive: true })
        continue
      }
      fs.mkdirSync(path.dirname(targetPath), { recursive: true })
      activeStream = await zipFile.openReadStreamPromise(entry)
      let fileBytes = 0
      const limiter = new Transform({
        transform (chunk, encoding, callback) {
          fileBytes += chunk.byteLength
          expandedBytes += chunk.byteLength
          if (fileBytes > limits.maxFileBytes) return callback(new Error(`${subject} exceeds ZIP single file size limit`))
          if (expandedBytes > limits.maxExpandedBytes) return callback(new Error(`${subject} exceeds ZIP expanded size limit`))
          callback(null, chunk)
        }
      })
      await pipeline(activeStream, limiter, fs.createWriteStream(targetPath, { flags: 'wx' }), { signal })
      activeStream = null
    }
  } catch (error) {
    throw normalizeZipError(error, subject)
  } finally {
    activeStream?.destroy?.()
    signal?.removeEventListener?.('abort', abort)
    closeZipQuietly(zipFile)
  }
}

const assertArchiveLimits = (entries, limits, { subject = 'Archive' } = {}) => {
  if (entries.length > limits.maxEntries) throw new Error(`${subject} exceeds ZIP entry count limit`)
  let expandedBytes = 0
  const normalizedNames = new Set()
  for (const entry of entries) {
    assertSafeZipEntry(entry.name, { subject })
    const normalizedName = process.platform === 'win32' ? entry.name.toLowerCase() : entry.name
    if (normalizedNames.has(normalizedName)) throw new Error(`${subject} contains duplicate paths`)
    normalizedNames.add(normalizedName)
    if (entry.isLink) throw new Error(`${subject} must not contain links`)
    if (entry.encrypted) throw new Error(`Encrypted ${subject.toLowerCase()}s are not supported`)
    if (!Number.isFinite(entry.uncompressedSize) || !Number.isFinite(entry.compressedSize)) {
      throw new Error(`${subject} metadata is invalid`)
    }
    if (entry.uncompressedSize > limits.maxFileBytes) throw new Error(`${subject} exceeds ZIP single file size limit`)
    expandedBytes += entry.uncompressedSize
    if (expandedBytes > limits.maxExpandedBytes) throw new Error(`${subject} exceeds ZIP expanded size limit`)
    const ratio = entry.compressedSize > 0 ? entry.uncompressedSize / entry.compressedSize : (entry.uncompressedSize > 0 ? Infinity : 1)
    if (ratio > limits.maxCompressionRatio) throw new Error(`${subject} exceeds ZIP compression ratio limit`)
  }
}

const runArchiveOperation = async (operation, timeoutMs, { subject = 'Archive' } = {}) => {
  const controller = new AbortController()
  let timeoutId
  const timeout = new Promise((resolve, reject) => {
    timeoutId = setTimeout(() => {
      const error = new Error(`${subject} extraction timed out`)
      controller.abort(error)
      reject(error)
    }, timeoutMs)
    timeoutId.unref?.()
  })
  try {
    return await Promise.race([Promise.resolve().then(() => operation(controller.signal)), timeout])
  } finally {
    clearTimeout(timeoutId)
  }
}

const extractZipToTemp = async (zipPath, {
  subject = 'Archive',
  folderSubject = subject,
  tempPrefix = 'openpet-archive-',
  tempRoot = os.tmpdir(),
  limits = DEFAULT_ZIP_LIMITS,
  inspectArchive = inspectZipArchive,
  extractArchive = extractZipArchive
} = {}) => {
  if (!fs.existsSync(zipPath)) throw new Error(`${subject} does not exist`)
  const entries = await runArchiveOperation(
    (signal) => inspectArchive({ zipPath, timeoutMs: limits.timeoutMs, signal, subject, limits }),
    limits.timeoutMs,
    { subject }
  )
  assertArchiveLimits(entries, limits, { subject })
  const stagingPath = fs.mkdtempSync(path.join(tempRoot, tempPrefix))
  try {
    await runArchiveOperation(
      (signal) => extractArchive({ zipPath, destination: stagingPath, timeoutMs: limits.timeoutMs, signal, subject, limits }),
      limits.timeoutMs,
      { subject }
    )
    assertNoSymlinks(stagingPath, { subject: folderSubject })
    return stagingPath
  } catch (error) {
    fs.rmSync(stagingPath, { recursive: true, force: true })
    throw error
  }
}

const listDirectoryEntries = (rootPath, currentPath = rootPath, entries = []) => {
  for (const dirent of fs.readdirSync(currentPath, { withFileTypes: true }).sort((left, right) => left.name.localeCompare(right.name))) {
    const absolutePath = path.join(currentPath, dirent.name)
    const relativePath = path.relative(rootPath, absolutePath).split(path.sep).join('/')
    const stats = fs.lstatSync(absolutePath)
    if (stats.isSymbolicLink()) throw new Error('Archive source folders must not contain symlinks')
    if (stats.isDirectory()) {
      entries.push({ absolutePath, relativePath: `${relativePath}/`, directory: true, stats })
      listDirectoryEntries(rootPath, absolutePath, entries)
    } else if (stats.isFile()) {
      entries.push({ absolutePath, relativePath, directory: false, stats })
    } else {
      throw new Error('Archive source folders must contain only regular files and directories')
    }
  }
  return entries
}

const writeZipFromDirectory = async (sourceDir, outputPath) => {
  const zipFile = new yazl.ZipFile()
  fs.rmSync(outputPath, { force: true })
  fs.mkdirSync(path.dirname(outputPath), { recursive: true })
  for (const entry of listDirectoryEntries(sourceDir)) {
    if (entry.directory) {
      zipFile.addEmptyDirectory(entry.relativePath, { mtime: entry.stats.mtime, mode: entry.stats.mode })
    } else {
      zipFile.addFile(entry.absolutePath, entry.relativePath, { mtime: entry.stats.mtime, mode: entry.stats.mode })
    }
  }
  const output = fs.createWriteStream(outputPath, { flags: 'wx' })
  try {
    const completed = pipeline(zipFile.outputStream, output)
    zipFile.end()
    await completed
  } catch (error) {
    fs.rmSync(outputPath, { force: true })
    throw error
  }
}

const writeZipEntriesSync = (entries, outputPath) => {
  const localParts = []
  const centralParts = []
  let localOffset = 0
  const dosDate = ((2026 - 1980) << 9) | (1 << 5) | 1

  for (const item of entries) {
    const rawName = String(item.name || '').replace(/\\/g, '/')
    const isDirectory = Boolean(item.directory || rawName.endsWith('/'))
    const entryName = isDirectory && !rawName.endsWith('/') ? `${rawName}/` : rawName
    const nameBytes = Buffer.from(entryName, 'utf8')
    const rawData = isDirectory
      ? Buffer.alloc(0)
      : Buffer.isBuffer(item.data) ? item.data : Buffer.from(String(item.data ?? ''), 'utf8')
    const defaultMode = isDirectory ? 0o040755 : 0o100644
    const unixMode = Number.isInteger(item.mode) ? item.mode : defaultMode
    const isSymlink = (unixMode & 0o170000) === 0o120000
    const useDeflate = !isDirectory && !isSymlink && rawData.length > 0
    const compressedData = useDeflate ? zlib.deflateRawSync(rawData) : rawData
    const method = useDeflate ? 8 : 0
    const crc = (zlib.crc32(rawData) >>> 0)

    const localHeader = Buffer.alloc(30)
    localHeader.writeUInt32LE(0x04034b50, 0)
    localHeader.writeUInt16LE(20, 4)
    localHeader.writeUInt16LE(0x0800, 6)
    localHeader.writeUInt16LE(method, 8)
    localHeader.writeUInt16LE(0, 10)
    localHeader.writeUInt16LE(dosDate, 12)
    localHeader.writeUInt32LE(crc, 14)
    localHeader.writeUInt32LE(compressedData.length, 18)
    localHeader.writeUInt32LE(rawData.length, 22)
    localHeader.writeUInt16LE(nameBytes.length, 26)
    localHeader.writeUInt16LE(0, 28)
    localParts.push(localHeader, nameBytes, compressedData)

    const centralHeader = Buffer.alloc(46)
    centralHeader.writeUInt32LE(0x02014b50, 0)
    centralHeader.writeUInt16LE((3 << 8) | 20, 4)
    centralHeader.writeUInt16LE(20, 6)
    centralHeader.writeUInt16LE(0x0800, 8)
    centralHeader.writeUInt16LE(method, 10)
    centralHeader.writeUInt16LE(0, 12)
    centralHeader.writeUInt16LE(dosDate, 14)
    centralHeader.writeUInt32LE(crc, 16)
    centralHeader.writeUInt32LE(compressedData.length, 20)
    centralHeader.writeUInt32LE(rawData.length, 24)
    centralHeader.writeUInt16LE(nameBytes.length, 28)
    centralHeader.writeUInt16LE(0, 30)
    centralHeader.writeUInt16LE(0, 32)
    centralHeader.writeUInt16LE(0, 34)
    centralHeader.writeUInt16LE(0, 36)
    centralHeader.writeUInt32LE((((unixMode & 0xffff) << 16) | (isDirectory ? 0x10 : 0)) >>> 0, 38)
    centralHeader.writeUInt32LE(localOffset, 42)
    centralParts.push(centralHeader, nameBytes)

    localOffset += localHeader.length + nameBytes.length + compressedData.length
  }

  const centralBuffer = Buffer.concat(centralParts)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(0, 4)
  eocd.writeUInt16LE(0, 6)
  eocd.writeUInt16LE(entries.length, 8)
  eocd.writeUInt16LE(entries.length, 10)
  eocd.writeUInt32LE(centralBuffer.length, 12)
  eocd.writeUInt32LE(localOffset, 16)
  eocd.writeUInt16LE(0, 20)

  fs.rmSync(outputPath, { force: true })
  fs.mkdirSync(path.dirname(outputPath), { recursive: true })
  fs.writeFileSync(outputPath, Buffer.concat([...localParts, centralBuffer, eocd]))
  return outputPath
}

const writeZipFromDirectorySync = (sourceDir, outputPath, { prefix = '' } = {}) => {
  const resolvedOutput = path.resolve(outputPath)
  const normalizedPrefix = prefix ? `${String(prefix).replace(/\\/g, '/').replace(/\/+$/, '')}/` : ''
  const entries = []
  if (normalizedPrefix) {
    entries.push({ name: normalizedPrefix, directory: true })
  }
  for (const entry of listDirectoryEntries(sourceDir)) {
    if (path.resolve(entry.absolutePath) === resolvedOutput) continue
    if (entry.directory) {
      entries.push({ name: `${normalizedPrefix}${entry.relativePath}`, directory: true })
    } else {
      entries.push({
        name: `${normalizedPrefix}${entry.relativePath}`,
        data: fs.readFileSync(entry.absolutePath)
      })
    }
  }
  return writeZipEntriesSync(entries, outputPath)
}

const readZipEntriesSync = (zipPath, {
  limits = DEFAULT_ZIP_LIMITS,
  subject = 'Archive',
  fsImpl = fs
} = {}) => {
  const buffer = fsImpl.readFileSync(zipPath)
  if (buffer.length < 22) throw new Error(`${subject} is not a valid ZIP archive`)
  let eocdOffset = -1
  const minEocdOffset = Math.max(0, buffer.length - 65557)
  for (let offset = buffer.length - 22; offset >= minEocdOffset; offset -= 1) {
    if (buffer.readUInt32LE(offset) === 0x06054b50) {
      const commentLength = buffer.readUInt16LE(offset + 20)
      if (offset + 22 + commentLength === buffer.length) {
        eocdOffset = offset
        break
      }
    }
  }
  if (eocdOffset < 0) throw new Error(`${subject} is missing ZIP central directory`)
  const totalEntries = buffer.readUInt16LE(eocdOffset + 10)
  const centralSize = buffer.readUInt32LE(eocdOffset + 12)
  const centralOffset = buffer.readUInt32LE(eocdOffset + 16)
  if (centralOffset + centralSize > eocdOffset) {
    throw new Error(`${subject} ZIP central directory is truncated`)
  }

  const parsedEntries = []
  let cursor = centralOffset
  for (let index = 0; index < totalEntries; index += 1) {
    if (cursor + 46 > eocdOffset || buffer.readUInt32LE(cursor) !== 0x02014b50) {
      throw new Error(`${subject} ZIP central directory entry is invalid`)
    }
    const flags = buffer.readUInt16LE(cursor + 8)
    const method = buffer.readUInt16LE(cursor + 10)
    const crc = buffer.readUInt32LE(cursor + 16)
    const compressedSize = buffer.readUInt32LE(cursor + 20)
    const uncompressedSize = buffer.readUInt32LE(cursor + 24)
    const nameLen = buffer.readUInt16LE(cursor + 28)
    const extraLen = buffer.readUInt16LE(cursor + 30)
    const commentLen = buffer.readUInt16LE(cursor + 32)
    const externalAttrs = buffer.readUInt32LE(cursor + 38)
    const localOffset = buffer.readUInt32LE(cursor + 42)
    const headerEnd = cursor + 46 + nameLen + extraLen + commentLen
    if (headerEnd > eocdOffset) throw new Error(`${subject} ZIP central directory entry overflows`)
    const name = buffer.subarray(cursor + 46, cursor + 46 + nameLen).toString('utf8')
    const unixType = ((externalAttrs >>> 16) & 0o170000)
    const isLink = unixType === 0o120000
    const encrypted = (flags & 0x01) !== 0
    parsedEntries.push({
      name,
      method,
      crc,
      compressedSize,
      uncompressedSize,
      localOffset,
      isLink,
      encrypted,
      directory: name.endsWith('/') || ((externalAttrs & 0x10) !== 0 && uncompressedSize === 0)
    })
    cursor = headerEnd
  }

  assertArchiveLimits(parsedEntries, limits, { subject })
  return { buffer, entries: parsedEntries }
}

const extractZipArchiveSync = (zipPath, destination, {
  limits = DEFAULT_ZIP_LIMITS,
  subject = 'Archive',
  fsImpl = fs,
  validateEntry = null
} = {}) => {
  const { buffer, entries } = readZipEntriesSync(zipPath, { limits, subject, fsImpl })
  const resolvedRoot = path.resolve(destination)
  fsImpl.mkdirSync(resolvedRoot, { recursive: true })
  const entryNames = []

  for (const entry of entries) {
    if (typeof validateEntry === 'function') validateEntry(entry.name)
    entryNames.push(entry.name)
    const targetPath = path.resolve(resolvedRoot, ...entry.name.split('/').filter(Boolean))
    const relative = path.relative(resolvedRoot, targetPath)
    if (relative.startsWith('..') || path.isAbsolute(relative)) {
      throw new Error(`${subject} contains unsafe paths`)
    }
    if (entry.directory) {
      fsImpl.mkdirSync(targetPath, { recursive: true })
      continue
    }
    if (entry.localOffset + 30 > buffer.length || buffer.readUInt32LE(entry.localOffset) !== 0x04034b50) {
      throw new Error(`${subject} ZIP local file header is invalid`)
    }
    const localNameLen = buffer.readUInt16LE(entry.localOffset + 26)
    const localExtraLen = buffer.readUInt16LE(entry.localOffset + 28)
    const dataStart = entry.localOffset + 30 + localNameLen + localExtraLen
    const dataEnd = dataStart + entry.compressedSize
    if (dataEnd > buffer.length) throw new Error(`${subject} ZIP compressed payload is truncated`)
    const compressedSlice = buffer.subarray(dataStart, dataEnd)
    let rawData
    if (entry.method === 0) {
      rawData = compressedSlice
    } else if (entry.method === 8) {
      rawData = zlib.inflateRawSync(compressedSlice, { maxOutputLength: limits.maxFileBytes })
    } else {
      throw new Error(`${subject} uses unsupported ZIP compression method ${entry.method}`)
    }
    if (rawData.length !== entry.uncompressedSize) {
      throw new Error(`${subject} ZIP uncompressed size mismatch`)
    }
    if ((zlib.crc32(rawData) >>> 0) !== entry.crc) {
      throw new Error(`${subject} ZIP CRC32 mismatch`)
    }
    fsImpl.mkdirSync(path.dirname(targetPath), { recursive: true })
    fsImpl.writeFileSync(targetPath, rawData)
  }

  return entryNames
}

module.exports = {
  DEFAULT_ZIP_LIMITS,
  SAFE_ZIP_ENTRY_PATTERN,
  assertArchiveLimits,
  assertNoSymlinks,
  assertSafeZipEntry,
  extractZipArchive,
  extractZipArchiveSync,
  extractZipToTemp,
  inspectZipArchive,
  readZipEntriesSync,
  runArchiveOperation,
  writeZipEntriesSync,
  writeZipFromDirectory,
  writeZipFromDirectorySync
}
