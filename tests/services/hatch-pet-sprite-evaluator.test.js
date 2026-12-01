const fs = require('node:fs')
const crypto = require('node:crypto')
const os = require('node:os')
const path = require('node:path')
const test = require('node:test')
const assert = require('node:assert/strict')
const sharp = require('sharp')

const { getQualityFirstQualityProfile } = require('../../examples/plugins/creator-studio/lib/pet-generation-quality-profile')
const {
  createSpriteEvaluatorRequest,
  evaluateCanonicalComparisonGate,
  isBoardUnreadableEvaluation,
  validateCanonicalComparisonEvaluation,
  evaluateVisualGate,
  recordSpriteEvaluation,
  validateSpriteEvaluation
} = require('../../apps/desktop/src/services/hatch-pet-sprite-evaluator')

const REGIONS = [
  { regionId: 'source', role: 'source-identity' },
  { regionId: 'candidate-1', role: 'canonical-candidate' }
]

const canonicalScores = (overrides = {}) => ({
  identity: 96,
  silhouette: 92,
  smallScale: 90,
  completeness: 98,
  style: 92,
  overall: 94,
  ...overrides
})

const canonicalEvaluation = (overrides = {}) => ({
  schemaVersion: 1,
  recommendation: 'pass',
  confidence: 0.95,
  scores: canonicalScores(),
  defects: [],
  ...overrides
})

test('perceptual action review tolerates cosmetic variation while retaining real semantic failures', () => {
  const base = { scope: 'grounded-action', confidence: 0.92, scores: { identity: 88, actionReadability: 85, crossFrame: 74, crossAction: 78, smallScale: 85, style: 78, overall: 83 }, profile: getQualityFirstQualityProfile(), regions: REGIONS }
  for (const code of ['cross-frame-inconsistent', 'cross-action-inconsistent', 'silhouette-inconsistent', 'style-drift']) {
    const gate = evaluateVisualGate({ ...base, defects: [{ code, severity: 'major', regionId: 'candidate-1' }] })
    assert.equal(gate.ok, true, code)
    assert.ok(gate.warnings.includes(`visual-defect-${code}`))
    assert.equal(gate.policy, 'dynamic-perceptual-v1')
  }
  const packageOnly = evaluateVisualGate({ ...base, defects: [{ code: 'package-action-conflict', severity: 'major', regionId: 'candidate-1' }] })
  assert.equal(packageOnly.ok, true)
  assert.ok(packageOnly.warnings.includes('visual-defect-package-action-conflict'))
  for (const code of ['identity-drift', 'incomplete-subject', 'action-unreadable']) {
    assert.equal(evaluateVisualGate({ ...base, defects: [{ code, severity: 'major', regionId: 'candidate-1' }] }).ok, false, code)
  }
  assert.equal(evaluateVisualGate({ ...base, defects: [{ code: 'style-drift', severity: 'blocking', regionId: 'candidate-1' }] }).ok, false)
})

test('perceptual evaluation records cannot overwrite the same board reviewed under the old policy', () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-review-policy-'))
  const base = { dataDir, runId: 'policy-run', scope: 'grounded-action', evidenceId: 'a'.repeat(64) }
  const old = recordSpriteEvaluation({ ...base, evaluation: { ...canonicalEvaluation(), gate: { version: 1, scope: base.scope, ok: false, outcome: 'repair', failures: ['visual-defect-style-drift'] } } })
  const current = recordSpriteEvaluation({ ...base, evaluation: { ...canonicalEvaluation(), gate: { version: 2, policy: 'dynamic-perceptual-v1', scope: base.scope, ok: true, outcome: 'pass', failures: [], warnings: ['visual-defect-style-drift'] } } })
  assert.notEqual(current, old)
  assert.equal(JSON.parse(fs.readFileSync(path.join(dataDir, old))).evaluation.gate.ok, false)
  const retained = JSON.parse(fs.readFileSync(path.join(dataDir, current))).evaluation.gate
  assert.equal(retained.policy, 'dynamic-perceptual-v1')
  assert.deepEqual(retained.warnings, ['visual-defect-style-drift'])
  const before = fs.readFileSync(path.join(dataDir, current))
  const repeated = recordSpriteEvaluation({ ...base, evaluation: { ...canonicalEvaluation(), scores: { ...canonicalEvaluation().scores, overall: 71 }, gate: { version: 2, policy: 'dynamic-perceptual-v1', scope: base.scope, ok: false, outcome: 'repair', failures: ['visual-score-overall-below-minimum'] } } })
  assert.notEqual(repeated, current, 'a second verdict for the same board must retain both immutable records')
  assert.deepEqual(fs.readFileSync(path.join(dataDir, current)), before)
})

test('prepared work source review declares articulation and uses the 80-point overall threshold', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-work-pose-intent-'))
  const boardPath = path.join(dir, 'board.png')
  await sharp({ create: { width: 128, height: 128, channels: 4, background: '#eee' } }).png().toFile(boardPath)
  const profile = getQualityFirstQualityProfile()
  const input = { scope: 'canonical', board: { path: boardPath, regions: REGIONS }, profile }
  for (const poseIntent of ['work-contact', 'work-lift']) {
    const request = await createSpriteEvaluatorRequest({ ...input, qa: { ok: true, poseIntent } })
    const payload = JSON.parse(request.messages[1].content[0].text)
    assert.equal(payload.poseIntent, poseIntent)
    assert.deepEqual(payload.minimumScores, { overall: 80 })
    assert.deepEqual(payload.diagnosticDimensionScores, Object.fromEntries(Object.entries(profile.visual.canonical).filter(([name]) => name !== 'overall')))
    assert.match(request.messages[0].content, /not a replacement canonical or a complete animation/)
    assert.match(request.messages[0].content, /overall score at least 80/i)
    assert.match(request.messages[0].content, /trace each.*shoulder.*tip/i)
    assert.match(request.messages[0].content, /additional.*holding.*resting.*identity-drift/i)
    assert.match(request.messages[0].content, /underside.*hidden.*viewer/i)
    assert.match(request.messages[0].content, poseIntent === 'work-contact' ? /contacts the visible screen interior/ : /lifts one paw-height/)
    if (poseIntent === 'work-contact') {
      assert.match(request.messages[0].content, /cross.*far rim.*press.*lower dark screen bar/i)
      assert.match(request.messages[0].content, /rim.*rest.*unreadable/i)
    }
  }
  const ordinary = await createSpriteEvaluatorRequest(input)
  assert.doesNotMatch(ordinary.messages[0].content, /newly prepared source pose/)
  for (const poseIntent of ['arbitrary instructions', {}, true]) {
    await assert.rejects(createSpriteEvaluatorRequest({ ...input, qa: { poseIntent } }), /pose intent is invalid/)
  }
  await assert.rejects(createSpriteEvaluatorRequest({ ...input, scope: 'final-package', qa: { poseIntent: 'work-contact' } }), /pose intent is invalid/)
})

