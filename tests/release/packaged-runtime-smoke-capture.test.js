const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { EventEmitter } = require('node:events')

const {
  applyDesktopPickerEvidence,
  cleanupRuntimeSmokeSession,
  createChildTranscriptCapture,
  createRuntimeCheckEvidence,
  createRuntimeSmokeSession,
  desktopPickerReportMatchesRuntime,
  loadDesktopPickerSmokeReport,
  mergeRuntimeEvidenceIntoReport,
  parseArgs
} = require('../../scripts/run-packaged-runtime-smoke')
const { createPackagedRuntimeSmokeReport } = require('../../scripts/create-packaged-runtime-smoke-report')
const { createDesktopPickerSmokeReport } = require('../../scripts/create-desktop-picker-smoke-report')
const { validateReport } = require('../../scripts/validate-packaged-runtime-smoke-report')

const createReleaseDir = () => {
  const releaseDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-packaged-runtime-capture-'))
  fs.mkdirSync(path.join(releaseDir, 'mac-arm64', 'OpenPet.app'), { recursive: true })
  fs.writeFileSync(path.join(releaseDir, 'OpenPet-1.0.1-rc.2-mac.zip'), 'mac zip')
  return releaseDir
}

const createBaseReport = () => ({ ...createPackagedRuntimeSmokeReport({
  releaseDir: createReleaseDir(),
  platform: 'darwin',
  arch: 'arm64',
  allowAnyPlatform: true,
  execFile: () => 'code object is not signed at all',
  now: () => new Date('2026-06-16T00:00:00.000Z')
}), environment: { osRelease: 'Darwin 25.0.0', machine: 'mock-mac-host', runner: 'mock runner', evidence: 'synthetic target-platform observation' } })

const createFakeChild = ({ pid = 4321 } = {}) => {
  const child = new EventEmitter()
  child.pid = pid
  child.stdout = new EventEmitter()
  child.stderr = new EventEmitter()
  child.exitCode = null
  child.signalCode = null
  child.closed = false
  child.close = (code = 0, signal = null) => {
    child.exitCode = code
    child.signalCode = signal
    child.closed = true
    child.emit('close', code, signal)
  }
  child.kill = () => {
    if (child.closed) return false
    child.stdout.emit('data', 'late stdout')
    child.stderr.emit('data', 'late stderr')
    child.close(null, 'SIGTERM')
    return true
  }
  return child
}

const markDesktopPickerReportReady = (report) => ({
  ...report,
  environment: { osRelease: 'Darwin 25.0.0', machine: 'mock-mac-host', runner: 'mock runner', evidence: 'synthetic target-platform observation' },
  checks: report.checks.map((check) => ({
    ...check,
    status: 'pass',
    evidence: `Verified ${check.id} in packaged app`,
    notes: ''
  }))
})

const markDesktopPickerReportPartial = (report, pendingCheckId = 'plugin-install-disabled') => ({
  ...report,
  checks: report.checks.map((check) => check.id === pendingCheckId
    ? { ...check, status: 'pending', evidence: 'Not observed', notes: 'Requires separate confirmation.' }
    : { ...check, status: 'pass', evidence: 'Verified ' + check.id + ' in packaged app', notes: '' })
})

const createBubbleChatEvidence = (text = 'smoke', screenshotPath = '/tmp/evidence/screenshots/runtime-bubble.png') => ({
  visible: true,
  hasWindow: true,
  text,
  source: 'packaged-runtime-smoke',
  screenshotPath,
  items: [{ kind: 'notice', role: 'system', source: 'packaged-runtime-smoke', text }],
  noticeCount: 1,
  dialogueCount: 0
})

