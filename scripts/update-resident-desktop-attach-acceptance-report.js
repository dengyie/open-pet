const fs = require('node:fs')
const path = require('node:path')

const { REQUIRED_CHECKS, isSafeRelativePath, validateReport } = require('./validate-resident-desktop-attach-acceptance-report')

const VALID_STATUSES = new Set(['pass', 'fail', 'pending', 'blocked'])
const ENVIRONMENT_KEYS = new Set(['machine', 'operator', 'targetOs'])
const SOURCE_KEYS = new Set(['branch', 'commit'])
const ARTIFACT_KEYS = new Set(['version', 'appPath', 'installer'])
const REMOTE_KEYS = new Set(['sshAlias', 'hostPort', 'transport'])
const isObject = (value) => value && typeof value === 'object' && !Array.isArray(value)

const usage = () => [
  'Usage: node scripts/update-resident-desktop-attach-acceptance-report.js <report.json> [options]',
  '',
  'Options:',
  '  --output <report.json>       Write to a different path',
  '  --list-checks                Print required check IDs',
  '  --check <id>                Select a check to update',
  '  --status <pass|fail|pending|blocked>',
  '  --evidence <text>           Set selected check evidence',
  '  --evidence-file <path>      Read selected check evidence from UTF-8 text',
  '  --notes <text>              Set selected check notes',
  '  --set-source <key=value>    Set source metadata',
  '  --set-env <key=value>       Set environment metadata',
  '  --set-artifact <key=value>  Set artifact metadata',
  '  --set-remote <key=value>    Set remote metadata',
  '  --set-evidence-path <path>  Add one archive-safe relative path',
  '  --confirm-non-disclosure    Confirm the credential non-disclosure review',
  '  --validate-ready            Require all checks and non-disclosure confirmation'
].join('\n')

const parseKeyValue = (raw) => {
  const text = String(raw || '')
  const index = text.indexOf('=')
  if (index <= 0) throw new Error('Expected a non-empty key=value option')
  return { key: text.slice(0, index), value: text.slice(index + 1) }
}

const parseArgs = (argv) => {
  const options = { reportPath: null, outputPath: null, listChecks: false, checkId: null, status: null, evidence: undefined, evidenceFile: '', notes: undefined, sourceUpdates: [], envUpdates: [], artifactUpdates: [], remoteUpdates: [], evidencePaths: [], confirmNonDisclosure: false, validateReady: false, help: false }
  const readValue = (index, flag) => {
    const value = argv[index + 1]
    if (!value || value.startsWith('--')) throw new Error(`${flag} requires a value`)
    return value
  }
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === '--help' || arg === '-h') options.help = true
    else if (arg === '--list-checks') options.listChecks = true
    else if (arg === '--output') { options.outputPath = readValue(index, arg); index += 1 }
    else if (arg === '--check') { options.checkId = readValue(index, arg); index += 1 }
    else if (arg === '--status') { options.status = readValue(index, arg); index += 1 }
    else if (arg === '--evidence') { options.evidence = readValue(index, arg); index += 1 }
    else if (arg === '--evidence-file') { options.evidenceFile = readValue(index, arg); index += 1 }
    else if (arg === '--notes') { options.notes = readValue(index, arg); index += 1 }
    else if (arg === '--set-source') { options.sourceUpdates.push(parseKeyValue(readValue(index, arg))); index += 1 }
    else if (arg === '--set-env') { options.envUpdates.push(parseKeyValue(readValue(index, arg))); index += 1 }
    else if (arg === '--set-artifact') { options.artifactUpdates.push(parseKeyValue(readValue(index, arg))); index += 1 }
    else if (arg === '--set-remote') { options.remoteUpdates.push(parseKeyValue(readValue(index, arg))); index += 1 }
    else if (arg === '--set-evidence-path') { options.evidencePaths.push(readValue(index, arg)); index += 1 }
    else if (arg === '--confirm-non-disclosure') options.confirmNonDisclosure = true
    else if (arg === '--validate-ready') options.validateReady = true
    else if (!options.reportPath) options.reportPath = arg
    else throw new Error(`Unexpected argument at position ${index + 1}`)
  }
  if (!options.checkId && (options.status || options.evidence !== undefined || options.evidenceFile || options.notes !== undefined)) throw new Error('--check is required when updating check status, evidence, or notes')
  if (options.status && !VALID_STATUSES.has(options.status)) throw new Error('Invalid check status')
  if (!options.reportPath && !options.listChecks && !options.help) throw new Error('Report path is required')
  return options
}

const applyUpdates = (target, updates, allowedKeys, label) => {
  let changed = false
  for (const update of updates) {
    if (!allowedKeys.has(update.key)) throw new Error(`Unknown ${label} metadata key`)
    const nextValue = update.key === 'hostPort' ? Number(update.value) : update.value
    if (target[update.key] !== nextValue) changed = true
    target[update.key] = nextValue
  }
  return changed
}

const cloneReport = (report) => {
  try {
    return JSON.parse(JSON.stringify(report))
  } catch {
    throw new Error('Report must contain JSON-serializable values')
  }
}

const resetAcceptance = (report) => {
  if (Array.isArray(report.checks)) {
    report.checks = report.checks.map((check) => {
      if (!isObject(check)) return check
      const required = REQUIRED_CHECKS.find((item) => item.id === check.id)
      return {
        ...check,
        status: 'pending',
        evidence: '',
        notes: required ? `${required.label}. Re-record a target-machine observation after the report identity changed.` : ''
      }
    })
  }
  if (isObject(report.credentialPolicy)) report.credentialPolicy.nonDisclosureConfirmed = false
}

