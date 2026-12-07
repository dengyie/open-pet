'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const sharp = require('sharp')

const repoRoot = path.resolve(__dirname, '../..')
const canonicalServicePath = path.join(repoRoot, 'packages/shared/runtime/image-generation-model-service.cjs')
const shimServicePath = path.join(repoRoot, 'apps/desktop/src/services/image-generation-model-service.js')
const submoduleDir = path.join(repoRoot, 'packages/shared/runtime/image-generation')

const configAndUrl = require(path.join(submoduleDir, 'config-and-url.cjs'))
const referenceTransport = require(path.join(submoduleDir, 'reference-transport.cjs'))
const providerRequests = require(path.join(submoduleDir, 'provider-requests.cjs'))
const canonicalService = require(canonicalServicePath)
const shimService = require(shimServicePath)

const extractRelativeRequires = (filePath) => {
  const source = fs.readFileSync(filePath, 'utf8')
  const specs = []
  const pattern = /\brequire\s*\(\s*(['"`])([^'"`]+)\1\s*\)/g
  let match
  while ((match = pattern.exec(source)) !== null) {
    specs.push(match[2])
  }
  return specs
}

test('image-generation submodules have a strictly acyclic dependency DAG with no back-reference to the facade', () => {
  const files = {
    'config-and-url.cjs': path.join(submoduleDir, 'config-and-url.cjs'),
    'reference-transport.cjs': path.join(submoduleDir, 'reference-transport.cjs'),
    'provider-requests.cjs': path.join(submoduleDir, 'provider-requests.cjs'),
    'image-generation-model-service.cjs': canonicalServicePath
  }

  const edges = new Map()
  for (const [name, filePath] of Object.entries(files)) {
    const specs = extractRelativeRequires(filePath)
    if (name !== 'image-generation-model-service.cjs') {
      assert.equal(
        specs.some((spec) => spec.includes('image-generation-model-service')),
        false,
        `${name} must never require image-generation-model-service.cjs`
      )
    }
    const resolvedTargets = specs
      .filter((spec) => spec.startsWith('.'))
      .map((spec) => path.resolve(path.dirname(filePath), spec))
      .map((abs) => path.basename(abs))
      .filter((base) => Object.hasOwn(files, base))
    edges.set(name, resolvedTargets)
  }

  assert.deepEqual(edges.get('config-and-url.cjs'), [])
  assert.deepEqual(edges.get('reference-transport.cjs'), ['config-and-url.cjs'])
  assert.deepEqual(
    [...edges.get('provider-requests.cjs')].sort(),
    ['config-and-url.cjs', 'reference-transport.cjs']
  )
  assert.deepEqual(
    [...edges.get('image-generation-model-service.cjs')].sort(),
    ['config-and-url.cjs', 'provider-requests.cjs', 'reference-transport.cjs']
  )

  // Verify topological acyclicity via DFS
  const visiting = new Set()
  const visited = new Set()
  const visit = (node) => {
    if (visited.has(node)) return
    assert.equal(visiting.has(node), false, `Cycle detected at ${node}`)
    visiting.add(node)
    for (const dep of edges.get(node) || []) visit(dep)
    visiting.delete(node)
    visited.add(node)
  }
  for (const node of Object.keys(files)) visit(node)
})

test('image-generation-model-service preserves 100% export parity with the desktop compatibility shim', () => {
  const expectedKeys = [
    'DEFAULT_IMAGE_GENERATION_MODEL_CONFIG',
    'VERIFIED_CREATOR_WORKFLOW_IMAGE_MODELS',
    'createCreatorWorkflowModelPolicy',
    'createImageGenerationModelService',
    'isVerifiedCreatorWorkflowImageModel'
  ]
  const canonicalKeys = Object.keys(canonicalService).sort()
  const shimKeys = Object.keys(shimService).sort()

  assert.deepEqual(canonicalKeys, expectedKeys)
  assert.deepEqual(shimKeys, canonicalKeys)
  for (const key of canonicalKeys) {
    assert.strictEqual(shimService[key], canonicalService[key])
  }
})

test('config-and-url normalizes legacy config, builds endpoint URLs, and classifies errors/models', () => {
  const normalizedLocal = configAndUrl.normalizeConfig({
    defaultBackend: 'local',
    local: {
      endpoint: 'http://127.0.0.1:7860/v1/',
      model: 'local-model',
      timeoutMs: 45000,
      maxConcurrentJobs: 3
    }
  })
  assert.equal(normalizedLocal.baseUrl, 'http://127.0.0.1:7860/v1')
  assert.equal(normalizedLocal.model, 'local-model')
  assert.equal(normalizedLocal.timeoutMs, 45000)
  assert.equal(normalizedLocal.maxConcurrentJobs, 3)
  assert.equal(configAndUrl.buildProviderEndpointUrl('https://api.example.test/v1/', '/images/edits'), 'https://api.example.test/v1/images/edits')
  assert.equal(configAndUrl.getUrlHost('https://api.example.test:8443/v1'), 'api.example.test:8443')
  assert.equal(configAndUrl.maskSecret('sk-test-9876'), '••••9876')

  assert.deepEqual(configAndUrl.classifyImageProviderHttpFailure(401), {
    code: 'auth_failed',
    message: 'Image Provider rejected the API key'
  })
  assert.deepEqual(configAndUrl.classifyImageProviderHttpFailure(502), {
    code: 'provider_unhealthy',
    message: 'Image Provider responded with HTTP 502'
  })
  assert.equal(configAndUrl.isOptionalModelsProbeStatus(404), true)
  assert.equal(configAndUrl.isOptionalModelsProbeStatus(500), false)
  assert.equal(configAndUrl.extractProviderBusinessError({ error: { message: 'quota exceeded' } }), 'quota exceeded')
  assert.equal(configAndUrl.extractProviderBusinessError({ data: [{ b64_json: 'abc' }] }), '')

  const policy = configAndUrl.createCreatorWorkflowModelPolicy({
    config: { model: 'gpt-image-2' },
    catalog: { models: ['gpt-image-2', 'gpt-image-1.5', 'other-model'] }
  })
  assert.deepEqual(policy.verifiedModels, ['gpt-image-1.5', 'gpt-image-2'])
  assert.deepEqual(policy.fallbackModels, ['gpt-image-1.5'])
  assert.equal(policy.preferredModelVerified, true)

  assert.throws(
    () => configAndUrl.normalizeProviderPromptVariants({
      model: 'gpt-image-2',
      variants: [{
        model: 'gpt-image-2',
        prompt: 'transparent background',
        promptCompiler: {
          promptCompilerVersion: 3,
          modelCapabilityProfile: 'gpt-image-2-v1',
          backgroundStrategy: 'solid-background-then-local-removal'
        },
        constraints: { width: 512, height: 512, transparent: false }
      }]
    }),
    (error) => error?.code === 'image_prompt_capability_conflict'
  )
})

test('reference-transport enforces dataDir containment, builds requests, and persists outputs atomically', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-img-mod-ref-'))
  const outsideDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-img-mod-out-'))
  try {
    assert.throws(
      () => referenceTransport.ensureInsideDataDir({ dataDir, dataRelativeDir: '../escape' }),
      /allowed data directory/
    )
    const { targetDir, relativeDir } = referenceTransport.ensureInsideDataDir({
      dataDir,
      dataRelativeDir: 'runs/mod-test/outputs'
    })

    const refPath = path.join(dataDir, 'ref.png')
    await sharp({ create: { width: 32, height: 32, channels: 4, background: '#33aa66' } }).png().toFile(refPath)

    const outsideRefPath = path.join(outsideDir, 'outside.png')
    fs.writeFileSync(outsideRefPath, Buffer.from('outside'))
    await assert.rejects(
      () => referenceTransport.normalizeReferenceImages([{ path: outsideRefPath }], { dataDir }),
      (error) => error?.code === 'reference_image_unusable'
    )

    const normalized = await referenceTransport.normalizeReferenceImages([{
      path: refPath,
      relativePath: 'ref.png',
      role: 'canonical-reference'
    }], { dataDir })
    assert.equal(normalized.length, 1)
    assert.equal(normalized[0].mimeType, 'image/png')

    const multipart = referenceTransport.buildProviderEditMultipartRequest({
      model: 'gpt-image-1',
      prompt: 'helper cat',
      constraints: { width: 512, height: 512, transparent: true },
      referenceImages: normalized
    })
    assert.match(multipart.headers['Content-Type'], /^multipart\/form-data; boundary=/)
    assert.match(multipart.body.toString('utf8'), /name="background"\r\n\r\ntransparent\r\n/)

    const jsonReq = referenceTransport.buildProviderGenerationJsonRequest({
      model: 'gpt-image-2',
      prompt: 'helper cat',
      constraints: { width: 512, height: 512, transparent: false },
      outputCount: 2
    })
    assert.deepEqual(JSON.parse(jsonReq.body), {
      model: 'gpt-image-2',
      prompt: 'helper cat',
      n: 2,
      size: '512x512',
      quality: 'high'
    })

    const persisted = referenceTransport.persistDecodedOutputs({
      decodedImages: [Buffer.from('png-bytes-1')],
      targetDir,
      relativeDir
    })
    assert.equal(persisted.length, 1)
    assert.equal(persisted[0].dataRelativePath, 'runs/mod-test/outputs/0001.png')
    assert.equal(fs.existsSync(path.join(targetDir, '0001.png')), true)

    assert.throws(
      () => referenceTransport.persistDecodedOutputs({
        decodedImages: [Buffer.from('png-bytes-2'), Buffer.alloc(0)],
        targetDir,
        relativeDir
      }),
      /empty/
    )
    assert.equal(fs.existsSync(path.join(targetDir, '0002.png')), false)
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true })
    fs.rmSync(outsideDir, { recursive: true, force: true })
  }
})

