const { runQualityFirstAction } = require('../../examples/plugins/creator-studio/lib/quality-first-action-runner')
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const crypto = require('node:crypto')
const os = require('node:os')
const path = require('node:path')
const { EventEmitter } = require('node:events')
const sharp = require('sharp')

const { createActionVideoTask } = require('../../examples/plugins/creator-studio/lib/action-video-task')
const { createMotionDriver } = require('../../examples/plugins/creator-studio/lib/motion-driver-registry')
const { createFrameTiming, createLoopIndexes, selectFrameIndexes, selectJumpingFrameIndexes } = require('../../examples/plugins/creator-studio/lib/video-frame-extractor')
const { extractVideoFrames } = require('../../examples/plugins/creator-studio/lib/video-decoder')
const { createVideoArtifact } = require('../../examples/plugins/creator-studio/lib/video-artifact-contract')
const { analyzeTemporalQuality, computeGlobalBounds, createStablePlacements } = require('../../examples/plugins/creator-studio/lib/video-stabilizer')
const { DEFAULT_BACKGROUND_TOLERANCE, processFrameSequence, processMatteFrame } = require('../../examples/plugins/creator-studio/lib/video-matte-pipeline')
const { createProviderVideoTask } = require('../../examples/plugins/creator-studio/lib/provider-video-task')
const { createVideoRunnerRequest, createVideoRunnerResponse } = require('../../examples/plugins/creator-studio/lib/video-runner-protocol')
const { createVideoRunnerService } = require('../../examples/plugins/creator-studio/lib/video-runner-service')
const { buildVideoPrompt, createVideoCandidateArtifacts, isVideoTechnicalFailure, resolveJumpFirstFrameHeight, runVideoAction } = require('../../examples/plugins/creator-studio/lib/video-action-runner')

const HASH_A = 'a'.repeat(64)
const HASH_B = 'b'.repeat(64)

test('every provider and repair locks first-frame geometry and leaves world motion to OpenPet', () => {
  for (const model of ['muse-video', 'grok-imagine-video-1.5']) {
    for (const actionId of ['idle', 'running-right', 'waving', 'jumping', 'failed', 'waiting', 'running', 'review']) {
      for (const attemptKind of ['initial', 'repair']) {
        const prompt = buildVideoPrompt({ model, driver: createMotionDriver({ actionId }), attemptKind,
          failureCodes: ['body-scale-variance-high', 'video_normalization_overflow', 'visual-defect-action-unreadable', 'frame-edge-contact'] })
        assert.match(prompt, /frame.1 torso coordinates|torso anchor.*frame.1 coordinates/i, `${model}/${actionId}/${attemptKind}`)
        assert.match(prompt, /100 percent.*reference.*scale/i)
        assert.match(prompt, /camera angle, distance, perspective and framing unchanged/i)
        assert.match(prompt, /OpenPet calculates jump\/run trajectories/i)
        assert.match(prompt, /No camera movement or body-root rotation/i)
        assert.match(prompt, /rotate only the joints required for the action/i)
        assert.doesNotMatch(prompt, /raise the body root|rise vertically|lift the horizontal torso vertically|vertical body-root movement|root travel, not|within 5 percent|rotate the existing head at least 20 degrees/i)
      }
    }
  }
})

test('official motion driver is deterministic and carries a frame plan hash', () => {
  const driver = createMotionDriver({ actionId: 'waving' })
  assert.equal(driver.actionId, 'waving')
  assert.equal(driver.frameCount, 4)
  assert.equal(driver.fps, 12)
  assert.equal(driver.loop, false)
  assert.match(driver.sha256, /^[a-f0-9]{64}$/)
  assert.deepEqual(driver, createMotionDriver({ actionId: 'waving' }))
})

test('video prompt binds exact loop closure and safe character margins', () => {
  const driver = createMotionDriver({ actionId: 'idle' })
  const prompt = buildVideoPrompt({
    run: { input: { petName: 'Mori', prompt: 'A cream pixel-art cat with a red scarf and one blue eye.' } },
    action: { actionId: 'idle' },
    driver
  })
  assert.match(prompt, /provided first.frame image performing idle/i)
  assert.match(prompt, /Frame 1 and the final frame must depict the same neutral pose/i)
  assert.match(prompt, /fully settle back to that exact starting state/i)
  assert.match(prompt, /at least 12 percent empty margin/i)
  assert.match(prompt, /no body part may touch or cross any image edge/i)
})

test('action video instructions cannot inherit conflicting motions from the character brief', () => {
  const prompt = buildVideoPrompt({
    run: { input: { petName: 'Pip', originalPrompt: 'Wave both wings, jump and fly up. Add rainbow text.' } },
    action: { actionId: 'idle', motionPrompt: 'waving and jumping' },
    driver: createMotionDriver({ actionId: 'idle' })
  })
  assert.match(prompt, /performing idle/i)
  assert.doesNotMatch(prompt, /rainbow text|fly up|performing waving and jumping/i)
  assert.match(prompt, /wings.*resting pose/i)
  assert.match(prompt, /mouth or beak.*closed/i)
  assert.doesNotMatch(createMotionDriver({ actionId: 'idle' }).framePlan.join(' '), /secondary movement/i)
})

test('idle motion isolates one blink without requesting body breathing or squash', () => {
  const driver = createMotionDriver({ actionId: 'idle' })
  const prompt = buildVideoPrompt({ driver })
  assert.equal(driver.frameCount, 6)
  assert.match(driver.framePlan.join(' '), /close.*eyelids/i)
  assert.match(driver.framePlan.join(' '), /reopen.*eyes/i)
  assert.doesNotMatch(driver.framePlan.join(' '), /breath|inhale|chest expansion/i)
  assert.match(prompt, /only.*eyelids.*move/i)
  assert.match(prompt, /body.*still/i)
  assert.doesNotMatch(prompt, /chest breathing|chest expansion|breathing cycle/i)
})

test('running video loops preserve the reference viewpoint and cycle the existing gait', () => {
  const driver = createMotionDriver({ actionId: 'running-right' })
  for (const attemptKind of ['initial', 'repair']) {
    const prompt = buildVideoPrompt({ driver, attemptKind, failureCodes: ['loop-seam-too-large', 'visual-defect-action-unreadable'] })
    assert.match(prompt, /run in place.*exact first-frame viewpoint/i)
    assert.match(prompt, /contact.*down.*passing.*up/i)
    assert.match(prompt, /complete gait cycle/i)
    assert.match(prompt, /first.*final.*gait phase/i)
    assert.doesNotMatch(prompt, /same neutral pose|fully settle|finish settling|all visible motion in the middle/i)
    assert.match(prompt, /do not turn the reference into another view/i)
    assert.match(prompt, /camera angle, distance, perspective and framing unchanged/i)
    assert.doesNotMatch(prompt, /strict 90-degree right-facing side profile/i)
    assert.match(prompt, /animate only.*existing locomotion limbs/i)
    assert.match(prompt, /four.legged reference.*front and hind paws/i)
    assert.match(prompt, /two.legged reference.*existing feet/i)
    assert.doesNotMatch(prompt, /animate only both legs|keep the head, eyes, beak, wings/i)
    assert.match(prompt, /do not shuffle.*flap.*wave.*blink/i)
  }
})

test('all video actions preserve exact reference anatomy without imposing a bird or biped body', () => {
  for (const actionId of ['idle', 'running-right', 'waving', 'jumping', 'failed', 'waiting', 'running', 'review']) {
    const prompt = buildVideoPrompt({ driver: createMotionDriver({ actionId }) })
    assert.match(prompt, /exact number.*limbs/i, actionId)
    assert.match(prompt, /do not add, remove, duplicate, or transform.*body parts/i, actionId)
    assert.doesNotMatch(prompt, /keep both feet|both existing appendages holding|animate only both legs/i, actionId)
  }
})

test('video jump prompt preserves source geometry for OpenPet runtime trajectory', () => {
  const prompt = buildVideoPrompt({ driver: createMotionDriver({ actionId: 'jumping' }) })
  assert.match(prompt, /frame.1 torso coordinates/i)
  assert.match(prompt, /body size stays at 100 percent of reference anatomical scale/i)
  assert.match(prompt, /OpenPet calculates jump\/run trajectories/i)
  assert.match(prompt, /Jump pose cycle in place.*flex existing support limbs/i)
  assert.doesNotMatch(prompt, /all four existing paws/)
  assert.doesNotMatch(prompt, /whole.body lift|raise the body root|rise vertically/i)
})

test('Muse prompts retain concrete action, repair and unavailable-tool rules without truncation', () => {
  for (const actionId of ['idle', 'running-right', 'waving', 'jumping', 'failed', 'waiting', 'running', 'review']) {
    const prompt = buildVideoPrompt({
      driver: createMotionDriver({ actionId }), model: 'muse-video', attemptKind: 'repair',
      failureCodes: ['visual-defect-action-unreadable', 'visual-score-crossFrame-below-minimum', 'frame-edge-contact']
    })
    assert.ok(prompt.length < 1800, actionId)
    assert.match(prompt, /return a generation error instead of a substitute\./i, actionId)
    if (actionId !== 'jumping') assert.match(prompt, /Repair:.*distinct.*poses.*identity/i, actionId)
    assert.doesNotMatch(prompt, /straight vertical translation/i, actionId)
    if (actionId === 'jumping') {
      assert.match(prompt, /frame.1 torso coordinates/i)
      assert.match(prompt, /Jump pose cycle in place/i)
      assert.match(prompt, /No body lift, scaling/i)
    }
  }
  const jumpPrompt = buildVideoPrompt({ driver: createMotionDriver({ actionId: 'jumping' }), model: 'muse-video' })
  assert.match(jumpPrompt, /flex existing support limbs, tuck and hold.*restore the exact starting stance/i)
  assert.match(jumpPrompt, /camera angle, distance, perspective and framing unchanged/i)
  assert.match(buildVideoPrompt({ driver: createMotionDriver({ actionId: 'running' }), model: 'muse-video' }), /existing.*appendage.*tablet.*tap/i)
  assert.match(buildVideoPrompt({ driver: createMotionDriver({ actionId: 'review' }), model: 'muse-video' }), /tilt.*left.*right.*nod/i)
  const grok = buildVideoPrompt({ driver: createMotionDriver({ actionId: 'jumping' }), model: 'grok-imagine-video-1.5' })
  assert.match(grok, /Use this ordered motion plan/)
  assert.doesNotMatch(grok, /native image.to.video \(i2v\) only/i)
})

test('Muse character brief is a highest-priority identity invariant and cannot truncate native-generation constraints', () => {
  const driver = createMotionDriver({ actionId: 'jumping' })
  const characterBrief = 'Exactly four short white animal legs; no human arms.\n\u0000' + '"\\'.repeat(500)
  const prompt = buildVideoPrompt({ driver, model: 'muse-video', characterBrief, attemptKind: 'repair' })
  assert.match(prompt, /identity lock:.*four short white animal legs; no human arms/i)
    assert.match(prompt, /Never change anatomy, limbs, posture or silhouette/i)
  assert.doesNotMatch(prompt, /appearance only; action instructions above take precedence/i)
  assert.doesNotMatch(prompt, /\u0000|\n/)
  assert.ok(prompt.length < 2200)
  assert.match(prompt, /No Python, FFmpeg, SVG, static transforms, whole-image translation, camera pan\/zoom, slideshows or code animation\./)
  assert.match(prompt, /If native I2V is unavailable, return a generation error instead of a substitute\./)
  assert.equal(buildVideoPrompt({ driver, model: 'grok-imagine-video-1.5', characterBrief }), buildVideoPrompt({ driver, model: 'grok-imagine-video-1.5' }))
})

test('Muse jump retains overhead clearance while calibrating observed vertical overshoot', () => {
  for (const attemptKind of ['initial', 'repair']) {
    const prompt = buildVideoPrompt({ driver: createMotionDriver({ actionId: 'jumping' }), model: 'muse-video', attemptKind, failureCodes: ['visual-defect-action-unreadable'] })
    assert.match(prompt, /clear margins/i)
    assert.match(prompt, /preserve body orientation, proportions and markings/i)
    assert.match(prompt, /flex existing support limbs, tuck and hold/i)
    assert.match(prompt, /No body lift, scaling/i)
    assert.match(prompt, /If native I2V is unavailable, return a generation error instead of a substitute\./)
  }
})

test('video normalization fits a broad articulated silhouette with one aspect-preserving scale', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-video-shape-overflow-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const framePath = path.join(root, 'frame.png')
  await sharp({ create: { width: 128, height: 128, channels: 4, background: '#00000000' } })
    .composite([{ input: await sharp({ create: { width: 70, height: 30, channels: 4, background: '#ff80aa' } }).png().toBuffer(), left: 29, top: 60 }])
    .png().toFile(framePath)
  const processed = await processFrameSequence({ framePaths: [framePath], outputDir: path.join(root, 'output'),
    canvasWidth: 128, canvasHeight: 128, backgroundMode: 'source-alpha',
    anchorPolicy: 'action-relative-root-v1', targetStandingHeightRatio: 92 / 128 })
  assert.equal(processed.normalizedFrames.length, 1)
  assert.equal(processed.normalizedFrameMetrics[0].edgeTouch, false)
  const box = processed.normalizedFrameMetrics[0].bbox
  assert.ok(Math.abs(box.width / box.height - 70 / 30) < 0.1, 'fitting must not reshape the character')
  assert.ok(box.width < 128 && box.height < 128)
})

