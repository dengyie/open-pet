const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const sharp = require('sharp')

test('native video cleanup needs no external shell utility and stays inside its package', t => {
  const { cleanupOwnedWorkingDirectory } = require('../../examples/plugins/creator-studio/lib/native-video-pet-builder')
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-portable-cleanup-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const work = fs.mkdtempSync(path.join(root, '.working-idle-'))
  fs.writeFileSync(path.join(work, 'decoded.png'), 'regenerable-test-frame')
  const originalPath = process.env.PATH
  try {
    process.env.PATH = ''
    cleanupOwnedWorkingDirectory(work, root)
  } finally {
    process.env.PATH = originalPath
  }
  assert.equal(fs.existsSync(work), false)
  assert.equal(fs.existsSync(root), true)
  const retained = path.join(root, 'source-video')
  fs.mkdirSync(retained)
  assert.throws(() => cleanupOwnedWorkingDirectory(retained, root), /uncertain/)
  assert.equal(fs.existsSync(retained), true)
})
const { buildNativeVideoPet, resolveRetainedVideoSources } = require('../../examples/plugins/creator-studio/lib/native-video-pet-builder')
const crypto = require('node:crypto')
const { loadPetPackFromDirectory } = require('../../apps/desktop/src/pet/pet-pack/loader')

test('fixed-anchor action reference size matches idle without scaling individual articulated frames', async t => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-action-neutral-scale-'))
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }))
  const video = path.join(dataDir, 'source.mp4'); fs.writeFileSync(video, 'retained')
  const make = async (name, bodyTop, bodyHeight, armTop) => {
    const file = path.join(dataDir, name)
    await sharp(Buffer.from(`<svg width="240" height="300"><rect x="90" y="${bodyTop}" width="60" height="${bodyHeight}" fill="#9999ff"/><rect x="150" y="${armTop}" width="15" height="50" fill="#9999ff"/></svg>`)).png().toFile(file)
    return file
  }
  const idle = await make('idle.png', 60, 180, 100)
  const neutral = await make('neutral.png', 120, 120, 140)
  const raised = await make('raised.png', 120, 120, 105)
  let decodeIndex = 0
  const built = await buildNativeVideoPet({ dataDir, outputRelativeDir: 'bundle', manifest: { id: 'pet' },
    sources: { idle: { videoPath: video, motionPolicy: 'fixed-anchor-runtime-v1' }, waving: { videoPath: video, motionPolicy: 'fixed-anchor-runtime-v1' } },
    probe: async () => ({ durationMs: 1000 }), decode: async () => ({ framePaths: decodeIndex++ ? [neutral, raised, neutral] : [idle] }) })
  const manifest = loadPetPackFromDirectory(built.packageDir).manifest
  const measure = async (id, index) => {
    const a = manifest.actions.find(a => a.id === id)
    const { data, info } = await sharp(path.join(built.packageDir, a.sprite)).extract({ left: index * a.frameWidth, top: 0, width: a.frameWidth, height: a.frameHeight }).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
    const centerX = Math.floor(info.width / 2) - 10
    const ys = Array.from({ length: info.height }, (_, y) => y).filter(y => data[(y * info.width + centerX) * 4 + 3] >= 128)
    return { height: ys.at(-1) - ys[0] + 1, top: ys[0], bottom: ys.at(-1) }
  }
  const standing = await measure('idle', 0)
  for (let i = 0; i < 3; i++) {
    const action = await measure('waving', i)
    assert.ok(Math.abs(action.height - standing.height) <= 1, `action body ${action.height} must match idle ${standing.height}`)
    assert.ok(Math.abs(action.bottom - standing.bottom) <= 1, 'feet must share the idle baseline')
  }
})

