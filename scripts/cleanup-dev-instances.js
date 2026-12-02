const path = require('path')
const { execFileSync } = require('child_process')

const parsePosixProcessRows = (output = '') => output
  .split('\n')
  .map((line) => line.trim())
  .filter(Boolean)
  .map((line) => {
    const match = line.match(/^(\d+)\s+(\d+)\s+(.+)$/)
    if (!match) return null
    return {
      pid: Number(match[1]),
      ppid: Number(match[2]),
      command: match[3]
    }
  })
  .filter(Boolean)

const parseWindowsProcessRows = (output = '') => {
  const trimmed = String(output || '').trim()
  if (!trimmed) return []
  try {
    const parsed = JSON.parse(trimmed)
    const rows = Array.isArray(parsed) ? parsed : [parsed]
    return rows
      .map((row) => ({
        pid: Number(row?.ProcessId),
        ppid: Number(row?.ParentProcessId),
        command: String(row?.CommandLine || '')
      }))
      .filter((row) => Number.isInteger(row.pid) && row.pid > 0 && row.command)
  } catch (_) {
    return parsePosixProcessRows(trimmed)
  }
}

const normalizePathForMatch = (value, platform = process.platform) => {
  const resolved = path.resolve(value || '').replace(/\\/g, '/')
  return platform === 'win32' ? resolved.toLowerCase() : resolved
}

const isElectronCommand = (command = '') => (
  /Electron(\.app|\.exe)?/i.test(command)
  || /electron[\\/\s"]/i.test(command)
)

const isElectronMainProcess = (command = '') => (
  isElectronCommand(command)
  && !/Electron Helper/i.test(command)
  && !/\s--type=/.test(command)
)

const commandMatchesProject = (command, projectRoot, userDataPath = '', platform = process.platform) => {
  const normalizedProjectRoot = normalizePathForMatch(projectRoot, platform)
  const rawNormalizedCommand = String(command || '').replace(/\\/g, '/')
  const normalizedCommand = platform === 'win32' ? rawNormalizedCommand.toLowerCase() : rawNormalizedCommand
  if (normalizedCommand.includes(normalizedProjectRoot)) return true
  if (userDataPath && normalizedCommand.includes(normalizePathForMatch(userDataPath, platform))) return true
  if (/\/open[-_]?pet\/node_modules\/electron\//i.test(rawNormalizedCommand)) return true
  return normalizedCommand.includes(`${normalizedProjectRoot}/node_modules/electron`)
}

const findOpenPetDevInstancePids = ({ rows = [], projectRoot, userDataPath = '', currentPid = process.pid, platform = process.platform } = {}) => rows
  .filter((row) => row.pid > 0)
  .filter((row) => row.pid !== currentPid)
  .filter((row) => isElectronMainProcess(row.command))
  .filter((row) => commandMatchesProject(row.command, projectRoot, userDataPath, platform))
  .map((row) => row.pid)

const readPosixProcesses = ({ execFileSyncImpl = execFileSync } = {}) => {
  const output = execFileSyncImpl('ps', ['-axo', 'pid=,ppid=,command='], { encoding: 'utf-8' })
  return parsePosixProcessRows(output)
}

const readWindowsProcesses = ({ execFileSyncImpl = execFileSync } = {}) => {
  const output = execFileSyncImpl('powershell.exe', [
    '-NoProfile',
    '-Command',
    'Get-CimInstance Win32_Process | Where-Object { $_.CommandLine } | Select-Object ProcessId,ParentProcessId,CommandLine | ConvertTo-Json -Compress'
  ], { encoding: 'utf-8', windowsHide: true })
  return parseWindowsProcessRows(output)
}

const defaultUserDataPath = (platform = process.platform, env = process.env) => {
  if (platform === 'win32') {
    return path.join(env.APPDATA || path.join(env.USERPROFILE || '', 'AppData', 'Roaming'), 'ibot')
  }
  return path.join(env.HOME || '', 'Library', 'Application Support', 'ibot')
}

const runCleanupDevInstances = ({
  platform = process.platform,
  projectRoot = path.resolve(__dirname, '..'),
  userDataPath = defaultUserDataPath(platform),
  currentPid = process.pid,
  execFileSyncImpl = execFileSync,
  killImpl = process.kill
} = {}) => {
  const rows = platform === 'win32'
    ? readWindowsProcesses({ execFileSyncImpl })
    : readPosixProcesses({ execFileSyncImpl })
  const killedPids = findOpenPetDevInstancePids({ rows, projectRoot, userDataPath, currentPid, platform })

  for (const pid of killedPids) {
    try {
      killImpl(pid, 'SIGTERM')
    } catch (_) {
      // A stale process may exit between ps and kill; startup can continue.
    }
  }

  return { killedPids }
}

if (require.main === module) {
  try {
    const result = runCleanupDevInstances()
    if (result.killedPids.length > 0) {
      console.log(`OpenPet dev cleanup: terminated stale pid(s) ${result.killedPids.join(', ')}`)
    }
  } catch (error) {
    console.warn(`OpenPet dev cleanup skipped: ${error.message}`)
  }
}

module.exports = {
  findOpenPetDevInstancePids,
  parsePosixProcessRows,
  parseWindowsProcessRows,
  runCleanupDevInstances
}