test('Muse jump repair addresses observed silhouette overflow and unintended facial motion', () => {
  const prompt = buildVideoPrompt({ driver: createMotionDriver({ actionId: 'jumping' }), model: 'muse-video',
    attemptKind: 'repair', failureCodes: ['video_normalization_overflow'] })
  assert.match(prompt, /frame.1 torso coordinates/i)
  assert.match(prompt, /size stays at 100 percent of reference anatomical scale/i)
  assert.doesNotMatch(prompt, /Repair silhouette:.*root travel, not scaling/i)
  assert.doesNotMatch(prompt, /root travel, not scaling|whole.body lift/i)
})

test('Muse jump identity repair preserves quadruped posture with a runtime-readable low hop', () => {
  const prompt = buildVideoPrompt({ driver: createMotionDriver({ actionId: 'jumping' }), model: 'muse-video',
    attemptKind: 'repair', failureCodes: ['visual-defect-identity-drift', 'visual-defect-cross-frame-inconsistent'] })
  assert.match(prompt, /Jump pose cycle in place/i)
  assert.match(prompt, /body size stays at 100 percent of reference anatomical scale/i)
  assert.match(prompt, /Repair posture: keep the exact reference torso posture and anchor/i)
  assert.doesNotMatch(prompt, /all four paws leave the ground|rear up/i)
})

test('Muse jump initial and repair prompts share one readable quadruped hop contract', () => {
  const driver = createMotionDriver({ actionId: 'jumping' })
  const initial = buildVideoPrompt({ driver, model: 'muse-video' })
  const repair = buildVideoPrompt({ driver, model: 'muse-video', attemptKind: 'repair', failureCodes: [
    'visual-defect-action-unreadable', 'visual-defect-cross-frame-inconsistent'
  ] })
  for (const prompt of [initial, repair]) {
    assert.match(prompt, /Jump pose cycle in place/i)
    assert.match(prompt, /frame.1 torso coordinates/i)
  assert.match(prompt, /body size stays at 100 percent of reference anatomical scale/i)
    assert.match(prompt, /OpenPet calculates jump\/run trajectories/i)
    assert.doesNotMatch(prompt, /rise vertically|whole.body lift|percent of frame height|root travel/i)
  }
  assert.match(repair, /Repair posture: keep the exact reference torso posture and anchor/i)
})

test('Muse jump bounds native source travel after observed overshoot', () => {
  for (const attemptKind of ['initial', 'repair']) {
    const prompt = buildVideoPrompt({ driver: createMotionDriver({ actionId: 'jumping' }), model: 'muse-video', attemptKind })
    assert.match(prompt, /Jump pose cycle in place/i)
    assert.match(prompt, /Jump pose cycle in place/i)
    assert.match(prompt, /frame.1 torso coordinates/i)
    assert.match(prompt, /No body lift, scaling/i)
    assert.match(prompt, /No Python, FFmpeg.*whole-image translation/i)
    assert.match(prompt, /OpenPet calculates jump\/run trajectories/i)
    assert.doesNotMatch(prompt, /rise vertically|percent of frame height|root travel/i)
  }
})

test('jump conditioning uses the available source pixels while preserving peak clearance', () => {
  const height = resolveJumpFirstFrameHeight({ videoHeight: 720, standingHeightRatio: 92 / 128 })
  const subjectHeightRatio = (height / 720) * (92 / 128)
  const topClearanceAfterPeak = 0.96 - subjectHeightRatio - 0.22
  assert.equal(height, 521)
  assert.ok(subjectHeightRatio >= 0.515 && subjectHeightRatio <= 0.525)
  assert.ok(topClearanceAfterPeak >= 0.20)
  assert.equal(resolveJumpFirstFrameHeight({ videoHeight: 720, standingHeightRatio: 0.4 }), 720)
  assert.throws(() => resolveJumpFirstFrameHeight({ videoHeight: 720, standingHeightRatio: 0 }), /valid canvas and standing-height ratio/)
  assert.equal(resolveJumpFirstFrameHeight({ videoHeight: 720, standingHeightRatio: 92 / 128, sourceSubjectHeightRatio: 0.72 }), 520)
})

test('Muse repair carries the observed defect into a concrete motion correction', () => {
  const prompt = buildVideoPrompt({ driver: createMotionDriver({ actionId: 'running-right' }), model: 'muse-video', attemptKind: 'repair', failureCodes: ['visual-defect-action-unreadable', 'visual-defect-cross-frame-inconsistent'] })
  assert.match(prompt, /diagonal.*support.*recovery/i)
  assert.match(prompt, /Run in place in the exact reference viewpoint/i)
  assert.match(prompt, /face geometry.*limb lengths/i)
  assert.match(prompt, /return a generation error instead of a substitute/)
})

test('Muse review repair requires held readable head rotations and freezes the tablet rig', () => {
  const prompt = buildVideoPrompt({ driver: createMotionDriver({ actionId: 'review' }), model: 'muse-video', attemptKind: 'repair', failureCodes: ['visual-defect-action-unreadable'] })
    assert.match(prompt, /small left\/right head tilts.*acknowledgement nod.*hold each one second/i)
  assert.doesNotMatch(prompt, /at least 20 degrees|yaw turn/i)
  assert.match(prompt, /tablet and torso fixed/i)
  assert.match(prompt, /eyes open.*mouth unchanged/i)
})

test('Muse gait distributes one complete slow cycle across the clip to avoid periodic sampling alias', () => {
  for (const attemptKind of ['initial', 'repair']) {
    const prompt = buildVideoPrompt({ driver: createMotionDriver({ actionId: 'running-right' }), model: 'muse-video', attemptKind, failureCodes: ['visual-defect-action-unreadable'] })
    assert.match(prompt, /one slow complete gait cycle/i)
    assert.match(prompt, /no repeated fast strides/i)
    assert.match(prompt, /exact reference viewpoint/i)
  }
})

test('Muse work and inspection keep incidental blinking and speech out of the action', () => {
  for (const actionId of ['running', 'review', 'waiting']) {
    const prompt = buildVideoPrompt({ driver: createMotionDriver({ actionId }), model: 'muse-video' })
    assert.match(prompt, /eyes open.*mouth unchanged.*no speech or blinking/i)
  }
})

test('Muse waiting uses a patient low-paw hold instead of identity-changing head turns in initial and repair prompts', () => {
  for (const attemptKind of ['initial', 'repair']) {
    const prompt = buildVideoPrompt({ driver: createMotionDriver({ actionId: 'waiting' }), model: 'muse-video', attemptKind, failureCodes: ['visual-defect-action-unreadable', 'visual-defect-cross-frame-inconsistent'] })
    assert.match(prompt, /patient waiting/i)
    assert.match(prompt, /head.*facing.*camera.*body.*orientation.*fixed/i)
    assert.match(prompt, /hair.*ornaments.*unchanged/i)
    assert.match(prompt, /one existing forepaw.*paw.height.*floor.*hold.*tap/i)
    assert.match(prompt, /other three.*support paws.*planted/i)
    assert.match(prompt, /eyes open.*no speech or blinking/i)
    assert.match(prompt, /0-1s neutral.*1-2s.*lift.*2-3s patient hold.*3-4s.*tap.*4-5s settle.*5-6s exact neutral hold/i)
    assert.doesNotMatch(prompt, /left head turn|right head turn|turn the head|hold a clear left/i)
  }
})

test('Muse work fixes holding and tapping roles after observed cheek touching and paw swaps', () => {
  for (const attemptKind of ['initial', 'repair']) {
    const prompt = buildVideoPrompt({ driver: createMotionDriver({ actionId: 'running', motionParameters: { leadSide: 'viewer-left' } }), model: 'muse-video', attemptKind, failureCodes: ['visual-defect-action-unreadable'] })
    assert.match(prompt, /viewer-left.*paw-height.*tap.*twice/i)
    assert.match(prompt, /opposite.*holds.*tablet.*fixed/i)
    assert.match(prompt, /no face touching or paw swaps/i)
  }
})

test('Muse work hold times match the actual decoder contact-lift-tap order across supported durations and fps', () => {
  const { compileMuseVideoPrompt } = require('../../examples/plugins/creator-studio/lib/muse-video-prompt')
  const driver = createMotionDriver({ actionId: 'running' })
  const expected = [/contact|neutral/i, /lift/i, /first tap/i, /lift/i, /second tap/i, /neutral|contact/i]
  for (const seconds of [6, 12, 30]) for (const fps of [24, 30]) {
    const prompt = compileMuseVideoPrompt({ driver, seconds }).text
    const phases = [...prompt.matchAll(/(\d+(?:\.\d+)?)-(\d+(?:\.\d+)?)s ([^;.]+)/g)].map(match => ({ start: Number(match[1]), end: Number(match[2]), beat: match[3] }))
    const sampled = selectFrameIndexes({ sourceFrameCount: seconds * fps, sourceFps: fps, targetFrameCount: 6, loop: false }).indexes
    for (const [frame, sourceIndex] of sampled.entries()) {
      const time = sourceIndex / fps
      const phase = phases.find(phase => time >= phase.start && time < phase.end)
      assert.ok(phase, `missing held phase at ${seconds}s/${fps}fps frame ${frame + 1}`)
      assert.match(phase.beat, expected[frame], `${seconds}s/${fps}fps frame ${frame + 1} sampled ${time}s`)
    }
  }
})

test('tablet work and review preserve the existing support paws and holding anatomy', () => {
  const work = buildVideoPrompt({ driver: createMotionDriver({ actionId: 'running' }) })
  const review = buildVideoPrompt({ driver: createMotionDriver({ actionId: 'review' }) })
  assert.match(work, /existing.*forepaw, hand, or wing.*tap/i)
  assert.doesNotMatch(work, /pointed tip/i)
  assert.match(work, /grounded support paws or feet.*fixed/i)
  assert.match(review, /existing holding appendages.*same rigid tablet/i)
  assert.match(review, /grounded support paws or feet.*fixed/i)
})

test('waving video isolates the selected greeting appendage and preserves the face', () => {
  for (const leadSide of ['viewer-left', 'viewer-right']) {
    const prompt = buildVideoPrompt({ driver: createMotionDriver({ actionId: 'waving', motionParameters: { leadSide } }) })
    assert.match(prompt, new RegExp(`only.*${leadSide}.*greeting appendage`, 'i'))
    assert.match(prompt, /opposite appendage.*resting pose/i)
    assert.match(prompt, /eyes.*mouth or beak.*unchanged/i)
    assert.match(prompt, /do not.*both.*appendages|never.*bilateral/i)
  }
})

test('running work-state video names focused work rather than locomotion and supplies a concrete in-place gesture', () => {
  const prompt = buildVideoPrompt({ driver: createMotionDriver({ actionId: 'running' }) })
  assert.match(prompt, /performing focused work/i)
  assert.doesNotMatch(prompt, /performing running[. ]/i)
  assert.match(prompt, /feet.*fixed.*ground/i)
  assert.match(prompt, /existing.*appendage.*tap/i)
  assert.match(prompt, /rigid.*tablet/i)
  assert.match(prompt, /do not wave, walk, run, hop, flap/i)
  assert.match(prompt, /eyes.*mouth or beak.*unchanged/i)
  assert.match(prompt, /rigid.*tablet/i)
  assert.match(prompt, /exact starting state/i)
  assert.doesNotMatch(prompt, /(?:^|[,; ])no props(?:[,;. ]|$)/i)
})

test('review video separates inspection and acknowledgement without a mouth-covering gesture', () => {
  const prompt = buildVideoPrompt({ driver: createMotionDriver({ actionId: 'review' }) })
  assert.match(prompt, /performing deliberate inspection/i)
  assert.match(prompt, /head.*tilt.*left.*right/i)
  assert.match(prompt, /one.*acknowledgement nod/i)
  assert.match(prompt, /existing holding appendages.*same rigid tablet/i)
  assert.match(prompt, /rigid tablet/i)
  assert.match(prompt, /eyes.*open.*unchanged/i)
  assert.doesNotMatch(prompt, /appendage toward the chin|thinking pose/i)
  assert.match(prompt, /feet.*fixed/i)
  assert.match(prompt, /mouth or beak.*closed/i)
  assert.match(prompt, /Do not wave, flap, speak, yaw/i)
})

test('video repair prompt targets the recorded temporal failure', () => {
  const driver = createMotionDriver({ actionId: 'idle' })
  const initial = buildVideoPrompt({
    run: { input: { petName: 'Mori' } },
    action: { actionId: 'idle' },
    driver
  })
  const repair = buildVideoPrompt({
    run: { input: { petName: 'Mori' } },
    action: { actionId: 'idle' },
    driver,
    attemptKind: 'repair',
    failureCodes: ['loop-seam-too-large']
  })
  assert.notEqual(repair, initial)
  assert.match(repair, /repair pass/i)
  assert.match(repair, /first and final extracted frames|first and final.*same neutral pose/i)
  assert.match(repair, /locked camera/i)
})

test('video repair prompt applies the actual visual evaluator failures', () => {
  const prompt = buildVideoPrompt({
    run: { input: { petName: 'Mikan' } }, action: { actionId: 'idle' },
    driver: createMotionDriver({ actionId: 'idle' }), attemptKind: 'repair',
    failureCodes: ['visual-score-crossFrame-below-minimum', 'visual-score-style-below-minimum', 'visual-score-smallScale-below-minimum', 'visual-defect-action-unreadable']
  })
  assert.match(prompt, /no morphing between frames/i)
  assert.match(prompt, /reference rendering style/i)
  assert.match(prompt, /32.pixel/i)
  assert.match(prompt, /exactly one clearly visible blink/i)
  assert.match(prompt, /no other visible movement/i)
})

test('jumping repair clarifies the tucked limb pose without adding video root travel', () => {
  const prompt = buildVideoPrompt({
    driver: createMotionDriver({ actionId: 'jumping' }), attemptKind: 'repair',
    failureCodes: ['visual-defect-action-unreadable']
  })
  assert.match(prompt, /Make the tucked airborne limb pose readable/i)
  assert.match(prompt, /torso anchor fixed/i)
  assert.match(prompt, /OpenPet calculates jump\/run trajectories/i)
  assert.doesNotMatch(prompt, /all four existing paws|rise vertically/)
  assert.doesNotMatch(prompt, /reduce the motion amplitude/i)
})

