const fs = require('node:fs')
const path = require('node:path')
const zlib = require('node:zlib')

const listDirectoryEntries = (rootPath, currentPath = rootPath, entries = []) => {
  for (const dirent of fs.readdirSync(currentPath, { withFileTypes: true }).sort((left, right) => left.name.localeCompare(right.name))) {
    const absolutePath = path.join(currentPath, dirent.name)
    const relativePath = path.relative(rootPath, absolutePath).split(path.sep).join('/')
    const stats = fs.lstatSync(absolutePath)
    if (stats.isSymbolicLink()) throw new Error('Archive source folders must not contain symlinks')
    if (stats.isDirectory()) {
      entries.push({ absolutePath, relativePath: `${relativePath}/`, directory: true })
      listDirectoryEntries(rootPath, absolutePath, entries)
    } else if (stats.isFile()) {
      entries.push({ absolutePath, relativePath, directory: false })
    } else {
      throw new Error('Archive source folders must contain only regular files and directories')
    }
  }
  return entries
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
    const unixMode = isDirectory ? 0o040755 : 0o100644
    const useDeflate = !isDirectory && rawData.length > 0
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

const writeZipFromDirectorySync = (sourceDir, outputPath) => {
  const resolvedOutput = path.resolve(outputPath)
  const entries = []
  for (const entry of listDirectoryEntries(sourceDir)) {
    if (path.resolve(entry.absolutePath) === resolvedOutput) continue
    if (entry.directory) {
      entries.push({ name: entry.relativePath, directory: true })
    } else {
      entries.push({
        name: entry.relativePath,
        data: fs.readFileSync(entry.absolutePath)
      })
    }
  }
  return writeZipEntriesSync(entries, outputPath)
}

module.exports = {
  writeZipEntriesSync,
  writeZipFromDirectorySync
}
