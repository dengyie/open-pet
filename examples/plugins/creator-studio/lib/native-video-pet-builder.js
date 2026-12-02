const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const { execFile } = require('node:child_process')
const { promisify } = require('node:util')
const sharp = require('./sharp-compat')
const { extractVideoFrames } = require('./video-decoder')
const { processFrameSequence } = require('./video-matte-pipeline')
const { VIDEO_MOTION_POLICY, createRuntimeJumpTrajectory } = require('./video-motion-contract')
const { isPathInsideRoot, resolveMediaBinary, rmWithWindowsRetrySync } = require('./fs-utils')
const { writeZipFromDirectorySync } = require('./zip-writer')
const resolveAppModule = relativePath => {
  const candidates = [
    path.resolve(__dirname, '../../../../', relativePath),
    process.env.OPENPET_APP_ROOT ? path.resolve(process.env.OPENPET_APP_ROOT, relativePath) : '',
    process.env.OPENPET_APP_ROOT && process.env.OPENPET_APP_ROOT.includes('app.asar')
      ? path.resolve(process.env.OPENPET_APP_ROOT.replace('app.asar', 'app.asar.unpacked'), relativePath)
      : ''
  ].filter(Boolean)
  const modulePath = candidates.find(file => fs.existsSync(file))
  if (!modulePath) throw new Error('OpenPet shared pet-pack module is unavailable')
  return require(modulePath)
}
const writeZipFromDirectory = async (sourceDir, outputPath) => {
  try {
    const mod = resolveAppModule('apps/desktop/src/services/zip-archive-utils.js')
    return await mod.writeZipFromDirectory(sourceDir, outputPath)
  } catch (_) {
    writeZipFromDirectorySync(sourceDir, outputPath)
  }
}
const { normalizePetPackManifest } = resolveAppModule('apps/desktop/src/pet/pet-pack/schema.js')

const hash = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
const safeId = value => /^[a-zA-Z0-9][a-zA-Z0-9_-]*$/.test(value || '')
const inside = (root, relative) => {
  const target = path.resolve(root, String(relative || ''))
  if (!isPathInsideRoot(root, target)) throw new Error('Native video path must remain inside its data directory')
  let ancestor = target
  while (!fs.existsSync(ancestor)) ancestor = path.dirname(ancestor)
  const realRoot = fs.realpathSync(root), realAncestor = fs.realpathSync(ancestor)
  if (!isPathInsideRoot(realRoot, realAncestor, { allowEqual: true })) throw new Error('Native video path escaped through a symbolic link')
  return target
}
const probeVideo = async videoPath => {
  const ffprobeBin = resolveMediaBinary('ffprobe', 'OPENPET_FFPROBE_PATH')
  const { stdout } = await promisify(execFile)(ffprobeBin, ['-v', 'error', '-show_entries', 'format=duration', '-of', 'json', videoPath], { windowsHide: true, timeout: 15000 })
  const durationMs = Math.round(Number(JSON.parse(stdout).format?.duration) * 1000)
  if (!Number.isFinite(durationMs) || durationMs <= 0 || durationMs > 60000) throw new Error('Retained video duration is invalid')
  return { durationMs }
}
const cleanupOwnedWorkingDirectory = (target, packageRoot) => {
  const real = fs.realpathSync(target), parent = fs.realpathSync(packageRoot)
  if (path.dirname(real) !== parent || !path.basename(real).startsWith('.working-')) throw new Error('Refusing uncertain video working-directory cleanup')
  console.error('Removing regenerable video working directory:', real, '(source video and final atlas retained)')
  rmWithWindowsRetrySync(real, { recursive: true, force: false })
  if (fs.existsSync(real)) throw new Error('Video working-directory cleanup failed')
}
const makeDurations = (count, totalMs) => Array.from({ length: count }, (_, i) => Math.round((i + 1) * totalMs / count) - Math.round(i * totalMs / count))