test('prepared jump poses use the 80-point overall threshold and bounded articulation intents', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-jump-pose-intent-'))
  const boardPath = path.join(dir, 'board.png')
  await sharp({ create: { width: 128, height: 128, channels: 4, background: '#eee' } }).png().toFile(boardPath)
  const profile = getQualityFirstQualityProfile()
  const input = { scope: 'canonical', board: { path: boardPath, regions: [{ regionId: 'source', role: 'source-identity' }, { regionId: 'jump-pose', role: 'canonical-candidate' }] }, profile }
  for (const poseIntent of ['jump-crouch', 'jump-apex']) {
    const request = await createSpriteEvaluatorRequest({ ...input, qa: { ok: true, poseIntent } })
    const payload = JSON.parse(request.messages[1].content[0].text)
    assert.equal(payload.poseIntent, poseIntent)
    assert.deepEqual(payload.minimumScores, { overall: 80 })
    assert.deepEqual(payload.diagnosticDimensionScores, Object.fromEntries(Object.entries(profile.visual.canonical).filter(([name]) => name !== 'overall')))
    assert.match(request.messages[0].content, /jump-pose.*newly prepared source pose/)
    assert.match(request.messages[0].content, /overall score at least 80/i)
    assert.match(request.messages[0].content, /outline weight.*shading/)
    assert.match(request.messages[0].content, /original limb count.*shoulder.*tip/)
    assert.match(request.messages[0].content, poseIntent === 'jump-crouch' ? /crouch.*feet planted/ : /airborne.*feet tucked/)
    assert.doesNotMatch(request.messages[0].content, /holding one rigid tablet|work-pose/)
    await assert.rejects(createSpriteEvaluatorRequest({ ...input, scope: 'final-package', qa: { poseIntent } }), /pose intent is invalid/)
  }
})

test('strict evaluator rejects missing, unknown, non-numeric, and out-of-range scores', () => {
  assert.throws(() => validateSpriteEvaluation(canonicalEvaluation({ scores: { ...canonicalScores(), style: undefined } }), { scope: 'canonical', regions: REGIONS }), /scores must contain exactly/)
  assert.throws(() => validateSpriteEvaluation(canonicalEvaluation({ scores: { ...canonicalScores(), invented: 100 } }), { scope: 'canonical', regions: REGIONS }), /scores must contain exactly/)
  assert.throws(() => validateSpriteEvaluation(canonicalEvaluation({ scores: canonicalScores({ identity: '96' }) }), { scope: 'canonical', regions: REGIONS }), /identity must be a number/)
  assert.throws(() => validateSpriteEvaluation(canonicalEvaluation({ scores: canonicalScores({ identity: 101 }) }), { scope: 'canonical', regions: REGIONS }), /identity must be between 0 and 100/)
})

test('sprite evaluation version errors expose only the JSON type and never coerce values', () => {
  for (const [value, type] of [['1', 'string'], ['1-private-sentinel', 'string'], [2, 'number'], [true, 'boolean'], [null, 'null'], [[], 'array'], [{ private: 'private-sentinel' }, 'object']]) {
    for (const validate of [
      () => validateSpriteEvaluation(canonicalEvaluation({ schemaVersion: value }), { scope: 'canonical', regions: REGIONS }),
      () => validateCanonicalComparisonEvaluation({ schemaVersion: value, recommendation: 'pass', candidates: [] }, { regions: REGIONS })
    ]) {
      assert.throws(validate, error => {
        assert.match(error.message, new RegExp(`schemaVersion must be 1 \\(received ${type}\\)`))
        assert.doesNotMatch(error.message, /private-sentinel/)
        return true
      })
    }
  }
})

test('sprite evaluator explicitly requests a numeric version for individual and comparison tools', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-evaluation-version-'))
  const boardPath = path.join(dir, 'board.png')
  await sharp({ create: { width: 128, height: 128, channels: 4, background: '#eee' } }).png().toFile(boardPath)
  for (const scope of ['canonical', 'canonical-comparison']) {
    const request = await createSpriteEvaluatorRequest({ scope, board: { path: boardPath, regions: REGIONS }, profile: getQualityFirstQualityProfile() })
    assert.match(request.messages[0].content, /schemaVersion must be the JSON number 1/)
  }
})

