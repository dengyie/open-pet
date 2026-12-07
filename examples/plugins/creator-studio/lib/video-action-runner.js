const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const sharp = require('./sharp-compat')

const { callBridge } = require('./bridge-client')
const { attachVideoFailureEvidence, createVideoExecutionEvidence } = require('./video-execution-evidence')
const { MUSE_PROMPT_VERSION, MUSE_VIDEO_SECONDS, compileMuseVideoPrompt } = require('./muse-video-prompt')
const { VIDEO_MOTION_POLICY, VIDEO_GEOMETRY_LOCK, JUMPING_INSTRUCTION, buildPhaseTiming } = require('./video-motion-contract')
const { createActionVideoTask } = require('./action-video-task')
const { createMotionDriver } = require('./motion-driver-registry')
const { createProviderVideoTask } = require('./provider-video-task')
const { processFrameSequence } = require('./video-matte-pipeline')
const { extractVideoFrames } = require('./video-decoder')
const { measureBodyMask } = require('./character-scale-profile')
const { findRetainedTaskVideo } = require('./retained-task-video')
const { cleanupVideoWorkingFrames } = require('./video-working-storage')
const { createChromaReference, describeChromaColor } = require('./chroma-color-policy')

const runnerError = (message, code = 'video_action_runner_invalid') => Object.assign(new Error(message), { code })
// Visual findings about a generated clip are not technical failures. Keep this
// compatibility predicate limited to failures that prevent runtime conversion.
const VIDEO_TECHNICAL_FAILURES = new Set(['video_normalization_overflow'])
const PROVIDER_VIDEO_SIZE = '1280x720'
const PROVIDER_VIDEO_ASPECT_RATIO = '16:9'
const isVideoTechnicalFailure = (failure) => VIDEO_TECHNICAL_FAILURES.has(String(failure || ''))

const resolveJumpFirstFrameHeight = ({ videoHeight, standingHeightRatio, sourceSubjectHeightRatio = standingHeightRatio, model } = {}) => {
  const height = Number(videoHeight)
  const standingRatio = Number(standingHeightRatio)
  const sourceRatio = Number(sourceSubjectHeightRatio)
  if (!Number.isInteger(height) || height < 1 || !Number.isFinite(standingRatio) || standingRatio <= 0 || standingRatio >= 1 ||
    !Number.isFinite(sourceRatio) || sourceRatio <= 0 || sourceRatio > 1) {
    throw runnerError('Jump reference sizing requires a valid canvas and standing-height ratio')
  }
  // Muse's current low-hop contract uses a larger conditioning subject so
  // small-scale identity stays visible while preserving ample headroom.
  // Runtime sprite size is normalized separately after decoding.
  const subjectRatio = model === 'muse-video' ? 0.42 : 0.52
  return Math.round(height * Math.min(1, subjectRatio / sourceRatio))
}

const VIDEO_REPAIR_INSTRUCTIONS = Object.freeze({
  'video_normalization_overflow': 'Keep the reference silhouette width and height stable through takeoff and landing; no hair spreading, squash, stretching or changes in body proportions.',
  'loop-seam-too-large': 'Make the first and final extracted frames match exactly in pose, root position, silhouette, camera framing, and character scale; finish settling before the final frame.',
  'frame-edge-contact': 'Reduce the motion amplitude and keep at least 20 percent empty space above the character and clear space on every other edge in every frame.',
  'detached-effect-contamination': 'Remove every detached particle, trail, floor mark, prop, shadow, duplicate limb, and floating visual effect.',
  'identity-drift': 'Restore the exact referenced identity and body proportions; do not replace the character with a human, creature, costume, or different silhouette.',
  'motion-is-static': 'Keep the root and camera fixed while making the requested moving body part pass through visibly distinct motion phases.',
  'mask-dropout': 'Keep the entire character continuously visible against the requested uniform chroma background in every frame.',
  'root-anchor-missing': 'Keep one complete grounded lower-center body root visible in every frame.',
  'visual-score-crossFrame-below-minimum': 'Use no morphing between frames: keep the same facial anatomy, markings, fur or line pattern, limb shapes, and body proportions throughout the clip.',
  'visual-score-crossAction-below-minimum': 'Keep the exact reference neutral proportions, face, costume, and accessories so this action belongs to the same pet as its other actions.',
  'visual-score-style-below-minimum': 'Preserve the reference rendering style and material throughout; do not add new realism, smoothing, texture, lighting, or a different drawing style.',
  'visual-score-smallScale-below-minimum': 'Keep a crisp silhouette, clean edges, and readable facial features at a 32-pixel preview; avoid motion blur and added fine detail.',
  'visual-score-actionReadability-below-minimum': 'Show visibly distinct but bounded motion phases using only the body parts assigned by the requested action; do not replace the action with a different gesture.',
  'visual-defect-action-unreadable': 'Show visibly distinct but bounded motion phases using only the body parts assigned by the requested action; do not replace the action with a different gesture.',
  'visual-defect-cross-frame-inconsistent': 'Use no morphing between frames: keep the same facial anatomy, markings, fur or line pattern, limb shapes, and body proportions throughout the clip.',
  'visual-defect-style-drift': 'Preserve the reference rendering style and material throughout; do not add new realism, smoothing, texture, lighting, or a different drawing style.',
  'visual-defect-small-scale-unreadable': 'Keep a crisp silhouette, clean edges, and readable facial features at a 32-pixel preview; avoid motion blur and added fine detail.'
})

