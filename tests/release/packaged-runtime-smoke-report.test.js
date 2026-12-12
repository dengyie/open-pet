const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('fs')
const os = require('os')
const path = require('path')
const packageJson = require('../../package.json')

const {
  createPackagedRuntimeSmokeReport,
  defaultBuiltInPackFixtures,
  parseAuthenticodeStatus,
  parseMacSignatureStatus,
  parseArgs,
  pickArtifacts,
  writeReport
} = require('../../scripts/create-packaged-runtime-smoke-report')
const {
  BUILT_IN_PACKS,
  REQUIRED_CHECKS,
  validateReport
} = require('../../scripts/validate-packaged-runtime-smoke-report')

const createReleaseDir = () => {
  const releaseDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-packaged-runtime-report-'))
  fs.mkdirSync(path.join(releaseDir, 'mac-arm64', 'OpenPet.app'), { recursive: true })
  fs.writeFileSync(path.join(releaseDir, 'OpenPet-1.0.1-rc.2-mac.dmg'), 'dmg')
  fs.writeFileSync(path.join(releaseDir, 'OpenPet-1.0.1-rc.2-mac.zip'), 'mac zip')
  fs.writeFileSync(path.join(releaseDir, 'latest-mac.yml'), 'path: OpenPet-1.0.1-rc.2-mac.zip')
  fs.writeFileSync(path.join(releaseDir, 'OpenPet-1.0.1-rc.2-win32-x64-unsigned.exe'), 'installer')
  fs.writeFileSync(path.join(releaseDir, 'OpenPet-1.0.1-rc.2-win32-x64-unsigned.zip'), 'zip')
  fs.writeFileSync(path.join(releaseDir, 'OpenPet-1.0.1-rc.2-win32-x64.exe-unsigned.blockmap'), 'blockmap')
  fs.writeFileSync(path.join(releaseDir, 'latest.yml'), 'path: OpenPet-1.0.1-rc.2-win32-x64-unsigned.exe')
  return releaseDir
}

test('pickArtifacts selects macOS packaged runtime artifacts', () => {
  const releaseDir = createReleaseDir()
  const files = fs.readdirSync(releaseDir).sort()

  const artifacts = pickArtifacts({ releaseDir, platform: 'darwin', files })

  assert.equal(artifacts.appPath, path.join('mac-arm64', 'OpenPet.app'))
  assert.equal(artifacts.installer, 'OpenPet-1.0.1-rc.2-mac.dmg')
  assert.equal(artifacts.zip, 'OpenPet-1.0.1-rc.2-mac.zip')
  assert.equal(artifacts.latestYml, 'latest-mac.yml')
})

test('pickArtifacts selects Windows packaged runtime artifacts', () => {
  const releaseDir = createReleaseDir()
  const files = fs.readdirSync(releaseDir).sort()

  const artifacts = pickArtifacts({ releaseDir, platform: 'win32', files })

  assert.equal(artifacts.installer, 'OpenPet-1.0.1-rc.2-win32-x64-unsigned.exe')
  assert.equal(artifacts.zip, 'OpenPet-1.0.1-rc.2-win32-x64-unsigned.zip')
  assert.equal(artifacts.latestYml, 'latest.yml')
  assert.deepEqual(artifacts.blockmaps, ['OpenPet-1.0.1-rc.2-win32-x64.exe-unsigned.blockmap'])
})

test('signature parsers extract macOS and Windows status hints', () => {
  assert.equal(parseMacSignatureStatus('OpenPet.app: valid on disk\nOpenPet.app: satisfies its Designated Requirement'), 'Valid')
  assert.equal(parseMacSignatureStatus('code object is not signed at all'), 'NotSigned')
  assert.equal(parseMacSignatureStatus(''), 'NotChecked')
  assert.equal(parseAuthenticodeStatus('Status                 : Valid'), 'Valid')
})

test('signature evidence accepts stderr diagnostics and strips the local release path', () => {
  const releaseDir = createReleaseDir()
  const report = createPackagedRuntimeSmokeReport({
    releaseDir,
    platform: 'darwin',
    allowAnyPlatform: true,
    execFile: () => ({
      stdout: '',
      stderr: `${releaseDir}/mac-arm64/OpenPet.app: valid on disk\n${releaseDir}/mac-arm64/OpenPet.app: satisfies its Designated Requirement`
    })
  })

  assert.equal(report.artifact.signatureStatus, 'Valid')
  assert.match(report.artifact.signatureEvidence, /release\/mac-arm64\/OpenPet\.app/)
  assert.equal(report.artifact.signatureEvidence.includes(releaseDir), false)
})

