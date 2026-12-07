const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { spawn, spawnSync } = require('child_process')

const ROOT = path.resolve(__dirname, '..', '..')
const JOB_RUNNER_CS = path.join(ROOT, 'native', 'windows-process-job', 'OpenPetJobRunner.cs')
const WIN_CURSOR_CS = path.join(ROOT, 'native', 'windows-system-cursor', 'OpenPetSystemCursor.cs')
const MAC_CURSOR_SWIFT = path.join(ROOT, 'native', 'macos-system-cursor', 'OpenPetSystemCursor.swift')
const JOB_RUNNER_EXE = path.join(ROOT, 'build', 'native', 'x64', 'OpenPetJobRunner.exe')
const WIN_CURSOR_EXE = path.join(ROOT, 'build', 'native', 'x64', 'OpenPetSystemCursor.exe')

const isPidAlive = (pid) => {
  if (!Number.isInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return error?.code === 'EPERM'
  }
}

const waitFor = async (predicate, { timeoutMs = 5000, intervalMs = 25, label = 'condition' } = {}) => {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const value = await predicate()
    if (value) return value
    await new Promise((resolve) => setTimeout(resolve, intervalMs))
  }
  throw new Error(`Timed out waiting for ${label}`)
}

test('OpenPetJobRunner.cs uses monotonic Stopwatch instead of Environment.TickCount', () => {
  const source = fs.readFileSync(JOB_RUNNER_CS, 'utf-8')
  assert.match(source, /using\s+System\.Diagnostics;/)
  assert.match(source, /Stopwatch\s+sw\s*=\s*Stopwatch\.StartNew\(\);/)
  assert.match(source, /sw\.ElapsedMilliseconds/)
  assert.equal(source.includes('Environment.TickCount'), false)
})

