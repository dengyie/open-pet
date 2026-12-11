const test = require('node:test')
const assert = require('node:assert/strict')
const { spawnSync } = require('node:child_process')

const {
  REQUIRED_CHECKS,
  validateReport
} = require('../../scripts/validate-resident-desktop-attach-acceptance-report')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { createResidentDesktopAttachAcceptanceReport, writeReport: writeCreatedReport } = require('../../scripts/create-resident-desktop-attach-acceptance-report')
const { parseArgs: parseUpdateArgs, updateReport } = require('../../scripts/update-resident-desktop-attach-acceptance-report')
const { writeReport: writeUpdatedReport } = require('../../scripts/update-resident-desktop-attach-acceptance-report')
const { createRunbook, parseArgs: parseRunbookArgs } = require('../../scripts/create-resident-desktop-attach-acceptance-runbook')

const createPendingReport = () => ({
  schemaVersion: 1,
  generatedAt: '2026-12-12T00:00:00.000Z',
  source: { branch: 'main', commit: 'a'.repeat(40) },
  platform: 'darwin',
  arch: 'arm64',
  environment: { machine: 'acceptance-machine', operator: 'operator', targetOs: 'macOS' },
  artifact: {
    version: '1.0.1',
    appPath: 'release/mac-arm64/OpenPet.app'
  },
  remote: {
    sshAlias: 'resident-host',
    hostPort: 48330,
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
    notes: label
  }))
})

const makeReady = () => {
  const report = createPendingReport()
  report.credentialPolicy.nonDisclosureConfirmed = true
  report.checks = report.checks.map((check) => ({
    ...check,
    status: 'pass',
    evidence: `Observed ${check.id} on the target machine.`,
    notes: ''
  }))
  return report
}

test('pending resident Desktop attach report is structurally valid', () => {
  const result = validateReport(createPendingReport(), { allowPending: true })
  assert.equal(result.ok, true)
  assert.equal(result.summary.ready, false)
  assert.equal(result.summary.passed, 0)
})

test('all checks plus non-disclosure confirmation make the report ready', () => {
  const result = validateReport(makeReady())
  assert.equal(result.ok, true)
  assert.equal(result.summary.ready, true)
  assert.equal(result.summary.passed, REQUIRED_CHECKS.length)
})

test('validator rejects missing, duplicate, or unknown checks', () => {
  const report = createPendingReport()
  report.checks = report.checks.slice(1)
  report.checks.push({ id: 'unexpected', status: 'pending', evidence: '', notes: 'x' })
  const result = validateReport(report, { allowPending: true })
  assert.equal(result.ok, false)
  assert.match(result.errors.join('\n'), /missing required check/)
  assert.match(result.errors.join('\n'), /unknown check id/)
})

test('validator rejects retired alias and unsafe evidence paths', () => {
  const report = createPendingReport()
  report.remote.sshAlias = 'gz-cvm'
  report.linkedEvidence.paths = ['../../secret.txt']
  const result = validateReport(report, { allowPending: true })
  assert.equal(result.ok, false)
  assert.match(result.errors.join('\n'), /retired SSH alias/)
  assert.match(result.errors.join('\n'), /relative evidence path/)
})

test('validator rejects Windows-style absolute evidence paths on non-Windows hosts', () => {
  const report = createPendingReport()
  report.artifact.appPath = 'C:\\Users\\operator\\OpenPet.app'
  report.linkedEvidence.paths = ['C:\\Users\\operator\\transcript.txt']
  const result = validateReport(report, { allowPending: true })
  assert.equal(result.ok, false)
  assert.match(result.errors.join('\n'), /relative evidence path/)
})

test('validator rejects URI, drive-relative, dot, control, and markdown-delimiter paths', () => {
  for (const candidate of ['file:///Users/operator/report.json', 'C:relative/report.json', './report.json', '~/.ssh/id_rsa', 'report|table.json', 'report\u0000.json']) {
    const report = createPendingReport()
    report.linkedEvidence.paths = [candidate]
    const result = validateReport(report, { allowPending: true })
    assert.equal(result.ok, false, candidate)
  }
})