test('mergeRuntimeEvidenceIntoReport marks automated runtime checks pass and keeps picker checks pending', () => {
  const report = createBaseReport()
  const evidence = createRuntimeCheckEvidence({
    sessionId: 'session-1',
    appPath: '/tmp/release/mac-arm64/OpenPet.app',
    screenshotPath: '/tmp/evidence/screenshots/runtime.png',
    state: {
      launch: { ok: true, pid: 1234 },
      window: { ok: true, bounds: { width: 300, height: 300 }, visible: true, transparent: true },
      renderer: {
        ok: true,
        bodyBackground: 'rgba(0, 0, 0, 0)',
        htmlBackground: 'rgba(0, 0, 0, 0)',
        transparentBackground: true,
        sprite: { visible: true, width: 128, height: 128, backgroundImage: 'url(file:///Users/mango/private/sprite.png)' },
        legacyInlineBubble: { present: true, visible: false, text: '' },
        bubbleChat: createBubbleChatEvidence(),
        action: { requested: 'idle', current: 'idle', advanced: true }
      },
      packs: [
        { id: 'legacy-cat', ok: true, actionCount: 1, spriteVisible: true },
        { id: 'doro', ok: true, actionCount: 1, spriteVisible: true },
        { id: 'duodong', ok: true, actionCount: 1, spriteVisible: true },
        { id: 'chispa', ok: true, actionCount: 1, spriteVisible: true }
      ],
      invalidPackage: { status: 'blocked', notes: 'Native picker invalid-package path requires a paired desktop picker report.' },
      finalState: { ok: true, activePackId: 'legacy-cat' }
    }
  })

  const merged = mergeRuntimeEvidenceIntoReport(report, evidence)
  const checks = Object.fromEntries(merged.checks.map((check) => [check.id, check]))

    assert.equal(checks['packaged-launch'].status, 'pass')
    assert.match(checks['packaged-launch'].evidence, /pid 1234/)
    assert.equal(checks['sprite-visible'].status, 'pass')
    assert.match(checks['sprite-visible'].evidence, /runtime\.png/)
    assert.match(checks['sprite-visible'].evidence, /\[redacted-local-url\]/)
    assert.doesNotMatch(checks['sprite-visible'].evidence, /file:\/\/|\/Users\//)
    assert.match(checks['speech-bubble-rendered'].evidence, /"kind":"notice"/)
    assert.match(checks['speech-bubble-rendered'].evidence, /bubbleScreenshot=runtime-bubble\.png/)
  assert.equal(checks['pack-switch-doro'].status, 'pass')
  assert.equal(checks['plugin-picker-evidence-linked'].status, 'pending')
  assert.match(checks['plugin-picker-evidence-linked'].notes, /desktop picker smoke report/)
  assert.equal(checks['pet-picker-evidence-linked'].status, 'pending')
  assert.equal(checks['invalid-package-feedback'].status, 'blocked')
  assert.equal(merged.linkedEvidence.screenshots.includes('runtime.png'), true)
  assert.equal(merged.linkedEvidence.screenshots.includes('runtime-bubble.png'), true)

  const structural = validateReport(merged, { allowPending: true })
  assert.equal(structural.ok, true)
  const readiness = validateReport(merged)
  assert.equal(readiness.ok, false)
  assert.match(readiness.errors.join('\n'), /plugin-picker-evidence-linked must pass/)
})

test('mergeRuntimeEvidenceIntoReport can produce a ready runtime report when picker evidence is linked', () => {
  const report = createBaseReport()
  const evidence = createRuntimeCheckEvidence({
    sessionId: 'session-2',
    appPath: '/tmp/release/mac-arm64/OpenPet.app',
    screenshotPath: '/tmp/evidence/screenshots/runtime.png',
    desktopPickerSmokeReport: '/tmp/evidence/desktop-picker-smoke-report.json',
    state: {
      launch: { ok: true, pid: 5678 },
      window: { ok: true, bounds: { width: 300, height: 300 }, visible: true, transparent: true },
      renderer: {
        ok: true,
        bodyBackground: 'transparent',
        htmlBackground: 'transparent',
        transparentBackground: true,
        sprite: { visible: true, width: 128, height: 128, backgroundImage: 'url(file:///sprite.png)' },
        legacyInlineBubble: { present: true, visible: false, text: '' },
        bubbleChat: createBubbleChatEvidence(),
        action: { requested: 'idle', current: 'idle', advanced: true }
      },
      packs: ['legacy-cat', 'doro', 'duodong', 'chispa'].map((id) => ({ id, ok: true, actionCount: 1, spriteVisible: true })),
      pluginPicker: { status: 'pass', evidence: 'desktop picker report passed plugin zip picker checks' },
      petPicker: { status: 'pass', evidence: 'desktop picker report passed pet pack picker checks' },
      invalidPackage: { status: 'pass', evidence: 'desktop picker report passed invalid-package feedback check' },
      finalState: { ok: true, activePackId: 'legacy-cat' }
    }
  })

  const merged = mergeRuntimeEvidenceIntoReport(report, evidence)
  const readiness = validateReport(merged)

  assert.equal(readiness.ok, true)
  assert.equal(readiness.summary.smokeReady, true)
  assert.equal(merged.linkedEvidence.desktopPickerSmokeReport, 'desktop-picker-smoke-report.json')
})

test('runPackagedRuntimeSmoke merges evidence into a report file', async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-packaged-runtime-run-'))
  const releaseDir = createReleaseDir()
  const reportPath = path.join(tempDir, 'packaged-runtime-smoke-report.json')
  const sessionDir = path.join(tempDir, '2026-06-16T03-00-00-000Z-darwin-arm64')
  const evidencePath = path.join(sessionDir, 'packaged-runtime-smoke-evidence.json')
  const appPath = path.join(releaseDir, 'mac-arm64', 'OpenPet.app')
  const executablePath = path.join(appPath, 'Contents', 'MacOS', 'OpenPet')
  const fakeSpawn = () => ({ pid: 4321, kill: () => {} })
  fs.mkdirSync(path.dirname(executablePath), { recursive: true })
  fs.writeFileSync(executablePath, '#!/bin/sh\n')
  fs.mkdirSync(sessionDir, { recursive: true })
  const pickerReportPath = path.join(tempDir, 'desktop-picker-smoke-report.json')
  const pickerReport = markDesktopPickerReportReady(createDesktopPickerSmokeReport({
    releaseDir,
    sourceBranch: 'main',
    sourceCommit: 'a'.repeat(40),
    platform: 'darwin',
    arch: 'arm64',
    allowAnyPlatform: true,
    execFile: () => 'code object is not signed at all',
    now: () => new Date('2026-06-16T03:00:00.000Z')
  }))
  fs.writeFileSync(pickerReportPath, JSON.stringify(pickerReport, null, 2))
  fs.writeFileSync(evidencePath, JSON.stringify({
    schemaVersion: 1,
    sessionId: 'session-3',
    appPath,
    screenshotPath: path.join(tempDir, 'screenshots', 'runtime.png'),
    state: {
      launch: { ok: true, pid: 4321 },
      window: { ok: true, visible: true, transparent: true, bounds: { width: 300, height: 300 } },
      renderer: {
        ok: true,
        bodyBackground: 'transparent',
        htmlBackground: 'transparent',
        transparentBackground: true,
        sprite: { visible: true, width: 96, height: 96, backgroundImage: 'url(file:///sprite.png)' },
        legacyInlineBubble: { present: true, visible: false, text: '' },
        bubbleChat: createBubbleChatEvidence(),
        action: { requested: 'idle', current: 'idle', advanced: true }
      },
      packs: ['legacy-cat', 'doro', 'duodong', 'chispa'].map((id) => ({ id, ok: true, actionCount: 1, defaultAction: 'idle', spriteVisible: true })),
      finalState: { ok: true, activePackId: 'legacy-cat' }
    }
  }, null, 2))

  const originalPlatformDescriptor = Object.getOwnPropertyDescriptor(process, 'platform')
  Object.defineProperty(process, 'platform', { ...originalPlatformDescriptor, value: 'darwin' })
  let result
  try {
    result = await require('../../scripts/run-packaged-runtime-smoke').runPackagedRuntimeSmoke({
      appPath,
      releaseDir,
      outputDir: tempDir,
      reportOutput: reportPath,
      sourceBranch: 'main',
      sourceCommit: 'a'.repeat(40),
      desktopPickerSmokeReport: pickerReportPath,
      timeoutMs: 100,
      allowAnyPlatform: true,
      spawnImpl: fakeSpawn,
      now: () => new Date('2026-06-16T03:00:00.000Z'),
      platform: 'darwin',
      arch: 'arm64'
    })
  } finally {
    Object.defineProperty(process, 'platform', originalPlatformDescriptor)
  }

  const written = JSON.parse(fs.readFileSync(result.reportPath, 'utf-8'))
  assert.deepEqual(written.sourceIdentity, { branch: 'main', commit: 'a'.repeat(40) })
  assert.equal(result.validation.ok, true)
  assert.equal(written.checks.find((check) => check.id === 'packaged-launch').status, 'pass')
  assert.equal(written.linkedEvidence.desktopPickerSmokeReport, 'desktop-picker-smoke-report.json')
  assert.match(written.checks.find((check) => check.id === 'sprite-visible').evidence, /runtime\.png/)
  assert.equal(written.checks.find((check) => check.id === 'invalid-package-feedback').status, 'pass')
  assert.match(written.checks.find((check) => check.id === 'invalid-package-feedback').evidence, /invalid-package-feedback/)
})

