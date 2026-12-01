// Shared generation records, local artifact IO and request summaries.

const providerImageGeneration = require('../provider-image-generation')
const { createSafeRelativePath, assertExactlyOneProviderReferenceImage } = require('./references')
const { loadProviderArtApprovals, DEFAULT_PROVIDER_ART_APPROVALS_PATH, resolveProviderArtReadiness } = require('../provider-art-approval')
const { normalizeCreatorBackend, FIXTURE_BACKEND, PROVIDER_BACKEND } = require('../backend-mode')
const crypto = require('crypto')
const fs = require('fs')
const path = require('path')
const { createQualityProfileEvidence, getDefaultQualityProfile } = require('../pet-generation-quality-profile')
const { sanitizeCreativeBrief } = require('../openpet-prompt-builder')
const { summarizeActionAnchorMetrics } = require('./image-quality')

const {
  buildHostPromptCandidateModels, createGenerationAttemptRecord, createSafeFileSegment,
  filterExistingGeneratedOutputs: filterProviderImageOutputs,
  generateWithModelFallback, getSuccessfulGenerationModels, listReferenceRoles,
  normalizeModelName, resolveCompiledPromptConstraints, resolveCreatorProviderTimeout
} = providerImageGeneration

const DEFAULT_CONSTRAINTS = providerImageGeneration.DEFAULT_CONSTRAINTS

const CREATOR_PROVIDER_DEFAULT_TIMEOUT_MS = providerImageGeneration.DEFAULT_TIMEOUT_MS || 120000

const PROMPT_PREVIEW_MAX_LENGTH = 8000

const safeUrlHost = (value) => {
  try {
    return new URL(String(value || '')).host
  } catch (_) {
    return ''
  }
}

const filterExistingGeneratedOutputs = ({ dataDir, outputs = [] }) => filterProviderImageOutputs({ dataDir, outputs, resolveSafeRelativePath: createSafeRelativePath })

const loadConfiguredProviderArtApprovals = () => loadProviderArtApprovals({
  registryPath: String(process.env.OPENPET_PROVIDER_ART_APPROVALS_PATH || '').trim() || DEFAULT_PROVIDER_ART_APPROVALS_PATH
})

const resolveProviderArtReadinessForModels = ({ settings, models, governance, approvals }) => {
  const provider = normalizeModelName(settings?.provider || 'openai-compatible')
  const normalizedModels = [...new Set(
    (Array.isArray(models) ? models : [models])
      .map(normalizeModelName)
      .filter(Boolean)
  )]
  const readinessByModel = normalizedModels.map((model) => resolveProviderArtReadiness({
    approvals,
    provider,
    model,
    qualityProfile: governance.qualityProfile,
    datasetId: governance.humanRegistry.datasetId
  }))
  const unapprovedModels = readinessByModel
    .filter((entry) => !entry.approved)
    .map((entry) => entry.model)
  if (readinessByModel.length === 0 || unapprovedModels.length > 0) {
    return Object.freeze({
      level: 'technical-chain-ready',
      approved: false,
      reason: readinessByModel.length === 0
        ? 'no-generation-model-evidence'
        : 'unapproved-generation-models',
      provider,
      models: Object.freeze(normalizedModels),
      unapprovedModels: Object.freeze(unapprovedModels),
      qualityProfileId: governance.qualityProfile.id,
      datasetId: governance.humanRegistry.datasetId
    })
  }
  const approvalIds = readinessByModel.map((entry) => entry.approvalId)
  const evidenceRelativePaths = readinessByModel.map((entry) => entry.evidenceRelativePath)
  return Object.freeze({
    level: 'production-art-ready',
    approved: true,
    provider,
    models: Object.freeze(normalizedModels),
    ...(approvalIds.length === 1 ? { approvalId: approvalIds[0] } : {}),
    approvalIds: Object.freeze(approvalIds),
    ...(evidenceRelativePaths.length === 1 ? { evidenceRelativePath: evidenceRelativePaths[0] } : {}),
    evidenceRelativePaths: Object.freeze(evidenceRelativePaths),
    qualityProfileId: governance.qualityProfile.id,
    datasetId: governance.humanRegistry.datasetId
  })
}