const anchorActionBoundaries = async ({ frames, durations, canvas, idleAnchor, outputDir }) => {
  // Very short clips cannot carry separate entry, performance and exit phases.
  if (!idleAnchor || frames.length < 5) return null
  const totalMs = durations.reduce((sum, duration) => sum + duration, 0)
  const transitionMs = Math.min(180, totalMs / 4)
  const idle = await sharp(idleAnchor).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  const anchor = await sharp({ create: { ...canvas, channels: 4, background: '#00000000' } })
    .composite([{ input: idleAnchor, left: Math.floor((canvas.width - idle.info.width) / 2), top: canvas.height - idle.info.height }])
    .ensureAlpha().raw().toBuffer()
  fs.mkdirSync(outputDir, { recursive: true })
  const prepared = frames.slice(), weights = []
  let elapsed = 0
  for (let i = 0; i < frames.length; i++) {
    const progress = Math.max(0, Math.min(1, elapsed / transitionMs, (totalMs - elapsed - durations[i]) / transitionMs))
    const weight = progress * progress * (3 - 2 * progress)
    weights.push(weight)
    elapsed += durations[i]
    if (weight === 1) continue
    const source = await sharp(frames[i].path || frames[i]).ensureAlpha().raw().toBuffer()
    const pixels = Buffer.alloc(anchor.length)
    for (let offset = 0; offset < pixels.length; offset += 4) {
      const a = source[offset + 3] / 255 * weight, b = anchor[offset + 3] / 255 * (1 - weight), alpha = a + b
      if (alpha > 0) for (let channel = 0; channel < 3; channel++) pixels[offset + channel] = Math.round((source[offset + channel] * a + anchor[offset + channel] * b) / alpha)
      pixels[offset + 3] = Math.round(alpha * 255)
    }
    const file = path.join(outputDir, `${String(i + 1).padStart(4, '0')}.png`)
    await sharp(pixels, { raw: { ...canvas, channels: 4 } }).png().toFile(file)
    prepared[i] = { path: file }
  }
  return { frames: prepared, weights, transitionMs }
}

