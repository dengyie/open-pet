const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const crypto = require('node:crypto')
const sharp = require('sharp')
const { runVideoAction } = require('../../examples/plugins/creator-studio/lib/video-action-runner')
const { processMatteFrame, processFrameSequence } = require('../../examples/plugins/creator-studio/lib/video-matte-pipeline')

const hash = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
const image = svg => sharp(Buffer.from(svg)).png().toBuffer()
const pink = () => image('<svg width="24" height="24"><rect x="7" y="6" width="10" height="13" fill="#ff99bb"/></svg>')
const coloredStart = () => image('<svg width="24" height="24"><rect x="7" y="6" width="10" height="13" fill="#2440dd"/><rect x="4" y="9" width="4" height="6" fill="#18cd3a"/></svg>')
const frame = () => image('<svg width="24" height="24"><rect width="24" height="24" fill="#12ff4d"/><rect x="7" y="6" width="10" height="13" fill="#ff99bb"/><rect x="4" y="9" width="4" height="6" fill="#18cd3a"/></svg>')
const sleeve = async buffer => [...(await sharp(buffer).ensureAlpha().raw().toBuffer()).subarray((12 * 24 + 5) * 4, (12 * 24 + 5) * 4 + 4)]

for (const mutate of [false, true]) test(`action palette protects a new green accessory${mutate ? ' even when the original changes during generation' : ''}`, async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-palette-lifecycle-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const relative = 'runs/palette-test'
  fs.mkdirSync(path.join(root, relative), { recursive: true })
  const canonicalPath = path.join(root, relative, 'canonical.png'), startPath = path.join(root, relative, 'start.png')
  fs.writeFileSync(canonicalPath, await pink())
  fs.writeFileSync(startPath, await coloredStart())
  const source = path.join(root, relative, 'frame.png')
  fs.writeFileSync(source, await frame())
  let referenceDuringProcessing
  const result = await runVideoAction({ dataDir: root, run: { runId: 'palette-test' }, action: { actionId: 'waving' }, model: 'muse-video',
    canonical: { relativePath: `${relative}/canonical.png`, sha256: hash(canonicalPath) },
    startFrame: { relativePath: `${relative}/start.png`, sha256: hash(startPath) },
    bridge: async (_route, request) => {
      assert.equal(request.request.background.color, '#12ff4d', 'green is the least used key but still occurs in the action accessory')
      if (mutate) fs.writeFileSync(startPath, await pink())
      const raw = `${request.output.dataRelativeDir}/${request.output.fileName}`
      fs.mkdirSync(path.dirname(path.join(root, raw)), { recursive: true })
      fs.writeFileSync(path.join(root, raw), 'paid-video')
      return { result: { outputs: [{ dataRelativePath: raw, taskId: 'paid-palette-test' }] } }
    },
    decode: async () => ({ framePaths: [source], sourceIndexes: [0] }),
    processFrames: async options => {
      referenceDuringProcessing = options.referenceInput
      const matted = await processMatteFrame(source, options)
      assert.deepEqual(await sleeve(matted.buffer), [24, 205, 58, 255], 'the action-only sleeve must retain its original color and coverage')
      assert.equal((await sharp(matted.buffer).ensureAlpha().raw().toBuffer())[3], 0)
      return processFrameSequence(options)
    }
  })
  const snapshot = result.executionEvidence.snapshot()
  const retained = snapshot.artifacts.find(a => a.role === 'matte-reference')
  assert.deepEqual(fs.readFileSync(retained.path), referenceDuringProcessing)
  assert.notEqual(retained.path, canonicalPath)
  assert.notEqual(retained.path, startPath)
  assert.equal(hash(retained.path), retained.sha256)
  const manifest = JSON.parse(fs.readFileSync(snapshot.artifacts.find(a => a.role === 'video-execution-manifest').path, 'utf8'))
  assert.equal(manifest.processing.matteReference.sha256, retained.sha256)
  // Native export must reuse this action's union palette, even if originals
  // have changed. Exercise candidate persistence and the actual atlas writer.
  const { writeCandidateRecord } = require('../../examples/plugins/creator-studio/lib/sprite-candidate-store')
  writeCandidateRecord({ dataDir: root, runId: 'palette-test', scope: 'action-idle', candidate: {
    candidateId: 'palette-idle', artifacts: snapshot.artifacts
  } })
  fs.writeFileSync(path.join(root, relative, 'run.json'), JSON.stringify({ qualityFirst: { actionResults: { idle: { ok: true, selectedCandidateId: 'palette-idle' } } } }))
  const { resolveRetainedVideoSources, buildNativeVideoPet } = require('../../examples/plugins/creator-studio/lib/native-video-pet-builder')
  const sources = resolveRetainedVideoSources({ dataDir: root, runId: 'palette-test' })
  assert.equal(sources.idle.referencePath, retained.path)
  const native = await buildNativeVideoPet({ dataDir: root, outputRelativeDir: `${relative}/native`, manifest: { id: 'palette-pet', displayName: 'Palette pet' }, sources,
    probe: async () => ({ durationMs: 1000 }), decode: async () => ({ framePaths: [source] }), onProgress: () => {} })
  const atlas = await sharp(path.join(native.packageDir, 'idle.webp')).ensureAlpha().raw().toBuffer()
  let green = 0
  for (let i = 0; i < atlas.length; i += 4) if (atlas[i] === 24 && atlas[i + 1] === 205 && atlas[i + 2] === 58 && atlas[i + 3] === 255) green++
  assert.ok(green > 50, 'the exported atlas retains the green sleeve')
  assert.equal(atlas[3], 0, 'the exported atlas removes the green backdrop')
})

test('a sequence freezes reference protection before processing its frames', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-sequence-reference-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const reference = path.join(root, 'reference.png'), source = path.join(root, 'source.png')
  fs.writeFileSync(reference, await coloredStart())
  fs.writeFileSync(source, await frame())
  const nextReference = await pink(), framePaths = [source, source]
  Object.defineProperty(framePaths, 1, { get() { fs.writeFileSync(reference, nextReference); return source } })
  await processFrameSequence({ framePaths, outputDir: path.join(root, 'processed'), canvasWidth: 24, canvasHeight: 24, referenceInput: reference })
  for (const name of ['0001.png', '0002.png']) {
    assert.deepEqual(await sleeve(path.join(root, 'processed/alpha', name)), [24, 205, 58, 255], `reference changes must not alter ${name}`)
  }
})
