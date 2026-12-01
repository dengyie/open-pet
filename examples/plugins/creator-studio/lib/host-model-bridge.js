const { buildHostPromptCandidateModels, collectQualityFirstCandidateArtifacts, generateWithModelFallback, getSuccessfulGenerationModels, hasHumanCandidateSelection, loadRetainedQualityFirstActionCandidates, resolveCreatorProviderTimeout, resolveProviderArtReadinessForModels, resolveGenerationStageTimeout } = require('./host-model-bridge/generation-records')
const { createFullPetActionIdentityContext } = require('./host-model-bridge/identity-context')
const { createFailedCanonicalCandidate, evaluateCanonicalCandidatePool, generateCanonicalCandidatePool, generateSelectedFullPetAction } = require('./host-model-bridge/canonical-pool')
const { createVideoStartReferenceResolver, createWorkPeakReferenceResolver, createJumpPeakReferenceResolver, reviewPreparedWorkPose, reviewPreparedActionPose, resolveReviewedJumpCrouch, resolveReviewedJumpPose, resolveReviewedWorkPair } = require('./host-model-bridge/prepared-poses')
const { evaluateQualityFirstActionCandidate, evaluateQualityFirstFinalPackage } = require('./host-model-bridge/evaluation')
const { generateActionKeyframe } = require('./host-model-bridge/keyframe-generation')
const { createQualityFirstHostRuntime } = require('./quality-first-host-runtime')
const { requestHatchPetSpriteEvaluation, requestHatchPetSpritePlan } = require('./host-model-bridge/host-rpc')
const { generateAnchorReferences } = require('./host-model-bridge/anchor-generation')
const { createQualityFirstRecoveryBundle } = require('./host-model-bridge/recovery-bundle')
const { generateViaHostModelBridge } = require('./host-model-bridge/single-action-workflow')
const { assertExactlyOneProviderReferenceImage, resolveRequiredRunReferenceImages, resolveRunReferenceImages } = require('./host-model-bridge/references')
const { createCanonicalRequestedChanges, createQualityFirstActionCandidateTask, createSoftIdentityRetryRequestedChanges, isSoftIdentityDescriptorRetryEligible, SOFT_IDENTITY_DESCRIPTOR_RETRY_BAND } = require('./host-model-bridge/action-policy')
const { evaluateActionKeyframeQuality, scoreActionAnchorMetrics } = require('./host-model-bridge/image-quality')
const { prepareGeneratedKeyframeOutput, normalizeGeneratedCanonicalOutput } = require('./host-model-bridge/image-preparation')
const { loadInterruptedVideoActionCandidates, loadReprocessableVideoActionCandidates } = require('./interrupted-video-candidates')
const { FULL_PET_WORKFLOW_MAX_DURATION_MS } = require('./full-pet-workflow-contract')

module.exports = {
  __testInternals: {
    buildHostPromptCandidateModels,
    assertExactlyOneProviderReferenceImage,
    createFullPetActionIdentityContext,
    collectQualityFirstCandidateArtifacts,
    createCanonicalRequestedChanges,
    createFailedCanonicalCandidate,
    createQualityFirstActionCandidateTask,
    createVideoStartReferenceResolver,
    createWorkPeakReferenceResolver,
    createJumpPeakReferenceResolver,
    reviewPreparedWorkPose,
    reviewPreparedActionPose,
    resolveReviewedJumpCrouch,
    resolveReviewedJumpPose,
    resolveReviewedWorkPair,
    evaluateQualityFirstActionCandidate,
    evaluateCanonicalCandidatePool,
    createSoftIdentityRetryRequestedChanges,
    generateActionKeyframe,
    generateWithModelFallback,
    evaluateActionKeyframeQuality,
    getSuccessfulGenerationModels,
    isSoftIdentityDescriptorRetryEligible,
    prepareGeneratedKeyframeOutput,
    normalizeGeneratedCanonicalOutput,
    loadRetainedQualityFirstActionCandidates,
    loadInterruptedVideoActionCandidates,
    loadReprocessableVideoActionCandidates,
    generateCanonicalCandidatePool,
    generateSelectedFullPetAction,
    createQualityFirstHostRuntime,
    requestHatchPetSpriteEvaluation,
    requestHatchPetSpritePlan,
    resolveCreatorProviderTimeout,
    resolveProviderArtReadinessForModels,
    resolveGenerationStageTimeout,
    scoreActionAnchorMetrics,
    SOFT_IDENTITY_DESCRIPTOR_RETRY_BAND
  },
  generateAnchorReferences,
  generateCanonicalCandidatePool,
  generateSelectedFullPetAction,
  createQualityFirstRecoveryBundle,
  createQualityFirstHostRuntime,
  evaluateQualityFirstFinalPackage,
  generateViaHostModelBridge,
  requestHatchPetSpriteEvaluation,
  requestHatchPetSpritePlan,
  resolveRequiredRunReferenceImages,
  resolveRunReferenceImages,
  FULL_PET_WORKFLOW_MAX_DURATION_MS
}