const createDefaultConditioningSummary = ({ model, referenceImages = [], promptCompiler = null }) => {
  assertExactlyOneProviderReferenceImage(referenceImages)
  return {
    mode: 'image-edit',
    endpoint: '/images/edits',
    referenceImageCount: 1,
    multipartImageField: 'image',
    requestedOutputCount: 1,
    ...(promptCompiler ? { promptCompiler } : {}),
    references: referenceImages.map((referenceImage) => ({
      fileName: referenceImage.fileName,
      relativePath: referenceImage.relativePath,
      metadataRelativePath: referenceImage.metadataRelativePath,
      role: referenceImage.role
    })),
    model: String(model || '')
  }
}

const createKeyframeSpriteRowConditioningSummary = ({ model, referenceImages = [], promptCompiler = null }) => {
  assertExactlyOneProviderReferenceImage(referenceImages)
  return {
    mode: 'image-edit',
    endpoint: '/images/edits',
    referenceImageCount: 1,
    multipartImageField: 'image',
    requestedOutputCount: 1,
    ...(promptCompiler ? { promptCompiler } : {}),
    references: referenceImages.map((referenceImage) => ({
      fileName: referenceImage.fileName,
      relativePath: referenceImage.relativePath,
      metadataRelativePath: referenceImage.metadataRelativePath,
      role: referenceImage.role
    })),
    model: String(model || '')
  }
}

const createPromptBuilderSummary = ({ promptBuild, promptPreviewText }) => ({
  version: promptBuild.promptBuilderVersion,
  mode: promptBuild.mode,
  actionId: promptBuild.actionId,
  sections: promptBuild.sections,
  warnings: promptBuild.warnings,
  ...(promptBuild.promptCompiler ? { promptCompiler: promptBuild.promptCompiler } : {}),
  promptPreview: {
    text: promptPreviewText.slice(0, PROMPT_PREVIEW_MAX_LENGTH),
    truncated: promptPreviewText.length > PROMPT_PREVIEW_MAX_LENGTH,
    maxLength: PROMPT_PREVIEW_MAX_LENGTH
  }
})

const createModelSnapshot = ({ backend, settings }) => {
  const normalizedBackend = normalizeCreatorBackend(backend, FIXTURE_BACKEND)
  if (normalizedBackend !== FIXTURE_BACKEND) {
    return {
      backend: PROVIDER_BACKEND,
      provider: String(settings.provider || 'openai-compatible'),
      model: String(settings.model || ''),
      baseUrlHost: safeUrlHost(settings.baseUrl)
    }
  }
  return {
    backend: FIXTURE_BACKEND,
    provider: FIXTURE_BACKEND,
    model: 'fixture-image'
  }
}

const sumAttemptDurationsMs = (attempts = []) => attempts.reduce((total, attempt) => (
  total + Math.max(0, Number(attempt?.durationMs) || 0)
), 0)

const resolveGenerationStageTimeout = ({ requestedTimeoutMs, deadlineMs = 0, nowMs = Date.now() }) => {
  const requested = Math.max(1, Number(requestedTimeoutMs) || CREATOR_PROVIDER_DEFAULT_TIMEOUT_MS)
  if (!deadlineMs) return requested
  const remainingMs = Math.floor(Number(deadlineMs) - Number(nowMs))
  if (remainingMs <= 0) {
    throw new Error('Creator Studio generation exceeded the full-pet workflow time budget')
  }
  return Math.max(1, Math.min(requested, remainingMs))
}

const sha256File = (filePath) => crypto
  .createHash('sha256')
  .update(fs.readFileSync(filePath))
  .digest('hex')