test('validator rejects schema extensions and non-string path metadata', () => {
  const report = createPendingReport()
  report.artifact.appPath = { path: 'release/OpenPet.app' }
  report.linkedEvidence.paths = [42]
  report.extra = 'unexpected'
  const result = validateReport(report, { allowPending: true })
  assert.equal(result.ok, false)
  assert.match(result.errors.join('\n'), /unknown field/)
  assert.match(result.errors.join('\n'), /relative evidence path/)
})

test('validator rejects absolute local paths embedded in evidence text', () => {
  const report = createPendingReport()
  report.checks[0].evidence = 'Observed artifact at /Users/operator/release/OpenPet.app'
  const result = validateReport(report, { allowPending: true })
  assert.equal(result.ok, false)
  assert.match(result.errors.join('\n'), /absolute local path/)
})

test('validator rejects secret-like fields and token-shaped evidence', () => {
  const report = createPendingReport()
  report.credentialPolicy.sessionToken = 'resident-session-token-0123456789012345'
  report.checks[0].evidence = 'Authorization: Bearer sk-test-0123456789'
  const result = validateReport(report, { allowPending: true })
  assert.equal(result.ok, false)
  assert.match(result.errors.join('\n'), /secret-like field/)
  assert.match(result.errors.join('\n'), /secret or token-like value/)
})

test('validator rejects recorded credentials and readiness without non-disclosure confirmation', () => {
  const report = makeReady()
  report.credentialPolicy.recorded = true
  let result = validateReport(report)
  assert.equal(result.ok, false)
  assert.match(result.errors.join('\n'), /credentialPolicy\.recorded must remain false/)

  const second = makeReady()
  second.credentialPolicy.nonDisclosureConfirmed = false
  result = validateReport(second)
  assert.equal(result.ok, false)
  assert.match(result.errors.join('\n'), /nonDisclosureConfirmed/)
})

test('creator emits a pending report without credential material', () => {
  const report = createResidentDesktopAttachAcceptanceReport({
    platform: 'darwin',
    arch: 'arm64',
    branch: 'main',
    commit: 'b'.repeat(40),
    artifact: { version: '1.0.1', appPath: 'release/mac-arm64/OpenPet.app' },
    sshAlias: 'resident-host',
    now: () => new Date('2026-12-12T01:00:00.000Z'),
    hostname: () => 'acceptance-machine'
  })
  assert.equal(report.credentialPolicy.recorded, false)
  assert.equal(report.credentialPolicy.nonDisclosureConfirmed, false)
  assert.equal(report.checks.length, REQUIRED_CHECKS.length)
  assert.equal(validateReport(report, { allowPending: true }).ok, true)
  assert.doesNotMatch(JSON.stringify(report), /Bearer|session-token|api[_ -]?key/i)
})

test('creator preserves malformed metadata for validator rejection instead of coercing it', () => {
  const report = createResidentDesktopAttachAcceptanceReport({
    platform: 'darwin',
    arch: 'arm64',
    artifact: { version: { unexpected: true }, appPath: 42 },
    sshAlias: { secret: 'should-not-be-coerced' }
  })
  const result = validateReport(report, { allowPending: true })
  assert.equal(result.ok, false)
  assert.match(result.errors.join('\n'), /artifact\.version|artifact\.appPath|remote\.sshAlias/)
})

test('updater changes only allowlisted fields and preserves pending semantics', () => {
  const report = createPendingReport()
  const options = parseUpdateArgs([
    'report.json', '--set-remote', 'sshAlias=resident-host', '--set-remote', 'hostPort=48331',
    '--set-evidence-path', 'release/attach/session.json', '--check', 'resident-host-ready',
    '--status', 'pass', '--evidence', 'Observed ready/resident host health.'
  ])
  const updated = updateReport(report, options)
  assert.equal(updated.remote.sshAlias, 'resident-host')
  assert.equal(updated.remote.hostPort, 48331)
  assert.deepEqual(updated.linkedEvidence.paths, ['release/attach/session.json'])
  assert.equal(updated.checks.find((check) => check.id === 'resident-host-ready').status, 'pass')
  assert.equal(validateReport(updated, { allowPending: true }).ok, true)
  assert.throws(() => updateReport(createPendingReport(), { ...options, remoteUpdates: [{ key: 'sessionToken', value: 'secret' }] }), /Unknown remote metadata key/)
  assert.throws(() => updateReport({}, options), /Report checks must be an array/)
})

