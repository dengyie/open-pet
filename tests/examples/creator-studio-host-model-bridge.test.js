const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const {
  __testInternals,
  generateViaHostModelBridge
} = require('../../examples/plugins/creator-studio/lib/host-model-bridge')
const { buildCharacterAnchorPrompt } = require('../../examples/plugins/creator-studio/lib/anchor-prompt-builder')
const providerImageGeneration = require('../../examples/plugins/creator-studio/lib/provider-image-generation')

test('Provider image boundary admits only verified fallback models and filters outputs through the caller path policy', () => {
  assert.deepEqual(providerImageGeneration.buildHostPromptCandidateModels({
    preferredModel: 'image-primary',
    settings: { creatorWorkflowModelPolicy: {
      verifiedModels: ['image-fallback'], fallbackModels: ['image-fallback', 'unverified', 'IMAGE-FALLBACK']
    } }
  }), ['image-primary', 'image-fallback'])
  assert.deepEqual(providerImageGeneration.getSuccessfulGenerationModels({ primaryModel: ' image-primary ', stages: [
    { model: 'image-fallback', ok: true }, { model: 'failed-model', ok: false }
  ] }), ['image-primary', 'image-fallback'])
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-provider-image-output-'))
  try {
    fs.mkdirSync(path.join(dataDir, 'runs'), { recursive: true })
    fs.writeFileSync(path.join(dataDir, 'runs', 'valid.png'), 'image')
    assert.deepEqual(providerImageGeneration.filterExistingGeneratedOutputs({
      dataDir,
      outputs: [{ dataRelativePath: 'runs/valid.png' }, { dataRelativePath: '../escape.png' }, { dataRelativePath: '/tmp/escape.png' }]
    }), [{ dataRelativePath: 'runs/valid.png' }])
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true })
  }
})

test('Provider image boundary records a sanitized failed attempt without retrying the Host request', async () => {
  const error = Object.assign(new Error('Provider unavailable'), { requestId: '../secret-id' })
  let calls = 0
  await assert.rejects(providerImageGeneration.generateWithModelFallback({
    prompt: 'identity image', preferredModel: 'image-primary', requestedTimeoutMs: 5000,
    referenceImages: [{ role: 'canonical-reference' }],
    callHostImageGenerateImpl: async request => {
      calls += 1
      assert.equal(request.expectedModel, 'image-primary')
      assert.equal(request.promptVariants.length, 1)
      throw error
    }
  }), caught => {
    assert.equal(caught.modelAttempts[0].model, 'image-primary')
    assert.equal(caught.modelAttempts[0].requestId, '..-secret-id')
    assert.equal(caught.modelAttempts[0].referenceImageCount, 1)
    assert.equal(caught.modelAttempts[0].referenceRoles[0], 'canonical-reference')
    return true
  })
  assert.equal(calls, 1)
})

test('host model bridge clamps provider stages to the remaining workflow budget', () => {
  assert.equal(__testInternals.resolveGenerationStageTimeout({
    requestedTimeoutMs: 600000,
    deadlineMs: 11000,
    nowMs: 10000
  }), 1000)
  assert.throws(() => __testInternals.resolveGenerationStageTimeout({
    requestedTimeoutMs: 600000,
    deadlineMs: 10000,
    nowMs: 10000
  }), /exceeded the full-pet workflow time budget/i)
})

test('host model bridge preserves the configured 120 second provider timeout', () => {
  assert.equal(__testInternals.resolveCreatorProviderTimeout(120000), 120000)
  assert.equal(__testInternals.resolveCreatorProviderTimeout(0), 120000)
})

test('host model bridge rejects the removed legacy full-pet entry point', async () => {
  await assert.rejects(() => generateViaHostModelBridge({
    backend: 'provider',
    dataDir: '/tmp/not-used',
    run: {
      runId: 'legacy-full-pet',
      generationTask: { mode: 'full-pet', pipeline: 'legacy-keyframe-v1' }
    }
  }), (error) => {
    assert.equal(error?.code, 'legacy_full_pet_pipeline_removed')
    assert.match(error?.message || '', /quality-first-v1/)
    return true
  })
})