const collectQualityFirstCandidateArtifacts = ({ dataDir, candidate = {} } = {}) => {
  const artifacts = Array.isArray(candidate.artifacts) ? candidate.artifacts.slice() : []
  const seen = new Set(artifacts.map((artifact) => `${String(artifact?.role || '')}\n${path.resolve(String(artifact?.path || ''))}`))
  const append = (role, filePath) => {
    const absolute = path.resolve(String(filePath || ''))
    const relative = path.relative(path.resolve(String(dataDir || '')), absolute)
    if (!filePath || relative.startsWith('..') || path.isAbsolute(relative) || !fs.existsSync(absolute) || !fs.statSync(absolute).isFile()) return
    const key = `${role}\n${absolute}`
    if (seen.has(key)) return
    seen.add(key)
    artifacts.push({ role, path: absolute, sha256: sha256File(absolute) })
  }
  append('raw-sheet', candidate.rawPath)
  append('prompt', candidate.promptRelativePath ? path.join(dataDir, candidate.promptRelativePath) : '')
  append('evaluation-evidence', candidate.evaluationEvidenceRelativePath ? path.join(dataDir, candidate.evaluationEvidenceRelativePath) : '')
  append('evaluator-board', candidate.outputDir ? path.join(candidate.outputDir, 'evaluator-board.png') : '')
  for (const frame of candidate.processed?.reviewFrames || []) append(`review-frame-${frame.index + 1}`, frame.path)
  return artifacts
}

const loadRetainedQualityFirstActionCandidates = ({ dataDir, runId, actionId, selectedCandidateId, matchBindings } = {}) => {
  const normalizedRunId = String(runId || '').trim()
  const normalizedActionId = String(actionId || '').trim()
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(normalizedRunId) || !/^[a-z0-9][a-z0-9-]{0,79}$/.test(normalizedActionId)) return []
  const root = path.resolve(String(dataDir || ''))
  const scopeRelativePath = path.join('runs', normalizedRunId, 'candidates', `action-${normalizedActionId}`).replace(/\\/g, '/')
  const scopePath = path.resolve(root, scopeRelativePath)
  if (!scopePath.startsWith(`${root}${path.sep}`) || !fs.existsSync(scopePath) || !fs.statSync(scopePath).isDirectory()) return []
  const realRoot = fs.realpathSync.native(root)
  const realScopePath = fs.realpathSync.native(scopePath)
  const scopeFromRoot = path.relative(realRoot, realScopePath)
  if (!scopeFromRoot || scopeFromRoot.startsWith('..') || path.isAbsolute(scopeFromRoot)) return []
  const resolveArtifact = (artifact) => {
    const relativePath = createSafeRelativePath(artifact?.relativePath)
    if (!relativePath || !relativePath.startsWith(`runs/${normalizedRunId}/`)) return null
    const absolutePath = path.resolve(root, relativePath)
    const relativeToRoot = path.relative(root, absolutePath)
    if (!relativeToRoot || relativeToRoot.startsWith('..') || path.isAbsolute(relativeToRoot) || !fs.existsSync(absolutePath) || !fs.statSync(absolutePath).isFile()) return null
    const realAbsolutePath = fs.realpathSync.native(absolutePath)
    const realRelativeToRoot = path.relative(realRoot, realAbsolutePath)
    if (!realRelativeToRoot || realRelativeToRoot.startsWith('..') || path.isAbsolute(realRelativeToRoot)) return null
    const actualHash = sha256File(realAbsolutePath)
    return actualHash === String(artifact?.sha256 || '').toLowerCase()
      ? { absolutePath: realAbsolutePath, relativePath, sha256: actualHash }
      : null
  }
  return fs.readdirSync(scopePath, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !entry.isSymbolicLink() && /^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/.test(entry.name) &&
      (!selectedCandidateId || entry.name === selectedCandidateId))
    .sort((left, right) => left.name.localeCompare(right.name))
    .map((entry, index) => {
      try {
        const recordRelativePath = path.join(scopeRelativePath, entry.name, 'candidate.json').replace(/\\/g, '/')
        const record = JSON.parse(fs.readFileSync(path.join(root, recordRelativePath), 'utf8'))
        const source = record?.candidate && typeof record.candidate === 'object' ? record.candidate : {}
        const candidateId = String(source.candidateId || entry.name)
        if (candidateId !== entry.name || (matchBindings && !matchBindings(source.bindings))) return null
        const artifacts = Array.isArray(source.artifacts) ? source.artifacts : []
        const raw = resolveArtifact(artifacts.find((artifact) => artifact?.role === 'raw-sheet'))
        const prompt = resolveArtifact(artifacts.find((artifact) => artifact?.role === 'prompt'))
        const descriptors = raw && source.descriptors && typeof source.descriptors === 'object'
          ? source.descriptors
          : undefined
        return {
          candidateId,
          attemptKind: ['initial', 'duplicate-replacement', 'repair'].includes(source.attemptKind) ? source.attemptKind : 'initial',
          dispatchIndex: Number.isInteger(source.dispatchIndex) ? source.dispatchIndex : index + 1,
          ...(source.strategyId ? { strategyId: String(source.strategyId).slice(0, 80) } : {}),
          ...(source.model ? { model: String(source.model).slice(0, 160) } : {}),
          ...(source.requestId ? { requestId: String(source.requestId).slice(0, 128) } : {}),
          ...(source.traceContext && typeof source.traceContext === 'object' ? { traceContext: source.traceContext } : {}),
          ...(Array.isArray(source.modelAttempts) ? { modelAttempts: source.modelAttempts.slice(0, 16) } : {}),
          ...(Array.isArray(source.failureCodes) ? { failureCodes: source.failureCodes.map(String).slice(0, 32) } : {}),
          ...(source.duplicateOfCandidateId ? { duplicateOfCandidateId: String(source.duplicateOfCandidateId).slice(0, 128) } : {}),
          ...(descriptors ? { descriptors } : {}),
          ...(raw ? {
            rawPath: raw.absolutePath,
            ...(selectedCandidateId ? { relativePath: raw.relativePath } : {}),
            sha256: raw.sha256,
            outputDir: path.join(root, `runs/${normalizedRunId}/candidates/${normalizedActionId}/${candidateId}/processed`)
          } : {}),
          ...(prompt ? { promptRelativePath: prompt.relativePath } : {}),
          candidateRecordRelativePath: recordRelativePath
        }
      } catch (_) {
        return null
      }
    })
    .filter(Boolean)
}