test('runtime runner CLI accepts the declared source baseline', () => {
  const options = parseArgs(['--source-branch', 'main', '--source-commit', 'a'.repeat(40)])
  assert.equal(options.sourceBranch, 'main')
  assert.equal(options.sourceCommit, 'a'.repeat(40))
})

test('runtime picker pairing rejects missing or different source identities', () => {
  const runtime = createBaseReport()
  const picker = { ...runtime }
  assert.equal(desktopPickerReportMatchesRuntime(picker, runtime), true)
  runtime.sourceIdentity = { branch: 'main', commit: 'a'.repeat(40) }
  assert.equal(desktopPickerReportMatchesRuntime(picker, runtime), false)
  picker.sourceIdentity = { branch: 'main', commit: 'b'.repeat(40) }
  assert.equal(desktopPickerReportMatchesRuntime(picker, runtime), false)
  picker.sourceIdentity = { branch: 'release', commit: 'a'.repeat(40) }
  assert.equal(desktopPickerReportMatchesRuntime(picker, runtime), true)
})

test('runPackagedRuntimeSmoke rejects child error and preserves drained transcripts', async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-runtime-child-error-'))
  const releaseDir = createReleaseDir()
  const appPath = path.join(releaseDir, 'mac-arm64', 'OpenPet.app')
  const executablePath = path.join(appPath, 'Contents', 'MacOS', 'OpenPet')
  fs.mkdirSync(path.dirname(executablePath), { recursive: true })
  fs.writeFileSync(executablePath, '#!/bin/sh\n')
  const child = createFakeChild()
  const spawnImpl = () => {
    queueMicrotask(() => {
      child.stderr.emit('data', 'startup failure')
      child.emit('error', new Error('spawn failed'))
    })
    return child
  }

  await assert.rejects(
    () => require('../../scripts/run-packaged-runtime-smoke').runPackagedRuntimeSmoke({
      appPath,
      releaseDir,
      outputDir: tempDir,
      timeoutMs: 1000,
      platform: 'darwin',
      arch: 'arm64',
      allowAnyPlatform: true,
      spawnImpl,
      now: () => new Date('2026-12-11T06:00:00.000Z')
    }),
    /spawn failed.*stdout=.*packaged-runtime-stdout\.txt.*stderr=.*packaged-runtime-stderr\.txt/s
  )

  const sessionDir = path.join(tempDir, '2026-12-11T06-00-00-000Z-darwin-arm64')
  assert.match(fs.readFileSync(path.join(sessionDir, 'packaged-runtime-stderr.txt'), 'utf8'), /startup failure/)
})

