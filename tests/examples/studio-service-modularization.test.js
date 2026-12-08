const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { PassThrough } = require('node:stream')

const httpHelpers = require('../../examples/plugins/creator-studio/service/studio-http-helpers')
const publicText = require('../../examples/plugins/creator-studio/service/studio-public-text')
const fullPetReview = require('../../examples/plugins/creator-studio/service/studio-full-pet-review')
const publicViews = require('../../examples/plugins/creator-studio/service/studio-public-views')
const studioService = require('../../examples/plugins/creator-studio/service/studio-service')
const actionFrameHelpers = require('../../examples/plugins/creator-studio/lib/action-frame-helpers')
const actionFrameBuilder = require('../../examples/plugins/creator-studio/lib/action-frame-builder')

test('studio-http-helpers validates loopback Host headers, Origins, Sec-Fetch-Site, and Content-Type', () => {
  assert.equal(httpHelpers.SAFE_FRAME_FILE_PATTERN.test('0001.png'), true)
  assert.equal(httpHelpers.SAFE_FRAME_FILE_PATTERN.test('../0001.png'), false)
  assert.equal(httpHelpers.LOOPBACK_HOSTS.has('127.0.0.1'), true)
  assert.equal(httpHelpers.MUTATING_METHODS.has('POST'), true)

  assert.deepEqual(httpHelpers.parseLoopbackHostHeader('127.0.0.1:8794'), {
    hostname: '127.0.0.1',
    host: '127.0.0.1:8794',
    port: '8794'
  })
  assert.deepEqual(httpHelpers.parseLoopbackHostHeader('[::1]:8794'), {
    hostname: '[::1]',
    host: '[::1]:8794',
    port: '8794'
  })
  for (const badHost of ['', 'evil.com:8794', '127.0.0.1.nip.io', 'user@127.0.0.1', '127.0.0.1/path', '[::ffff:127.0.0.1]:8794', null]) {
    assert.equal(httpHelpers.parseLoopbackHostHeader(badHost), null)
  }

  const hostInfo = httpHelpers.parseLoopbackHostHeader('127.0.0.1:8794')
  assert.equal(httpHelpers.isAllowedLoopbackOrigin('http://127.0.0.1:8794', hostInfo), true)
  assert.equal(httpHelpers.isAllowedLoopbackOrigin('http://127.0.0.1:8794/', hostInfo), false)
  assert.equal(httpHelpers.isAllowedLoopbackOrigin('https://127.0.0.1:8794', hostInfo), false)
  assert.equal(httpHelpers.isAllowedLoopbackOrigin('http://localhost:8794', hostInfo), false)
  assert.equal(httpHelpers.isAllowedLoopbackOrigin('http://127.0.0.1:8795', hostInfo), false)

  assert.deepEqual(
    httpHelpers.validateLoopbackRequest({ method: 'GET', url: '/health', headers: { host: 'evil.com' } }),
    { ok: false, statusCode: 403, error: 'Forbidden host' }
  )
  assert.deepEqual(
    httpHelpers.validateLoopbackRequest({ method: 'GET', url: 'http://evil.example/health', headers: { host: '127.0.0.1:8794' } }),
    { ok: false, statusCode: 403, error: 'Forbidden request target' }
  )
  assert.deepEqual(
    httpHelpers.validateLoopbackRequest({
      method: 'POST',
      url: '/api/tasks/draft',
      headers: {
        host: '127.0.0.1:8794',
        'sec-fetch-site': 'cross-site',
        'content-type': 'application/json'
      }
    }),
    { ok: false, statusCode: 403, error: 'Cross-site mutating requests are forbidden' }
  )
  assert.deepEqual(
    httpHelpers.validateLoopbackRequest({
      method: 'PATCH',
      url: '/api/tasks/draft',
      headers: {
        host: '127.0.0.1:8794',
        origin: 'http://localhost:8794',
        'content-type': 'application/json'
      }
    }),
    { ok: false, statusCode: 403, error: 'Cross-origin mutating requests are forbidden' }
  )
  assert.deepEqual(
    httpHelpers.validateLoopbackRequest({
      method: 'DELETE',
      url: '/api/tasks/draft',
      headers: {
        host: '127.0.0.1:8794',
        origin: 'http://127.0.0.1:8794',
        'content-type': 'text/plain'
      }
    }),
    { ok: false, statusCode: 415, error: 'Content-Type must be application/json' }
  )

  const okPost = httpHelpers.validateLoopbackRequest({
    method: 'post',
    url: '/api/tasks/draft',
    headers: {
      host: '127.0.0.1:8794',
      origin: 'http://127.0.0.1:8794',
      'sec-fetch-site': 'same-origin',
      'content-type': 'application/json; charset=utf-8'
    }
  })
  assert.equal(okPost.ok, true)
  assert.equal(okPost.method, 'POST')
  assert.equal(okPost.url.pathname, '/api/tasks/draft')
})

