const path = require('path')
const { usesHostProviderBackend } = require('../lib/backend-mode')
const { OFFICIAL_FULL_PET_ACTION_IDS } = require('../lib/full-pet-row-contract')
const { canResumeRunningMirrorPackaging, hasRejectedRunningPair, readActionCheckpoints } = require('../lib/full-pet-action-checkpoints')
const {
  assertPathInsideDataDir,
  normalizeRelativeArtifactPath,
  readJsonArtifact,
  resolveDataRelativeArtifactPath,
  toDataRelativePath
} = require('./studio-http-helpers')
const { createPublicLogValue, createPublicText } = require('./studio-public-text')

const OFFICIAL_FULL_PET_ACTION_ID_SET = new Set(OFFICIAL_FULL_PET_ACTION_IDS)

const hasFullPetRunArtifacts = (run) => Boolean(
  run.artifacts?.spritesheet ||
  run.artifacts?.petJson ||
  run.artifacts?.outputDir ||
  run.importedPackId ||
  run.activatedPackId
)

const isFullPetReviewApplicable = (run) => !run.artifacts?.actionFrames && (
  run.generationTask?.mode === 'full-pet' || hasFullPetRunArtifacts(run)
)

const createDefaultFullPetReviewGate = () => ({
  requiresCurrentSourceMatch: false,
  currentSourceImage: '',
  qaSourceImage: '',
  sourceImageMatchesCurrent: true,
  sourceImageValidation: null,
  reviewGate: {
    status: 'ready',
    ready: true,
    reason: ''
  }
})

const readFullPetAtlasValidation = ({ dataDir, run }) => readJsonArtifact({
  dataDir,
  targetPath: run.artifacts?.qa,
  label: 'Full-pet atlas QA'
})

const readFullPetRowValidation = ({ dataDir, run }) => {
  const atlasQaPath = run.artifacts?.qa
  if (!atlasQaPath) return null
  try {
    const safeAtlasQaPath = assertPathInsideDataDir({
      dataDir,
      targetPath: atlasQaPath,
      label: 'Full-pet atlas QA'
    })
    return readJsonArtifact({
      dataDir,
      targetPath: path.join(path.dirname(safeAtlasQaPath), 'full-pet-row-validation.json'),
      label: 'Full-pet row QA'
    })
  } catch (_) {
    return null
  }
}

/**
 * Evaluates whether full-pet source image QA matches the run's current generated image.
 */
function createFullPetReviewGate ({ dataDir, run }) {
  if (!isFullPetReviewApplicable(run)) {
    return createDefaultFullPetReviewGate()
  }

  const artifacts = run.artifacts || {}
  const requiresCurrentSourceMatch = usesHostProviderBackend(run.backend || run.input?.backend)
  const sourceImageValidation = readJsonArtifact({
    dataDir,
    targetPath: artifacts.sourceImageQa,
    label: 'Full-pet source image QA'
  })
  const currentSourceImage = createPublicText({
    dataDir,
    value: artifacts.generatedImage?.outputs?.[0]?.dataRelativePath || ''
  })
  const qaSourceImage = createPublicText({
    dataDir,
    value: sourceImageValidation?.sourceRelativePath || ''
  })
  const normalizedCurrentSourceImage = normalizeRelativeArtifactPath(currentSourceImage)
  const normalizedQaSourceImage = normalizeRelativeArtifactPath(qaSourceImage)
  const sourceImageMatchesCurrent = !requiresCurrentSourceMatch || Boolean(
    normalizedCurrentSourceImage &&
    normalizedQaSourceImage &&
    normalizedCurrentSourceImage === normalizedQaSourceImage
  )
  const reviewGate = sourceImageMatchesCurrent
    ? {
        status: 'ready',
        ready: true,
        reason: 'Full-pet review artifacts match the current generated image. You can approve the run when QA looks correct.'
      }
    : {
        status: 'blocked',
        ready: false,
        reason: 'QA source image does not match the current generated image. Retry generation on this same run before approval or import.'
      }

  return {
    requiresCurrentSourceMatch,
    currentSourceImage,
    qaSourceImage,
    sourceImageMatchesCurrent,
    sourceImageValidation,
    reviewGate
  }
}