test('fixed-anchor native actions use one transform instead of resizing articulated frames', async t => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-fixed-anchor-export-'))
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }))
  const video = path.join(dataDir, 'source.mp4'); fs.writeFileSync(video, 'retained')
  const frames = []
  for (const [index, armY] of [100, 30, 100].entries()) {
    const file = path.join(dataDir, `${index}.png`)
    await sharp({ create: { width: 200, height: 240, channels: 4, background: '#12ff4d' } })
      .composite([{ input: Buffer.from(`<svg width="200" height="240"><rect x="80" y="80" width="40" height="120" fill="#ee99cc"/><rect x="120" y="${armY}" width="25" height="80" fill="#ee99cc"/></svg>`) }])
      .png().toFile(file)
    frames.push(file)
  }
  const options = []
  const result = await buildNativeVideoPet({ dataDir, outputRelativeDir: 'bundle', manifest: { id: 'pet' },
    sources: { idle: { videoPath: video, motionPolicy: 'fixed-anchor-runtime-v1' }, waving: { videoPath: video, motionPolicy: 'fixed-anchor-runtime-v1' } },
    probe: async () => ({ durationMs: 6000 }), decode: async () => ({ framePaths: frames }),
    processFrames: async input => {
      options.push(input)
      return require('../../examples/plugins/creator-studio/lib/video-matte-pipeline').processFrameSequence(input)
    } })
  for (const input of options) {
    assert.equal(input.preserveSourceCoordinates, true)
    assert.equal(input.fixedSubjectHeight, undefined, 'arm extension must not change the body scale')
  }
  const action = loadPetPackFromDirectory(result.packageDir).manifest.actions.find(a => a.id === 'waving')
  const topOfTorso = []
  for (let i = 0; i < action.frameCount; i++) {
    const { data, info } = await sharp(path.join(result.packageDir, action.sprite))
      .extract({ left: i * action.frameWidth, top: 0, width: action.frameWidth, height: action.frameHeight })
      .ensureAlpha().raw().toBuffer({ resolveWithObject: true })
    const x = Math.floor(action.frameWidth / 2) - 10
    topOfTorso.push(Array.from({ length: info.height }, (_, y) => y).find(y => data[(y * info.width + x) * 4 + 3] > 200))
  }
  assert.notEqual(topOfTorso[0], undefined)
  assert.deepEqual(topOfTorso, Array(3).fill(topOfTorso[0]), 'torso pixels stay fixed while the arm changes pose')
})

test('disappointed head-tilt playback corrects source zoom to idle height', async t => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-failed-camera-zoom-'))
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }))
  const video = path.join(dataDir, 'source.mp4'); fs.writeFileSync(video, 'retained')
  const frames = []
  for (const [index, height] of [120, 144, 132].entries()) {
    const file = path.join(dataDir, `${index}.png`)
    await sharp(Buffer.from(`<svg width="240" height="300"><rect x="90" y="${240 - height}" width="60" height="${height}" fill="#9999ff"/></svg>`)).png().toFile(file)
    frames.push(file)
  }
  let calls = 0
  const result = await buildNativeVideoPet({ dataDir, outputRelativeDir: 'bundle', manifest: { id: 'pet' },
    sources: { idle: { videoPath: video, motionPolicy: 'fixed-anchor-runtime-v1' }, failed: { videoPath: video, motionPolicy: 'fixed-anchor-runtime-v1' } },
    probe: async () => ({ durationMs: 1000 }), decode: async () => ({ framePaths: calls++ ? frames : [frames[0]] }) })
  const pack = loadPetPackFromDirectory(result.packageDir)
  const heights = []
  for (const action of pack.manifest.actions) for (let index = 0; index < action.frameCount; index++) {
    const { data, info } = await sharp(path.join(result.packageDir, action.sprite)).extract({ left: index * action.frameWidth, top: 0, width: action.frameWidth, height: action.frameHeight }).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
    const ys = []
    for (let y = 0; y < info.height; y++) for (let x = 0; x < info.width; x++) if (data[(y * info.width + x) * 4 + 3] >= 128) { ys.push(y); break }
    heights.push(ys.at(-1) - ys[0] + 1)
  }
  assert.ok(Math.max(...heights) - Math.min(...heights) <= 1, `camera zoom must not change playback body height: ${heights}`)
})