test('Windows signature evidence reads structured command output', () => {
  const releaseDir = createReleaseDir()
  const originalPlatform = Object.getOwnPropertyDescriptor(process, 'platform')
  Object.defineProperty(process, 'platform', { ...originalPlatform, value: 'win32' })

  try {
    const report = createPackagedRuntimeSmokeReport({
      releaseDir,
      platform: 'win32',
      arch: 'x64',
      allowAnyPlatform: true,
      execFile: () => ({
        stdout: `Status                 : Valid\nPath                   : ${releaseDir}\\OpenPet-win32-x64-unsigned.exe`,
        stderr: ''
      })
    })

    assert.equal(report.artifact.authenticodeStatus, 'Valid')
    assert.equal(report.artifact.signed, true)
    assert.equal(report.artifact.authenticodeEvidence.includes(releaseDir), false)
    assert.match(report.artifact.authenticodeEvidence, /release[\\/]OpenPet-win32-x64-unsigned\.exe/)
  } finally {
    Object.defineProperty(process, 'platform', originalPlatform)
  }
})

test('defaultBuiltInPackFixtures documents the required built-in pack evidence targets', () => {
  const fixtures = defaultBuiltInPackFixtures()
  assert.deepEqual(Object.keys(fixtures).sort(), [...BUILT_IN_PACKS].sort())
  assert.equal(fixtures['legacy-cat'], 'cat_anime/')
  assert.equal(fixtures.doro, 'assets/pet-packs/doro/')
})

test('createPackagedRuntimeSmokeReport writes a pending macOS report that passes structural validation', () => {
  const releaseDir = createReleaseDir()
  const report = createPackagedRuntimeSmokeReport({
    releaseDir,
    platform: 'darwin',
    arch: 'arm64',
    allowAnyPlatform: true,
    execFile: () => 'OpenPet.app: valid on disk\nOpenPet.app: satisfies its Designated Requirement',
    hostname: () => 'mac-runtime-host',
    now: () => new Date('2026-06-16T00:00:00.000Z')
  })

  assert.equal(report.platform, 'darwin')
  assert.equal(report.arch, 'arm64')
  assert.equal(report.generatedAt, '2026-06-16T00:00:00.000Z')
  assert.equal(report.environment.machine, process.platform === 'darwin' ? 'mac-runtime-host' : '')
  assert.equal(report.artifact.version, packageJson.version)
  assert.equal(report.artifact.releaseDir, 'release')
  assert.equal(report.artifact.appPath, path.join('mac-arm64', 'OpenPet.app'))
  assert.equal(report.artifact.signed, true)
  assert.equal(report.artifact.signatureStatus, 'Valid')
  assert.equal(report.checks.length, REQUIRED_CHECKS.length)
  assert.equal(report.checks.every((check) => check.status === 'pending'), true)

  const validation = validateReport(report, { allowPending: true })
  assert.equal(validation.ok, true)

  const outputPath = path.join(releaseDir, 'packaged-runtime-smoke-report.json')
  const writtenPath = writeReport({ report, outputPath })
  const written = JSON.parse(fs.readFileSync(writtenPath, 'utf-8'))
  assert.equal(written.artifact.appPath, path.join('mac-arm64', 'OpenPet.app'))
})

test('validateReport requires every runtime check to pass before readiness', () => {
  const report = createPackagedRuntimeSmokeReport({
    releaseDir: createReleaseDir(),
    platform: 'darwin',
    allowAnyPlatform: true,
    execFile: () => 'code object is not signed at all',
    now: () => new Date('2026-06-16T00:00:00.000Z')
  })
  report.environment = { osRelease: 'Darwin 25.0.0', machine: 'mock-mac-host', runner: 'manual', evidence: 'synthetic target-host observation' }

  const pending = validateReport(report)
  assert.equal(pending.ok, false)
  assert.match(pending.errors.join('\n'), /packaged-launch must pass/)

  for (const check of report.checks) {
    check.status = 'pass'
    check.evidence = `Evidence for ${check.id}`
  }

  const ready = validateReport(report)
  assert.equal(ready.ok, false)
  assert.match(ready.errors.join('\n'), /linkedEvidence\.desktopPickerSmokeReport is required/)

  report.linkedEvidence.desktopPickerSmokeReport = 'desktop-picker-smoke-report.json'

  const linkedReady = validateReport(report)
  assert.equal(linkedReady.ok, true)
  assert.equal(linkedReady.summary.smokeReady, true)

  const signedReady = validateReport(report, { requireSignatureIntegrity: true })
  assert.equal(signedReady.ok, false)
  assert.match(signedReady.errors.join('\n'), /artifact\.signed must be true/)
})

test('validateReport accepts self-managed Windows signature integrity for an all-pass runtime smoke report', () => {
  const report = createPackagedRuntimeSmokeReport({
    releaseDir: createReleaseDir(),
    platform: 'win32',
    arch: 'x64',
    allowAnyPlatform: true,
    now: () => new Date('2026-06-16T00:00:00.000Z')
  })
  report.environment = { osRelease: 'Windows 11', machine: 'windows-smoke-host', runner: 'manual', evidence: 'target-host observation' }
  report.artifact.signed = true
  report.artifact.authenticodeStatus = 'Valid'
  report.artifact.authenticodeEvidence = 'Status                 : Valid'
  report.artifact.signatureEvidence = report.artifact.authenticodeEvidence
  report.linkedEvidence.desktopPickerSmokeReport = 'desktop-picker-smoke-report.json'
  for (const check of report.checks) {
    check.status = 'pass'
    check.evidence = `Windows evidence for ${check.id}`
  }

  const result = validateReport(report, { requireSignatureIntegrity: true })
  assert.equal(result.ok, true)
  assert.equal(result.summary.signatureIntegrityReady, true)
})