test('runPackagedRuntimeSmoke preserves empty transcripts when spawn throws synchronously', async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-runtime-spawn-throw-'))
  const releaseDir = createReleaseDir()
  const appPath = path.join(releaseDir, 'mac-arm64', 'OpenPet.app')
  const executablePath = path.join(appPath, 'Contents', 'MacOS', 'OpenPet')
  fs.mkdirSync(path.dirname(executablePath), { recursive: true })
  fs.writeFileSync(executablePath, '#!/bin/sh\n')
  const secret = 'operator-session-secret-845291'

  let failure
  await assert.rejects(
    () => require('../../scripts/run-packaged-runtime-smoke').runPackagedRuntimeSmoke({
      appPath,
      releaseDir,
      outputDir: tempDir,
      timeoutMs: 1000,
      platform: 'darwin',
      arch: 'arm64',
      allowAnyPlatform: true,
      env: { OPENPET_HOST_SESSION_TOKEN: secret },
      spawnImpl: () => { throw new Error(`spawn synchronously failed for ${secret}`) },
      now: () => new Date('2026-12-11T06:00:30.000Z')
    }),
    (error) => {
      failure = error
      return /spawn synchronously failed.*stdout=.*packaged-runtime-stdout\.txt.*stderr=.*packaged-runtime-stderr\.txt/s.test(error.message)
    }
  )

  assert.doesNotMatch(failure.message, /operator-session-secret-845291/)
  const sessionDir = path.join(tempDir, '2026-12-11T06-00-30-000Z-darwin-arm64')
  assert.equal(fs.readFileSync(path.join(sessionDir, 'packaged-runtime-stdout.txt'), 'utf8'), '')
  assert.equal(fs.readFileSync(path.join(sessionDir, 'packaged-runtime-stderr.txt'), 'utf8'), '')
})

test('runPackagedRuntimeSmoke rejects an exited child before evidence timeout', async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-runtime-child-exit-'))
  const releaseDir = createReleaseDir()
  const appPath = path.join(releaseDir, 'mac-arm64', 'OpenPet.app')
  const executablePath = path.join(appPath, 'Contents', 'MacOS', 'OpenPet')
  fs.mkdirSync(path.dirname(executablePath), { recursive: true })
  fs.writeFileSync(executablePath, '#!/bin/sh\n')
  const child = createFakeChild()
  const started = Date.now()
  const spawnImpl = () => {
    queueMicrotask(() => child.close(1, null))
    return child
  }

  await assert.rejects(
    () => require('../../scripts/run-packaged-runtime-smoke').runPackagedRuntimeSmoke({
      appPath,
      releaseDir,
      outputDir: tempDir,
      timeoutMs: 1000,
      platform: 'darwin',
      arch: 'arm64',
      allowAnyPlatform: true,
      spawnImpl,
      now: () => new Date('2026-12-11T06:01:00.000Z')
    }),
    /exited before packaged runtime smoke evidence/
  )
  assert.ok(Date.now() - started < 900)
})

test('runPackagedRuntimeSmoke accepts evidence written just before child close', async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-runtime-evidence-close-race-'))
  const releaseDir = createReleaseDir()
  const appPath = path.join(releaseDir, 'mac-arm64', 'OpenPet.app')
  const executablePath = path.join(appPath, 'Contents', 'MacOS', 'OpenPet')
  fs.mkdirSync(path.dirname(executablePath), { recursive: true })
  fs.writeFileSync(executablePath, '#!/bin/sh\n')
  const child = createFakeChild()
  const spawnImpl = (_executable, _args, options) => {
    queueMicrotask(() => {
      const evidencePath = options.env.OPENPET_PACKAGED_RUNTIME_SMOKE_OUTPUT
      fs.mkdirSync(path.dirname(evidencePath), { recursive: true })
      fs.writeFileSync(evidencePath, JSON.stringify({
        schemaVersion: 1,
        sessionId: options.env.OPENPET_PACKAGED_RUNTIME_SMOKE_SESSION_ID,
        appPath,
        screenshotPath: '',
        state: {
          launch: { ok: true, pid: child.pid },
          window: { ok: true, visible: true, transparent: true, bounds: { width: 300, height: 300 } },
          renderer: {
            ok: true,
            bodyBackground: 'transparent',
            htmlBackground: 'transparent',
            transparentBackground: true,
            sprite: { visible: true, width: 96, height: 96, backgroundImage: 'url(file:///sprite.png)' },
            legacyInlineBubble: { present: true, visible: false, text: '' },
            bubbleChat: createBubbleChatEvidence(),
            action: { requested: 'idle', current: 'idle', advanced: true }
          },
          packs: ['legacy-cat', 'doro', 'duodong', 'chispa'].map((id) => ({ id, ok: true, actionCount: 1, defaultAction: 'idle', spriteVisible: true })),
          finalState: { ok: true, activePackId: 'legacy-cat' }
        }
      }))
      child.stdout.emit('data', 'stdout drained before close\n')
      child.stderr.emit('data', 'stderr drained before close\n')
      child.close(0, null)
    })
    return child
  }

  const result = await require('../../scripts/run-packaged-runtime-smoke').runPackagedRuntimeSmoke({
    appPath,
    releaseDir,
    outputDir: tempDir,
    timeoutMs: 1000,
    allowPendingPicker: true,
    platform: 'darwin',
    arch: 'arm64',
    allowAnyPlatform: true,
    spawnImpl,
    now: () => new Date('2026-12-11T06:02:00.000Z')
  })

  assert.equal(result.validation.ok, true)
  assert.equal(result.report.checks.find((check) => check.id === 'packaged-launch').status, 'pass')
  const sessionDir = path.join(tempDir, '2026-12-11T06-02-00-000Z-darwin-arm64')
  assert.match(fs.readFileSync(path.join(sessionDir, 'packaged-runtime-stdout.txt'), 'utf8'), /stdout drained before close/)
  assert.match(fs.readFileSync(path.join(sessionDir, 'packaged-runtime-stderr.txt'), 'utf8'), /stderr drained before close/)
})

