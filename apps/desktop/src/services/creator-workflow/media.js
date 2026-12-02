// Bounded local media reads and preview conversion; no Provider calls.

const fs = require('fs')
const path = require('path')
const { sanitizeLogText } = require('../log-safety')
const { getSafeCreatorRunDir, isPathInsideDirectory } = require('./paths')

const MIME_BY_EXT = Object.freeze({
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif'
})

const IMAGE_PREVIEW_INLINE_MAX_BYTES = 1_500_000

const IMAGE_PREVIEW_SOURCE_MAX_BYTES = 25_000_000

const PROMPT_TEXT_MAX_CHARS = 12000

// Status polling projects a bounded view; full paid evidence stays on disk/export.
const PROCESS_ASSET_MAX_FILES = 512

const PROCESS_ASSET_SCAN_MAX_ENTRIES = 4096

const PROCESS_CANDIDATE_MAX_FILES = 256

const canPreviewImageFile = (absolutePath) => {
  try {
    if (!absolutePath || !fs.existsSync(absolutePath) || !fs.statSync(absolutePath).isFile()) return false
    const size = fs.statSync(absolutePath).size
    if (!Number.isFinite(size) || size <= 0 || size > IMAGE_PREVIEW_SOURCE_MAX_BYTES) return false
    const ext = path.extname(absolutePath).toLowerCase()
    return Boolean(MIME_BY_EXT[ext]) && hasSupportedImageSignature(absolutePath)
  } catch (_) {
    return false
  }
}

const stripPreviewDataUrlsFromValue = (value) => {
  if (Array.isArray(value)) {
    return value.map((item) => stripPreviewDataUrlsFromValue(item))
  }
  if (!value || typeof value !== 'object') return value
  const next = {}
  for (const [key, item] of Object.entries(value)) {
    if (key === 'previewDataUrl') continue
    next[key] = stripPreviewDataUrlsFromValue(item)
  }
  return next
}

const toRunRelativePath = ({ pluginDataDir, runId, absolutePath }) => {
  const safeRun = getSafeCreatorRunDir({ pluginDataDir, runId, requireExisting: true })
  if (!safeRun) return ''
  const runRoot = safeRun.runDir
  const absolute = path.resolve(absolutePath)
  const relative = path.relative(runRoot, absolute).split(path.sep).join('/')
  if (!relative || relative === '..' || relative.startsWith('../') || path.isAbsolute(relative)) return ''
  if (!isPathInsideDirectory({ rootPath: runRoot, targetPath: absolute, requireExisting: true })) return ''
  return `runs/${safeRun.runId}/${relative}`
}

const fileToPreviewDataUrl = (absolutePath) => {
  try {
    if (!absolutePath || !fs.existsSync(absolutePath) || !fs.statSync(absolutePath).isFile()) return ''
    const size = fs.statSync(absolutePath).size
    if (!Number.isFinite(size) || size <= 0 || size > IMAGE_PREVIEW_INLINE_MAX_BYTES) return ''
    const ext = path.extname(absolutePath).toLowerCase()
    const mime = MIME_BY_EXT[ext]
    if (!mime) return ''
    return `data:${mime};base64,${fs.readFileSync(absolutePath).toString('base64')}`
  } catch (_) {
    return ''
  }
}

const createAssetPreviewDataUrl = async (absolutePath) => {
  if (!canPreviewImageFile(absolutePath)) return ''
  const inline = fileToPreviewDataUrl(absolutePath)
  if (inline) return inline
  try {
    const sharp = require('../sharp-compat')
    const render = async ({ width, quality }) => sharp(absolutePath, {
      animated: false,
      limitInputPixels: 40_000_000
    })
      .rotate()
      .resize({ width, height: width, fit: 'inside', withoutEnlargement: true })
      .webp({ quality, effort: 4 })
      .toBuffer()
    let preview = await render({ width: 768, quality: 82 })
    if (preview.length > IMAGE_PREVIEW_INLINE_MAX_BYTES) {
      preview = await render({ width: 512, quality: 70 })
    }
    if (!preview.length || preview.length > IMAGE_PREVIEW_INLINE_MAX_BYTES) return ''
    return `data:image/webp;base64,${preview.toString('base64')}`
  } catch (_) {
    return ''
  }
}

const readPromptTextIfExists = (absolutePath) => {
  try {
    if (!absolutePath || !fs.existsSync(absolutePath) || !fs.statSync(absolutePath).isFile()) return ''
    const text = fs.readFileSync(absolutePath, 'utf-8')
    return sanitizeLogText(String(text || ''), { maxChars: PROMPT_TEXT_MAX_CHARS })
  } catch (_) {
    return ''
  }
}

const listFilesRecursive = (dirPath, limit, matches, budget = { remaining: PROCESS_ASSET_SCAN_MAX_ENTRIES }) => {
  const results = []
  if (limit <= 0 || budget.remaining <= 0 || !dirPath || !fs.existsSync(dirPath)) return results
  const stack = [dirPath]
  while (stack.length && results.length < limit && budget.remaining > 0) {
    const current = stack.pop()
    budget.remaining -= 1
    let entries = []
    try { entries = fs.readdirSync(current, { withFileTypes: true }) } catch (_) { continue }
    for (const entry of entries) {
      if (results.length >= limit || budget.remaining <= 0) break
      budget.remaining -= 1
      const full = path.join(current, entry.name)
      if (entry.isDirectory()) stack.push(full)
      else if (entry.isFile() && matches(entry.name)) results.push(full)
    }
  }
  return results.sort()
}

const listImageFilesRecursive = (dirPath, limit = 24, budget) => listFilesRecursive(dirPath, limit, name => Boolean(MIME_BY_EXT[path.extname(name).toLowerCase()]), budget)

const listPromptFilesRecursive = (dirPath, limit = 256, budget) => listFilesRecursive(dirPath, limit, name => /\.(txt|md)$/i.test(name), budget)

const readJsonIfExists = (filePath, fallback = null) => {
  if (!filePath || !fs.existsSync(filePath)) return fallback
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf-8'))
  } catch (_) {
    return fallback
  }
}

const hasSupportedImageSignature = (absolutePath) => {
  try {
    const header = Buffer.alloc(12)
    const fd = fs.openSync(absolutePath, 'r')
    let bytesRead = 0
    try {
      bytesRead = fs.readSync(fd, header, 0, header.length, 0)
    } finally {
      fs.closeSync(fd)
    }
    if (bytesRead < 6) return false
    if (header.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return true
    if (header[0] === 0xff && header[1] === 0xd8 && header[2] === 0xff) return true
    if (header.subarray(0, 6).toString('ascii') === 'GIF87a' || header.subarray(0, 6).toString('ascii') === 'GIF89a') return true
    return bytesRead >= 12 && header.subarray(0, 4).toString('ascii') === 'RIFF' && header.subarray(8, 12).toString('ascii') === 'WEBP'
  } catch (_) {
    return false
  }
}

module.exports = {
  stripPreviewDataUrlsFromValue,
  readJsonIfExists,
  listImageFilesRecursive,
  canPreviewImageFile,
  createAssetPreviewDataUrl,
  PROMPT_TEXT_MAX_CHARS,
  PROCESS_ASSET_SCAN_MAX_ENTRIES,
  PROCESS_ASSET_MAX_FILES,
  toRunRelativePath,
  fileToPreviewDataUrl,
  PROCESS_CANDIDATE_MAX_FILES,
  listPromptFilesRecursive,
  readPromptTextIfExists,
  hasSupportedImageSignature,
  IMAGE_PREVIEW_INLINE_MAX_BYTES
}
