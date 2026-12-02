const fs = require('node:fs')
const path = require('node:path')

const WINDOWS_RETRYABLE_FS_CODES = new Set(['EPERM', 'EACCES', 'EBUSY', 'ENOTEMPTY'])
const SLEEP_BUFFER = typeof SharedArrayBuffer === 'function' ? new Int32Array(new SharedArrayBuffer(4)) : null

const sleepSync = (delayMs) => {
  const ms = Math.max(1, Math.min(100, Number(delayMs) || 15))
  if (SLEEP_BUFFER && typeof Atomics?.wait === 'function') {
    try {
      Atomics.wait(SLEEP_BUFFER, 0, 0, ms)
      return
    } catch (_) {
      // Fall back to bounded spin on main threads that disallow Atomics.wait.
    }
  }
  const deadline = Date.now() + ms
  while (Date.now() < deadline) {
    // Bounded retry delay for transient Windows NTFS locks.
  }
}

const renameWithWindowsRetrySync = (sourcePath, targetPath, {
  fsImpl = fs,
  platform = process.platform,
  maxAttempts = 8,
  baseDelayMs = 15
} = {}) => {
  const attempts = platform === 'win32' ? Math.max(1, Number(maxAttempts) || 8) : 1
  let lastError = null
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      fsImpl.renameSync(sourcePath, targetPath)
      return
    } catch (error) {
      lastError = error
      if (platform !== 'win32' || !WINDOWS_RETRYABLE_FS_CODES.has(error?.code) || attempt >= attempts) {
        throw error
      }
      sleepSync(baseDelayMs * attempt)
    }
  }
  throw lastError
}

const rmWithWindowsRetrySync = (targetPath, options = {}, {
  fsImpl = fs,
  platform = process.platform
} = {}) => {
  const merged = platform === 'win32'
    ? { recursive: true, force: true, maxRetries: 6, retryDelay: 40, ...options }
    : options
  fsImpl.rmSync(targetPath, merged)
}

const normalizeComparePath = (value, platform = process.platform) => {
  const resolved = path.resolve(String(value || ''))
  return platform === 'win32' ? resolved.toLowerCase() : resolved
}

const isPathInsideRoot = (rootPath, targetPath, { allowEqual = false, platform = process.platform } = {}) => {
  if (!rootPath || !targetPath) return false
  const rootCmp = normalizeComparePath(rootPath, platform)
  const targetCmp = normalizeComparePath(targetPath, platform)
  if (targetCmp === rootCmp) return Boolean(allowEqual)
  const sep = platform === 'win32' ? '\\' : path.sep
  const prefix = rootCmp.endsWith(sep) ? rootCmp : `${rootCmp}${sep}`
  return targetCmp.startsWith(prefix)
}

const findWinGetPackageBinary = (exeName, localAppData, existsSync = fs.existsSync, readdirSync = fs.readdirSync) => {
  if (!localAppData) return ''
  const packagesDir = path.join(localAppData, 'Microsoft', 'WinGet', 'Packages')
  if (!existsSync(packagesDir)) return ''
  try {
    for (const pkg of readdirSync(packagesDir, { withFileTypes: true })) {
      if (!pkg.isDirectory() || !/ffmpeg/i.test(pkg.name)) continue
      const pkgRoot = path.join(packagesDir, pkg.name)
      const directBin = path.join(pkgRoot, 'bin', exeName)
      if (existsSync(directBin)) return directBin
      for (const sub of readdirSync(pkgRoot, { withFileTypes: true })) {
        if (!sub.isDirectory()) continue
        const nestedBin = path.join(pkgRoot, sub.name, 'bin', exeName)
        if (existsSync(nestedBin)) return nestedBin
      }
    }
  } catch (_) {}
  return ''
}

const resolveMediaBinary = (command, envVarName, {
  platform = process.platform,
  env = process.env,
  existsSync = fs.existsSync,
  readdirSync = fs.readdirSync
} = {}) => {
  const explicitEnv = envVarName ? String(env?.[envVarName] || '').trim() : ''
  if (explicitEnv) return explicitEnv
  const raw = String(command || '').trim()
  if (platform !== 'win32' || (raw !== 'ffmpeg' && raw !== 'ffprobe')) return raw

  const exeName = `${raw}.exe`
  const pathValue = String(env?.PATH ?? env?.Path ?? env?.path ?? '')
  for (const dir of pathValue.split(path.delimiter).map((s) => s.trim()).filter(Boolean)) {
    const candidate = path.join(dir, exeName)
    if (existsSync(candidate)) return candidate
  }

  const localAppData = String(env?.LOCALAPPDATA || '')
  const userProfile = String(env?.USERPROFILE || '')
  const programData = String(env?.ProgramData || 'C:\\ProgramData')
  const wellKnown = [
    localAppData ? path.join(localAppData, 'Microsoft', 'WinGet', 'Links', exeName) : '',
    userProfile ? path.join(userProfile, 'scoop', 'shims', exeName) : '',
    path.join(programData, 'chocolatey', 'bin', exeName),
    path.join('C:\\ffmpeg\\bin', exeName)
  ].filter(Boolean)
  for (const candidate of wellKnown) {
    if (existsSync(candidate)) return candidate
  }

  const wingetBin = findWinGetPackageBinary(exeName, localAppData, existsSync, readdirSync)
  if (wingetBin) return wingetBin
  return raw
}

module.exports = {
  isPathInsideRoot,
  renameWithWindowsRetrySync,
  resolveMediaBinary,
  rmWithWindowsRetrySync
}
