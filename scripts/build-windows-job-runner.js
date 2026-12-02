const fs = require('fs')
const path = require('path')
const { execFileSync } = require('child_process')

const HELPER_NAME = 'OpenPetJobRunner'

const resolveCscCompilerPath = ({
  env = process.env,
  existsSync = fs.existsSync
} = {}) => {
  if (typeof env.OPENPET_CSC_PATH === 'string' && env.OPENPET_CSC_PATH.trim() && existsSync(env.OPENPET_CSC_PATH.trim())) {
    return env.OPENPET_CSC_PATH.trim()
  }
  const windir = env.WINDIR || env.SystemRoot || 'C:\\Windows'
  const candidates = [
    path.join(windir, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'),
    path.join(windir, 'Microsoft.NET', 'Framework', 'v4.0.30319', 'csc.exe')
  ]
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate
  }
  throw new Error('Windows C# compiler (csc.exe) was not found under Microsoft.NET\\Framework')
}

const resolveWindowsJobRunnerPath = ({
  arch = process.arch,
  projectRoot = path.resolve(__dirname, '..'),
  resourcesPath = process.resourcesPath
} = {}) => {
  if (resourcesPath) {
    const unpacked = path.join(resourcesPath, 'app.asar.unpacked', 'build', 'native', arch, `${HELPER_NAME}.exe`)
    if (fs.existsSync(unpacked)) return unpacked
  }
  return path.join(projectRoot, 'build', 'native', arch, `${HELPER_NAME}.exe`)
}

const buildWindowsJobRunner = ({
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

  const sourcePath = path.join(projectRoot, 'native', 'windows-process-job', `${HELPER_NAME}.cs`)
  if (!existsSync(sourcePath)) {
    throw new Error(`Windows job runner source is missing: ${sourcePath}`)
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
    `/out:${outputPath}`,
    sourcePath
  ], {
    cwd: projectRoot,
    stdio: 'pipe',
    windowsHide: true
  })

  return { built: true, skipped: false, outputPath }
}

const ensureWindowsJobRunner = (options = {}) => {
  const existingPath = resolveWindowsJobRunnerPath(options)
  if (fs.existsSync(existingPath)) {
    const projectRoot = options.projectRoot || path.resolve(__dirname, '..')
    const sourcePath = path.join(projectRoot, 'native', 'windows-process-job', `${HELPER_NAME}.cs`)
    if (!fs.existsSync(sourcePath) || fs.statSync(existingPath).mtimeMs >= fs.statSync(sourcePath).mtimeMs) {
      return existingPath
    }
  }
  const built = buildWindowsJobRunner(options)
  return built.outputPath || existingPath
}

if (require.main === module) {
  try {
    const result = buildWindowsJobRunner()
    if (result.reason === 'unsupported-platform') {
      console.log('OpenPet Windows job runner: skipped on non-Windows host')
    } else {
      const state = result.reason === 'up-to-date' ? 'up to date' : 'built'
      console.log(`OpenPet Windows job runner: ${state} at ${result.outputPath}`)
    }
  } catch (error) {
    console.error(`OpenPet Windows job runner build failed: ${error.message}`)
    process.exitCode = 1
  }
}

module.exports = {
  HELPER_NAME,
  buildWindowsJobRunner,
  ensureWindowsJobRunner,
  resolveCscCompilerPath,
  resolveWindowsJobRunnerPath
}