test('createRuntimeSmokeSession writes launch environment without mutating the packaged app', () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-runtime-session-'))
  const session = createRuntimeSmokeSession({
    appPath: '/tmp/release/mac-arm64/OpenPet.app',
    outputDir: tempDir,
    platform: 'darwin',
    arch: 'arm64',
    now: () => new Date('2026-06-16T01:02:03.000Z')
  })

  assert.equal(session.sessionId, '2026-06-16T01-02-03-000Z-darwin-arm64')
  assert.equal(session.evidencePath.endsWith('packaged-runtime-smoke-evidence.json'), true)
  assert.equal(session.screenshotPath.endsWith(path.join('screenshots', 'packaged-runtime.png')), true)
  assert.equal(session.env.OPENPET_PACKAGED_RUNTIME_SMOKE, '1')
  assert.equal(session.env.OPENPET_PACKAGED_RUNTIME_SMOKE_OUTPUT, session.evidencePath)
  assert.equal(session.env.OPENPET_PACKAGED_RUNTIME_SMOKE_SCREENSHOT, session.screenshotPath)
  assert.equal(session.env.OPENPET_PACKAGED_RUNTIME_SMOKE_BUBBLE_SCREENSHOT, session.bubbleScreenshotPath)
  assert.equal(session.env.OPENPET_USER_DATA_DIR, session.userDataDir)
  assert.equal(session.ownsTempUserDataDir, true)
  assert.equal(fs.existsSync(session.userDataDir), true)
  cleanupRuntimeSmokeSession(session)
  assert.equal(fs.existsSync(session.userDataDir), false)
})

test('createRuntimeSmokeSession preserves explicit user data and does not claim ownership', () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-runtime-explicit-user-data-'))
  const explicitUserDataDir = path.join(tempDir, 'profile')
  const session = createRuntimeSmokeSession({
    appPath: '/tmp/release/mac-arm64/OpenPet.app',
    outputDir: tempDir,
    env: { OPENPET_USER_DATA_DIR: explicitUserDataDir },
    platform: 'darwin',
    arch: 'arm64',
    now: () => new Date('2026-06-16T01:02:03.000Z')
  })

  assert.equal(session.env.OPENPET_USER_DATA_DIR, path.resolve(explicitUserDataDir))
  assert.equal(session.userDataDir, path.resolve(explicitUserDataDir))
  assert.equal(session.ownsTempUserDataDir, false)
  assert.equal(fs.existsSync(explicitUserDataDir), false)
  cleanupRuntimeSmokeSession(session)
  assert.equal(fs.existsSync(explicitUserDataDir), false)
})

test('createChildTranscriptCapture writes bounded stdout and stderr diagnostics', () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-runtime-transcript-'))
  const stdout = new (require('node:events').EventEmitter)()
  const stderr = new (require('node:events').EventEmitter)()
  const capture = createChildTranscriptCapture({
    child: { stdout, stderr },
    stdoutPath: path.join(tempDir, 'stdout.txt'),
    stderrPath: path.join(tempDir, 'stderr.txt'),
    maxChars: 8
  })

  stdout.emit('data', 'hello')
  stdout.emit('data', ' world')
  stderr.emit('data', Buffer.from('electron startup warning'))
  const result = capture.flush()

  assert.equal(fs.readFileSync(path.join(tempDir, 'stdout.txt'), 'utf8'), 'hello wo\n[truncated at 8 characters]\n')
  assert.equal(fs.readFileSync(path.join(tempDir, 'stderr.txt'), 'utf8'), 'electron\n[truncated at 8 characters]\n')
  assert.deepEqual(result.truncated, { stdout: true, stderr: true })
})

test('createChildTranscriptCapture redacts credential values and local machine paths', () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-runtime-transcript-redaction-'))
  const stdout = new EventEmitter()
  const stderr = new EventEmitter()
  const capture = createChildTranscriptCapture({
    child: { stdout, stderr },
    stdoutPath: path.join(tempDir, 'stdout.txt'),
    stderrPath: path.join(tempDir, 'stderr.txt'),
    secretValues: ['private-session-secret-839201'],
    maxChars: 1024
  })

  stdout.emit('data', 'OPENPET_HOST_SESSION_TOKEN=private-session-')
  stdout.emit('data', 'secret-839201\n')
  stderr.emit('data', 'failed for /Users/example/private/config.json\n')
  capture.flush()

  const stdoutText = fs.readFileSync(path.join(tempDir, 'stdout.txt'), 'utf8')
  const stderrText = fs.readFileSync(path.join(tempDir, 'stderr.txt'), 'utf8')
  assert.doesNotMatch(stdoutText, /private-session-secret-839201/)
  assert.match(stdoutText, /redacted-(?:token|secret)/)
  assert.doesNotMatch(stderrText, /\/Users\/example/)
  assert.match(stderrText, /\[redacted-path\]/)
})

test('waitForEvidenceFile includes child transcript names in timeout diagnostics', async () => {
  const { waitForEvidenceFile } = require('../../scripts/run-packaged-runtime-smoke')
  await assert.rejects(
    waitForEvidenceFile('/tmp/openpet-missing-runtime-evidence.json', 1, {
      existsSync: () => false
    }, {
      stdoutPath: '/tmp/openpet-runtime-stdout.txt',
      stderrPath: '/tmp/openpet-runtime-stderr.txt'
    }),
    /stdout=openpet-runtime-stdout\.txt stderr=openpet-runtime-stderr\.txt/
  )
})

