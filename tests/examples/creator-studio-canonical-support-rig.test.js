const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const crypto = require('node:crypto')
const sharp = require('sharp')
const { execFileSync, spawnSync } = require('node:child_process')
const { processFrameSequence } = require('../../examples/plugins/creator-studio/lib/video-matte-pipeline')
const rigModule = () => require('../../examples/plugins/creator-studio/lib/canonical-support-rig')
const renderCanonicalSupportRig = options => rigModule().renderCanonicalSupportRig(options)
const validateCanonicalRigRow = options => rigModule().validateCanonicalRigRow(options)
const { analyzeSpriteCandidate } = require('../../examples/plugins/creator-studio/lib/sprite-candidate-qa')
const hash = bytes => crypto.createHash('sha256').update(bytes).digest('hex')
const fixture = async () => {
  const dataDir = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'openpet-support-rig-'))
  const canonicalPath = path.join(dataDir, 'canonical.png')
  const image = Buffer.from('<svg width="300" height="320"><defs><linearGradient id="g"><stop stop-color="#12ff4d"/><stop offset="1" stop-color="#ffe44d"/></linearGradient></defs><ellipse cx="150" cy="150" rx="90" ry="115" fill="url(#g)" stroke="#392310" stroke-width="5"/><path d="M105 245 L95 275 L122 275 L132 246 M165 246 L175 275 L200 275 L193 245" fill="#f78528" stroke="#392310" stroke-width="4"/><circle cx="119" cy="110" r="9" fill="#392310"/><circle cx="175" cy="110" r="9" fill="#392310"/></svg>')
  await sharp(image).png().toFile(canonicalPath)
  return { dataDir, canonical: { relativePath: 'canonical.png', sha256: hash(fs.readFileSync(canonicalPath)) }, action: { actionId: 'jumping', anchorPolicy: 'action-relative-root-v1', frameCount: 5, layout: { columns: 3, rows: 2 } }, profile: { runtimeStandingHeightPx: 92, runtimeCell: { width: 128, height: 128 } }, outputRelativeDir: 'candidates/jump-one' }
}

test('source-alpha normalization preserves visible green source pixels', async () => {
  const f = await fixture()
  await sharp({ create: { width: 32, height: 32, channels: 4, background: '#12ff4d' } }).png().toFile(path.join(f.dataDir, 'canonical.png'))
  const result = await processFrameSequence({ framePaths: [path.join(f.dataDir, 'canonical.png')], outputDir: path.join(f.dataDir, 'alpha'), canvasWidth: 512, canvasHeight: 512, backgroundMode: 'source-alpha' })
  const source = await sharp(path.join(f.dataDir, 'canonical.png')).ensureAlpha().raw().toBuffer()
  const alpha = await sharp(result.alphaFrames[0].path).ensureAlpha().raw().toBuffer()
  assert.deepEqual(alpha, source)
})

test('support rig creates auditable five-phase source-faithful jumping with unchanged QA', async () => {
  const f = await fixture()
  const result = await renderCanonicalSupportRig(f)
  assert.equal(result.provenance.kind, 'canonical-rig')
  assert.equal(result.processed.frames.length, 5)
  assert.equal(new Set(result.processed.frames.map(frame => frame.sha256)).size, 5)
  const manifest = JSON.parse(fs.readFileSync(path.join(f.dataDir, result.provenance.manifest.relativePath)))
  assert.equal(manifest.source.sha256, f.canonical.sha256)
  assert.deepEqual(manifest.transforms.map(t => t.phase), ['anticipation', 'takeoff', 'airborne-peak', 'landing', 'grounded-recovery'])
  assert.ok(manifest.rig.splitY > manifest.source.bounds.minY)
  assert.equal(result.temporalQuality.ok, true, JSON.stringify(result.temporalQuality))
  const qa = analyzeSpriteCandidate({ actionId: 'jumping', rawMetrics: result.processed.metrics, profile: f.profile, actionPolicy: f.action })
  assert.equal(qa.ok, true, JSON.stringify(qa))
  assert.ok(qa.metrics.jumpExcursion >= 0.08)
  await validateCanonicalRigRow({ dataDir: f.dataDir, provenance: result.provenance, frames: result.processed.frames, actionId: 'jumping' })
  const again = await renderCanonicalSupportRig({ ...f, outputRelativeDir: 'candidates/jump-two' })
  assert.deepEqual(again.processed.frames.map(frame => frame.sha256), result.processed.frames.map(frame => frame.sha256))
})

test('jump rig sequences approved crouch and apex sources without deforming the character body', async () => {
  const f = await fixture()
  const original = await renderCanonicalSupportRig(f)
  const posePath = path.join(f.dataDir, 'crouch.png')
  const apexPath = path.join(f.dataDir, 'apex.png')
  await sharp(Buffer.from('<svg width="300" height="320"><ellipse cx="150" cy="180" rx="100" ry="80" fill="#4477dd"/><path d="M70 230 L60 275 L100 275 L110 230 M190 230 L200 275 L240 275 L230 230" fill="#ffeedd"/></svg>')).png().toFile(posePath)
  await sharp(Buffer.from('<svg width="300" height="320"><ellipse cx="150" cy="145" rx="90" ry="90" fill="#4477dd"/><path d="M80 200 L65 170 L95 160 L115 200 M185 200 L205 165 L230 175 L215 210" fill="#ffeedd"/></svg>')).png().toFile(apexPath)
  const poseReference = { relativePath: 'crouch.png', sha256: hash(fs.readFileSync(posePath)) }
  const peakReference = { relativePath: 'apex.png', sha256: hash(fs.readFileSync(apexPath)) }
  const result = await renderCanonicalSupportRig({ ...f, poseReference, peakReference, outputRelativeDir: 'candidates/prepared-jump' })
  assert.notDeepEqual(result.processed.frames.map(frame => frame.sha256), original.processed.frames.map(frame => frame.sha256), 'prepared crouch must replace the canonical greeting pose')
  assert.equal(result.provenance.canonicalSha256, f.canonical.sha256)
  const manifest = JSON.parse(fs.readFileSync(result.manifestPath))
  assert.equal(manifest.source.sha256, f.canonical.sha256)
  assert.equal(manifest.poseReference.sha256, poseReference.sha256)
  assert.equal(manifest.peakReference.sha256, peakReference.sha256)
  assert.equal(manifest.rig.type, 'prepared-jump-motion')
  assert.deepEqual(manifest.transforms.map(frame => frame.pose), ['crouch', 'crouch', 'apex', 'apex', 'crouch'])
  assert.equal(manifest.rig.interpolation, 'whole-pose-translation')
  assert.notEqual(manifest.poseReference.relativePath, poseReference.relativePath)
  assert.equal(result.temporalQuality.ok, true)
  assert.equal(analyzeSpriteCandidate({ actionId: 'jumping', rawMetrics: result.processed.metrics, profile: f.profile, actionPolicy: f.action }).ok, true)
  fs.writeFileSync(posePath, 'later retry overwrote shared pose input')
  await validateCanonicalRigRow({ dataDir: f.dataDir, provenance: result.provenance, frames: result.processed.frames, actionId: 'jumping', canonicalSha256: f.canonical.sha256 })
  const exportDir = path.join(f.dataDir, 'export-prepared-jump')
  await rigModule().exportCanonicalRigEvidence({ dataDir: f.dataDir, outputDir: exportDir, provenance: result.provenance, frames: result.processed.frames, actionId: 'jumping' })
  assert.equal(hash(fs.readFileSync(path.join(exportDir, manifest.poseReference.relativePath))), poseReference.sha256)
  assert.equal(hash(fs.readFileSync(path.join(exportDir, manifest.peakReference.relativePath))), peakReference.sha256)
  fs.appendFileSync(path.join(f.dataDir, manifest.poseReference.relativePath), 'tampered')
  await assert.rejects(validateCanonicalRigRow({ dataDir: f.dataDir, provenance: result.provenance, frames: result.processed.frames, actionId: 'jumping' }), /pose.*hash/)
})