test('image, background, and video review use perceptual dynamic matching instead of pixel correspondence', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-dynamic-review-'))
  const boardPath = path.join(dir, 'board.png')
  await sharp({ create: { width: 128, height: 128, channels: 4, background: '#eee' } }).png().toFile(boardPath)
  const createMotionDriver = require('../../examples/plugins/creator-studio/lib/motion-driver-registry').createMotionDriver
  const groundedDriver = createMotionDriver({ actionId: 'waiting' })
  const airborneDriver = createMotionDriver({ actionId: 'jumping' })
  const packageDriver = createMotionDriver({ actionId: 'review' })
  const cases = [
    { scope: 'canonical', regions: REGIONS, qa: { ok: true } },
    { scope: 'grounded-action', regions: [{ regionId: 'candidate', role: 'candidate-frame' }], qa: { ok: true, actionIntent: { actionId: 'waiting', loop: groundedDriver.loop, frameCount: groundedDriver.frameCount, framePlan: groundedDriver.framePlan } } },
    { scope: 'airborne-action', regions: [{ regionId: 'candidate', role: 'candidate-frame' }], qa: { ok: true, actionIntent: { actionId: 'jumping', loop: airborneDriver.loop, frameCount: airborneDriver.frameCount, framePlan: airborneDriver.framePlan } } },
    { scope: 'final-package', regions: [{ regionId: 'sequence-review', role: 'final-action-sequence' }], qa: { ok: true, actionIntents: [{ regionId: 'sequence-review', actionId: 'review', loop: packageDriver.loop, frameCount: packageDriver.frameCount, framePlan: packageDriver.framePlan }] } }
  ]
  for (const { scope, regions, qa } of cases) {
    const request = await createSpriteEvaluatorRequest({
      scope,
      board: { path: boardPath, regions },
      qa,
      profile: getQualityFirstQualityProfile()
    })
    assert.match(request.messages[0].content, /Do not compare corresponding pixels/i, scope)
    assert.match(request.messages[0].content, /background.*small rendering variations are acceptable/i, scope)
    assert.deepEqual(JSON.parse(request.messages[1].content[0].text).minimumScores, { overall: 80 })
  }
})

test('strict evaluator rejects unknown fields, defect codes, severities, and board regions', () => {
  assert.throws(() => validateSpriteEvaluation({ ...canonicalEvaluation(), planMutation: true }, { scope: 'canonical', regions: REGIONS }), /must contain exactly/)
  assert.throws(() => validateSpriteEvaluation(canonicalEvaluation({ defects: [{ code: 'invented', severity: 'major', regionId: 'candidate-1' }] }), { scope: 'canonical', regions: REGIONS }), /defect code is invalid/)
  assert.throws(() => validateSpriteEvaluation(canonicalEvaluation({ defects: [{ code: 'identity-drift', severity: 'warning', regionId: 'candidate-1' }] }), { scope: 'canonical', regions: REGIONS }), /defect severity is invalid/)
  assert.throws(() => validateSpriteEvaluation(canonicalEvaluation({ defects: [{ code: 'identity-drift', severity: 'major', regionId: 'missing' }] }), { scope: 'canonical', regions: REGIONS }), /unknown review-board region/)
})

test('code-owned canonical gate ignores a model pass recommendation below threshold', () => {
  const profile = getQualityFirstQualityProfile()
  const evaluation = validateSpriteEvaluation(canonicalEvaluation({ scores: canonicalScores({ overall: 79 }) }), { scope: 'canonical', regions: REGIONS })
  const gate = evaluateVisualGate({ scope: 'canonical', ...evaluation, profile, regions: REGIONS })
  assert.equal(gate.ok, false)
  assert.equal(gate.outcome, 'repair')
  assert.ok(gate.failures.includes('visual-score-overall-below-minimum'))
})

test('model recommendation cannot override a code-computed pass', () => {
  const profile = getQualityFirstQualityProfile()
  const evaluation = validateSpriteEvaluation(canonicalEvaluation({ recommendation: 'reject' }), { scope: 'canonical', regions: REGIONS })
  const gate = evaluateVisualGate({ scope: 'canonical', ...evaluation, profile, regions: REGIONS })
  assert.equal(gate.ok, true)
  assert.equal(gate.outcome, 'pass')
})

test('code-owned gate rejects blocking defects and cannot evaluate low confidence', () => {
  const profile = getQualityFirstQualityProfile()
  const blocking = validateSpriteEvaluation(canonicalEvaluation({ defects: [{ code: 'identity-drift', severity: 'blocking', regionId: 'candidate-1' }] }), { scope: 'canonical', regions: REGIONS })
  assert.equal(evaluateVisualGate({ scope: 'canonical', ...blocking, profile, regions: REGIONS }).outcome, 'reject')
  const uncertain = validateSpriteEvaluation(canonicalEvaluation({ confidence: 0.5 }), { scope: 'canonical', regions: REGIONS })
  const gate = evaluateVisualGate({ scope: 'canonical', ...uncertain, profile, regions: REGIONS })
  assert.equal(gate.ok, false)
  assert.equal(gate.outcome, 'cannot-evaluate')
  assert.ok(gate.failures.includes('visual-confidence-low'))
})

test('all-zero board-unreadable output is recognized as an invalid semantic evaluation', () => {
  assert.equal(isBoardUnreadableEvaluation({
    confidence: 0,
    scores: { identity: 0, actionReadability: 0, crossFrame: 0, crossAction: 0, smallScale: 0, style: 0, overall: 0 },
    defects: [{ code: 'board-unreadable', severity: 'blocking', regionId: 'source' }]
  }), true)
  assert.equal(isBoardUnreadableEvaluation({
    confidence: 0.1,
    scores: { identity: 0, actionReadability: 0, crossFrame: 0, crossAction: 0, smallScale: 0, style: 0, overall: 0 },
    defects: [{ code: 'board-unreadable', severity: 'blocking', regionId: 'source' }]
  }), false)
  assert.equal(isBoardUnreadableEvaluation({
    confidence: 0.8,
    scores: { identity: 0, silhouette: 0, smallScale: 0, completeness: 0, style: 0, overall: 0 },
    defects: [{ code: 'board-unreadable', severity: 'blocking', regionId: 'candidate-1' }]
  }), true)
})