test('fixed-anchor jump exports a programmatic trajectory independent of foot or source-root jitter', async t => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-fixed-anchor-jump-'))
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }))
  const frame = path.join(dataDir, 'frame.png'), video = path.join(dataDir, 'source.mp4')
  await sharp({ create: { width: 192, height: 208, channels: 4, background: '#fa99cc' } }).png().toFile(frame)
  fs.writeFileSync(video, 'retained-video')
  const trajectories = []
  for (const [index, roots] of [Array(24).fill(100), Array.from({ length: 24 }, (_, i) => 90 + i % 3)].entries()) {
    const result = await buildNativeVideoPet({ dataDir, outputRelativeDir: `bundle-${index}`, manifest: { id: 'pet' },
    sources: { idle: { videoPath: video }, jumping: { videoPath: video } },
      probe: async () => ({ durationMs: 6000 }), decode: async () => ({ framePaths: roots.map(() => frame) }),
      processFrames: async () => ({ normalizedFrames: roots.map(() => ({ path: frame })), frameMetrics: roots.map(y => ({ root: { y } })) }),
      cleanup: () => {} })
    const jumping = loadPetPackFromDirectory(result.packageDir).manifest.actions.find(a => a.id === 'jumping')
    trajectories.push(jumping.motion.trajectory)
    assert.equal(jumping.motion.trajectory[0], 0)
    assert.equal(jumping.motion.trajectory.at(-1), 0)
    assert.equal(Math.max(...jumping.motion.trajectory), 1)
    assert.equal(jumping.motion.trajectory[1], 0, 'neutral opening stays grounded')
    assert.equal(result.sourceVideos.find(row => row.actionId === 'jumping').motionPolicy, 'fixed-anchor-runtime-v1')
  }
  assert.deepEqual(trajectories[0], trajectories[1], 'source-root measurements must not define fixed-anchor jump travel')
})

test('native video export preserves video frame count and duration beyond the Codex ceiling', async t => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-native-video-test-'))
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }))
  const frame = path.join(dataDir, 'frame.png')
  await sharp({ create: { width: 192, height: 208, channels: 4, background: '#fa99cc' } }).png().toFile(frame)
  const video = path.join(dataDir, 'video.mp4'); fs.writeFileSync(video, 'retained-video-fixture')
  const result = await buildNativeVideoPet({ dataDir, outputRelativeDir: 'bundle', manifest: { id: 'pet', displayName: 'Pet' },
    sources: { idle: { videoPath: video }, 'running-right': { videoPath: video }, jumping: { videoPath: video } },
    probe: async () => ({ durationMs: 2000, sourceFrameCount: 60 }),
    decode: async options => { assert.equal(options.maxFrames, 48); return { framePaths: Array(48).fill(frame), frameCount: 48 } },
    processFrames: async () => ({ normalizedFrames: Array.from({ length: 48 }, () => ({ path: frame })), frameMetrics: Array.from({ length: 48 }, (_, i) => ({ root: { y: 100 - 30 * Math.sin(i * Math.PI / 47) } })) }),
    cleanup: () => {}
  })
  const pack = loadPetPackFromDirectory(result.packageDir)
  assert.equal(pack.source.type, 'directory')
  for (const action of pack.manifest.actions) {
    assert.equal(action.frameCount, 48)
    assert.equal(action.frameDurations.reduce((a, b) => a + b, 0), 2000)
    assert.equal(action.atlas.rows, 6)
  }
  assert.equal(pack.manifest.actions.find(a => a.id === 'jumping').motion.type, 'jump')
  assert.equal(pack.manifest.actions.find(a => a.id === 'running-left').motion.direction, -1)
  assert.ok(fs.existsSync(result.bundlePath))
})