test('support rig validates identity, supported anatomy/action and cancellation before creating output', async () => {
  const f = await fixture()
  await assert.rejects(renderCanonicalSupportRig({ ...f, canonical: { ...f.canonical, sha256: '0'.repeat(64) } }), { code: 'canonical_rig_source_mismatch' })
  await assert.rejects(renderCanonicalSupportRig({ ...f, characterClass: 'floating-character' }), { code: 'canonical_rig_unsupported' })
  await assert.rejects(renderCanonicalSupportRig({ ...f, action: { ...f.action, actionId: 'running-left' } }), { code: 'canonical_rig_unsupported' })
  const reason = new Error('user canceled')
  await assert.rejects(renderCanonicalSupportRig({ ...f, signal: AbortSignal.abort(reason) }), error => error === reason)
  assert.equal(fs.existsSync(path.join(f.dataDir, f.outputRelativeDir)), false)
})

test('support-strip deformation cannot substitute for articulated right-facing locomotion', async () => {
  const f = await fixture()
  const action = { actionId: 'running-right', frameCount: 8, layout: { columns: 4, rows: 2 } }
  await assert.rejects(renderCanonicalSupportRig({ ...f, action }), { code: 'canonical_rig_pose_required' })
  assert.equal(fs.existsSync(path.join(f.dataDir, f.outputRelativeDir)), false)
})

test('articulated gait binds a separate side pose, exchanges feet and exports its full source evidence', async () => {
  const f = await fixture()
  const posePath = path.join(f.dataDir, 'side-pose.png')
  await sharp(Buffer.from('<svg width="300" height="340"><ellipse cx="150" cy="150" rx="88" ry="112" fill="#ffe45d" stroke="#42250d" stroke-width="7"/><ellipse cx="100" cy="283" rx="25" ry="14" fill="#ff9447" stroke="#42250d" stroke-width="7"/><ellipse cx="204" cy="273" rx="25" ry="14" fill="#ff9447" stroke="#42250d" stroke-width="7"/><circle cx="186" cy="100" r="10" fill="#42250d"/><path d="M224 125 L250 139 L225 150Z" fill="#ff9447" stroke="#42250d" stroke-width="6"/></svg>')).png().toFile(posePath)
  const poseReference = { relativePath: 'side-pose.png', sha256: hash(fs.readFileSync(posePath)) }
  const action = { actionId: 'running-right', anchorPolicy: 'action-relative-root-v1', frameCount: 8, layout: { columns: 4, rows: 2 } }
  const result = await renderCanonicalSupportRig({ ...f, action, poseReference })
  const manifest = JSON.parse(fs.readFileSync(result.manifestPath))
  assert.equal(manifest.rig.type, 'articulated-biped-gait')
  assert.equal(manifest.poseReference.sha256, poseReference.sha256)
  assert.notEqual(manifest.poseReference.relativePath, poseReference.relativePath)
  assert.equal(manifest.poseReference.relativePath, `${f.outputRelativeDir}/pose-source.png`)
  assert.equal(result.processed.frames.length, 8)
  assert.equal(new Set(result.processed.frames.map(frame => frame.sha256)).size, 8)
  assert.ok(manifest.transforms[0].legs[0].x > manifest.transforms[0].legs[1].x)
  assert.ok(manifest.transforms[4].legs[0].x < manifest.transforms[4].legs[1].x)
  assert.equal(result.temporalQuality.ok, true)
  assert.equal(analyzeSpriteCandidate({ actionId: action.actionId, rawMetrics: result.processed.metrics, profile: f.profile, actionPolicy: action }).ok, true)
  const auditRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-gait-export-'))
  await rigModule().exportCanonicalRigEvidence({ dataDir: f.dataDir, outputDir: auditRoot, provenance: result.provenance, frames: result.processed.frames, actionId: action.actionId })
  assert.equal(hash(fs.readFileSync(path.join(auditRoot, manifest.poseReference.relativePath))), poseReference.sha256)
  // A later generated keyframe overwrites the shared input path. Retained rigs
  // must keep their own verified source and remain independently exportable.
  fs.writeFileSync(posePath, 'replacement from a later Provider attempt')
  await validateCanonicalRigRow({ dataDir: f.dataDir, provenance: result.provenance, frames: result.processed.frames, actionId: action.actionId })
  const afterRetryExport = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-gait-retry-export-'))
  await rigModule().exportCanonicalRigEvidence({ dataDir: f.dataDir, outputDir: afterRetryExport, provenance: result.provenance, frames: result.processed.frames, actionId: action.actionId })
  assert.equal(hash(fs.readFileSync(path.join(afterRetryExport, manifest.poseReference.relativePath))), poseReference.sha256)
  fs.appendFileSync(path.join(f.dataDir, manifest.poseReference.relativePath), 'changed')
  await assert.rejects(validateCanonicalRigRow({ dataDir: f.dataDir, provenance: result.provenance, frames: result.processed.frames, actionId: action.actionId }), /pose.*hash/)

  await assert.rejects(renderCanonicalSupportRig({ ...f, action, poseReference: { ...poseReference, sha256: '0'.repeat(64) }, outputRelativeDir: 'invalid-pose' }), /pose.*hash/)
  assert.equal(fs.existsSync(path.join(f.dataDir, 'invalid-pose')), false)
})

test('articulated gait rejects unsupported colors and unsafe poses before output', async () => {
  const f = await fixture()
  const posePath = path.join(f.dataDir, 'blue-pose.png')
  await sharp(Buffer.from('<svg width="300" height="340"><ellipse cx="150" cy="150" rx="88" ry="112" fill="#3366aa"/><path d="M100 250V285H125V250 M180 250V280H205V250" fill="#ff9447"/></svg>')).png().toFile(posePath)
  const action = { actionId: 'running-right', frameCount: 8, layout: { columns: 4, rows: 2 } }
  const poseReference = { relativePath: 'blue-pose.png', sha256: hash(fs.readFileSync(posePath)) }
  await assert.rejects(renderCanonicalSupportRig({ ...f, action, poseReference }), { code: 'canonical_rig_unsupported' })
  await assert.rejects(renderCanonicalSupportRig({ ...f, action, poseReference: { ...poseReference, relativePath: '../outside.png' } }), /safe relative/)
  await sharp({ create: { width: 2049, height: 64, channels: 4, background: '#ffe45d' } }).png().toFile(posePath)
  await assert.rejects(renderCanonicalSupportRig({ ...f, action, poseReference: { ...poseReference, sha256: hash(fs.readFileSync(posePath)) } }), /pose dimensions/)
  assert.equal(fs.existsSync(path.join(f.dataDir, f.outputRelativeDir)), false)
})

test('review rig keeps the lower body fixed across six head-only inspection phases', async () => {
  const f = await fixture()
  const action = { actionId: 'review', anchorPolicy: 'action-relative-root-v1', frameCount: 6, layout: { columns: 3, rows: 2 } }
  const result = await renderCanonicalSupportRig({ ...f, action, poseReference: f.canonical })
  assert.equal(result.processed.frames.length, 6)
  const manifest = JSON.parse(fs.readFileSync(result.manifestPath))
  assert.equal(manifest.rig.type, 'continuous-head-inspection')
  assert.deepEqual(manifest.driver.framePlan, require('../../examples/plugins/creator-studio/lib/motion-driver-registry').createMotionDriver({ actionId: 'review' }).framePlan)
  assert.deepEqual(manifest.transforms.map(t => t.phase), ['neutral', 'inspect-left', 'compare-right', 'acknowledge-nod', 'recover', 'neutral-return'])
  const pixels = await Promise.all(manifest.sourceFrames.map(frame => sharp(path.join(f.dataDir, frame.relativePath)).ensureAlpha().raw().toBuffer()))
  assert.deepEqual(pixels[0], pixels[5])
  assert.ok(new Set(pixels.map(hash)).size >= 5)
  for (const frame of pixels.slice(1)) assert.deepEqual(frame.subarray(350 * 512 * 4), pixels[0].subarray(350 * 512 * 4))
  assert.equal(result.temporalQuality.ok, true, JSON.stringify(result.temporalQuality))
  assert.equal(analyzeSpriteCandidate({ actionId: 'review', rawMetrics: result.processed.metrics, profile: f.profile, actionPolicy: action }).ok, true)
  await validateCanonicalRigRow({ dataDir: f.dataDir, provenance: result.provenance, frames: result.processed.frames, actionId: 'review' })
  const subtle = await renderCanonicalSupportRig({ ...f, poseReference: f.canonical, action: { ...action, motionParameters: { intensity: 'subtle' } }, outputRelativeDir: 'candidates/review-subtle' })
  const subtleManifest = JSON.parse(fs.readFileSync(subtle.manifestPath))
  assert.ok(Math.abs(subtleManifest.transforms[1].headTiltDegrees) < Math.abs(manifest.transforms[1].headTiltDegrees))
  assert.notEqual(subtle.processed.frames[1].sha256, result.processed.frames[1].sha256)
})