test('action and final-package acceptance needs 80 overall and repairs semantic defects', () => {
  const profile = getQualityFirstQualityProfile()
  for (const [scope, scores] of [
    ['grounded-action', { identity: 90, actionReadability: 78, crossFrame: 95, crossAction: 88, smallScale: 85, style: 83, overall: 80 }],
    ['airborne-action', { identity: 90, actionReadability: 78, crossFrame: 95, crossAction: 88, smallScale: 85, style: 83, overall: 80 }],
    ['final-package', { identity: 90, actionDistinctness: 78, crossAction: 88, smallScale: 85, style: 83, overall: 80 }]
  ]) {
    const evaluation = validateSpriteEvaluation({
      schemaVersion: 1,
      recommendation: 'repair',
      confidence: 0.85,
      scores,
      defects: [{ code: 'action-unreadable', severity: 'minor', regionId: 'candidate-1' }]
    }, { scope, regions: REGIONS })
    const gate = evaluateVisualGate({ scope, ...evaluation, profile, regions: REGIONS })
    assert.equal(gate.ok, true, `${scope} with overall 80 should pass regardless of component scores and nonblocking defects`)
    assert.equal(gate.outcome, 'pass')

    const belowThreshold = evaluateVisualGate({ scope, ...evaluation, scores: { ...scores, overall: 79 }, profile, regions: REGIONS })
    assert.equal(belowThreshold.ok, false)
    assert.ok(belowThreshold.failures.includes('visual-score-overall-below-minimum'))

    const blocking = validateSpriteEvaluation({
      schemaVersion: 1,
      recommendation: 'pass',
      confidence: 0.95,
      scores: { ...scores, overall: 95 },
      defects: [{ code: 'identity-drift', severity: 'blocking', regionId: 'candidate-1' }]
    }, { scope, regions: REGIONS })
    assert.equal(evaluateVisualGate({ scope, ...blocking, profile, regions: REGIONS }).outcome, 'reject')

    const major = validateSpriteEvaluation({
      schemaVersion: 1,
      recommendation: 'pass',
      confidence: 0.95,
      scores: { ...scores, overall: 90 },
      defects: [{ code: 'incomplete-subject', severity: 'major', regionId: 'candidate-1' }]
    }, { scope, regions: REGIONS })
    const majorGate = evaluateVisualGate({ scope, ...major, profile, regions: REGIONS })
    assert.equal(majorGate.outcome, 'repair', `${scope} must repair a major defect even when overall passes`)
    assert.ok(majorGate.failures.includes('visual-defect-incomplete-subject'))
  }

  const observedPipPackage = evaluateVisualGate({
    scope: 'final-package',
    confidence: 0.87,
    scores: { identity: 88, actionDistinctness: 82, crossAction: 84, smallScale: 83, style: 85, overall: 83 },
    defects: [{ code: 'style-drift', severity: 'major', regionId: 'sequence-waving' }],
    profile,
    regions: [{ regionId: 'sequence-waving', role: 'final-action-sequence' }]
  })
  assert.equal(observedPipPackage.outcome, 'pass', 'cosmetic variation is diagnostic under the new policy; historical records remain unchanged')

  const preparedPose = validateSpriteEvaluation({
    schemaVersion: 1,
    recommendation: 'repair',
    confidence: 0.87,
    scores: { identity: 88, silhouette: 89, smallScale: 86, completeness: 98, style: 91, overall: 84 },
    defects: [{ code: 'action-unreadable', severity: 'major', regionId: 'candidate-1' }]
  }, { scope: 'canonical', regions: REGIONS })
  assert.equal(evaluateVisualGate({ scope: 'canonical', ...preparedPose, poseIntent: 'work-lift', profile, regions: REGIONS }).ok, true)
  assert.equal(evaluateVisualGate({ scope: 'canonical', ...preparedPose, profile, regions: REGIONS }).ok, false,
    'ordinary canonical identity review must retain its stricter visual profile')

  const preparedPoseStyleDrift = validateSpriteEvaluation({
    ...preparedPose,
    defects: [{ code: 'style-drift', severity: 'major', regionId: 'candidate-1' }]
  }, { scope: 'canonical', regions: REGIONS })
  assert.equal(evaluateVisualGate({ scope: 'canonical', ...preparedPoseStyleDrift, poseIntent: 'work-lift', profile, regions: REGIONS }).outcome, 'pass',
    'prepared action poses tolerate rendering variation when overall quality passes')
})

test('evaluator request contains one compressed review image and no mutable workflow authority', async () => {
  const boardDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-review-board-'))
  const boardPath = path.join(boardDir, 'review-board.png')
  await sharp({ create: { width: 2048, height: 1536, channels: 4, background: { r: 236, g: 239, b: 243, alpha: 1 } } }).png().toFile(boardPath)
  const originalBoardHash = crypto.createHash('sha256').update(fs.readFileSync(boardPath)).digest('hex')
  const request = await createSpriteEvaluatorRequest({
    scope: 'canonical',
    board: { path: boardPath, sha256: 'a'.repeat(64), regions: REGIONS, mimeType: 'image/png' },
    qa: { ok: true, failures: [], metrics: { bodyScaleCv: 0.01 } },
    profile: getQualityFirstQualityProfile()
  })
  const serialized = JSON.stringify(request)
  assert.equal(request.tool.function.name, 'hatch_pet_sprite_evaluation')
  const imagePart = request.messages[1].content.find((part) => part.type === 'image_url')
  assert.ok(imagePart)
  assert.match(imagePart.image_url.url, /^data:image\/jpeg;base64,/)
  const encodedBoard = Buffer.from(imagePart.image_url.url.split(',')[1], 'base64')
  const encodedMetadata = await sharp(encodedBoard).metadata()
  assert.equal(encodedMetadata.format, 'jpeg')
  assert.equal(encodedMetadata.width, 1536)
  assert.equal(encodedMetadata.height, 1152)
  assert.ok(encodedBoard.length < fs.statSync(boardPath).size)
  assert.equal(crypto.createHash('sha256').update(fs.readFileSync(boardPath)).digest('hex'), originalBoardHash)
  assert.match(request.messages[0].content, /Use board-unreadable only when the board itself is missing, blank, corrupted, or impossible to visually inspect/i)
  assert.match(request.messages[0].content, /When any sprite regions are visible, score their quality and use the specific visual defects instead/i)
  assert.equal(serialized.includes(boardPath), false)
  assert.equal(serialized.includes('approve'), false)
  assert.equal(serialized.includes('activate'), false)
})