test('studio-http-helpers readJsonBody enforces size limit and JSON parsing', async () => {
  const validStream = new PassThrough()
  const validPromise = httpHelpers.readJsonBody(validStream, 1024)
  validStream.end(JSON.stringify({ prompt: 'wave once' }))
  assert.deepEqual(await validPromise, { prompt: 'wave once' })

  const emptyStream = new PassThrough()
  const emptyPromise = httpHelpers.readJsonBody(emptyStream, 1024)
  emptyStream.end('   ')
  assert.deepEqual(await emptyPromise, {})

  const invalidStream = new PassThrough()
  const invalidPromise = httpHelpers.readJsonBody(invalidStream, 1024)
  invalidStream.end('{bad-json')
  await assert.rejects(invalidPromise, /Request body must be valid JSON/)

  const oversizeStream = new PassThrough()
  const oversizePromise = httpHelpers.readJsonBody(oversizeStream, 8)
  oversizeStream.write('0123456789')
  await assert.rejects(oversizePromise, /Request body is too large/)
})

test('studio-http-helpers assertPathInsideDataDir blocks traversal and resolves contained paths', (t) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-studio-helpers-'))
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }))

  const runsDir = path.join(dataDir, 'runs', 'run-1')
  fs.mkdirSync(runsDir, { recursive: true })
  const targetFile = path.join(runsDir, 'qa.json')
  fs.writeFileSync(targetFile, '{"ok":true}', 'utf-8')

  const safePath = httpHelpers.assertPathInsideDataDir({
    dataDir,
    targetPath: targetFile,
    label: 'QA file'
  })
  assert.equal(safePath, path.resolve(targetFile))
  assert.equal(httpHelpers.toDataRelativePath({ dataDir, targetPath: targetFile }), 'runs/run-1/qa.json')
  assert.equal(
    httpHelpers.resolveDataRelativeArtifactPath({
      dataDir,
      relativePath: 'runs/run-1/qa.json',
      label: 'QA file',
      expectedExtension: '.json'
    }),
    path.resolve(targetFile)
  )

  assert.throws(() => {
    httpHelpers.assertPathInsideDataDir({
      dataDir,
      targetPath: path.join(dataDir, '..', 'outside.json'),
      label: 'Outside file'
    })
  }, /Outside file must stay inside the Creator Studio data directory/)

  assert.throws(() => {
    httpHelpers.resolveDataRelativeArtifactPath({
      dataDir,
      relativePath: '../outside.json',
      label: 'Artifact'
    })
  }, /Artifact must be a data-relative path/)
})