const workingFixture = async () => {
  const f = await fixture()
  const canonicalPath = path.join(f.dataDir, f.canonical.relativePath)
  await sharp(Buffer.from('<svg width="300" height="340"><defs><linearGradient id="body" x2="0" y2="1"><stop stop-color="#ffed73"/><stop offset="1" stop-color="#edbc35"/></linearGradient></defs><path d="M90 148 C55 90 80 30 150 30 C220 30 245 90 210 148 C220 172 236 207 220 250 Q150 290 80 250 C64 207 80 172 90 148Z" fill="url(#body)" stroke="#392310" stroke-width="6"/><path d="M90 156 Q48 181 55 215 Q67 237 96 179 M210 156 Q252 181 245 215 Q233 237 204 179" fill="#ffe76b" stroke="#392310" stroke-width="6" stroke-linecap="round"/><ellipse cx="150" cy="220" rx="44" ry="37" fill="#fff5cc"/><circle cx="119" cy="104" r="9" fill="#392310"/><circle cx="181" cy="104" r="9" fill="#392310"/><path d="M139 126 Q150 145 161 126Z" fill="#f58b33" stroke="#392310" stroke-width="4"/><path d="M105 265 L95 291 L125 291 L132 265 M168 265 L175 291 L205 291 L195 265" fill="#f78528" stroke="#392310" stroke-width="4"/></svg>')).png().toFile(canonicalPath)
  const posePath = path.join(f.dataDir, 'work-pose.png')
  const posed = fs.readFileSync(canonicalPath)
  await sharp(posed).composite([{ input: Buffer.from('<svg width="300" height="340"><path d="M90 160 Q135 178 126 210 Q110 218 72 200 M210 160 Q165 178 174 210 Q190 218 228 200" fill="#ffe76b" stroke="#392310" stroke-width="6" stroke-linecap="round"/></svg>') }]).png().toFile(posePath)
  return { ...f, canonical: { ...f.canonical, sha256: hash(fs.readFileSync(canonicalPath)) }, poseReference: { relativePath: 'work-pose.png', sha256: hash(fs.readFileSync(posePath)) }, action: { actionId: 'running', anchorPolicy: 'action-relative-root-v1', frameCount: 6, layout: { columns: 3, rows: 2 } }, outputRelativeDir: 'candidates/work-left' }
}

test('work rig requires an independently prepared engaged pose before rendering', async () => {
  const f = await workingFixture()
  await assert.rejects(renderCanonicalSupportRig({ ...f, poseReference: undefined }), { code: 'canonical_rig_pose_required' })
  await assert.rejects(renderCanonicalSupportRig({ ...f, poseReference: { ...f.poseReference, sha256: '0'.repeat(64) } }), /pose.*hash/)
  assert.equal(fs.existsSync(path.join(f.dataDir, f.outputRelativeDir)), false)
})

test('prepared work sequence binds two immutable poses, repeats two taps and exports independently', async () => {
  const f = await workingFixture()
  const peakPath = path.join(f.dataDir, 'lift.png')
  await sharp(path.join(f.dataDir, f.poseReference.relativePath)).composite([{ input: Buffer.from('<svg width="300" height="340"><circle cx="100" cy="174" r="14" fill="#aa4411"/></svg>') }]).png().toFile(peakPath)
  const peakReference = { relativePath: 'lift.png', sha256: hash(fs.readFileSync(peakPath)) }
  const result = await renderCanonicalSupportRig({ ...f, peakReference })
  const manifest = JSON.parse(fs.readFileSync(result.manifestPath))
  assert.equal(manifest.rig.type, 'prepared-work-motion')
  assert.equal(manifest.peakReference.sha256, peakReference.sha256)
  assert.notEqual(manifest.peakReference.relativePath, peakReference.relativePath)
  assert.deepEqual(manifest.transforms.map(t => t.pose), ['contact', 'lift', 'contact', 'lift', 'contact', 'contact'])
  const frames = result.processed.frames.map(frame => frame.sha256)
  assert.equal(new Set(frames).size, 2)
  assert.equal(frames[0], frames[2])
  assert.equal(frames[0], frames[4])
  assert.equal(frames[0], frames[5])
  assert.equal(frames[1], frames[3])
  assert.notEqual(frames[0], frames[1])
  const exportDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-work-motion-export-'))
  const args = { dataDir: f.dataDir, provenance: result.provenance, frames: result.processed.frames, actionId: 'running' }
  const exported = await rigModule().exportCanonicalRigEvidence({ ...args, outputDir: exportDir })
  fs.writeFileSync(peakPath, 'next generation overwrote its temporary peak')
  await validateCanonicalRigRow(args)
  await validateCanonicalRigRow({ ...args, dataDir: exportDir, frames: exported.rowFrames })
  fs.writeFileSync(path.join(f.dataDir, manifest.peakReference.relativePath), 'altered retained peak')
  await assert.rejects(validateCanonicalRigRow(args), /peak.*hash/)
})

test('prepared work sequence rejects an identical or mismatched peak and cannot apply to another action', async () => {
  const f = await workingFixture()
  await assert.rejects(renderCanonicalSupportRig({ ...f, peakReference: f.poseReference }), /distinct/)
  await assert.rejects(renderCanonicalSupportRig({ ...f, peakReference: { ...f.poseReference, sha256: '0'.repeat(64) } }), /peak.*hash/)
  await assert.rejects(renderCanonicalSupportRig({ ...f, action: { ...f.action, actionId: 'review' }, peakReference: f.poseReference }), /unsupported/)
  const differentAspect = path.join(f.dataDir, 'peak-wide.png')
  await sharp(path.join(f.dataDir, f.poseReference.relativePath)).resize(400, 340).png().toFile(differentAspect)
  await assert.rejects(renderCanonicalSupportRig({ ...f, peakReference: { relativePath: 'peak-wide.png', sha256: hash(fs.readFileSync(differentAspect)) } }), /aspect ratio/)
  assert.equal(fs.existsSync(path.join(f.dataDir, f.outputRelativeDir)), false)
})