const writeJsonFile = (filePath, value) => {
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  fs.writeFileSync(filePath, `${JSON.stringify(value, null, 2)}\n`)
}

const createProviderGenerationStage = ({
  stage,
  actionId = '',
  ok,
  referenceImages = [],
  timeoutMs = 0,
  durationMs = 0,
  model = '',
  modelAttempts = [],
  outputRelativePath = '',
  promptRelativePath = '',
  outputCount = 0,
  error = '',
  adopted = false,
  quality = null,
  qualityProfile = null
}) => {
  const referenceRoles = listReferenceRoles(referenceImages)
  const requestIds = Array.isArray(modelAttempts)
    ? [...new Set(modelAttempts.map((attempt) => String(attempt?.requestId || '')).filter(Boolean))]
    : []
  return {
    stage,
    ...(actionId ? { actionId } : {}),
    ok: Boolean(ok),
    referenceRole: referenceRoles[0] || '',
    referenceRoles,
    timeoutMs: Math.max(0, Number(timeoutMs) || 0),
    durationMs: Math.max(0, Number(durationMs) || 0),
    model: normalizeModelName(model),
    modelAttempts: Array.isArray(modelAttempts) ? modelAttempts : [],
    requestIds,
    outputRelativePath: createSafeRelativePath(outputRelativePath),
    promptRelativePath: createSafeRelativePath(promptRelativePath),
    outputCount: Math.max(0, Number(outputCount) || 0),
    ...(qualityProfile ? { qualityProfile: createQualityProfileEvidence(qualityProfile) } : {}),
    ...(adopted ? { adopted: true } : {}),
    ...(quality ? { quality } : {}),
    ...(error ? { error: String(error).slice(0, 240) } : {})
  }
}

const getProviderAnchorStages = (anchorGeneration = {}) => (
  Array.isArray(anchorGeneration?.stages)
    ? anchorGeneration.stages.filter((stage) => (
      stage?.stage === 'character-anchor' || stage?.stage === 'action-anchor'
    ))
    : []
)

const isFullPetRun = (run = {}) => String(run?.generationTask?.mode || run?.input?.generationTask?.mode || '').trim() === 'full-pet'

const isSingleActionRun = (run = {}) => String(run?.generationTask?.mode || run?.input?.generationTask?.mode || '').trim() === 'single-action'