test('studio-public-views redacts dataDir paths/secrets and sanitizes public run and full-pet review', (t) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-studio-views-'))
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }))

  const runDir = path.join(dataDir, 'runs', 'run-fp-1')
  const qaDir = path.join(runDir, 'qa')
  const sourceDir = path.join(runDir, 'source')
  const reviewDir = path.join(runDir, 'review')
  fs.mkdirSync(qaDir, { recursive: true })
  fs.mkdirSync(sourceDir, { recursive: true })
  fs.mkdirSync(reviewDir, { recursive: true })

  const sourcePng = path.join(sourceDir, 'candidate.png')
  const stalePng = path.join(sourceDir, 'stale.png')
  const contactSheetPng = path.join(reviewDir, 'contact-sheet.png')
  const idleGif = path.join(reviewDir, 'idle.gif')
  fs.writeFileSync(sourcePng, 'png')
  fs.writeFileSync(stalePng, 'png')
  fs.writeFileSync(contactSheetPng, 'png')
  fs.writeFileSync(idleGif, 'gif')

  const sourceQaPath = path.join(qaDir, 'source-image-qa.json')
  const atlasQaPath = path.join(qaDir, 'full-pet-atlas-qa.json')
  const rowQaPath = path.join(qaDir, 'full-pet-row-validation.json')
  fs.writeFileSync(sourceQaPath, JSON.stringify({
    ok: true,
    sourceRelativePath: 'runs/run-fp-1/source/stale.png'
  }))
  fs.writeFileSync(atlasQaPath, JSON.stringify({
    ok: true,
    visualReview: {
      contactSheet: 'runs/run-fp-1/review/contact-sheet.png',
      previews: [
        { actionId: 'idle', path: 'runs/run-fp-1/review/idle.gif', frameCount: 4, durations: [120, 120] },
        { actionId: 'not-official', path: 'runs/run-fp-1/review/idle.gif', frameCount: 4, durations: [120] }
      ]
    }
  }))
  fs.writeFileSync(rowQaPath, JSON.stringify({ ok: true, rows: 10 }))

  const redacted = publicViews.createPublicText({
    dataDir,
    value: `Failed at ${path.join(dataDir, 'runs', 'run-fp-1', 'error.log')} with Bearer secret-token-123`
  })
  assert.equal(redacted.includes(dataDir), false)
  assert.equal(redacted.includes('OPENPET_DATA_DIR/runs/run-fp-1/error.log'), true)
  assert.equal(redacted.includes('secret-token-123'), false)

  const run = {
    runId: 'run-fp-1',
    petId: 'pixel-fox',
    status: 'ready_for_review',
    taskStatus: 'confirmed',
    backend: 'provider',
    input: {
      petName: 'Pixel Fox',
      prompt: 'make a pixel fox pet pack',
      backend: 'provider'
    },
    generationTask: {
      mode: 'full-pet'
    },
    artifacts: {
      outputDir: path.join(runDir, 'output'),
      spritesheet: path.join(runDir, 'output', 'spritesheet.webp'),
      qa: atlasQaPath,
      sourceImageQa: sourceQaPath,
      generatedImage: {
        outputs: [{ dataRelativePath: 'runs/run-fp-1/source/candidate.png' }],
        modelSnapshot: { provider: 'openai', model: 'gpt-image-1' },
        promptBuilder: {
          version: 1,
          mode: 'full-pet',
          sections: ['identity'],
          promptPreview: { text: `Prompt in ${dataDir}/runs/run-fp-1`, truncated: false }
        }
      }
    },
    error: `Error inside ${dataDir}`
  }

  const publicRun = publicViews.createPublicRun({ dataDir, run })
  assert.equal(publicRun.backend, 'provider')
  assert.equal(publicRun.artifacts.qa, 'runs/run-fp-1/qa/full-pet-atlas-qa.json')
  assert.equal(publicRun.error, 'Error inside OPENPET_DATA_DIR')
  assert.equal(publicRun.wizardState.phase, 'ready-for-review')
  assert.equal(publicRun.wizardState.nextStep.label, 'Retry generation')
  assert.equal(publicRun.actionLane.buttonStates.approve.enabled, false)

  const blockedReview = publicViews.createFullPetReview({ dataDir, run })
  assert.equal(blockedReview.sourceImageMatchesCurrent, false)
  assert.equal(blockedReview.reviewGate.ready, false)
  assert.equal(blockedReview.visualReview.contactSheet, 'runs/run-fp-1/review/contact-sheet.png')
  assert.equal(blockedReview.visualReview.previews.length, 1)
  assert.equal(blockedReview.visualReview.previews[0].actionId, 'idle')
  assert.equal(blockedReview.visualReview.previews[0].previewUrl, '/api/runs/run-fp-1/full-pet/previews/idle.gif')

  // Matching source image unblocks the full-pet review gate
  fs.writeFileSync(sourceQaPath, JSON.stringify({
    ok: true,
    sourceRelativePath: 'runs/run-fp-1/source/candidate.png'
  }))
  const readyReview = publicViews.createFullPetReview({ dataDir, run })
  assert.equal(readyReview.sourceImageMatchesCurrent, true)
  assert.equal(readyReview.reviewGate.ready, true)

  // Imported phase clears sourceRelativePath and qaSourceImage
  const importedReview = publicViews.createFullPetReview({
    dataDir,
    run: { ...run, status: 'imported' }
  })
  assert.equal(importedReview.qaSourceImage, '')
  assert.equal(importedReview.sourceImageValidation.sourceRelativePath, '')
})