test('updater resets stale acceptance after source or artifact identity changes', () => {
  const report = makeReady()
  const updated = updateReport(report, { sourceUpdates: [{ key: 'commit', value: 'c'.repeat(40) }] })
  assert.equal(updated.credentialPolicy.nonDisclosureConfirmed, false)
  assert.equal(updated.checks.every((check) => check.status === 'pending'), true)
  assert.equal(validateReport(updated, { allowPending: true }).ok, true)
})

test('updater does not mutate the input and evidence path edits require non-disclosure review', () => {
  const report = makeReady()
  const original = JSON.stringify(report)
  const updated = updateReport(report, { evidencePaths: ['release/attach/observations.md'] })
  assert.equal(JSON.stringify(report), original)
  assert.equal(updated.credentialPolicy.nonDisclosureConfirmed, false)
  assert.equal(updated.checks.every((check) => check.status === 'pass'), true)
})

test('runbook lists all checks and keeps credentials out of operator instructions', () => {
  const runbook = createRunbook(makeReady())
  for (const check of REQUIRED_CHECKS) assert.match(runbook, new RegExp(check.id))
  assert.match(runbook, /accepted-session-handshake/i)
  assert.match(runbook, /Shell reverse-channel/i)
  assert.match(runbook, /credentialPolicy\.recorded.*false/i)
  assert.doesNotMatch(runbook, /Bearer\s+[A-Za-z0-9._-]{8,}/i)
  assert.doesNotMatch(runbook, /resident-session-token/i)
  assert.equal(parseRunbookArgs(['report.json', '--output', 'runbook.md']).outputPath, 'runbook.md')
})

test('runbook escapes operator-controlled metadata', () => {
  const report = makeReady()
  report.source.branch = 'main\nInjected heading'
  report.remote.sshAlias = 'resident`alias'
  const runbook = createRunbook(report)
  assert.doesNotMatch(runbook, /Injected heading\n---/)
  assert.match(runbook, /resident′alias/)
})

test('invalid updater input leaves the existing report bytes unchanged', () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-resident-attach-invalid-'))
  const reportPath = path.join(tempDir, 'report.json')
  fs.writeFileSync(reportPath, `${JSON.stringify(createPendingReport(), null, 2)}\n`, 'utf8')
  const before = fs.readFileSync(reportPath)
  const scriptsDir = path.resolve(__dirname, '../../scripts')
  const result = spawnSync(process.execPath, [
    path.join(scriptsDir, 'update-resident-desktop-attach-acceptance-report.js'), reportPath,
    '--set-remote', 'hostPort=not-a-port'
  ], { encoding: 'utf8' })
  assert.notEqual(result.status, 0)
  assert.deepEqual(fs.readFileSync(reportPath), before)
  assert.doesNotMatch(`${result.stdout}\n${result.stderr}`, /not-a-port|report\.json/)
})

test('report writes replace the destination atomically when rename fails', () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-resident-attach-atomic-'))
  const reportPath = path.join(tempDir, 'report.json')
  const original = `${JSON.stringify(createPendingReport(), null, 2)}\n`
  fs.writeFileSync(reportPath, original, 'utf8')
  const failingFs = {
    mkdirSync: fs.mkdirSync.bind(fs),
    writeFileSync: fs.writeFileSync.bind(fs),
    renameSync: () => { throw new Error('simulated atomic rename failure') },
    unlinkSync: fs.unlinkSync.bind(fs)
  }
  assert.throws(() => writeCreatedReport({ report: createPendingReport(), outputPath: reportPath, fsImpl: failingFs }), /simulated atomic rename failure/)
  assert.equal(fs.readFileSync(reportPath, 'utf8'), original)
  assert.equal(fs.readdirSync(tempDir).some((name) => name.includes('.tmp-')), false)
  assert.throws(() => writeUpdatedReport({ report: createPendingReport(), outputPath: reportPath, fsImpl: failingFs }), /simulated atomic rename failure/)
  assert.equal(fs.readFileSync(reportPath, 'utf8'), original)
  assert.equal(fs.readdirSync(tempDir).some((name) => name.includes('.tmp-')), false)
})

