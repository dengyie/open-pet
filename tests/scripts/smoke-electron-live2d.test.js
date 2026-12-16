const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const vm = require('node:vm')
const { spawnSync } = require('node:child_process')

const {
  parseArgs,
  resolveElectronExecutable,
  runElectronLive2dSmoke,
  buildMockCubismCoreScript
} = require('../../scripts/smoke-electron-live2d')

const REPO_ROOT = path.resolve(__dirname, '../..')

test('parseArgs handles defaults, valid flags, and invalid arguments', () => {
  assert.deepEqual(parseArgs([]), {
    json: false,
    artifactsDir: '',
    timeoutMs: 90000,
    help: false
  })

  assert.deepEqual(parseArgs(['--json', '--artifacts-dir', '/tmp/shots', '--timeout-ms', '45000']), {
    json: true,
    artifactsDir: '/tmp/shots',
    timeoutMs: 45000,
    help: false
  })

  assert.deepEqual(parseArgs(['--artifacts-dir=/tmp/inline', '--timeout-ms=12000', '-h']), {
    json: false,
    artifactsDir: '/tmp/inline',
    timeoutMs: 12000,
    help: true
  })

  assert.equal(parseArgs(['--help']).help, true)

  assert.throws(() => parseArgs(['--unknown-flag']), /Unexpected argument/i)
  assert.throws(() => parseArgs(['--artifacts-dir']), /requires a value/i)
  assert.throws(() => parseArgs(['--artifacts-dir', '--json']), /requires a value/i)
  assert.throws(() => parseArgs(['--timeout-ms', '0']), /positive number/i)
  assert.throws(() => parseArgs(['--timeout-ms', '-5']), /positive number/i)
  assert.throws(() => parseArgs(['--timeout-ms', 'not-a-number']), /positive number/i)
})

test('CLI --help exits 0 and package.json exposes smoke:electron-live2d', () => {
  const scriptPath = path.join(REPO_ROOT, 'scripts', 'smoke-electron-live2d.js')
  const res = spawnSync(process.execPath, [scriptPath, '--help'], { encoding: 'utf8' })
  assert.equal(res.status, 0)
  assert.match(res.stdout, /--json/)
  assert.match(res.stdout, /--artifacts-dir/)
  assert.match(res.stdout, /--timeout-ms/)

  const pkg = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8'))
  assert.equal(pkg.scripts['smoke:electron-live2d'], 'node scripts/smoke-electron-live2d.js --json')
})

test('resolveElectronExecutable handles env overrides, platform dist paths, and missing binaries', (t) => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-resolve-electron-'))
  t.after(() => fs.rmSync(tmpRoot, { recursive: true, force: true }))

  const customExe = path.join(tmpRoot, 'custom-electron.exe')
  fs.writeFileSync(customExe, 'stub', 'utf8')

  const originalEnv = process.env.OPENPET_ELECTRON_EXECUTABLE
  t.after(() => {
    if (originalEnv === undefined) delete process.env.OPENPET_ELECTRON_EXECUTABLE
    else process.env.OPENPET_ELECTRON_EXECUTABLE = originalEnv
  })

  process.env.OPENPET_ELECTRON_EXECUTABLE = customExe
  assert.equal(resolveElectronExecutable(tmpRoot), customExe)

  process.env.OPENPET_ELECTRON_EXECUTABLE = path.join(tmpRoot, 'does-not-exist.exe')
  assert.throws(
    () => resolveElectronExecutable(tmpRoot),
    (err) => err?.code === 'ELECTRON_NOT_FOUND' && err?.name === 'ElectronExecutableNotFoundError'
  )

  delete process.env.OPENPET_ELECTRON_EXECUTABLE
  assert.throws(
    () => resolveElectronExecutable(tmpRoot, { env: {}, resolveElectronModule: () => null }),
    (err) => err?.code === 'ELECTRON_NOT_FOUND' && err?.name === 'ElectronExecutableNotFoundError'
  )

  const winBinary = path.join(tmpRoot, 'node_modules', 'electron', 'dist', 'electron.exe')
  fs.mkdirSync(path.dirname(winBinary), { recursive: true })
  fs.writeFileSync(winBinary, 'stub', 'utf8')
  assert.equal(
    resolveElectronExecutable(tmpRoot, { env: {}, platform: 'win32', resolveElectronModule: () => null }),
    winBinary
  )

  const macBinary = path.join(tmpRoot, 'node_modules', 'electron', 'dist', 'Electron.app', 'Contents', 'MacOS', 'Electron')
  fs.mkdirSync(path.dirname(macBinary), { recursive: true })
  fs.writeFileSync(macBinary, 'stub', 'utf8')
  assert.equal(
    resolveElectronExecutable(tmpRoot, { env: {}, platform: 'darwin', resolveElectronModule: () => null }),
    macBinary
  )

  const linuxBinary = path.join(tmpRoot, 'node_modules', 'electron', 'dist', 'electron')
  fs.writeFileSync(linuxBinary, 'stub', 'utf8')
  assert.equal(
    resolveElectronExecutable(tmpRoot, { env: {}, platform: 'linux', resolveElectronModule: () => null }),
    linuxBinary
  )
})