test('looping idle closes on its first pose while retaining the generated intermediate frames', async t => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-idle-loop-'))
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }))
  const video = path.join(dataDir, 'source.mp4'); fs.writeFileSync(video, 'retained-video')
  const first = path.join(dataDir, 'first.png'), middle = path.join(dataDir, 'middle.png'), last = path.join(dataDir, 'last.png')
  for (const [file, color] of [[first, '#fa99cc'], [middle, '#aa66ff'], [last, '#66ccaa']]) {
    await sharp({ create: { width: 192, height: 208, channels: 4, background: '#00000000' } })
      .composite([{ input: await sharp({ create: { width: 80, height: 150, channels: 4, background: color } }).png().toBuffer(), left: 56, top: 41 }])
      .png().toFile(file)
  }
  const result = await buildNativeVideoPet({ dataDir, outputRelativeDir: 'bundle', manifest: { id: 'pet', displayName: 'Pet' },
    sources: { idle: { videoPath: video } }, probe: async () => ({ durationMs: 1000 }),
    decode: async () => ({ framePaths: [first, middle, last, middle, last, middle] }),
    processFrames: async () => ({ canvas: { width: 192, height: 208 },
      normalizedFrames: [first, middle, last, middle, last, middle].map(file => ({ path: file })), frameMetrics: [] }), cleanup: () => {} })
  const action = loadPetPackFromDirectory(result.packageDir).manifest.actions.find(entry => entry.id === 'idle')
  const frame = index => sharp(path.join(result.packageDir, action.sprite)).extract({ left: index * action.frameWidth, top: 0,
    width: action.frameWidth, height: action.frameHeight }).png().toBuffer()
  assert.deepEqual(await frame(0), await frame(action.frameCount - 1))
  assert.equal(result.sourceVideos.find(source => source.actionId === 'idle').boundaryPolicy, 'first-pose-loop-closure-v1')
})

test('a retained mirrored run reuses the matted right-facing frames with alpha', async t => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-native-mirror-'))
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }))
  const video = path.join(dataDir, 'source.mp4'); fs.writeFileSync(video, 'video')
  const frame = path.join(dataDir, 'matted.png')
  await sharp({ create: { width: 192, height: 208, channels: 4, background: '#00000000' } })
    .composite([{ input: Buffer.from('<svg width="192" height="208"><rect x="20" y="20" width="20" height="80" fill="red"/></svg>') }]).png().toFile(frame)
  let decodes = 0
  const source = { videoPath: video }
  const result = await buildNativeVideoPet({ dataDir, outputRelativeDir: 'bundle', manifest: { id: 'pet', displayName: 'Pet' },
    sources: { idle: source, 'running-right': source, 'running-left': { ...source, mirror: true } },
    probe: async () => ({ durationMs: 1000 }),
    decode: async () => { decodes++; return { framePaths: [frame] } },
    processFrames: async () => ({ normalizedFrames: [{ path: frame }], frameMetrics: [] }), cleanup: () => {}
  })
  assert.equal(decodes, 2, 'mirror must not re-decode the original green-screen video')
  const { data, info } = await sharp(path.join(result.packageDir, 'running-left.webp')).raw().toBuffer({ resolveWithObject: true })
  assert.equal(data[3], 0, 'mirrored atlas background stays transparent')
  assert.equal(data[(30 * info.width + 160) * 4 + 3], 255, 'body is mirrored inside its runtime frame')
  assert.ok(result.sourceVideos.some(source => source.actionId === 'running-left' && source.mirror === true))
})

