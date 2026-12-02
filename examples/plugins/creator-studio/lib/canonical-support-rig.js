const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const sharp = require('./sharp-compat')
const { measureBodyMask } = require('./character-scale-profile')
const { createMotionDriver } = require('./motion-driver-registry')
const { processFrameSequence } = require('./video-matte-pipeline')
const { analyzeTemporalQuality } = require('./video-stabilizer')
const { createVideoCandidateArtifacts } = require('./video-action-runner')
const { renderArticulatedBipedGait } = require('./articulated-biped-gait')
const { renderWorkingFrames } = require('./canonical-working-rig')

const RENDERER = 'canonical-support-rig-v1'
const RIG_TYPE_BY_ACTION = Object.freeze({
  jumping: 'continuous-lower-support',
  review: 'continuous-head-inspection',
  running: 'continuous-side-work',
  'running-right': 'articulated-biped-gait'
})
const error = (message, code = 'canonical_rig_invalid') => Object.assign(new Error(message), { code })
const hash = bytes => crypto.createHash('sha256').update(bytes).digest('hex')
const fileHash = file => hash(fs.readFileSync(file))
const normalizedRelative = value => {
  const relative = String(value || '').replace(/\\/g, '/')
  if (!relative || relative.startsWith('/') || /^[a-zA-Z]:/.test(relative) || relative.includes('\0') || relative.split('/').some(part => !part || part === '.' || part === '..')) throw error('Rig path must be a safe relative path inside the data directory')
  return relative
}
const inside = (dataDir, relativePath) => {
  const root = fs.realpathSync(dataDir)
  const absolute = path.resolve(root, normalizedRelative(relativePath))
  let ancestor = absolute
  while (!fs.existsSync(ancestor)) ancestor = path.dirname(ancestor)
  const actual = fs.realpathSync(ancestor)
  const relative = path.relative(root, actual)
  if (relative.startsWith('..') || path.isAbsolute(relative)) throw error('Rig path escaped the Creator data directory')
  return absolute
}
const relative = (root, absolute) => path.relative(root, absolute).split(path.sep).join('/')
const canceled = signal => signal?.throwIfAborted()
const supportsCanonicalRig = ({ actionId, characterClass = 'grounded-compact-character' }) => (
  characterClass === 'grounded-compact-character' && Object.prototype.hasOwnProperty.call(RIG_TYPE_BY_ACTION, actionId)
)
const normalizeRigProvenance = value => {
  if (value == null) return undefined
  if (value.kind !== 'canonical-rig' || value.renderer !== RENDERER || !/^[a-f0-9]{64}$/.test(value.canonicalSha256) || !/^[a-f0-9]{64}$/.test(value.motionDriverSha256) || !/^[a-f0-9]{64}$/.test(value.manifest?.sha256)) throw error('Canonical rig provenance is invalid')
  return { kind: 'canonical-rig', renderer: RENDERER, canonicalSha256: value.canonicalSha256, motionDriverSha256: value.motionDriverSha256, manifest: { relativePath: normalizedRelative(value.manifest.relativePath), sha256: value.manifest.sha256 } }
}
const paddedFramePixels = framePath => sharp({ create: { width: 192, height: 208, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
  .composite([{ input: framePath, left: 32, top: 40 }]).png().toBuffer()
  .then(bytes => sharp(bytes).ensureAlpha().raw().toBuffer())
const recordedFile = (dataDir, file) => ({ relativePath: relative(dataDir, file.path), sha256: file.sha256 || fileHash(file.path) })
const processedFiles = processed => [
  ...(processed?.reviewFrames || []),
  ...['rawSheet', 'processedSheet', 'contactSheet', 'gif'].map(role => processed?.[role])
]

// Inverse-map a continuous upper-body field rather than cutting out a head:
// the neck blends into the untouched torso, with no new pixels or seams.
const renderInspectionFrames = async ({ source, width, height, outputDir, transforms, signal }) => {
  const scale = Math.min(512 * 0.74 / height, 512 * 0.70 / width)
  const targetWidth = Math.round(width * scale)
  const targetHeight = Math.round(height * scale)
  const posed = await sharp(source).resize({ width: targetWidth, height: targetHeight, fit: 'fill' }).png().toBuffer()
  const base = await sharp({ create: { width: 512, height: 512, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
    .composite([{ input: posed, left: Math.round((512 - targetWidth) / 2), top: 450 - targetHeight }]).ensureAlpha().raw().toBuffer()
  const pivotX = 256
  const pivotY = 450 - targetHeight * 0.55
  const blendEndY = 450 - targetHeight * 0.44
  const blendHeight = targetHeight * 0.24
  const weightAt = y => {
    const t = Math.max(0, Math.min(1, (blendEndY - y) / blendHeight))
    return t * t * (3 - 2 * t)
  }
  const frames = []
  for (const [index, transform] of transforms.entries()) {
    canceled(signal)
    const output = Buffer.from(base)
    if (transform.headTiltDegrees || transform.nodOffset) {
      for (let y = 0; y < Math.ceil(blendEndY); y++) {
        canceled(signal)
        for (let x = 0; x < 512; x++) {
          let sx = x
          let sy = y
          for (let iteration = 0; iteration < 4; iteration++) {
            const weight = weightAt(sy)
            const angle = transform.headTiltDegrees * Math.PI / 180 * weight
            const dx = x - pivotX
            const dy = y - pivotY - transform.nodOffset * targetHeight * weight
            sx = pivotX + Math.cos(angle) * dx + Math.sin(angle) * dy
            sy = pivotY - Math.sin(angle) * dx + Math.cos(angle) * dy
          }
          const offset = (y * 512 + x) * 4
          output.fill(0, offset, offset + 4)
          const left = Math.floor(sx)
          const top = Math.floor(sy)
          let alpha = 0
          const rgb = [0, 0, 0]
          for (let oy = 0; oy <= 1; oy++) for (let ox = 0; ox <= 1; ox++) {
            const px = left + ox
            const py = top + oy
            if (px < 0 || px >= 512 || py < 0 || py >= 512) continue
            const sample = (py * 512 + px) * 4
            const coverage = (ox ? sx - left : 1 - sx + left) * (oy ? sy - top : 1 - sy + top) * base[sample + 3]
            alpha += coverage
            for (let channel = 0; channel < 3; channel++) rgb[channel] += base[sample + channel] * coverage
          }
          if (alpha > 0) {
            for (let channel = 0; channel < 3; channel++) output[offset + channel] = Math.round(rgb[channel] / alpha)
            output[offset + 3] = Math.round(alpha)
          }
        }
      }
    }
    const file = path.join(outputDir, `source-${index + 1}.png`)
    await sharp(output, { raw: { width: 512, height: 512, channels: 4 } }).png().toFile(file)
    frames.push(file)
  }
  return frames
}

const renderCanonicalSupportRig = async ({ dataDir, canonical, poseReference, peakReference, action, characterClass = 'grounded-compact-character', outputRelativeDir, profile = {}, signal } = {}) => {
  canceled(signal)
  dataDir = fs.realpathSync(dataDir)
  if (!supportsCanonicalRig({ actionId: action?.actionId, characterClass })) throw error('Canonical support rig does not support this action or anatomy', 'canonical_rig_unsupported')
  if (peakReference && !['running', 'jumping'].includes(action.actionId)) throw error('Prepared motion peak is unsupported for this action')
  const sourcePath = inside(dataDir, canonical?.relativePath)
  const outputDir = inside(dataDir, outputRelativeDir)
  const sourceBytes = fs.readFileSync(sourcePath)
  if (!/^[a-f0-9]{64}$/.test(String(canonical?.sha256 || '')) || hash(sourceBytes) !== canonical.sha256) throw error('Canonical rig source hash mismatch', 'canonical_rig_source_mismatch')
  const isGait = action.actionId === 'running-right'
  const preparedJump = action.actionId === 'jumping' && Boolean(poseReference)
  const needsPose = isGait || action.actionId === 'running' || action.actionId === 'review' || preparedJump
  let poseBytes
  let measuredPose
  let retainedPoseReference
  let peakBytes
  let peakPose
  let workScaleCorrection
  let retainedPeakReference
  let poseDimensions
  if (needsPose) {
    if (!poseReference) throw error('Running rigs require a separately prepared action pose', 'canonical_rig_pose_required')
    poseBytes = fs.readFileSync(inside(dataDir, poseReference.relativePath))
    if (!/^[a-f0-9]{64}$/.test(String(poseReference.sha256 || '')) || hash(poseBytes) !== poseReference.sha256) throw error('Canonical rig pose source hash mismatch')
    const decodedPose = await sharp(poseBytes, { limitInputPixels: 2048 * 2048 }).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
    if (decodedPose.info.width < 64 || decodedPose.info.height < 64 || decodedPose.info.width > 2048 || decodedPose.info.height > 2048) throw error('Canonical rig pose dimensions must be 64 to 2048 pixels')
    const pose = measureBodyMask({ data: decodedPose.data, width: decodedPose.info.width, height: decodedPose.info.height, characterClass })
    measuredPose = pose
    poseDimensions = { width: decodedPose.info.width, height: decodedPose.info.height }
    if (pose.empty || pose.unmatchedComponents.length || pose.bodyBounds.minX <= 0 || pose.bodyBounds.minY <= 0 || pose.bodyBounds.maxX >= decodedPose.info.width - 1 || pose.bodyBounds.maxY >= decodedPose.info.height - 1) throw error('Canonical rig side pose must be one complete unclipped body')
  }
  if (peakReference) {
    peakBytes = fs.readFileSync(inside(dataDir, peakReference.relativePath))
    if (!/^[a-f0-9]{64}$/.test(String(peakReference.sha256 || '')) || hash(peakBytes) !== peakReference.sha256) throw error('Canonical rig peak source hash mismatch')
    if (hash(peakBytes) === hash(poseBytes)) throw error('Prepared motion sources must be distinct')
    const peakMetadata = await sharp(peakBytes, { limitInputPixels: 2048 * 2048 }).metadata()
    if (peakMetadata.width < 64 || peakMetadata.height < 64 || peakMetadata.width / peakMetadata.height !== poseDimensions.width / poseDimensions.height) throw error('Prepared motion sources must share an aspect ratio and valid dimensions')
    const decodedPeak = await sharp(peakBytes, { limitInputPixels: 2048 * 2048 }).resize(poseDimensions.width, poseDimensions.height).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
    peakPose = measureBodyMask({ data: decodedPeak.data, width: decodedPeak.info.width, height: decodedPeak.info.height, characterClass })
    if (peakPose.empty || peakPose.unmatchedComponents.length || peakPose.bodyBounds.minX <= 0 || peakPose.bodyBounds.minY <= 0 || peakPose.bodyBounds.maxX >= decodedPeak.info.width - 1 || peakPose.bodyBounds.maxY >= decodedPeak.info.height - 1) throw error('Canonical rig peak must be one complete unclipped body')
    const contactHeight = measuredPose.bodyBounds.maxY - measuredPose.bodyBounds.minY + 1
    const liftHeight = peakPose.bodyBounds.maxY - peakPose.bodyBounds.minY + 1
    workScaleCorrection = contactHeight / liftHeight
    // Independent keyframes share canvas dimensions, not subject magnification.
    // Large corrections remain a source rejection, not a repair.
    if (workScaleCorrection < 0.8 || workScaleCorrection > 1.25) throw error('Prepared-pose registration scale correction must remain within 0.8 to 1.25', 'canonical_rig_registration_rejected')
  }
  const decoded = await sharp(sourceBytes, { limitInputPixels: 2048 * 2048 }).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  const { data, info } = decoded
  if (info.width < 64 || info.height < 64 || info.width > 2048 || info.height > 2048) throw error('Canonical rig source dimensions must be 64 to 2048 pixels')
  const measured = measureBodyMask({ data, width: info.width, height: info.height, characterClass })
  if (measured.empty || measured.unmatchedComponents.length) throw error('Canonical rig requires one complete source body')
  const canonicalBounds = measured.bodyBounds
  if (canonicalBounds.minX <= 0 || canonicalBounds.minY <= 0 || canonicalBounds.maxX >= info.width - 1 || canonicalBounds.maxY >= info.height - 1) throw error('Canonical rig source body is clipped')
  const b = preparedJump ? measuredPose.bodyBounds : canonicalBounds
  const width = b.maxX - b.minX + 1
  const height = b.maxY - b.minY + 1
  const split = Math.round(height * 0.84)
  const source = await sharp(preparedJump ? poseBytes : sourceBytes).extract({ left: b.minX, top: b.minY, width, height }).png().toBuffer()
  const upper = await sharp(source).extract({ left: 0, top: 0, width, height: split }).png().toBuffer()
  const lower = await sharp(source).extract({ left: 0, top: split, width, height: height - split }).png().toBuffer()
  const driver = createMotionDriver({ actionId: action.actionId, motionPresetId: action.motionPresetId, motionParameters: action.motionParameters })
  if (action.frameCount !== driver.frameCount) throw error('Canonical rig action frame count does not match the registered driver')
  const motionScale = driver.motionParameters.intensity === 'subtle' ? 0.85 : 1
  let transforms = action.actionId === 'running' ? [
    { phase: 'neutral', inward: 0, lift: 0 },
    { phase: 'engage', inward: 0, lift: 0.030 },
    { phase: 'work-peak-a', inward: 0, lift: -0.070 },
    { phase: 'recover-working', inward: 0, lift: 0.026 },
    { phase: 'work-peak-b', inward: 0, lift: -0.080 },
    { phase: 'neutral-return', inward: 0, lift: 0 }
  ].map(transform => ({ ...transform, inward: transform.inward * motionScale, lift: transform.lift * motionScale })) : action.actionId === 'review' ? [
    { phase: 'neutral', headTiltDegrees: 0, nodOffset: 0 },
    { phase: 'inspect-left', headTiltDegrees: -12, nodOffset: 0.014 },
    { phase: 'compare-right', headTiltDegrees: 12, nodOffset: 0.014 },
    { phase: 'acknowledge-nod', headTiltDegrees: 0, nodOffset: 0.065 },
    { phase: 'recover', headTiltDegrees: 0, nodOffset: 0.021 },
    { phase: 'neutral-return', headTiltDegrees: 0, nodOffset: 0 }
  ].map(transform => ({ ...transform, headTiltDegrees: transform.headTiltDegrees * motionScale, nodOffset: transform.nodOffset * motionScale })) : [
    { phase: 'anticipation', lift: -0.015, supportScaleY: 0.72 },
    { phase: 'takeoff', lift: 0.12, supportScaleY: 1.08 },
    { phase: 'airborne-peak', lift: 0.29, supportScaleY: 0.94 },
    { phase: 'landing', lift: -0.017, supportScaleY: 0.70 },
    { phase: 'grounded-recovery', lift: 0, supportScaleY: 1 }
  ].map(transform => ({ ...transform, lift: transform.lift * motionScale, supportScaleY: 1 + (transform.supportScaleY - 1) * motionScale }))
  canceled(signal)
  if (fs.existsSync(outputDir)) throw error('Canonical rig output already exists')
  if (!isGait) fs.mkdirSync(outputDir, { recursive: true })
  const assemblyWidth = width
  const scale = Math.min(512 * 0.58 / height, 512 * 0.70 / assemblyWidth)
  const framePaths = []
  let gaitRig
  let workingRig
  if (isGait) {
    const gait = await renderArticulatedBipedGait({ sourceBytes: poseBytes, outputDir, motionScale, signal })
    framePaths.push(...gait.framePaths)
    transforms = gait.transforms
    gaitRig = gait.rig
  } else if (action.actionId === 'running') {
    const pb = measuredPose.bodyBounds
    const poseWidth = pb.maxX - pb.minX + 1
    const poseHeight = pb.maxY - pb.minY + 1
    const workSource = await sharp(poseBytes).extract({ left: pb.minX, top: pb.minY, width: poseWidth, height: poseHeight }).png().toBuffer()
    if (peakReference) {
      const scale = Math.min(512 * 0.74 / poseHeight, 512 * 0.70 / poseWidth)
      const peakSource = await sharp(peakBytes).resize(poseDimensions.width, poseDimensions.height).png().toBuffer()
      const states = { contact: { bytes: poseBytes, bounds: pb }, lift: { bytes: peakSource, bounds: peakPose.bodyBounds } }
      const sources = {}
      const scales = { contact: scale, lift: scale * workScaleCorrection }
      for (const [name, state] of Object.entries(states)) {
        const b = state.bounds
        const width = b.maxX - b.minX + 1, height = b.maxY - b.minY + 1
        const targetWidth = Math.round(width * scales[name]), targetHeight = Math.round(height * scales[name])
        if (targetWidth >= 512 || targetHeight >= 450) throw error('Work pose exceeds the declared canvas')
        const input = await sharp(state.bytes).extract({ left: b.minX, top: b.minY, width, height }).resize(targetWidth, targetHeight).png().toBuffer()
        sources[name] = await sharp({ create: { width: 512, height: 512, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).composite([{ input, left: Math.round((512 - targetWidth) / 2), top: 450 - targetHeight }]).png().toBuffer()
      }
      transforms = ['contact', 'lift', 'contact', 'lift', 'contact', 'contact'].map((pose, index) => ({ phase: driver.framePlan[index], pose }))
      for (const [index, transform] of transforms.entries()) {
        canceled(signal)
        const file = path.join(outputDir, `source-${index + 1}.png`)
        fs.writeFileSync(file, sources[transform.pose], { flag: 'wx' })
        framePaths.push(file)
      }
      workingRig = { type: 'prepared-work-motion', scale, poseDimensions, contactBounds: pb, liftBounds: peakPose.bodyBounds, interpolation: 'none',
        registration: { policy: 'subject-height-and-baseline-v1', targetHeight: Math.round(poseHeight * scale), baseline: 450, scales, correctionLimits: { min: 0.8, max: 1.25 } } }
      const retainedPeakPath = path.join(outputDir, 'peak-source.png')
      fs.writeFileSync(retainedPeakPath, peakBytes, { flag: 'wx' })
      retainedPeakReference = { relativePath: relative(dataDir, retainedPeakPath), sha256: hash(peakBytes) }
    } else {
      const work = await renderWorkingFrames({ source: workSource, width: poseWidth, height: poseHeight, outputDir, transforms, leadSide: driver.motionParameters.leadSide, signal })
      framePaths.push(...work.framePaths)
      workingRig = work.rig
    }
  } else if (action.actionId === 'review') {
    const pb = measuredPose.bodyBounds
    const poseWidth = pb.maxX - pb.minX + 1
    const poseHeight = pb.maxY - pb.minY + 1
    const reviewSource = await sharp(poseBytes).extract({ left: pb.minX, top: pb.minY, width: poseWidth, height: poseHeight }).png().toBuffer()
    framePaths.push(...await renderInspectionFrames({ source: reviewSource, width: poseWidth, height: poseHeight, outputDir, transforms, signal }))
  }
  else if (preparedJump && peakReference) {
    const poseBounds = measuredPose.bodyBounds
    const peakBounds = peakPose.bodyBounds
    const poseWidth = poseBounds.maxX - poseBounds.minX + 1
    const poseHeight = poseBounds.maxY - poseBounds.minY + 1
    const peakWidth = peakBounds.maxX - peakBounds.minX + 1
    const peakHeight = peakBounds.maxY - peakBounds.minY + 1
    const targetHeight = Math.round(poseHeight * scale)
    const poses = {
      crouch: { bytes: poseBytes, bounds: poseBounds, width: poseWidth, height: poseHeight, scale: targetHeight / poseHeight },
      apex: { bytes: peakBytes, bounds: peakBounds, width: peakWidth, height: peakHeight, scale: targetHeight / peakHeight }
    }
    transforms = [
      { phase: 'anticipation', pose: 'crouch', lift: 0 },
      { phase: 'takeoff', pose: 'crouch', lift: 0.05 },
      { phase: 'airborne-peak', pose: 'apex', lift: 0.29 },
      { phase: 'landing', pose: 'apex', lift: 0.12 },
      { phase: 'grounded-recovery', pose: 'crouch', lift: 0 }
    ].map(transform => ({ ...transform, lift: transform.lift * motionScale }))
    for (const [index, transform] of transforms.entries()) {
      canceled(signal)
      const current = poses[transform.pose]
      const targetWidth = Math.round(current.width * current.scale)
      const resized = await sharp(current.bytes).extract({ left: current.bounds.minX, top: current.bounds.minY, width: current.width, height: current.height })
        .resize({ width: targetWidth, height: targetHeight, fit: 'fill' }).png().toBuffer()
      const top = Math.round(450 - targetHeight - transform.lift * targetHeight)
      if (top <= 0 || top + targetHeight >= 512) throw error('Prepared jump phase exceeds the declared canvas')
      const file = path.join(outputDir, `source-${index + 1}.png`)
      await sharp({ create: { width: 512, height: 512, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
        .composite([{ input: resized, left: Math.round((512 - targetWidth) / 2), top }]).png().toFile(file)
      framePaths.push(file)
    }
    workingRig = { type: 'prepared-jump-motion', interpolation: 'whole-pose-translation', targetHeight, baseline: 450,
      scales: { crouch: poses.crouch.scale, apex: poses.apex.scale }, correctionLimits: { min: 0.8, max: 1.25 } }
    const retainedPeakPath = path.join(outputDir, 'peak-source.png')
    fs.writeFileSync(retainedPeakPath, peakBytes, { flag: 'wx' })
    retainedPeakReference = { relativePath: relative(dataDir, retainedPeakPath), sha256: hash(peakBytes) }
  }
  else for (const [index, transform] of transforms.entries()) {
    canceled(signal)
    const lowerHeight = Math.max(1, Math.round((height - split) * transform.supportScaleY))
    const support = await sharp(lower).resize({ width, height: lowerHeight, fit: 'fill' }).png().toBuffer()
    const assembled = await sharp({ create: { width: assemblyWidth, height: split + lowerHeight, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).composite([
      { input: upper, left: 0, top: 0 },
      { input: support, left: 0, top: split }
    ]).png().toBuffer()
    const targetWidth = Math.max(1, Math.round(width * scale))
    const targetHeight = Math.max(1, Math.round((split + lowerHeight) * scale))
    const posed = await sharp(assembled).resize({ width: targetWidth, height: targetHeight, fit: 'fill' }).png().toBuffer()
    const file = path.join(outputDir, `source-${index + 1}.png`)
    const top = Math.round(450 - transform.lift * height * scale - targetHeight)
    if (top <= 0 || top + targetHeight >= 512) throw error('Canonical rig phase exceeds the declared canvas')
    await sharp({ create: { width: 512, height: 512, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).composite([{ input: posed, left: Math.round((512 - targetWidth) / 2), top }]).png().toFile(file)
    framePaths.push(file)
  }
  if (needsPose) {
    // Provider keyframe paths are reused by retries; retain the exact bytes
    // consumed by this candidate for independent restore and package export.
    const retainedPosePath = path.join(outputDir, 'pose-source.png')
    fs.writeFileSync(retainedPosePath, poseBytes, { flag: 'wx' })
    retainedPoseReference = { relativePath: relative(dataDir, retainedPosePath), sha256: hash(poseBytes) }
  }
  const preserveSourceCoordinates = action.actionId === 'running' || action.actionId === 'review'
  const normalized = await processFrameSequence({ framePaths, outputDir: path.join(outputDir, 'normalized'), canvasWidth: 512, canvasHeight: 512, backgroundMode: 'source-alpha', anchorPolicy: isGait ? 'action-relative-root-v1' : action.anchorPolicy, targetStandingHeightRatio: (Number(profile.runtimeStandingHeightPx) || 92) / (Number(profile.runtimeCell?.height) || 128), preserveSourceCoordinates, signal })
  canceled(signal)
  const processed = await createVideoCandidateArtifacts({ processed: normalized, outputDir: path.join(outputDir, 'artifacts'), layout: action.layout, expectedFrameCount: driver.frameCount, characterClass })
  const temporalQuality = analyzeTemporalQuality({ frames: normalized.normalizedFrameMetrics, loop: driver.loop })
  // Transparent compositing rounds some partially transparent RGB channels.
  // Bind both complete representations rather than comparing a cropped padded
  // frame with the pre-composite pixels or ignoring their transparent borders.
  const runtimeFrames = await Promise.all(processed.frames.map(async frame => ({ relativePath: relative(dataDir, frame.path), sha256: frame.sha256, pixelSha256: hash(await sharp(frame.path).ensureAlpha().raw().toBuffer()), paddedPixelSha256: hash(await paddedFramePixels(frame.path)) })))
  const manifest = {
    version: 1, renderer: RENDERER, actionId: action.actionId,
    source: { relativePath: canonical.relativePath, sha256: canonical.sha256, width: info.width, height: info.height, bounds: canonicalBounds },
    ...(needsPose ? { poseReference: retainedPoseReference } : {}),
    ...(retainedPeakReference ? { peakReference: retainedPeakReference } : {}),
    rig: isGait ? gaitRig : workingRig || (action.actionId === 'review'
      ? { type: RIG_TYPE_BY_ACTION[action.actionId], pivotX: 0.5, pivotHeightRatio: 0.55, blendEndHeightRatio: 0.44, blendHeightRatio: 0.24, interpolation: 'premultiplied-bilinear', inverseIterations: 4 }
      : { type: RIG_TYPE_BY_ACTION[action.actionId], splitY: b.minY + split, assemblyPadding: 0 }),
    driver, transforms,
    sourceFrames: framePaths.map(file => ({ relativePath: relative(dataDir, file), sha256: fileHash(file) })), runtimeFrames,
    processed: {
      ...Object.fromEntries(['rawSheet', 'processedSheet', 'contactSheet', 'gif'].map(role => [role, recordedFile(dataDir, processed[role])])),
      reviewFrames: processed.reviewFrames.map(frame => ({ index: frame.index, ...recordedFile(dataDir, frame) })),
      metrics: processed.metrics
    },
    temporalQuality
  }
  const manifestPath = path.join(outputDir, 'rig-manifest.json')
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n')
  canceled(signal)
  return { processed, temporalQuality, driver, manifestPath, ...(retainedPoseReference ? { poseReference: retainedPoseReference } : {}), ...(retainedPeakReference ? { peakReference: retainedPeakReference } : {}), provenance: { kind: 'canonical-rig', renderer: RENDERER, canonicalSha256: canonical.sha256, motionDriverSha256: driver.sha256, manifest: { relativePath: relative(dataDir, manifestPath), sha256: fileHash(manifestPath) } } }
}

const readCanonicalRigManifest = ({ dataDir, provenance, actionId, canonicalSha256 }) => {
  dataDir = fs.realpathSync(dataDir)
  provenance = normalizeRigProvenance(provenance)
  if (!provenance) throw error('Official rig row requires canonical rig provenance')
  if (canonicalSha256 && canonicalSha256 !== provenance.canonicalSha256) throw error('Canonical rig does not belong to the accepted canonical')
  const manifestPath = inside(dataDir, provenance.manifest?.relativePath)
  if (fs.statSync(manifestPath).size > 256 * 1024) throw error('Canonical rig manifest is too large')
  if (fileHash(manifestPath) !== provenance.manifest?.sha256) throw error('Canonical rig manifest hash mismatch')
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
  if (manifest.version !== 1 || manifest.renderer !== RENDERER || (actionId && manifest.actionId !== actionId) || !supportsCanonicalRig({ actionId: manifest.actionId })) throw error('Canonical rig manifest action or renderer mismatch')
  if (fileHash(inside(dataDir, manifest.source.relativePath)) !== provenance.canonicalSha256 || manifest.source.sha256 !== provenance.canonicalSha256) throw error('Canonical rig source hash mismatch')
  if ((manifest.poseReference || ['running-right', 'running', 'review'].includes(manifest.actionId)) && (!manifest.poseReference || !/^[a-f0-9]{64}$/.test(String(manifest.poseReference.sha256 || '')) || fileHash(inside(dataDir, manifest.poseReference.relativePath)) !== manifest.poseReference.sha256)) throw error('Canonical rig pose source hash mismatch')
  if (manifest.rig?.type === 'prepared-work-motion' || manifest.rig?.type === 'prepared-jump-motion' || manifest.peakReference) {
    const work = manifest.actionId === 'running'
    const expectedType = work ? 'prepared-work-motion' : 'prepared-jump-motion'
    if (!['running', 'jumping'].includes(manifest.actionId) || manifest.rig?.type !== expectedType || !manifest.peakReference || !/^[a-f0-9]{64}$/.test(String(manifest.peakReference.sha256 || '')) || fileHash(inside(dataDir, manifest.peakReference.relativePath)) !== manifest.peakReference.sha256) throw error('Canonical rig peak source hash mismatch')
    const expectedPoses = work ? ['contact', 'lift', 'contact', 'lift', 'contact', 'contact'] : ['crouch', 'crouch', 'apex', 'apex', 'crouch']
    if (manifest.peakReference.sha256 === manifest.poseReference.sha256 || JSON.stringify(manifest.transforms?.map(t => t.pose)) !== JSON.stringify(expectedPoses)) throw error('Canonical rig prepared motion sequence mismatch')
  }
  const driver = createMotionDriver(manifest.driver)
  if (driver.sha256 !== manifest.driver.sha256 || driver.sha256 !== provenance.motionDriverSha256) throw error('Canonical rig motion driver hash mismatch')
  if (manifest.runtimeFrames?.length !== driver.frameCount || manifest.sourceFrames?.length !== driver.frameCount || manifest.processed?.reviewFrames?.length !== driver.frameCount) throw error('Canonical rig frame count mismatch')
  for (const file of [manifest.source, ...manifest.runtimeFrames, ...manifest.sourceFrames, ...processedFiles(manifest.processed)]) {
    if (!file || !/^[a-f0-9]{64}$/.test(file.sha256) || fileHash(inside(dataDir, file.relativePath)) !== file.sha256) throw error('Canonical rig retained frame or artifact hash mismatch')
  }
  return manifest
}

const validateCanonicalRigRow = async ({ dataDir, provenance, frames, actionId, canonicalSha256 }) => {
  dataDir = fs.realpathSync(dataDir)
  const manifest = readCanonicalRigManifest({ dataDir, provenance, actionId, canonicalSha256 })
  if (!Array.isArray(frames) || frames.length !== manifest.driver.frameCount) throw error('Canonical rig frame count mismatch')
  for (const [index, frame] of frames.entries()) {
    const recorded = manifest.runtimeFrames[index]
    const framePath = frame.path || inside(dataDir, frame.relativePath)
    const actualPath = inside(dataDir, relative(dataDir, fs.realpathSync(framePath)))
    const metadata = await sharp(actualPath).metadata()
    let expectedPixelHash = recorded.pixelSha256
    if (metadata.width === 192 && metadata.height === 208) expectedPixelHash = recorded.paddedPixelSha256
    else if (metadata.width !== 128 || metadata.height !== 128) throw error('Canonical rig runtime frame dimensions mismatch')
    if (hash(await sharp(actualPath).ensureAlpha().raw().toBuffer()) !== expectedPixelHash) throw error('Canonical rig runtime frame pixel mismatch')
  }
  return manifest
}

const restoreCanonicalRigCandidate = async ({ dataDir, provenance, actionId, canonicalSha256 }) => {
  const manifest = readCanonicalRigManifest({ dataDir, provenance, actionId, canonicalSha256 })
  const file = entry => ({ ...entry, path: inside(dataDir, entry.relativePath) })
  const frames = manifest.runtimeFrames.map((entry, index) => ({ ...file(entry), index }))
  await validateCanonicalRigRow({ dataDir, provenance, frames, actionId, canonicalSha256 })
  return {
    processed: {
      ...Object.fromEntries(['rawSheet', 'processedSheet', 'contactSheet', 'gif'].map(role => [role, file(manifest.processed[role])])),
      frames, reviewFrames: manifest.processed.reviewFrames.map(file), metrics: manifest.processed.metrics
    },
    temporalQuality: manifest.temporalQuality
  }
}

const exportCanonicalRigEvidence = async ({ dataDir, outputDir, provenance, frames, actionId, canonicalSha256 }) => {
  dataDir = fs.realpathSync(dataDir)
  const manifest = await validateCanonicalRigRow({ dataDir, provenance, frames, actionId, canonicalSha256 })
  fs.mkdirSync(outputDir, { recursive: true })
  const rowFrames = frames.map(frame => {
    const framePath = inside(dataDir, relative(dataDir, fs.realpathSync(frame.path || inside(dataDir, frame.relativePath))))
    return { relativePath: relative(dataDir, framePath), sha256: fileHash(framePath) }
  })
  const files = [provenance.manifest, manifest.source, ...(manifest.poseReference ? [manifest.poseReference] : []), ...(manifest.peakReference ? [manifest.peakReference] : []), ...manifest.sourceFrames, ...manifest.runtimeFrames, ...processedFiles(manifest.processed), ...rowFrames]
  for (const entry of files) {
    const source = inside(dataDir, entry.relativePath)
    const target = inside(outputDir, entry.relativePath)
    if (source === target) throw error('Rig evidence export must have an independent output root')
    fs.mkdirSync(path.dirname(target), { recursive: true })
    fs.copyFileSync(source, target)
    if (fileHash(target) !== entry.sha256) throw error('Canonical rig export hash mismatch')
  }
  return { manifest: provenance.manifest, rowFrames, fileCount: new Set(files.map(file => file.relativePath)).size }
}
module.exports = { renderCanonicalSupportRig, supportsCanonicalRig, validateCanonicalRigRow, normalizeRigProvenance, readCanonicalRigManifest, restoreCanonicalRigCandidate, exportCanonicalRigEvidence }
