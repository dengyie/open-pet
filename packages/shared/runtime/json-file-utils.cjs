/**
 * 原子 JSON 文件写入工具。
 *
 * 提供原子写入保证：tmp+rename 防止并发覆盖或崩溃导致的部分文件，
 * 写入带 flush 保证落盘，失败时清理临时文件后再抛错。
 *
 * 从 settings.js 提取。当前采用方：settings.js、ai-talk-store.js、
 * pet-pack-service.js、creator-workflow-service.js。
 *
 * 以下两处保留各自实现，不要"顺手"合并进来：
 *  - system-cursor-service.js：写 helper 配置需要 mode 0o600 + 写后 chmod，
 *    该文件可能含 loopback token，权限收紧是安全要求而非风格差异。
 *  - hatch-pet-agent-store.js：写入前要过 sanitizeAgentArtifact()，且用注入的
 *    fsImpl（测试替身）而非直接 require('fs')。
 */
const fs = require('fs')
const path = require('path')

const WINDOWS_RENAME_RETRYABLE_CODES = new Set(['EPERM', 'EACCES', 'EBUSY'])
const WINDOWS_RENAME_WAIT_BUFFER = new Int32Array(new SharedArrayBuffer(4))

const renameWithWindowsRetrySync = (sourcePath, targetPath, {
  platform = process.platform,
  renameSync = fs.renameSync,
  maxRetries = 4
} = {}) => {
  for (let attempt = 0; ; attempt += 1) {
    try {
      renameSync(sourcePath, targetPath)
      return
    } catch (error) {
      if (platform !== 'win32' || attempt >= maxRetries || !WINDOWS_RENAME_RETRYABLE_CODES.has(error?.code)) {
        throw error
      }
      Atomics.wait(WINDOWS_RENAME_WAIT_BUFFER, 0, 0, 15 * (attempt + 1))
    }
  }
}

const rmSyncWithWindowsRetry = (targetPath, {
  recursive = true,
  force = true,
  platform = process.platform,
  rmSync = fs.rmSync,
  maxRetries = 6
} = {}) => {
  for (let attempt = 0; ; attempt += 1) {
    try {
      rmSync(targetPath, { recursive, force })
      return
    } catch (error) {
      if (platform !== 'win32' || attempt >= maxRetries || !WINDOWS_RENAME_RETRYABLE_CODES.has(error?.code)) {
        throw error
      }
      Atomics.wait(WINDOWS_RENAME_WAIT_BUFFER, 0, 0, 15 * (attempt + 1))
    }
  }
}

const isPathInside = (rootPath, targetPath, { allowEqual = true, platform = process.platform } = {}) => {
  const pathImpl = platform === 'win32' ? path.win32 : path.posix
  const resolvedRoot = pathImpl.resolve(rootPath)
  const resolvedTarget = pathImpl.resolve(targetPath)
  const rel = pathImpl.relative(resolvedRoot, resolvedTarget)
  if (rel === '') return allowEqual
  if (rel === '..' || rel.startsWith(`..${pathImpl.sep}`) || pathImpl.isAbsolute(rel)) return false
  if (platform === 'win32') {
    const left = resolvedRoot.toLowerCase()
    const right = resolvedTarget.toLowerCase()
    const rootWithSep = left.endsWith(pathImpl.sep) ? left : `${left}${pathImpl.sep}`
    return (allowEqual && right === left) || right.startsWith(rootWithSep)
  }
  const rootWithSep = resolvedRoot.endsWith(pathImpl.sep) ? resolvedRoot : `${resolvedRoot}${pathImpl.sep}`
  return (allowEqual && resolvedTarget === resolvedRoot) || resolvedTarget.startsWith(rootWithSep)
}

/**
 * 原子写入 JSON 文件。
 *
 * @param {string} filePath - 目标路径
 * @param {*} value - 可序列化值
 * @throws {Error} 当目录创建或写入失败时抛错（调用方可记录诊断）
 */
const writeJsonAtomic = (filePath, value) => {
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  const temporaryPath = `${filePath}.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2)}.tmp`
  try {
    fs.writeFileSync(temporaryPath, `${JSON.stringify(value, null, 2)}\n`, {
      encoding: 'utf-8',
      flush: true
    })
    renameWithWindowsRetrySync(temporaryPath, filePath)
  } catch (error) {
    try {
      fs.rmSync(temporaryPath, { force: true })
    } catch (_) {}
    throw error
  }
}

module.exports = {
  renameWithWindowsRetrySync,
  rmSyncWithWindowsRetry,
  isPathInside,
  writeJsonAtomic
}