const safeSegment = (value, fallback) => {
  const normalized = String(value || '').trim().replace(/[^a-zA-Z0-9._-]+/g, '-')
  return normalized || fallback
}

const sha256File = (filePath) => crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex')

const createAnimatedGif = async ({ frames, outputPath, delayMs = 100 }) => {
  const inputs = frames.map((frame) => fs.readFileSync(frame.path))
  await sharp(inputs, { join: { animated: true } })
    .gif({ delay: Array(inputs.length).fill(Math.max(20, Number(delayMs) || 100)), loop: 0, keepDuplicateFrames: true })
    .toFile(outputPath)
}

const createVideoCandidateArtifacts = async ({
  processed,
  outputDir,
  layout,
  expectedFrameCount,
  characterClass = 'grounded-compact-character'
} = {}) => {
  const sourceFrames = Array.isArray(processed?.normalizedFrames) ? processed.normalizedFrames : []
  const frameCount = Number(expectedFrameCount)
  const columns = Number(layout?.columns)
  const rows = Number(layout?.rows)
  if (!Number.isInteger(frameCount) || frameCount < 1 || sourceFrames.length !== frameCount) {
    throw runnerError(`Video Provider returned ${sourceFrames.length} frames; expected ${frameCount}`, 'video_frame_count_mismatch')
  }
  if (!Number.isInteger(columns) || !Number.isInteger(rows) || columns * rows < frameCount) {
    throw runnerError('Video action sprite layout is invalid', 'video_sprite_layout_invalid')
  }
  const normalizedOutputDir = path.resolve(String(outputDir || ''))
  if (!outputDir || normalizedOutputDir === path.parse(normalizedOutputDir).root) throw runnerError('Video candidate output directory is invalid')
  const frameDir = path.join(normalizedOutputDir, 'frames')
  fs.mkdirSync(frameDir, { recursive: true })
  const frames = []
  const frameMetrics = []
  for (let index = 0; index < sourceFrames.length; index += 1) {
    const sourcePath = String(sourceFrames[index]?.path || '')
    if (!sourcePath || !fs.existsSync(sourcePath)) throw runnerError(`Video normalized frame ${index} is missing`, 'video_frame_missing')
    const outputPath = path.join(frameDir, `${String(index + 1).padStart(2, '0')}.png`)
    await sharp(sourcePath).resize({ width: 128, height: 128, fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toFile(outputPath)
    const decoded = await sharp(outputPath).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
    const measured = measureBodyMask({ data: decoded.data, width: decoded.info.width, height: decoded.info.height, characterClass })
    const body = measured.bodyBounds || { minX: 0, minY: 0, maxX: 127, maxY: 127 }
    const edgeTouch = body.minX <= 0 || body.minY <= 0 || body.maxX >= decoded.info.width - 1 || body.maxY >= decoded.info.height - 1
    const anchorY = measured.compactBaselineY
    frameMetrics.push({
      index,
      empty: measured.empty === true,
      edgeTouch,
      pasteClamped: false,
      unmatchedComponentCount: measured.unmatchedComponents.length,
      subjectHeightRatio: measured.subjectHeightRatio,
      subjectWidthRatio: measured.subjectWidthRatio,
      outputSubjectHeightRatio: measured.subjectHeightRatio,
      outputSubjectWidthRatio: measured.subjectWidthRatio,
      anchorY,
      outputAnchorY: anchorY * 128,
      outputAnchorYRatio: anchorY,
      coreThicknessP75Ratio: measured.coreThicknessP75Ratio,
      bodyBounds: body,
      bodyMaskSha256: measured.bodyMaskSha256
    })
    frames.push({ index, path: outputPath, sha256: sha256File(outputPath) })
  }
  const processedSheetPath = path.join(normalizedOutputDir, 'processed-sheet.png')
  await sharp({ create: { width: columns * 128, height: rows * 128, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
    .composite(frames.map((frame) => ({ input: frame.path, left: (frame.index % columns) * 128, top: Math.floor(frame.index / columns) * 128 })))
    .png()
    .toFile(processedSheetPath)
  const rawSheetPath = path.join(normalizedOutputDir, 'raw-sheet.png')
  const rawCellWidth = Math.floor(1024 / columns)
  const rawCellHeight = Math.floor(1024 / rows)
  const rawCellBuffers = await Promise.all(frames.map((frame) => sharp(frame.path)
    .resize({ width: rawCellWidth, height: rawCellHeight, fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png()
    .toBuffer()))
  await sharp({ create: { width: 1024, height: 1024, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
    .composite(rawCellBuffers.map((input, index) => ({ input, left: (index % columns) * rawCellWidth, top: Math.floor(index / columns) * rawCellHeight })))
    .png()
    .toFile(rawSheetPath)
  const contactSheetPath = path.join(normalizedOutputDir, 'contact-sheet.png')
  fs.copyFileSync(processedSheetPath, contactSheetPath)
  const gifPath = path.join(normalizedOutputDir, 'animation.gif')
  await createAnimatedGif({ frames, outputPath: gifPath })
  const sourceAnchors = (processed?.frameMetrics || []).map((frame) => Number(frame.root?.y) / Number(frame.canvas?.height))
  const rawTrajectory = sourceAnchors.length === frameCount && sourceAnchors.every(Number.isFinite)
    ? { minY: Math.min(...sourceAnchors), maxY: Math.max(...sourceAnchors) }
    : null
  const outputAnchors = frameMetrics.map((frame) => frame.outputAnchorYRatio)
  const metrics = {
    version: 2,
    inputSha256: String(processed?.spriteSheet?.sha256 || ''),
    sourceDimensions: { width: Number(processed?.canvas?.width) || 0, height: Number(processed?.canvas?.height) || 0 },
    canvas: { width: 128, height: 128 },
    layout: { columns, rows, cellCount: columns * rows, unusedCells: Array.from({ length: columns * rows - frameCount }, (_, index) => frameCount + index) },
    rawTrajectory,
    outputTrajectory: { minY: Math.min(...outputAnchors), maxY: Math.max(...outputAnchors), scale: Number(processed?.placements?.trajectoryScale ?? 1) },
    frames: frameMetrics
  }
  return {
    frames,
    reviewFrames: sourceFrames.map((frame, index) => ({ index, path: frame.path, sha256: sha256File(frame.path) })),
    processedSheet: { path: processedSheetPath, sha256: sha256File(processedSheetPath) },
    rawSheet: { path: rawSheetPath, sha256: sha256File(rawSheetPath) },
    contactSheet: { path: contactSheetPath, sha256: sha256File(contactSheetPath) },
    gif: { path: gifPath, sha256: sha256File(gifPath) },
    metrics,
    hashes: {
      processedSheet: sha256File(processedSheetPath),
      rawSheet: sha256File(rawSheetPath),
      contactSheet: sha256File(contactSheetPath),
      gif: sha256File(gifPath),
      frames: Object.fromEntries(frames.map((frame) => [String(frame.index), frame.sha256]))
    }
  }
}

const resolveReference = ({ dataDir, reference }) => {
  const relativePath = String(reference?.relativePath || '').trim().replace(/\\/g, '/')
  if (!relativePath || relativePath.startsWith('/') || relativePath.split('/').includes('..')) throw runnerError('Video action reference path is invalid')
  const target = path.resolve(dataDir, ...relativePath.split('/'))
  const relative = path.relative(path.resolve(dataDir), target)
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative) || !fs.existsSync(target) || !fs.statSync(target).isFile()) throw runnerError('Video action reference is missing')
  return { ...reference, relativePath, fileName: String(reference.fileName || path.basename(target)) }
}

const buildVideoPrompt = ({ driver, model = '', characterBrief = '', attemptKind = 'initial', failureCodes = [], backgroundColor = '#12ff4d' }) => {
  const actionId = driver.actionId
  const actionLabel = actionId === 'running' ? 'focused work'
    : actionId === 'review' ? 'deliberate inspection'
      : actionId
  const beats = buildPhaseTiming(actionId, 6)
  const isRunningGait = actionId === 'running-right'
  const loopContract = driver.loop
    ? isRunningGait
      ? 'Show one complete gait cycle with continuous motion. The first and final extracted frames must share the same reference-facing gait phase, root position, body scale, camera framing, and background, so the next contact follows smoothly across the loop boundary. Keep the gait active through the end of the clip.'
      : 'Frame 1 and the final frame must depict the same neutral pose, root position, silhouette, body scale, camera framing, and background. Complete all visible motion in the middle of the clip, then fully settle back to that exact starting state before the final frame; do not end mid-motion.'
    : 'Begin and end on the exact reference neutral pose with no cut-off motion.'
  const actionGuidance = isRunningGait
    ? 'Run in place using the exact first-frame viewpoint; do not turn the reference into another view or use a strict side profile. Animate only the existing locomotion limbs: keep the head, eyes, facial features, markings, torso silhouette, camera, and root fixed. For a four-legged reference, coordinate the existing front and hind paws in a plausible quadruped gait, with readable alternating support and recovery phases; never reduce the body to two legs. For a two-legged reference, alternate its existing feet through support and recovery without adding another pair. Make the eight gait phases unmistakable and high-contrast: contact, down, passing, and up, followed by exchanged limb roles. Keep the body root centered. Do not shuffle in place, stand still, flap, wave, blink, turn, or replace the gait with a hop. The reference defines identity and anatomy; the ordered gait plan defines limb articulation only; reference facing stays fixed.'
    : actionId === 'idle'
    ? 'For idle, only the eyelids may move: show one natural blink in the middle with the entire body completely still. Keep all existing wings, arms, paws, hands, feet, and tail in their exact reference resting pose throughout. Keep the mouth or beak shape unchanged and closed. Keep the head and body outline, facial geometry, body dimensions, and chest completely fixed throughout the clip.'
    : actionId === 'waving'
      ? `For waving, animate only the existing ${driver.motionParameters.leadSide} greeting appendage: lift it beside the face, give one clear outward greeting, and lower it back to rest. Keep the opposite appendage in its exact reference resting pose; do not raise both greeting appendages or replace the greeting with bilateral flapping. Keep the eyes and mouth or beak shape unchanged; no blink, speaking, smile change, head turn, body bounce, or foot movement. Preserve the existing anatomy and do not add a hand, arm, wing, or prop.`
    : actionId === 'jumping'
      ? JUMPING_INSTRUCTION
      : actionId === 'running'
        ? `For focused work, operate the tablet already held in the starting image. Keep the grounded support paws or feet fixed on the ground, and keep the head, face, torso, other holding appendages and rigid tablet completely fixed. The existing ${driver.motionParameters.leadSide} working appendage (forepaw, hand, or wing as present in the reference) alone makes two clear TAP gestures on the tablet: lift its contact surface slightly away, lower it onto the upper dark interface bar, lift, tap the lower bar, lift, return exactly to the first pose. Make both taps readable, each with at least a 10 percent tablet-height vertical excursion. Keep the existing appendage shapes; do not add fingers, human hands, additional limbs, extra tools, text or effects. The tablet remains rigid, identical and visibly held throughout. Keep the eyes open and unchanged, and the mouth or beak unchanged and closed. Do not wave, walk, run, hop, flap, blink, chew or speak. One short repeated task-processing cycle.`
        : actionId === 'review'
          ? 'For deliberate inspection, keep the grounded support paws or feet fixed on the ground and the existing holding appendages in their reference positions around the same rigid tablet as in the starting image. Show the six phases in order: neutral; a small head tilt left to inspect; a small head tilt right to compare; one small acknowledgement nod; exact neutral return. Keep the body root, torso and tablet stationary and preserve the exact reference viewpoint. Keep both eyes open and unchanged in every phase, and keep the mouth or beak closed in its exact reference shape. Do not wave, flap, speak, yaw, wink, yawn, cover the mouth, or add another tool or prop. Only the head pose communicates inspection; do not change facial anatomy or expression.'
          : ''
  const repairInstructions = attemptKind === 'repair'
      ? [...new Set((Array.isArray(failureCodes) ? failureCodes : [])
        .map((code) => actionId === 'jumping' && code === 'frame-edge-contact'
          ? 'Preserve the torso anchor and anatomical size; keep existing limbs within the frame margins.'
          : actionId === 'jumping' && ['visual-defect-action-unreadable', 'visual-score-actionReadability-below-minimum'].includes(code)
          ? 'Make the tucked airborne limb pose readable, then restore the starting stance while keeping the torso anchor fixed.'
          : isRunningGait && code === 'loop-seam-too-large'
          ? 'Close the loop on the same reference-facing gait phase with the root, camera, and character scale fixed; keep the locomotion limbs cycling across the boundary.'
          : VIDEO_REPAIR_INSTRUCTIONS[String(code || '')])
        .filter(Boolean))]
    : []
  const repairGuidance = attemptKind === 'repair'
    ? `This is a repair pass for a rejected result. ${repairInstructions.join(' ') || 'Correct the rejected temporal result while preserving identity, framing, and the ordered motion plan.'}`
    : ''
  if (/^muse-video$/i.test(String(model || '').trim())) return compileMuseVideoPrompt({ driver, characterBrief, attemptKind, failureCodes, backgroundColor }).text

  const loopOutcome = !driver.loop ? 'Return one complete in-place action ending at the reference neutral pose.' : actionId === 'idle'
    ? 'Return a short seamless loop with exactly one clearly visible blink and no other visible movement.'
    : 'Return a short seamless loop with visibly distinct motion phases.'
  return [
    `Animate the exact character in the provided first-frame image performing ${actionLabel}. The first-frame image is the sole appearance reference.`,
    VIDEO_GEOMETRY_LOCK,
    `${driver.motionParameters.intensity} intensity; lead side ${driver.motionParameters.leadSide}.`,
    'Preserve the exact face, markings, body proportions, accessories, palette, material, lighting, camera distance, and silhouette from the reference image.',
    'Preserve the exact number, shape, attachment points, and roles of all limbs and other body parts in the reference; do not add, remove, duplicate, or transform any body parts. Use only anatomy already present in the reference.',
    `Use this ordered motion plan: ${beats}.`,
    'Full body visible in every frame, locked camera, centered grounded root, one subject only, no text, no logo, no unrequested props, particles or detached effects.',
    'Keep at least 12 percent empty margin around the full character in every frame; no body part may touch or cross any image edge.',
    actionGuidance,
    `Use a flat uniform chroma ${describeChromaColor(backgroundColor).name} background ${backgroundColor} for matting; preserve the subject's original colors; no gradient, shadows, floor, or background movement.`,
    loopContract,
    repairGuidance,
    loopOutcome
  ].filter(Boolean).join(' ')
}

const runVideoAction = async ({
  dataDir,
  run,
  action,
  canonical,
  matteReference = canonical,
  startFrame = canonical,
  model = 'grok-imagine-video-1.5',
  fps = 12,
  canvas = { width: 512, height: 512 },
  scaleProfile = {},
  outputRelativeDir = `runs/${run?.runId || 'run'}/video`,
  attemptKind = 'initial',
  failureCodes = [],
  dispatch,
  resumeExecutionRelativePath,
  signal,
  decode = extractVideoFrames,
  bridge = callBridge,
  processFrames = processFrameSequence
} = {}) => {
  const runId = String(run?.runId || '').trim()
  const actionId = String(action?.actionId || '').trim().toLowerCase()
  if (!runId || !actionId) throw runnerError('Video action run and action identifiers are required')
  signal?.throwIfAborted()
  const reference = resolveReference({ dataDir, reference: canonical })
  const recovering = resumeExecutionRelativePath !== undefined
  const matteIdentity = recovering ? null : resolveReference({ dataDir, reference: matteReference })
  if (!recovering && matteReference !== canonical && sha256File(path.resolve(dataDir, matteIdentity.relativePath)) !== matteReference.sha256) {
    throw runnerError('Video matte reference hash mismatch')
  }
  const startReference = recovering ? null : resolveReference({ dataDir, reference: startFrame })
  const relativeDir = String(outputRelativeDir || '').replace(/\\/g, '/').replace(/\/$/, '')
  if (!relativeDir || relativeDir.startsWith('/') || relativeDir.split('/').some((part) => !part || part === '..' || part === '.') || relativeDir.includes('\0')) {
    throw runnerError('Video action output path is invalid')
  }
  if (fs.existsSync(path.resolve(dataDir, relativeDir, 'execution.json')) || fs.existsSync(path.resolve(dataDir, relativeDir, 'prompt.txt'))) {
    throw runnerError('Video evidence already exists', 'video_output_conflict')
  }
  const recoveryInvalid = reason => Object.assign(new Error(`Retained video recovery refused: ${reason}`), { code: 'video_recovery_invalid', retryable: false })
  const checkedFile = (relativePath, expectedHash) => {
    if (typeof relativePath !== 'string' || !relativePath.startsWith(`runs/${runId}/`) || relativePath.includes('\\') || relativePath.split('/').some(p => !p || p === '.' || p === '..')) throw recoveryInvalid('artifact scope')
    const file = path.resolve(fs.realpathSync(dataDir), relativePath)
    try {
      if (fs.realpathSync(file) !== file || !fs.statSync(file).isFile() || (expectedHash && sha256File(file) !== expectedHash)) throw new Error('invalid file')
    } catch (_) { throw recoveryInvalid('artifact hash or path') }
    return file
  }
  let retained, retainedReceipt, sourceManifestPath
  if (resumeExecutionRelativePath !== undefined) {
    sourceManifestPath = checkedFile(resumeExecutionRelativePath)
    try { retained = JSON.parse(fs.readFileSync(sourceManifestPath, 'utf8')) } catch (_) { throw recoveryInvalid('manifest JSON') }
    if (retained.schemaVersion !== 1 || retained.runId !== runId || retained.actionId !== actionId || retained.model !== model || retained.canonicalReference?.sha256 !== canonical.sha256 || sha256File(path.resolve(dataDir, canonical.relativePath)) !== canonical.sha256) throw recoveryInvalid('identity or model')
    checkedFile(retained.prompt?.relativePath, retained.prompt?.sha256)
    checkedFile(retained.reference?.relativePath, retained.reference?.sha256)
    if (!/^[a-f0-9]{64}$/.test(String(retained.prompt?.sha256)) || !/^[a-f0-9]{64}$/.test(String(retained.reference?.sha256))) throw recoveryInvalid('missing evidence hashes')
    const receiptPath = `${path.posix.dirname(resumeExecutionRelativePath)}/raw/${actionId}.mp4.task.json`
    try { retainedReceipt = JSON.parse(fs.readFileSync(checkedFile(receiptPath), 'utf8')) } catch (_) { throw recoveryInvalid('task receipt') }
    if (retainedReceipt.schemaVersion !== 1 || !/^[A-Za-z0-9_-]{1,256}$/.test(String(retainedReceipt.taskId || '')) || retainedReceipt.model !== model || (retained.taskId && retained.taskId !== retainedReceipt.taskId)) throw recoveryInvalid('task identity')
    if (retained.dispatch && JSON.stringify(retained.dispatch) !== JSON.stringify(dispatch)) throw recoveryInvalid('dispatch bindings changed')
  }
  // Video codecs cannot retain canonical alpha. Supply the same chroma and
  // aspect ratio used by the decoder/matte pipeline from the very first frame.
  // Capture source bytes before any await/paid dispatch. The same action palette
  // must govern selection, matting, recovery and later native export.
  const inputs = retained ? null : new Map([reference, matteIdentity, startReference].map(input => [input.relativePath, null]))
  if (inputs) for (const relative of inputs.keys()) inputs.set(relative, fs.readFileSync(path.resolve(dataDir, relative)))
  const chromaReference = inputs ? await createChromaReference([...inputs.values()]) : null
  const backgroundColor = retained ? (retained.processing?.backgroundColor || '#12ff4d') : chromaReference.backgroundColor
  if (!/^#[0-9a-f]{6}$/i.test(backgroundColor)) throw recoveryInvalid('background color')
  let matteBinding, matteBuffer
  if (retained) {
    matteBinding = retained.processing?.matteReference
    if (!/^[a-f0-9]{64}$/.test(String(matteBinding?.sha256 || ''))) throw recoveryInvalid('matte reference hash')
    matteBuffer = fs.readFileSync(checkedFile(matteBinding.relativePath, matteBinding.sha256))
  } else {
    const relativePath = `${relativeDir}/inputs/matte-reference.png`
    const file = path.resolve(dataDir, relativePath)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, chromaReference.buffer, { flag: 'wx' })
    matteBinding = { relativePath, sha256: sha256File(file) }
    matteBuffer = chromaReference.buffer
  }
  const firstFrameRelativePath = retained ? retained.reference.relativePath : `${relativeDir}/inputs/first-frame.png`
  const firstFramePath = path.resolve(dataDir, ...firstFrameRelativePath.split('/'))
  if (!retained) {
    fs.mkdirSync(path.dirname(firstFramePath), { recursive: true })
    const [videoWidth, videoHeight] = PROVIDER_VIDEO_SIZE.split('x').map(Number)
    const referenceSourcePath = inputs.get(startReference.relativePath)
    let referenceBuffer, left = 0, top = 0
    if (actionId === 'jumping') {
      // Source canvases include arbitrary transparent padding. Ground and size
      // the visible subject itself, otherwise that padding raises the pet and
      // consumes the headroom promised by the jump's first-frame contract.
      // Include every nonzero alpha pixel so even faint identity details stay.
      const { data, info } = await sharp(referenceSourcePath).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
      let minX = info.width, minY = info.height, maxX = -1, maxY = -1
      for (let y = 0; y < info.height; y++) for (let x = 0; x < info.width; x++) {
        if (data[(y * info.width + x) * info.channels + 3] === 0) continue
        minX = Math.min(minX, x); maxX = Math.max(maxX, x)
        minY = Math.min(minY, y); maxY = Math.max(maxY, y)
      }
      if (maxX < minX || maxY < minY) throw runnerError('Jump reference has no visible subject')
      const referenceHeight = resolveJumpFirstFrameHeight({
        videoHeight,
        model,
        standingHeightRatio: (Number(scaleProfile?.runtimeStandingHeightPx) || 92) / (Number(scaleProfile?.runtimeCell?.height) || 128),
        sourceSubjectHeightRatio: 1
      })
      referenceBuffer = await sharp(referenceSourcePath)
        .extract({ left: minX, top: minY, width: maxX - minX + 1, height: maxY - minY + 1 })
        .resize({ width: videoWidth, height: referenceHeight, fit: 'inside' })
        .flatten({ background: backgroundColor }).png().toBuffer()
      const dimensions = await sharp(referenceBuffer).metadata()
      left = Math.round((videoWidth - dimensions.width) / 2)
      top = videoHeight - dimensions.height - Math.round(videoHeight * 0.04)
    } else {
      referenceBuffer = await sharp(referenceSourcePath)
        .resize({ width: videoWidth, height: videoHeight, fit: 'contain', background: backgroundColor })
        .flatten({ background: backgroundColor }).png().toBuffer()
    }
    await sharp({ create: { width: videoWidth, height: videoHeight, channels: 3, background: backgroundColor } })
      .composite([{ input: referenceBuffer, left, top }])
      .png().toFile(firstFramePath)
  }
  signal?.throwIfAborted()
  const providerReference = { relativePath: firstFrameRelativePath, fileName: 'first-frame.png', mimeType: 'image/png', sha256: sha256File(firstFramePath) }
  const driver = createMotionDriver({ actionId, motionPresetId: action?.motionPresetId || '', motionParameters: action?.motionParameters || {}, fps })
  const durationMs = Math.round((driver.frameCount / driver.fps) * 1000)
  const actionTask = createActionVideoTask({
    schemaVersion: 1,
    taskType: 'action-video-v1',
    actionId,
    motionPresetId: driver.motionPresetId,
    motionParameters: driver.motionParameters,
    reference: { sha256: String(canonical?.sha256 || '').toLowerCase(), role: 'canonical-identity' },
    motionDriver: { sha256: driver.sha256, fps: driver.fps, frameCount: driver.frameCount, loop: driver.loop },
    canvas,
    fps: driver.fps,
    durationMs,
    background: { mode: 'solid', color: backgroundColor, purpose: 'matting-assist' },
    camera: 'locked',
    output: 'video'
  })
  const providerTask = createProviderVideoTask({
    schemaVersion: 1,
    taskType: 'provider-video-generation',
    providerId: 'mango-api',
    model,
    actionTask,
    request: { backgroundColor, backgroundMode: 'solid', camera: 'locked', durationMs, fps: driver.fps, outputMimeType: 'video/mp4' },
    retryPolicy: { maxAttempts: 2, backoffMs: 1_000 }
  })
  const rawRelativeDir = `${retained ? path.posix.dirname(resumeExecutionRelativePath) : outputRelativeDir.replace(/\\/g, '/').replace(/\/$/, '')}/raw`
  const providerRequest = {
    runId,
    model,
    prompt: retained ? fs.readFileSync(checkedFile(retained.prompt.relativePath, retained.prompt.sha256), 'utf8') : buildVideoPrompt({
      driver, model, attemptKind, failureCodes, backgroundColor,
      characterBrief: [run?.generationTask?.characterBrief, run?.input?.generationTask?.characterBrief, run?.input?.prompt]
        .find((brief) => typeof brief === 'string' && brief.trim()) || ''
    }),
    referenceImages: [{ ...providerReference, role: 'canonical-identity' }],
    seconds: /^muse-video$/i.test(String(model).trim()) ? MUSE_VIDEO_SECONDS : Math.max(1, Math.round(durationMs / 1000)),
    // Keep the Provider's temporal output at a video-native 16:9/720p size.
    // The Creator canvas is an independent 512px sprite normalization target.
    size: PROVIDER_VIDEO_SIZE,
    request: {
      background: { mode: 'solid', color: backgroundColor },
      aspect_ratio: PROVIDER_VIDEO_ASPECT_RATIO,
      resolution: '720p',
      motionDriverSha256: driver.sha256
    },
    output: { dataRelativeDir: rawRelativeDir, fileName: `${safeSegment(actionId, 'action')}.mp4` }
  }
  const fixedAnchor = !retained || retained.processing?.motionPolicy === VIDEO_MOTION_POLICY
  const processing = {
    canvas, fps: driver.fps, anchorPolicy: action.anchorPolicy,
    maxFrames: actionId === 'jumping' && !fixedAnchor ? 40 : driver.frameCount,
    minFrames: driver.frameCount, loop: driver.loop,
    targetStandingHeightRatio: (Number(scaleProfile?.runtimeStandingHeightPx) || 92) / (Number(scaleProfile?.runtimeCell?.height) || 128),
    matteReference: matteBinding
  }
  if (!retained) processing.motionPolicy = VIDEO_MOTION_POLICY
  else if (Object.hasOwn(retained.processing || {}, 'motionPolicy')) processing.motionPolicy = retained.processing.motionPolicy
  // Old paid tasks retain their original processor shape and green first frame.
  // Do not recolor or resubmit them merely because automatic selection changed.
  if (!retained || Object.hasOwn(retained.processing || {}, 'backgroundColor')) processing.backgroundColor = backgroundColor
  if (retained) {
    if (retained.providerTaskSha256 !== providerTask.requestHash || JSON.stringify(retained.processing) !== JSON.stringify(processing) || retained.providerSeconds !== providerRequest.seconds || retained.size !== providerRequest.size) throw recoveryInvalid('action or processor changed')
    providerRequest.resumeTask = { taskId: retainedReceipt.taskId, receiptRelativePath: `${rawRelativeDir}/${actionId}.mp4.task.json` }
  }
  const retainedVideo = retained ? findRetainedTaskVideo({ dataDir, runId, taskId: retainedReceipt.taskId, manifest: retained }) : null
  const evidence = createVideoExecutionEvidence({
    dataDir, relativeDir, request: providerRequest, providerTask, providerReference,
    promptVersion: retained?.prompt?.version || (/^muse-video$/i.test(String(model).trim()) ? MUSE_PROMPT_VERSION : 'grok-i2v-v2'),
    processing, dispatch
  })
  const originalSnapshot = evidence.snapshot
  evidence.snapshot = () => {
    const snapshot = originalSnapshot()
    const referencePath = path.resolve(dataDir, matteBinding.relativePath)
    const relativePath = path.relative(path.resolve(dataDir), referencePath).split(path.sep).join('/')
    return { ...snapshot, artifacts: [
      ...snapshot.artifacts.filter(artifact => artifact.role !== 'matte-reference'),
      { role: 'matte-reference', path: referencePath, relativePath, sha256: matteBinding.sha256 }
    ] }
  }
  if (retained) {
    const snapshot = evidence.snapshot
    evidence.snapshot = () => {
      const current = snapshot()
      return { ...current, artifacts: [
        { role: 'video-execution-manifest', path: sourceManifestPath, sha256: sha256File(sourceManifestPath) },
        ...(retainedVideo ? [{ role: 'video-retained-source-manifest', path: retainedVideo.manifestPath, sha256: retainedVideo.manifestSha256 }] : []),
        ...current.artifacts.map(a => a.role === 'video-execution-manifest' ? { ...a, role: 'video-recovery-manifest' } : a)
      ] }
    }
  }
  let taskId = ''
  let stage = 'provider'
  try {
    let response
    for (let attempt = 1; attempt <= providerTask.retryPolicy.maxAttempts; attempt += 1) {
      try {
        response = retainedVideo
          ? { result: { outputs: [{ dataRelativePath: retainedVideo.rawVideo.relativePath, sha256: retainedVideo.rawVideo.sha256, byteLength: retainedVideo.rawVideo.byteLength, mimeType: 'video/mp4', taskId: retainedReceipt.taskId }] } }
          : await bridge('/creator/model-video-generate', providerRequest, { signal })
        break
      } catch (error) {
        if (retained || error?.taskId || !error?.retryable || attempt >= providerTask.retryPolicy.maxAttempts) throw error
        await new Promise((resolve, reject) => {
          if (signal?.aborted) {
            reject(signal.reason || error)
            return
          }
          const onAbort = () => {
            clearTimeout(timer)
            reject(signal.reason || error)
          }
          const timer = setTimeout(() => {
            signal?.removeEventListener('abort', onAbort)
            resolve()
          }, providerTask.retryPolicy.backoffMs * attempt)
          signal?.addEventListener('abort', onAbort, { once: true })
        })
      }
    }
    const generated = response?.result?.result || response?.result || {}
    const output = Array.isArray(generated.outputs) ? generated.outputs[0] : null
    taskId = String(output?.taskId || generated.taskId || '')
    if (!output?.dataRelativePath) throw runnerError('Video Provider returned no output', 'video_provider_invalid_response')
    const rawPath = path.resolve(dataDir, ...String(output.dataRelativePath).split('/'))
    stage = 'download'
    evidence.update({ state: 'downloaded', taskId, rawPath })
    stage = 'decode'
    const frameDir = `${outputRelativeDir.replace(/\\/g, '/').replace(/\/$/, '')}/decoded/${safeSegment(actionId, 'action')}`
    const decoded = await decode({ videoPath: rawPath, outputDir: frameDir, dataDir, fps: driver.fps, maxFrames: processing.maxFrames, minFrames: driver.frameCount, loop: driver.loop, signal })
    evidence.update({ state: 'downloaded', taskId, decoded })
    stage = 'matte'
    const processed = await processFrames({
      framePaths: decoded.framePaths,
      outputDir: path.resolve(dataDir, ...outputRelativeDir.split('/'), safeSegment(actionId, 'action')),
      canvasWidth: canvas.width,
      canvasHeight: canvas.height,
      fps: driver.fps,
      backgroundColor,
      referenceInput: matteBuffer,
      anchorPolicy: action.anchorPolicy,
      targetStandingHeightRatio: (Number(scaleProfile?.runtimeStandingHeightPx) || 92) / (Number(scaleProfile?.runtimeCell?.height) || 128),
      preserveSourceCoordinates: fixedAnchor,
      selectJumpPhases: actionId === 'jumping' && !fixedAnchor,
      signal
    })
    stage = 'processing-complete'
    evidence.update({ state: 'completed', taskId, processed })
    return Object.freeze({
      executionEvidence: evidence,
      ok: true,
      actionId,
      model,
      driver,
      providerTask,
      providerReference,
      rawVideo: { ...output, taskId, relativePath: output.dataRelativePath },
      decoded,
      processed,
      visualReview: Object.freeze({ policy: 'video-direct-use-v1', outcome: 'not-evaluated' })
    })
  } catch (error) {
    const failureStage = stage === 'provider' && ['submit', 'poll', 'content'].includes(error?.stage) ? error.stage : stage
    evidence.update({ state: 'failed', taskId: taskId || error?.taskId, failure: { stage: failureStage, code: error?.code, providerTaskStatus: error?.providerTaskStatus, httpStatus: error?.status, upstreamCode: error?.upstreamCode, providerRequestId: error?.providerRequestId } })
    throw attachVideoFailureEvidence(error, { taskId, evidence })
  } finally {
    // A failed retention check must never remove uncertain source material or
    // turn a completed paid generation into a reported Provider failure.
    try {
      cleanupVideoWorkingFrames({ dataDir, relativeDir, actionId })
    } catch (error) {
      console.warn('Creator Studio video working-frame cleanup was skipped', {
        actionId,
        code: String(error?.code || 'cleanup-refused'),
        reason: String(error?.message || 'unknown cleanup error').slice(0, 240)
      })
    }
  }
}

module.exports = { buildVideoPrompt, createVideoCandidateArtifacts, isVideoTechnicalFailure, resolveJumpFirstFrameHeight, runVideoAction, runnerError }