// Resolve retained decisions and bytes only. Video appearance is not evaluated.
const resolveRetainedVideoSources = ({ dataDir, runId, candidateSelections = {} }) => {
  if (!safeId(runId)) throw new Error('Native video run id is invalid')
  const run = JSON.parse(fs.readFileSync(inside(dataDir, `runs/${runId}/run.json`), 'utf8'))
  const actions = run.qualityFirst?.actionResults
  if (!actions) return null
  const sources = {}
  for (const [id, result] of Object.entries(actions)) {
    if (id === 'running-left' && String(result.selectedCandidateId || '').endsWith('-mirror')) continue
    if (result.ok !== true && result.disposition !== 'accepted') continue
    if (!safeId(id)) throw new Error('Native video action id is invalid')
    const folder = inside(dataDir, `runs/${runId}/candidates/action-${id}`)
    if (!fs.existsSync(folder)) return null
    const records = fs.readdirSync(folder).sort().map(name => path.join(folder, name, 'candidate.json')).filter(file => fs.existsSync(file))
      .map(file => JSON.parse(fs.readFileSync(file, 'utf8')).candidate)
    const selectedCandidateId = candidateSelections[id] || result.selectedCandidateId
    const candidate = records.find(c => c.candidateId === selectedCandidateId)
      || (selectedCandidateId === `checkpoint-${id}` ? records.find(c => c.recommended === true) : null)
    const raw = candidate?.artifacts?.find(a => a.role === 'raw-video')
    if (!raw) return null
    if (!String(raw.relativePath).startsWith(`runs/${runId}/`)) throw new Error('Retained video must be owned by this run')
    const videoPath = inside(dataDir, raw.relativePath)
    const realRoot = fs.realpathSync(dataDir), real = fs.realpathSync(videoPath)
    if (!real.startsWith(realRoot + path.sep) || hash(videoPath) !== raw.sha256) throw new Error(`Retained ${id} video bytes do not match source evidence`)
    const reference = candidate.artifacts.find(a => a.role === 'matte-reference')
    if (reference && !String(reference.relativePath).startsWith(`runs/${runId}/`)) throw new Error('Retained matte reference must be owned by this run')
    const referencePath = reference ? inside(dataDir, reference.relativePath) : null
    if (referencePath && !fs.realpathSync(referencePath).startsWith(realRoot + path.sep)) throw new Error('Retained matte reference escaped the data directory')
    if (reference && hash(referencePath) !== reference.sha256) throw new Error('Retained matte reference bytes changed')
    const executionArtifact = candidate.artifacts.find(a => a.role === 'video-execution-manifest')
    let backgroundColor, motionPolicy, identityReferencePath
    if (executionArtifact) {
      if (!String(executionArtifact.relativePath || '').startsWith(`runs/${runId}/`)) throw new Error('Retained video matte execution must be owned by this run')
      const executionPath = inside(dataDir, executionArtifact.relativePath)
      if (!fs.realpathSync(executionPath).startsWith(realRoot + path.sep) || hash(executionPath) !== executionArtifact.sha256) throw new Error('Retained video matte execution bytes changed')
      const execution = JSON.parse(fs.readFileSync(executionPath, 'utf8'))
      const identity = run.qualityFirst?.acceptedCanonical
      if (identity?.relativePath && identity.sha256 && execution.canonicalReference?.sha256 === identity.sha256) {
        if (!String(identity.relativePath).startsWith(`runs/${runId}/`)) throw new Error('Retained canonical reference must be owned by this run')
        identityReferencePath = inside(dataDir, identity.relativePath)
        if (!fs.realpathSync(identityReferencePath).startsWith(realRoot + path.sep) || hash(identityReferencePath) !== identity.sha256) throw new Error('Retained canonical reference bytes changed')
      }
      motionPolicy = execution.processing?.motionPolicy
      backgroundColor = execution.processing?.backgroundColor || (execution.providerTaskSha256 ? '#12ff4d' : undefined)
      if (backgroundColor && !/^#[0-9a-f]{6}$/i.test(backgroundColor)) throw new Error('Retained video matte background is invalid')
      if (execution.rawVideo && (execution.rawVideo.sha256 !== raw.sha256 || execution.rawVideo.relativePath !== raw.relativePath)) throw new Error('Retained video matte execution source changed')
    }
    sources[id] = { videoPath, sha256: raw.sha256, referencePath, candidateId: candidate.candidateId,
      ...(identityReferencePath ? { identityReferencePath } : {}),
      ...(motionPolicy ? { motionPolicy } : {}),
      ...(backgroundColor ? { backgroundColor } : {}) }
  }
  const left = actions['running-left']
  const right = sources['running-right']
  if (right && (left?.ok === true || left?.disposition === 'accepted')) {
    const leftId = String(left.selectedCandidateId || '').replace(/-mirror$/, '')
    if (leftId === right.candidateId) sources['running-left'] = { ...right, mirror: true }
  }
  // Older action candidates did not retain a per-action matte reference.
  // Their verified idle reference belongs to the same run and pet identity.
  if (sources.idle?.referencePath) for (const source of Object.values(sources)) source.referencePath ||= sources.idle.referencePath
  return sources.idle ? sources : null
}

const buildNativeVideoPet = async ({ dataDir, outputRelativeDir, manifest, sources, probe = probeVideo,
  decode = extractVideoFrames, processFrames = processFrameSequence, cleanup = cleanupOwnedWorkingDirectory, onProgress = message => console.error(message), signal } = {}) => {
  if (!safeId(manifest?.id) || !sources?.idle) throw new Error('Native video pet requires a valid id and retained idle video')
  const packageRoot = inside(dataDir, outputRelativeDir)
  if (fs.existsSync(packageRoot)) throw new Error('Native video package output already exists')
  fs.mkdirSync(packageRoot, { recursive: true })
  const packageDir = path.join(packageRoot, 'package'); fs.mkdirSync(packageDir)
  const actions = [], evidence = []
  let standingHeight = 208 * 0.78
  let idleAnchor
  const addAtlas = async ({ id, frames, durations, motion, mirror = false, canvas = { width: 192, height: 208 } }) => {
    const original = manifest.actions?.find(action => action.id === id)
    const columns = Math.min(8, frames.length), rows = Math.ceil(frames.length / columns)
    const frameWidth = canvas.width, frameHeight = canvas.height, sprite = `${id}.webp`
    const composites = []
    for (let i = 0; i < frames.length; i++) {
      let image = sharp(frames[i].path || frames[i])
      if (mirror) image = image.flop()
      composites.push({ input: await image.png().toBuffer(), left: i % columns * frameWidth, top: Math.floor(i / columns) * frameHeight })
    }
    await sharp({ create: { width: columns * frameWidth, height: rows * frameHeight, channels: 4, background: '#00000000' } })
      .composite(composites).webp({ lossless: true }).toFile(path.join(packageDir, sprite))
    actions.push({ id, label: original?.label || (id === 'running' ? 'Working' : id), ...(original?.kind ? { kind: original.kind } : {}),
      loop: !['jumping', 'waving', 'failed'].includes(id), sprite, frameCount: frames.length, frameWidth, frameHeight,
      frameMs: durations[0], frameDurations: durations, frameColumn: 0, frameRow: 0,
      atlas: { columns, rows, width: columns * frameWidth, height: rows * frameHeight }, ...(motion ? { motion } : {}) })
  }
  // Idle establishes the displayed body height regardless of source key order.
  for (const [id, source] of Object.entries(sources).sort(([a], [b]) => a === 'idle' ? -1 : b === 'idle' ? 1 : 0)) {
    if (!safeId(id)) throw new Error('Native video action id is invalid')
    const derivedLeft = sources['running-left']?.mirror === true && sources['running-right'] &&
      sources['running-left'].videoPath === sources['running-right'].videoPath
    if (id === 'running-left' && derivedLeft) continue
    if (signal?.aborted) throw signal.reason || new Error('Native video export cancelled')
    if (source.sha256 && hash(source.videoPath) !== source.sha256) throw new Error(`Retained ${id} video bytes changed`)
    const working = fs.mkdtempSync(path.join(packageRoot, `.working-${id}-`))
    onProgress(`Building video-native action: ${id}`)
    try {
      // The failed action is a small head tilt, with no body articulation that
      // needs silhouette-height changes. Correct residual source camera zoom
      // here; waving and tucked jump poses still retain their articulation.
      const fixedAnchor = source.motionPolicy === VIDEO_MOTION_POLICY && id !== 'failed'
      const { durationMs } = await probe(source.videoPath)
      const maxFrames = Math.min(120, Math.max(1, Math.ceil(durationMs * 24 / 1000)))
      const decoded = await decode({ videoPath: source.videoPath, dataDir, outputDir: path.relative(dataDir, path.join(working, 'decoded')), fps: 24,
        maxFrames, minFrames: 1, maxDimension: 384, loop: !['jumping', 'waving', 'failed'].includes(id), signal })
      const processed = await processFrames({ framePaths: decoded.framePaths, outputDir: path.join(working, 'processed'), canvasWidth: 192, canvasHeight: 208,
          fps: 24, backgroundColor: source.backgroundColor || '#12ff4d', inheritedBackgroundColor: sources.idle.backgroundColor,
          inheritedReferenceInput: source.identityReferencePath,
          referenceInput: source.referencePath, padding: 0.08, targetStandingHeightRatio: 0.78,
          selectJumpPhases: false, preserveSourceCoordinates: fixedAnchor,
          ...(id !== 'idle' ? (fixedAnchor ? { referenceSubjectHeight: standingHeight } : { fixedSubjectHeight: standingHeight }) : {}), signal })
      if (id === 'idle' && processed.normalizedFrameMetrics?.length) {
        const heights = processed.normalizedFrameMetrics.map(m => m.bbox.height).sort((a, b) => a - b)
        standingHeight = heights[Math.floor(heights.length / 2)]
      }
      let frames = processed.normalizedFrames
      const sourceFrames = frames
      const durations = makeDurations(frames.length, durationMs)
      let motion, boundary
      if (id === 'idle') {
        idleAnchor = await sharp(frames[0].path || frames[0]).png().toBuffer()
        boundary = await anchorActionBoundaries({ frames, durations, canvas: processed.canvas || { width: 192, height: 208 },
          idleAnchor, outputDir: path.join(working, 'idle-loop-boundaries') })
        if (boundary) frames = boundary.frames
      } else {
        boundary = await anchorActionBoundaries({ frames, durations, canvas: processed.canvas || { width: 192, height: 208 },
          idleAnchor: source.mirror && idleAnchor ? await sharp(idleAnchor).flop().png().toBuffer() : idleAnchor,
          outputDir: path.join(working, 'boundaries') })
        if (boundary) frames = boundary.frames
      }
      if (id === 'running-right') motion = { type: 'run', direction: 1, speed: 180 }
      if (id === 'running-left') motion = { type: 'run', direction: -1, speed: 180 }
      if (id === 'jumping') motion = { type: 'jump', height: 120, trajectory: createRuntimeJumpTrajectory(durations), policy: VIDEO_MOTION_POLICY }
      await addAtlas({ id, frames, durations, motion, mirror: source.mirror === true, canvas: processed.canvas })
      if (id === 'running-right' && (!sources['running-left'] || derivedLeft)) {
        // Mirror the gait while keeping asymmetric idle identity markings in
        // their original orientation at the entry/exit of both directions.
        const leftBoundary = await anchorActionBoundaries({ frames: sourceFrames, durations,
          canvas: processed.canvas || { width: 192, height: 208 }, idleAnchor: idleAnchor ? await sharp(idleAnchor).flop().png().toBuffer() : null,
          outputDir: path.join(working, 'left-boundaries') })
        await addAtlas({ id: 'running-left', frames: leftBoundary?.frames || sourceFrames, durations, mirror: true, motion: { type: 'run', direction: -1, speed: 180 }, canvas: processed.canvas })
        evidence.push({ actionId: 'running-left', candidateId: `${source.candidateId || ''}-mirror`, videoSha256: hash(source.videoPath),
          durationMs, frameCount: frames.length, mirror: true, policy: 'video-direct-use-v1', qualityEvaluated: false, motionPolicy: VIDEO_MOTION_POLICY })
      }
      evidence.push({ actionId: id, candidateId: source.candidateId || '', videoSha256: hash(source.videoPath), durationMs, frameCount: frames.length,
        ...(source.backgroundColor ? { backgroundColor: source.backgroundColor } : {}),
        ...(sources.idle.backgroundColor && sources.idle.backgroundColor !== source.backgroundColor ? { inheritedBackgroundColor: sources.idle.backgroundColor } : {}),
        policy: 'video-direct-use-v1', qualityEvaluated: false,
        motionPolicy: VIDEO_MOTION_POLICY,
        ...(id === 'idle' ? (boundary ? { boundaryPolicy: 'first-pose-loop-closure-v1', boundaryTransitionMs: boundary.transitionMs } : {}) : {
          bodyScalePolicy: fixedAnchor ? 'shared-source-transform-v1' : 'fixed-height-v1', standingHeight,
          ...(boundary ? { boundaryPolicy: 'idle-anchor-blend-v1', boundaryTransitionMs: boundary.transitionMs } : {}) }) })
    } finally { cleanup(working, packageRoot) }
  }
  const native = normalizePetPackManifest({ ...manifest, schemaVersion: 1, actions, defaultAction: 'idle', clickAction: actions.some(a => a.id === 'waving') ? 'waving' : 'idle' })
  fs.writeFileSync(path.join(packageDir, 'pet.json'), JSON.stringify({ ...native, creatorStudio: { ...(manifest.creatorStudio || {}), playbackFormat: 'openpet-video-native-v1', sourceVideos: evidence } }, null, 2) + '\n')
  const bundlePath = path.join(packageRoot, `${manifest.id}.openpet-pet.zip`)
  await writeZipFromDirectory(packageDir, bundlePath)
  const result = { packageDir, bundlePath, sha256: hash(bundlePath), byteSize: fs.statSync(bundlePath).size, actions: native.actions.map(a => ({ id: a.id, frameCount: a.frameCount })), sourceVideos: evidence }
  fs.writeFileSync(path.join(packageRoot, 'export.json'), JSON.stringify(result, null, 2) + '\n')
  return result
}

module.exports = { buildNativeVideoPet, resolveRetainedVideoSources, cleanupOwnedWorkingDirectory }