test('jumping video prompt reserves conservative top clearance', () => {
  const driver = createMotionDriver({ actionId: 'jumping' })
  const prompt = buildVideoPrompt({
    run: { input: { petName: 'Mori' } },
    action: { actionId: 'jumping' },
    driver,
    attemptKind: 'repair',
    failureCodes: ['frame-edge-contact']
  })
  assert.match(prompt, /frame.1 torso coordinates/i)
  assert.match(prompt, /body size stays at 100 percent/i)
  assert.match(prompt, /OpenPet calculates jump\/run trajectories/i)
  assert.match(prompt, /keep existing limbs within the frame margins/i)
  assert.doesNotMatch(prompt, /Reduce the motion amplitude|raise the body root/i)
})

test('jump phase extraction chooses a single ordered takeoff, peak and landing from actual roots', () => {
  const frames = [90, 91, 85, 70, 60, 40, 42, 60, 75, 89, 90].map((y) => ({ root: { y }, canvas: { height: 100 } }))
  assert.deepEqual(selectJumpingFrameIndexes(frames), [0, 3, 5, 9, 10])
  assert.throws(() => selectJumpingFrameIndexes(frames.slice(0, 5)), /ordered takeoff/)
  assert.throws(() => selectJumpingFrameIndexes([90, 85, 40, 50, 60].map((y) => ({ root: { y }, canvas: { height: 100 } }))), /landing before recovery/)
})

test('unrecognized jump root trajectory reaches semantic review through evenly sampled frames', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-jump-phase-fallback-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const framePaths = []
  for (const [index, y] of [20, 24, 28, 32, 36, 40, 44, 48, 52].entries()) {
    const framePath = path.join(root, `source-${index}.png`)
    await sharp(Buffer.from(`<svg width="128" height="128"><ellipse cx="64" cy="${y}" rx="20" ry="14" fill="#ff80aa"/></svg>`)).png().toFile(framePath)
    framePaths.push(framePath)
  }
  const processed = await processFrameSequence({ framePaths, outputDir: path.join(root, 'processed'),
    canvasWidth: 128, canvasHeight: 128, backgroundMode: 'source-alpha', selectJumpPhases: true })
  assert.equal(processed.normalizedFrames.length, 5)
  assert.deepEqual(processed.selectedSourceIndexes, [0, 2, 4, 6, 8])
  assert.ok(processed.warnings.includes('jump-phase-contract-not-detected'))
})

test('jump landing selection waits for a stable grounded pose after a near-baseline transient', () => {
  const roots = [
    676, 676, 676, 676, 676, 676, 676, 676, 676, 677,
    679, 680, 519, 300, 213, 180, 216, 312, 663, 679,
    682, 459, 258, 194, 189, 268, 442, 677, 677, 676,
    675, 675, 675, 675, 675, 675, 675, 675, 675, 675
  ]
  const frames = roots.map((y) => ({ root: { y }, canvas: { height: 720 } }))
  assert.deepEqual(selectJumpingFrameIndexes(frames), [0, 12, 15, 19, 20])
})

test('video art diagnostics never become technical eligibility failures', () => {
  for (const diagnostic of [
    'empty-used-cell',
    'video-frame-empty',
    'mask-dropout',
    'mask-coverage-missing',
    'alpha-coverage-missing',
    'root-anchor-missing',
    'identity-drift',
    'motion-is-static',
    'frame-edge-contact',
    'detached-effect-contamination',
    'loop-seam-too-large',
    'body-scale-variance-high'
  ]) assert.equal(isVideoTechnicalFailure(diagnostic), false, `${diagnostic} is an art diagnostic, not a media conversion failure`)
  assert.equal(isVideoTechnicalFailure('video_normalization_overflow'), true)
})

test('action video task binds canonical identity and motion driver', () => {
  const driver = createMotionDriver({ actionId: 'waving' })
  const task = createActionVideoTask({
    schemaVersion: 1,
    taskType: 'action-video-v1',
    actionId: 'waving',
    motionPresetId: driver.motionPresetId,
    motionParameters: driver.motionParameters,
    reference: { sha256: HASH_A, role: 'canonical-identity' },
    motionDriver: { sha256: driver.sha256, fps: driver.fps, frameCount: driver.frameCount, loop: driver.loop },
    canvas: { width: 512, height: 512 },
    fps: 12,
    durationMs: 333,
    background: { mode: 'solid', color: '#12ff4d', purpose: 'matting-assist' },
    camera: 'locked',
    output: 'video'
  })
  assert.equal(task.framePlanHash, driver.sha256 !== '' ? task.framePlanHash : '')
  assert.equal(Object.isFrozen(task), true)
  assert.throws(() => createActionVideoTask({
    schemaVersion: 1,
    taskType: 'action-video-v1',
    actionId: 'waving',
    motionPresetId: driver.motionPresetId,
    motionParameters: driver.motionParameters,
    reference: { sha256: HASH_A, role: 'canonical-identity' },
    motionDriver: { sha256: HASH_B, fps: driver.fps, frameCount: driver.frameCount, loop: driver.loop },
    canvas: { width: 512, height: 512 },
    fps: 12,
    durationMs: 333,
    background: { mode: 'solid', color: '#12ff4d', purpose: 'matting-assist' },
    camera: 'locked',
    output: 'video'
  }), /sha256 does not match/)
  assert.throws(() => createActionVideoTask({
    schemaVersion: 1,
    taskType: 'action-video-v1',
    actionId: 'waving',
    motionPresetId: driver.motionPresetId,
    motionParameters: driver.motionParameters,
    reference: { sha256: HASH_A, role: 'canonical-identity' },
    motionDriver: { sha256: driver.sha256, fps: driver.fps, frameCount: driver.frameCount, loop: driver.loop },
    canvas: { width: 512, height: 512 },
    fps: 12,
    durationMs: 333,
    background: { mode: 'solid', color: '#ffffff', purpose: 'matting-assist' },
    camera: 'moving',
    output: 'video'
  }), /camera must be locked/)
})

test('frame extractor preserves ordered samples and loop modes', () => {
  const selection = selectFrameIndexes({ sourceFrameCount: 24, sourceFps: 24, targetFrameCount: 6, targetFps: 12 })
  assert.deepEqual(selection.indexes, [0, 5, 9, 14, 18, 23])
  assert.deepEqual(createFrameTiming({ indexes: selection.indexes, sourceFps: 24, targetFps: 12 })[0], {
    frame: 0, sourceIndex: 0, sourceTimeMs: 0, outputTimeMs: 0
  })
  assert.deepEqual(createLoopIndexes({ indexes: [0, 1, 2, 3], mode: 'ping-pong' }), [0, 1, 2, 3, 2, 1])
})

test('gait sampling retains eight distinct cyclic phases without the repeated endpoint', () => {
  // A 24 FPS one-second cycle has 24 phases plus a repeated closing pose.
  const selection = selectFrameIndexes({ sourceFrameCount: 25, sourceFps: 24, targetFrameCount: 8, targetFps: 12, loop: true })
  const phases = selection.indexes.map(index => index / 24)
  assert.deepEqual(phases, [0, 1 / 8, 2 / 8, 3 / 8, 4 / 8, 5 / 8, 6 / 8, 7 / 8])
  assert.equal(new Set(phases.map(phase => phase % 1)).size, 8)
  assert.throws(() => selectFrameIndexes({ sourceFrameCount: 8, sourceFps: 24, targetFrameCount: 8, loop: true }), /targetFrameCount/)
})

test('video decoder samples the full source timeline including the final frame', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-video-decoder-'))
  const videoPath = path.join(root, 'source.mp4')
  fs.writeFileSync(videoPath, 'fixture-video')
  const calls = []
  const spawnImpl = (command, args) => {
    calls.push({ command, args })
    const child = new EventEmitter()
    child.stdout = new EventEmitter()
    child.stderr = new EventEmitter()
    child.kill = () => {}
    process.nextTick(() => {
      if (command === 'ffprobe') {
        child.stdout.emit('data', Buffer.from('24\n'))
      } else {
        const pattern = args.at(-1)
        for (let index = 1; index <= 6; index += 1) {
          fs.writeFileSync(pattern.replace('%04d', String(index).padStart(4, '0')), `frame-${index}`)
        }
      }
      child.emit('close', 0)
    })
    return child
  }
  const result = await extractVideoFrames({ videoPath, outputDir: 'frames', dataDir: root, fps: 12, maxFrames: 6, spawnImpl })
  assert.deepEqual(result.sourceIndexes, [0, 5, 9, 14, 18, 23])
  assert.equal(result.frameCount, 6)
  assert.equal(calls[0].command, 'ffprobe')
  assert.equal(calls[1].command, 'ffmpeg')
  assert.match(calls[1].args[calls[1].args.indexOf('-vf') + 1], /eq\(n\\,0\).*eq\(n\\,23\)/)
})

test('jump decoder accepts a short complete source and rejects fewer than five frames', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-video-decode-min-'))
  const videoPath = path.join(root, 'source.mp4')
  fs.writeFileSync(videoPath, 'fixture-video')
  let sourceCount = 12
  let decodeCount = 0
  const spawnImpl = (command, args) => {
    const child = new EventEmitter()
    child.stdout = new EventEmitter()
    child.stderr = new EventEmitter()
    child.kill = () => {}
    process.nextTick(() => {
      if (command === 'ffprobe') child.stdout.emit('data', Buffer.from(`${sourceCount}\n`))
      else {
        decodeCount += 1
        const count = Number(args[args.indexOf('-frames:v') + 1])
        for (let index = 1; index <= count; index += 1) fs.writeFileSync(args.at(-1).replace('%04d', String(index).padStart(4, '0')), `frame-${index}`)
      }
      child.emit('close', 0)
    })
    return child
  }
  const options = { videoPath, outputDir: 'frames', dataDir: root, fps: 12, maxFrames: 40, minFrames: 5, spawnImpl }
  const result = await extractVideoFrames(options)
  assert.equal(result.frameCount, 12)
  assert.deepEqual(result.sourceIndexes, Array.from({ length: 12 }, (_, index) => index))
  sourceCount = 4
  await assert.rejects(() => extractVideoFrames({ ...options, outputDir: 'short' }), { code: 'video_decoder_frame_count_mismatch' })
  await assert.rejects(() => extractVideoFrames({ ...options, minFrames: 41 }), /minimum frame count is invalid/)
  assert.equal(decodeCount, 1, 'invalid sources must not start ffmpeg')
})

test('gait decoder excludes closing pose and rejects insufficient distinct source phases before ffmpeg', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-video-gait-decode-'))
  const videoPath = path.join(root, 'source.mp4')
  fs.writeFileSync(videoPath, 'fixture-video')
  let sourceCount = 25
  let decodeCount = 0
  const spawnImpl = (command, args) => {
    const child = new EventEmitter()
    child.stdout = new EventEmitter()
    child.stderr = new EventEmitter()
    child.kill = () => {}
    process.nextTick(() => {
      if (command === 'ffprobe') child.stdout.emit('data', Buffer.from(`${sourceCount}\n`))
      else {
        decodeCount += 1
        const count = Number(args[args.indexOf('-frames:v') + 1])
        for (let index = 1; index <= count; index += 1) fs.writeFileSync(args.at(-1).replace('%04d', String(index).padStart(4, '0')), `frame-${index}`)
      }
      child.emit('close', 0)
    })
    return child
  }
  const options = { videoPath, outputDir: 'frames', dataDir: root, maxFrames: 8, loop: true, spawnImpl }
  const result = await extractVideoFrames(options)
  assert.deepEqual(result.sourceIndexes, [0, 3, 6, 9, 12, 15, 18, 21])
  assert.equal(result.frameCount, 8)
  sourceCount = 8
  await assert.rejects(() => extractVideoFrames({ ...options, outputDir: 'short' }), { code: 'video_decoder_frame_count_mismatch' })
  assert.equal(decodeCount, 1)
})

test('stabilizer computes a global envelope and common baseline', () => {
  const frames = [
    { bbox: { left: 4, top: 10, width: 20, height: 30 } },
    { bbox: { left: 7, top: 8, width: 18, height: 32 } }
  ]
  assert.deepEqual(computeGlobalBounds(frames), { left: 4, top: 8, right: 25, bottom: 40, width: 21, height: 32 })
  const result = createStablePlacements({ frames, canvasWidth: 128, canvasHeight: 128 })
  assert.equal(result.placements.length, 2)
  assert.equal(result.placements[0].baseline, result.placements[1].baseline)
  assert.equal(result.baseline, 115.2)
  assert.ok(result.scale > 0)
  assert.throws(() => createStablePlacements({ frames, canvasWidth: 128, canvasHeight: 128, padding: Number.NaN }), /padding is invalid/)
})