test('native jumps keep the idle body height through source zoom and wider airborne poses', async t => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-native-jump-size-'))
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }))
  const video = path.join(dataDir, 'source.mp4'); fs.writeFileSync(video, 'retained')
  const frames = []
  for (const [index, [width, height, bottom]] of [[80, 130, 220], [40, 65, 220], [80, 130, 160], [130, 65, 220]].entries()) {
    const file = path.join(dataDir, `${index}.png`)
    await sharp({ create: { width: 200, height: 240, channels: 4, background: '#12ff4d' } })
      .composite([{ input: await sharp({ create: { width, height, channels: 4, background: '#fa99cc' } }).png().toBuffer(), left: Math.floor((200 - width) / 2), top: bottom - height }])
      .png().toFile(file)
    frames.push(file)
  }
  let decodeIndex = 0
  const result = await buildNativeVideoPet({ dataDir, outputRelativeDir: 'bundle', manifest: { id: 'pet', displayName: 'Pet' },
    sources: { idle: { videoPath: video }, jumping: { videoPath: video } }, probe: async () => ({ durationMs: 1000 }),
    decode: async () => ({ framePaths: decodeIndex++ === 0 ? [frames[0]] : frames.slice(1) })
  })
  const manifest = JSON.parse(fs.readFileSync(path.join(result.packageDir, 'pet.json'), 'utf8'))
  const boundsOf = async action => {
    const heights = [], widths = []
    for (let i = 0; i < action.frameCount; i++) {
      const { data, info } = await sharp(path.join(result.packageDir, action.sprite))
        .extract({ left: i % action.atlas.columns * action.frameWidth, top: Math.floor(i / action.atlas.columns) * action.frameHeight, width: action.frameWidth, height: action.frameHeight })
        .ensureAlpha().raw().toBuffer({ resolveWithObject: true })
      let left = info.width, right = -1, top = info.height, bottom = -1
      for (let y = 0; y < info.height; y++) for (let x = 0; x < info.width; x++) if (data[(y * info.width + x) * 4 + 3] >= 128) {
        left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y)
      }
      heights.push(bottom - top + 1); widths.push(right - left + 1)
    }
    return { heights, widths }
  }
  const idle = await boundsOf(manifest.actions.find(a => a.id === 'idle'))
  const jumpAction = manifest.actions.find(a => a.id === 'jumping'), jump = await boundsOf(jumpAction)
  assert.ok(jump.heights.every(height => Math.abs(height - idle.heights[0]) <= 1), `jump sizes ${jump.heights} must match idle ${idle.heights[0]}`)
  assert.ok(Math.abs(jump.widths[0] - jump.widths[1]) <= 1, 'source zoom must not change body width')
  assert.ok(jump.widths[2] > jump.widths[0] * 3, 'wider articulated pose stays proportional and uncropped')
  assert.ok(jumpAction.frameWidth > 260, 'wide poses get canvas space instead of shrinking the subject')
  assert.deepEqual(jumpAction.motion.trajectory, [0, 1, 0], 'source trajectory still drives actual window movement')
})

test('legacy checkpoint source resolution uses retained recommendations without pet-specific ids', t => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-native-sources-'))
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }))
  const runDir = path.join(dataDir, 'runs', 'example')
  const candidates = path.join(runDir, 'candidates', 'action-idle', 'recommended-video')
  fs.mkdirSync(candidates, { recursive: true })
  const raw = path.join(runDir, 'source.mp4'); fs.writeFileSync(raw, 'retained')
  fs.writeFileSync(path.join(candidates, 'candidate.json'), JSON.stringify({ candidate: {
    candidateId: 'recommended-video', recommended: true,
    artifacts: [{ role: 'raw-video', relativePath: 'runs/example/source.mp4', sha256: crypto.createHash('sha256').update('retained').digest('hex') }]
  } }))
  const run = { qualityFirst: { actionResults: { idle: { ok: true, selectedCandidateId: 'checkpoint-idle' }, waiting: { ok: false, disposition: 'omitted' } } } }
  fs.writeFileSync(path.join(runDir, 'run.json'), JSON.stringify(run))
  assert.equal(resolveRetainedVideoSources({ dataDir, runId: 'example' }).idle.candidateId, 'recommended-video')
  run.qualityFirst.actionResults.idle.selectedCandidateId = 'missing-explicit-selection'
  fs.writeFileSync(path.join(runDir, 'run.json'), JSON.stringify(run))
  assert.equal(resolveRetainedVideoSources({ dataDir, runId: 'example' }), null, 'missing explicit selections must never silently change the chosen video')
})

