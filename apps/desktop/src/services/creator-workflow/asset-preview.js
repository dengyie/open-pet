// Bounded on-demand image asset preview loader scoped to a safe Creator run directory.
const path = require('path')
const { CREATOR_STUDIO_PLUGIN_ID, normalizeText } = require('./values')
const { getSafeCreatorRunDir, isPathInsideDirectory, isSafeRunId, normalizeSafeRelativePath } = require('./paths')
const { canPreviewImageFile, createAssetPreviewDataUrl } = require('./media')
const { sanitizeProgressReason } = require('./failure')

const createAssetPreviewFailure = ({ code, message, relativePath }) => ({
  ok: false,
  code,
  message,
  relativePath,
  previewDataUrl: ''
})

const createGetAssetPreview = ({ assertPluginReady, pluginService }) => async ({ runId, relativePath } = {}) => {
  const normalizedRunId = normalizeText(runId)
  const safeRelative = normalizeSafeRelativePath(relativePath)
  if (!normalizedRunId || !safeRelative) {
    return createAssetPreviewFailure({
      code: 'missing_asset_preview_target',
      message: '缺少 runId 或资源相对路径',
      relativePath: safeRelative
    })
  }
  if (!isSafeRunId(normalizedRunId)) {
    return createAssetPreviewFailure({
      code: 'invalid_run_id',
      message: 'runId 不符合安全格式',
      relativePath: safeRelative
    })
  }
  if (!safeRelative.startsWith(`runs/${normalizedRunId}/`)) {
    return createAssetPreviewFailure({
      code: 'asset_path_outside_run',
      message: '资源路径必须位于当前 run 目录内',
      relativePath: safeRelative
    })
  }
  try {
    assertPluginReady()
    const pluginDataDir = pluginService.getPluginCreatorDataDir(CREATOR_STUDIO_PLUGIN_ID)
    const safeRun = getSafeCreatorRunDir({ pluginDataDir, runId: normalizedRunId, requireExisting: true })
    if (!safeRun) {
      return createAssetPreviewFailure({
        code: 'run_not_found',
        message: '当前 run 不存在或已越出数据边界',
        relativePath: safeRelative
      })
    }
    const assetRelativePath = safeRelative.slice(`runs/${normalizedRunId}/`.length)
    const resolved = path.resolve(safeRun.runDir, assetRelativePath)
    if (!isPathInsideDirectory({ rootPath: safeRun.runDir, targetPath: resolved, requireExisting: true })) {
      return createAssetPreviewFailure({
        code: 'asset_path_outside_run',
        message: '资源路径越界',
        relativePath: safeRelative
      })
    }
    if (!canPreviewImageFile(resolved)) {
      return createAssetPreviewFailure({
        code: 'asset_preview_unavailable',
        message: '该资源不可预览（不存在、过大或格式不支持）',
        relativePath: safeRelative
      })
    }
    const previewDataUrl = await createAssetPreviewDataUrl(resolved)
    if (!previewDataUrl) {
      return createAssetPreviewFailure({
        code: 'asset_preview_unavailable',
        message: '资源预览生成失败',
        relativePath: safeRelative
      })
    }
    return {
      ok: true,
      code: 'asset_preview_ready',
      message: 'ok',
      relativePath: safeRelative,
      previewDataUrl
    }
  } catch (error) {
    return createAssetPreviewFailure({
      code: 'asset_preview_failed',
      message: sanitizeProgressReason(error?.message || '资源预览失败'),
      relativePath: safeRelative
    })
  }
}

module.exports = { createGetAssetPreview }
