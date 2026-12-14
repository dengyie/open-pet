const fs = require('fs')
const path = require('path')

const MAX_CUBISM_CORE_BYTES = 25 * 1024 * 1024
const CUBISM_CORE_SYMBOL = 'Live2DCubismCore'

const validateCubismCoreFile = (rawPath) => {
  if (typeof rawPath !== 'string' || !rawPath.trim()) {
    return { ok: false, error: 'Live2D Cubism Core file path is required' }
  }
  const resolved = path.resolve(rawPath.trim())
  if (path.extname(resolved).toLowerCase() !== '.js') {
    return { ok: false, error: 'Live2D Cubism Core file must be a .js file (live2dcubismcore.min.js)' }
  }
  let stat
  try {
    stat = fs.lstatSync(resolved)
  } catch {
    return { ok: false, error: 'Live2D Cubism Core file does not exist or cannot be read' }
  }
  if (!stat.isFile() || stat.isSymbolicLink()) {
    return { ok: false, error: 'Live2D Cubism Core path must be a regular local file' }
  }
  if (stat.size <= 0 || stat.size > MAX_CUBISM_CORE_BYTES) {
    return { ok: false, error: 'Live2D Cubism Core file size is invalid' }
  }
  let content = ''
  try {
    content = fs.readFileSync(resolved, 'utf-8')
  } catch {
    return { ok: false, error: 'Live2D Cubism Core file cannot be read' }
  }
  if (!content.includes(CUBISM_CORE_SYMBOL)) {
    return { ok: false, error: `Selected .js file does not contain ${CUBISM_CORE_SYMBOL}` }
  }
  return {
    ok: true,
    filePath: resolved,
    fileName: path.basename(resolved)
  }
}

const redactLive2dCoreStatus = (settingsOrPath) => {
  const rawPath = typeof settingsOrPath === 'string'
    ? settingsOrPath
    : settingsOrPath?.live2d?.cubismCorePath || ''
  if (!rawPath) {
    return { configured: false, fileName: '' }
  }
  const validation = validateCubismCoreFile(rawPath)
  if (!validation.ok) {
    return { configured: false, fileName: '' }
  }
  return {
    configured: true,
    fileName: validation.fileName
  }
}

const defaultPickCubismCoreFile = async () => {
  const { dialog, BrowserWindow } = require('electron')
  const parentWindow = BrowserWindow.getFocusedWindow() || BrowserWindow.getAllWindows()[0] || null
  const dialogOptions = {
    title: 'Select Live2D Cubism Core (live2dcubismcore.min.js)',
    properties: ['openFile'],
    filters: [{ name: 'JavaScript', extensions: ['js'] }]
  }
  return parentWindow
    ? dialog.showOpenDialog(parentWindow, dialogOptions)
    : dialog.showOpenDialog(dialogOptions)
}

const createLive2dCoreCommandHandler = ({
  settingsService,
  pickFile = defaultPickCubismCoreFile,
  onChanged
} = {}) => {
  if (!settingsService) throw new Error('settingsService is required')

  return async (operation) => {
    if (operation === 'get-live2d-core') {
      return redactLive2dCoreStatus(settingsService.get())
    }
    if (operation === 'clear-cubism-core') {
      const current = settingsService.get() || {}
      settingsService.save({
        ...current,
        live2d: {
          enabled: current?.live2d?.enabled !== false,
          cubismCorePath: ''
        }
      })
      await onChanged?.()
      return { configured: false, fileName: '' }
    }
    if (operation === 'pick-cubism-core') {
      const result = await pickFile()
      const selected = Array.isArray(result?.filePaths) ? result.filePaths[0] : ''
      if (!result || result.canceled || !selected) {
        return {
          canceled: true,
          ...redactLive2dCoreStatus(settingsService.get())
        }
      }
      const validation = validateCubismCoreFile(selected)
      if (!validation.ok) {
        throw Object.assign(new Error(validation.error), { code: 'VALIDATION_FAILED' })
      }
      const current = settingsService.get() || {}
      settingsService.save({
        ...current,
        live2d: {
          enabled: current?.live2d?.enabled !== false,
          cubismCorePath: validation.filePath
        }
      })
      await onChanged?.()
      return {
        canceled: false,
        configured: true,
        fileName: validation.fileName
      }
    }
    throw Object.assign(new Error(`Unsupported Live2D core command operation: ${operation}`), { code: 'VALIDATION_FAILED' })
  }
}

module.exports = {
  CUBISM_CORE_SYMBOL,
  validateCubismCoreFile,
  redactLive2dCoreStatus,
  createLive2dCoreCommandHandler
}
