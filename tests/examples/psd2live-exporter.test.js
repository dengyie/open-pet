const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { spawnSync } = require('node:child_process')

const { validatePluginPackage } = require('../../scripts/validate-plugin-package')
const { parseMinimalPsd, writeMinimalPsd } = require('../../examples/plugins/creator-studio/lib/rig-pipeline/psd-layer-reader.cjs')
const pluginEntry = require('../../examples/plugins/psd2live-exporter')
const {
  LICENSE_BOUNDARY,
  buildPsdFromRigPack,
  checkRuntime,
  exportCubism
} = require('../../examples/plugins/psd2live-exporter/lib/psd2live-bridge')

const pluginDir = path.resolve(__dirname, '../../examples/plugins/psd2live-exporter')
const fixturePackDir = path.resolve(__dirname, '../fixtures/rig-packs/live2d-open-complex-vtuber')

const withTempDir = async (fn) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-psd2live-test-'))
  try {
    return await fn(dir)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

const writeFakePsd2LiveCli = (dir, fileName = 'fake-psd2live.js') => {
  const cliPath = path.join(dir, fileName)
  const script = `
const fs = require('node:fs')
const path = require('node:path')
const args = process.argv.slice(2)

if (args.includes('--version')) {
  process.stdout.write('psd2live 2.4.1-fake\\n')
  process.exit(0)
}

const readArg = (flag) => {
  const idx = args.indexOf(flag)
  return idx !== -1 ? args[idx + 1] : ''
}

const inputPsd = readArg('--input')
const outputDir = readArg('--output')
const modelName = readArg('--model-name') || 'model'
const scale = readArg('--scale') || ''
const fps = readArg('--fps') || ''

if (!inputPsd || !fs.existsSync(inputPsd)) {
  process.stderr.write('Missing input PSD\\n')
  process.exit(2)
}

const header = fs.readFileSync(inputPsd).subarray(0, 4).toString('ascii')
if (header !== '8BPS') {
  process.stderr.write('Invalid PSD header\\n')
  process.exit(3)
}

if (process.env.FAKE_PSD2LIVE_SLEEP_MS) {
  setTimeout(() => process.exit(0), Number(process.env.FAKE_PSD2LIVE_SLEEP_MS))
} else {
  fs.mkdirSync(outputDir, { recursive: true })
  const safeBase = modelName.replace(/[\\\\/:*?"<>|]/g, '_')
  fs.writeFileSync(path.join(outputDir, safeBase + '.moc3'), Buffer.from('MOC3'))
  fs.writeFileSync(path.join(outputDir, safeBase + '.cmo3'), Buffer.from('CMO3'))
  fs.writeFileSync(path.join(outputDir, safeBase + '.model3.json'), JSON.stringify({
    Version: 3,
    ModelName: modelName,
    Scale: scale,
    Fps: fps,
    FileReferences: { Moc: safeBase + '.moc3' }
  }))
  fs.writeFileSync(path.join(outputDir, 'received-args.json'), JSON.stringify({
    args,
    inputPsd,
    outputDir,
    modelName,
    scale,
    fps,
    psdSize: fs.statSync(inputPsd).size
  }))
  process.exit(0)
}
`
  fs.writeFileSync(cliPath, script, 'utf-8')
  return cliPath
}

test('validate-plugin-package passes for examples/plugins/psd2live-exporter with zero errors', async () => {
  const result = await validatePluginPackage(pluginDir)
  assert.equal(result.ok, true)
  assert.deepEqual(result.errors, [])
  assert.equal(result.review.plugin.id, 'openpet.example.psd2live-exporter')
  assert.equal(result.review.plugin.profile, 'creator-tools')
  assert.equal(result.review.plugin.manifest.licenseBoundary, LICENSE_BOUNDARY)
  assert.deepEqual(
    result.review.plugin.commands.map((c) => c.id),
    ['check-runtime', 'export-cubism']
  )
})

test('check-runtime handles missing CLI cleanly and detects valid external CLI via API, command stdin, and activate()', async () => {
  await withTempDir(async (root) => {
    const missingUnconfigured = await checkRuntime({ cliPath: '', env: {} })
    assert.equal(missingUnconfigured.ok, true)
    assert.equal(missingUnconfigured.available, false)
    assert.equal(missingUnconfigured.licenseBoundary, LICENSE_BOUNDARY)

    const missingPath = path.join(root, 'does-not-exist-psd2live.js')
    const missingResult = await checkRuntime({ cliPath: missingPath })
    assert.equal(missingResult.ok, true)
    assert.equal(missingResult.available, false)
    assert.equal(missingResult.licenseBoundary, LICENSE_BOUNDARY)
    assert.ok(missingResult.error)

    const fakeCli = writeFakePsd2LiveCli(root)
    const okResult = await checkRuntime({ cliPath: fakeCli })
    assert.equal(okResult.ok, true)
    assert.equal(okResult.available, true)
    assert.equal(okResult.version, 'psd2live 2.4.1-fake')
    assert.equal(okResult.licenseBoundary, LICENSE_BOUNDARY)

    const activated = pluginEntry.activate({ config: { get: () => ({ cliPath: fakeCli }) } })
    const activatedResult = await activated['check-runtime']()
    assert.equal(activatedResult.available, true)
    assert.equal(activatedResult.version, 'psd2live 2.4.1-fake')

    const cmdRun = spawnSync(process.execPath, [path.join(pluginDir, 'commands', 'check-runtime.js')], {
      cwd: pluginDir,
      input: JSON.stringify({ config: { cliPath: fakeCli }, payload: {} }),
      encoding: 'utf-8'
    })
    assert.equal(cmdRun.status, 0, cmdRun.stderr)
    const cmdJson = JSON.parse(cmdRun.stdout)
    assert.equal(cmdJson.ok, true)
    assert.equal(cmdJson.available, true)
    assert.equal(cmdJson.version, 'psd2live 2.4.1-fake')
  })
})

test('export-cubism exports from an existing PSD file via external fake CLI', async () => {
  await withTempDir(async (root) => {
    const fakeCli = writeFakePsd2LiveCli(root)
    const psdPath = path.join(root, 'existing-character.psd')
    const outDir = path.join(root, 'cubism-out')
    const rgba = Buffer.alloc(16 * 16 * 4, 200)
    fs.writeFileSync(psdPath, writeMinimalPsd({
      width: 64,
      height: 64,
      layers: [{ name: 'face', left: 10, top: 10, width: 16, height: 16, opacity: 1, visible: true, rgbaBuffer: rgba }]
    }))

    const result = await exportCubism({
      cliPath: fakeCli,
      psdPath,
      outputDir: outDir,
      modelName: 'existing-mascot',
      scale: 1.5,
      fps: 60
    })

    assert.equal(result.ok, true)
    assert.equal(result.mode, 'psd')
    assert.equal(result.tempPsdCleaned, false)
    assert.equal(result.licenseBoundary, LICENSE_BOUNDARY)
    assert.equal(fs.existsSync(psdPath), true)
    assert.ok(result.artifacts.moc3 && fs.existsSync(result.artifacts.moc3))
    assert.ok(result.artifacts.cmo3 && fs.existsSync(result.artifacts.cmo3))
    assert.ok(result.artifacts.model3Json && fs.existsSync(result.artifacts.model3Json))
  })
})

test('export-cubism assembles valid multi-layer PSD from live2d-open-complex-vtuber rig pack and cleans up temp PSD', async () => {
  await withTempDir(async (root) => {
    const fakeCli = writeFakePsd2LiveCli(root)
    const inspectedPsdPath = path.join(root, 'inspected.psd')
    const assembled = buildPsdFromRigPack({
      packDir: fixturePackDir,
      outputPsdPath: inspectedPsdPath
    })
    assert.equal(assembled.layerCount, 26)
    const parsedPsd = parseMinimalPsd(fs.readFileSync(inspectedPsdPath))
    assert.equal(parsedPsd.width, 512)
    assert.equal(parsedPsd.height, 512)
    assert.equal(parsedPsd.layers.length, 26)
    assert.ok(parsedPsd.layers.some((l) => l.name === 'face_base'))
    assert.ok(parsedPsd.layers.some((l) => l.name === 'eye_l_iris'))
    assert.ok(parsedPsd.layers.some((l) => l.name === 'bangs_front'))
    assert.ok(parsedPsd.layers.every((l) => l.rgbaBuffer.some((byte) => byte !== 0)))

    const outDir = path.join(root, 'mascot-cubism')
    const result = await exportCubism({
      cliPath: fakeCli,
      packDir: fixturePackDir,
      outputDir: outDir,
      modelName: 'mascot-rig',
      scale: 1,
      fps: 30
    })

    assert.equal(result.ok, true)
    assert.equal(result.mode, 'rig-pack')
    assert.equal(result.tempPsdCleaned, true)
    assert.equal(fs.existsSync(result.inputPsdPath), false)
    assert.equal(result.licenseBoundary, LICENSE_BOUNDARY)
    assert.ok(result.artifacts.moc3 && result.artifacts.moc3.endsWith('.moc3'))
    assert.ok(result.artifacts.cmo3 && result.artifacts.cmo3.endsWith('.cmo3'))
    assert.ok(result.artifacts.model3Json && result.artifacts.model3Json.endsWith('.model3.json'))

    // Also verify CLI argument invocation via commands/export-cubism.js
    const cliOutDir = path.join(root, 'mascot-cubism-cli')
    const cliRun = spawnSync(
      process.execPath,
      [
        path.join(pluginDir, 'commands', 'export-cubism.js'),
        '--cli-path', fakeCli,
        '--rig-path', path.join(fixturePackDir, 'rig.json'),
        '--output', cliOutDir,
        '--model-name', 'cli-mascot'
      ],
      { cwd: pluginDir, encoding: 'utf-8' }
    )
    assert.equal(cliRun.status, 0, cliRun.stderr)
    const cliJson = JSON.parse(cliRun.stdout)
    assert.equal(cliJson.ok, true)
    assert.equal(cliJson.tempPsdCleaned, true)
    assert.ok(fs.existsSync(cliJson.artifacts.moc3))
  })
})

test('export-cubism passes shell metacharacters literally without shell execution', async () => {
  await withTempDir(async (root) => {
    const fakeCli = writeFakePsd2LiveCli(root)
    const outDir = path.join(root, 'dir with spaces & symbols')
    const pwnMarker = path.join(root, 'should-not-exist.txt')
    const maliciousName = `pet; touch "${pwnMarker}" & echo | $(whoami)`

    const result = await exportCubism({
      cliPath: fakeCli,
      packDir: fixturePackDir,
      outputDir: outDir,
      modelName: maliciousName
    })

    assert.equal(result.ok, true)
    assert.equal(fs.existsSync(pwnMarker), false)
    const recorded = JSON.parse(fs.readFileSync(path.join(outDir, 'received-args.json'), 'utf-8'))
    assert.equal(recorded.modelName, maliciousName)
    assert.equal(recorded.outputDir, path.resolve(outDir))
    assert.equal(result.tempPsdCleaned, true)
  })
})

test('export-cubism cleans up temp PSD on AbortSignal and timeoutMs cancellation', async () => {
  await withTempDir(async (root) => {
    const slowCli = path.join(root, 'slow-psd2live.js')
    fs.writeFileSync(slowCli, `
const args = process.argv.slice(2)
if (args.includes('--version')) { process.stdout.write('1.0.0\\n'); process.exit(0) }
const idx = args.indexOf('--input')
if (idx !== -1) process.stdout.write(args[idx + 1] + '\\n')
setTimeout(() => process.exit(0), 10000)
`, 'utf-8')

    const beforeDirs = new Set(fs.readdirSync(os.tmpdir()).filter((d) => d.startsWith('openpet-psd2live-')))

    const ac = new AbortController()
    setTimeout(() => ac.abort(), 120)
    await assert.rejects(
      () => exportCubism({
        cliPath: slowCli,
        packDir: fixturePackDir,
        outputDir: path.join(root, 'aborted-out'),
        signal: ac.signal
      }),
      (err) => err.code === 'ABORT_ERR' || /aborted/i.test(err.message)
    )

    await assert.rejects(
      () => exportCubism({
        cliPath: slowCli,
        packDir: fixturePackDir,
        outputDir: path.join(root, 'timedout-out'),
        timeoutMs: 120
      }),
      (err) => err.code === 'ETIMEDOUT' || /timed out/i.test(err.message)
    )

    const afterDirs = fs.readdirSync(os.tmpdir()).filter((d) => d.startsWith('openpet-psd2live-') && !beforeDirs.has(d))
    assert.deepEqual(afterDirs, [])
  })
})

test('security checks reject NUL-byte paths, empty paths, traversal rig images, and outputDir inside packDir', async () => {
  await withTempDir(async (root) => {
    const fakeCli = writeFakePsd2LiveCli(root)
    const outDir = path.join(root, 'out')

    await assert.rejects(
      () => checkRuntime({ cliPath: `${fakeCli}\0evil` }),
      /NUL/i
    )
    await assert.rejects(
      () => exportCubism({ cliPath: fakeCli, psdPath: `${root}\0bad.psd`, outputDir: outDir }),
      /NUL/i
    )
    await assert.rejects(
      () => exportCubism({ cliPath: fakeCli, psdPath: path.join(root, 'missing.psd'), outputDir: outDir }),
      /does not exist/i
    )
    await assert.rejects(
      () => exportCubism({ cliPath: fakeCli, packDir: fixturePackDir, outputDir: fixturePackDir }),
      /outside the input rig pack/i
    )
    await assert.rejects(
      () => exportCubism({
        cliPath: fakeCli,
        packDir: fixturePackDir,
        outputDir: path.join(fixturePackDir, 'nested-out')
      }),
      /outside the input rig pack/i
    )

    const traversalPack = path.join(root, 'bad-pack')
    fs.mkdirSync(traversalPack, { recursive: true })
    fs.writeFileSync(path.join(traversalPack, 'rig.json'), JSON.stringify({
      format: 'openpet-rig-v1',
      canvas: { width: 64, height: 64 },
      parts: [{ id: 'evil', image: '../../secret.png', x: 32, y: 32 }]
    }))
    await assert.rejects(
      () => exportCubism({ cliPath: fakeCli, packDir: traversalPack, outputDir: outDir }),
      /safe relative path/i
    )
  })
})