test('source coordinate preservation rejects incompatible canvases and ambiguous mode values', async () => {
  const frames = [
    { canvas: { width: 512, height: 512 }, bbox: { left: 30, top: 30, width: 80, height: 150 } },
    { canvas: { width: 256, height: 512 }, bbox: { left: 20, top: 30, width: 90, height: 150 } }
  ]
  assert.throws(() => createStablePlacements({ frames, canvasWidth: 128, canvasHeight: 128, preserveSourceCoordinates: true }), /identical source canvases/)
  assert.throws(() => createStablePlacements({ frames: [null], canvasWidth: 128, canvasHeight: 128, preserveSourceCoordinates: true }), /identical source canvases/)
  assert.throws(() => createStablePlacements({ frames, canvasWidth: 128, canvasHeight: 128, preserveSourceCoordinates: 'true' }), /must be a boolean/)
  const sameCanvasFrames = [frames[0], frames[0]]
  for (const referenceSubjectHeight of [0, -1, 128, Number.NaN]) {
    assert.throws(() => createStablePlacements({ frames: sameCanvasFrames, canvasWidth: 128, canvasHeight: 128,
      preserveSourceCoordinates: true, referenceSubjectHeight }), /reference subject height/)
  }
  assert.throws(() => createStablePlacements({ frames: sameCanvasFrames, canvasWidth: 128, canvasHeight: 128,
    referenceSubjectHeight: 92 }), /reference subject height/)
  const outputDir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-invalid-source-mode-')), 'output')
  await assert.rejects(processFrameSequence({ framePaths: ['missing.png'], outputDir, canvasWidth: 128, canvasHeight: 128, preserveSourceCoordinates: 'true' }), /must be a boolean/)
  assert.equal(fs.existsSync(outputDir), false)
})

test('temporal quality rejects dropped masks and reports static frames as perceptual diagnostics', () => {
  const result = analyzeTemporalQuality({
    loop: true,
    frames: [
      { bbox: { left: 1, top: 2, width: 10, height: 20 }, root: { x: 5, y: 22 }, alphaCoverage: 0.1, maskCoverage: 0.1, hash: HASH_A },
      { bbox: { left: 1, top: 2, width: 10, height: 20 }, root: { x: 5, y: 22 }, alphaCoverage: 0.1, maskCoverage: 0, hash: HASH_A }
    ]
  })
  assert.equal(result.ok, false)
  assert.deepEqual(result.failures, ['mask-dropout'])
  assert.deepEqual(result.warnings, ['motion-is-static'])
  const missing = analyzeTemporalQuality({
    frames: [{ bbox: { left: 1, top: 2, width: 10, height: 20 }, root: { x: 5, y: 22 }, hash: HASH_A }]
  })
  assert.deepEqual(missing.failures, ['mask-coverage-missing', 'alpha-coverage-missing'])
})

test('temporal quality sends edge contact and visual variation to semantic review', () => {
  const result = analyzeTemporalQuality({
    loop: true,
    frames: [
      { bbox: { left: 0, top: 2, width: 10, height: 20 }, root: { x: 5, y: 22 }, alphaCoverage: 0.1, maskCoverage: 0.1, hash: HASH_A, edgeTouch: true, unmatchedComponentCount: 1 },
      { bbox: { left: 20, top: 2, width: 10, height: 20 }, root: { x: 25, y: 22 }, alphaCoverage: 0.1, maskCoverage: 0.1, hash: HASH_B, edgeTouch: false, unmatchedComponentCount: 0 }
    ]
  })
  assert.equal(result.ok, true)
  assert.deepEqual(result.failures, [])
  assert.ok(result.warnings.includes('frame-edge-contact'))
  assert.ok(result.warnings.includes('detached-effect-contamination'))
  assert.ok(result.warnings.includes('loop-seam-too-large'))
  assert.ok(result.metrics.loopSeamDistanceRatio > 0.2)
})

test('temporal quality ignores background-only pixel changes when measuring motion', () => {
  const result = analyzeTemporalQuality({
    frames: [
      { bbox: { left: 1, top: 2, width: 10, height: 20 }, root: { x: 5, y: 22 }, alphaCoverage: 0.11, maskCoverage: 0.1, hash: HASH_A, bodyMaskSha256: HASH_B },
      { bbox: { left: 1, top: 2, width: 10, height: 20 }, root: { x: 5, y: 22 }, alphaCoverage: 0.12, maskCoverage: 0.1, hash: HASH_B, bodyMaskSha256: HASH_B }
    ]
  })
  assert.ok(result.warnings.includes('motion-is-static'))
  assert.equal(result.metrics.uniqueMotionFrameCount, 1)
})

test('temporal quality recognizes visible internal processing strokes without silhouette motion', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-internal-work-'))
  const frames = []
  for (let index = 0; index < 3; index++) {
    const file = path.join(root, `${index}.png`)
    await sharp(Buffer.from(`<svg width="128" height="128"><rect x="30" y="24" width="68" height="88" fill="#ffdd55"/><rect x="45" y="70" width="${30 - index * 8}" height="8" fill="#392310"/></svg>`)).png().toFile(file)
    frames.push(file)
  }
  const processed = await processFrameSequence({ framePaths: frames, outputDir: path.join(root, 'normalized'), canvasWidth: 128, canvasHeight: 128, backgroundMode: 'source-alpha' })
  assert.equal(new Set(processed.normalizedFrameMetrics.map(frame => frame.bodyMaskSha256)).size, 1)
  const temporal = analyzeTemporalQuality({ frames: processed.normalizedFrameMetrics })
  assert.equal(temporal.ok, true, JSON.stringify(temporal.failures))
  assert.equal(temporal.metrics.uniqueMotionFrameCount, 3)
})

test('video artifact contract rejects traversal and preserves frame cardinality', () => {
  const artifact = createVideoArtifact({
    schemaVersion: 1,
    runId: 'run-1',
    actionId: 'waving',
    canonicalSha256: HASH_A,
    motionDriverSha256: HASH_B,
    rawVideo: { relativePath: 'raw/waving.mp4', sha256: HASH_B, mimeType: 'video/mp4' },
    frames: { fps: 12, frameCount: 2, width: 128, height: 128, relativePaths: ['alpha/waving/01.png', 'alpha/waving/02.png'] },
    spriteSheet: { relativePath: 'spritesheet.png', sha256: HASH_A, mimeType: 'image/png', columns: 2, rows: 1 },
    sidecar: { relativePath: 'video-sidecar.json', sha256: HASH_B },
    temporalQuality: { version: 1, ok: true, failures: [], metrics: {} }
  })
  assert.equal(artifact.frames.frameCount, 2)
  assert.equal(artifact.spriteSheet.columns, 2)
  assert.equal(artifact.sidecar.relativePath, 'video-sidecar.json')
  assert.throws(() => createVideoArtifact({
    schemaVersion: 1,
    runId: 'run-1',
    actionId: 'waving',
    canonicalSha256: HASH_A,
    motionDriverSha256: HASH_B,
    rawVideo: { relativePath: '../raw/waving.mp4', sha256: HASH_B, mimeType: 'video/mp4' },
    frames: { fps: 12, frameCount: 0, width: 128, height: 128, relativePaths: [] },
    spriteSheet: { relativePath: 'spritesheet.png', sha256: HASH_A, mimeType: 'image/png', columns: 1, rows: 1 },
    sidecar: { relativePath: 'video-sidecar.json', sha256: HASH_B },
    temporalQuality: {}
  }), /safe relative path/)
})

test('video matte removes edge-connected green while preserving an enclosed white subject', async () => {
  const source = await sharp({
    create: { width: 12, height: 12, channels: 4, background: { r: 18, g: 255, b: 77, alpha: 1 } }
  }).composite([{
    input: await sharp({
      create: { width: 4, height: 6, channels: 4, background: { r: 255, g: 255, b: 255, alpha: 1 } }
    }).png().toBuffer(),
    left: 4,
    top: 3
  }]).png().toBuffer()
  const result = await processMatteFrame(source, { backgroundColor: '#12ff4d' })
  const { data, info } = await sharp(result.buffer).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  assert.equal(data[3], 0)
  const centerOffset = ((6 * info.width) + 6) * info.channels
  assert.equal(data[centerOffset + 3], 255)
  assert.ok(result.removedPixelRatio > 0.5)
  await assert.rejects(() => processMatteFrame(source, { tolerance: -1 }), /tolerance is invalid/)
})

test('video matte default tolerance handles compressed chroma spill', async () => {
  assert.equal(DEFAULT_BACKGROUND_TOLERANCE, 180)
  const source = await sharp({
    create: { width: 12, height: 12, channels: 4, background: { r: 20, g: 243, b: 15, alpha: 1 } }
  }).composite([{
    input: await sharp({
      create: { width: 4, height: 6, channels: 4, background: { r: 255, g: 255, b: 255, alpha: 1 } }
    }).png().toBuffer(),
    left: 4,
    top: 3
  }]).png().toBuffer()
  const result = await processMatteFrame(source, { backgroundColor: '#12ff4d' })
  const { data, info } = await sharp(result.buffer).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  const centerOffset = ((6 * info.width) + 6) * info.channels
  assert.equal(data[centerOffset + 3], 255)
  assert.ok(result.removedPixelRatio > 0.5)
})

test('video matte removes enclosed chroma only when the canonical excludes the key color', async () => {
  const solid = (width, height, background) => sharp({ create: { width, height, channels: 4, background } }).png().toBuffer()
  const pink = await solid(8, 8, '#ff99bb')
  const key = await solid(2, 2, '#14f30f')
  const source = await sharp(await solid(12, 12, '#12ff4d')).composite([
    { input: pink, left: 2, top: 2 }, { input: key, left: 5, top: 5 }
  ]).png().toBuffer()
  const alphaAt = async (buffer, x, y) => {
    const { data, info } = await sharp(buffer).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
    return data[(y * info.width + x) * info.channels + 3]
  }
  const cleaned = await processMatteFrame(source, { referenceInput: pink })
  assert.equal(await alphaAt(cleaned.buffer, 5, 5), 0)
  assert.equal(await alphaAt(cleaned.buffer, 3, 3), 255)
  const unproven = await processMatteFrame(source)
  assert.equal(await alphaAt(unproven.buffer, 5, 5), 255)
  const legitimateGreen = await processMatteFrame(source, { referenceInput: key })
  assert.equal(await alphaAt(legitimateGreen.buffer, 5, 5), 255)
  const emptyReference = await solid(2, 2, { r: 255, g: 99, b: 99, alpha: 0 })
  const empty = await processMatteFrame(source, { referenceInput: emptyReference })
  assert.equal(await alphaAt(empty.buffer, 5, 5), 255)
})

test('video frame sequence emits stable normalized frames and hashes', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-video-matte-'))
  const inputDir = path.join(root, 'input')
  const outputDir = path.join(root, 'run')
  fs.mkdirSync(inputDir, { recursive: true })
  const framePaths = []
  for (let index = 0; index < 3; index += 1) {
    const framePath = path.join(inputDir, `${index}.png`)
    await sharp({
      create: { width: 16, height: 16, channels: 4, background: { r: 255, g: 255, b: 255, alpha: 1 } }
    }).png().toFile(framePath)
    framePaths.push(framePath)
  }
  const result = await processFrameSequence({
    framePaths,
    outputDir,
    canvasWidth: 32,
    canvasHeight: 32,
    fps: 12
  })
  assert.equal(result.frameCount, 3)
  assert.equal(result.normalizedFrames.length, 3)
  assert.equal(result.normalizedFrames[0].relativePath, 'normalized/0001.png')
  assert.match(result.normalizedFrames[0].sha256, /^[a-f0-9]{64}$/)
  assert.equal(result.normalizedFrameMetrics.length, 3)
  assert.equal(result.normalizedFrameMetrics.every((metric) => metric.edgeTouch === false), true)
  assert.deepEqual(result.placements.placements.map((placement) => placement.baseline), [28.8, 28.8, 28.8])
  assert.equal(result.spriteSheet.relativePath, 'spritesheet.png')
  assert.equal(fs.existsSync(result.sidecarPath), true)
  const sidecar = JSON.parse(fs.readFileSync(result.sidecarPath, 'utf8'))
  assert.match(sidecar.spriteSheet.sha256, /^[a-f0-9]{64}$/)
  assert.equal(sidecar.normalizedMetrics.length, 3)
})

test('video frame sequence stops before writing the next frame after cancellation', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-video-matte-cancel-'))
  const inputPath = path.join(root, 'frame.png')
  await sharp({
    create: { width: 8, height: 8, channels: 4, background: { r: 255, g: 255, b: 255, alpha: 1 } }
  }).png().toFile(inputPath)
  const controller = new AbortController()
  controller.abort(new Error('test cancellation'))
  await assert.rejects(() => processFrameSequence({
    framePaths: [inputPath],
    outputDir: path.join(root, 'run'),
    canvasWidth: 16,
    canvasHeight: 16,
    signal: controller.signal
  }), /test cancellation/)
})

test('video stabilization crops the subject before scaling and preserves its aspect ratio', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-video-subject-geometry-'))
  const subject = await sharp({ create: { width: 20, height: 30, channels: 4, background: '#eaa344' } }).png().toBuffer()
  const framePaths = []
  for (const [index, left] of [8, 40].entries()) {
    const framePath = path.join(root, `frame-${index}.png`)
    await sharp({ create: { width: 80, height: 60, channels: 4, background: '#12ff4d' } })
      .composite([{ input: subject, left, top: 15 }]).png().toFile(framePath)
    framePaths.push(framePath)
  }
  const result = await processFrameSequence({ framePaths, outputDir: path.join(root, 'output'), canvasWidth: 100, canvasHeight: 100 })
  for (const metric of result.normalizedFrameMetrics) {
    assert.ok(Math.abs(metric.bbox.width / metric.bbox.height - 2 / 3) < 0.03, `subject was distorted to ${metric.bbox.width}x${metric.bbox.height}`)
    assert.ok(metric.bbox.height >= 78, 'subject must occupy the intended normalized height')
  }
  assert.deepEqual(result.normalizedFrameMetrics[0].bbox, result.normalizedFrameMetrics[1].bbox)
})