test('evaluator regions locate the actual transmitted JPEG pixels after even and odd board resizing', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-evaluator-geometry-'))
  for (const [width, height] of [[2048, 1536], [1537, 1025]]) {
    const boardPath = path.join(dir, `${width}.png`)
    const left = Math.floor(width * 0.75), top = Math.floor(height * 0.75)
    await sharp(Buffer.from(`<svg width="${width}" height="${height}"><rect width="100%" height="100%" fill="#ee1111"/><rect x="${left}" y="${top}" width="${width - left}" height="${height - top}" fill="#1133ee"/></svg>`)).png().toFile(boardPath)
    const sourceHash = crypto.createHash('sha256').update(fs.readFileSync(boardPath)).digest('hex')
    const regions = [
      { regionId: 'source', role: 'source-identity', x: 0, y: 0, width: left, height },
      { regionId: 'candidate-1', role: 'canonical-candidate', x: left, y: top, width: width - left, height: height - top }
    ]
    const profile = getQualityFirstQualityProfile()
    const request = await createSpriteEvaluatorRequest({ scope: 'canonical', board: { path: boardPath, sha256: sourceHash, regions }, profile })
    const content = request.messages[1].content
    const payload = JSON.parse(content.find(part => part.type === 'text').text)
    const encoded = Buffer.from(content.find(part => part.type === 'image_url').image_url.url.split(',')[1], 'base64')
    const image = await sharp(encoded).raw().toBuffer({ resolveWithObject: true })
    assert.deepEqual(payload.imageGeometry, { sourceWidth: width, sourceHeight: height, width: image.info.width, height: image.info.height })
    assert.deepEqual(payload.minimumScores, { overall: 80 })
    assert.equal(payload.boardSha256, sourceHash)
    assert.equal(payload.regions[0].x + payload.regions[0].width, payload.regions[1].x, 'adjacent region edges must remain shared after rounding')
    for (const [i, region] of payload.regions.entries()) {
      assert.equal(region.regionId, regions[i].regionId)
      assert.ok(region.x >= 0 && region.y >= 0 && region.width > 0 && region.height > 0)
      assert.ok(region.x + region.width <= image.info.width && region.y + region.height <= image.info.height, JSON.stringify(region))
      const x = Math.floor(region.x + region.width / 2), y = Math.floor(region.y + region.height / 2)
      const offset = (y * image.info.width + x) * image.info.channels
      const expected = i === 0 ? [238, 17, 17] : [17, 51, 238]
      for (let channel = 0; channel < 3; channel++) assert.ok(Math.abs(image.data[offset + channel] - expected[channel]) < 8)
    }
    assert.equal(crypto.createHash('sha256').update(fs.readFileSync(boardPath)).digest('hex'), sourceHash)
  }
})

test('evaluator rejects invalid source rectangles instead of sending misleading geometry', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-evaluator-invalid-geometry-'))
  const boardPath = path.join(dir, 'board.png')
  await sharp({ create: { width: 128, height: 128, channels: 4, background: '#eee' } }).png().toFile(boardPath)
  for (const rect of [{ x: -1, y: 0, width: 64, height: 64 }, { x: 96, y: 0, width: 64, height: 64 }, { x: 0, y: 0, width: 0, height: 64 }, { x: 0 }]) {
    await assert.rejects(createSpriteEvaluatorRequest({ scope: 'canonical', board: { path: boardPath,
      regions: [{ regionId: 'candidate-1', role: 'canonical-candidate', ...rect }] }, profile: getQualityFirstQualityProfile() }), /region.*geometry|region.*bounds/i)
  }
})

test('action evaluator retains the intended motion and rejects an unlabeled action board', async () => {
  const boardDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-action-intent-'))
  const boardPath = path.join(boardDir, 'board.png')
  await sharp({ create: { width: 128, height: 128, channels: 4, background: '#eee' } }).png().toFile(boardPath)
  const input = { scope: 'grounded-action', board: { path: boardPath, sha256: 'a'.repeat(64), regions: REGIONS }, profile: getQualityFirstQualityProfile() }
  const actionIntent = { actionId: 'idle', loop: true, frameCount: 3, framePlan: ['neutral pose', 'visible breathing and blink', 'return to neutral pose'] }
  const request = await createSpriteEvaluatorRequest({ ...input, qa: { ok: true, actionIntent } })
  const payload = JSON.parse(request.messages[1].content.find((part) => part.type === 'text').text)
  assert.deepEqual(payload.actionIntent, actionIntent)
  assert.match(request.messages[0].content, /specified action/i)
  await assert.rejects(() => createSpriteEvaluatorRequest({ ...input, qa: { ok: true } }), /action intent/i)
  await assert.rejects(() => createSpriteEvaluatorRequest({ ...input, qa: { actionIntent: { ...actionIntent, frameCount: 4 } } }), /frame plan/i)
})

test('video evaluator receives detail and runtime regions with an explicit overall acceptance threshold', async () => {
  const boardDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-video-review-evidence-'))
  const boardPath = path.join(boardDir, 'board.png')
  await sharp({ create: { width: 2048, height: 1536, channels: 4, background: '#eee' } }).png().toFile(boardPath)
  const regions = [
    { regionId: 'frame-1', role: 'candidate-frame', x: 256, y: 512, width: 512, height: 512 },
    { regionId: 'runtime-frame-1', role: 'runtime-frame', x: 1088, y: 64, width: 128, height: 128 }
  ]
  const profile = getQualityFirstQualityProfile()
  const request = await createSpriteEvaluatorRequest({
    scope: 'grounded-action', board: { path: boardPath, regions }, profile,
    qa: { actionIntent: { actionId: 'idle', loop: true, frameCount: 1, framePlan: ['one blink with a still body'] } }
  })
  const payload = JSON.parse(request.messages[1].content.find(part => part.type === 'text').text)
  assert.deepEqual(payload.regions, [
    { regionId: 'frame-1', role: 'candidate-frame', x: 192, y: 384, width: 384, height: 384 },
    { regionId: 'runtime-frame-1', role: 'runtime-frame', x: 816, y: 48, width: 96, height: 96 }
  ])
  assert.deepEqual(payload.minimumScores, { overall: 80 })
  assert.deepEqual(payload.diagnosticDimensionScores, Object.fromEntries(Object.entries(profile.visual.groundedAction).filter(([name]) => name !== 'overall')))
  assert.match(request.messages[0].content, /overall.*holistic product-quality score.*not.*arithmetic mean or minimum/i)
  assert.match(request.messages[0].content, /diagnostic dimension.*concrete product.usability defect/i)
  assert.match(request.messages[0].content, /128-pixel source output/)
  assert.match(request.messages[0].content, /whole-board.*resiz/i)
  assert.match(request.messages[0].content, /Report actual defects in either set of regions/)
})