test('retained actions without matte references reuse the same pet idle reference and its verified bytes', t => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-native-matte-reference-'))
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }))
  const runDir = path.join(dataDir, 'runs', 'example'); fs.mkdirSync(runDir, { recursive: true })
  const reference = path.join(runDir, 'reference.png'); fs.writeFileSync(reference, 'reference')
  const referenceHash = crypto.createHash('sha256').update('reference').digest('hex')
  const actionResults = {}
  for (const id of ['running', 'idle']) {
    const video = path.join(runDir, `${id}.mp4`); fs.writeFileSync(video, id)
    const dir = path.join(runDir, 'candidates', `action-${id}`, id); fs.mkdirSync(dir, { recursive: true })
    const artifacts = [{ role: 'raw-video', relativePath: `runs/example/${id}.mp4`, sha256: crypto.createHash('sha256').update(id).digest('hex') }]
    if (id === 'idle') artifacts.push({ role: 'matte-reference', relativePath: 'runs/example/reference.png', sha256: referenceHash })
    fs.writeFileSync(path.join(dir, 'candidate.json'), JSON.stringify({ candidate: { candidateId: id, artifacts } }))
    actionResults[id] = { ok: true, selectedCandidateId: id }
  }
  fs.writeFileSync(path.join(runDir, 'run.json'), JSON.stringify({ qualityFirst: { actionResults } }))
  const sources = resolveRetainedVideoSources({ dataDir, runId: 'example' })
  assert.equal(sources.running.referencePath, reference)
  fs.appendFileSync(reference, 'changed')
  assert.throws(() => resolveRetainedVideoSources({ dataDir, runId: 'example' }), /reference bytes changed/)
})

test('inherited matte cleanup resolves only the canonical identity bound to the retained video', t => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-bound-canonical-'))
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }))
  const runDir = path.join(dataDir, 'runs/example'), candidateDir = path.join(runDir, 'candidates/action-idle/idle')
  fs.mkdirSync(candidateDir, { recursive: true })
  const write = (name, bytes) => {
    fs.writeFileSync(path.join(runDir, name), bytes)
    return { relativePath: `runs/example/${name}`, sha256: crypto.createHash('sha256').update(bytes).digest('hex') }
  }
  const identity = write('identity.png', 'independent identity')
  const raw = write('idle.mp4', 'retained video')
  const execution = write('execution.json', JSON.stringify({ canonicalReference: { sha256: identity.sha256 }, processing: { backgroundColor: '#ff244d' } }))
  fs.writeFileSync(path.join(candidateDir, 'candidate.json'), JSON.stringify({ candidate: { candidateId: 'idle', artifacts: [
    { role: 'raw-video', ...raw }, { role: 'video-execution-manifest', ...execution }
  ] } }))
  const run = { qualityFirst: { acceptedCanonical: identity, actionResults: { idle: { ok: true, selectedCandidateId: 'idle' } } } }
  fs.writeFileSync(path.join(runDir, 'run.json'), JSON.stringify(run))
  assert.equal(resolveRetainedVideoSources({ dataDir, runId: 'example' }).idle.identityReferencePath, path.join(runDir, 'identity.png'))
  run.qualityFirst.acceptedCanonical = { ...identity, sha256: 'f'.repeat(64) }
  fs.writeFileSync(path.join(runDir, 'run.json'), JSON.stringify(run))
  assert.equal(resolveRetainedVideoSources({ dataDir, runId: 'example' }).idle.identityReferencePath, undefined, 'unrelated replacement identity must not key an old video')
  run.qualityFirst.acceptedCanonical = identity
  fs.writeFileSync(path.join(runDir, 'run.json'), JSON.stringify(run))
  fs.writeFileSync(path.join(runDir, 'identity.png'), 'changed bytes')
  assert.throws(() => resolveRetainedVideoSources({ dataDir, runId: 'example' }), /canonical reference bytes changed/)
})