test('mergeRuntimeEvidenceIntoReport fails transparent background without renderer evidence', () => {
  const report = createBaseReport()
  const evidence = createRuntimeCheckEvidence({
    sessionId: 'session-transparent-regression',
    appPath: '/tmp/release/mac-arm64/OpenPet.app',
    state: {
      launch: { ok: true, pid: 1234 },
      window: { ok: true, bounds: { width: 300, height: 300 }, visible: true, transparent: true },
      renderer: {
        ok: true,
        bodyBackground: 'rgb(255, 255, 255)',
        htmlBackground: 'transparent',
        transparentBackground: false,
        sprite: { visible: true, width: 128, height: 128, backgroundImage: 'url(file:///sprite.png)' },
        legacyInlineBubble: { present: true, visible: false, text: '' },
        bubbleChat: createBubbleChatEvidence(),
        action: { requested: 'idle', current: 'idle', advanced: true }
      },
      packs: ['legacy-cat', 'doro', 'duodong', 'chispa'].map((id) => ({ id, ok: true, actionCount: 1, spriteVisible: true })),
      finalState: { ok: true, activePackId: 'legacy-cat' }
    }
  })

  const merged = mergeRuntimeEvidenceIntoReport(report, evidence)
  const check = merged.checks.find((item) => item.id === 'transparent-background')

  assert.equal(check.status, 'fail')
  assert.match(check.notes, /renderer background evidence/)
})

test('mergeRuntimeEvidenceIntoReport fails action playback without frame advancement', () => {
  const report = createBaseReport()
  const evidence = createRuntimeCheckEvidence({
    sessionId: 'session-action-regression',
    appPath: '/tmp/release/mac-arm64/OpenPet.app',
    state: {
      launch: { ok: true, pid: 1234 },
      window: { ok: true, bounds: { width: 300, height: 300 }, visible: true, transparent: true },
      renderer: {
        ok: true,
        bodyBackground: 'transparent',
        htmlBackground: 'transparent',
        transparentBackground: true,
        sprite: { visible: true, width: 128, height: 128, backgroundImage: 'url(file:///sprite.png)' },
        legacyInlineBubble: { present: true, visible: false, text: '' },
        bubbleChat: createBubbleChatEvidence(),
        action: { requested: 'idle', current: 'idle', advanced: false }
      },
      packs: ['legacy-cat', 'doro', 'duodong', 'chispa'].map((id) => ({ id, ok: true, actionCount: 1, spriteVisible: true })),
      finalState: { ok: true, activePackId: 'legacy-cat' }
    }
  })

  const merged = mergeRuntimeEvidenceIntoReport(report, evidence)
  const check = merged.checks.find((item) => item.id === 'default-action-playback')

  assert.equal(check.status, 'fail')
  assert.match(check.notes, /frame advancement/)
})

test('mergeRuntimeEvidenceIntoReport fails speech bubble check when popup has no rendered items', () => {
  const report = createBaseReport()
  const evidence = createRuntimeCheckEvidence({
    sessionId: 'session-bubble-items-regression',
    appPath: '/tmp/release/mac-arm64/OpenPet.app',
    state: {
      launch: { ok: true, pid: 1234 },
      window: { ok: true, bounds: { width: 300, height: 300 }, visible: true, transparent: true },
      renderer: {
        ok: true,
        bodyBackground: 'transparent',
        htmlBackground: 'transparent',
        transparentBackground: true,
        sprite: { visible: true, width: 128, height: 128, backgroundImage: 'url(file:///sprite.png)' },
        legacyInlineBubble: { present: true, visible: false, text: '' },
        bubbleChat: { visible: true, hasWindow: true, text: 'smoke', source: 'packaged-runtime-smoke', screenshotPath: '/tmp/evidence/screenshots/runtime-bubble.png', items: [] },
        action: { requested: 'idle', current: 'idle', advanced: true }
      },
      packs: ['legacy-cat', 'doro', 'duodong', 'chispa'].map((id) => ({ id, ok: true, actionCount: 1, spriteVisible: true })),
      finalState: { ok: true, activePackId: 'legacy-cat' }
    }
  })

  const merged = mergeRuntimeEvidenceIntoReport(report, evidence)
  const check = merged.checks.find((item) => item.id === 'speech-bubble-rendered')

  assert.equal(check.status, 'fail')
  assert.match(check.notes, /missing rendered items/)
})

test('loadDesktopPickerSmokeReport rejects missing or pending picker reports', () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-picker-link-'))
  const missingPath = path.join(tempDir, 'missing.json')
  assert.throws(() => loadDesktopPickerSmokeReport(missingPath), /not found/)

  const releaseDir = createReleaseDir()
  const pendingReport = createDesktopPickerSmokeReport({
    releaseDir,
    platform: 'darwin',
    arch: 'arm64',
    allowAnyPlatform: true,
    execFile: () => 'code object is not signed at all',
    now: () => new Date('2026-06-16T04:00:00.000Z')
  })
  const pendingPath = path.join(tempDir, 'pending-picker.json')
  const partialReport = markDesktopPickerReportPartial(pendingReport)
  fs.writeFileSync(pendingPath, JSON.stringify(partialReport, null, 2))

  assert.throws(() => loadDesktopPickerSmokeReport(pendingPath), /not ready/)
  const partial = loadDesktopPickerSmokeReport(pendingPath, fs, { allowPending: true })
  assert.equal(partial.validation.ok, true)
  assert.equal(partial.validation.summary.passed, 8)
  assert.throws(() => loadDesktopPickerSmokeReport(pendingPath, fs, {
    allowPending: true,
    expectedReport: {
      platform: 'win32',
      arch: 'x64',
      artifact: { version: '1.0.1', releaseDir: 'release', appPath: 'win-x64/OpenPet.exe' }
    }
  }), /does not match packaged runtime artifact/)
})