test('work-state evaluator resolves stationary task processing and uses the overall acceptance threshold', async () => {
  const boardDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-work-intent-'))
  const boardPath = path.join(boardDir, 'board.png')
  await sharp({ create: { width: 128, height: 128, channels: 4, background: '#eee' } }).png().toFile(boardPath)
  const profile = getQualityFirstQualityProfile()
  const request = await createSpriteEvaluatorRequest({
    scope: 'grounded-action', board: { path: boardPath, regions: REGIONS }, profile,
    qa: { actionIntent: { actionId: 'running', loop: true, frameCount: 1, framePlan: ['focused work gesture'] } }
  })
  assert.match(request.messages[0].content, /running.*stationary task.processing/i)
  assert.match(request.messages[0].content, /locomotion.*running-right.*running-left/i)
  const payload = JSON.parse(request.messages[1].content.find(part => part.type === 'text').text)
  assert.deepEqual(payload.minimumScores, { overall: 80 })
  assert.match(request.messages[0].content, /overall score at least 80/i)
  assert.equal(payload.actionIntent.actionId, 'running')
})

test('review-state evaluator uses inspection semantics while retaining the registered plan and quality thresholds', async () => {
  const boardDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-review-intent-'))
  const boardPath = path.join(boardDir, 'board.png')
  await sharp({ create: { width: 128, height: 128, channels: 4, background: '#eee' } }).png().toFile(boardPath)
  const profile = getQualityFirstQualityProfile()
  const driver = require('../../examples/plugins/creator-studio/lib/motion-driver-registry').createMotionDriver({ actionId: 'review' })
  const actionIntent = { actionId: 'review', loop: driver.loop, frameCount: driver.frameCount, framePlan: driver.framePlan }
  const request = await createSpriteEvaluatorRequest({ scope: 'grounded-action', board: { path: boardPath, regions: REGIONS }, profile, qa: { actionIntent } })
  assert.match(request.messages[0].content, /review.*inspection.*comparison/i)
  assert.match(request.messages[0].content, /head.*observation.*acknowledgement/i)
  assert.match(request.messages[0].content, /overall score at least 80/i)
  const payload = JSON.parse(request.messages[1].content.find(part => part.type === 'text').text)
  assert.deepEqual(payload.actionIntent, actionIntent)
  assert.deepEqual(payload.minimumScores, { overall: 80 })
})

test('evaluation evidence is atomically stored under dataDir with a relative path', () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-sprite-evaluation-'))
  const relativePath = recordSpriteEvaluation({
    dataDir,
    runId: 'run-1',
    scope: 'canonical',
    evaluation: { ...canonicalEvaluation(), absolutePath: '/Users/private/secret.png', token: 'sk-secret' }
  })
  assert.equal(relativePath, 'runs/run-1/evaluations/canonical.json')
  assert.equal(fs.existsSync(path.join(dataDir, relativePath)), true)
  assert.equal(fs.readdirSync(path.dirname(path.join(dataDir, relativePath))).some((name) => name.includes('.tmp-')), false)
  assert.equal(fs.readFileSync(path.join(dataDir, relativePath), 'utf8').includes(dataDir), false)
  assert.equal(fs.readFileSync(path.join(dataDir, relativePath), 'utf8').includes('absolutePath'), false)
  assert.equal(fs.readFileSync(path.join(dataDir, relativePath), 'utf8').includes('sk-secret'), false)
  assert.throws(() => recordSpriteEvaluation({ dataDir, runId: '../escape', scope: 'canonical', evaluation: canonicalEvaluation() }), /runId is invalid/)
})

test('evaluation evidence uses board-bound ids so candidates never overwrite each other', () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-sprite-evaluation-candidates-'))
  const first = recordSpriteEvaluation({ dataDir, runId: 'run-1', scope: 'grounded-action', evidenceId: 'a'.repeat(64), evaluation: canonicalEvaluation() })
  const second = recordSpriteEvaluation({ dataDir, runId: 'run-1', scope: 'grounded-action', evidenceId: 'b'.repeat(64), evaluation: canonicalEvaluation() })
  assert.notEqual(first, second)
  assert.equal(fs.existsSync(path.join(dataDir, first)), true)
  assert.equal(fs.existsSync(path.join(dataDir, second)), true)
})