const normalizeFullPetPreview = ({ dataDir, run, preview }) => {
  const actionId = String(preview?.actionId || '').trim()
  const previewPath = normalizeRelativeArtifactPath(preview?.path)
  if (!OFFICIAL_FULL_PET_ACTION_ID_SET.has(actionId) || !previewPath) return []
  try {
    resolveDataRelativeArtifactPath({
      dataDir,
      relativePath: previewPath,
      label: 'Full-pet visual review preview',
      expectedExtension: '.gif'
    })
  } catch (_) {
    return []
  }
  return [{
    actionId,
    path: previewPath,
    previewUrl: `/api/runs/${encodeURIComponent(run.runId)}/full-pet/previews/${encodeURIComponent(actionId)}.gif`,
    frameCount: Number.isFinite(Number(preview?.frameCount)) ? Number(preview.frameCount) : 0,
    durations: Array.isArray(preview?.durations)
      ? preview.durations.map((duration) => Number(duration)).filter((duration) => Number.isFinite(duration) && duration > 0)
      : []
  }]
}

/**
 * Resolves verified contact-sheet and per-action preview GIF artifacts for full-pet review.
 */
const createFullPetVisualReview = ({ dataDir, run, atlasValidation }) => {
  const visualReview = atlasValidation?.visualReview
  if (!visualReview || typeof visualReview !== 'object') return null
  const contactSheet = normalizeRelativeArtifactPath(visualReview.contactSheet)
  if (!contactSheet) return null

  try {
    resolveDataRelativeArtifactPath({
      dataDir,
      relativePath: contactSheet,
      label: 'Full-pet visual review contact sheet',
      expectedExtension: '.png'
    })
  } catch (_) {
    return null
  }

  const previews = Array.isArray(visualReview.previews)
    ? visualReview.previews.flatMap((preview) => normalizeFullPetPreview({ dataDir, run, preview }))
    : []

  return {
    contactSheet,
    contactSheetUrl: `/api/runs/${encodeURIComponent(run.runId)}/full-pet/contact-sheet.png`,
    previews
  }
}

const hasAcceptedFullPetCheckpoint = ({ checkpoint, plan, profile, canonicalSha256 }) => Boolean(
  plan?.hash &&
  profile?.hash &&
  checkpoint?.ok === true &&
  checkpoint.row?.frames?.length &&
  checkpoint.bindings?.planHash === plan.hash &&
  checkpoint.bindings?.profileHash === profile.hash &&
  checkpoint.bindings?.canonicalHash === canonicalSha256
)

/**
 * Computes quality-first full-pet checkpoint recovery and partial retry availability.
 */
const createFullPetRepairCoverage = ({ dataDir, run }) => {
  const qualityFirst = run.qualityFirst
  if (!['cancelled', 'failed', 'ready_for_review', 'recovery-required'].includes(run.status) ||
    run.generationTask?.mode !== 'full-pet' || run.generationTask.pipeline !== 'quality-first-v1' ||
    !qualityFirst?.acceptedCanonical?.candidateId || !qualityFirst.acceptedCanonical.sha256) return null
  const runDir = path.join(dataDir, 'runs', run.runId)
  const plan = readJsonArtifact({ dataDir, targetPath: path.join(runDir, 'sprite-plan.json'), label: 'Sprite plan' })
  const profile = readJsonArtifact({ dataDir, targetPath: path.join(runDir, 'character-scale-profile.json'), label: 'Scale profile' })
  const checkpoints = readActionCheckpoints({ dataDir, runId: run.runId }).actions
  const actions = qualityFirst.actionResults || {}
  const right = checkpoints?.['running-right']
  const canonicalSha256 = qualityFirst.acceptedCanonical.sha256
  const hasAcceptedCheckpoint = (checkpoint) => hasAcceptedFullPetCheckpoint({
    checkpoint,
    plan,
    profile,
    canonicalSha256
  })
  const rejectedRunningPair = hasRejectedRunningPair(run)
  const canRecoverRunningLeft = Boolean(!rejectedRunningPair && hasAcceptedCheckpoint(right) &&
    actions['running-left']?.ok !== true && checkpoints?.['running-left']?.ok !== true)
  const canResumeRunningLeftPackage = hasAcceptedCheckpoint(right) && hasAcceptedCheckpoint(checkpoints?.['running-left']) &&
    canResumeRunningMirrorPackaging({ run, checkpoints })
  if (run.status !== 'cancelled' && !rejectedRunningPair && !canRecoverRunningLeft && !canResumeRunningLeftPackage) return null
  const availableActionIds = OFFICIAL_FULL_PET_ACTION_IDS.filter((actionId) =>
    actions[actionId]?.ok === true || (actionId === 'running-right' && canRecoverRunningLeft) ||
    (['running-left', 'running-right'].includes(actionId) && canResumeRunningLeftPackage))
  const omittedActionIds = OFFICIAL_FULL_PET_ACTION_IDS.filter((actionId) => !availableActionIds.includes(actionId))
  return {
    availableActionIds,
    omittedActionIds,
    canRecoverRunningLeft,
    canResumeRunningLeftPackage,
    rejectedRunningPair,
    retryActionIds: plan ? omittedActionIds.filter((actionId) => actionId !== 'running-left' && (actionId === 'idle' || profile?.hash)) : [],
    canRetryIdentity: Boolean(plan),
    actionAvailability: Object.fromEntries(omittedActionIds.map((actionId) => [
      actionId, { reason: actions[actionId]?.failureCode || 'not-generated' }
    ]))
  }
}