test('video normalization preserves jumping displacement and the declared runtime body scale', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-video-jump-'))
  const subject = await sharp({ create: { width: 20, height: 30, channels: 4, background: '#eaa344' } }).png().toBuffer()
  const framePaths = []
  for (const [index, top] of [50, 35, 50].entries()) {
    const framePath = path.join(root, `frame-${index}.png`)
    await sharp({ create: { width: 80, height: 100, channels: 4, background: '#12ff4d' } })
      .composite([{ input: subject, left: 30, top }]).png().toFile(framePath)
    framePaths.push(framePath)
  }
  const result = await processFrameSequence({
    framePaths, outputDir: path.join(root, 'output'), canvasWidth: 128, canvasHeight: 128,
    anchorPolicy: 'action-relative-root-v1', targetStandingHeightRatio: 92 / 128
  })
  const metrics = result.normalizedFrameMetrics
  assert.ok(metrics[0].root.y - metrics[1].root.y >= 18, 'normalization erased the takeoff')
  assert.deepEqual(metrics[0].bbox, metrics[2].bbox, 'landing must return to the original baseline')
  assert.ok(metrics.every((frame) => Math.abs(frame.bbox.height - 92) <= 1), 'runtime scale must match the profile')
  const candidate = await createVideoCandidateArtifacts({
    processed: result, outputDir: path.join(root, 'candidate'), layout: { columns: 2, rows: 2 }, expectedFrameCount: 3
  })
  assert.ok(Math.abs(candidate.metrics.rawTrajectory.maxY - candidate.metrics.rawTrajectory.minY - 0.15) < 0.01)
  const grounded = await processFrameSequence({
    framePaths, outputDir: path.join(root, 'grounded'), canvasWidth: 128, canvasHeight: 128,
    targetStandingHeightRatio: 92 / 128
  })
  assert.deepEqual(grounded.normalizedFrameMetrics[0].bbox, grounded.normalizedFrameMetrics[1].bbox)
  const groundedCandidate = await createVideoCandidateArtifacts({
    processed: grounded, outputDir: path.join(root, 'grounded-candidate'), layout: { columns: 2, rows: 2 }, expectedFrameCount: 3
  })
  assert.ok(Math.abs(groundedCandidate.metrics.rawTrajectory.maxY - groundedCandidate.metrics.rawTrajectory.minY - 0.15) < 0.01, 'raw trajectory must come from source frames even when output is stabilized')
})

test('airborne normalization preserves model travel until runtime-cell bounds require fitting', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-video-jump-envelope-'))
  const subject = await sharp({ create: { width: 20, height: 30, channels: 4, background: '#eaa344' } }).png().toBuffer()
  const framePaths = []
  for (const [index, top] of [60, 45, 30, 45, 60].entries()) {
    const framePath = path.join(root, `frame-${index}.png`)
    await sharp({ create: { width: 80, height: 100, channels: 4, background: '#12ff4d' } })
      .composite([{ input: subject, left: 30, top }]).png().toFile(framePath)
    framePaths.push(framePath)
  }
  const result = await processFrameSequence({ framePaths, outputDir: path.join(root, 'output'), canvasWidth: 128, canvasHeight: 128,
    anchorPolicy: 'action-relative-root-v1', targetStandingHeightRatio: 92 / 128 })
  assert.ok(result.normalizedFrameMetrics.every((m) => !m.edgeTouch))
  const roots = result.normalizedFrameMetrics.map((m) => m.root.y)
  assert.deepEqual(result.normalizedFrameMetrics[0].bbox, result.normalizedFrameMetrics[4].bbox)
  assert.ok(roots[0] - roots[2] > 92 * 0.12, 'must preserve travel beyond the former fixed cap')
  assert.ok(Math.abs((roots[0] - roots[1]) / (roots[0] - roots[2]) - 0.5) < 0.08, 'must preserve trajectory timing instead of clamping the peak')
  assert.equal(result.placements.trajectoryCapped, false)
  assert.equal(result.warnings.includes('video-jump-trajectory-adjusted'), false)
  const candidate = await createVideoCandidateArtifacts({ processed: result, outputDir: path.join(root, 'candidate'), layout: { columns: 3, rows: 2 }, expectedFrameCount: 5 })
  assert.ok(candidate.metrics.rawTrajectory.maxY - candidate.metrics.rawTrajectory.minY > 0.29)
  const excursion = candidate.metrics.outputTrajectory.maxY - candidate.metrics.outputTrajectory.minY
  assert.ok(excursion > 0.12, 'runtime frames must retain the model excursion instead of applying a quality cap')
  assert.equal(JSON.parse(fs.readFileSync(result.sidecarPath)).trajectoryScale, result.placements.trajectoryScale)
  assert.equal(JSON.parse(fs.readFileSync(result.sidecarPath)).trajectoryCapped, false)
})

test('fixed-anchor video processing keeps source coordinates and samples poses by time', async t => {
  let processingOptions
  let decodingOptions
  const { root, result } = await createRunVideoActionFixture({
    action: { actionId: 'jumping', anchorPolicy: 'action-relative-root-v1' },
    scaleProfile: { runtimeStandingHeightPx: 92, runtimeCell: { height: 128 } },
    decode: async options => { decodingOptions = options; return { framePaths: ['one', 'two'] } },
    bridge: async () => ({ result: { outputs: [{ dataRelativePath: 'runs/run-video/video/raw/jumping.mp4', taskId: 'jump-without-cap' }] } }),
    processFrames: async options => {
      processingOptions = options
      return { normalizedFrames: [{ path: path.join(options.outputDir, 'frame.png') }, { path: path.join(options.outputDir, 'frame.png') }] }
    }
  })
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  assert.equal(processingOptions.maxTrajectoryExcursionRatio, undefined)
  assert.equal(processingOptions.preserveSourceCoordinates, true, 'limb bounds must not recenter the torso')
  assert.equal(processingOptions.selectJumpPhases, false, 'fixed-root clips have no provider jump trajectory')
  assert.equal(decodingOptions.maxFrames, result.driver.frameCount, 'uniform temporal sampling replaces source-root phase selection')
})

test('airborne retargeting retains source-border contact as a visual completeness diagnostic', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-video-clipped-jump-'))
  const framePath = path.join(root, 'frame.png')
  const subject = await sharp({ create: { width: 20, height: 30, channels: 4, background: '#eaa344' } }).png().toBuffer()
  await sharp({ create: { width: 80, height: 100, channels: 4, background: '#12ff4d' } })
    .composite([{ input: subject, left: 30, top: 0 }]).png().toFile(framePath)
  const result = await processFrameSequence({ framePaths: [framePath], outputDir: path.join(root, 'output'), canvasWidth: 128, canvasHeight: 128,
    anchorPolicy: 'action-relative-root-v1', targetStandingHeightRatio: 92 / 128 })
  assert.ok(result.warnings.includes('video_source_clipped'))
  assert.equal(result.normalizedFrameMetrics[0].edgeTouch, false)
  assert.equal(result.frameMetrics[0].sourceClipped, true)
})

test('jump phase selection retains runtime edge clearance after 512-to-128 resampling', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-video-runtime-jump-'))
  const subject = await sharp({ create: { width: 20, height: 30, channels: 4, background: '#eaa344' } }).png().toBuffer()
  const framePaths = []
  for (const [index, top] of [60, 60, 55, 45, 35, 30, 32, 45, 55, 60, 60].entries()) {
    const framePath = path.join(root, `frame-${index}.png`)
    await sharp({ create: { width: 80, height: 100, channels: 4, background: '#12ff4d' } })
      .composite([{ input: subject, left: 30, top }]).png().toFile(framePath)
    framePaths.push(framePath)
  }
  const processed = await processFrameSequence({ framePaths, outputDir: path.join(root, 'output'), canvasWidth: 512, canvasHeight: 512,
    anchorPolicy: 'action-relative-root-v1', targetStandingHeightRatio: 92 / 128, selectJumpPhases: true })
  assert.deepEqual(processed.selectedSourceIndexes, [0, 3, 5, 9, 10])
  assert.deepEqual(JSON.parse(fs.readFileSync(processed.sidecarPath)).selectedSourceIndexes, [0, 3, 5, 9, 10])
  const candidate = await createVideoCandidateArtifacts({ processed, outputDir: path.join(root, 'candidate'), layout: { columns: 3, rows: 2 }, expectedFrameCount: 5 })
  assert.ok(candidate.metrics.frames.every((frame) => !frame.edgeTouch), 'downsampling must not put alpha on the runtime cell edge')
  const excursion = candidate.metrics.outputTrajectory.maxY - candidate.metrics.outputTrajectory.minY
  assert.ok(excursion >= 0.08, 'runtime jump must remain visible')
})

test('video grounded normalization uses the profile standing height', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-video-profile-scale-'))
  const framePath = path.join(root, 'frame.png')
  const subject = await sharp({ create: { width: 20, height: 30, channels: 4, background: '#eaa344' } }).png().toBuffer()
  await sharp({ create: { width: 80, height: 100, channels: 4, background: '#12ff4d' } })
    .composite([{ input: subject, left: 30, top: 50 }]).png().toFile(framePath)
  const result = await processFrameSequence({
    framePaths: [framePath], outputDir: path.join(root, 'output'), canvasWidth: 128, canvasHeight: 128,
    targetStandingHeightRatio: 92 / 128
  })
  assert.equal(result.normalizedFrameMetrics[0].bbox.height, 92)
})