test('provider-requests decodes base64/URLs safely and executes /models and image generation requests', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-img-mod-req-'))
  try {
    assert.throws(
      () => providerRequests.decodeRequiredBase64Image({
        value: Buffer.alloc(16, 2).toString('base64'),
        fieldName: 'b64_json',
        maxBytes: 4
      }),
      (error) => error?.code === 'provider_response_too_large'
    )
    assert.throws(
      () => providerRequests.parseProviderImageUrl('http://insecure.example.test/out.png'),
      /invalid image URL/
    )
    assert.equal(providerRequests.isPublicImageAddress('93.184.216.34'), true)
    assert.equal(providerRequests.isPublicImageAddress('127.0.0.1'), false)
    assert.equal(providerRequests.isPublicImageAddress('198.18.0.1'), false)

    const probeOk = await providerRequests.probeProviderModels({
      fetchImpl: async () => ({
        ok: true,
        status: 200,
        json: async () => ({ data: [{ id: 'gpt-image-2' }, { id: 'sk-secret-value' }] })
      }),
      baseUrl: 'https://images.example.test/v1',
      apiKey: 'sk-secret-value',
      timeoutMs: 5000,
      timeoutMessage: 'timed out'
    })
    assert.deepEqual(probeOk, { kind: 'ok', status: 200, models: ['gpt-image-2'] })

    const probe404 = await providerRequests.probeProviderModels({
      fetchImpl: async () => ({ ok: false, status: 404 }),
      baseUrl: 'https://images.example.test/v1',
      apiKey: 'sk-secret-value',
      timeoutMs: 5000,
      timeoutMessage: 'timed out'
    })
    assert.deepEqual(probe404, { kind: 'unavailable', status: 404, reason: 'http_status' })

    const { targetDir, relativeDir } = referenceTransport.ensureInsideDataDir({
      dataDir,
      dataRelativeDir: 'runs/provider-exec'
    })
    const result = await providerRequests.executeProviderImageRequest({
      config: {
        provider: 'openai-compatible',
        baseUrl: 'https://images.example.test/v1',
        model: 'gpt-image-2',
        apiKeyRef: configAndUrl.DEFAULT_CONFIG.apiKeyRef
      },
      prompt: 'orange cat',
      targetDir,
      relativeDir,
      constraints: { width: 512, height: 512, transparent: false },
      requestId: 'req-mod-1',
      textToImage: true,
      outputCount: 1,
      secretService: { getSecretValue: () => 'sk-test-1234' },
      fetchImpl: async (url) => {
        assert.equal(url, 'https://images.example.test/v1/images/generations')
        return {
          ok: true,
          status: 200,
          json: async () => ({ data: [{ b64_json: Buffer.from('generated-png').toString('base64') }] })
        }
      },
      now: () => new Date('2026-12-07T00:00:00.000Z')
    })

    assert.equal(result.ok, true)
    assert.equal(result.outputs.length, 1)
    assert.equal(result.outputs[0].dataRelativePath, 'runs/provider-exec/0001.png')
    assert.equal(fs.existsSync(path.join(targetDir, '0001.png')), true)
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true })
  }
})
