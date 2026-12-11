const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const { REQUIRED_CHECKS, SCHEMA_VERSION, validateReport } = require('./validate-resident-desktop-attach-acceptance-report')

const DEFAULT_OUTPUT_PATH = path.join(__dirname, '..', 'release', 'resident-desktop-attach-acceptance-report.json')

const createResidentDesktopAttachAcceptanceReport = ({
  platform = process.platform,
  arch = process.arch,
  branch = 'main',
  commit = '',
  artifact = {},
  sshAlias = '',
  hostPort = 48330,
  now = () => new Date(),
  hostname = os.hostname
} = {}) => {
  const artifactRecord = { version: artifact.version ?? '' }
  if (artifact.appPath !== undefined) artifactRecord.appPath = artifact.appPath
  if (artifact.installer !== undefined) artifactRecord.installer = artifact.installer
  return {
    schemaVersion: SCHEMA_VERSION,
    generatedAt: now().toISOString(),
    source: { branch, commit },
    platform,
    arch,
    environment: { machine: hostname(), operator: '', targetOs: '' },
    artifact: artifactRecord,
    remote: {
      sshAlias,
      hostPort,
      transport: 'ssh-loopback-forward'
    },
    credentialPolicy: {
      credentialId: 'resident-session',
      recorded: false,
      nonDisclosureConfirmed: false
    },
    linkedEvidence: { paths: [] },
    checks: REQUIRED_CHECKS.map(({ id, label }) => ({
      id,
      status: 'pending',
      evidence: '',
      notes: `${label}. Record a concrete target-machine observation.`
    }))
  }
}

const writeReport = ({ report, outputPath, fsImpl = fs }) => {
  const absoluteOutputPath = path.resolve(outputPath)
  fsImpl.mkdirSync(path.dirname(absoluteOutputPath), { recursive: true })
  const temporaryPath = `${absoluteOutputPath}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}`
  try {
    fsImpl.writeFileSync(temporaryPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8')
    fsImpl.renameSync(temporaryPath, absoluteOutputPath)
  } catch (error) {
    try { fsImpl.unlinkSync(temporaryPath) } catch {}
    throw error
  }
  return absoluteOutputPath
}

const parseArgs = (argv) => {
  const options = { platform: process.platform, arch: process.arch, branch: 'main', commit: '', artifact: {}, sshAlias: '', hostPort: 48330, outputPath: DEFAULT_OUTPUT_PATH, allowNonTarget: false, help: false }
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    const value = () => {
      const next = argv[index + 1]
      if (!next || next.startsWith('--')) throw new Error(`${arg} requires a value`)
      index += 1
      return next
    }
    if (arg === '--platform') options.platform = value()
    else if (arg === '--arch') options.arch = value()
    else if (arg === '--branch') options.branch = value()
    else if (arg === '--commit') options.commit = value()
    else if (arg === '--version') options.artifact.version = value()
    else if (arg === '--app') options.artifact.appPath = value()
    else if (arg === '--installer') options.artifact.installer = value()
    else if (arg === '--ssh-alias') options.sshAlias = value()
    else if (arg === '--host-port') options.hostPort = Number(value())
    else if (arg === '--output') options.outputPath = value()
    else if (arg === '--allow-non-target') options.allowNonTarget = true
    else if (arg === '--help' || arg === '-h') options.help = true
    else throw new Error(`Unexpected argument at position ${index + 1}`)
  }
  if (!options.allowNonTarget && options.platform !== process.platform) throw new Error('Resident Desktop attach reports must be generated on their target platform unless --allow-non-target is used')
  return options
}

const usage = () => [
  'Usage: node scripts/create-resident-desktop-attach-acceptance-report.js [options]',
  '',
  'Creates a pending packaged Desktop-to-resident Backend acceptance packet.',
  'It never accepts a credential value; use --ssh-alias for the non-secret alias only.',
  '',
  'Options: --platform <darwin|win32> --arch <arch> --branch <name> --commit <sha>',
  '         --version <version> --app <relative-path> --installer <relative-path>',
  '         --ssh-alias <alias> --host-port <port> --output <report.json> --allow-non-target'
].join('\n')

const main = () => {
  const options = parseArgs(process.argv.slice(2))
  if (options.help) return console.log(usage())
  const report = createResidentDesktopAttachAcceptanceReport(options)
  const validation = validateReport(report, { allowPending: true })
  if (!validation.ok) throw new Error(`Generated acceptance report is not structurally valid: ${validation.errors.join('; ')}`)
  writeReport({ report, outputPath: options.outputPath })
  console.log('Resident Desktop attach acceptance report created.')
  console.log(`Checks remain pending: ${REQUIRED_CHECKS.length}`)
}

if (require.main === module) {
  try { main() } catch (error) { console.error(error.message || error); process.exit(1) }
}

module.exports = { DEFAULT_OUTPUT_PATH, createResidentDesktopAttachAcceptanceReport, parseArgs, usage, writeReport }