const writeAnchorPromptFile = ({ dataDir, relativePath, prompt }) => {
  const safeRelativePath = createSafeRelativePath(relativePath)
  if (!safeRelativePath) throw new Error('Creator Studio anchor prompt path is invalid')
  const promptPath = path.join(dataDir, safeRelativePath)
  fs.mkdirSync(path.dirname(promptPath), { recursive: true })
  fs.writeFileSync(promptPath, `${String(prompt || '').trim()}\n`)
  return {
    path: promptPath,
    relativePath: safeRelativePath
  }
}

const getFirstExistingOutput = ({ dataDir, response }) => {
  const outputs = filterExistingGeneratedOutputs({
    dataDir,
    outputs: Array.isArray(response?.result?.outputs) ? response.result.outputs : []
  })
  return outputs[0] || null
}

const createCandidateFileSegment = (index, candidateId) => (
  `${String(index + 1).padStart(2, '0')}-${createSafeFileSegment(candidateId, `candidate-${index + 1}`)}`
)

const createAnchorRecordFromOutput = ({ output, role, actionId = '', promptRelativePath = '', model = '', modelAttempts = [] }) => {
  const relativePath = createSafeRelativePath(output?.dataRelativePath)
  if (!relativePath) return null
  return {
    ...(actionId ? { actionId } : {}),
    role,
    relativePath,
    fileName: path.basename(relativePath),
    promptRelativePath: createSafeRelativePath(promptRelativePath),
    model: normalizeModelName(model),
    modelAttempts,
    ...(output?.mimeType ? { mimeType: String(output.mimeType) } : {}),
    ...(output?.sha256 ? { sha256: String(output.sha256) } : {})
  }
}

const resolveAnchorCharacterBrief = (run = {}) => sanitizeCreativeBrief(
  run?.generationTask?.characterBrief ||
  run?.input?.generationTask?.characterBrief ||
  run?.input?.originalPrompt ||
  run?.input?.prompt ||
  run?.petId ||
  'reusable full-body desktop character'
)

const resolveProviderAppearanceIntent = (run = {}) => {
  // Single-action requests preserve the existing reference; their free-form
  // brief is not authority to change the character's appearance.
  if (isSingleActionRun(run)) return []
  const characterBrief = String(
    run?.generationTask?.characterBrief ||
    run?.input?.generationTask?.characterBrief ||
    ''
  ).trim()
  return characterBrief ? [characterBrief] : []
}

const getRunActions = (run = {}) => {
  if (Array.isArray(run?.generationTask?.actions)) return run.generationTask.actions
  if (Array.isArray(run?.input?.generationTask?.actions)) return run.input.generationTask.actions
  return []
}

const shouldGenerateActionAnchors = (run = {}) => {
  const mode = String(run?.generationTask?.mode || run?.input?.generationTask?.mode || '').trim()
  return mode === 'single-action'
}

const isCanonicalFrameAction = (action = {}) => String(action?.synthesisMode || '').trim() === 'canonical-frame'

const shouldUseDirectSourceBoardForActionAnchor = (action = {}) => isCanonicalFrameAction(action)

const shouldSkipCharacterAnchorForActions = (run = {}) => {
  if (!shouldGenerateActionAnchors(run)) return false
  const actions = getRunActions(run)
  return actions.length > 0 && actions.every((action) => shouldUseDirectSourceBoardForActionAnchor(action))
}

const createCanonicalProviderOnlyAnchorReferences = () => ({
  version: 1,
  sourcePriority: 'image-first',
  compositeBoard: null,
  characterAnchor: null,
  actionAnchors: [],
  finalActionBoards: []
})

const createKeyframeRecordFromOutput = ({
  output,
  actionId = '',
  keyframeRole = 'start',
  promptRelativePath = '',
  model = '',
  modelAttempts = [],
  quality = null
}) => {
  const relativePath = createSafeRelativePath(output?.dataRelativePath)
  if (!relativePath) return null
  const normalizedKeyframeRole = String(keyframeRole || 'start').trim().toLowerCase() === 'start'
    ? 'start'
    : 'peak'
  const role = normalizedKeyframeRole === 'start'
    ? 'action-start-keyframe'
    : 'action-peak-keyframe'
  return {
    ...(actionId ? { actionId } : {}),
    keyframeRole: normalizedKeyframeRole,
    role,
    relativePath,
    fileName: path.basename(relativePath),
    promptRelativePath: createSafeRelativePath(promptRelativePath),
    model: normalizeModelName(model),
    modelAttempts,
    ...(quality ? { quality } : {}),
    ...(output?.mimeType ? { mimeType: String(output.mimeType) } : {}),
    ...(output?.sha256 ? { sha256: String(output.sha256) } : {})
  }
}