test('host model bridge delegates transient retry policy to the Host without resending the request', async () => {
  const requests = []
  let failure = null
  try {
    await __testInternals.generateWithModelFallback({
      prompt: 'wave',
      requestedTimeoutMs: 300000,
      referenceImages: [{ role: 'canonical-reference' }],
      runId: 'run-transient-retry',
      dataRelativeDir: 'runs/run-transient-retry/keyframes/start',
      settings: { creatorWorkflowModelPolicy: { verifiedModels: ['gpt-image-2'], fallbackModels: [] } },
      preferredModel: 'gpt-image-2',
      callHostImageGenerateImpl: async (request) => {
        requests.push(request)
        throw new Error('Image Provider generation failed with HTTP 524')
      }
    })
  } catch (error) {
    failure = error
  }

  assert.match(String(failure?.message || ''), /HTTP 524/)
  assert.equal(requests.length, 1)
  assert.equal(Object.hasOwn(requests[0], 'model'), false)
  assert.equal(requests[0].expectedModel, 'gpt-image-2')
  assert.deepEqual(failure.modelAttempts.map((attempt) => ({ model: attempt.model, ok: attempt.ok })), [
    { model: 'gpt-image-2', ok: false }
  ])
})

test('host model bridge preserves structured Host model failure attempts', async () => {
  const hostFailure = new Error('Image Provider generation failed with HTTP 524')
  hostFailure.code = 'provider_http_error'
  hostFailure.modelAttempts = [{
    model: 'gpt-image-2',
    ok: false,
    errorCode: 'provider_http_error',
    httpStatus: 524,
    timeoutMs: 120000,
    durationMs: 119000,
    requestId: 'request-524'
  }, {
    model: 'gpt-image-1',
    ok: false,
    errorCode: 'provider_timeout',
    httpStatus: 0,
    timeoutMs: 45000,
    durationMs: 45000,
    requestId: 'request-timeout'
  }]

  await assert.rejects(() => __testInternals.generateWithModelFallback({
    prompt: 'keep identity',
    requestedTimeoutMs: 120000,
    referenceImages: [{ role: 'canonical-reference' }],
    settings: { creatorWorkflowModelPolicy: { verifiedModels: ['gpt-image-2'], fallbackModels: [] } },
    preferredModel: 'gpt-image-2',
    callHostImageGenerateImpl: async () => { throw hostFailure }
  }), (error) => {
    assert.equal(error.code, 'provider_http_error')
    assert.deepEqual(error.modelAttempts.map((attempt) => ({
      model: attempt.model,
      errorCode: attempt.errorCode,
      httpStatus: attempt.httpStatus,
      requestId: attempt.requestId
    })), [{
      model: 'gpt-image-2',
      errorCode: 'provider_http_error',
      httpStatus: 524,
      requestId: 'request-524'
    }, {
      model: 'gpt-image-1',
      errorCode: 'provider_timeout',
      httpStatus: 0,
      requestId: 'request-timeout'
    }])
    return true
  })
})