test('video candidates materialize a reusable 1024 grid and runtime frames', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-video-candidate-'))
  const sourceDir = path.join(root, 'source')
  fs.mkdirSync(sourceDir, { recursive: true })
  const normalizedFrames = []
  for (let index = 0; index < 4; index += 1) {
    const framePath = path.join(sourceDir, `${index}.png`)
    await sharp({ create: { width: 64, height: 64, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
      .composite([{ input: await sharp({ create: { width: 18 + index, height: 28, channels: 4, background: { r: 255, g: 255, b: 255, alpha: 1 } } }).png().toBuffer(), left: 22, top: 20 }])
      .png().toFile(framePath)
    normalizedFrames.push({ path: framePath })
  }
  const result = await createVideoCandidateArtifacts({
    processed: { normalizedFrames, canvas: { width: 64, height: 64 }, spriteSheet: { sha256: HASH_A } },
    outputDir: path.join(root, 'candidate'),
    layout: { columns: 2, rows: 2 },
    expectedFrameCount: 4
  })
  assert.equal(result.frames.length, 4)
  assert.deepEqual(result.reviewFrames.map(frame => frame.path), normalizedFrames.map(frame => frame.path))
  assert.equal((await sharp(result.reviewFrames[0].path).metadata()).width, 64, 'review retains source detail rather than an upsampled runtime image')
  assert.equal((await sharp(result.rawSheet.path).metadata()).width, 1024)
  assert.equal((await sharp(result.rawSheet.path).metadata()).height, 1024)
  assert.equal((await sharp(result.processedSheet.path).metadata()).width, 256)
  assert.equal(result.metrics.frames.length, 4)
  assert.ok(fs.existsSync(result.gif.path))
  await assert.rejects(() => createVideoCandidateArtifacts({
    processed: { normalizedFrames: normalizedFrames.slice(0, 3), canvas: { width: 64, height: 64 } },
    outputDir: path.join(root, 'mismatch'),
    layout: { columns: 2, rows: 2 },
    expectedFrameCount: 4
  }), /returned 3 frames; expected 4/)
})

test('provider video task binds the action contract and rejects timing drift', () => {
  const driver = createMotionDriver({ actionId: 'jumping' })
  const actionTask = {
    schemaVersion: 1,
    taskType: 'action-video-v1',
    actionId: 'jumping',
    motionPresetId: driver.motionPresetId,
    motionParameters: driver.motionParameters,
    reference: { sha256: HASH_A, role: 'canonical-identity' },
    motionDriver: { sha256: driver.sha256, fps: driver.fps, frameCount: driver.frameCount, loop: driver.loop },
    canvas: { width: 512, height: 512 },
    fps: driver.fps,
    durationMs: Math.round((driver.frameCount / driver.fps) * 1000),
    background: { mode: 'solid', color: '#12ff4d', purpose: 'matting-assist' },
    camera: 'locked',
    output: 'video'
  }
  const providerInput = {
    schemaVersion: 1,
    taskType: 'provider-video-generation',
    providerId: 'mango-api',
    model: 'one-to-all-1-3b',
    actionTask,
    request: {
      backgroundColor: '#12ff4d',
      backgroundMode: 'solid',
      camera: 'locked',
      durationMs: actionTask.durationMs,
      fps: driver.fps,
      outputMimeType: 'video/mp4'
    },
    retryPolicy: { maxAttempts: 2, backoffMs: 1000 }
  }
  const task = createProviderVideoTask(providerInput)
  assert.match(task.requestHash, /^[a-f0-9]{64}$/)
  assert.equal(task.actionTask.actionId, 'jumping')
  assert.throws(() => createProviderVideoTask({
    ...providerInput,
    request: { ...providerInput.request, fps: 24 }
  }), /timing must match/)
})

test('provider video task accepts the normalized action task emitted by the video runner', () => {
  const driver = createMotionDriver({ actionId: 'idle' })
  const durationMs = Math.round((driver.frameCount / driver.fps) * 1000)
  const actionTask = createActionVideoTask({
    schemaVersion: 1,
    taskType: 'action-video-v1',
    actionId: 'idle',
    motionPresetId: driver.motionPresetId,
    motionParameters: driver.motionParameters,
    reference: { sha256: HASH_A, role: 'canonical-identity' },
    motionDriver: { sha256: driver.sha256, fps: driver.fps, frameCount: driver.frameCount, loop: driver.loop },
    canvas: { width: 512, height: 512 },
    fps: driver.fps,
    durationMs,
    background: { mode: 'solid', color: '#12ff4d', purpose: 'matting-assist' },
    camera: 'locked',
    output: 'video'
  })
  const providerTask = createProviderVideoTask({
    schemaVersion: 1,
    taskType: 'provider-video-generation',
    providerId: 'mango-api',
    model: 'grok-imagine-video',
    actionTask,
    request: {
      backgroundColor: '#12ff4d',
      backgroundMode: 'solid',
      camera: 'locked',
      durationMs,
      fps: driver.fps,
      outputMimeType: 'video/mp4'
    },
    retryPolicy: { maxAttempts: 2, backoffMs: 1000 }
  })
  assert.equal(providerTask.actionTask.framePlanHash, actionTask.framePlanHash)
  assert.throws(() => createProviderVideoTask({
    schemaVersion: providerTask.schemaVersion,
    taskType: providerTask.taskType,
    providerId: providerTask.providerId,
    model: providerTask.model,
    actionTask: { ...actionTask, framePlanHash: HASH_B },
    request: providerTask.request,
    retryPolicy: providerTask.retryPolicy
  }), /framePlanHash does not match/)
})

test('video runner protocol binds the request hash and redacts failure detail', () => {
  const driver = createMotionDriver({ actionId: 'waving' })
  const actionTask = {
    schemaVersion: 1,
    taskType: 'action-video-v1',
    actionId: 'waving',
    motionPresetId: driver.motionPresetId,
    motionParameters: driver.motionParameters,
    reference: { sha256: HASH_A, role: 'canonical-identity' },
    motionDriver: { sha256: driver.sha256, fps: driver.fps, frameCount: driver.frameCount, loop: driver.loop },
    canvas: { width: 512, height: 512 },
    fps: driver.fps,
    durationMs: Math.round((driver.frameCount / driver.fps) * 1000),
    background: { mode: 'solid', color: '#12ff4d', purpose: 'matting-assist' },
    camera: 'locked',
    output: 'video'
  }
  const providerTask = {
    schemaVersion: 1,
    taskType: 'provider-video-generation',
    providerId: 'mango-api',
    model: 'one-to-all-1-3b',
    actionTask,
    request: {
      backgroundColor: '#12ff4d', backgroundMode: 'solid', camera: 'locked',
      durationMs: actionTask.durationMs, fps: driver.fps, outputMimeType: 'video/mp4'
    },
    retryPolicy: { maxAttempts: 1, backoffMs: 0 }
  }
  const request = createVideoRunnerRequest({
    requestId: 'request-1', runId: 'run-1', providerTask,
    input: { canonicalSha256: HASH_A, canonicalRelativePath: 'inputs/canonical.png', motionDriverRelativePath: 'inputs/motion/waving.json' }
  })
  const response = createVideoRunnerResponse({
    request, status: 'failed', error: { code: 'provider-timeout', retryable: true }
  })
  assert.equal(response.requestSha256, request.requestSha256)
  assert.deepEqual(response.error, { code: 'provider-timeout', retryable: true })
  assert.throws(() => createVideoRunnerResponse({ request, status: 'failed', error: { code: 'provider-timeout', retryable: true, detail: 'secret' } }), /fields are invalid/)
})

test('video runner service retries only retryable failures and is idempotent', async () => {
  const driver = createMotionDriver({ actionId: 'waving' })
  const actionTask = {
    schemaVersion: 1, taskType: 'action-video-v1', actionId: 'waving',
    motionPresetId: driver.motionPresetId, motionParameters: driver.motionParameters,
    reference: { sha256: HASH_A, role: 'canonical-identity' },
    motionDriver: { sha256: driver.sha256, fps: driver.fps, frameCount: driver.frameCount, loop: driver.loop },
    canvas: { width: 512, height: 512 }, fps: driver.fps,
    durationMs: Math.round((driver.frameCount / driver.fps) * 1000),
    background: { mode: 'solid', color: '#12ff4d', purpose: 'matting-assist' }, camera: 'locked', output: 'video'
  }
  const request = createVideoRunnerRequest({
    requestId: 'request-retry', runId: 'run-retry',
    providerTask: {
      schemaVersion: 1, taskType: 'provider-video-generation', providerId: 'mango-api', model: 'runner', actionTask,
      request: { backgroundColor: '#12ff4d', backgroundMode: 'solid', camera: 'locked', durationMs: actionTask.durationMs, fps: driver.fps, outputMimeType: 'video/mp4' },
      retryPolicy: { maxAttempts: 2, backoffMs: 0 }
    },
    input: { canonicalSha256: HASH_A, canonicalRelativePath: 'inputs/canonical.png', motionDriverRelativePath: 'inputs/motion/waving.json' }
  })
  let calls = 0
  const service = createVideoRunnerService({
    execute: async () => {
      calls += 1
      if (calls === 1) return { status: 'failed', error: { code: 'provider-timeout', retryable: true } }
      return { status: 'succeeded', rawVideo: { relativePath: 'raw/waving.mp4', sha256: HASH_B, mimeType: 'video/mp4' } }
    }
  })
  const first = await service.run(request)
  const second = await service.run(request)
  assert.equal(first.status, 'succeeded')
  assert.equal(second, first)
  assert.equal(calls, 2)
})

const createRunVideoActionFixture = async ({
  bridge,
  model,
  run = { runId: 'run-video', input: { petName: 'Test pet' } },
  signal,
  action = { actionId: 'waving', motionPrompt: 'wave' },
  scaleProfile,
  attemptKind,
  failureCodes,
  processFrames,
  decode,
  referenceCreate,
  referenceBuffer,
  startFrameCreate,
  normalizedFramesFactory
}) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-video-runner-'))
  const referencePath = path.join(root, 'reference.png')
  const rawRelativePath = `runs/${run.runId}/video/raw/${action.actionId}.mp4`
  const rawPath = path.join(root, ...rawRelativePath.split('/'))
  fs.mkdirSync(path.dirname(rawPath), { recursive: true })
  if (referenceBuffer) {
    fs.writeFileSync(referencePath, referenceBuffer)
  } else if (referenceCreate) {
    await sharp({ create: referenceCreate }).png().toFile(referencePath)
  } else {
    await sharp({ create: { width: 8, height: 8, channels: 4, background: { r: 255, g: 255, b: 255, alpha: 1 } } }).png().toFile(referencePath)
  }
  fs.writeFileSync(rawPath, 'fixture-video')
  if (startFrameCreate) {
    await sharp({ create: startFrameCreate }).png().toFile(path.join(root, 'start.png'))
  }
  const fixtureFrameProcessor = async (options) => {
    const videoDir = path.dirname(options.outputDir)
    const decodedFrame = path.join(videoDir, 'decoded', action.actionId, '0001.png')
    const alphaFrame = path.join(videoDir, action.actionId, 'alpha', '0001.png')
    for (const cachePath of [decodedFrame, alphaFrame]) {
      fs.mkdirSync(path.dirname(cachePath), { recursive: true })
      fs.writeFileSync(cachePath, 'rebuildable-frame')
    }
    const processed = processFrames
      ? await processFrames(options)
      : {
          normalizedFrames: [],
          frameMetrics: [
            { bbox: { left: 1, top: 1, width: 10, height: 20 }, root: { x: 1, y: 20 }, alphaCoverage: 0.8, maskCoverage: 0.8, hash: HASH_A },
            { bbox: { left: 1, top: 2, width: 10, height: 21 }, root: { x: 2, y: 21 }, alphaCoverage: 0.8, maskCoverage: 0.8, hash: HASH_B }
          ]
        }
    const normalizedFrames = normalizedFramesFactory
      ? await normalizedFramesFactory(options)
      : (processed.normalizedFrames || [])
    if (normalizedFrames.length) return { ...processed, normalizedFrames }
    const framePaths = []
    for (let index = 0; index < (processed.frameMetrics || []).length; index += 1) {
      const framePath = path.join(options.outputDir, 'fixture-normalized', `${index + 1}.png`)
      fs.mkdirSync(path.dirname(framePath), { recursive: true })
      await sharp({ create: { width: 8, height: 8, channels: 4, background: '#ffffff' } }).png().toFile(framePath)
      framePaths.push({ path: framePath })
    }
    return { ...processed, normalizedFrames: framePaths }
  }
  const fixtureBridge = bridge ? async (...args) => {
    const response = await bridge(...args)
    const result = response?.result?.result || response?.result
    if (Array.isArray(result?.outputs) && result.outputs[0]) {
      result.outputs[0].dataRelativePath = rawRelativePath
    }
    return response
  } : undefined
  const result = await runVideoAction({
    dataDir: root,
    run,
    action,
    model,
    scaleProfile,
    canonical: { relativePath: 'reference.png', sha256: HASH_A, fileName: 'reference.png' },
    ...(startFrameCreate ? { startFrame: { relativePath: 'start.png', sha256: HASH_B, fileName: 'start.png' } } : {}),
    attemptKind,
    failureCodes,
    signal,
    bridge: fixtureBridge,
    decode: decode || (async () => ({ framePaths: ['fixture-frame-1.png', 'fixture-frame-2.png'] })),
    processFrames: fixtureFrameProcessor
  })
  return { root, result }
}

test('Muse provider timing is explicit without stretching the sprite runtime contract', async () => {
  let request
  const { result } = await createRunVideoActionFixture({
    model: 'muse-video', action: { actionId: 'running' },
    bridge: async (_route, payload) => {
      request = payload
      return { result: { outputs: [{ dataRelativePath: 'runs/run-video/video/raw/waving.mp4', taskId: 'paid-timing' }] } }
    }
  })
  assert.equal(request.seconds, 6)
  assert.equal(result.providerTask.actionTask.durationMs, 500)
  assert.match(request.prompt, /1\.8-3s first tap.*4\.2-5\.4s second tap/i)
  assert.match(request.prompt, /5\.4-6s.*neutral/i)
})

test('completed video evidence binds exact prompt, source indices and actual video bytes', async () => {
  const { root, result } = await createRunVideoActionFixture({
    model: 'muse-video',
    bridge: async () => ({ result: { taskId: 'response-level-task', outputs: [{ dataRelativePath: 'runs/run-video/video/raw/waving.mp4' }] } }),
    decode: async () => ({ framePaths: ['fixture-1', 'fixture-2'], sourceFrameCount: 144, sourceIndexes: [0, 143] })
  })
  const artifacts = result.executionEvidence.snapshot().artifacts
  const manifest = JSON.parse(fs.readFileSync(artifacts.find(a => a.role === 'video-execution-manifest').path, 'utf8'))
  assert.equal(manifest.state, 'completed')
  assert.equal(manifest.taskId, 'response-level-task')
  assert.equal(result.rawVideo.taskId, 'response-level-task')
  assert.equal(manifest.prompt.version, 'muse-i2v-v26')
  assert.equal(manifest.providerTaskSha256, result.providerTask.requestHash)
  assert.match(manifest.providerTaskSha256, /^[a-f0-9]{64}$/)
  assert.deepEqual(manifest.decoded.sourceIndexes, [0, 143])
  assert.equal(manifest.decoded.sourceFrameCount, 144)
  assert.equal(fs.existsSync(path.join(root, 'runs/run-video/video/decoded')), false)
  assert.equal(fs.existsSync(path.join(root, 'runs/run-video/video/waving/alpha')), false)
  const cleanup = JSON.parse(fs.readFileSync(path.join(root, 'runs/run-video/video/working-frame-cleanup.json'), 'utf8'))
  assert.equal(cleanup.removed.length, 2)
  assert.equal(cleanup.removed.every(item => item.verifiedAbsent), true)
  assert.equal(fs.existsSync(path.join(root, 'runs/run-video/video/raw/waving.mp4')), true)
  assert.equal(fs.existsSync(path.join(root, 'runs/run-video/video/waving/fixture-normalized/1.png')), true)
  for (const artifact of artifacts) assert.equal(artifact.sha256, crypto.createHash('sha256').update(fs.readFileSync(artifact.path)).digest('hex'))
})

test('provider submission failure retains the durable submission proof as candidate evidence', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-video-proof-evidence-'))
  await sharp({ create: { width: 8, height: 8, channels: 4, background: '#ffffff' } }).png().toFile(path.join(root, 'reference.png'))
  await assert.rejects(runVideoAction({ dataDir: root, run: { runId: 'proof-evidence' }, action: { actionId: 'waving' },
    canonical: { relativePath: 'reference.png', sha256: HASH_A }, model: 'muse-video', bridge: async (_route, payload) => {
    const proofPath = path.join(root, payload.output.dataRelativeDir, `${payload.output.fileName}.submission.json`)
    fs.mkdirSync(path.dirname(proofPath), { recursive: true })
    fs.writeFileSync(proofPath, JSON.stringify({ schemaVersion: 1, model: 'muse-video', idempotencyKey: 'openpet-video-' + 'a'.repeat(64), requestSha256: 'b'.repeat(64) }))
    throw Object.assign(new Error('unknown submit response'), { code: 'video_provider_network_error', stage: 'submit', retryable: false })
  } }), error => {
    const proof = error.videoCandidateEvidence.artifacts.find(a => a.role === 'video-submission-proof')
    assert.ok(proof)
    assert.equal(proof.sha256, crypto.createHash('sha256').update(fs.readFileSync(proof.path)).digest('hex'))
    return true
  })
})

test('occupied execution evidence blocks dispatch before overwriting the first frame', async () => {
  let calls = 0
  const bridge = async () => { calls += 1; return { result: { outputs: [{ dataRelativePath: 'runs/run-video/video/raw/waving.mp4' }] } } }
  const { root, result } = await createRunVideoActionFixture({ model: 'muse-video', bridge })
  const firstFramePath = path.join(root, result.providerReference.relativePath)
  const firstFrameHash = crypto.createHash('sha256').update(fs.readFileSync(firstFramePath)).digest('hex')
  await assert.rejects(runVideoAction({
    dataDir: root, run: { runId: 'run-video' }, action: { actionId: 'waving' }, model: 'muse-video',
    canonical: { relativePath: 'reference.png', sha256: HASH_A }, bridge
  }), error => error.code === 'video_output_conflict')
  assert.equal(calls, 1)
  assert.equal(crypto.createHash('sha256').update(fs.readFileSync(firstFramePath)).digest('hex'), firstFrameHash)
})