const updateReport = (report, options, fsImpl = fs) => {
  if (!isObject(report)) throw new Error('Report must be a JSON object')
  const working = cloneReport(report)
  const normalizedOptions = {
    sourceUpdates: [], envUpdates: [], artifactUpdates: [], remoteUpdates: [], evidencePaths: [],
    confirmNonDisclosure: false, checkId: null, status: null, evidence: undefined, evidenceFile: '', notes: undefined,
    ...options
  }
  const sourceUpdates = Array.isArray(normalizedOptions.sourceUpdates) ? normalizedOptions.sourceUpdates : []
  const envUpdates = Array.isArray(normalizedOptions.envUpdates) ? normalizedOptions.envUpdates : []
  const artifactUpdates = Array.isArray(normalizedOptions.artifactUpdates) ? normalizedOptions.artifactUpdates : []
  const remoteUpdates = Array.isArray(normalizedOptions.remoteUpdates) ? normalizedOptions.remoteUpdates : []
  const evidencePaths = Array.isArray(normalizedOptions.evidencePaths) ? normalizedOptions.evidencePaths : []
  const sourceChanged = applyUpdates(working.source || (working.source = {}), sourceUpdates, SOURCE_KEYS, 'source')
  const environmentChanged = applyUpdates(working.environment || (working.environment = {}), envUpdates, ENVIRONMENT_KEYS, 'environment')
  const artifactChanged = applyUpdates(working.artifact || (working.artifact = {}), artifactUpdates, ARTIFACT_KEYS, 'artifact')
  const remoteChanged = applyUpdates(working.remote || (working.remote = {}), remoteUpdates, REMOTE_KEYS, 'remote')
  if (!Array.isArray(working.linkedEvidence?.paths)) working.linkedEvidence = { ...(working.linkedEvidence || {}), paths: [] }
  let evidenceChanged = false
  for (const evidencePath of evidencePaths) {
    if (!isSafeRelativePath(evidencePath)) throw new Error('Evidence paths must be archive-safe relative paths')
    if (!working.linkedEvidence.paths.includes(evidencePath)) {
      working.linkedEvidence.paths.push(evidencePath)
      evidenceChanged = true
    }
  }
  if (sourceChanged || environmentChanged || artifactChanged || remoteChanged) resetAcceptance(working)
  else if (evidenceChanged && isObject(working.credentialPolicy)) working.credentialPolicy.nonDisclosureConfirmed = false
  if (normalizedOptions.confirmNonDisclosure) {
    working.credentialPolicy = { ...(isObject(working.credentialPolicy) ? working.credentialPolicy : {}), nonDisclosureConfirmed: true }
  }
  let checkEvidenceChanged = false
  if (normalizedOptions.checkId) {
    const required = REQUIRED_CHECKS.find((check) => check.id === normalizedOptions.checkId)
    if (!required) throw new Error('Unknown check id')
    if (!Array.isArray(working.checks)) throw new Error('Report checks must be an array before selecting a check')
    const check = working.checks.find((item) => item && item.id === normalizedOptions.checkId)
    if (!check) throw new Error('Selected check is missing from the report')
    if (normalizedOptions.status) { check.status = normalizedOptions.status; checkEvidenceChanged = true }
    if (normalizedOptions.evidence !== undefined) { check.evidence = normalizedOptions.evidence; checkEvidenceChanged = true }
    if (normalizedOptions.evidenceFile) {
      try {
        check.evidence = fsImpl.readFileSync(path.resolve(normalizedOptions.evidenceFile), 'utf8').trim()
      } catch {
        throw new Error('Unable to read check evidence file')
      }
      checkEvidenceChanged = true
    }
    if (normalizedOptions.notes !== undefined) { check.notes = normalizedOptions.notes; checkEvidenceChanged = true }
  }
  if (checkEvidenceChanged && isObject(working.credentialPolicy)) working.credentialPolicy.nonDisclosureConfirmed = false
  return working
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

const readJsonReport = (reportPath, fsImpl = fs) => {
  try {
    return JSON.parse(fsImpl.readFileSync(path.resolve(reportPath), 'utf8'))
  } catch {
    throw new Error('Unable to read or parse the acceptance report')
  }
}

const listChecks = () => REQUIRED_CHECKS.map(({ id, label }) => `${id}\t${label}`).join('\n')

const main = () => {
  const options = parseArgs(process.argv.slice(2))
  if (options.help) return console.log(usage())
  if (options.listChecks) return console.log(listChecks())
  const absolutePath = path.resolve(options.reportPath)
  const report = readJsonReport(absolutePath)
  const updated = updateReport(report, options)
  const result = validateReport(updated, { allowPending: !options.validateReady })
  if (!result.ok) throw new Error(result.errors.join('; '))
  const outputPath = writeReport({ report: updated, outputPath: options.outputPath || absolutePath })
  console.log('Resident Desktop attach report updated.')
  console.log(`Checks: ${result.summary.passed}/${result.summary.total} passed`)
}

if (require.main === module) {
  try { main() } catch (error) { console.error(error.message || error); process.exit(1) }
}

module.exports = { listChecks, parseArgs, updateReport, usage, writeReport, resetAcceptance }