test('CLI report round trip uses the real creator, updater, runbook, and validator processes', () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-resident-attach-report-'))
  const reportPath = path.join(tempDir, 'report.json')
  const scriptsDir = path.resolve(__dirname, '../../scripts')
  const run = (script, args) => spawnSync(process.execPath, [path.join(scriptsDir, script), ...args], { encoding: 'utf8' })
  let result = run('create-resident-desktop-attach-acceptance-report.js', [
    '--platform', 'darwin', '--arch', 'arm64', '--branch', 'main', '--commit', 'a'.repeat(40),
    '--version', '1.0.1', '--app', 'release/OpenPet.app', '--ssh-alias', 'resident-host',
    '--output', reportPath, '--allow-non-target'
  ])
  assert.equal(result.status, 0, result.stderr)
  result = run('update-resident-desktop-attach-acceptance-report.js', [reportPath, '--set-evidence-path', 'release/attach/observations.md'])
  assert.equal(result.status, 0, result.stderr)
  const runbookPath = path.join(tempDir, 'runbook.md')
  result = run('create-resident-desktop-attach-acceptance-runbook.js', [reportPath, '--output', runbookPath])
  assert.equal(result.status, 0, result.stderr)
  assert.match(fs.readFileSync(runbookPath, 'utf8'), /accepted-session-handshake/)
  result = run('validate-resident-desktop-attach-acceptance-report.js', [reportPath, '--allow-pending'])
  assert.equal(result.status, 0, result.stderr)
  assert.doesNotMatch(result.stdout, /\/var\/folders\/|\\\\Users\\\\|\/Users\//)
})

test('CLI can promote only a fully observed packet to strict readiness', () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-resident-attach-ready-'))
  const reportPath = path.join(tempDir, 'report.json')
  const scriptsDir = path.resolve(__dirname, '../../scripts')
  const run = (script, args) => spawnSync(process.execPath, [path.join(scriptsDir, script), ...args], { encoding: 'utf8' })
  let result = run('create-resident-desktop-attach-acceptance-report.js', [
    '--platform', 'darwin', '--arch', 'arm64', '--branch', 'main', '--commit', 'a'.repeat(40),
    '--version', '1.0.1', '--app', 'release/OpenPet.app', '--ssh-alias', 'resident-host',
    '--output', reportPath, '--allow-non-target'
  ])
  assert.equal(result.status, 0, result.stderr)
  for (const check of REQUIRED_CHECKS) {
    result = run('update-resident-desktop-attach-acceptance-report.js', [
      reportPath, '--check', check.id, '--status', 'pass', '--evidence', `Observed ${check.id} safely.`
    ])
    assert.equal(result.status, 0, `${check.id}: ${result.stderr}`)
  }
  result = run('update-resident-desktop-attach-acceptance-report.js', [reportPath, '--confirm-non-disclosure'])
  assert.equal(result.status, 0, result.stderr)
  result = run('validate-resident-desktop-attach-acceptance-report.js', [reportPath])
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /Resident Desktop attach acceptance passed/)
  const report = JSON.parse(fs.readFileSync(reportPath, 'utf8'))
  assert.equal(report.credentialPolicy.nonDisclosureConfirmed, true)
  assert.equal(report.checks.every((check) => check.status === 'pass'), true)
})

test('CLI diagnostics do not echo secret-bearing malformed input', () => {
  const scriptsDir = path.resolve(__dirname, '../../scripts')
  const secret = 'Bearer sk-test-0123456789012345'
  const result = spawnSync(process.execPath, [
    path.join(scriptsDir, 'update-resident-desktop-attach-acceptance-report.js'),
    'missing.json', '--set-remote', `sessionToken=${secret}`
  ], { encoding: 'utf8' })
  assert.notEqual(result.status, 0)
  assert.doesNotMatch(`${result.stdout}\n${result.stderr}`, /sk-test|Bearer|sessionToken/)
})
