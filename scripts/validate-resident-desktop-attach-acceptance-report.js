const fs = require('node:fs')
const path = require('node:path')

const SCHEMA_VERSION = 1
const REQUIRED_CHECKS = [
  { id: 'artifact-source-match', label: 'Packaged artifact matches the reviewed source baseline' },
  { id: 'remote-alias-explicit', label: 'Operator supplied an explicit live SSH alias' },
  { id: 'resident-host-ready', label: 'Resident host reports ready/resident health' },
  { id: 'accepted-session-handshake', label: 'Accepted resident session handshake' },
  { id: 'rejected-session-handshake', label: 'Rejected credential is refused without disclosure' },
  { id: 'authenticated-api', label: 'Desktop session can call an authenticated Backend API' },
  { id: 'shell-reverse-channel', label: 'Desktop Shell reverse-channel request completes' },
  { id: 'credential-not-disclosed', label: 'Credential is absent from renderer, logs, screenshots, and evidence' },
  { id: 'session-end', label: 'Desktop session ends and the resident session is revoked' }
]
const REQUIRED_CHECK_IDS = new Set(REQUIRED_CHECKS.map(({ id }) => id))
const VALID_PLATFORMS = new Set(['darwin', 'win32'])
const VALID_STATUSES = new Set(['pass', 'fail', 'pending', 'blocked'])
const SAFE_ALIAS = /^[A-Za-z0-9][A-Za-z0-9_.@-]{0,63}$/
const SECRET_KEY = /(?:token|secret|password|api.?key|authorization|credential)/i
const SECRET_VALUE_PATTERNS = [
  /\bbearer\s+[A-Za-z0-9._-]{8,}\b/i,
  /\b(?:sk-cpa-|sk-|gsk_|xai-|hf_|AIza)[A-Za-z0-9_-]{8,}\b/i,
  /\b(?:session[_ -]?token|api[_ -]?key|authorization|password|secret)\s*[:=]\s*[^\s,;]+/i
]
const ABSOLUTE_LOCAL_PATH_PATTERN = /(?:^|[\s"'`(])(?:[A-Za-z]:[\\/]|\\\\|\/(?:Users|private|home|tmp|var|Volumes|Applications|System|etc|root|mnt|opt|srv)(?:[\\/]|$))/i
const FILE_URI_PATTERN = /\bfile:\/\//i
const CREDENTIAL_POLICY_KEYS = new Set(['credentialId', 'recorded', 'nonDisclosureConfirmed'])
const REPORT_KEYS = new Set(['schemaVersion', 'generatedAt', 'source', 'platform', 'arch', 'environment', 'artifact', 'remote', 'credentialPolicy', 'linkedEvidence', 'checks'])
const SECTION_KEYS = {
  source: new Set(['branch', 'commit']),
  environment: new Set(['machine', 'operator', 'targetOs']),
  artifact: new Set(['version', 'appPath', 'installer']),
  remote: new Set(['sshAlias', 'hostPort', 'transport']),
  credentialPolicy: CREDENTIAL_POLICY_KEYS,
  linkedEvidence: new Set(['paths']),
  check: new Set(['id', 'status', 'evidence', 'notes'])
}

const isObject = (value) => value && typeof value === 'object' && !Array.isArray(value)
const isNonEmptyString = (value) => typeof value === 'string' && value.trim().length > 0
const hasEvidence = (value) => {
  if (typeof value === 'string') return value.trim().length > 0
  if (Array.isArray(value)) return value.some(hasEvidence)
  if (isObject(value)) return Object.values(value).some(hasEvidence)
  return false
}

const isSafeRelativePath = (value) => {
  if (typeof value !== 'string') return false
  const normalized = String(value || '').replace(/[\\/]+/g, '/').trim()
  if (!normalized || normalized.startsWith('/') || /^[A-Za-z]:/.test(normalized)) return false
  if (/^[A-Za-z][A-Za-z0-9+.-]*:/.test(normalized) || normalized.startsWith('~')) return false
  if (/[\u0000-\u001f\u007f`|]/.test(normalized)) return false
  return !normalized.split('/').some((segment) => segment === '.' || segment === '..' || segment.startsWith('~'))
}

const scanUnsafeContent = (value, location = '$', errors = [], { inspectKeys = true } = {}) => {
  if (typeof value === 'string') {
    if (SECRET_VALUE_PATTERNS.some((pattern) => pattern.test(value))) {
      errors.push('report contains a secret or token-like value')
    }
    if (ABSOLUTE_LOCAL_PATH_PATTERN.test(value) || FILE_URI_PATTERN.test(value)) {
      errors.push('report contains an absolute local path')
    }
    return errors
  }
  if (Array.isArray(value)) {
    value.forEach((entry, index) => scanUnsafeContent(entry, `${location}[${index}]`, errors, { inspectKeys }))
    return errors
  }
  if (!isObject(value)) return errors
  for (const [key, entry] of Object.entries(value)) {
    const allowedCredentialPolicyKey = location === '$.credentialPolicy' && CREDENTIAL_POLICY_KEYS.has(key)
    const allowedRootCredentialPolicy = location === '$' && key === 'credentialPolicy'
    if (inspectKeys && SECRET_KEY.test(key) && !allowedCredentialPolicyKey && !allowedRootCredentialPolicy) {
      errors.push('report contains a secret-like field that is not allowed in acceptance evidence')
      continue
    }
    scanUnsafeContent(entry, `${location}.${key}`, errors, { inspectKeys })
  }
  return errors
}

const rejectUnknownKeys = (object, allowedKeys, location, errors) => {
  if (!isObject(object)) return
  for (const key of Object.keys(object)) {
    if (!allowedKeys.has(key)) errors.push(`report contains an unknown field in ${location}`)
  }
}

const isIsoTimestamp = (value) => typeof value === 'string'
  && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(value)
  && !Number.isNaN(Date.parse(value))

const validateReport = (report, options = {}) => {
  const allowPending = Boolean(options.allowPending)
  const errors = []
  const warnings = []
  if (!isObject(report)) {
    return { ok: false, errors: ['Report must be a JSON object'], warnings, summary: { passed: 0, total: REQUIRED_CHECKS.length, ready: false } }
  }

  rejectUnknownKeys(report, REPORT_KEYS, '$', errors)

  if (report.schemaVersion !== SCHEMA_VERSION) errors.push(`schemaVersion must be ${SCHEMA_VERSION}`)
  if (!isIsoTimestamp(report.generatedAt)) errors.push('generatedAt must be an ISO timestamp')
  if (!isObject(report.source)) errors.push('source object is required')
  else {
    rejectUnknownKeys(report.source, SECTION_KEYS.source, '$.source', errors)
    if (!isNonEmptyString(report.source.branch)) errors.push('source.branch is required')
    if (report.source.commit !== undefined && typeof report.source.commit !== 'string') errors.push('source.commit must be a hexadecimal commit when provided')
    if (typeof report.source.commit === 'string' && report.source.commit && !/^[0-9a-f]{7,64}$/i.test(report.source.commit)) errors.push('source.commit must be a hexadecimal commit when provided')
    if (!allowPending && !/^[0-9a-f]{7,64}$/i.test(report.source.commit || '')) errors.push('source.commit is required for readiness')
  }
  if (!VALID_PLATFORMS.has(report.platform)) errors.push('platform must be "darwin" or "win32"')
  if (typeof report.arch !== 'string' || !/^[A-Za-z0-9._-]+$/.test(report.arch)) errors.push('arch is required')

  if (!isObject(report.environment)) errors.push('environment object is required')
  else {
    rejectUnknownKeys(report.environment, SECTION_KEYS.environment, '$.environment', errors)
    for (const key of SECTION_KEYS.environment) {
      if (report.environment[key] !== undefined && typeof report.environment[key] !== 'string') errors.push(`environment.${key} must be a string when provided`)
    }
  }

  if (!isObject(report.artifact)) errors.push('artifact object is required')
  else {
    rejectUnknownKeys(report.artifact, SECTION_KEYS.artifact, '$.artifact', errors)
    if (report.artifact.version !== undefined && typeof report.artifact.version !== 'string') errors.push('artifact.version must be a string when provided')
    if (!allowPending && !isNonEmptyString(report.artifact.version)) errors.push('artifact.version is required')
    const artifactPathKeys = []
    for (const key of ['appPath', 'installer']) {
      const value = report.artifact[key]
      if (value === undefined) continue
      if (typeof value !== 'string') {
        errors.push('artifact.appPath or artifact.installer must be a relative evidence path')
        continue
      }
      if (value.trim() && !isSafeRelativePath(value)) errors.push('artifact.appPath or artifact.installer must be a relative evidence path')
      if (value.trim()) artifactPathKeys.push(key)
    }
    if (!allowPending && !artifactPathKeys.length) errors.push('artifact.appPath or artifact.installer is required for readiness')
  }

  if (!isObject(report.remote)) errors.push('remote object is required')
  else {
    rejectUnknownKeys(report.remote, SECTION_KEYS.remote, '$.remote', errors)
    if (report.remote.sshAlias !== undefined && typeof report.remote.sshAlias !== 'string') errors.push('remote.sshAlias must be a string when provided')
    const alias = typeof report.remote.sshAlias === 'string' ? report.remote.sshAlias.trim() : ''
    if (!alias && !allowPending) errors.push('remote.sshAlias must be an explicit live alias')
    else if (alias && alias === 'gz-cvm') errors.push('remote.sshAlias uses the retired SSH alias')
    else if (alias && !SAFE_ALIAS.test(alias)) errors.push('remote.sshAlias is not a safe SSH alias')
    if (!Number.isInteger(report.remote.hostPort) || report.remote.hostPort < 1 || report.remote.hostPort > 65535) errors.push('remote.hostPort must be between 1 and 65535')
    if (report.remote.transport !== 'ssh-loopback-forward') errors.push('remote.transport must be ssh-loopback-forward')
  }

  if (!isObject(report.credentialPolicy)) errors.push('credentialPolicy object is required')
  else {
    rejectUnknownKeys(report.credentialPolicy, SECTION_KEYS.credentialPolicy, '$.credentialPolicy', errors)
    if (report.credentialPolicy.recorded !== false) errors.push('credentialPolicy.recorded must remain false')
    if (typeof report.credentialPolicy.nonDisclosureConfirmed !== 'boolean') errors.push('credentialPolicy.nonDisclosureConfirmed must be boolean')
    if (report.credentialPolicy.credentialId !== undefined && (typeof report.credentialPolicy.credentialId !== 'string' || !/^[A-Za-z0-9._-]{1,80}$/.test(report.credentialPolicy.credentialId))) errors.push('credentialPolicy.credentialId is invalid')
  }

  if (!isObject(report.linkedEvidence) || !Array.isArray(report.linkedEvidence.paths)) errors.push('linkedEvidence.paths must be an array')
  else {
    rejectUnknownKeys(report.linkedEvidence, SECTION_KEYS.linkedEvidence, '$.linkedEvidence', errors)
    for (const evidencePath of report.linkedEvidence.paths) {
      if (!isSafeRelativePath(evidencePath)) errors.push('linkedEvidence paths must be relative evidence paths')
    }
  }

  if (!Array.isArray(report.checks)) errors.push('checks must be an array')
  const checksById = new Map()
  for (const check of Array.isArray(report.checks) ? report.checks : []) {
    if (!isObject(check)) {
      errors.push('each check must be an object')
      continue
    }
    rejectUnknownKeys(check, SECTION_KEYS.check, `$.checks[${checksById.size}]`, errors)
    if (!REQUIRED_CHECK_IDS.has(check.id)) errors.push(`unknown check id at index ${checksById.size}`)
    if (checksById.has(check.id)) errors.push(`duplicate check at index ${checksById.size}`)
    checksById.set(check.id, check)
  }
  for (const required of REQUIRED_CHECKS) {
    const check = checksById.get(required.id)
    if (!check) {
      errors.push(`missing required check: ${required.id}`)
      continue
    }
    if (!VALID_STATUSES.has(check.status)) errors.push(`${required.id} has invalid status: ${check.status}`)
    if (check.status === 'pass' && !hasEvidence(check.evidence)) errors.push(`${required.id} passed but has no evidence`)
    if (['fail', 'blocked'].includes(check.status) && !hasEvidence(check.notes)) errors.push(`${required.id} is ${check.status} but has no notes`)
    if (!allowPending && check.status !== 'pass') errors.push(`${required.id} must pass before Desktop attach acceptance can be claimed`)
  }

  scanUnsafeContent(report, '$', errors)
  const passed = [...checksById.values()].filter((check) => check.status === 'pass').length
  if (!allowPending && report.credentialPolicy?.nonDisclosureConfirmed !== true) {
    errors.push('credentialPolicy.nonDisclosureConfirmed must be true before readiness can be claimed')
  }
  if (allowPending && report.credentialPolicy?.nonDisclosureConfirmed !== true) warnings.push('Credential non-disclosure remains unconfirmed; this packet is not ready.')
  return {
    ok: errors.length === 0,
    errors,
    warnings,
    summary: {
      passed,
      total: REQUIRED_CHECKS.length,
      ready: errors.length === 0 && !allowPending
    }
  }
}

const loadReport = (reportPath, fsImpl = fs) => {
  if (!reportPath) throw new Error('Report path is required')
  const absolutePath = path.resolve(reportPath)
  try {
    return { absolutePath, report: JSON.parse(fsImpl.readFileSync(absolutePath, 'utf8')) }
  } catch {
    throw new Error('Unable to read or parse the acceptance report')
  }
}

const parseArgs = (argv) => {
  const options = { reportPath: '', allowPending: false, help: false }
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === '--allow-pending') options.allowPending = true
    else if (arg === '--help' || arg === '-h') options.help = true
    else if (!options.reportPath) options.reportPath = arg
    else throw new Error(`Unexpected argument at position ${index + 1}`)
  }
  if (!options.reportPath && !options.help) throw new Error('Usage: node scripts/validate-resident-desktop-attach-acceptance-report.js <report.json> [--allow-pending]')
  return options
}

const main = () => {
  const options = parseArgs(process.argv.slice(2))
  if (options.help) {
    console.log('Usage: node scripts/validate-resident-desktop-attach-acceptance-report.js <report.json> [--allow-pending]')
    return
  }
  const { report } = loadReport(options.reportPath)
  const result = validateReport(report, { allowPending: options.allowPending })
  console.log('Resident Desktop attach report loaded.')
  console.log(`Checks: ${result.summary.passed}/${result.summary.total} passed`)
  for (const warning of result.warnings) console.warn(`Warning: ${warning}`)
  if (!result.ok) {
    for (const error of result.errors) console.error(`Error: ${error}`)
    process.exit(1)
  }
  console.log(options.allowPending ? 'Report structure is valid.' : 'Resident Desktop attach acceptance passed.')
}

if (require.main === module) {
  try { main() } catch (error) { console.error(error.message || error); process.exit(1) }
}

module.exports = { REQUIRED_CHECKS, SCHEMA_VERSION, isSafeRelativePath, loadReport, parseArgs, validateReport }