const createOutputFromGeneratedPath = ({ dataDir, output }) => {
  const relativePath = createSafeRelativePath(output?.dataRelativePath)
  if (!relativePath) return null
  const outputPath = path.join(dataDir, relativePath)
  if (!fs.existsSync(outputPath)) return null
  return {
    dataRelativePath: relativePath,
    mimeType: String(output?.mimeType || 'image/png'),
    sha256: output?.sha256 || sha256File(outputPath)
  }
}

const createFailedActionKeyframeCandidateQuality = (
  error,
  qualityProfile = getDefaultQualityProfile()
) => ({
  ok: false,
  score: 0,
  rawScore: 0,
  safeComposition: false,
  identityConsistent: false,
  identityColorDistance: 0,
  identityDescriptorDistance: 0,
  maxIdentityDescriptorDistance: qualityProfile.keyframe.maxActionIdentityDescriptorDistance,
  minAcceptableScore: qualityProfile.keyframe.minActionKeyframeScore,
  qualityProfile: createQualityProfileEvidence(qualityProfile),
  failureConditions: ['candidate-processing-failed'],
  backgroundPreparation: null,
  metrics: summarizeActionAnchorMetrics(),
  error: String(error?.message || error || 'Candidate processing failed').slice(0, 240)
})

const createActionKeyframeCandidateSelection = ({ candidates, selectedCandidateIndex = -1 }) => ({
  version: 1,
  mode: 'single-provider-response-quality-selection',
  candidateCount: candidates.length,
  selectedCandidateIndex,
  candidates: candidates.map((candidate) => ({
    candidateIndex: candidate.candidateIndex,
    outputRelativePath: createSafeRelativePath(candidate.output?.dataRelativePath),
    selected: candidate.candidateIndex === selectedCandidateIndex,
    quality: candidate.quality
  }))
})

const hasHumanCandidateSelection = ({ canonical, actionResults = {} } = {}) => (
  canonical?.selection?.selectionAuthority === 'human-override' ||
  Object.values(actionResults).some((result) => (
    result?.selection?.selectionAuthority === 'human-override' ||
    result?.selectedCandidate?.selection?.selectionAuthority === 'human-override'
  ))
)

module.exports = {
  buildHostPromptCandidateModels,
  collectQualityFirstCandidateArtifacts,
  generateWithModelFallback,
  getSuccessfulGenerationModels,
  hasHumanCandidateSelection,
  loadRetainedQualityFirstActionCandidates,
  resolveCreatorProviderTimeout,
  resolveProviderArtReadinessForModels,
  resolveGenerationStageTimeout,
  normalizeModelName,
  sha256File,
  createCandidateFileSegment,
  DEFAULT_CONSTRAINTS,
  resolveProviderAppearanceIntent,
  writeAnchorPromptFile,
  resolveCompiledPromptConstraints,
  getFirstExistingOutput,
  writeJsonFile,
  resolveAnchorCharacterBrief,
  shouldSkipCharacterAnchorForActions,
  createAnchorRecordFromOutput,
  sumAttemptDurationsMs,
  shouldGenerateActionAnchors,
  getRunActions,
  createSafeFileSegment,
  shouldUseDirectSourceBoardForActionAnchor,
  listReferenceRoles,
  CREATOR_PROVIDER_DEFAULT_TIMEOUT_MS,
  filterExistingGeneratedOutputs,
  createOutputFromGeneratedPath,
  createFailedActionKeyframeCandidateQuality,
  createActionKeyframeCandidateSelection,
  createKeyframeRecordFromOutput,
  createProviderGenerationStage,
  isFullPetRun,
  loadConfiguredProviderArtApprovals,
  createModelSnapshot,
  isSingleActionRun,
  createCanonicalProviderOnlyAnchorReferences,
  createKeyframeSpriteRowConditioningSummary,
  createDefaultConditioningSummary,
  createPromptBuilderSummary,
  getProviderAnchorStages
}