test('host model bridge sends model-matched prompt variants for Host fallback', async () => {
  const requests = []
  const result = await __testInternals.generateWithModelFallback({
    prompt: 'opaque primary prompt',
    promptCompiler: { modelCapabilityProfile: 'gpt-image-2-v1', backgroundStrategy: 'solid-background-then-local-removal' },
    constraints: { width: 1024, height: 1024, transparent: false },
    requestedTimeoutMs: 300000,
    referenceImages: [{ role: 'canonical-reference' }],
    runId: 'run-model-aware-fallback',
    dataRelativeDir: 'runs/run-model-aware-fallback/keyframes/start',
    settings: {
      creatorWorkflowModelPolicy: {
        verifiedModels: ['gpt-image-2', 'gpt-image-1.5'],
        fallbackModels: ['gpt-image-1.5']
      }
    },
    preferredModel: 'gpt-image-2',
    buildPromptForModel: (model) => buildCharacterAnchorPrompt({ model, appearanceIntent: ['small mint-colored character'] }),
    callHostImageGenerateImpl: async (request) => {
      requests.push(request)
      return {
        result: {
          model: 'gpt-image-1.5',
          modelAttempts: [
            { model: 'gpt-image-2', ok: false },
            { model: 'gpt-image-1.5', ok: true }
          ]
        }
      }
    }
  })

  assert.equal(requests.length, 1)
  assert.equal(requests[0].expectedModel, 'gpt-image-2')
  assert.equal(Object.hasOwn(requests[0], 'model'), false)
  assert.equal(requests[0].promptVariants.length, 2)
  assert.equal(requests[0].promptVariants[0].model, 'gpt-image-2')
  assert.equal(requests[0].promptVariants[0].promptCompiler.modelCapabilityProfile, 'gpt-image-2-v1')
  assert.equal(requests[0].promptVariants[0].constraints.transparent, false)
  assert.doesNotMatch(requests[0].promptVariants[0].prompt, /transparent/i)
  assert.equal(requests[0].promptVariants[1].model, 'gpt-image-1.5')
  assert.equal(requests[0].promptVariants[1].promptCompiler.modelCapabilityProfile, 'gpt-image-edit-transparent-v1')
  assert.equal(requests[0].promptVariants[1].constraints.transparent, true)
  assert.match(requests[0].promptVariants[1].prompt, /fully transparent/i)
  assert.equal(result.selectedModel, 'gpt-image-1.5')
})

test('host model bridge prefers provider-safe prompt text over legacy builder text', async () => {
  const requests = []
  await __testInternals.generateWithModelFallback({
    prompt: 'safe primary prompt',
    promptCompiler: { modelCapabilityProfile: 'gpt-image-2-v1' },
    constraints: { width: 1024, height: 1024, transparent: false },
    requestedTimeoutMs: 300000,
    referenceImages: [{ role: 'canonical-reference' }],
    settings: { creatorWorkflowModelPolicy: { verifiedModels: ['gpt-image-2'], fallbackModels: [] } },
    preferredModel: 'gpt-image-2',
    buildPromptForModel: () => ({
      prompt: 'Create an OpenPet asset with internal workflow language.',
      providerPrompt: 'Create one complete full-body character image.',
      promptCompiler: { width: 1024, height: 1024, backgroundStrategy: 'solid-background-then-local-removal', modelCapabilityProfile: 'gpt-image-2-v1' }
    }),
    callHostImageGenerateImpl: async (request) => {
      requests.push(request)
      return { result: { model: 'gpt-image-2' } }
    }
  })

  assert.equal(requests[0].prompt, 'Create one complete full-body character image.')
  assert.equal(requests[0].promptVariants[0].prompt, 'Create one complete full-body character image.')
  assert.doesNotMatch(requests[0].promptVariants[0].prompt, /OpenPet|workflow/i)
})

test('host model bridge does not resend non-transient provider failures', async () => {
  const requests = []
  await assert.rejects(() => __testInternals.generateWithModelFallback({
    prompt: 'wave',
    requestedTimeoutMs: 300000,
    referenceImages: [{ role: 'canonical-reference' }],
    settings: { creatorWorkflowModelPolicy: { verifiedModels: ['gpt-image-2'], fallbackModels: [] } },
    preferredModel: 'gpt-image-2',
    callHostImageGenerateImpl: async (request) => {
      requests.push(request)
      throw new Error('Image Provider generation failed with HTTP 400')
    }
  }), /HTTP 400/)
  assert.equal(requests.length, 1)
})
