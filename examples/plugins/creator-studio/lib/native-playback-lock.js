const fs = require('node:fs')
const crypto = require('node:crypto')

const LEGACY_LOCK_STALE_MS = 30 * 60 * 1000
const sameFile = (a, b) => a.dev === b.dev && a.ino === b.ino
const busy = () => Object.assign(new Error('Native playback build is already in progress for this run'), {
  code: 'native_playback_busy', retryable: true
})

const removeAbandonedLock = lockPath => {
  const stat = fs.lstatSync(lockPath)
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 4096 ||
    (typeof process.getuid === 'function' && stat.uid !== process.getuid())) throw busy()
  const text = fs.readFileSync(lockPath, 'utf8')
  let owner
  try { owner = JSON.parse(text) } catch (_) { /* Legacy locks were empty. */ }
  if (owner?.version === 1 && Number.isSafeInteger(owner.pid) && owner.pid > 0 && typeof owner.token === 'string') {
    let exited = false
    try { process.kill(owner.pid, 0) } catch (error) {
      // EPERM and other uncertain states do not prove that the owner exited.
      exited = error.code === 'ESRCH'
    }
    if (!exited) throw busy()
  } else if (text.trim() || Date.now() - stat.mtimeMs < LEGACY_LOCK_STALE_MS) {
    throw busy()
  }
  if (!sameFile(stat, fs.lstatSync(lockPath))) throw busy()
  console.error('Removing abandoned native playback lock:', lockPath, '(conversion can be rebuilt from retained sources)')
  fs.unlinkSync(lockPath)
}

const acquireNativePlaybackLock = lockPath => {
  let fd
  try { fd = fs.openSync(lockPath, 'wx', 0o600) } catch (error) {
    if (error.code !== 'EEXIST') throw error
    removeAbandonedLock(lockPath)
    try { fd = fs.openSync(lockPath, 'wx', 0o600) } catch (retryError) {
      if (retryError.code === 'EEXIST') throw busy()
      throw retryError
    }
  }
  const stat = fs.fstatSync(fd)
  const release = () => {
    fs.closeSync(fd)
    if (fs.existsSync(lockPath) && sameFile(stat, fs.lstatSync(lockPath))) fs.unlinkSync(lockPath)
  }
  try {
    fs.writeFileSync(fd, JSON.stringify({ version: 1, pid: process.pid, token: crypto.randomUUID() }) + '\n')
  } catch (error) {
    try { release() } catch (_) { /* Preserve the original write failure. */ }
    throw error
  }
  return release
}

module.exports = { acquireNativePlaybackLock }