test('studio-service preserves exports and avoids circular module dependencies', () => {
  assert.equal(typeof studioService.createCreatorStudioServer, 'function')
  assert.equal(typeof studioService.startCreatorStudioService, 'function')
  assert.equal(typeof publicViews.createActionReview, 'function')
  assert.equal(typeof publicViews.createFullPetReviewGate, 'function')
  assert.equal(typeof publicViews.createFullPetVisualReview, 'function')

  for (const key of [
    'toPublicLogString',
    'createPublicText',
    'createPublicLogValue',
    'createPublicLogEntry',
    'createPublicTextList',
    'isDeveloperMode'
  ]) {
    assert.equal(publicViews[key], publicText[key], `studio-public-views should re-export ${key} identically`)
  }
  for (const key of [
    'OFFICIAL_FULL_PET_ACTION_ID_SET',
    'readFullPetAtlasValidation',
    'readFullPetRowValidation',
    'createFullPetReviewGate',
    'createFullPetVisualReview',
    'createFullPetRepairCoverage',
    'createFullPetReview'
  ]) {
    assert.equal(publicViews[key], fullPetReview[key], `studio-public-views should re-export ${key} identically`)
  }
  assert.deepEqual(
    Object.keys(actionFrameBuilder).sort(),
    [
      'buildActionFramesFromGeneratedImage',
      'buildCanonicalActionFramesFromGeneratedImage',
      'repairActionFrameFromGeneratedImage'
    ]
  )
})

test('studio-public-text sanitizes strings, nested values, lists, and developer mode flags', (t) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-public-text-'))
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }))

  const insideFile = path.join(dataDir, 'runs', 'r1', 'output.log')
  assert.equal(publicText.toPublicLogString({ dataDir, value: insideFile }), 'runs/r1/output.log')
  assert.equal(
    publicText.toPublicLogString({ dataDir, value: `Failed reading ${insideFile}` }),
    'Failed reading OPENPET_DATA_DIR/runs/r1/output.log'
  )
  assert.equal(publicText.toPublicLogString({ dataDir: '', value: 'plain text' }), 'plain text')

  const redacted = publicText.createPublicText({
    dataDir,
    value: `Path ${insideFile} key sk-top-secret-xyz`
  })
  assert.equal(redacted.includes(dataDir), false)
  assert.equal(redacted.includes('sk-top-secret-xyz'), false)
  assert.equal(redacted.includes('OPENPET_DATA_DIR/runs/r1/output.log'), true)

  const sanitizedObj = publicText.createPublicLogEntry({
    dataDir,
    entry: {
      count: 3,
      ok: true,
      nested: [insideFile, { msg: `At ${insideFile}` }]
    }
  })
  assert.deepEqual(sanitizedObj, {
    count: 3,
    ok: true,
    nested: ['runs/r1/output.log', { msg: 'At OPENPET_DATA_DIR/runs/r1/output.log' }]
  })

  assert.deepEqual(
    publicText.createPublicTextList({ dataDir, values: [insideFile, '', null, 'done'] }),
    ['runs/r1/output.log', 'done']
  )
  assert.deepEqual(publicText.createPublicTextList({ dataDir, values: 'not-array' }), [])

  assert.equal(publicText.isDeveloperMode(new URL('http://127.0.0.1/?developer=1')), true)
  assert.equal(publicText.isDeveloperMode(new URL('http://127.0.0.1/?developer=0')), false)
  assert.equal(publicText.isDeveloperMode(null), false)
})

