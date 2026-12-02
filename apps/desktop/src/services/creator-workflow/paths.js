// Creator run path validation and containment; no workflow state.

const path = require('path')
const fs = require('fs')
const { normalizeText } = require('./values')

const SAFE_RUN_ID_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9_-]*$/

const SAFE_PATH_SEGMENT_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9_-]*$/

const normalizeSafeRelativePath = (value) => {
  const normalized = normalizeText(value).replace(/\\/g, '/')
  if (
    !normalized ||
    normalized.startsWith('/') ||
    /^[a-zA-Z]:\//.test(normalized) ||
    normalized.includes('\0') ||
    normalized.split('/').includes('..')
  ) {
    return ''
  }
  return normalized
}

const isSafeRunId = (value) => SAFE_RUN_ID_PATTERN.test(normalizeText(value))

const isSafePathSegment = (value) => SAFE_PATH_SEGMENT_PATTERN.test(normalizeText(value))

const isRelativeInside = (rootPath, targetPath) => {
  const left = process.platform === 'win32' ? rootPath.toLowerCase() : rootPath
  const right = process.platform === 'win32' ? targetPath.toLowerCase() : targetPath
  const relative = path.relative(left, right)
  return relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative)
}

const isPathInsideDirectory = ({ rootPath, targetPath, requireExisting = false }) => {
  try {
    const root = path.resolve(rootPath)
    const target = path.resolve(targetPath)
    if (!isRelativeInside(root, target)) return false
    if (!requireExisting) return true
    if (!fs.existsSync(root) || !fs.existsSync(target)) return false
    const rootStat = fs.lstatSync(root)
    const targetStat = fs.lstatSync(target)
    if (rootStat.isSymbolicLink() || targetStat.isSymbolicLink()) return false
    const realRoot = fs.realpathSync.native(root)
    const realTarget = fs.realpathSync.native(target)
    return isRelativeInside(realRoot, realTarget)
  } catch (_) {
    return false
  }
}

const getSafeCreatorRunDir = ({ pluginDataDir, runId, requireExisting = false }) => {
  const normalizedRunId = normalizeText(runId)
  if (!pluginDataDir || !isSafeRunId(normalizedRunId)) return null
  const dataRoot = path.resolve(pluginDataDir)
  const runsRoot = path.join(dataRoot, 'runs')
  const runDir = path.join(runsRoot, normalizedRunId)
  if (!isPathInsideDirectory({ rootPath: runsRoot, targetPath: runDir })) return null
  if (requireExisting && !isPathInsideDirectory({ rootPath: runsRoot, targetPath: runDir, requireExisting: true })) return null
  return { dataRoot, runsRoot, runDir, runId: normalizedRunId }
}

const isRunRelativePath = ({ runId, relativePath }) => {
  const normalizedRunId = normalizeText(runId)
  const normalizedPath = normalizeSafeRelativePath(relativePath)
  return Boolean(
    isSafeRunId(normalizedRunId) &&
    normalizedPath.startsWith(`runs/${normalizedRunId}/`)
  )
}

module.exports = {
  isSafeRunId,
  isSafePathSegment,
  getSafeCreatorRunDir,
  normalizeSafeRelativePath,
  isRunRelativePath,
  isPathInsideDirectory
}