test('buildMockCubismCoreScript provides Version, Moc, Model lifecycle and parameter/drawable API shape', () => {
  const script = buildMockCubismCoreScript()
  assert.equal(typeof script, 'string')
  assert.ok(script.includes('Live2DCubismCore'))

  const windowObj = {}
  const context = vm.createContext({
    window: windowObj,
    Float32Array,
    Uint8Array,
    Int32Array,
    Uint16Array,
    Error
  })
  vm.runInContext(script, context)

  const core = windowObj.Live2DCubismCore
  assert.ok(core, 'Live2DCubismCore must attach to window')
  assert.equal(core.Version.csmGetVersion(), 5)

  assert.throws(() => core.Moc.fromArrayBuffer(new ArrayBuffer(2)), /Invalid moc3 buffer/)

  const moc = core.Moc.fromArrayBuffer(new ArrayBuffer(16))
  const model = core.Model.fromMoc(moc)
  assert.ok(model.canvasinfo.CanvasWidth > 0)
  assert.ok(model.parameters.count >= 10)
  assert.ok(model.parameters.ids.includes('ParamAngleX'))
  assert.ok(model.parameters.ids.includes('ParamMouthOpenY'))
  assert.ok(model.parts.count >= 2)
  assert.ok(model.drawables.count >= 3)
  assert.ok(model.drawables.ids.includes('HitAreaHead'))

  model.parameters.values[0] = 10
  model.update()
  assert.equal(windowObj.__cubismStubStats.mocCreated, 1)
  assert.equal(windowObj.__cubismStubStats.modelCreated, 1)
  assert.equal(windowObj.__cubismStubStats.updates, 1)

  model.release()
  moc.release()
  assert.equal(windowObj.__cubismStubStats.modelReleased, 1)
  assert.equal(windowObj.__cubismStubStats.mocReleased, 1)
})

test('runElectronLive2dSmoke rejects cleanly for non-existent binary and failing child without leaking temp dirs', async (t) => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-smoke-err-'))
  t.after(() => fs.rmSync(tmpRoot, { recursive: true, force: true }))

  const missingExe = path.join(tmpRoot, 'missing-electron-binary')
  await assert.rejects(
    () => runElectronLive2dSmoke({ repoRoot: REPO_ROOT, electronPath: missingExe, timeoutMs: 5000 }),
    (err) => err?.code === 'ELECTRON_NOT_FOUND' && /not found/i.test(err.message)
  )

  const beforeSmokeDirs = new Set(
    fs.readdirSync(os.tmpdir()).filter((name) => name.startsWith('openpet-electron-live2d-smoke-'))
  )
  await assert.rejects(
    () => runElectronLive2dSmoke({ repoRoot: REPO_ROOT, electronPath: process.execPath, timeoutMs: 5000 }),
    (err) => err?.code === 'ELECTRON_SMOKE_FAILED'
  )
  const afterSmokeDirs = fs.readdirSync(os.tmpdir()).filter((name) => name.startsWith('openpet-electron-live2d-smoke-'))
  for (const name of afterSmokeDirs) {
    assert.equal(beforeSmokeDirs.has(name), true, `Temp smoke directory leaked: ${name}`)
  }
})