for (const actionId of ['jumping', 'waving', 'failed', 'running', 'running-right']) test(`${actionId} boundaries return to the idle anchor with short alpha-correct blends`, async t => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-native-jump-boundaries-'))
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }))
  const video = path.join(dataDir, 'video.mp4'); fs.writeFileSync(video, 'retained-video')
  const idleFrame = path.join(dataDir, 'idle.png'), jumpFrame = path.join(dataDir, 'jump.png')
  const canvas = { width: 300, height: 208 }, idleCanvas = { width: 192, height: 208 }
  for (const [file, color] of [[idleFrame, '#ff0000'], [jumpFrame, '#0000ff']]) {
    const frameCanvas = file === idleFrame ? idleCanvas : canvas
    await sharp({ create: { ...frameCanvas, channels: 4, background: '#00000000' } })
      .composite([{ input: await sharp({ create: { width: 80, height: 150, channels: 4, background: color } }).png().toBuffer(), left: (frameCanvas.width - 80) / 2, top: 41 }])
      .png().toFile(file)
  }
  if (actionId === 'running-right') {
    const bytes = await sharp(idleFrame).composite([{ input: await sharp({ create: { width: 9, height: 9, channels: 4, background: '#00ff00' } }).png().toBuffer(), left: 65, top: 60 }]).png().toBuffer()
    fs.writeFileSync(idleFrame, bytes)
  }
  let processing = 0
  const trajectory = [0, ...Array(18).fill(0.5), 0]
  const result = await buildNativeVideoPet({ dataDir, outputRelativeDir: 'bundle', manifest: { id: 'pet', displayName: 'Pet' },
    sources: { [actionId]: { videoPath: video }, idle: { videoPath: video } }, probe: async () => ({ durationMs: 1000 }),
    decode: async () => ({ framePaths: Array(20).fill(jumpFrame) }),
    processFrames: async () => {
      const isIdle = processing++ === 0
      return { canvas: isIdle ? idleCanvas : canvas, normalizedFrames: Array(20).fill({ path: isIdle ? idleFrame : jumpFrame }),
        frameMetrics: trajectory.map(y => ({ root: { y: 200 - y * 100 } })) }
    }, cleanup: () => {}
  })
  const m = JSON.parse(fs.readFileSync(path.join(result.packageDir, 'pet.json'), 'utf8')), jump = m.actions.find(a => a.id === actionId)
  const pixels = async (i, action = jump) => sharp(path.join(result.packageDir, action.sprite))
    .extract({ left: i % action.atlas.columns * action.frameWidth, top: Math.floor(i / action.atlas.columns) * action.frameHeight, width: action.frameWidth, height: action.frameHeight })
    .ensureAlpha().raw().toBuffer()
  const anchor = await sharp(idleFrame).extend({ left: 54, right: 54, top: 0, bottom: 0, background: '#00000000' }).ensureAlpha().raw().toBuffer()
  const source = await sharp(jumpFrame).ensureAlpha().raw().toBuffer()
  assert.deepEqual(await pixels(0), anchor, 'takeoff must start with the actual idle pose')
  assert.deepEqual(await pixels(19), anchor, 'landing must end on the same idle pose')
  assert.deepEqual(await pixels(10), source, 'the actual airborne performance remains unchanged')
  const blended = await pixels(1), offset = (80 * canvas.width + 150) * 4
  assert.ok(blended[offset] > 0 && blended[offset + 2] > 0, 'boundary must blend rather than hard-cut')
  assert.equal(blended[offset + 3], 255, 'overlapping opaque body pixels must not fade through to the desktop')
  assert.equal(blended[3], 0, 'transparent canvas must remain transparent')
  if (actionId === 'jumping') {
    assert.ok(jump.motion.trajectory[1] < 1 && jump.motion.trajectory[18] < 1, 'residual boundary displacement must ease to ground')
    assert.equal(jump.motion.trajectory[10], 1, 'airborne motion stays unchanged')
  }
  assert.equal(jump.frameCount, 20)
  assert.equal(jump.frameDurations.reduce((a, b) => a + b, 0), 1000)
  if (actionId === 'running-right') {
    const left = m.actions.find(a => a.id === 'running-left')
    assert.deepEqual(await pixels(0, left), anchor, 'left entry must not mirror asymmetric idle markings')
    assert.deepEqual(await pixels(19, left), anchor, 'left exit returns to the original default identity')
  }
})