test('createPackagedRuntimeSmokeReport infers Windows artifact arch from release files during cross-platform structure checks', () => {
  const releaseDir = createReleaseDir()
  const originalArchDescriptor = Object.getOwnPropertyDescriptor(process, 'arch')

  Object.defineProperty(process, 'arch', {
    ...originalArchDescriptor,
    value: 'arm64'
  })

  try {
    const report = createPackagedRuntimeSmokeReport({
      releaseDir,
      platform: 'win32',
      allowAnyPlatform: true,
      now: () => new Date('2026-07-06T00:00:00.000Z')
    })

    assert.equal(report.arch, 'x64')
  } finally {
    Object.defineProperty(process, 'arch', originalArchDescriptor)
  }
})

test('packaged runtime report CLI accepts an explicit target architecture for cross-platform packets', () => {
  const options = parseArgs(['--platform', 'win32', '--arch', 'x64', '--allow-any-platform'])
  assert.equal(options.platform, 'win32')
  assert.equal(options.arch, 'x64')
  assert.equal(options.allowAnyPlatform, true)
  assert.throws(() => parseArgs(['--platform', 'win32', '--arch', 'mips64']), /--arch must be arm64, x64, or ia32/)
})

test('packaged runtime readiness can explicitly require source identity', () => {
  const report = createPackagedRuntimeSmokeReport({
    releaseDir: createReleaseDir(),
    platform: 'darwin',
    allowAnyPlatform: true,
    now: () => new Date('2026-06-16T00:00:00.000Z')
  })
  delete report.sourceIdentity
  const result = validateReport(report, { allowPending: true, requireSourceIdentity: true })
  assert.equal(result.ok, false)
  assert.match(result.errors.join('\n'), /sourceIdentity object is required/)
})

test('validateReport rejects ready runtime reports without a linked desktop picker report', () => {
  const report = createPackagedRuntimeSmokeReport({
    releaseDir: createReleaseDir(),
    platform: 'darwin',
    arch: 'arm64',
    allowAnyPlatform: true,
    execFile: () => 'OpenPet.app: valid on disk\nOpenPet.app: satisfies its Designated Requirement',
    now: () => new Date('2026-06-16T00:00:00.000Z')
  })

  report.artifact.signed = true
  report.artifact.signatureStatus = 'Valid'
  report.artifact.signatureEvidence = 'OpenPet.app: valid on disk\nOpenPet.app: satisfies its Designated Requirement'
  for (const check of report.checks) {
    check.status = 'pass'
    check.evidence = `Evidence for ${check.id}`
  }

  const result = validateReport(report, { requireSignatureIntegrity: true })
  assert.equal(result.ok, false)
  assert.match(result.errors.join('\n'), /linkedEvidence\.desktopPickerSmokeReport is required/)
})

test('createPackagedRuntimeSmokeReport rejects unsupported platforms', () => {
  assert.throws(
    () => createPackagedRuntimeSmokeReport({ platform: 'linux', allowAnyPlatform: true }),
    /only support darwin and win32/
  )
})

test('signature evidence falls back to err.message when error stderr is whitespace-only', () => {
  const releaseDir = createReleaseDir()
  const darwinReport = createPackagedRuntimeSmokeReport({
    releaseDir,
    platform: 'darwin',
    arch: 'arm64',
    allowAnyPlatform: true,
    execFile: () => {
      const error = new Error(`codesign failed for ${releaseDir}/mac-arm64/OpenPet.app`)
      error.stdout = ''
      error.stderr = '   \n\t  '
      throw error
    }
  })

  assert.equal(darwinReport.artifact.signed, false)
  assert.equal(darwinReport.artifact.signatureStatus, 'Unknown')
  assert.equal(darwinReport.artifact.signatureEvidence, 'codesign failed for release/mac-arm64/OpenPet.app')

  const originalPlatform = Object.getOwnPropertyDescriptor(process, 'platform')
  Object.defineProperty(process, 'platform', { ...originalPlatform, value: 'win32' })
  try {
    const winReport = createPackagedRuntimeSmokeReport({
      releaseDir,
      platform: 'win32',
      arch: 'x64',
      allowAnyPlatform: true,
      execFile: () => {
        const error = new Error('powershell invocation failed')
        error.stdout = '   '
        error.stderr = '\r\n  '
        throw error
      }
    })

    assert.equal(winReport.artifact.signed, false)
    assert.equal(winReport.artifact.authenticodeStatus, 'Unknown')
    assert.equal(winReport.artifact.signatureEvidence, 'Get-AuthenticodeSignature failed: powershell invocation failed')
    assert.equal(winReport.artifact.authenticodeEvidence, 'Get-AuthenticodeSignature failed: powershell invocation failed')
  } finally {
    Object.defineProperty(process, 'platform', originalPlatform)
  }
})