test('prepared work registers independent framing with bounded uniform scaling and a shared baseline', async () => {
  const f = await workingFixture()
  const { measureBodyMask } = require('../../examples/plugins/creator-studio/lib/character-scale-profile')
  const measure = async input => {
    const { data, info } = await sharp(input).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
    return measureBodyMask({ data, width: info.width, height: info.height }).bodyBounds
  }
  const contactPath = path.join(f.dataDir, f.poseReference.relativePath)
  const contactBytes = fs.readFileSync(contactPath)
  const bounds = await measure(contactBytes)
  const width = bounds.maxX - bounds.minX + 1, height = bounds.maxY - bounds.minY + 1
  const makePeak = async (factor, name) => {
    const targetWidth = Math.round(width * factor), targetHeight = Math.round(height * factor)
    const body = await sharp(contactBytes).extract({ left: bounds.minX, top: bounds.minY, width, height }).resize(targetWidth, targetHeight).png().toBuffer()
    const file = path.join(f.dataDir, name)
    await sharp({ create: { width: 300, height: 340, channels: 4, background: '#00000000' } })
      .composite([{ input: body, left: Math.round((300 - targetWidth) / 2), top: 330 - targetHeight }]).png().toFile(file)
    return { relativePath: name, sha256: hash(fs.readFileSync(file)) }
  }
  const peakReference = await makePeak(1.16, 'enlarged-lift.png')
  const result = await renderCanonicalSupportRig({ ...f, peakReference })
  const manifest = JSON.parse(fs.readFileSync(result.manifestPath))
  const actual = await Promise.all(manifest.sourceFrames.map(frame => measure(path.join(f.dataDir, frame.relativePath))))
  const heights = actual.map(b => b.maxY - b.minY + 1)
  assert.ok(Math.max(...heights) - Math.min(...heights) <= 1, JSON.stringify(heights))
  assert.equal(new Set(actual.map(b => b.maxY)).size, 1)
  assert.equal(manifest.rig.registration.policy, 'subject-height-and-baseline-v1')
  assert.ok(manifest.rig.registration.scales.lift < manifest.rig.registration.scales.contact)
  assert.ok(Math.abs(manifest.rig.registration.scales.lift / manifest.rig.registration.scales.contact - 1 / 1.16) < 0.01)
  assert.equal(manifest.rig.registration.baseline, 450)
  assert.equal(hash(fs.readFileSync(contactPath)), f.poseReference.sha256)
  assert.equal(hash(fs.readFileSync(path.join(f.dataDir, peakReference.relativePath))), peakReference.sha256)
  const qa = analyzeSpriteCandidate({ actionId: 'running', rawMetrics: result.processed.metrics, profile: f.profile, actionPolicy: f.action })
  assert.equal(qa.failures.includes('body-scale-variance-high'), false, JSON.stringify(qa))
  await validateCanonicalRigRow({ dataDir: f.dataDir, provenance: result.provenance, frames: result.processed.frames, actionId: 'running' })
  const excessivePeak = await makePeak(0.6, 'undersized-lift.png')
  const outputRelativeDir = 'candidates/excessive-work-correction'
  await assert.rejects(renderCanonicalSupportRig({ ...f, peakReference: excessivePeak, outputRelativeDir }), /registration.*correction/)
  assert.equal(fs.existsSync(path.join(f.dataDir, outputRelativeDir)), false)
})