test('native export carries a retained blue matte instead of assuming every video is green', async t => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-native-blue-matte-'))
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }))
  const runDir = path.join(dataDir, 'runs/example'), dir = path.join(runDir, 'candidates/action-idle/video')
  fs.mkdirSync(dir, { recursive: true })
  const videoPath = path.join(runDir, 'source.mp4'); fs.writeFileSync(videoPath, 'retained')
  const hash = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
  const execution = path.join(dir, 'execution.json')
  const raw = { relativePath: 'runs/example/source.mp4', sha256: hash(videoPath) }
  fs.writeFileSync(execution, JSON.stringify({ rawVideo: raw, processing: {
    backgroundColor: '#244dff', motionPolicy: 'fixed-anchor-runtime-v1'
  } }))
  const recordPath = path.join(dir, 'candidate.json')
  const candidate = { candidateId: 'video', artifacts: [{ role: 'raw-video', ...raw },
    { role: 'video-execution-manifest', relativePath: 'runs/example/candidates/action-idle/video/execution.json', sha256: hash(execution) }] }
  fs.writeFileSync(recordPath, JSON.stringify({ candidate }))
  fs.writeFileSync(path.join(runDir, 'run.json'), JSON.stringify({ qualityFirst: { actionResults: { idle: { ok: true, selectedCandidateId: 'video' } } } }))
  const sources = resolveRetainedVideoSources({ dataDir, runId: 'example' })
  assert.equal(sources.idle.backgroundColor, '#244dff')
  assert.equal(sources.idle.motionPolicy, 'fixed-anchor-runtime-v1')
  const frame = path.join(dataDir, 'frame.png')
  await sharp(Buffer.from('<svg width="192" height="208"><rect width="192" height="208" fill="#244dff"/><rect x="30" y="30" width="130" height="160" fill="#18cd3a"/></svg>')).png().toFile(frame)
  let received
  const result = await buildNativeVideoPet({ dataDir, outputRelativeDir: 'bundle', manifest: { id: 'pet', displayName: 'Pet' }, sources,
    probe: async () => ({ durationMs: 1000 }), decode: async () => ({ framePaths: [frame] }),
    processFrames: async options => { received = options; return require('../../examples/plugins/creator-studio/lib/video-matte-pipeline').processFrameSequence(options) }, cleanup: () => {} })
  assert.equal(received.backgroundColor, '#244dff')
  assert.equal(received.preserveSourceCoordinates, true, 'the retained execution policy must reach native frame processing')
  assert.equal(result.sourceVideos[0].backgroundColor, '#244dff')
  const { data, info } = await sharp(path.join(result.packageDir, 'idle.webp')).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  const center = (104 * info.width + 96) * 4
  assert.deepEqual([...data.subarray(center, center + 4)], [24, 205, 58, 255], 'green reaches the exported atlas with its original color and alpha')
  assert.deepEqual([...data.subarray(0, 4)], [0, 0, 0, 0], 'the blue backdrop is removed')
  fs.appendFileSync(execution, ' ')
  assert.throws(() => resolveRetainedVideoSources({ dataDir, runId: 'example' }), /matte execution.*changed/)
})