test('partial picker evidence only passes runtime checks covered by passing picker observations', () => {
  const pickerReport = markDesktopPickerReportPartial(createDesktopPickerSmokeReport({
    releaseDir: createReleaseDir(),
    platform: 'darwin',
    arch: 'arm64',
    allowAnyPlatform: true,
    execFile: () => 'code object is not signed at all',
    now: () => new Date('2026-06-16T04:30:00.000Z')
  }))
  const runtimeEvidence = createRuntimeCheckEvidence({
    sessionId: 'session-partial-picker-map',
    appPath: '/tmp/release/mac-arm64/OpenPet.app',
    state: {
      launch: { ok: true, pid: 9876 },
      window: { ok: true, visible: true, transparent: true, bounds: { width: 300, height: 300 } },
      renderer: {
        ok: true,
        bodyBackground: 'transparent',
        htmlBackground: 'transparent',
        transparentBackground: true,
        sprite: { visible: true, width: 128, height: 128, backgroundImage: 'url(file:///sprite.png)' },
        legacyInlineBubble: { present: true, visible: false, text: '' },
        bubbleChat: createBubbleChatEvidence(),
        action: { requested: 'idle', current: 'idle', advanced: true }
      },
      packs: ['legacy-cat', 'doro', 'duodong', 'chispa'].map((id) => ({ id, ok: true, actionCount: 1, spriteVisible: true })),
      finalState: { ok: true, activePackId: 'legacy-cat' }
    }
  })

  const mapped = applyDesktopPickerEvidence(runtimeEvidence, {
    absolutePath: '/tmp/desktop-picker-smoke-report.json',
    safePath: 'desktop-picker-smoke-report.json',
    report: pickerReport
  })
  const merged = mergeRuntimeEvidenceIntoReport(createBaseReport(), mapped)
  const checks = Object.fromEntries(merged.checks.map((check) => [check.id, check]))

  assert.equal(checks['plugin-picker-evidence-linked'].status, 'pass')
  assert.match(checks['plugin-picker-evidence-linked'].evidence, /plugin-picker-cancel/)
  assert.match(checks['plugin-picker-evidence-linked'].evidence, /plugin-picker-zip-review/)
  assert.doesNotMatch(checks['plugin-picker-evidence-linked'].evidence, /plugin-install-disabled/)
  assert.equal(checks['pet-picker-evidence-linked'].status, 'pass')
  assert.match(checks['pet-picker-evidence-linked'].evidence, /state-after-picker-smoke/)
  assert.equal(checks['invalid-package-feedback'].status, 'pass')
  assert.equal(validateReport(merged).ok, true)
  assert.equal(pickerReport.checks.find((check) => check.id === 'plugin-install-disabled').status, 'pending')
})

test('applyDesktopPickerEvidence maps ready picker checks to runtime evidence', () => {
  const pickerReport = markDesktopPickerReportReady(createDesktopPickerSmokeReport({
    releaseDir: createReleaseDir(),
    platform: 'darwin',
    arch: 'arm64',
    allowAnyPlatform: true,
    execFile: () => 'code object is not signed at all',
    now: () => new Date('2026-06-16T05:00:00.000Z')
  }))
  const runtimeEvidence = createRuntimeCheckEvidence({
    sessionId: 'session-picker-map',
    state: { invalidPackage: { status: 'blocked', notes: 'pending picker evidence' } }
  })

  const mapped = applyDesktopPickerEvidence(runtimeEvidence, {
    absolutePath: '/tmp/desktop-picker-smoke-report.json',
    safePath: 'desktop-picker-smoke-report.json',
    report: pickerReport
  })

  assert.equal(mapped.desktopPickerSmokeReport, 'desktop-picker-smoke-report.json')
  assert.equal(mapped.state.pluginPicker.status, 'pass')
  assert.match(mapped.state.pluginPicker.evidence, /plugin-picker-cancel/)
  assert.equal(mapped.state.petPicker.status, 'pass')
  assert.match(mapped.state.petPicker.evidence, /pet-pack-picker-cancel/)
  assert.equal(mapped.state.invalidPackage.status, 'pass')
  assert.match(mapped.state.invalidPackage.evidence, /invalid-package-feedback/)
})

test('writeScreenshot retries transient UnknownVizError and rethrows non-Viz errors', async (t) => {
  const { writeScreenshot } = require('../../apps/desktop/src/services/packaged-runtime-smoke-runner')
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-shot-retry-'))
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }))
  const outPath = path.join(tmpDir, 'shot.png')

  let attempts = 0
  const saved = await writeScreenshot({
    isDestroyed: () => false,
    capturePage: async () => {
      attempts += 1
      if (attempts < 3) throw new Error('UnknownVizError')
      return { toPNG: () => Buffer.from('png-ok') }
    }
  }, outPath, { retries: 4, delayMs: 1 })
  assert.equal(attempts, 3)
  assert.equal(saved, path.resolve(outPath))
  assert.equal(fs.readFileSync(outPath, 'utf8'), 'png-ok')

  await assert.rejects(() => writeScreenshot({
    isDestroyed: () => false,
    capturePage: async () => { throw new Error('RenderFrameDestroyed') }
  }, path.join(tmpDir, 'fail.png'), { retries: 4, delayMs: 1 }), /RenderFrameDestroyed/)
})