const resolveFullPetPublicReviewState = ({ run, reviewState }) => {
  const importedPhase = run.status === 'imported'
  const publicSourceImageValidation = importedPhase && reviewState.sourceImageValidation
    ? {
        ...reviewState.sourceImageValidation,
        sourceRelativePath: ''
      }
    : reviewState.sourceImageValidation
  const publicReviewState = importedPhase
    ? {
        currentSourceImage: '',
        qaSourceImage: '',
        requiresCurrentSourceMatch: false,
        sourceImageMatchesCurrent: true,
        reviewGate: {
          status: 'ready',
          ready: true,
          reason: ''
        }
      }
    : reviewState
  const sourceImage = importedPhase
    ? reviewState.currentSourceImage
    : (reviewState.currentSourceImage || reviewState.qaSourceImage)
  return {
    publicSourceImageValidation,
    publicReviewState,
    sourceImage
  }
}

/**
 * Builds the sanitized full-pet review view payload for dashboard and API consumers.
 */
const createFullPetReview = ({ dataDir, run }) => {
  if (!isFullPetReviewApplicable(run)) return null
  const artifacts = run.artifacts || {}
  const reviewState = createFullPetReviewGate({ dataDir, run })
  const atlasValidation = readFullPetAtlasValidation({ dataDir, run })
  const rowValidation = readFullPetRowValidation({ dataDir, run })
  const visualReview = createFullPetVisualReview({ dataDir, run, atlasValidation })
  const {
    publicSourceImageValidation,
    publicReviewState,
    sourceImage
  } = resolveFullPetPublicReviewState({ run, reviewState })
  return {
    petId: createPublicText({ dataDir, value: run.petId || '' }),
    displayName: createPublicText({ dataDir, value: run.input?.petName || run.petId || '' }),
    outputDir: toDataRelativePath({ dataDir, targetPath: artifacts.outputDir }),
    petJson: toDataRelativePath({ dataDir, targetPath: artifacts.petJson }),
    spritesheet: toDataRelativePath({ dataDir, targetPath: artifacts.spritesheet }),
    bundle: toDataRelativePath({ dataDir, targetPath: artifacts.bundle }),
    qa: toDataRelativePath({ dataDir, targetPath: artifacts.qa }),
    sourceImageQa: toDataRelativePath({ dataDir, targetPath: artifacts.sourceImageQa }),
    actionTaskQa: toDataRelativePath({ dataDir, targetPath: artifacts.actionTaskQa }),
    sourceImage,
    currentSourceImage: publicReviewState.currentSourceImage,
    qaSourceImage: publicReviewState.qaSourceImage,
    requiresCurrentSourceMatch: publicReviewState.requiresCurrentSourceMatch,
    sourceImageMatchesCurrent: publicReviewState.sourceImageMatchesCurrent,
    reviewGate: publicReviewState.reviewGate,
    sourceImageValidation: createPublicLogValue({ dataDir, value: publicSourceImageValidation }),
    atlasValidation: createPublicLogValue({ dataDir, value: atlasValidation }),
    repairCoverage: createPublicLogValue({ dataDir, value: createFullPetRepairCoverage({ dataDir, run }) }),
    rowValidation: createPublicLogValue({ dataDir, value: rowValidation }),
    artReadiness: createPublicLogValue({
      dataDir,
      value: run.artifacts?.generatedImage?.artReadiness || {
        level: 'technical-chain-ready',
        approved: false,
        reason: 'no-matching-human-art-approval'
      }
    }),
    visualReview,
    spritesheetUrl: artifacts.spritesheet
      ? `/api/runs/${encodeURIComponent(run.runId)}/spritesheet.webp`
      : '',
    sourceImageUrl: sourceImage
      ? `/api/runs/${encodeURIComponent(run.runId)}/source-image.png`
      : ''
  }
}

module.exports = {
  OFFICIAL_FULL_PET_ACTION_ID_SET,
  hasFullPetRunArtifacts,
  isFullPetReviewApplicable,
  createDefaultFullPetReviewGate,
  readFullPetAtlasValidation,
  readFullPetRowValidation,
  createFullPetReviewGate,
  normalizeFullPetPreview,
  createFullPetVisualReview,
  hasAcceptedFullPetCheckpoint,
  createFullPetRepairCoverage,
  resolveFullPetPublicReviewState,
  createFullPetReview
}
