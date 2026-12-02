const fs = require('fs')
const path = require('path')
const { execFileSync } = require('child_process')
const { resolveCscCompilerPath } = require('./build-windows-job-runner')

const HELPER_NAME = 'OpenPetSystemCursor'

const buildWindowsSystemCursorHelper = ({
  platform = process.platform,
  arch = process.arch,
  projectRoot = path.resolve(__dirname, '..'),
  env = process.env,
  existsSync = fs.existsSync,
  execFileSyncImpl = execFileSync
} = {}) => {
  if (platform !== 'win32') {
    return { built: false, skipped: true, reason: 'unsupported-platform' }
  }

  const sourcePath = path.join(projectRoot, 'native', 'windows-system-cursor', `${HELPER_NAME}.cs`)
  if (!existsSync(sourcePath)) {
    throw new Error(`Windows system cursor helper source is missing: ${sourcePath}`)
  }

  const outputDir = path.join(projectRoot, 'build', 'native', arch)
  const outputPath = path.join(outputDir, `${HELPER_NAME}.exe`)
  fs.mkdirSync(outputDir, { recursive: true })

  const sourceModifiedAt = fs.statSync(sourcePath).mtimeMs
  if (existsSync(outputPath) && fs.statSync(outputPath).mtimeMs >= sourceModifiedAt) {
    return { built: false, skipped: true, reason: 'up-to-date', outputPath }
  }

  const cscPath = resolveCscCompilerPath({ env, existsSync })
  execFileSyncImpl(cscPath, [
    '/nologo',
    '/optimize+',
    '/target:exe',
    '/platform:anycpu',
    '/r:System.Drawing.dll',
    '/r:System.Runtime.Serialization.dll',
    '/r:System.Xml.dll',
    `/out:${outputPath}`,
    sourcePath
  ], {
    cwd: projectRoot,
    stdio: 'pipe',
    windowsHide: true
  })

  return { built: true, skipped: false, outputPath }
}

if (require.main === module) {
  try {
    const result = buildWindowsSystemCursorHelper()
    if (result.reason === 'unsupported-platform') {
      console.log('OpenPet Windows system cursor helper: skipped on non-Windows host')
    } else {
      const state = result.reason === 'up-to-date' ? 'up to date' : 'built'
      console.log(`OpenPet Windows system cursor helper: ${state} at ${result.outputPath}`)
    }
  } catch (error) {
    console.error(`OpenPet Windows system cursor helper build failed: ${error.message}`)
    process.exitCode = 1
  }
}

module.exports = {
  HELPER_NAME,
  buildWindowsSystemCursorHelper
}