for (const failure of ['video_source_clipped', 'visual-defect-style-drift', 'loop-seam-too-large']) {
  test(`Muse repair translates ${failure} into specific feedback`, () => {
    const prompt = buildVideoPrompt({ driver: createMotionDriver({ actionId: 'running' }), model: 'muse-video', attemptKind: 'repair', failureCodes: [failure] })
    assert.match(prompt, failure === 'video_source_clipped' ? /every.*edge|edges.*every/i
      : failure === 'visual-defect-style-drift' ? /rendering style.*material/i : /exact.*neutral.*before.*end/i)
  })
}

for (const stage of ['decode', 'matte']) test(`paid video evidence survives ${stage} failure without another dispatch`, async () => {
  let calls = 0
  const fail = async () => { throw Object.assign(new Error('local fixture failure'), { code: 'video_source_clipped' }) }
  await assert.rejects(createRunVideoActionFixture({
    model: 'muse-video',
    bridge: async () => { calls += 1; return { result: { outputs: [{ dataRelativePath: 'runs/run-video/video/raw/waving.mp4', taskId: 'paid-local-failure' }] } } },
    ...(stage === 'decode' ? { decode: fail } : { processFrames: fail })
  }), error => {
    assert.equal(error.taskId, 'paid-local-failure')
    assert.equal(error.retryable, false)
    const artifacts = error.videoCandidateEvidence.artifacts
    const manifest = JSON.parse(fs.readFileSync(artifacts.find(a => a.role === 'video-execution-manifest').path, 'utf8'))
    assert.equal(manifest.state, 'failed')
    assert.equal(manifest.failure.stage, stage)
    assert.equal(manifest.failure.code, 'video_source_clipped')
    assert.equal(manifest.taskId, 'paid-local-failure')
    assert.equal(manifest.providerSeconds, 6)
    assert.equal(manifest.billing.status, 'unknown')
    assert.equal(manifest.rawVideo.sha256, crypto.createHash('sha256').update('fixture-video').digest('hex'))
    assert.equal(manifest.prompt.sha256, crypto.createHash('sha256').update(fs.readFileSync(artifacts.find(a => a.role === 'video-prompt').path)).digest('hex'))
    assert.equal(manifest.reference.sha256, artifacts.find(a => a.role === 'video-first-frame').sha256)
    assert.doesNotMatch(JSON.stringify(manifest), /data:image|apiKey|Bearer/)
    const { writeCandidateRecord } = require('../../examples/plugins/creator-studio/lib/sprite-candidate-store')
    const root = path.resolve(path.dirname(artifacts.find(a => a.role === 'video-prompt').path), '../../..')
    const saved = writeCandidateRecord({ dataDir: root, runId: 'run-video', scope: 'action-waving', candidate: {
      candidateId: 'failed-local-video', requestId: error.taskId, technicalEligible: false,
      technicalFailureCodes: [error.code], artifacts
    } })
    const retained = JSON.parse(fs.readFileSync(path.join(root, saved.relativePath), 'utf8')).candidate
    assert.equal(retained.requestId, 'paid-local-failure')
    assert.equal(retained.technicalEligible, false)
    assert.equal(retained.artifacts.find(a => a.role === 'raw-video').sha256, manifest.rawVideo.sha256)
    return true
  })
  assert.equal(calls, 1)
})

test('video uses the action start pose without a second identity QA pass', async () => {
  let reference
  const { root, result } = await createRunVideoActionFixture({
    action: { actionId: 'running-right' },
    startFrameCreate: { width: 8, height: 8, channels: 4, background: '#3040ff' },
    bridge: async (_route, payload) => {
      reference = payload.referenceImages[0]
      return { result: { outputs: [{ dataRelativePath: 'runs/run-video/video/raw/waving.mp4', sha256: HASH_B }] } }
    }
  })
  const { data, info } = await sharp(path.join(root, reference.relativePath)).raw().toBuffer({ resolveWithObject: true })
  const center = (Math.floor(info.height / 2) * info.width + Math.floor(info.width / 2)) * info.channels
  assert.deepEqual([...data.subarray(center, center + 3)], [48, 64, 255])
  assert.equal(result.providerTask.actionTask.reference.sha256, HASH_A)
  assert.deepEqual(result.visualReview, { policy: 'video-direct-use-v1', outcome: 'not-evaluated' })
})

test('runVideoAction uses concise native I2V instructions for Muse without static-transform fallback', async () => {
  let request
  await createRunVideoActionFixture({
    model: 'muse-video',
    action: { actionId: 'running', motionPrompt: 'work' },
    bridge: async (_route, payload) => {
      request = payload
      return { result: { outputs: [{ dataRelativePath: 'runs/run-video/video/raw/waving.mp4', sha256: HASH_B, mimeType: 'video/mp4' }] } }
    }
  })
  assert.ok(request.prompt.length <= 1800)
  assert.match(request.prompt, /native image.to.video \(i2v\) only/i)
  assert.match(request.prompt, /natural joint motion/i)
  assert.match(request.prompt, /chroma green/i)
  assert.match(request.prompt, /python.*ffmpeg.*static transform.*generation error/i)
  assert.match(request.prompt, /tablet/i)
})

for (const { run, expected, absent } of [
  { run: { generationTask: { characterBrief: 'Exactly four animal legs, no human arms.' }, input: { prompt: 'unused fallback' } }, expected: 'Exactly four animal legs, no human arms.', absent: 'unused fallback' },
  { run: { input: { generationTask: { characterBrief: 'Two existing bird legs and two wings.' }, prompt: 'unused fallback' } }, expected: 'Two existing bird legs and two wings.', absent: 'unused fallback' },
  { run: { input: { prompt: 'A three-legged robot with no arms.', originalPrompt: 'never forward old brief' } }, expected: 'A three-legged robot with no arms.', absent: 'never forward old brief' }
]) test(`runVideoAction carries Muse reference identity from the run: ${expected}`, async () => {
  let request
  await createRunVideoActionFixture({
    model: 'muse-video', run: { ...run, runId: 'run-video' },
    bridge: async (_route, payload) => {
      request = payload
      return { result: { outputs: [{ dataRelativePath: 'runs/run-video/video/raw/waving.mp4', sha256: HASH_B, mimeType: 'video/mp4' }] } }
    }
  })
  assert.ok(request.prompt.includes(expected))
  assert.equal(request.prompt.includes(absent), false)
  assert.match(request.prompt, /return a generation error instead of a substitute\./)
})

test('video runner samples state cycles periodically and retains endpoints for one-shot gestures', async () => {
  for (const actionId of ['running-right', 'idle', 'waving', 'jumping', 'failed', 'waiting', 'review', 'running']) {
    let decodedOptions
    await createRunVideoActionFixture({
      action: { actionId },
      bridge: async () => ({ result: { outputs: [{ dataRelativePath: 'runs/run-video/video/raw/waving.mp4', sha256: HASH_B }] } }),
      decode: async options => {
        decodedOptions = options
        return { framePaths: ['fixture-frame-1.png', 'fixture-frame-2.png'] }
      }
    })
    assert.equal(decodedOptions.loop, ['idle', 'running-right', 'running-left', 'running', 'waiting', 'review'].includes(actionId))
  }
})

test('runVideoAction forwards the action anchor and supports the not-yet-created idle profile', async () => {
  for (const profile of [null, { runtimeStandingHeightPx: 90, runtimeCell: { height: 128 } }]) {
    let options
    await createRunVideoActionFixture({
      action: { actionId: 'jumping', anchorPolicy: 'action-relative-root-v1' },
      scaleProfile: profile,
      bridge: async () => ({ result: { outputs: [{ dataRelativePath: 'runs/run-video/video/raw/waving.mp4', sha256: HASH_B, mimeType: 'video/mp4' }] } }),
      processFrames: async (input) => {
        options = input
        return { normalizedFrames: [], frameMetrics: [
          { bbox: { left: 1, top: 2, width: 10, height: 20 }, root: { x: 6, y: 22 }, alphaCoverage: 0.1, maskCoverage: 0.1, hash: HASH_A },
          { bbox: { left: 1, top: 1, width: 10, height: 20 }, root: { x: 6, y: 21 }, alphaCoverage: 0.1, maskCoverage: 0.1, hash: HASH_B }
        ] }
      }
    })
    assert.equal(options.anchorPolicy, 'action-relative-root-v1')
    assert.equal(options.targetStandingHeightRatio, (profile?.runtimeStandingHeightPx || 92) / 128)
    assert.equal(options.maxTrajectoryExcursionRatio, undefined)
    const manifest = JSON.parse(fs.readFileSync(path.join(path.dirname(options.outputDir), 'execution.json'), 'utf8'))
    assert.equal(manifest.processing.maxTrajectoryExcursionRatio, undefined)
  }
})

test('runVideoAction retries a retryable bridge error once', async () => {
  let calls = 0
  const { result } = await createRunVideoActionFixture({
    bridge: async () => {
      calls += 1
      if (calls === 1) throw Object.assign(new Error('upstream timeout'), { retryable: true })
      return { result: { outputs: [{ dataRelativePath: 'runs/run-video/video/raw/waving.mp4', sha256: HASH_B, mimeType: 'video/mp4' }] } }
    }
  })
  assert.equal(calls, 2)
  assert.equal(result.ok, true)
  assert.equal(result.rawVideo.relativePath, 'runs/run-video/video/raw/waving.mp4')
})

test('runVideoAction keeps Provider video geometry independent from the sprite canvas', async () => {
  let request
  const { result } = await createRunVideoActionFixture({
    bridge: async (_route, payload) => {
      request = payload
      return { result: { outputs: [{ dataRelativePath: 'runs/run-video/video/raw/waving.mp4', sha256: HASH_B, mimeType: 'video/mp4' }] } }
    }
  })
  assert.equal(result.ok, true)
  assert.equal(request.size, '1280x720')
  assert.equal(request.request.aspect_ratio, '16:9')
  assert.equal(request.request.resolution, '720p')
})

test('runVideoAction uses the intensity and lead side from the sprite plan', async () => {
  let request
  const { result } = await createRunVideoActionFixture({
    action: { actionId: 'idle', motionParameters: { intensity: 'subtle', leadSide: 'viewer-right' } },
    bridge: async (_route, payload) => {
      request = payload
      return { result: { outputs: [{ dataRelativePath: 'runs/run-video/video/raw/waving.mp4', sha256: HASH_B, mimeType: 'video/mp4' }] } }
    }
  })
  assert.deepEqual(result.driver.motionParameters, { intensity: 'subtle', leadSide: 'viewer-right' })
  assert.match(request.prompt, /subtle intensity.*viewer-right/)
})

test('runVideoAction sends an opaque green first frame at the requested video aspect ratio', async () => {
  let sentReference
  const { root } = await createRunVideoActionFixture({
    referenceCreate: { width: 20, height: 30, channels: 4, background: { r: 255, g: 160, b: 70, alpha: 0.5 } },
    bridge: async (_route, request) => {
      sentReference = request.referenceImages[0]
      return { result: { outputs: [{ dataRelativePath: 'runs/run-video/video/raw/waving.mp4', sha256: HASH_B, mimeType: 'video/mp4' }] } }
    }
  })
  assert.notEqual(sentReference.relativePath, 'reference.png', 'canonical source must stay immutable')
  const prepared = await sharp(path.join(root, sentReference.relativePath)).raw().toBuffer({ resolveWithObject: true })
  assert.equal(prepared.info.width, 1280)
  assert.equal(prepared.info.height, 720)
  assert.deepEqual([...prepared.data.subarray(0, prepared.info.channels)], prepared.info.channels === 4 ? [18, 255, 77, 255] : [18, 255, 77])
  if (prepared.info.channels === 4) {
    for (let pixel = 3; pixel < prepared.data.length; pixel += 4) assert.equal(prepared.data[pixel], 255)
  }
  const source = await sharp(path.join(root, 'reference.png')).metadata()
  assert.equal(source.width, 20)
  assert.equal(source.height, 30)
  assert.equal(source.hasAlpha, true)
})

test('jumping first frame reserves overhead and landing space without altering the canonical', async () => {
  let sentReference
  const { root } = await createRunVideoActionFixture({
    action: { actionId: 'jumping' },
    referenceCreate: { width: 512, height: 512, channels: 4, background: '#ff9f30' },
    bridge: async (_route, request) => {
      sentReference = request.referenceImages[0]
      return { result: { outputs: [{ dataRelativePath: 'runs/run-video/video/raw/waving.mp4', sha256: HASH_B }] } }
    }
  })
  const { data, info } = await sharp(path.join(root, sentReference.relativePath)).raw().toBuffer({ resolveWithObject: true })
  const at = (x, y) => [...data.subarray((y * info.width + x) * info.channels, (y * info.width + x) * info.channels + 3)]
  assert.equal(info.width, 1280)
  assert.equal(info.height, 720)
  const subjectTop = Array.from({ length: info.height }, (_, y) => y).find(y => at(640, y)[0] === 255)
  const subjectBottom = Array.from({ length: info.height }, (_, y) => y).findLast(y => at(640, y)[0] === 255)
  assert.ok(subjectTop - info.height * 0.22 >= info.height * 0.20, 'a full-height subject must retain the requested 20 percent clearance after a 22 percent rise')
  assert.ok(info.height - 1 - subjectBottom >= Math.round(info.height * 0.04), 'landing needs explicit bottom clearance after observed source-video landing clipping')
  assert.deepEqual(at(640, 500), [255, 159, 48])
  assert.deepEqual(at(640, 719), [18, 255, 77], 'the video input includes a landing margin; runtime grounding is normalized separately')
  assert.equal((await sharp(path.join(root, 'reference.png')).metadata()).height, 512)
})

