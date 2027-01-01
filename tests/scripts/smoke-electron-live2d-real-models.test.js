const test = require('node:test')
const assert = require('node:assert/strict')
const os = require('node:os')
const path = require('node:path')
const vm = require('node:vm')

const {
  CUBISM_CORE_URL,
  REAL_MODEL_CATALOG,
  parseArgs,
  resolveCacheDir,
  selectModels,
  collectCubismFileRefs,
  buildDownloadPlan,
  buildSpawnArgs,
  buildInstrumentedCubismCore,
  formatSummaryLine
} = require('../../scripts/smoke-electron-live2d-real-models.js')

test('smoke-electron-live2d-real-models catalog, parseArgs, and download plan cover all 8 models cleanly', () => {
  assert.equal(REAL_MODEL_CATALOG.length, 8)
  const ids = REAL_MODEL_CATALOG.map((m) => m.id)
  assert.deepEqual(ids, [
    'mao',
    'haru',
    'hiyori',
    'spineboy-pro',
    'mix-and-match-pro',
    'celestial-circus-pro',
    'live2d-open-complex-vtuber',
    'community-spine-42-complex'
  ])

  const parsed = parseArgs(['--json', '--no-sandbox', '--swiftshader', '--models=mao,spineboy-pro', '--cache-dir', '/tmp/custom-cache', '--timeout-ms', '90000'])
  assert.equal(parsed.json, true)
  assert.equal(parsed.noSandbox, true)
  assert.equal(parsed.swiftshader, true)
  assert.deepEqual(parsed.models, ['mao', 'spineboy-pro'])
  assert.equal(parsed.cacheDir, '/tmp/custom-cache')
  assert.equal(parsed.timeoutMs, 90000)

  assert.throws(() => parseArgs(['--models', 'does-not-exist']), /Unknown model/)
  assert.throws(() => parseArgs(['--timeout-ms', '0']), /positive number/)
  assert.equal(resolveCacheDir(''), path.join(os.tmpdir(), 'openpet-real-models-cache'))

  const selected = selectModels(['mao', 'spineboy-pro', 'live2d-open-complex-vtuber'])
  const plan = buildDownloadPlan(selected, '/tmp/rcache')
  assert.equal(plan.some((p) => p.url === CUBISM_CORE_URL), true)
  assert.equal(plan.some((p) => p.url.endsWith('Mao/Mao.model3.json')), true)
  assert.equal(plan.some((p) => p.url.endsWith('spineboy-pro.json')), true)
  assert.equal(plan.some((p) => p.url.endsWith('spineboy.atlas')), true)
  assert.equal(plan.some((p) => p.url.endsWith('spineboy.png')), true)
  assert.equal(plan.some((p) => p.group === 'live2d-open-complex-vtuber'), false)

  const spineOnlyPlan = buildDownloadPlan(selectModels(['spineboy-pro']), '/tmp/rcache')
  assert.equal(spineOnlyPlan.some((p) => p.url === CUBISM_CORE_URL), false)

  const refs = collectCubismFileRefs({
    FileReferences: {
      Moc: 'Mao.moc3',
      Physics: 'Mao.physics3.json',
      Pose: 'Mao.pose3.json',
      DisplayInfo: 'Mao.cdi3.json',
      UserData: 'Mao.userdata3.json',
      Textures: ['Mao.2048/texture_00.png'],
      Expressions: [{ Name: 'exp_01', File: 'expressions/exp_01.exp3.json' }],
      Motions: { Idle: [{ File: 'motions/idle.motion3.json', Sound: 'sounds/idle.wav' }] }
    }
  })
  assert.equal(refs.length, 9)

  const args = buildSpawnArgs({ harnessPath: '/h.js', userDataDir: '/u', noSandbox: true, swiftshader: true })
  assert.deepEqual(args, ['/h.js', '--user-data-dir=/u', '--no-sandbox', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'])

  const summary = formatSummaryLine({
    electronVersion: '42.4.0',
    cubismLifecycle: { mocReleased: 3, mocCreated: 3 },
    models: [{ id: 'mao', nonEmptyPixels: 4200, loadMs: 950 }]
  })
  assert.match(summary, /PASS/)
  assert.match(summary, /released=3\/3/)
  assert.match(summary, /mao=4200px/)
})

test('buildInstrumentedCubismCore tracks real Cubism Core 5.1.0 _release and release idempotently', () => {
  const fakeCore = `
    window.Live2DCubismCore = {
      Moc: {
        fromArrayBuffer: function () {
          return { _release: function () { this._freed = true } };
        }
      },
      Model: {
        fromMoc: function () {
          return { release: function () { this._freed = true } };
        }
      }
    };
  `
  const sandbox = {}
  sandbox.window = sandbox
  sandbox.globalThis = sandbox
  vm.runInNewContext(buildInstrumentedCubismCore(fakeCore), sandbox)
  const core = sandbox.Live2DCubismCore
  const moc = core.Moc.fromArrayBuffer(new ArrayBuffer(8))
  const model = core.Model.fromMoc(moc)
  model.release()
  model.release()
  moc._release()
  moc._release()
  assert.deepEqual({ ...sandbox.__openpetRealCoreStats }, {
    mocCreated: 1,
    mocReleased: 1,
    modelCreated: 1,
    modelReleased: 1
  })
})
