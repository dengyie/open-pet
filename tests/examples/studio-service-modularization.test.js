const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { PassThrough } = require('node:stream')

const httpHelpers = require('../../examples/plugins/creator-studio/service/studio-http-helpers')
const publicViews = require('../../examples/plugins/creator-studio/service/studio-public-views')
const studioService = require('../../examples/plugins/creator-studio/service/studio-service')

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
})