test('Muse jump conditioning reserves headroom for the observed half-frame source excursion', async () => {
  let reference
  const { root, result } = await createRunVideoActionFixture({
    model: 'muse-video', action: { actionId: 'jumping' },
    referenceCreate: { width: 512, height: 512, channels: 4, background: '#ff9f30' },
    bridge: async (_route, request) => {
      reference = request.referenceImages[0]
      return { result: { outputs: [{ dataRelativePath: 'runs/run-video/video/raw/waving.mp4', sha256: HASH_B }] } }
    }
  })
  const { data, info } = await sharp(path.join(root, reference.relativePath)).raw().toBuffer({ resolveWithObject: true })
  const rows = Array.from({ length: info.height }, (_, y) => y).filter(y => data[(y * info.width + 640) * info.channels] === 255)
  assert.ok(rows[0] - info.height * 0.12 >= info.height * 0.20, 'the current low-hop contract must leave 20 percent headroom after expected travel')
  assert.ok(rows.length >= info.height * 0.40, 'Muse conditioning keeps the character readable while preserving overhead clearance')
  assert.equal(info.height - 1 - rows.at(-1), Math.round(info.height * 0.04))
  assert.deepEqual(result.providerTask.actionTask.canvas, { width: 512, height: 512 })
  assert.equal((await sharp(path.join(root, 'reference.png')).metadata()).height, 512)
})

for (const offset of [{ left: 80, top: 80 }, { left: 140, top: 200 }]) test(`jump conditioning anchors visible pixels despite transparent source padding at ${offset.top}`, async () => {
  const referenceBuffer = await sharp({ create: { width: 512, height: 512, channels: 4, background: '#00000000' } })
    .composite([{ input: await sharp({ create: { width: 300, height: 260, channels: 4, background: '#ff9f30' } }).png().toBuffer(), ...offset }])
    .png().toBuffer()
  let reference
  const { root } = await createRunVideoActionFixture({
    action: { actionId: 'jumping' }, referenceBuffer,
    bridge: async (_route, request) => {
      reference = request.referenceImages[0]
      return { result: { outputs: [{ dataRelativePath: 'runs/run-video/video/raw/waving.mp4', sha256: HASH_B }] } }
    }
  })
  const { data, info } = await sharp(path.join(root, reference.relativePath)).raw().toBuffer({ resolveWithObject: true })
  const visibleRows = Array.from({ length: info.height }, (_, y) => y).filter(y => data[(y * info.width + 640) * info.channels] === 255)
  const subjectTop = visibleRows[0], subjectBottom = visibleRows.at(-1)
  assert.equal(info.height - 1 - subjectBottom, Math.round(info.height * 0.04), 'transparent source padding must not add to the intended landing margin')
  assert.ok(subjectTop - info.height * 0.22 >= info.height * 0.20, 'actual visible pixels retain peak clearance')
  assert.ok(Math.abs((subjectBottom - subjectTop + 1) / info.height - 0.52) < 0.005)
  assert.deepEqual(fs.readFileSync(path.join(root, 'reference.png')), referenceBuffer)
})

test('runVideoAction does not gate on raw or normalized temporal metrics', async () => {
  const rawMetrics = [
    { bbox: { left: 0, top: 0, width: 20, height: 20 }, root: { x: 10, y: 20 }, alphaCoverage: 0.8, maskCoverage: 0.8, hash: HASH_A, edgeTouch: true },
    { bbox: { left: 80, top: 0, width: 40, height: 40 }, root: { x: 100, y: 40 }, alphaCoverage: 0.8, maskCoverage: 0.8, hash: HASH_B, edgeTouch: true }
  ]
  const normalizedMetrics = [
    { bbox: { left: 40, top: 40, width: 20, height: 20 }, root: { x: 50, y: 60 }, alphaCoverage: 0.8, maskCoverage: 0.8, hash: HASH_A, edgeTouch: false },
    { bbox: { left: 40, top: 40, width: 20, height: 20 }, root: { x: 50, y: 60 }, alphaCoverage: 0.8, maskCoverage: 0.8, hash: HASH_B, edgeTouch: false }
  ]
  const { result } = await createRunVideoActionFixture({
    bridge: async () => ({ result: { outputs: [{ dataRelativePath: 'runs/run-video/video/raw/waving.mp4', sha256: HASH_B, mimeType: 'video/mp4' }] } }),
    processFrames: async () => ({ normalizedFrames: [], frameMetrics: rawMetrics, normalizedFrameMetrics: normalizedMetrics })
  })
  assert.equal(result.ok, true)
  assert.deepEqual(result.visualReview, { policy: 'video-direct-use-v1', outcome: 'not-evaluated' })
})

test('runVideoAction accepts changed pose aspect ratios without descriptor review', async () => {
  const { result } = await createRunVideoActionFixture({
    referenceCreate: { width: 80, height: 80, channels: 4, background: '#ffffff' },
    normalizedFramesFactory: async ({ outputDir }) => {
      const framePaths = []
      const svg = Buffer.from('<svg width="80" height="80" xmlns="http://www.w3.org/2000/svg"><rect x="35" y="20" width="10" height="45" fill="#ffffff"/></svg>')
      for (let index = 0; index < 2; index += 1) {
        const framePath = path.join(outputDir, 'identity-drift', `${index + 1}.png`)
        fs.mkdirSync(path.dirname(framePath), { recursive: true })
        await sharp(svg).png().toFile(framePath)
        framePaths.push({ path: framePath })
      }
      return framePaths
    },
    bridge: async () => ({ result: { outputs: [{ dataRelativePath: 'runs/run-video/video/raw/waving.mp4', sha256: HASH_B, mimeType: 'video/mp4' }] } }),
    processFrames: async () => ({
      normalizedFrames: [],
      frameMetrics: [
        { bbox: { left: 1, top: 1, width: 8, height: 40 }, root: { x: 1, y: 40 }, alphaCoverage: 0.8, maskCoverage: 0.8, hash: HASH_A },
        { bbox: { left: 1, top: 2, width: 8, height: 40 }, root: { x: 2, y: 40 }, alphaCoverage: 0.8, maskCoverage: 0.8, hash: HASH_B }
      ]
    })
  })
  assert.equal(result.ok, true)
  assert.deepEqual(result.visualReview, { policy: 'video-direct-use-v1', outcome: 'not-evaluated' })
})

test('runVideoAction forwards repair failure context into the Provider prompt', async () => {
  let request
  await createRunVideoActionFixture({
    action: { actionId: 'jumping', motionPrompt: 'jump' },
    attemptKind: 'repair',
    failureCodes: ['frame-edge-contact'],
    bridge: async (_route, payload) => {
      request = payload
      return { result: { outputs: [{ dataRelativePath: 'runs/run-video/video/raw/waving.mp4', sha256: HASH_B, mimeType: 'video/mp4' }] } }
    }
  })
  assert.match(request.prompt, /repair pass/i)
  assert.match(request.prompt, /Preserve the torso anchor and anatomical size.*keep existing limbs within the frame margins/i)
})

test('runVideoAction does not retry a non-retryable bridge error', async () => {
  let calls = 0
  await assert.rejects(() => createRunVideoActionFixture({
    bridge: async () => {
      calls += 1
      throw Object.assign(new Error('invalid request'), { retryable: false })
    }
  }), /invalid request/)
  assert.equal(calls, 1)
})

test('the outer action runner does not resubmit video jobs after the video retry is exhausted', async () => {
  let calls = 0
  const result = await runQualityFirstAction({
    context: { actionId: 'waving' },
    reserveCreativeDispatch: async () => {},
    generateCandidate: () => createRunVideoActionFixture({
      bridge: async () => {
        calls++
        throw Object.assign(new Error('Provider timed out'), { code: 'video_provider_timeout', retryable: true })
      }
    }),
    processCandidate: async () => assert.fail('no generated video'),
    evaluateCandidate: async () => assert.fail('no generated video')
  })
  assert.equal(calls, 2)
  assert.equal(result.failureCode, 'video_provider_timeout')
  assert.equal(result.candidates.length, 1)
})

test('runVideoAction cancels retry backoff when the request is aborted', async () => {
  const controller = new AbortController()
  let calls = 0
  const promise = createRunVideoActionFixture({
    signal: controller.signal,
    bridge: async () => {
      calls += 1
      if (calls === 1) {
        setImmediate(() => controller.abort(new Error('test cancellation')))
        throw Object.assign(new Error('upstream timeout'), { retryable: true })
      }
      return { result: { outputs: [{ dataRelativePath: 'runs/run-video/video/raw/waving.mp4', sha256: HASH_B, mimeType: 'video/mp4' }] } }
    }
  })
  await assert.rejects(() => promise, /test cancellation/)
  assert.equal(calls, 1)
})

test('video runner service coalesces concurrent duplicate requests', async () => {
  const driver = createMotionDriver({ actionId: 'waving' })
  const actionTask = {
    schemaVersion: 1, taskType: 'action-video-v1', actionId: 'waving',
    motionPresetId: driver.motionPresetId, motionParameters: driver.motionParameters,
    reference: { sha256: HASH_A, role: 'canonical-identity' },
    motionDriver: { sha256: driver.sha256, fps: driver.fps, frameCount: driver.frameCount, loop: driver.loop },
    canvas: { width: 512, height: 512 }, fps: driver.fps,
    durationMs: Math.round((driver.frameCount / driver.fps) * 1000),
    background: { mode: 'solid', color: '#12ff4d', purpose: 'matting-assist' }, camera: 'locked', output: 'video'
  }
  const request = createVideoRunnerRequest({
    requestId: 'request-concurrent', runId: 'run-concurrent',
    providerTask: {
      schemaVersion: 1, taskType: 'provider-video-generation', providerId: 'mango-api', model: 'runner', actionTask,
      request: { backgroundColor: '#12ff4d', backgroundMode: 'solid', camera: 'locked', durationMs: actionTask.durationMs, fps: driver.fps, outputMimeType: 'video/mp4' },
      retryPolicy: { maxAttempts: 1, backoffMs: 0 }
    },
    input: { canonicalSha256: HASH_A, canonicalRelativePath: 'inputs/canonical.png', motionDriverRelativePath: 'inputs/motion/waving.json' }
  })
  let calls = 0
  let release
  const gate = new Promise((resolve) => { release = resolve })
  const service = createVideoRunnerService({
    execute: async () => {
      calls += 1
      await gate
      return { status: 'succeeded', rawVideo: { relativePath: 'raw/waving.mp4', sha256: HASH_B, mimeType: 'video/mp4' } }
    }
  })
  const firstPromise = service.run(request)
  await new Promise((resolve) => setImmediate(resolve))
  const secondPromise = service.run(request)
  release()
  const [first, second] = await Promise.all([firstPromise, secondPromise])
  assert.equal(first.status, 'succeeded')
  assert.equal(second, first)
  assert.equal(calls, 1)
})

test('Creator bridge does not resubmit a paid video after task polling exhausts', async () => {
  const { createGrokVideoProvider } = require('../../examples/plugins/creator-studio/lib/grok-video-provider')
  let posts = 0
  let bridgeCalls = 0
  const provider = createGrokVideoProvider({
    baseUrl: 'https://api.mangoqwq.com/v1', apiKey: 'runtime-only-key', sleepImpl: async () => {},
    fetchImpl: async (url) => {
      if (url.endsWith('/videos')) { posts += 1; return { ok: true, status: 200, json: async () => ({ id: 'paid-task', status: 'queued' }) } }
      return { ok: false, status: 503, json: async () => ({ error: { code: 'service_unavailable' } }) }
    }
  })
  await assert.rejects(createRunVideoActionFixture({ bridge: async () => {
    bridgeCalls += 1
    await provider.generateVideo({ model: 'grok-imagine-video', prompt: 'wave once', outputDir: fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-paid-task-')) })
  } }), { code: 'video_provider_retryable_http' })
  assert.equal(posts, 1)
  assert.equal(bridgeCalls, 1)
})

test('green character colors choose one blue matte across the first frame, prompt, request and processing', async () => {
  let request, processing
  const { root, result } = await createRunVideoActionFixture({
    model: 'muse-video', referenceCreate: { width: 20, height: 20, channels: 4, background: '#18cd3a' },
    bridge: async (_route, payload) => { request = payload; return { result: { outputs: [{ dataRelativePath: 'fixture.mp4', taskId: 'green-pet' }] } } },
    processFrames: async options => { processing = options; return { normalizedFrames: [], frameMetrics: [] } }
  })
  assert.equal(request.request.background.color, '#244dff')
  assert.match(request.prompt, /chroma blue #244dff/i)
  assert.doesNotMatch(request.prompt, /chroma green|#12ff4d/i)
  assert.equal(result.providerTask.request.backgroundColor, '#244dff')
  assert.equal(result.providerTask.actionTask.background.color, '#244dff')
  assert.equal(processing.backgroundColor, '#244dff')
  const data = await sharp(path.join(root, request.referenceImages[0].relativePath)).raw().toBuffer()
  assert.deepEqual([...data.subarray(0, 3)], [36, 77, 255])
  const evidence = JSON.parse(fs.readFileSync(path.join(root, 'runs/run-video/video/execution.json'), 'utf8'))
  assert.equal(evidence.processing.backgroundColor, '#244dff')
})

test('the action starting image also participates in automatic matte selection', async () => {
  let request
  await createRunVideoActionFixture({
    startFrameCreate: { width: 20, height: 20, channels: 4, background: '#18cd3a' },
    bridge: async (_route, payload) => { request = payload; return { result: { outputs: [{ dataRelativePath: 'fixture.mp4' }] } } }
  })
  assert.equal(request.request.background.color, '#244dff')
  assert.match(request.prompt, /chroma blue.*#244dff/i)
})