test('work rig renders two lead-side beats while preserving the face, opposite side and grounded feet', async () => {
  const f = await workingFixture()
  const result = await renderCanonicalSupportRig(f)
  const manifest = JSON.parse(fs.readFileSync(result.manifestPath))
  assert.equal(manifest.rig.type, 'continuous-side-work')
  assert.equal(manifest.driver.actionId, 'running')
  assert.equal(manifest.driver.frameCount, 6)
  assert.deepEqual(manifest.transforms.map(t => t.phase), ['neutral', 'engage', 'work-peak-a', 'recover-working', 'work-peak-b', 'neutral-return'])
  const pixels = await Promise.all(manifest.sourceFrames.map(frame => sharp(path.join(f.dataDir, frame.relativePath)).ensureAlpha().raw().toBuffer()))
  assert.deepEqual(pixels[0], pixels[5], 'neutral endpoints must close exactly')
  assert.equal(new Set(pixels.map(hash)).size, 5, 'all four inner work phases must be visible')
  const runtimePixels = await Promise.all(result.processed.frames.map(frame => sharp(frame.path).ensureAlpha().raw().toBuffer()))
  for (const [index, frame] of runtimePixels.slice(1, 5).entries()) {
    let changedPixels = 0
    for (let offset = 0; offset < frame.length; offset += 4) {
      // Ignore tiny resampling differences. Both downbeats must visibly
      // differ from their preceding raised phase at the actual runtime size.
      let difference = 0
      for (let channel = 0; channel < 4; channel++) difference += Math.abs(frame[offset + channel] - runtimePixels[index][offset + channel])
      if (difference >= 64) changedPixels++
    }
    assert.ok(changedPixels >= 125, `runtime work transition ${index + 1}→${index + 2} must retain a distinct beat at 128px; changed ${changedPixels} pixels`)
  }
  for (const frame of pixels.slice(1)) {
    assert.deepEqual(frame.subarray(0, 220 * 512 * 4), pixels[0].subarray(0, 220 * 512 * 4), 'eyes/head must stay open and unchanged')
    assert.deepEqual(frame.subarray(420 * 512 * 4), pixels[0].subarray(420 * 512 * 4), 'both feet must stay planted')
    for (let y = 0; y < 512; y++) assert.deepEqual(frame.subarray((y * 512 + 256) * 4, (y + 1) * 512 * 4), pixels[0].subarray((y * 512 + 256) * 4, (y + 1) * 512 * 4), 'opposite appendage and central torso must stay fixed')
  }
  assert.ok(manifest.rig.minimumJacobian >= 0.1, 'chest strokes must remain invertible')
  assert.equal(manifest.poseReference.sha256, f.poseReference.sha256)
  assert.notEqual(manifest.poseReference.relativePath, f.poseReference.relativePath)
  assert.ok(manifest.transforms[2].lift < manifest.transforms[1].lift, 'first work peak follows a downward beat')
  assert.ok(manifest.transforms[4].lift < manifest.transforms[3].lift, 'second work peak follows a downward beat')
  assert.equal(result.temporalQuality.ok, true, JSON.stringify(result.temporalQuality))
  assert.equal(analyzeSpriteCandidate({ actionId: 'running', rawMetrics: result.processed.metrics, profile: f.profile, actionPolicy: f.action }).ok, true)
  const rowFrames = await Promise.all(result.processed.frames.map(async (frame, index) => {
    const target = path.join(f.dataDir, `work-row-${index}.png`)
    await sharp({ create: { width: 192, height: 208, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).composite([{ input: frame.path, left: 32, top: 40 }]).png().toFile(target)
    return { path: target, index }
  }))
  const rowQa = await require('../../examples/plugins/creator-studio/lib/full-pet-row-qa').analyzeRowFrames({ actionId: 'running', frames: rowFrames, sourceKind: 'row-strip' })
  assert.equal(rowQa.quality, 'row-real', JSON.stringify(rowQa.errors))
  await validateCanonicalRigRow({ dataDir: f.dataDir, provenance: result.provenance, frames: result.processed.frames, actionId: 'running' })
  const again = await renderCanonicalSupportRig({ ...f, outputRelativeDir: 'candidates/work-again' })
  assert.deepEqual(again.processed.frames.map(frame => frame.sha256), result.processed.frames.map(frame => frame.sha256))
  fs.writeFileSync(path.join(f.dataDir, f.poseReference.relativePath), 'later Provider output')
  await validateCanonicalRigRow({ dataDir: f.dataDir, provenance: result.provenance, frames: result.processed.frames, actionId: 'running' })
  const auditRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-work-export-'))
  await rigModule().exportCanonicalRigEvidence({ dataDir: f.dataDir, outputDir: auditRoot, provenance: result.provenance, frames: result.processed.frames, actionId: 'running' })
  assert.equal(hash(fs.readFileSync(path.join(auditRoot, manifest.poseReference.relativePath))), f.poseReference.sha256)
  fs.appendFileSync(path.join(f.dataDir, manifest.poseReference.relativePath), 'changed')
  await assert.rejects(validateCanonicalRigRow({ dataDir: f.dataDir, provenance: result.provenance, frames: result.processed.frames, actionId: 'running' }), /pose.*hash/)
})

for (const actionId of ['running', 'review']) test(`${actionId} rig normalization preserves its fixed source coordinates instead of recentering moving silhouettes`, async () => {
  const f = await workingFixture()
  const result = await renderCanonicalSupportRig({ ...f, action: { ...f.action, actionId } })
  const pixels = await Promise.all(result.processed.reviewFrames.map(frame => sharp(frame.path).ensureAlpha().raw().toBuffer()))
  for (const frame of pixels.slice(1)) {
    assert.deepEqual(frame.subarray(425 * 512 * 4), pixels[0].subarray(425 * 512 * 4), 'the same planted feet must remain at the same normalized pixels')
    if (actionId === 'running') assert.deepEqual(frame.subarray(0, 200 * 512 * 4), pixels[0].subarray(0, 200 * 512 * 4), 'working limb motion cannot shift the normalized head')
  }
})

test('work rig honors the lead side and intensity in actual source pixels', async () => {
  const f = await workingFixture()
  const changes = []
  for (const leadSide of ['viewer-left', 'viewer-right']) {
    const result = await renderCanonicalSupportRig({ ...f, action: { ...f.action, motionParameters: { leadSide } }, outputRelativeDir: `candidates/${leadSide}` })
    const manifest = JSON.parse(fs.readFileSync(result.manifestPath))
    const read = index => sharp(path.join(f.dataDir, manifest.sourceFrames[index].relativePath)).ensureAlpha().raw().toBuffer()
    const [neutral, active] = await Promise.all([read(0), read(1)])
    let delta = 0, weightedX = 0, count = 0
    for (let i = 0; i < active.length; i += 4) {
      if (active.subarray(i, i + 4).equals(neutral.subarray(i, i + 4))) continue
      const x = (i / 4) % 512
      assert.ok(leadSide === 'viewer-left' ? x < 256 : x >= 256, 'only the selected side may change')
      for (let c = 0; c < 4; c++) delta += Math.abs(active[i + c] - neutral[i + c])
      weightedX += x; count++
    }
    assert.ok(count > 600, 'the working appendage must visibly move')
    changes.push({ leadSide, delta, x: weightedX / count })
    const subtle = await renderCanonicalSupportRig({ ...f, action: { ...f.action, motionParameters: { leadSide, intensity: 'subtle' } }, outputRelativeDir: `candidates/${leadSide}-subtle` })
    const subtleManifest = JSON.parse(fs.readFileSync(subtle.manifestPath))
    assert.ok(subtleManifest.transforms[1].lift < manifest.transforms[1].lift)
    assert.notEqual(subtle.processed.frames[1].sha256, result.processed.frames[1].sha256)
  }
  assert.ok(changes[0].x < 256 && changes[1].x > 256)
  assert.ok(Math.abs(changes[0].delta / changes[1].delta - 1) < 0.08, 'symmetric source anatomy must move comparably on either side')
})

test('registered subtle jumping reduces the rendered motion while retaining its technical gate', async () => {
  const f = await fixture()
  const normal = await renderCanonicalSupportRig(f)
  const subtle = await renderCanonicalSupportRig({ ...f, action: { ...f.action, motionParameters: { intensity: 'subtle' } }, outputRelativeDir: 'candidates/subtle' })
  const normalManifest = JSON.parse(fs.readFileSync(normal.manifestPath))
  const subtleManifest = JSON.parse(fs.readFileSync(subtle.manifestPath))
  assert.ok(subtleManifest.transforms[2].lift < normalManifest.transforms[2].lift)
  assert.ok(subtleManifest.transforms[0].supportScaleY > normalManifest.transforms[0].supportScaleY)
  assert.notEqual(subtle.processed.frames[2].sha256, normal.processed.frames[2].sha256)
  assert.equal(analyzeSpriteCandidate({ actionId: 'jumping', rawMetrics: subtle.processed.metrics, profile: f.profile, actionPolicy: f.action }).ok, true)
})

test('support rig rejects escaped input/output and symlinked ancestors', async () => {
  const f = await fixture()
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-rig-outside-'))
  fs.symlinkSync(outside, path.join(f.dataDir, 'escape'), process.platform === 'win32' ? 'junction' : 'dir')
  await assert.rejects(renderCanonicalSupportRig({ ...f, outputRelativeDir: '../escape' }), /inside|relative|escaped/i)
  await assert.rejects(renderCanonicalSupportRig({ ...f, outputRelativeDir: 'escape/output' }), /inside|escaped/i)
  fs.copyFileSync(path.join(f.dataDir, 'canonical.png'), path.join(outside, 'canonical.png'))
  await assert.rejects(renderCanonicalSupportRig({ ...f, canonical: { ...f.canonical, relativePath: 'escape/canonical.png' } }), /inside|escaped/i)
})

test('support rig rejects clipped or oversized identities and stops cancellation during rendering', async () => {
  const f = await fixture()
  await sharp({ create: { width: 64, height: 64, channels: 4, background: '#ffff00' } }).png().toFile(path.join(f.dataDir, 'clipped.png'))
  const clipped = { relativePath: 'clipped.png', sha256: hash(fs.readFileSync(path.join(f.dataDir, 'clipped.png'))) }
  await assert.rejects(renderCanonicalSupportRig({ ...f, canonical: clipped }), /clipped/)
  await sharp({ create: { width: 2049, height: 64, channels: 4, background: '#ffff00' } }).png().toFile(path.join(f.dataDir, 'oversized.png'))
  const oversized = { relativePath: 'oversized.png', sha256: hash(fs.readFileSync(path.join(f.dataDir, 'oversized.png'))) }
  await assert.rejects(renderCanonicalSupportRig({ ...f, canonical: oversized }), /dimensions/)
  const reason = new Error('cancel during pose rendering')
  let checks = 0
  const signal = { throwIfAborted() { if (++checks === 4) throw reason } }
  await assert.rejects(renderCanonicalSupportRig({ ...f, signal }), error => error === reason)
  assert.equal(fs.existsSync(path.join(f.dataDir, f.outputRelativeDir, 'source-1.png')), true)
  assert.equal(fs.existsSync(path.join(f.dataDir, f.outputRelativeDir, 'rig-manifest.json')), false)
})

for (const actionId of ['running', 'review']) test(`${actionId} local rig stops cancellation during inverse sampling without publishing a manifest`, async () => {
  const f = await workingFixture()
  const reason = new Error('cancel inverse sampling')
  let checks = 0
  const signal = { throwIfAborted() { if (++checks === 8) throw reason } }
  await assert.rejects(renderCanonicalSupportRig({ ...f, action: { ...f.action, actionId }, signal }), error => error === reason)
  assert.equal(fs.existsSync(path.join(f.dataDir, f.outputRelativeDir, 'source-1.png')), true)
  assert.equal(fs.existsSync(path.join(f.dataDir, f.outputRelativeDir, 'rig-manifest.json')), false)
})

test('rig evidence rejects source, motion, output-frame, scope and artifact substitutions', async () => {
  const f = await fixture()
  const rig = await renderCanonicalSupportRig(f)
  const { writeCandidateRecord } = require('../../examples/plugins/creator-studio/lib/sprite-candidate-store')
  const candidate = { candidateId: 'rig-one', sha256: rig.processed.rawSheet.sha256, provenance: rig.provenance, artifacts: [{ role: 'rig-manifest', path: rig.manifestPath, sha256: rig.provenance.manifest.sha256 }] }
  assert.throws(() => writeCandidateRecord({ dataDir: f.dataDir, runId: 'run', scope: 'action-review', candidate }), /action/)
  assert.throws(() => writeCandidateRecord({ dataDir: f.dataDir, runId: 'run', scope: 'action-jumping', candidate: { ...candidate, artifacts: [] } }), /manifest artifact/)
  await assert.rejects(validateCanonicalRigRow({ dataDir: f.dataDir, provenance: rig.provenance, frames: rig.processed.frames, actionId: 'jumping', canonicalSha256: '0'.repeat(64) }), /accepted canonical/)
  await assert.rejects(validateCanonicalRigRow({ dataDir: f.dataDir, provenance: { ...rig.provenance, motionDriverSha256: '0'.repeat(64) }, frames: rig.processed.frames, actionId: 'jumping' }), /driver hash/)
  const source = path.join(f.dataDir, f.canonical.relativePath)
  const original = fs.readFileSync(source)
  fs.appendFileSync(source, 'changed')
  await assert.rejects(validateCanonicalRigRow({ dataDir: f.dataDir, provenance: rig.provenance, frames: rig.processed.frames, actionId: 'jumping' }), /source hash/)
  fs.writeFileSync(source, original)
  fs.appendFileSync(rig.processed.frames[0].path, 'changed')
  await assert.rejects(validateCanonicalRigRow({ dataDir: f.dataDir, provenance: rig.provenance, frames: rig.processed.frames, actionId: 'jumping' }), /retained.*hash/)
})

test('rig provenance rejects changed manifest, source, runtime pixels and wrong action', async () => {
  const f = await fixture()
  const result = await renderCanonicalSupportRig(f)
  await assert.rejects(validateCanonicalRigRow({ dataDir: f.dataDir, provenance: result.provenance, frames: result.processed.frames, actionId: 'waving' }), /action/i)
  const tampered = path.join(f.dataDir, 'tampered.png')
  await sharp({ create: { width: 128, height: 128, channels: 4, background: '#ffffff' } }).png().toFile(tampered)
  await assert.rejects(validateCanonicalRigRow({ dataDir: f.dataDir, provenance: result.provenance, frames: [{ ...result.processed.frames[0], path: tampered }, ...result.processed.frames.slice(1)], actionId: 'jumping' }), /frame|pixel/i)
  fs.appendFileSync(path.join(f.dataDir, result.provenance.manifest.relativePath), ' ')
  await assert.rejects(validateCanonicalRigRow({ dataDir: f.dataDir, provenance: result.provenance, frames: result.processed.frames, actionId: 'jumping' }), /hash|manifest/i)
})

test('approved rig coverage keeps its source distinct from Provider rows', () => {
  const { createBasicActionCoverage } = require('../../examples/plugins/creator-studio/lib/full-pet-basic-actions')
  const coverage = createBasicActionCoverage([{ actionId: 'idle', quality: 'row-real' }, { actionId: 'jumping', quality: 'approved-rig' }])
  assert.ok(coverage.availableActionIds.includes('jumping'))
  assert.equal(coverage.rows.find(row => row.actionId === 'jumping').quality, 'approved-rig')
})

test('rig provenance survives candidate records and padded checkpoint reuse, and atlas rejects an unproven rig', async () => {
  const f = await fixture()
  const result = await renderCanonicalSupportRig(f)
  const { writeCandidateRecord } = require('../../examples/plugins/creator-studio/lib/sprite-candidate-store')
  const { writeActionCheckpoint, resolveReusableActionResult } = require('../../examples/plugins/creator-studio/lib/full-pet-action-checkpoints')
  const { buildRealAtlasFromGeneratedImage } = require('../../examples/plugins/creator-studio/lib/real-atlas-builder')
  const record = writeCandidateRecord({ dataDir: f.dataDir, runId: 'rig-pet', scope: 'action-jumping', candidate: { candidateId: 'rig-1', sha256: result.processed.rawSheet.sha256, provenance: result.provenance, artifacts: [{ role: 'rig-manifest', path: result.manifestPath, sha256: result.provenance.manifest.sha256 }] } })
  assert.deepEqual(record.candidate.provenance, result.provenance)
  const frames = []
  for (const [index, frame] of result.processed.frames.entries()) {
    const target = path.join(f.dataDir, `padded-${index}.png`)
    await sharp({ create: { width: 192, height: 208, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).composite([{ input: frame.path, left: 32, top: 40 }]).png().toFile(target)
    frames.push({ index, path: target })
  }
  const checkpoint = writeActionCheckpoint({ dataDir: f.dataDir, runId: 'rig-pet', result: { actionId: 'jumping', ok: true, row: { quality: 'approved-rig', provenance: result.provenance, frames } } })
  const reused = resolveReusableActionResult({ dataDir: f.dataDir, runId: 'rig-pet', actionId: 'jumping' })
  assert.deepEqual(reused.row.provenance, result.provenance)
  await validateCanonicalRigRow({ dataDir: f.dataDir, provenance: checkpoint.row.provenance, frames: reused.row.frames, actionId: 'jumping' })
  const borderTampered = path.join(f.dataDir, 'padded-border-tampered.png')
  await sharp(frames[0].path).composite([{ input: Buffer.from('<svg width="1" height="1"><rect width="1" height="1" fill="red"/></svg>'), left: 0, top: 0 }]).png().toFile(borderTampered)
  await assert.rejects(validateCanonicalRigRow({ dataDir: f.dataDir, provenance: result.provenance, frames: [{ path: borderTampered }, ...frames.slice(1)], actionId: 'jumping' }), /pixel mismatch/)
  const idle = []
  for (let index = 0; index < 6; index++) {
    const target = path.join(f.dataDir, `idle-${index}.png`)
    await sharp(Buffer.from(`<svg width="192" height="208"><ellipse cx="96" cy="115" rx="35" ry="42" fill="#ffcc42"/><rect x="105" y="${80 + index * 2}" width="13" height="20" fill="#391a10"/></svg>`)).png().toFile(target)
    idle.push({ index, path: target })
  }
  const input = { dataDir: f.dataDir, generationResult: { outputs: [{ dataRelativePath: f.canonical.relativePath }] }, outputDir: path.join(f.dataDir, 'package'), qaDir: path.join(f.dataDir, 'qa'), officialRows: [{ actionId: 'idle', quality: 'row-real', frames: idle }, { actionId: 'jumping', quality: 'approved-rig', provenance: result.provenance, frames }] }
  const packaged = await buildRealAtlasFromGeneratedImage(input)
  assert.equal(packaged.basicActions.actionAvailability.jumping.quality, 'approved-rig')
  await assert.rejects(buildRealAtlasFromGeneratedImage({ ...input, outputDir: path.join(f.dataDir, 'invalid-package'), qaDir: path.join(f.dataDir, 'invalid-qa'), officialRows: [input.officialRows[0], { ...input.officialRows[1], provenance: undefined }] }), /provenance/)
})

test('package row resolution retains an older rig only when its evidence still validates', async t => {
  const f = await fixture()
  t.after(() => fs.rmSync(f.dataDir, { recursive: true, force: true }))
  const { resolvePackageActionRows } = require('../../examples/plugins/creator-studio/lib/package-action-rows')
  const { writeActionCheckpoint, readActionCheckpoints } = require('../../examples/plugins/creator-studio/lib/full-pet-action-checkpoints')
  const rig = await renderCanonicalSupportRig(f)
  const runId = 'older-rig'
  const bindings = { planHash: 'a'.repeat(64), canonicalHash: f.canonical.sha256, profileHash: 'b'.repeat(64),
    processorVersion: 4, qualityProfileHash: 'c'.repeat(64) }
  writeActionCheckpoint({ dataDir: f.dataDir, runId, result: {
    actionId: 'jumping', ok: true, bindings,
    row: { actionId: 'jumping', quality: 'approved-rig', provenance: rig.provenance,
      frames: rig.processed.frames.map((frame, frameIndex) => ({ path: frame.path, frameIndex })) }
  } })
  const before = readActionCheckpoints({ dataDir: f.dataDir, runId })
  const input = { dataDir: f.dataDir, runId, plan: { hash: bindings.planHash, actions: [f.action] },
    canonical: f.canonical, profile: { hash: bindings.profileHash }, actionResults: { jumping: { ok: true } },
    processorVersionForAction: () => 5, qualityProfileHash: bindings.qualityProfileHash,
    reprocessCheckpoint: async () => assert.fail('an intact rig does not need image-sheet reprocessing') }
  const [row] = await resolvePackageActionRows(input)
  assert.equal(row.quality, 'approved-rig')
  assert.deepEqual(row.frames.map(frame => frame.path), rig.processed.frames.map(frame => frame.path))
  assert.deepEqual(readActionCheckpoints({ dataDir: f.dataDir, runId }), before)
  fs.appendFileSync(rig.manifestPath, ' ')
  await assert.rejects(resolvePackageActionRows(input), /manifest hash/i)
})

test('retained rig selection preserves audited runtime pixels through host persistence and checkpoint reuse', async () => {
  const f = await fixture()
  const runId = 'rig-selection'
  f.outputRelativeDir = `runs/${runId}/candidates/jumping/candidate-3/rig`
  const rig = await renderCanonicalSupportRig(f)
  const { createQualityFirstHostRuntime } = require('../../examples/plugins/creator-studio/lib/host-model-bridge')
  const { createSpriteAssetPlan } = require('../../examples/plugins/creator-studio/lib/sprite-asset-plan')
  const { writeCandidateRecord } = require('../../examples/plugins/creator-studio/lib/sprite-candidate-store')
  const { readActionCheckpoints } = require('../../examples/plugins/creator-studio/lib/full-pet-action-checkpoints')
  const profileData = { ...f.profile }
  const profile = { ...profileData, hash: hash(JSON.stringify(profileData)) }
  const plan = createSpriteAssetPlan({ version: 1, revision: 1, character: { assetClass: 'grounded-compact-character' }, actions: [{ actionId: 'jumping' }] })
  const run = { runId, input: { referenceImage: { relativePath: f.canonical.relativePath } }, qualityFirst: { scaleProfileHash: profile.hash } }
  const runtime = await createQualityFirstHostRuntime({ dataDir: f.dataDir, run, planOverride: plan })
  const stored = writeCandidateRecord({ dataDir: f.dataDir, runId, scope: 'action-jumping', candidate: { candidateId: 'candidate-3', sha256: rig.processed.rawSheet.sha256, provenance: rig.provenance, artifacts: [{ role: 'raw-sheet', ...rig.processed.rawSheet }, { role: 'rig-manifest', path: rig.manifestPath, sha256: rig.provenance.manifest.sha256 }] } })
  const selected = await runtime.materializeActionCandidate({ actionId: 'jumping', candidate: stored.candidate, canonical: f.canonical, profile })
  assert.deepEqual(selected.selectedCandidate.provenance, rig.provenance)
  assert.deepEqual(selected.selectedCandidate.processed.frames.map(frame => frame.sha256), rig.processed.frames.map(frame => frame.sha256))
  await runtime.persistActionResult({ actionId: 'jumping', result: selected, canonical: f.canonical, profile })
  const checkpoint = readActionCheckpoints({ dataDir: f.dataDir, runId }).actions.jumping
  assert.equal(checkpoint.row.quality, 'approved-rig')
  const resumed = await runtime.runAction({ actionId: 'jumping', canonical: f.canonical, profile })
  assert.equal(resumed.checkpointReused, true)
  await validateCanonicalRigRow({ dataDir: f.dataDir, provenance: checkpoint.row.provenance, frames: resumed.selectedCandidate.processed.frames, actionId: 'jumping' })
})

test('portable rig audit export retains enough evidence to validate without the original Creator directory', async () => {
  const f = await fixture()
  const rig = await renderCanonicalSupportRig(f)
  const outputDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-rig-export-'))
  await rigModule().exportCanonicalRigEvidence({ dataDir: f.dataDir, outputDir, provenance: rig.provenance, frames: rig.processed.frames, actionId: 'jumping' })
  const exported = await validateCanonicalRigRow({ dataDir: outputDir, provenance: rig.provenance, frames: rig.processed.frames.map(frame => ({ relativePath: path.relative(fs.realpathSync(f.dataDir), frame.path) })), actionId: 'jumping' })
  assert.equal(exported.source.sha256, f.canonical.sha256)
  const wrong = { ...rig.provenance, canonicalSha256: '0'.repeat(64) }
  await assert.rejects(rigModule().exportCanonicalRigEvidence({ dataDir: f.dataDir, outputDir, provenance: wrong, frames: rig.processed.frames, actionId: 'jumping' }), /source hash/)
})

test('portable rig export resolves frame paths through a symlink to the Creator directory', async () => {
  const f = await fixture()
  const rig = await renderCanonicalSupportRig(f)
  const exportRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-rig-export-alias-'))
  const alias = path.join(exportRoot, 'creator-link')
  fs.symlinkSync(fs.realpathSync(f.dataDir), alias, 'junction')
  const frames = rig.processed.frames.map(frame => ({
    ...frame,
    path: path.join(alias, path.relative(fs.realpathSync(f.dataDir), fs.realpathSync(frame.path)))
  }))
  const outputDir = path.join(exportRoot, 'exported')

  const exported = await rigModule().exportCanonicalRigEvidence({ dataDir: alias, outputDir, provenance: rig.provenance, frames, actionId: 'jumping' })

  await validateCanonicalRigRow({ dataDir: outputDir, provenance: rig.provenance, frames: exported.rowFrames, actionId: 'jumping' })
  assert.deepEqual(exported.rowFrames.map(frame => frame.sha256), frames.map(frame => frame.sha256))
})

for (const actionId of ['jumping', 'review', 'running', 'running-right']) test(`production host directly adopts ${actionId} video without artistic repair and packages it`, { skip: spawnSync('ffmpeg', ['-version']).status !== 0 || spawnSync('ffprobe', ['-version']).status !== 0 }, async () => {
  const f = actionId === 'running' || actionId === 'review' ? await workingFixture() : await fixture()
  f.action = actionId === 'review' ? { actionId, anchorPolicy: 'action-relative-root-v1', frameCount: 6, layout: { columns: 3, rows: 2 } } : f.action
  const { createQualityFirstHostRuntime } = require('../../examples/plugins/creator-studio/lib/host-model-bridge')
  const { createSpriteAssetPlan } = require('../../examples/plugins/creator-studio/lib/sprite-asset-plan')
  const { invalidateActionCheckpoint, readActionCheckpoints, writeActionCheckpoint } = require('../../examples/plugins/creator-studio/lib/full-pet-action-checkpoints')
  const { archiveCandidateRevision } = require('../../examples/plugins/creator-studio/lib/sprite-candidate-store')
  const runId = `host-rig-repair-${actionId}`
  const plan = createSpriteAssetPlan({ version: 1, revision: 1, character: { assetClass: 'grounded-compact-character' }, actions: [{ actionId: 'idle' }, { actionId }] })
  if (actionId === 'running-right') {
    f.action = { actionId, anchorPolicy: 'compact-grounded-baseline-v1', frameCount: 8, layout: { columns: 4, rows: 2 } }
    const posePath = path.join(f.dataDir, 'side-pose.png')
    await sharp(Buffer.from('<svg width="300" height="340"><ellipse cx="150" cy="150" rx="88" ry="112" fill="#ffe45d" stroke="#42250d" stroke-width="7"/><ellipse cx="100" cy="283" rx="25" ry="14" fill="#ff9447" stroke="#42250d" stroke-width="7"/><ellipse cx="204" cy="273" rx="25" ry="14" fill="#ff9447" stroke="#42250d" stroke-width="7"/><circle cx="186" cy="100" r="10" fill="#42250d"/><path d="M224 125 L250 139 L225 150Z" fill="#ff9447" stroke="#42250d" stroke-width="6"/></svg>')).png().toFile(posePath)
    f.poseReference = { relativePath: 'side-pose.png', sha256: hash(fs.readFileSync(posePath)) }
    // The generated side pose must pass the same identity/composition contract.
    // Use the matching fixture as canonical, keeping it a separate file.
    fs.copyFileSync(posePath, path.join(f.dataDir, f.canonical.relativePath))
    f.canonical.sha256 = f.poseReference.sha256
  }
  const canonicalBytesBeforeVideo = hash(fs.readFileSync(path.join(f.dataDir, f.canonical.relativePath)))
  const fixtureRig = await renderCanonicalSupportRig(f)
  const manifest = JSON.parse(fs.readFileSync(fixtureRig.manifestPath))
  const videoDir = path.join(f.dataDir, 'fixture-video')
  fs.mkdirSync(videoDir)
  for (const [index, frame] of manifest.sourceFrames.entries()) {
    await sharp(path.join(f.dataDir, frame.relativePath)).flatten({ background: '#12ff4d' }).png().toFile(path.join(videoDir, `${index + 1}.png`))
  }
  // State and locomotion cycles exclude their duplicate terminal pose.
  if (['running-right', 'running', 'review'].includes(actionId)) {
    fs.copyFileSync(path.join(videoDir, '1.png'), path.join(videoDir, `${manifest.sourceFrames.length + 1}.png`))
  }
  const videoPath = path.join(videoDir, 'jump.mp4')
  execFileSync('ffmpeg', ['-loglevel', 'error', '-framerate', '5', '-i', path.join(videoDir, '%d.png'), '-c:v', 'mpeg4', '-pix_fmt', 'yuv420p', videoPath])
  const oldFetch = global.fetch
  const oldUrl = process.env.OPENPET_BRIDGE_URL
  const oldToken = process.env.OPENPET_BRIDGE_TOKEN
  process.env.OPENPET_BRIDGE_URL = 'http://127.0.0.1:1'
  process.env.OPENPET_BRIDGE_TOKEN = 'test-only'
  const calls = []
  global.fetch = async (url, request) => {
    const route = new URL(url).pathname
    const payload = JSON.parse(request.body)
    calls.push(route)
    let result
    if (route === '/creator/model-settings') return Response.json({ ok: true, config: { videoGeneration: { hasApiKey: true, model: 'grok-imagine-video-1.5' } } })
    if (route === '/creator/model-image-generate') {
      const relativePath = `${payload.output.dataRelativeDir}/side-pose.png`
      const output = path.join(f.dataDir, relativePath)
      fs.mkdirSync(path.dirname(output), { recursive: true })
      fs.copyFileSync(path.join(f.dataDir, (f.poseReference || f.canonical).relativePath), output)
      result = { outputs: [{ dataRelativePath: relativePath, mimeType: 'image/png', sha256: hash(fs.readFileSync(output)) }] }
    } else if (route === '/creator/model-video-generate') {
      const relativePath = `${payload.output.dataRelativeDir}/${payload.output.fileName}`
      const output = path.join(f.dataDir, relativePath)
      fs.mkdirSync(path.dirname(output), { recursive: true })
      fs.copyFileSync(videoPath, output)
      result = { outputs: [{ dataRelativePath: relativePath, sha256: hash(fs.readFileSync(output)), taskId: `test-video-${calls.length}` }] }
    } else if (route === '/creator/hatch-pet/evaluate') {
      const passed = payload.scope === 'final-package' || payload.board.relativePath.includes('/rig/')
      result = { gate: { ok: passed, outcome: passed ? 'pass' : 'repair', failures: passed ? [] : ['visual-defect-style-drift'] }, evaluation: { scores: { overall: passed ? 96 : 80 } } }
    } else throw new Error(`Unexpected test bridge route: ${route}`)
    return Response.json({ ok: true, result })
  }
  try {
    const profileData = { ...f.profile }
    const profile = { ...profileData, hash: hash(JSON.stringify(profileData)) }
    const run = { runId, petId: 'rig-test', input: { referenceImage: { relativePath: f.canonical.relativePath } } }
    const runtime = await createQualityFirstHostRuntime({ dataDir: f.dataDir, run, planOverride: plan })
    const result = await runtime.runAction({ actionId, canonical: f.canonical, profile })
    assert.equal(result.ok, true, JSON.stringify(result))
    assert.equal(result.selectedCandidate.model, 'grok-imagine-video-1.5')
    assert.equal(result.selectedCandidate.gate.policy, 'video-direct-use-v1')
    assert.equal(calls.filter(route => route === '/creator/model-image-generate').length, 0,
      'video actions use the canonical reference directly without an extra image-model pose generation')
    assert.equal(calls.filter(route => route === '/creator/hatch-pet/evaluate').length, 0,
      'video action candidates must not be sent to the visual evaluator')
    assert.equal(hash(fs.readFileSync(path.join(f.dataDir, f.canonical.relativePath))), canonicalBytesBeforeVideo,
      'video dispatch must leave the canonical image unchanged')
    if (actionId === 'running-right') {
      const mirror = await runtime.mirrorRunningLeft({ source: result })
      assert.equal(mirror.ok, true)
      for (const [index, frame] of mirror.selectedCandidate.processed.frames.entries()) {
        assert.deepEqual(await sharp(frame.path).ensureAlpha().raw().toBuffer(), await sharp(result.selectedCandidate.processed.frames[index].path).flop().ensureAlpha().raw().toBuffer())
      }
      await runtime.persistActionResult({ actionId: 'running-left', result: mirror, canonical: f.canonical, profile })
    }
    const videos = calls.filter(route => route === '/creator/model-video-generate').length
    assert.equal(videos, 1)
    await runtime.persistActionResult({ actionId, result, canonical: f.canonical, profile })
    const before = calls.length
    const resumed = await runtime.runAction({ actionId, canonical: f.canonical, profile })
    assert.equal(resumed.checkpointReused, true)
    assert.equal(calls.length, before)
    const idle = []
    for (let index = 0; index < 6; index++) {
      const target = path.join(f.dataDir, `idle-${index}.png`)
      await sharp(Buffer.from(`<svg width="192" height="208"><ellipse cx="96" cy="115" rx="35" ry="42" fill="#ffcc42"/><rect x="105" y="${80 + index * 2}" width="13" height="20" fill="#391a10"/></svg>`)).png().toFile(target)
      idle.push({ path: target, frameIndex: index })
    }
    const idleCheckpoint = { actionId: 'idle', ok: true,
      bindings: { planHash: plan.hash, canonicalHash: f.canonical.sha256, profileHash: profile.hash,
        processorVersion: runtime.processorVersionForAction('idle'), qualityProfileHash: require('../../examples/plugins/creator-studio/lib/pet-generation-quality-profile').getQualityFirstQualityProfile().hash },
      row: { actionId: 'idle', quality: 'row-real', frames: idle } }
    writeActionCheckpoint({ dataDir: f.dataDir, runId, result: idleCheckpoint })
    const actionResults = { idle: { ok: true }, [actionId]: { ok: true }, ...(actionId === 'running-right' ? { 'running-left': { ok: true } } : {}) }
    const packaged = await runtime.finalizePackage({ canonical: f.canonical, profile, actionResults })
    const metadata = JSON.parse(fs.readFileSync(path.join(f.dataDir, packaged.petJsonRelativePath)))
    assert.equal(calls.filter(route => route === '/creator/hatch-pet/evaluate').length, 0,
      'video finalization must not call the visual evaluator')
    assert.equal(metadata.actionGeneration[actionId].quality, 'video-direct-use')
    if (actionId === 'running-right') {
      assert.equal(metadata.actionGeneration['running-left'].quality, 'approved-mirror')
    }
    if (actionId === 'jumping') {
      const retainedPaths = [packaged.spritesheetRelativePath, packaged.atlasQaRelativePath, packaged.sourceQaRelativePath,
        packaged.petJsonRelativePath, packaged.bundleRelativePath].filter(Boolean)
      const retainedHashes = retainedPaths.map(relativePath => hash(fs.readFileSync(path.join(f.dataDir, relativePath))))
      // Change the next atlas to detect an accidental overwrite, rather than
      // allowing identical deterministic bytes to hide shared output paths.
      await sharp(Buffer.from('<svg width="192" height="208"><ellipse cx="96" cy="115" rx="35" ry="42" fill="#44ccff"/></svg>')).png().toFile(idle[0].path)
      writeActionCheckpoint({ dataDir: f.dataDir, runId, result: idleCheckpoint })
      const next = await runtime.finalizePackage({ canonical: f.canonical, profile, actionResults })
      assert.notEqual(next.spritesheetRelativePath, packaged.spritesheetRelativePath)
      assert.notEqual(next.spritesheetSha256, packaged.spritesheetSha256)
      assert.notEqual(next.atlasQaRelativePath, packaged.atlasQaRelativePath)
      assert.deepEqual(retainedPaths.map(relativePath => hash(fs.readFileSync(path.join(f.dataDir, relativePath)))), retainedHashes,
        'a changed package attempt must preserve all prior package and evaluation bytes')
    }
    const archive = archiveCandidateRevision({ dataDir: f.dataDir, runId, scope: `action-${actionId}`, now: () => '2026-11-07T01:00:00Z' })
    const archived = JSON.parse(fs.readFileSync(path.join(f.dataDir, archive, result.selectedCandidateId, 'candidate.json'))).candidate
    const restored = await runtime.materializeActionCandidate({ actionId, candidate: archived, canonical: f.canonical, profile })
    assert.equal(restored.selectedCandidate.processed.frames.length, result.selectedCandidate.processed.frames.length)
    assert.ok(restored.selectedCandidate.processed.frames.every(frame => fs.statSync(frame.path).size > 0))
  } finally {
    global.fetch = oldFetch
    if (oldUrl == null) delete process.env.OPENPET_BRIDGE_URL
    else process.env.OPENPET_BRIDGE_URL = oldUrl
    if (oldToken == null) delete process.env.OPENPET_BRIDGE_TOKEN
    else process.env.OPENPET_BRIDGE_TOKEN = oldToken
  }
})
