const fs = require('fs')
const path = require('path')

const parsePluginProcessCommand = (command, { platform = process.platform } = {}) => {
  const input = String(command || '').trim()
  if (!input) throw new Error('Plugin service command is required')
  const parts = []
  let current = ''
  let quote = ''
  let escaping = false
  const allowBackslashEscapes = platform !== 'win32'

  for (const char of input) {
    if (escaping) {
      if (quote) {
        if (char === quote || char === '\\') current += char
        else current += `\\${char}`
      } else if (/\s/.test(char) || char === '"' || char === "'" || char === '\\') {
        current += char
      } else {
        current += `\\${char}`
      }
      escaping = false
      continue
    }
    if (allowBackslashEscapes && char === '\\') {
      escaping = true
      continue
    }
    if (quote) {
      if (char === quote) quote = ''
      else current += char
      continue
    }
    if (char === '"' || char === "'") {
      quote = char
      continue
    }
    if (/\s/.test(char)) {
      if (current) {
        parts.push(current)
        current = ''
      }
      continue
    }
    current += char
  }

  if (escaping) current += '\\'
  if (quote) throw new Error('Plugin service command has an unterminated quote')
  if (current) parts.push(current)
  if (!parts.length) throw new Error('Plugin service command is required')
  const [file, ...args] = parts
  return { file, args }
}

const createPluginProcessEnv = ({
  env = process.env,
  platform = process.platform,
  modulePaths = module.paths,
  pathDelimiter = path.delimiter,
  existsSync = fs.existsSync,
  runAsNode = false
} = {}) => {
  const nextEnv = {}
  const pathValue = env.PATH ?? env.Path ?? env.path
  if (pathValue) nextEnv.PATH = pathValue
  if (runAsNode) nextEnv.ELECTRON_RUN_AS_NODE = '1'
  const nodePathEntries = new Set()
  const rawNodePath = typeof env.NODE_PATH === 'string' ? env.NODE_PATH : ''
  for (const entry of rawNodePath.split(pathDelimiter).map((value) => value.trim()).filter(Boolean)) {
    nodePathEntries.add(entry)
  }
  for (const entry of Array.isArray(modulePaths) ? modulePaths : []) {
    if (typeof entry === 'string' && entry && existsSync(entry)) {
      nodePathEntries.add(entry)
    }
  }
  if (nodePathEntries.size > 0) {
    nextEnv.NODE_PATH = Array.from(nodePathEntries).join(pathDelimiter)
  }
  if (platform === 'win32') {
    const WINDOWS_SAFE_ENV_KEYS = [
      'SystemRoot',
      'WINDIR',
      'SystemDrive',
      'COMSPEC',
      'PATHEXT',
      'TEMP',
      'TMP',
      'USERPROFILE',
      'APPDATA',
      'LOCALAPPDATA',
      'HOMEDRIVE',
      'HOMEPATH',
      'ProgramData',
      'ProgramFiles',
      'ProgramFiles(x86)'
    ]
    for (const key of WINDOWS_SAFE_ENV_KEYS) {
      if (env[key]) nextEnv[key] = env[key]
    }
  }
  return nextEnv
}

const isContainedPath = (basePath, candidatePath, platform = process.platform) => {
  const normalizedBase = platform === 'win32' ? basePath.toLowerCase() : basePath
  const normalizedCandidate = platform === 'win32' ? candidatePath.toLowerCase() : candidatePath
  const sep = platform === 'win32' ? '\\' : path.sep
  return normalizedCandidate === normalizedBase || normalizedCandidate.startsWith(`${normalizedBase}${sep}`)
}

const resolvePluginProcessLaunch = (command, {
  platform = process.platform,
  execPath = process.execPath,
  electronVersion = process.versions.electron
} = {}) => {
  const { file, args } = parsePluginProcessCommand(command, { platform })
  const runAsNode = file === 'node' && Boolean(electronVersion) && Boolean(execPath)
  return {
    file: runAsNode ? execPath : file,
    args,
    runAsNode
  }
}

const createPluginEntryCwdResolver = ({
  existsSync = fs.existsSync,
  realpathSync = fs.realpathSync,
  resolvePath = path.resolve,
  platform = process.platform
} = {}) => {
  return (manifest, cwd, label) => {
    if (!manifest.basePath) throw new Error('Plugin services require a local plugin directory')
    const basePath = resolvePath(manifest.basePath)
    const targetPath = resolvePath(basePath, cwd || '.')
    if (!isContainedPath(basePath, targetPath, platform)) {
      throw new Error(`Plugin ${label} cwd must stay inside the plugin directory`)
    }
    if (!existsSync(targetPath)) throw new Error(`Plugin ${label} cwd does not exist`)
    const realTargetPath = realpathSync(targetPath)
    const realBasePath = realpathSync(basePath)
    if (!isContainedPath(realBasePath, realTargetPath, platform)) {
      throw new Error(`Plugin ${label} cwd must stay inside the plugin directory`)
    }
    return realTargetPath
  }
}

module.exports = {
  createPluginEntryCwdResolver,
  createPluginProcessEnv,
  parsePluginProcessCommand,
  resolvePluginProcessLaunch
}
