// @ts-check

const {
  createAiBehaviorConfigView,
  createAiBehaviorDecisionListView,
  createAiBehaviorResultView,
  createAiConfigView,
  createAiMemoryProfileView,
  createAiPersonaDraftView,
  createAiPersonaProfileView,
  createImageGenerationApiKeyResult,
  createImageGenerationConfigView,
  createImageGenerationHealthCheckResult
} = require('./adapters/ai-adapters.cjs')

const {
  createActionFrameImportResult,
  createActionTriggerProposalPreviewResult,
  createActionsMutationResult,
  createPetPackMutationResult
} = require('./adapters/actions-pet-packs-adapters.cjs')

const {
  createAboutInfoView,
  createAboutUpdateInfo,
  createCatalogBlocklistResult,
  createCatalogView,
  createLocalHttpConfigView,
  createLocalHttpRuntimeView,
  createPluginCommandRunResult,
  createPluginListView,
  createPluginMutationResult,
  createPluginServiceControlResult,
  createPluginServiceHealthCheckResult,
  createPluginSetupRunResult,
  createPluginViewState,
  createServiceStatusView,
  createUpdateCheckView
} = require('./adapters/plugins-catalog-service-adapters.cjs')

module.exports = {
  createAiBehaviorConfigView,
  createAiBehaviorDecisionListView,
  createAiBehaviorResultView,
  createAiConfigView,
  createAiMemoryProfileView,
  createAiPersonaDraftView,
  createAiPersonaProfileView,
  createActionFrameImportResult,
  createActionTriggerProposalPreviewResult,
  createActionsMutationResult,
  createAboutInfoView,
  createAboutUpdateInfo,
  createCatalogBlocklistResult,
  createCatalogView,
  createImageGenerationApiKeyResult,
  createImageGenerationConfigView,
  createImageGenerationHealthCheckResult,
  createLocalHttpConfigView,
  createLocalHttpRuntimeView,
  createPetPackMutationResult,
  createPluginCommandRunResult,
  createPluginListView,
  createPluginMutationResult,
  createPluginServiceControlResult,
  createPluginServiceHealthCheckResult,
  createPluginSetupRunResult,
  createPluginViewState,
  createServiceStatusView,
  createUpdateCheckView
}