test('canonical comparison accepts one to four candidate records and passes when any candidate passes', () => {
  const regions = [
    ...REGIONS,
    { regionId: 'candidate-2', role: 'canonical-candidate' },
    { regionId: 'candidate-3', role: 'canonical-candidate' }
  ]
  const evaluation = validateCanonicalComparisonEvaluation({
    schemaVersion: 1,
    recommendation: 'pass',
    candidates: regions.slice(1).map((region, index) => ({
      candidateId: region.regionId,
      confidence: 0.95,
      scores: canonicalScores({ overall: index === 1 ? 79 : 94 }),
      defects: []
    }))
  }, { regions })
  const result = evaluateCanonicalComparisonGate({ evaluation, profile: getQualityFirstQualityProfile(), regions })
  assert.equal(result.ok, true)
  assert.equal(result.candidateGates['candidate-1'].ok, true)
  assert.equal(result.candidateGates['candidate-2'].ok, false)
  assert.ok(result.candidateGates['candidate-2'].failures.includes('visual-score-overall-below-minimum'))

  const singleRegions = REGIONS
  const single = validateCanonicalComparisonEvaluation({
    schemaVersion: 1,
    recommendation: 'pass',
    candidates: [{ candidateId: 'candidate-1', confidence: 0.95, scores: canonicalScores({ overall: 94 }), defects: [] }]
  }, { regions: singleRegions })
  assert.equal(evaluateCanonicalComparisonGate({ evaluation: single, profile: getQualityFirstQualityProfile(), regions: singleRegions }).ok, true)
  assert.throws(() => validateCanonicalComparisonEvaluation({
    schemaVersion: 1,
    recommendation: 'pass',
    candidates: [
      { ...evaluation.candidates[0], candidateId: 'unknown' },
      evaluation.candidates[1],
      evaluation.candidates[2]
    ]
  }, { regions }), /unknown canonical candidate region/)
})

test('canonical comparison propagates cannot-evaluate and reject instead of always asking for repair', () => {
  const regions = [...REGIONS, { regionId: 'candidate-2', role: 'canonical-candidate' }]
  const profile = getQualityFirstQualityProfile()
  const gateFor = (candidates) => evaluateCanonicalComparisonGate({
    evaluation: validateCanonicalComparisonEvaluation({ schemaVersion: 1, recommendation: 'repair', candidates }, { regions }),
    profile,
    regions
  })

  const unreadable = gateFor(regions.slice(1).map((region) => ({
    candidateId: region.regionId,
    confidence: 0.95,
    scores: canonicalScores(),
    defects: [{ code: 'board-unreadable', severity: 'blocking', regionId: region.regionId }]
  })))
  assert.equal(unreadable.ok, false)
  assert.equal(unreadable.outcome, 'cannot-evaluate')

  const allBlocking = gateFor(regions.slice(1).map((region) => ({
    candidateId: region.regionId,
    confidence: 0.95,
    scores: canonicalScores(),
    defects: [{ code: 'incomplete-subject', severity: 'blocking', regionId: region.regionId }]
  })))
  assert.equal(allBlocking.outcome, 'reject')

  const mixed = gateFor([
    {
      candidateId: 'candidate-1',
      confidence: 0.95,
      scores: canonicalScores(),
      defects: [{ code: 'incomplete-subject', severity: 'blocking', regionId: 'candidate-1' }]
    },
    { candidateId: 'candidate-2', confidence: 0.95, scores: canonicalScores({ overall: 79 }), defects: [] }
  ])
  assert.equal(mixed.outcome, 'repair', 'a repairable candidate still keeps the board in the repair loop')
})

test('perceptual prompts use overall 80; frozen verdicts remain stable across board order and bilingual intent', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-frozen-score-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const boardPath = path.join(dir, 'board.png')
  await sharp({ create: { width: 128, height: 128, channels: 4, background: '#eee' } }).png().toFile(boardPath)
  const profile = getQualityFirstQualityProfile()
  const regions = [...REGIONS, { regionId: 'candidate-2', role: 'canonical-candidate' }]
  const scoreEvidence = (scores, regionId) => Object.fromEntries(Object.keys(scores).map(name => [
    name, Object.freeze({ regionId, observation: 'The original outline and ear shape remain visible.' })
  ]))
  const candidates = Object.freeze(regions.slice(1).map(({ regionId }, index) => {
    const scores = Object.freeze({ ...profile.visual.canonical, identity: profile.visual.canonical.identity - index * 0.01 })
    return Object.freeze({ candidateId: regionId, confidence: profile.visual.confidence, scores, defects: Object.freeze([]), scoreEvidence: Object.freeze(scoreEvidence(scores, regionId)) })
  }))
  const comparisonRequest = await createSpriteEvaluatorRequest({ scope: 'canonical-comparison', board: { path: boardPath, regions }, profile })
  const [{ content: rubric }, { content: [{ text: payload }] }] = comparisonRequest.messages
  assert.match(rubric, /overall score at least 80/)
  assert.match(rubric, /Do not compare corresponding pixels/)
  assert.match(rubric, /holistic product-quality score/)
  assert.equal(JSON.parse(payload).minimumScores.overall, 80)
  const gateFor = (records, boardRegions) => evaluateCanonicalComparisonGate({
    evaluation: validateCanonicalComparisonEvaluation({ schemaVersion: 1, recommendation: 'reject', candidates: records }, { regions: boardRegions, requireScoreEvidence: true }),
    profile,
    regions: boardRegions
  })
  const gate = gateFor(candidates, regions)
  assert.deepEqual(gateFor(candidates.slice().reverse(), [regions[0], regions[2], regions[1]]), gate)
  assert.equal(gate.candidateGates['candidate-1'].outcome, 'pass')
  assert.equal(gate.candidateGates['candidate-2'].outcome, 'pass', 'small diagnostic identity variations do not block an overall passing image')
  assert.throws(() => gateFor([{ ...candidates[0], scoreEvidence: candidates[1].scoreEvidence }, candidates[1]], regions), /own canonical candidate/)
  assert.throws(() => gateFor([{ ...candidates[0], scoreEvidence: undefined }, candidates[1]], regions), /candidate fields/)

  const scope = 'grounded-action'
  const board = { path: boardPath, regions: [{ regionId: 'frame-1', role: 'candidate-frame' }] }
  for (const framePlan of [['The pet blinks without moving its body.'], ['宠物眨眼，身体保持不动。']]) {
    const actionIntent = { actionId: 'idle', loop: true, frameCount: 1, framePlan }
    const request = await createSpriteEvaluatorRequest({ scope, board, qa: { actionIntent }, profile })
    const actionPayload = JSON.parse(request.messages[1].content[0].text)
    assert.deepEqual(actionPayload.actionIntent, actionIntent)
    const scores = profile.visual.groundedAction
    const evaluation = validateSpriteEvaluation({
      ...canonicalEvaluation({ scores, confidence: profile.visual.confidence, recommendation: 'reject' }),
      scoreEvidence: scoreEvidence(scores, 'frame-1')
    }, { scope, regions: board.regions, requireScoreEvidence: true })
    assert.equal(evaluateVisualGate({ ...evaluation, scope, profile, regions: board.regions }).outcome, 'pass')
    assert.equal(evaluateVisualGate({
      ...evaluation, scores: { ...scores, overall: 79.99 }, scope, profile, regions: board.regions
    }).outcome, 'repair')
  }
})