test('OpenPetSystemCursor.cs avoids reload TOCTOU, exits on mid-apply restore, and stays C# 5.0 compatible', () => {
  const source = fs.readFileSync(WIN_CURSOR_CS, 'utf-8')
  assert.match(source, /class\s+CursorApplyException\s*:\s*Exception/)
  assert.match(source, /LoadValidatedConfig\(\s*string\s+configPath/)
  assert.match(source, /ApplyValidatedConfig\(\s*CursorConfig\s+config\s*\)/)
  assert.match(source, /catch\s*\(\s*CursorApplyException\s+ex\s*\)\s*\{[\s\S]*?EmitEvent\("error",\s*attemptedVersion,\s*ex\.Message\);[\s\S]*?exitCode\s*=\s*1;[\s\S]*?break;/)

  const reloadSectionMatch = source.match(/string\.Equals\(command,\s*"reload"[\s\S]*?finally/)
  assert.ok(reloadSectionMatch, 'reload command block must exist')
  assert.match(reloadSectionMatch[0], /ApplyValidatedConfig\(config\)/)
  assert.equal(reloadSectionMatch[0].includes('ApplyConfig('), false)

  assert.equal(source.includes('?.'), false)
  assert.equal(source.includes('$"'), false)
  assert.equal(source.includes('nameof('), false)
})

test('OpenPetSystemCursor.swift hardens auxiliary targets, watchdog wait, and reload error handling', () => {
  const source = fs.readFileSync(MAC_CURSOR_SWIFT, 'utf-8')
  assert.match(source, /private\(set\)\s+var\s+activeTargets:\s*\[CursorTarget\]\s*=\s*\[\]/)
  assert.match(source, /if\s+case\s+\.auxiliary\s*=\s*target\s*\{[\s\S]*?continue/)
  assert.match(source, /func\s+apply\(_\s+replacement:\s*CursorReplacement\)\s+throws\s*\{[\s\S]*?for\s+target\s+in\s+activeTargets/)
  assert.match(source, /func\s+restoreStaleBackups\(\)\s+throws\s*\{[\s\S]*?restoreTargets\(targets\)/)
  assert.match(source, /func\s+restoreBackups\(\)\s+throws\s*\{[\s\S]*?activeTargets/)
  assert.match(source, /Darwin\.poll\(/)

  const reloadMatch = source.match(/private\s+func\s+reloadConfig\(\)\s*\{[\s\S]*?\n\s*\}\n\n\s*private\s+func\s+shutdown\(\)/)
  assert.ok(reloadMatch, 'reloadConfig() must exist')
  assert.equal(reloadMatch[0].includes('loadCurrentReplacement()'), false)
  assert.match(reloadMatch[0], /VersionOnly/)
})

if (process.platform === 'win32') {
  test('OpenPetJobRunner.exe runs a short child to completion with exit code 0', () => {
    assert.equal(fs.existsSync(JOB_RUNNER_EXE), true, `Missing ${JOB_RUNNER_EXE}`)
    const result = spawnSync(
      JOB_RUNNER_EXE,
      [process.execPath, '-e', 'process.stdout.write("job-runner-ok"); process.exit(0)'],
      { encoding: 'utf-8', windowsHide: true, timeout: 10000 }
    )
    assert.equal(result.error, undefined)
    assert.equal(result.status, 0, result.stderr)
    assert.equal(result.stdout, 'job-runner-ok')
  })

  test('OpenPetJobRunner.exe terminates its child process tree when killed on timeout', async (t) => {
    assert.equal(fs.existsSync(JOB_RUNNER_EXE), true, `Missing ${JOB_RUNNER_EXE}`)
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-job-runner-test-'))
    const pidsFile = path.join(tempDir, 'pids.json')
    let spawnedPids = null

    t.after(() => {
      if (spawnedPids) {
        for (const pid of [spawnedPids.grandPid, spawnedPids.childPid]) {
          try { process.kill(pid, 'SIGKILL') } catch (_) {}
        }
      }
      fs.rmSync(tempDir, { recursive: true, force: true })
    })

    const childScript = [
      'const fs = require("fs");',
      'const { spawn } = require("child_process");',
      'const grand = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore", windowsHide: true });',
      'fs.writeFileSync(process.argv[1], JSON.stringify({ childPid: process.pid, grandPid: grand.pid }));',
      'setInterval(() => {}, 1000);'
    ].join(' ')

    const runner = spawn(
      JOB_RUNNER_EXE,
      [process.execPath, '-e', childScript, pidsFile],
      { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }
    )
    t.after(() => {
      if (runner.exitCode === null) {
        try { runner.kill('SIGKILL') } catch (_) {}
      }
    })

    spawnedPids = await waitFor(() => {
      if (!fs.existsSync(pidsFile)) return null
      try {
        const parsed = JSON.parse(fs.readFileSync(pidsFile, 'utf-8'))
        return parsed.childPid && parsed.grandPid ? parsed : null
      } catch (_) {
        return null
      }
    }, { timeoutMs: 8000, label: 'child and grandchild PIDs' })

    assert.equal(isPidAlive(spawnedPids.childPid), true)
    assert.equal(isPidAlive(spawnedPids.grandPid), true)

    const exitPromise = new Promise((resolve) => {
      runner.once('exit', (code, signal) => resolve({ code, signal }))
    })
    const timeoutId = setTimeout(() => {
      runner.kill('SIGKILL')
    }, 100)
    t.after(() => clearTimeout(timeoutId))

    await exitPromise

    await waitFor(
      () => !isPidAlive(spawnedPids.childPid) && !isPidAlive(spawnedPids.grandPid),
      { timeoutMs: 4000, label: 'job process tree termination' }
    )
    assert.equal(isPidAlive(spawnedPids.childPid), false)
    assert.equal(isPidAlive(spawnedPids.grandPid), false)
  })

  test('OpenPetSystemCursor.exe exits 2 with JSON error when --config is missing', () => {
    assert.equal(fs.existsSync(WIN_CURSOR_EXE), true, `Missing ${WIN_CURSOR_EXE}`)
    const result = spawnSync(WIN_CURSOR_EXE, [], { encoding: 'utf-8', windowsHide: true, timeout: 10000 })
    assert.equal(result.error, undefined)
    assert.equal(result.status, 2)
    const lines = String(result.stdout || '').trim().split(/\r?\n/).filter(Boolean)
    assert.equal(lines.length, 1)
    const payload = JSON.parse(lines[0])
    assert.equal(payload.event, 'error')
    assert.match(payload.message, /--config is required/i)
  })

  test('OpenPetSystemCursor.exe exits 1 with JSON error on invalid JSON config without modifying system cursors', (t) => {
    assert.equal(fs.existsSync(WIN_CURSOR_EXE), true, `Missing ${WIN_CURSOR_EXE}`)
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-cursor-invalid-'))
    t.after(() => fs.rmSync(tempDir, { recursive: true, force: true }))
    const invalidConfigPath = path.join(tempDir, 'invalid.json')
    fs.writeFileSync(invalidConfigPath, '{ invalid json', 'utf-8')

    const result = spawnSync(
      WIN_CURSOR_EXE,
      ['--config', invalidConfigPath],
      { encoding: 'utf-8', windowsHide: true, timeout: 10000 }
    )
    assert.equal(result.error, undefined)
    assert.equal(result.status, 1)
    const lines = String(result.stdout || '').trim().split(/\r?\n/).filter(Boolean)
    assert.equal(lines.length, 1)
    const payload = JSON.parse(lines[0])
    assert.equal(payload.event, 'error')
    assert.ok(typeof payload.message === 'string' && payload.message.length > 0)
  })
}