test('studio-full-pet-review evaluates gates, visual review, repair coverage, and row/atlas QA', (t) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-full-pet-review-'))
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }))

  assert.equal(fullPetReview.OFFICIAL_FULL_PET_ACTION_ID_SET.has('idle'), true)
  assert.equal(fullPetReview.OFFICIAL_FULL_PET_ACTION_ID_SET.has('running-left'), true)
  assert.equal(fullPetReview.isFullPetReviewApplicable({ artifacts: { actionFrames: {} } }), false)
  assert.equal(fullPetReview.isFullPetReviewApplicable({ generationTask: { mode: 'full-pet' } }), true)
  assert.deepEqual(fullPetReview.createDefaultFullPetReviewGate().reviewGate, {
    status: 'ready',
    ready: true,
    reason: ''
  })

  const runDir = path.join(dataDir, 'runs', 'run-qf-1')
  const qaDir = path.join(runDir, 'qa')
  const reviewDir = path.join(runDir, 'review')
  fs.mkdirSync(qaDir, { recursive: true })
  fs.mkdirSync(reviewDir, { recursive: true })

  const atlasQaPath = path.join(qaDir, 'atlas-qa.json')
  const rowQaPath = path.join(qaDir, 'full-pet-row-validation.json')
  fs.writeFileSync(path.join(reviewDir, 'contact.png'), 'png')
  fs.writeFileSync(path.join(reviewDir, 'idle.gif'), 'gif')
  fs.writeFileSync(atlasQaPath, JSON.stringify({
    ok: true,
    visualReview: {
      contactSheet: 'runs/run-qf-1/review/contact.png',
      previews: [
        { actionId: 'idle', path: 'runs/run-qf-1/review/idle.gif', frameCount: 6, durations: [100, -5, 120] },
        { actionId: 'idle', path: 'runs/run-qf-1/review/missing.gif', frameCount: 6 },
        { actionId: 'bogus', path: 'runs/run-qf-1/review/idle.gif', frameCount: 6 }
      ]
    }
  }))
  fs.writeFileSync(rowQaPath, JSON.stringify({ ok: true, rowCount: 10 }))

  const run = {
    runId: 'run-qf-1',
    status: 'cancelled',
    generationTask: { mode: 'full-pet', pipeline: 'quality-first-v1' },
    artifacts: { qa: atlasQaPath },
    qualityFirst: {
      acceptedCanonical: { candidateId: 'cand-1', sha256: 'canon-sha' },
      actionResults: { idle: { ok: true }, waving: { ok: false, failureCode: 'timeout' } }
    }
  }
  assert.equal(fullPetReview.readFullPetAtlasValidation({ dataDir, run }).ok, true)
  assert.equal(fullPetReview.readFullPetRowValidation({ dataDir, run }).rowCount, 10)
  assert.equal(
    fullPetReview.readFullPetRowValidation({
      dataDir,
      run: { artifacts: { qa: path.join(dataDir, '..', 'outside.json') } }
    }),
    null
  )

  const visual = fullPetReview.createFullPetVisualReview({
    dataDir,
    run,
    atlasValidation: fullPetReview.readFullPetAtlasValidation({ dataDir, run })
  })
  assert.equal(visual.contactSheet, 'runs/run-qf-1/review/contact.png')
  assert.equal(visual.previews.length, 1)
  assert.deepEqual(visual.previews[0].durations, [100, 120])

  fs.writeFileSync(path.join(runDir, 'sprite-plan.json'), JSON.stringify({ hash: 'plan-h1' }))
  fs.writeFileSync(path.join(runDir, 'character-scale-profile.json'), JSON.stringify({ hash: 'profile-h1' }))
  fs.writeFileSync(path.join(runDir, 'full-pet-action-checkpoints.json'), JSON.stringify({
    version: 1,
    actions: {
      'running-right': {
        ok: true,
        row: { frames: [{ fileName: '0001.png' }] },
        bindings: { planHash: 'plan-h1', profileHash: 'profile-h1', canonicalHash: 'canon-sha' }
      }
    }
  }))

  const coverage = fullPetReview.createFullPetRepairCoverage({ dataDir, run })
  assert.equal(coverage.canRecoverRunningLeft, true)
  assert.equal(coverage.availableActionIds.includes('idle'), true)
  assert.equal(coverage.availableActionIds.includes('running-right'), true)
  assert.equal(coverage.omittedActionIds.includes('waving'), true)
  assert.deepEqual(coverage.actionAvailability.waving, { reason: 'timeout' })
})

