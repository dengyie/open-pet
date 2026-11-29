const { callBridge } = require('./bridge-client')
const fs = require('node:fs')
const path = require('node:path')

const DEFAULT_CONSTRAINTS = Object.freeze({ width: 1024, height: 1024, transparent: true })
const DEFAULT_TIMEOUT_MS = 120000

const normalizeModelName = value => String(value || '').replace(/[\u0000-\u001F\u007F]/g, '').trim()
const createSafeFileSegment = (value, fallback = 'anchor') => {
  const normalized = String(value || '').trim()
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^-|-$/g, '')
  return normalized || fallback
}
const listReferenceRoles = (referenceImages = []) => Array.isArray(referenceImages)
  ? referenceImages.map(reference => String(reference?.role || 'reference-image').trim() || 'reference-image')
  : []

const resolveCreatorProviderTimeout = value => Math.max(1000, Number(value) || DEFAULT_TIMEOUT_MS)
const resolveCompiledPromptConstraints = (promptBuild = {}) => ({
  width: Number(promptBuild?.promptCompiler?.width) || DEFAULT_CONSTRAINTS.width,
  height: Number(promptBuild?.promptCompiler?.height) || DEFAULT_CONSTRAINTS.height,
  transparent: promptBuild?.promptCompiler?.backgroundStrategy === 'direct-transparent-output',
  backgroundStrategy: String(promptBuild?.promptCompiler?.backgroundStrategy || '').trim()
})

const buildHostPromptCandidateModels = ({ settings = {}, preferredModel = '' } = {}) => {
  const candidates = []
  const seen = new Set()
  const add = value => {
    const model = normalizeModelName(value)
    const key = model.toLowerCase()
    if (!model || seen.has(key)) return
    seen.add(key)
    candidates.push(model)
  }
  add(preferredModel)
  const policy = settings?.creatorWorkflowModelPolicy || {}
  const verified = new Set((Array.isArray(policy.verifiedModels) ? policy.verifiedModels : [])
    .map(model => normalizeModelName(model).toLowerCase()).filter(Boolean))
  for (const model of Array.isArray(policy.fallbackModels) ? policy.fallbackModels : []) {
    if (verified.has(normalizeModelName(model).toLowerCase())) add(model)
  }
  return candidates
}

const getSuccessfulGenerationModels = ({ primaryModel = '', stages = [] } = {}) => [...new Set([
  normalizeModelName(primaryModel),
  ...(Array.isArray(stages) ? stages : []).filter(stage => stage?.ok !== false).map(stage => normalizeModelName(stage?.model))
].filter(Boolean))]

const createGenerationAttemptRecord = ({ model, ok, error = '', timeoutMs = 0, referenceImages = [], durationMs = 0,
  requestId = '', traceContext = null }) => ({
  model: normalizeModelName(model),
  ok: Boolean(ok),
  timeoutMs: Math.max(0, Number(timeoutMs) || 0),
  durationMs: Math.max(0, Number(durationMs) || 0),
  referenceImageCount: Array.isArray(referenceImages) ? referenceImages.length : 0,
  referenceRoles: listReferenceRoles(referenceImages),
  ...(requestId ? { requestId: createSafeFileSegment(requestId, '') } : {}),
  ...(traceContext && typeof traceContext === 'object' ? { traceContext: {
    runId: createSafeFileSegment(traceContext.runId, ''),
    actionId: createSafeFileSegment(traceContext.actionId, ''),
    stage: createSafeFileSegment(traceContext.stage, ''),
    candidateId: createSafeFileSegment(traceContext.candidateId, '')
  } } : {}),
  ...(error ? { error: String(error).slice(0, 240) } : {})
})

const assertExactlyOneReference = referenceImages => {
  if (!Array.isArray(referenceImages) || referenceImages.length !== 1) {
    const error = new Error('Creator Studio image generation requires exactly one local reference image')
    error.code = referenceImages?.length ? 'reference_image_count_invalid' : 'reference_image_required'
    throw error
  }
}

const callHostImageGenerate = ({ expectedModel, prompt, promptCompiler, promptVariants = [], requestedTimeoutMs,
  referenceImages, runId, traceContext = null, dataRelativeDir, constraints = DEFAULT_CONSTRAINTS }) => {
  assertExactlyOneReference(referenceImages)
  return callBridge('/creator/model-image-generate', {
    runId: String(runId || ''),
    traceContext: { ...(traceContext && typeof traceContext === 'object' ? traceContext : {}), runId: String(runId || '') },
    expectedModel, prompt, promptCompiler, promptVariants, timeoutMs: requestedTimeoutMs, referenceImages,
    output: { dataRelativeDir }, constraints
  })
}

