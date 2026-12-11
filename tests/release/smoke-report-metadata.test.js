const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { spawnSync } = require('node:child_process')

const sourceIdentity = { branch: 'main', commit: 'a'.repeat(40) }
const root = path.resolve(__dirname, '../..')

for (const [kind, createName] of [
  ['packaged-runtime', 'createPackagedRuntimeSmokeReport'],
  ['desktop-picker', 'createDesktopPickerSmokeReport']
]) {
  const createReport = require(`../../scripts/create-${kind}-smoke-report`)[createName]
  const { validateReport } = require(`../../scripts/validate-${kind}-smoke-report`)
  const { validateUpdatedReport, parseArgs } = require(`../../scripts/update-${kind}-smoke-report`)
  const { createRunbook } = require(`../../scripts/create-${kind}-smoke-runbook`)
  const pending = (options = {}) => createReport({
    releaseDir: path.join(root, 'tests', 'fixtures', 'absent-release'),
    platform: 'win32', arch: 'x64', allowAnyPlatform: true,
    ...options
  })

  test(`${kind}: checkout identity is not silently claimed as artifact source`, () => {
    assert.equal(pending().sourceIdentity, undefined)
    assert.deepEqual(pending({ sourceBranch: 'main', sourceCommit: sourceIdentity.commit }).sourceIdentity, sourceIdentity)
    assert.throws(() => pending({ sourceCommit: sourceIdentity.commit }), /source.*branch/i)
    assert.throws(() => pending({ sourceBranch: 'main', sourceCommit: 'not-a-commit' }), /source.*commit/i)
  })

  test(`${kind}: malformed source metadata is rejected, while legacy structure remains readable`, () => {
    const report = pending()
    delete report.sourceIdentity
    assert.equal(validateReport(report, { allowPending: true }).ok, true)
    assert.equal(validateReport(report, { allowPending: true, requireSourceIdentity: true }).ok, false)
    for (const invalid of [null, [], 'main', {}, { branch: {}, commit: sourceIdentity.commit }, { branch: 'main\n', commit: sourceIdentity.commit }, { branch: 'main', commit: 12345678 }]) {
      report.sourceIdentity = invalid
      assert.equal(validateReport(report, { allowPending: true }).ok, false, JSON.stringify(invalid))
    }
    report.sourceIdentity = sourceIdentity
    assert.equal(validateReport(report, { allowPending: true, requireSourceIdentity: true }).ok, true)
    assert.equal(validateReport(report, { requireSourceIdentity: true }).ok, false)
    assert.equal(validateReport(null, { requireSourceIdentity: true }).ok, false)
  })

  test(`${kind}: readiness updater and runbook enforce requested source identity`, () => {
    const report = pending()
    delete report.sourceIdentity
    report.artifact.installer = 'OpenPet-win32-x64.exe'
    report.environment = { osRelease: 'Windows 11', machine: 'target-host', runner: 'manual', evidence: 'target transcript' }
    if (report.linkedEvidence) report.linkedEvidence.desktopPickerSmokeReport = 'picker.json'
    report.checks.forEach(check => { check.status = 'pass'; check.evidence = 'Synthetic test evidence' })
    const options = parseArgs(['report.json', '--validate-ready', '--require-source-identity'])
    assert.equal(validateUpdatedReport(report, options).ok, false)
    report.sourceIdentity = sourceIdentity
    assert.equal(validateUpdatedReport(report, options).ok, true)
    const book = createRunbook({ report, reportPath: 'release/report.json' })
    assert.match(book, new RegExp(sourceIdentity.commit))
    const commands = book.split('\n').filter(line => line.startsWith('npm run validate-') || (line.startsWith('npm run update-') && line.includes('--validate-ready')))
    assert.ok(commands.length >= 2)
    for (const command of commands) {
      assert.match(command, /--require-source-identity/)
    }
  })

  test(`${kind}: CLI creates an artifact-free Windows x64 packet outside a git checkout`, () => {
    const scratch = fs.mkdtempSync(path.join(os.tmpdir(), `openpet-${kind}-metadata-`))
    const reportPath = path.join(scratch, 'report.json')
    const run = spawnSync(process.execPath, [path.join(root, `scripts/create-${kind}-smoke-report.js`),
      '--platform', 'win32', '--arch', 'x64', '--allow-any-platform',
      '--source-branch', 'main', '--source-commit', sourceIdentity.commit,
      '--release-dir', path.join(scratch, 'absent'), '--output', reportPath
    ], { cwd: scratch, encoding: 'utf8' })
    assert.equal(run.status, 0, run.stderr)
    const report = JSON.parse(fs.readFileSync(reportPath, 'utf8'))
    assert.equal(report.arch, 'x64')
    assert.deepEqual(report.sourceIdentity, sourceIdentity)
    assert.deepEqual(report.environment, { osRelease: '', machine: '', runner: '', evidence: '' })
    assert.equal(report.checks.every(check => check.status === 'pending'), true)
    const validation = spawnSync(process.execPath, [path.join(root, `scripts/validate-${kind}-smoke-report.js`), reportPath, '--allow-pending', '--require-source-identity'], { encoding: 'utf8' })
    assert.equal(validation.status, 0, validation.stderr)
  })

  test(`${kind}: explicit target architecture cannot be replaced by unrelated release entries`, () => {
    const releaseDir = fs.mkdtempSync(path.join(os.tmpdir(), `openpet-${kind}-arch-`))
    fs.mkdirSync(path.join(releaseDir, 'mac-arm64'))
    assert.equal(pending({ releaseDir }).arch, 'x64')
    fs.writeFileSync(path.join(releaseDir, 'OpenPet-win32-arm64.exe'), 'synthetic installer')
    assert.throws(() => pending({ releaseDir }), /arch.*match|conflict/i)
  })

  test(`${kind}: existing foreign artifacts do not turn generator metadata into target environment evidence`, () => {
    const releaseDir = fs.mkdtempSync(path.join(os.tmpdir(), `openpet-${kind}-foreign-host-`))
    fs.writeFileSync(path.join(releaseDir, 'OpenPet-win32-x64.exe'), 'synthetic installer')
    const descriptor = Object.getOwnPropertyDescriptor(process, 'platform')
    Object.defineProperty(process, 'platform', { ...descriptor, value: 'darwin' })
    try {
      const report = pending({ releaseDir, hostname: () => 'generator-mac', env: { RUNNER_NAME: 'mac-runner' } })
      assert.equal(report.artifact.installer, 'OpenPet-win32-x64.exe')
      assert.deepEqual(report.environment, { osRelease: '', machine: '', runner: '', evidence: '' })
    } finally {
      Object.defineProperty(process, 'platform', descriptor)
    }
  })

  test(`${kind}: failed CLI validation preserves the original report`, () => {
    const scratch = fs.mkdtempSync(path.join(os.tmpdir(), `openpet-${kind}-invalid-update-`))
    const reportPath = path.join(scratch, 'report.json')
    const original = `${JSON.stringify(pending(), null, 2)}\n`
    fs.writeFileSync(reportPath, original)
    const run = spawnSync(process.execPath, [path.join(root, `scripts/update-${kind}-smoke-report.js`), reportPath,
      '--check', 'packaged-launch', '--status', 'pass', '--validate-ready'
    ], { encoding: 'utf8' })
    assert.equal(run.status, 1)
    assert.match(run.stderr, /passed but has no evidence/)
    assert.equal(fs.readFileSync(reportPath, 'utf8'), original)
  })
}
