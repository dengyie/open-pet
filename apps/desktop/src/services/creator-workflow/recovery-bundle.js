// Hash-verified recovery bundle export helper for Creator runs.
const crypto = require('crypto')
const fs = require('fs')
const path = require('path')
const { CREATOR_STUDIO_PLUGIN_ID, normalizeText } = require('./values')
const { getSafeCreatorRunDir, isPathInsideDirectory, isRunRelativePath, isSafeRunId, normalizeSafeRelativePath } = require('./paths')
const { readJsonIfExists } = require('./media')
const { sanitizeProgressReason } = require('./failure')

const createExportRecoveryBundle = ({ assertPluginReady, pluginService }) => async ({ runId } = {}) => {
  const normalizedRunId = normalizeText(runId)
  if (!isSafeRunId(normalizedRunId)) {
    return {
      ok: false,
      code: 'invalid_run_id',
      message: '导出恢复包需要安全的 runId',
      runId: normalizedRunId,
      relativePath: '',
      sha256: '',
      byteSize: 0
    }
  }
  try {
    assertPluginReady()
    const pluginDataDir = pluginService.getPluginCreatorDataDir(CREATOR_STUDIO_PLUGIN_ID)
    const safeRun = getSafeCreatorRunDir({ pluginDataDir, runId: normalizedRunId, requireExisting: true })
    const run = safeRun ? readJsonIfExists(path.join(safeRun.runDir, 'run.json'), null) : null
    const relativePath = normalizeSafeRelativePath(run?.qualityFirst?.recovery?.relativePath)
    const expectedSha256 = normalizeText(run?.qualityFirst?.recovery?.sha256).toLowerCase()
    if (
      !safeRun ||
      !relativePath ||
      !isRunRelativePath({ runId: normalizedRunId, relativePath }) ||
      !/^[a-f0-9]{64}$/.test(expectedSha256)
    ) {
      throw new Error('当前 run 没有可验证的资产恢复包')
    }
    const absolutePath = path.resolve(pluginDataDir, relativePath)
    if (!isPathInsideDirectory({ rootPath: safeRun.runDir, targetPath: absolutePath, requireExisting: true })) {
      throw new Error('资产恢复包路径越出当前 run')
    }
    const bytes = fs.readFileSync(absolutePath)
    const actualSha256 = crypto.createHash('sha256').update(bytes).digest('hex')
    if (actualSha256 !== expectedSha256) throw new Error('资产恢复包 hash 校验失败')
    return {
      ok: true,
      code: 'recovery_bundle_ready',
      message: '资产恢复包已验证并保留在 Creator Studio run 中',
      runId: normalizedRunId,
      relativePath,
      sha256: actualSha256,
      byteSize: bytes.length
    }
  } catch (error) {
    return {
      ok: false,
      code: 'recovery_bundle_unavailable',
      message: sanitizeProgressReason(error?.message || '资产恢复包不可用'),
      runId: normalizedRunId,
      relativePath: '',
      sha256: '',
      byteSize: 0
    }
  }
}

module.exports = { createExportRecoveryBundle }