test('action-frame-helpers computes bounds, crop, stabilization math, and QA quality metrics', async (t) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-action-helpers-'))
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }))

  assert.doesNotThrow(() => actionFrameHelpers.assertSafeActionId('wave-left_1'))
  assert.throws(() => actionFrameHelpers.assertSafeActionId('../bad'), /actionId is invalid/)
  assert.equal(actionFrameHelpers.normalizeFrameCount(8), 8)
  assert.throws(() => actionFrameHelpers.normalizeFrameCount(0), /frameCount must be between/)
  assert.equal(actionFrameHelpers.normalizeFrameIndex({ fileName: '0004.png', frameCount: 8 }), 3)
  assert.throws(() => actionFrameHelpers.normalizeFrameIndex({ fileName: '0009.png', frameCount: 8 }), /outside the action frame range/)

  const insideTarget = path.join(dataDir, 'runs', 'r1', 'qa', 'file.json')
  const safePath = actionFrameHelpers.assertWritablePathInsideDataDir({
    dataDir,
    targetPath: insideTarget,
    label: 'QA file'
  })
  assert.equal(safePath, path.resolve(insideTarget))
  actionFrameHelpers.writeJson(safePath, { ok: true })
  assert.equal(actionFrameHelpers.toDataRelativePath({ dataDir, targetPath: safePath }), 'runs/r1/qa/file.json')
  assert.throws(() => actionFrameHelpers.assertWritablePathInsideDataDir({
    dataDir,
    targetPath: path.join(dataDir, '..', 'escape.json'),
    label: 'QA file'
  }), /must stay inside the data directory/)

  assert.deepEqual(actionFrameHelpers.splitGridDimension({ size: 100, count: 4, index: 1 }), { start: 25, size: 25 })
  assert.equal(actionFrameHelpers.median([10, 2, 6, 4]), 5)
  assert.equal(actionFrameHelpers.clampFrameShift({
    requestedShift: 50,
    bounds: { left: 10, top: 10, right: 170, bottom: 180 },
    axis: 'x',
    dimension: 192
  }), 21)

  // Construct an 8x8 RGBA buffer with visible pixels at (2..5, 2..5)
  const width = 8
  const height = 8
  const data = Buffer.alloc(width * height * 4, 0)
  for (let y = 2; y <= 5; y += 1) {
    for (let x = 2; x <= 5; x += 1) {
      const idx = (y * width + x) * 4
      data[idx] = 200
      data[idx + 1] = 100
      data[idx + 2] = 50
      data[idx + 3] = 255
    }
  }
  const bounds = actionFrameHelpers.extractVisibleBounds({
    data,
    info: { width, height, channels: 4 }
  })
  assert.equal(bounds.left, 2)
  assert.equal(bounds.top, 2)
  assert.equal(bounds.right, 5)
  assert.equal(bounds.bottom, 5)
  assert.equal(bounds.width, 4)
  assert.equal(bounds.height, 4)
  assert.equal(bounds.visiblePixels, 16)
  assert.equal(bounds.baselineY, 5)
  assert.deepEqual(bounds.meanRgb, { r: 200, g: 100, b: 50 })

  const sharedCrop = actionFrameHelpers.createSharedSequenceCrop([{ width: 100, height: 100, bounds }])
  assert.deepEqual(sharedCrop, { left: 0, top: 0, width: 10, height: 10 })
  assert.deepEqual(actionFrameHelpers.normalizeSharedCrop({ left: 1, top: 2, width: 10, height: 12 }), {
    left: 1, top: 2, width: 10, height: 12
  })
  assert.equal(actionFrameHelpers.normalizeSharedCrop({ left: -1, top: 0, width: 10, height: 10 }), null)

  assert.equal(actionFrameHelpers.resolveRootStabilizationPolicy({ animationType: 'vertical_bounce' }).stabilizeY, false)
  assert.equal(actionFrameHelpers.resolveRootStabilizationPolicy({ animationType: 'stationary_loop' }).stabilizeY, true)

  const frames = [
    {
      fileName: '0001.png',
      width: actionFrameHelpers.FRAME_WIDTH,
      height: actionFrameHelpers.FRAME_HEIGHT,
      visiblePixels: 1200,
      frameBounds: { width: 60, height: 80, baselineY: 160, lowerRootX: 96, centroidX: 96, centroidY: 120 },
      sourceBounds: { left: 10, top: 10, right: 100, bottom: 100 },
      sourceCell: { width: 256, height: 256 }
    },
    {
      fileName: '0002.png',
      width: actionFrameHelpers.FRAME_WIDTH,
      height: actionFrameHelpers.FRAME_HEIGHT,
      visiblePixels: 1250,
      frameBounds: { width: 62, height: 82, baselineY: 161, lowerRootX: 96, centroidX: 96, centroidY: 118 },
      sourceBounds: { left: 12, top: 10, right: 102, bottom: 100 },
      sourceCell: { width: 256, height: 256 }
    }
  ]
  assert.equal(actionFrameHelpers.isCompleteFrameEvidence({ frames, frameCount: 2 }), true)
  const qa = await actionFrameHelpers.createActionFrameQuality({
    frames,
    frameCount: 2,
    extraction: { mode: 'action-sheet' },
    action: { actionId: 'wave', animationType: 'stationary_loop' }
  })
  assert.equal(qa.ok, true)
  assert.deepEqual(qa.errors, [])

  const badQa = await actionFrameHelpers.createActionFrameQuality({
    frames,
    frameCount: 2,
    extraction: { mode: 'action-sheet' },
    sheetLayout: { visibleUnusedCellCount: 1 }
  })
  assert.equal(badQa.ok, false)
  assert.ok(badQa.errors.includes('action_sheet_unused_cell_not_empty'))
})