const defaultSafeRelativePath = value => {
  const relative = String(value || '').trim().replace(/\\/g, '/')
  return !relative || relative.startsWith('/') || /^[a-zA-Z]:\//.test(relative) || relative.includes('\0') || relative.split('/').includes('..')
    ? '' : relative
}
const filterExistingGeneratedOutputs = ({ dataDir, outputs = [], resolveSafeRelativePath = defaultSafeRelativePath }) => outputs.filter(output => {
  const relativePath = resolveSafeRelativePath(output?.dataRelativePath)
  return Boolean(relativePath && fs.existsSync(path.join(dataDir, relativePath)))
})

const generateWithModelFallback = async ({ settings = {}, prompt, promptCompiler = null, constraints = DEFAULT_CONSTRAINTS,
  requestedTimeoutMs, referenceImages, runId, traceContext = null, dataRelativeDir, preferredModel,
  buildPromptForModel = null, callHostImageGenerateImpl = callHostImageGenerate }) => {
  assertExactlyOneReference(referenceImages)
  const startedAtMs = Date.now()
  const effectiveTimeoutMs = Math.max(1, Number(requestedTimeoutMs) || DEFAULT_TIMEOUT_MS)
  const candidateModels = buildHostPromptCandidateModels({ settings, preferredModel })
  const promptVariants = candidateModels.map((model, index) => {
    const promptBuild = typeof buildPromptForModel === 'function'
      ? buildPromptForModel(model)
      : index === 0 ? { prompt, promptCompiler } : null
    if (!promptBuild) return null
    return {
      model,
      prompt: String(promptBuild.providerPrompt || promptBuild.prompt || '').trim(),
      promptCompiler: promptBuild.promptCompiler || null,
      constraints: promptBuild.promptCompiler ? resolveCompiledPromptConstraints(promptBuild) : { ...constraints }
    }
  }).filter(variant => variant?.prompt)
  const primary = promptVariants.find(variant => normalizeModelName(variant.model).toLowerCase() === normalizeModelName(preferredModel).toLowerCase())
    || promptVariants[0] || { model: preferredModel, prompt, promptCompiler, constraints }
  try {
    const response = await callHostImageGenerateImpl({
      expectedModel: normalizeModelName(preferredModel), prompt: primary.prompt, promptCompiler: primary.promptCompiler,
      promptVariants, requestedTimeoutMs: effectiveTimeoutMs, referenceImages, runId, traceContext,
      dataRelativeDir, constraints: primary.constraints
    })
    const selectedModel = normalizeModelName(response?.result?.model) || normalizeModelName(preferredModel)
    const attempts = Array.isArray(response?.result?.modelAttempts)
      ? response.result.modelAttempts.map(attempt => createGenerationAttemptRecord({
          model: attempt?.model, ok: attempt?.ok, error: attempt?.error, timeoutMs: attempt?.timeoutMs,
          referenceImages, durationMs: attempt?.durationMs,
          requestId: attempt?.requestId || response?.result?.requestId,
          traceContext: attempt?.traceContext || response?.result?.traceContext || traceContext
        })) : []
    return {
      response,
      selectedModel,
      attempts: attempts.length ? attempts : [createGenerationAttemptRecord({
        model: selectedModel, ok: true, timeoutMs: effectiveTimeoutMs, referenceImages,
        durationMs: Date.now() - startedAtMs, requestId: response?.result?.requestId,
        traceContext: response?.result?.traceContext || traceContext
      })]
    }
  } catch (error) {
    if (error && typeof error === 'object' && (!Array.isArray(error.modelAttempts) || error.modelAttempts.length === 0)) {
      error.modelAttempts = [createGenerationAttemptRecord({
        model: preferredModel, ok: false, error: error?.message || error, timeoutMs: effectiveTimeoutMs,
        referenceImages, durationMs: Date.now() - startedAtMs, requestId: error?.requestId, traceContext
      })]
    }
    throw error
  }
}

module.exports = {
  DEFAULT_CONSTRAINTS, DEFAULT_TIMEOUT_MS, buildHostPromptCandidateModels, callHostImageGenerate, createGenerationAttemptRecord,
  createSafeFileSegment, filterExistingGeneratedOutputs, generateWithModelFallback, getSuccessfulGenerationModels,
  listReferenceRoles, normalizeModelName, resolveCompiledPromptConstraints, resolveCreatorProviderTimeout
}
