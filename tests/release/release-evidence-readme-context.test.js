const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const repoRoot = path.resolve(__dirname, '../..')

const readText = (relativePath) => fs.readFileSync(path.join(repoRoot, relativePath), 'utf-8')

test('release-evidence root keeps a README entrypoint', () => {
  const readmePath = 'docs/release-evidence/README.md'
  assert.equal(fs.existsSync(path.join(repoRoot, readmePath)), true)
  const readme = readText(readmePath)
  assert.match(readme, /^# /)
  assert.match(readme, /packaged-runtime/i)
  assert.match(readme, /resident-desktop-attach/i)
  assert.match(readme, /pending operator packet/i)
  assert.match(readme, /signed-release-closure/i)
  assert.match(readme, /mock-agent-awareness-flow\.test\.js/i)
  assert.match(readme, /mock-plugin-community-source-flow\.test\.js/i)
  assert.match(readme, /mock-picker-runtime-flow\.test\.js/i)
  assert.match(readme, /mock-packaged-provider-flow\.test\.js/i)
  assert.match(readme, /do not|does not|not prove|not by itself/i)
})

test('curated packaged-runtime and desktop-picker evidence directories keep README context', () => {
  const packagedRuntimeDir = 'docs/release-evidence/packaged-runtime/2026-06-16T14-52-13-074Z-darwin-arm64'
  const packagedRuntimeReadmePath = `${packagedRuntimeDir}/README.md`
  assert.equal(fs.existsSync(path.join(repoRoot, packagedRuntimeReadmePath)), true)
  const packagedRuntimeReadme = readText(packagedRuntimeReadmePath)
  assert.match(packagedRuntimeReadme, /historical/i)
  assert.match(packagedRuntimeReadme, /2026-07-06T17-00-00Z-darwin-arm64-authenticated-artifact/i)

  const desktopPickerDir = 'docs/release-evidence/desktop-picker/2026-07-06T17-00-00Z-win32-x64-authenticated-artifact'
  const desktopPickerReadmePath = `${desktopPickerDir}/README.md`
  assert.equal(fs.existsSync(path.join(repoRoot, desktopPickerReadmePath)), true)
  const desktopPickerReadme = readText(desktopPickerReadmePath)
  assert.match(desktopPickerReadme, /superseded|intermediate/i)
  assert.match(desktopPickerReadme, /2026-07-06T16-46-49Z-win32-x64-authenticated-artifact-archive-rerun/i)
  assert.match(desktopPickerReadme, /arch=arm64|arm64/i)
})

test('current packaged runtime and picker packets remain pending and source-bound', () => {
  const packets = [
    ['packaged-runtime', 'packaged-runtime-smoke-report.json', 14],
    ['desktop-picker', 'desktop-picker-smoke-report.json', 9]
  ]
  for (const [category, reportName, expectedChecks] of packets) {
    for (const label of ['darwin-arm64', 'win32-x64']) {
      const packetDir = `docs/release-evidence/${category}/2026-12-12T-current-main-a11bc6e5/${label}`
      const report = JSON.parse(readText(`${packetDir}/${reportName}`))
      const readme = readText(`${packetDir}/README.md`)
      assert.equal(report.platform, label.startsWith('darwin') ? 'darwin' : 'win32')
      assert.equal(report.arch, label.startsWith('darwin') ? 'arm64' : 'x64')
      assert.deepEqual(report.sourceIdentity, { branch: 'main', commit: 'a11bc6e5a9c1fc87958cef4eb149bb54301b560e' })
      assert.equal(Object.values(report.environment).every(value => value === ''), true)
      assert.equal(report.checks.length, expectedChecks)
      assert.equal(report.checks.every((check) => check.status === 'pending'), true)
      assert.equal(report.artifact.appPath || report.artifact.installer || report.artifact.zip || '', '')
      assert.match(readme, /main@a11bc6e5/)
      assert.match(readme, /pending/i)
      assert.match(readme, /cannot establish release readiness|no .* observation is claimed/i)
      for (const [, target] of readme.matchAll(/\]\(([^)]+)\)/g)) {
        assert.equal(fs.existsSync(path.resolve(repoRoot, packetDir, target)), true, target)
      }
      const validate = require(`../../scripts/validate-${category}-smoke-report`).validateReport
      assert.equal(validate(report, { allowPending: true, requireSourceIdentity: true }).ok, true)
      assert.equal(validate(report, { requireSourceIdentity: true }).ok, false)
    }
  }
})