test('creator-studio service and action-frame-helpers maintain an acyclic local require graph', () => {
  const repoRoot = path.resolve(__dirname, '..', '..')
  const serviceDir = path.join(repoRoot, 'examples', 'plugins', 'creator-studio', 'service')
  const actionFrameHelpersPath = path.join(repoRoot, 'examples', 'plugins', 'creator-studio', 'lib', 'action-frame-helpers.js')
  const actionFrameBuilderPath = path.join(repoRoot, 'examples', 'plugins', 'creator-studio', 'lib', 'action-frame-builder.js')

  const getLocalImports = (filePath) => {
    const source = fs.readFileSync(filePath, 'utf-8')
    const imports = []
    const requirePattern = /require\((['"])(\.[^'"]+)\1\)/g
    let match
    while ((match = requirePattern.exec(source)) !== null) {
      const resolved = require.resolve(path.resolve(path.dirname(filePath), match[2]))
      imports.push(resolved)
    }
    return imports
  }

  const serviceFiles = fs.readdirSync(serviceDir)
    .filter((name) => name.endsWith('.js'))
    .map((name) => path.join(serviceDir, name))

  const entryPoints = [...serviceFiles, actionFrameHelpersPath, actionFrameBuilderPath]
  const state = new Map()
  const stack = []

  const visit = (filePath) => {
    const status = state.get(filePath)
    if (status === 'visiting') {
      assert.fail(`Cyclic require detected: ${[...stack, filePath].join(' -> ')}`)
    }
    if (status === 'visited') return
    state.set(filePath, 'visiting')
    stack.push(filePath)
    for (const dep of getLocalImports(filePath)) {
      visit(dep)
    }
    stack.pop()
    state.set(filePath, 'visited')
  }

  for (const entry of entryPoints) {
    visit(entry)
  }

  const publicTextDeps = getLocalImports(path.join(serviceDir, 'studio-public-text.js'))
  assert.equal(publicTextDeps.includes(path.join(serviceDir, 'studio-public-views.js')), false)
  assert.equal(publicTextDeps.includes(path.join(serviceDir, 'studio-full-pet-review.js')), false)

  const fullPetReviewDeps = getLocalImports(path.join(serviceDir, 'studio-full-pet-review.js'))
  assert.equal(fullPetReviewDeps.includes(path.join(serviceDir, 'studio-public-views.js')), false)

  const helperDeps = getLocalImports(actionFrameHelpersPath)
  assert.equal(helperDeps.includes(actionFrameBuilderPath), false)
})
