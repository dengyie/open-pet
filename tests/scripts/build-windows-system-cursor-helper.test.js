const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const { buildWindowsSystemCursorHelper } = require('../../scripts/build-windows-system-cursor-helper')

test('Windows system cursor helper build skips non-Windows hosts', () => {
  let execCalls = 0
  const result = buildWindowsSystemCursorHelper({
    platform: 'darwin',
    execFileSyncImpl: () => { execCalls += 1 }
  })

  assert.deepEqual(result, { built: false, skipped: true, reason: 'unsupported-platform' })
  assert.equal(execCalls, 0)
})

test('Windows system cursor helper build compiles OpenPetSystemCursor.exe into build/native/<arch>', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-win-cursor-build-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const sourceDir = path.join(root, 'native', 'windows-system-cursor')
  fs.mkdirSync(sourceDir, { recursive: true })
  fs.writeFileSync(path.join(sourceDir, 'OpenPetSystemCursor.cs'), 'class P { static void Main() {} }\n')
  const fakeCsc = path.join(root, 'csc.exe')
  fs.writeFileSync(fakeCsc, 'stub')
  const calls = []

  const result = buildWindowsSystemCursorHelper({
    platform: 'win32',
    arch: 'x64',
    projectRoot: root,
    env: { OPENPET_CSC_PATH: fakeCsc },
    execFileSyncImpl: (command, args) => {
      calls.push({ command, args })
      const outArg = args.find((arg) => arg.startsWith('/out:'))
      fs.writeFileSync(outArg.slice('/out:'.length), 'MZ')
    }
  })

  assert.equal(result.built, true)
  assert.equal(result.outputPath, path.join(root, 'build', 'native', 'x64', 'OpenPetSystemCursor.exe'))
  assert.equal(fs.existsSync(result.outputPath), true)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].command, fakeCsc)
})