test('current resident Desktop attach packet keeps pending and non-disclosure boundaries explicit', () => {
  const categoryReadmePath = 'docs/release-evidence/resident-desktop-attach/README.md'
  const packetDir = 'docs/release-evidence/resident-desktop-attach/2026-12-11T17-26-11Z-darwin-arm64-current-main-pending'
  const packetReadmePath = `${packetDir}/README.md`
  const reportPath = `${packetDir}/resident-desktop-attach-acceptance-report.json`
  const runbookPath = `${packetDir}/resident-desktop-attach-acceptance-runbook.md`

  for (const relativePath of [categoryReadmePath, packetReadmePath, reportPath, runbookPath]) {
    assert.equal(fs.existsSync(path.join(repoRoot, relativePath)), true, relativePath)
  }

  const categoryReadme = readText(categoryReadmePath)
  const packetReadme = readText(packetReadmePath)
  const runbook = readText(runbookPath)
  const report = JSON.parse(readText(reportPath))
  assert.match(categoryReadme, /all nine checks remain pending/i)
  assert.match(packetReadme, /runtime source baseline `main@acef0509`/)
  assert.match(packetReadme, /documentation-only commit/)
  assert.match(packetReadme, /cannot prove Desktop attachment/i)
  assert.match(runbook, /credential non-disclosure|nonDisclosureConfirmed/i)
  assert.equal(report.source.commit, 'acef0509')
  assert.equal(report.credentialPolicy.recorded, false)
  assert.equal(report.credentialPolicy.nonDisclosureConfirmed, false)
  assert.equal(report.checks.length, 9)
  assert.equal(report.checks.every((check) => check.status === 'pending'), true)
})

test('curated community-source evidence directories keep README entrypoints', () => {
  const discoveryDirs = [
    'docs/release-evidence/plugin-community-source-discovery-report/2026-06-18T23-55-00Z-compatible-source-search',
    'docs/release-evidence/plugin-community-source-discovery-report/2026-07-06T10-40-00Z-compatible-source-search',
    'docs/release-evidence/plugin-community-source-discovery-report/2026-07-06T15-46-14Z-openpets-model-divergence-rerun',
    'docs/release-evidence/plugin-community-source-discovery-report/2026-07-06T16-17-27Z-npm-package-model-rerun',
    'docs/release-evidence/plugin-community-source-discovery-report/2026-07-06T16-20-00Z-openpets-topic-rerun',
    'docs/release-evidence/plugin-community-source-discovery-report/2026-07-06T16-45-00Z-github-code-search-rerun'
  ]
  for (const dir of discoveryDirs) {
    const readmePath = `${dir}/README.md`
    assert.equal(fs.existsSync(path.join(repoRoot, readmePath)), true)
    const readme = readText(readmePath)
    assert.match(readme, /README-community-source-discovery\.md/)
    assert.match(readme, /does not prove OpenPet plugin compatibility/i)
  }

  const intakeDirs = [
    'docs/release-evidence/plugin-community-source-intake-report/2026-06-18T23-30-00Z-openpets-official',
    'docs/release-evidence/plugin-community-source-intake-report/2026-07-06T10-20-00Z-openpets-plugin-starter',
    'docs/release-evidence/plugin-community-source-intake-report/2026-07-06T10-30-00Z-opencode-pets'
  ]
  for (const dir of intakeDirs) {
    const readmePath = `${dir}/README.md`
    assert.equal(fs.existsSync(path.join(repoRoot, readmePath)), true)
    const readme = readText(readmePath)
    assert.match(readme, /README-community-intake\.md/)
    assert.match(readme, /does not install, enable, run, sign, publish, or trust/i)
  }

  const invitationDirs = [
    'docs/release-evidence/plugin-community-source-invitation-kit/2026-06-18T23-59-00Z-compatible-author-outreach',
    'docs/release-evidence/plugin-community-source-invitation-kit/2026-07-06T15-46-14Z-openpets-plugin-starter-outreach'
  ]
  for (const dir of invitationDirs) {
    const readmePath = `${dir}/README.md`
    assert.equal(fs.existsSync(path.join(repoRoot, readmePath)), true)
    const readme = readText(readmePath)
    assert.match(readme, /README-community-source-invitation\.md/)
    assert.match(readme, /not-sent|contact state/i)
  }
})

test('top-level release-evidence categories keep README entrypoints', () => {
  const categories = [
    'agent-awareness-local-smoke',
    'ai-provider-smoke',
    'ai-talk-local-smoke',
    'creator-studio-provider-smoke',
    'desktop-picker',
    'macos-release-evidence',
    'macos-release-evidence-archive',
    'packaged-runtime',
    'plugin-author-rehearsal',
    'plugin-cleanup-evidence',
    'plugin-community-source-discovery-report',
    'plugin-community-source-intake-report',
    'plugin-community-source-invitation-kit',
    'plugin-real-world-submission-rehearsal',
    'plugin-remote-source-submission-rehearsal',
    'release-public-assets',
    'resident-desktop-attach',
    'signed-release-closure',
    'windows-smoke'
  ]

  for (const category of categories) {
    const readmePath = `docs/release-evidence/${category}/README.md`
    assert.equal(fs.existsSync(path.join(repoRoot, readmePath)), true)
    const readme = readText(readmePath)
    assert.match(readme, /^# /)
    assert.match(readme, /do not|does not|doesn't|not prove|not by itself/i)
  }
})
