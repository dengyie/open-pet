// Checkpoint ownership and byte integrity shared by discovery and import.
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const { getSafeCreatorRunDir, normalizeSafeRelativePath, isRunRelativePath } = require('./paths')

const readAcceptedActionFrames = ({ pluginDataDir, runId, record, includeBytes = false }) => {
  const safeRun = getSafeCreatorRunDir({ pluginDataDir, runId, requireExisting: true })
  const frames = record?.row?.frames
  if (!safeRun || record?.ok !== true || record.row?.fallback === true || !Array.isArray(frames) || !frames.length) {
    throw new Error('Accepted action frames are required')
  }
  const realRun = fs.realpathSync.native(safeRun.runDir)
  return frames.map(frame => {
    const relativePath = normalizeSafeRelativePath(frame?.relativePath || frame?.path)
    if (!isRunRelativePath({ runId, relativePath }) || !/^[a-f0-9]{64}$/.test(String(frame?.sha256 || ''))) {
      throw new Error('Action checkpoint frame path or hash is invalid')
    }
    const absolute = path.join(safeRun.dataRoot, relativePath)
    const stat = fs.lstatSync(absolute)
    if (!stat.isFile() || stat.isSymbolicLink() || !fs.realpathSync.native(absolute).startsWith(realRun + path.sep)) {
      throw new Error('Action checkpoint frame is not a regular file owned by this run')
    }
    const bytes = fs.readFileSync(absolute)
    if (crypto.createHash('sha256').update(bytes).digest('hex') !== frame.sha256) {
      throw new Error('Action checkpoint frame hash does not match')
    }
    return { path: absolute, ...(includeBytes ? { bytes } : {}) }
  })
}

module.exports = { readAcceptedActionFrames }