test('canonical evaluator tool schema requires exactly the candidate regions on the attached board', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-canonical-tool-schema-'))
  const boardPath = path.join(dataDir, 'board.png')
  await sharp({ create: { width: 8, height: 8, channels: 4, background: '#fff' } }).png().toFile(boardPath)
  const regions = [
    { regionId: 'source', role: 'source-identity' },
    ...[1, 2, 3, 4].map((index) => ({ regionId: `candidate-${index}`, role: 'canonical-candidate' }))
  ]
  const request = await createSpriteEvaluatorRequest({
    scope: 'canonical-comparison',
    board: { path: boardPath, sha256: 'a'.repeat(64), regions },
    qa: { ok: true, failures: [], metrics: {} },
    profile: getQualityFirstQualityProfile()
  })
  const candidatesSchema = request.tool.function.parameters.properties.candidates
  assert.equal(candidatesSchema.minItems, 4)
  assert.equal(candidatesSchema.maxItems, 4)
  assert.match(request.tool.function.description, /four canonical sprite candidates/i)
})

test('canonical evaluation evidence retains all four paid candidate score records', () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-canonical-evidence-four-'))
  const candidates = [1, 2, 3, 4].map((index) => ({
    candidateId: `candidate-${index}`,
    confidence: 0.95,
    scores: canonicalScores({ overall: 90 + index }),
    defects: []
  }))
  const relativePath = recordSpriteEvaluation({
    dataDir,
    runId: 'run-four',
    scope: 'canonical-comparison',
    evidenceId: 'a'.repeat(64),
    evaluation: { schemaVersion: 1, recommendation: 'pass', candidates }
  })
  const stored = JSON.parse(fs.readFileSync(path.join(dataDir, relativePath), 'utf8'))
  assert.equal(stored.evaluation.candidates.length, 4)
})

test('final evaluator maps every visible sequence to its registered intent and retains strict package scores', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-final-intents-'))
  const boardPath = path.join(dir, 'board.png')
  await sharp({ create: { width: 128, height: 128, channels: 4, background: '#eee' } }).png().toFile(boardPath)
  const regions = [
    { regionId: 'sequence-running', role: 'final-action-sequence', x: 0, y: 0, width: 64, height: 64 },
    { regionId: 'sequence-review', role: 'final-action-sequence', x: 0, y: 64, width: 64, height: 64 }
  ]
  const actionIntents = ['running', 'review'].map(actionId => {
    const driver = require('../../examples/plugins/creator-studio/lib/motion-driver-registry').createMotionDriver({ actionId })
    return { regionId: `sequence-${actionId}`, actionId, loop: driver.loop, frameCount: driver.frameCount, framePlan: driver.framePlan }
  })
  const profile = getQualityFirstQualityProfile()
  const input = { scope: 'final-package', board: { path: boardPath, regions }, profile }
  const request = await createSpriteEvaluatorRequest({ ...input, qa: { ok: true, actionIntents } })
  const payload = JSON.parse(request.messages[1].content.find(part => part.type === 'text').text)
  assert.deepEqual(payload.actionIntents, actionIntents)
  assert.deepEqual(payload.minimumScores, { overall: 80 })
  assert.match(request.messages[0].content, /running.*stationary task.processing/i)
  assert.match(request.messages[0].content, /review.*inspection/i)
  await assert.rejects(createSpriteEvaluatorRequest({ ...input, qa: { actionIntents: actionIntents.slice(0, 1) } }), /intent.*sequence|sequence.*intent/i)
  await assert.rejects(createSpriteEvaluatorRequest({ ...input, qa: { actionIntents: [actionIntents[0], actionIntents[0]] } }), /intent.*sequence|sequence.*intent/i)
})

test('final idle sequence uses the same complete natural-blink policy as individual idle review', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-final-idle-'))
  const boardPath = path.join(dir, 'board.png')
  await sharp({ create: { width: 128, height: 128, channels: 4, background: '#eee' } }).png().toFile(boardPath)
  const driver = require('../../examples/plugins/creator-studio/lib/motion-driver-registry').createMotionDriver({ actionId: 'idle' })
  const intent = { actionId: 'idle', loop: driver.loop, frameCount: driver.frameCount, framePlan: driver.framePlan }
  const board = { path: boardPath, regions: [{ regionId: 'sequence-idle', role: 'final-action-sequence', x: 0, y: 0, width: 128, height: 128 }] }
  const final = await createSpriteEvaluatorRequest({ scope: 'final-package', board, profile: getQualityFirstQualityProfile(), qa: { actionIntents: [{ regionId: 'sequence-idle', ...intent }] } })
  const individual = await createSpriteEvaluatorRequest({ scope: 'grounded-action', board: { ...board, regions: [{ ...board.regions[0], role: 'candidate-frame' }] }, profile: getQualityFirstQualityProfile(), qa: { actionIntent: intent } })
  const idlePolicy = 'Evaluate idle against its declared frame plan; a natural blink with a still body is a complete idle action. Do not require a wave, translation, or large gesture.'
  assert.ok(individual.messages[0].content.includes(idlePolicy))
  assert.ok(final.messages[0].content.includes(idlePolicy), 'package review must not silently impose larger gestures than idle review')
  const payload = JSON.parse(final.messages[1].content.find(part => part.type === 'text').text)
  assert.deepEqual(payload.minimumScores, { overall: 80 })
})
