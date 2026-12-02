const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const sharp = require('./sharp-compat')

const videoDirectUseDecision = () => ({
  gate: { ok: true, policy: 'video-direct-use-v1', outcome: 'not-evaluated', failures: [] },
  recommended: true,
  qualityWarningCodes: []
})

// Runtime format checks only: no pixel similarity, identity, motion or scores.
const assertVideoRuntimeFrames = async ({ dataDir, frames, expectedFrameCount }) => {
  if (!Array.isArray(frames) || frames.length !== expectedFrameCount) throw new Error('Video runtime frame count is invalid')
  const root = fs.realpathSync.native(dataDir)
  for (const frame of frames) {
    const file = fs.realpathSync.native(frame.path)
    const relative = path.relative(root, file)
    if (!relative || relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative) || !fs.statSync(file).isFile()) throw new Error('Video runtime frame escaped data directory')
    if (frame.sha256 && crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex') !== frame.sha256) throw new Error('Video runtime frame hash mismatch')
    const { info } = await sharp(file).raw().toBuffer({ resolveWithObject: true })
    if (info.width !== 128 || info.height !== 128) throw new Error('Video runtime frame dimensions are invalid')
  }
}

module.exports = { videoDirectUseDecision, assertVideoRuntimeFrames }
