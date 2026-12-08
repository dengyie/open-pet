// Recovery classification and generation cost summary view mappers.
const { usesHostProviderBackend } = require('../../lib/backend-mode')
const {
  createPublicText,
  createPublicLogValue
} = require('../studio-public-text')

const normalizeEstimatedCostUsd = (value) => {
  const numeric = Number(value)
  if (!Number.isFinite(numeric) || numeric < 0) return null
  return numeric
}

const formatEstimatedCostUsd = (value) => {
  const estimatedCostUsd = normalizeEstimatedCostUsd(value)
  if (estimatedCostUsd === null) return ''
  return `$${estimatedCostUsd.toFixed(4)}`
}

const classifyRecoveryFailure = (message = '') => {
  const text = String(message || '')
  if (/Generated image contains no visible pixels/i.test(text)) {
    return {
      failureKind: 'validation',
      guidance: 'The generated source image was empty. Adjust the prompt or model settings, then retry generation on this same run.',
      qaFocus: 'Check source image validation expectations before retrying.'
    }
  }
  if (/Generated image could not be decoded|too large to process|path escaped|image is missing/i.test(text)) {
    return {
      failureKind: 'validation',
      guidance: 'The generated source image failed validation before atlas review. Fix the provider output or prompt, then retry generation on this same run.',
      qaFocus: 'Review source image validation details before retrying.'
    }
  }
  return {
    failureKind: 'provider',
    guidance: 'Review the provider failure details, then retry generation on this same run when the backend is ready.',
    qaFocus: 'No QA artifacts were produced before the generation failure.'
  }
}

const isCancelledProviderRun = (run) => run?.status === 'cancelled' &&
  usesHostProviderBackend(run.backend || run.input?.backend)

const createPublicRecovery = ({ dataDir, run }) => {
  const backendStatus = run.backendStatus || {}
  const generatedImage = run.artifacts?.generatedImage || {}
  const conditioning = generatedImage?.conditioning && typeof generatedImage.conditioning === 'object'
    ? generatedImage.conditioning
    : null
  const outputCount = Array.isArray(generatedImage.outputs) ? generatedImage.outputs.length : 0
  const canRetryGeneration = !isCancelledProviderRun(run) &&
    ['failed', 'cancelled'].includes(run.status) && run.taskStatus === 'confirmed' &&
    (run.currentStep === 'generate' || run.qualityFirst?.phase === 'planning-failed')
  const isFullPet = run.generationTask?.mode === 'full-pet'
  const failureReason = createPublicText({ dataDir, value: run.error || backendStatus.message || '' })
  const classified = classifyRecoveryFailure(failureReason)
  return {
    canRetryGeneration,
    actionLabel: canRetryGeneration ? 'Retry generation' : (isFullPet ? 'Generate pet pack' : 'Generate action'),
    backend: createPublicLogValue({ dataDir, value: backendStatus }),
    failureReason,
    failureKind: createPublicText({ dataDir, value: classified.failureKind }),
    guidance: createPublicText({ dataDir, value: classified.guidance }),
    qaFocus: createPublicText({ dataDir, value: classified.qaFocus }),
    attemptFailedAt: createPublicText({ dataDir, value: generatedImage.failedAt || '' }),
    generatedAt: createPublicText({ dataDir, value: generatedImage.generatedAt || '' }),
    outputCount: Number(outputCount) || 0,
    conditioning: conditioning
      ? {
          mode: createPublicText({ dataDir, value: conditioning.mode || '' }),
          endpoint: createPublicText({ dataDir, value: conditioning.endpoint || '' }),
          referenceImageCount: Math.max(0, Number(conditioning.referenceImageCount) || 0),
          multipartImageField: createPublicText({ dataDir, value: conditioning.multipartImageField || '' }),
          requestedOutputCount: Math.max(0, Number(conditioning.requestedOutputCount) || 0)
        }
      : null
  }
}

const createGenerationUsageSummary = ({ run }) => {
  const estimatedCostUsd = normalizeEstimatedCostUsd(run.artifacts?.generatedImage?.usage?.estimatedCostUsd)
  if (estimatedCostUsd === null) {
    return {
      available: false,
      estimatedCostUsd: null,
      displayCost: ''
    }
  }
  return {
    available: true,
    estimatedCostUsd,
    displayCost: formatEstimatedCostUsd(estimatedCostUsd)
  }
}

module.exports = {
  isCancelledProviderRun,
  createPublicRecovery,
  createGenerationUsageSummary
}