test('packaged runtime raw evidence redacts local paths before archive write', () => {
  const { writeJson } = require('../../apps/desktop/src/services/packaged-runtime-smoke-runner')
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-runtime-evidence-redaction-'))
  const outputPath = path.join(tmpDir, 'evidence.json')

  writeJson(outputPath, {
    appPath: '/Users/mango/project/OpenPet/release/mac-arm64/OpenPet.app',
    screenshotPath: '/private/tmp/openpet-runtime/screenshots/runtime.png',
    backgroundImage: 'url(file:///Users/mango/project/OpenPet/release/app.asar/cat.png)',
    nested: { authorization: 'Bearer should-never-be-archived' }
  })

  const archived = fs.readFileSync(outputPath, 'utf8')
  assert.doesNotMatch(archived, /\/Users\/mango|file:\/\/|\/private\/tmp|should-never-be-archived/)
  assert.match(archived, /OpenPet\.app/)
  assert.match(archived, /\[redacted-local-url\]/)
  assert.match(archived, /\[redacted-secret\]/)
})

test('packaged runtime raw evidence preserves in-repo paths, strips out-of-repo Windows paths, and keeps backgroundImage quotes', () => {
  const { writeJson } = require('../../apps/desktop/src/services/packaged-runtime-smoke-runner')
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-runtime-evidence-win-redaction-'))
  const outputPath = path.join(tmpDir, 'evidence.json')

  writeJson(outputPath, {
    appPath: 'C:\\Users\\example\\secret\\OpenPet.exe',
    screenshotPath: path.join(process.cwd(), 'docs', 'release-evidence', 'sample.png'),
    backgroundImage: 'url("file:///Users/example/OpenPet/cat.png")'
  })

  const parsed = JSON.parse(fs.readFileSync(outputPath, 'utf8'))
  assert.equal(parsed.appPath, 'OpenPet.exe')
  assert.equal(parsed.screenshotPath, 'docs/release-evidence/sample.png')
  assert.equal(parsed.backgroundImage, 'url("[redacted-local-url]")')
})

test('runPackagedRuntimeSmoke ignores post-settlement child exit in finally without re-reading evidence', async (t) => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-runtime-settled-guard-'))
  t.after(() => fs.rmSync(tempDir, { recursive: true, force: true }))
  const releaseDir = createReleaseDir()
  const appPath = path.join(releaseDir, 'mac-arm64', 'OpenPet.app')
  const executablePath = path.join(appPath, 'Contents', 'MacOS', 'OpenPet')
  fs.mkdirSync(path.dirname(executablePath), { recursive: true })
  fs.writeFileSync(executablePath, '#!/bin/sh\n')

  const child = createFakeChild({ pid: 9911 })
  let evidenceReads = 0
  const trackedFs = {
    ...fs,
    readFileSync: (filePath, ...args) => {
      if (String(filePath).endsWith('packaged-runtime-smoke-evidence.json')) evidenceReads += 1
      return fs.readFileSync(filePath, ...args)
    }
  }
  const sessionDir = path.join(tempDir, '2026-12-13T01-10-00-000Z-darwin-arm64')
  const fakeSpawn = () => {
    const screenshotPath = path.join(sessionDir, 'screenshots', 'runtime.png')
    fs.mkdirSync(path.dirname(screenshotPath), { recursive: true })
    fs.writeFileSync(screenshotPath, 'png')
    const bubbleShot = path.join(sessionDir, 'screenshots', 'bubble.png')
    fs.writeFileSync(bubbleShot, 'png')
    fs.writeFileSync(path.join(sessionDir, 'packaged-runtime-smoke-evidence.json'), JSON.stringify({
      schemaVersion: 1,
      sessionId: path.basename(sessionDir),
      appPath,
      state: {
        launch: { ok: true, pid: 9911 },
        window: { ok: true, bounds: { width: 300, height: 300 }, visible: true, transparent: true },
        renderer: {
          ok: true,
          bodyBackground: 'rgba(0, 0, 0, 0)',
          htmlBackground: 'rgba(0, 0, 0, 0)',
          transparentBackground: true,
          sprite: { visible: true, width: 128, height: 128, backgroundImage: 'url(file:///sprite.png)' },
          legacyInlineBubble: { present: true, visible: false, text: '' },
          bubbleChat: createBubbleChatEvidence('smoke', bubbleShot),
          action: { requested: 'idle', current: 'idle', advanced: true }
        },
        packs: ['legacy-cat', 'doro', 'duodong', 'chispa'].map((id) => ({ id, ok: true, actionCount: 1, spriteVisible: true })),
        finalState: { ok: true, activePackId: 'legacy-cat' }
      }
    }))
    return child
  }

  const originalPlatformDescriptor = Object.getOwnPropertyDescriptor(process, 'platform')
  Object.defineProperty(process, 'platform', { ...originalPlatformDescriptor, value: 'darwin' })
  try {
    const res = await require('../../scripts/run-packaged-runtime-smoke').runPackagedRuntimeSmoke({
      appPath,
      releaseDir,
      outputDir: tempDir,
      reportOutput: path.join(tempDir, 'report.json'),
      timeoutMs: 1000,
      allowPendingPicker: true,
      allowAnyPlatform: true,
      spawnImpl: fakeSpawn,
      fsImpl: trackedFs,
      now: () => new Date('2026-12-13T01:10:00.000Z'),
      platform: 'darwin',
      arch: 'arm64'
    })
    assert.equal(res.validation.ok, true)
  } finally {
    Object.defineProperty(process, 'platform', originalPlatformDescriptor)
  }
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(evidenceReads, 1)
})
