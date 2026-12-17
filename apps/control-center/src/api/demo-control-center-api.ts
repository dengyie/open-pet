import {
  cloneActionsConfig,
  cloneAiConfig,
  cloneCatalog,
  cloneChatMessages,
  cloneCreatorLastRun,
  cloneCreatorState,
  cloneImageGenerationConfig,
  clonePetChatState,
  clonePetPacks,
  cloneServiceStatus,
  cloneSettings,
  cloneVideoGenerationConfig,
  defaultAiConfig,
  defaultCreatorState,
  defaultImageGenerationConfig,
  defaultPetChatState,
  defaultSettings,
  defaultVideoGenerationConfig
} from '../lib/defaults.ts'
import { buildImageGenerationConfigSavePayload, buildProviderConfigSavePayload } from '../lib/ai-provider-config.ts'
import {
  buildDemoAiTalkTraceDiagnosticsExport,
  buildDemoAiTalkTraceExport,
  buildDemoHatchPetAgentRunStatus,
  buildDemoPersonaDraft,
  buildDemoProviderCacheKey,
  checkDemoHatchPetAgentCapability,
  cloneDemoAiConfig,
  cloneDemoConversationBubbleMap,
  cloneDemoConversationMap,
  cloneDemoHatchPetAgentConfig,
  cloneDemoPersonaOverrides,
  createDefaultDemoBehaviorDecisions,
  createDefaultDemoHatchPetAgentConfig,
  createDefaultDemoMemories,
  createDemoAiTalkTraceSummary,
  createDemoHatchPetAgentDiagnostics,
  createDemoHatchPetReadiness,
  createDemoMemory,
  createDemoMemoryProfile,
  createDemoPersonaProfile,
  createDemoPetChatState,
  dryRunDemoBehavior,
  getDemoConversationBubble,
  getDemoConversationMessages,
  getDemoMainConversationId,
  resolveDemoConversationContext
} from './demo/ai-fixtures.ts'
import {
  cleanupDemoPluginRuntimeEntries,
  cloneDemoPluginPackageReview,
  clonePluginEntries,
  createDemoCatalog,
  createDemoInstalledCatalogPlugin,
  createDemoManualPlugin,
  createDemoManualPluginReviewState,
  createDemoPetPackReview,
  createDemoPluginLog,
  createDemoPluginReview,
  createDemoServiceLogEntry,
  createDemoServiceStatus,
  demoCatalogHash,
  demoManualPluginId,
  exportDemoPluginLogs,
  exportDemoServiceLogs,
  filterDemoPluginLogs,
  filterDemoServiceLogs,
  normalizeDemoHttpUrl,
  normalizeDemoPluginConfig,
  normalizeDemoPluginServiceHealthUrl,
  normalizeDemoPluginViewState,
  normalizeDemoServiceConfig,
  paginateEntries,
  validateDemoGithubRepositoryUrl,
  type DemoPluginLogEntry
} from './demo/plugins-catalog-fixtures.ts'
import {
  cloneDemoInspectionResult,
  cloneDemoPetPackInspectionResult,
  createDemoActionsConfig,
  createDemoCreatorDiagnostics,
  createDemoCreatorReferenceFromSourcePath,
  createDemoCreatorStudioActionImportResult,
  createDemoCreatorStudioAnswerResult,
  createDemoCreatorStudioApproveResult,
  createDemoCreatorStudioConfirmResult,
  createDemoCreatorStudioDraftTaskResult,
  createDemoCreatorStudioGenerateResult,
  createDemoCreatorStudioImportResult,
  createDemoCustomCursorRecord,
  createDemoImportedAction,
  createDemoInspection,
  createDemoNewCharacterBasicActions,
  createDemoPartialActionsImportWorkflowResult,
  createDemoPetPackInspectionPack,
  createDemoPetPackInspectionResult,
  createDemoPetPacks,
  createDemoRigQaReport,
  createDemoTriggerProposalInboxItem,
  createDemoTriggerProposalPreview,
  createDemoTriggerRuleFromProposal,
  createDemoTriggerRuleSpec,
  createUnsupportedDemoCreatorWorkflowResult,
  defaultDemoCreatorReferencePickerPath,
  demoPreviewPngDataUrl,
  getDemoCreatorReferenceKey,
  getDemoCreatorStudioQuestions,
  getDemoCreatorStudioRun,
  getDemoCreatorStudioRunId,
  isUnsupportedDemoDefaultPathReference,
  normalizeDemoPetPacks,
  resolveDemoCreatorStudioAutoAnswer
} from './demo/creator-fixtures.ts'
import type {
  ActionTriggerProposalInboxStatus,
  ActionTriggerRuleStatus,
  ActivePetPackChangedEvent,
  ActionsConfigViewState,
  AiChatRequest,
  AiConfigViewState,
  AiMemoryItemViewState,
  AiMemoryJobViewState,
  AiPersonaOverride,
  AiTalkTraceDiagnosticsFilters,
  CatalogInstallRequest,
  CatalogInstallSelection,
  CatalogPetPackEntry,
  CatalogPetPackInstallSelection,
  CatalogPluginEntry,
  CatalogPluginInstallSelection,
  CatalogState,
  ChatMessage,
  CompanionDiagnosticsViewState,
  CompletedActionFrameInspectionResult,
  ControlCenterApi,
  ControlCenterSettings,
  CreatorAcceptActionCandidateRequest,
  CreatorAcceptIdentityRequest,
  CreatorBindReferenceRequest,
  CreatorBindReferenceResult,
  CreatorExportRecoveryBundleRequest,
  CreatorExportRecoveryBundleResult,
  CreatorGenerateExistingActionRequest,
  CreatorGenerateNewCharacterRequest,
  CreatorImportAvailableActionsRequest,
  CreatorLastRunResult,
  CreatorLastRunViewState,
  CreatorReferencePickerResult,
  CreatorReferenceViewState,
  CreatorRetryActionRequest,
  CreatorRetryIdentityRequest,
  CreatorStateViewState,
  CreatorStudioDefaultFlowResult,
  CreatorWorkflowResult,
  HatchPetAgentConfigView,
  ImageGenerationConfigViewState,
  PetActionPlaybackOptions,
  PetActionPlaybackResult,
  PetChatBubbleViewState,
  PetChatStateViewState,
  PetPackInspectionResult,
  PetPackSummary,
  PetPacksViewState,
  PluginCommandRunResultViewState,
  PluginDashboardOpenOptions,
  PluginDashboardOpenResult,
  PluginLogFilters,
  PluginServiceHealthPolicyViewState,
  PluginServiceHealthViewState,
  PluginServiceRuntimeViewState,
  PluginSetupRuntimeViewState,
  PluginUninstallOptions,
  PluginViewState,
  ServiceStatusViewState,
  VideoGenerationConfigViewState
} from '@openpet/shared/src/openpet-contracts.ts'

interface DemoState {
  settings: ControlCenterSettings
  actionsConfig: ActionsConfigViewState
  aiConfig: AiConfigViewState
  hatchPetAgentConfig: HatchPetAgentConfigView
  hatchPetAgentHasDedicatedApiKey: boolean
  aiPersonaOverrides: Record<string, AiPersonaOverride>
  aiMemories: AiMemoryItemViewState[]
  aiMemoryJobs: AiMemoryJobViewState[]
  petChatConversations: Record<string, ChatMessage[]>
  petChatConversationBubbles: Record<string, PetChatBubbleViewState>
  petChatMessages: ChatMessage[]
  petChatBubble: PetChatBubbleViewState
  petChatWindowState: {
    visible: boolean
    hasWindow: boolean
    alwaysOnTop: boolean
    hasUserBounds: boolean
    bounds: PetChatStateViewState['bounds']
  }
  petBubbleChatState: {
    visible: boolean
    hasWindow: boolean
    pinned: boolean
    placement: string
  }
  imageGenerationConfig: ImageGenerationConfigViewState
  videoGenerationConfig: VideoGenerationConfigViewState
  petPacks: PetPacksViewState
  serviceStatus: ServiceStatusViewState
  catalog: CatalogState
  plugins: PluginViewState[]
  secrets: {
    imGatewayTelegramBotToken: boolean
    imGatewayQqOfficialAppId?: boolean
    imGatewayQqOfficialClientSecret?: boolean
    imGatewayWecomCredentials?: boolean
  }
  pluginLogs: DemoPluginLogEntry[]
  creatorReferencePickerPath: string
}

type DemoControlCenterApi = ControlCenterApi & CatalogDemoApi & {
  clearAiApiKey: () => Promise<{ apiKeyRef: string; hasApiKey: boolean }>
}

type CatalogDemoApi = import('@openpet/shared/src/openpet-contracts.ts').CatalogDemoApi

const demoStorageKey = 'openpet.controlCenter.demoState'
const demoActivePetPackChangedEvent = 'openpet:active-pet-pack-changed'

let demoApi: DemoControlCenterApi
let demoServiceLogCounter = 0
let demoPluginLogCounter = 0
const demoCreatorReferences = new Map<string, CreatorReferenceViewState>()
const demoCreatorReferenceSelections = new Map<string, string>()
let demoCreatorLastRun: CreatorLastRunViewState | null = null
let demoCreatorReferenceTokenSeq = 0
const demoCatalogSelections = new Map<string, CatalogInstallSelection>()
let demoManualPluginSelection: string | null = null
let demoPendingActionFrameSelection: CompletedActionFrameInspectionResult | null = null
let demoPendingPetPackSelection: PetPackInspectionResult | null = null

const nextDemoServiceLogEntry = (partial: Parameters<typeof createDemoServiceLogEntry>[0] = {}) =>
  createDemoServiceLogEntry(partial, demoServiceLogCounter += 1)

const appendDemoPluginLog = (pluginId: string, message: string, commandId = '', level = 'info') => {
  demoState.pluginLogs = [
    createDemoPluginLog(pluginId, message, commandId, level, demoPluginLogCounter += 1),
    ...demoState.pluginLogs
  ]
}

const createDefaultDemoState = (): DemoState => {
  const petPacks = createDemoPetPacks()
  const activeConversationId = getDemoMainConversationId(petPacks.activePackId)
  return {
    settings: cloneSettings(defaultSettings),
    actionsConfig: createDemoActionsConfig(),
    aiConfig: cloneDemoAiConfig({
      ...defaultAiConfig,
      behavior: {
        ...defaultAiConfig.behavior,
        decisions: createDefaultDemoBehaviorDecisions()
      }
    }),
    hatchPetAgentConfig: createDefaultDemoHatchPetAgentConfig(),
    hatchPetAgentHasDedicatedApiKey: false,
    aiPersonaOverrides: {},
    aiMemories: createDefaultDemoMemories(),
    aiMemoryJobs: [],
    petChatConversations: {
      [activeConversationId]: []
    },
    petChatConversationBubbles: {
      [activeConversationId]: defaultPetChatState.bubble
    },
    petChatMessages: [],
    petChatBubble: defaultPetChatState.bubble,
    petChatWindowState: {
      visible: false,
      hasWindow: false,
      alwaysOnTop: true,
      hasUserBounds: false,
      bounds: null
    },
    petBubbleChatState: {
      visible: false,
      hasWindow: false,
      pinned: false,
      placement: ''
    },
    imageGenerationConfig: cloneImageGenerationConfig(defaultImageGenerationConfig),
    videoGenerationConfig: cloneVideoGenerationConfig(defaultVideoGenerationConfig),
    petPacks,
    serviceStatus: createDemoServiceStatus(demoServiceLogCounter += 1),
    catalog: createDemoCatalog(),
    plugins: [],
    secrets: {
      imGatewayTelegramBotToken: false,
      imGatewayWecomCredentials: false
    },
    pluginLogs: [],
    creatorReferencePickerPath: defaultDemoCreatorReferencePickerPath
  }
}

const readDemoState = (): DemoState => {
  if (typeof window === 'undefined') return createDefaultDemoState()
  try {
    const rawState = window.sessionStorage.getItem(demoStorageKey)
    if (!rawState) return createDefaultDemoState()
    const state = JSON.parse(rawState)
    const petPacks = normalizeDemoPetPacks(state.petPacks)
    const activeConversationId = getDemoMainConversationId(petPacks.activePackId)
    const petChatConversations = cloneDemoConversationMap(state.petChatConversations)
    if (!petChatConversations[activeConversationId] && Array.isArray(state.petChatMessages) && state.petChatMessages.length > 0) {
      petChatConversations[activeConversationId] = cloneChatMessages(state.petChatMessages)
    }
    const petChatConversationBubbles = cloneDemoConversationBubbleMap(state.petChatConversationBubbles)
    const fallbackBubble = clonePetChatState({ bubble: state.petChatBubble }).bubble
    if (!petChatConversationBubbles[activeConversationId] && fallbackBubble.text) {
      petChatConversationBubbles[activeConversationId] = fallbackBubble
    }
    const defaultHatchConfig = createDefaultDemoHatchPetAgentConfig()
    return {
      settings: cloneSettings(state.settings),
      actionsConfig: cloneActionsConfig(
        Array.isArray(state.actionsConfig?.actions) && state.actionsConfig.actions.length > 0
          ? state.actionsConfig
          : createDemoActionsConfig()
      ),
      aiConfig: cloneDemoAiConfig(state.aiConfig),
      hatchPetAgentConfig: {
        ...defaultHatchConfig,
        ...(state.hatchPetAgentConfig || {}),
        executionMode: 'shadow',
        apiKeyRef: 'ai.hatch-pet',
        budgets: {
          ...defaultHatchConfig.budgets,
          ...(state.hatchPetAgentConfig?.budgets || {})
        }
      },
      hatchPetAgentHasDedicatedApiKey: Boolean(state.hatchPetAgentHasDedicatedApiKey),
      aiPersonaOverrides: cloneDemoPersonaOverrides(state.aiPersonaOverrides),
      aiMemories: Array.isArray(state.aiMemories) ? state.aiMemories.map(createDemoMemory) : createDefaultDemoState().aiMemories,
      aiMemoryJobs: Array.isArray(state.aiMemoryJobs) ? state.aiMemoryJobs : [],
      petChatConversations,
      petChatConversationBubbles,
      petChatMessages: cloneChatMessages(petChatConversations[activeConversationId] || state.petChatMessages),
      petChatBubble: clonePetChatState({
        bubble: petChatConversationBubbles[activeConversationId] || state.petChatBubble
      }).bubble,
      petChatWindowState: {
        visible: Boolean(state.petChatWindowState?.visible),
        hasWindow: Boolean(state.petChatWindowState?.hasWindow),
        alwaysOnTop: state.petChatWindowState?.alwaysOnTop ?? true,
        hasUserBounds: Boolean(state.petChatWindowState?.hasUserBounds),
        bounds: state.petChatWindowState?.bounds || null
      },
      petBubbleChatState: {
        visible: Boolean(state.petBubbleChatState?.visible),
        hasWindow: Boolean(state.petBubbleChatState?.hasWindow),
        pinned: Boolean(state.petBubbleChatState?.pinned),
        placement: typeof state.petBubbleChatState?.placement === 'string' ? state.petBubbleChatState.placement : ''
      },
      imageGenerationConfig: cloneImageGenerationConfig(state.imageGenerationConfig),
      videoGenerationConfig: cloneVideoGenerationConfig(state.videoGenerationConfig),
      petPacks,
      serviceStatus: cloneServiceStatus(state.serviceStatus),
      catalog: cloneCatalog(state.catalog || createDemoCatalog()),
      plugins: Array.isArray(state.plugins)
        ? state.plugins.map((plugin: Partial<PluginViewState>) => normalizeDemoPluginViewState(plugin))
        : [],
      secrets: {
        imGatewayTelegramBotToken: Boolean(state.secrets?.imGatewayTelegramBotToken),
        imGatewayQqOfficialAppId: Boolean(state.secrets?.imGatewayQqOfficialAppId),
        imGatewayQqOfficialClientSecret: Boolean(state.secrets?.imGatewayQqOfficialClientSecret),
        imGatewayWecomCredentials: Boolean(state.secrets?.imGatewayWecomCredentials)
      },
      pluginLogs: Array.isArray(state.pluginLogs) ? state.pluginLogs : [],
      creatorReferencePickerPath: typeof state.creatorReferencePickerPath === 'string' && state.creatorReferencePickerPath.trim()
        ? state.creatorReferencePickerPath.trim()
        : defaultDemoCreatorReferencePickerPath
    }
  } catch {
    return createDefaultDemoState()
  }
}

const demoState = readDemoState()

const writeDemoState = () => {
  if (typeof window === 'undefined') return
  window.sessionStorage.setItem(demoStorageKey, JSON.stringify(demoState))
}

const syncDemoStateFromStorage = () => {
  const nextState = readDemoState()
  demoState.settings = nextState.settings
  demoState.actionsConfig = nextState.actionsConfig
  demoState.aiConfig = nextState.aiConfig
  demoState.aiPersonaOverrides = nextState.aiPersonaOverrides
  demoState.aiMemories = nextState.aiMemories
  demoState.aiMemoryJobs = nextState.aiMemoryJobs
  demoState.petChatConversations = nextState.petChatConversations
  demoState.petChatConversationBubbles = nextState.petChatConversationBubbles
  demoState.petChatMessages = nextState.petChatMessages
  demoState.petChatBubble = nextState.petChatBubble
  demoState.petChatWindowState = nextState.petChatWindowState
  demoState.petBubbleChatState = nextState.petBubbleChatState
  demoState.imageGenerationConfig = nextState.imageGenerationConfig
  demoState.petPacks = nextState.petPacks
  demoState.serviceStatus = nextState.serviceStatus
  demoState.catalog = nextState.catalog
  demoState.plugins = nextState.plugins
  demoState.pluginLogs = nextState.pluginLogs
  demoState.creatorReferencePickerPath = nextState.creatorReferencePickerPath
}

const getActiveDemoPetPack = (): PetPackSummary | undefined => (
  demoState.petPacks.packs.find((pack) => pack.id === demoState.petPacks.activePackId)
)

const syncActiveDemoConversationState = () => {
  const { conversationId } = resolveDemoConversationContext(demoState.petPacks)
  demoState.petChatMessages = getDemoConversationMessages(demoState.petChatConversations, conversationId)
  demoState.petChatBubble = getDemoConversationBubble(demoState.petChatConversationBubbles, conversationId)
}

const persistDemoAiModelCatalog = (models: string[]) => {
  demoState.aiConfig = cloneDemoAiConfig({
    ...demoState.aiConfig,
    modelCatalog: {
      cacheKey: buildDemoProviderCacheKey('chat', demoState.aiConfig.provider, demoState.aiConfig.baseUrl),
      models,
      fetchedAt: new Date().toISOString(),
      source: 'saved'
    }
  })
  writeDemoState()
}

const persistDemoVisionModelCatalog = (models: string[]) => {
  demoState.aiConfig = cloneDemoAiConfig({
    ...demoState.aiConfig,
    vision: {
      ...demoState.aiConfig.vision,
      modelCatalog: {
        cacheKey: buildDemoProviderCacheKey('vision', demoState.aiConfig.vision.provider, demoState.aiConfig.vision.baseUrl),
        models,
        fetchedAt: new Date().toISOString(),
        source: 'saved'
      }
    }
  })
  writeDemoState()
}

const persistDemoImageModelCatalog = (models: string[]) => {
  demoState.imageGenerationConfig = cloneImageGenerationConfig({
    ...demoState.imageGenerationConfig,
    modelCatalog: {
      cacheKey: buildDemoProviderCacheKey('image', demoState.imageGenerationConfig.provider, demoState.imageGenerationConfig.baseUrl),
      models,
      fetchedAt: new Date().toISOString(),
      source: 'saved'
    }
  })
  writeDemoState()
}

const persistDemoVideoModelCatalog = (models: string[]) => {
  demoState.videoGenerationConfig = cloneVideoGenerationConfig({
    ...demoState.videoGenerationConfig,
    modelCatalog: {
      cacheKey: buildDemoProviderCacheKey('video', demoState.videoGenerationConfig.provider, demoState.videoGenerationConfig.baseUrl),
      models,
      fetchedAt: new Date().toISOString(),
      source: 'saved'
    }
  })
  writeDemoState()
}

const emitDemoActivePetPackChanged = (payload: ActivePetPackChangedEvent) => {
  if (typeof window === 'undefined') return
  window.dispatchEvent(new CustomEvent(demoActivePetPackChangedEvent, { detail: payload }))
}

const createDemoActivePetPackChangedEvent = (
  partial: Partial<ActivePetPackChangedEvent> = {}
): ActivePetPackChangedEvent => ({
  activePackId: partial.activePackId || demoState.petPacks.activePackId,
  ...(partial.pack !== undefined ? { pack: partial.pack } : {}),
  petChatState: createDemoPetChatState(demoState)
})

const createDemoCreatorReferenceToken = () => `demo-reference-token-${Date.now()}-${++demoCreatorReferenceTokenSeq}`

const getDemoEditableCreatorTarget = () => {
  const activePack = demoState.petPacks.packs.find((pack) => pack.id === demoState.petPacks.activePackId) || demoState.petPacks.packs[0]
  return {
    ...defaultCreatorState.editableTarget,
    displayName: activePack?.displayName || defaultCreatorState.editableTarget.displayName,
    defaultAction: activePack?.defaultAction || '',
    clickAction: activePack?.clickAction || '',
    actionCount: Number(activePack?.actionCount || 0)
  }
}

const createDemoCreatorState = (): CreatorStateViewState => {
  const editableTarget = getDemoEditableCreatorTarget()
  const editableReference = demoCreatorReferences.get(getDemoCreatorReferenceKey(editableTarget.targetType, editableTarget.targetId)) || null
  return cloneCreatorState({
    provider: {
      ready: true,
      code: 'provider_ready',
      message: 'Demo image provider is ready',
      provider: demoState.imageGenerationConfig.provider,
      model: demoState.imageGenerationConfig.model
    },
    hatchPetAgent: createDemoHatchPetReadiness(
      demoState.hatchPetAgentConfig,
      demoState.hatchPetAgentHasDedicatedApiKey,
      demoState.aiConfig
    ),
    editableTarget,
    editableReference,
    lastRun: demoCreatorLastRun,
    dashboard: {
      available: true,
      pluginId: 'openpet.creator-studio',
      dashboardId: 'main',
      serviceStatus: 'running',
      reason: ''
    }
  })
}

const approveDemoCreatorReference = (sourcePath: string): CreatorReferencePickerResult => {
  const referenceToken = createDemoCreatorReferenceToken()
  demoCreatorReferenceSelections.set(referenceToken, sourcePath)
  return {
    ok: true,
    canceled: false,
    referenceToken,
    fileName: sourcePath.split('/').pop() || 'reference.png'
  }
}

const consumeDemoCreatorReferenceSourcePath = (referenceToken: string): string => {
  const normalizedReferenceToken = String(referenceToken || '').trim()
  if (!normalizedReferenceToken) {
    throw new Error('Demo creator reference token is required')
  }
  const sourcePath = demoCreatorReferenceSelections.get(normalizedReferenceToken) || ''
  demoCreatorReferenceSelections.delete(normalizedReferenceToken)
  if (!sourcePath) {
    throw new Error('Demo creator reference token is invalid or already used')
  }
  return sourcePath
}

const bindDemoCreatorReference = ({
  targetType,
  targetId,
  referenceToken
}: CreatorBindReferenceRequest): CreatorBindReferenceResult => {
  const sourcePath = consumeDemoCreatorReferenceSourcePath(referenceToken)
  const key = getDemoCreatorReferenceKey(targetType, targetId)
  const previous = demoCreatorReferences.get(key) || null
  const reference = createDemoCreatorReferenceFromSourcePath({ targetType, targetId, sourcePath, previous })
  demoCreatorReferences.set(key, reference)
  return {
    ok: true,
    replaced: Boolean(previous),
    reference
  }
}

const getDemoActivePetSummary = () => {
  const activePack = demoState.petPacks.packs.find((pack) => pack.id === demoState.petPacks.activePackId) || null
  return activePack
    ? {
        id: activePack.id,
        displayName: activePack.displayName,
        version: activePack.version,
        source: activePack.source,
        active: activePack.active,
        rootPath: activePack.rootPath,
        actionCount: activePack.actionCount,
        defaultAction: activePack.defaultAction,
        clickAction: activePack.clickAction
      }
    : null
}

const completeDemoCreatorRun = (run: Partial<CreatorLastRunViewState>) => {
  demoCreatorLastRun = cloneCreatorLastRun(run)
  return demoCreatorLastRun
}

const normalizeDemoSettings = (settings: Partial<ControlCenterSettings> | ControlCenterSettings): ControlCenterSettings => {
  const nextSettings = cloneSettings(settings)
  nextSettings.systemCursorStatus = {
    supported: true,
    platform: 'darwin',
    active: nextSettings.customCursorScope === 'system' && nextSettings.customCursor.enabled,
    helperPid: nextSettings.customCursorScope === 'system' && nextSettings.customCursor.enabled ? 10001 : 0
  }
  if (!nextSettings.grounded) {
    nextSettings.home = {
      ...nextSettings.home,
      enabled: false
    }
  }
  if (nextSettings.home.enabled) {
    nextSettings.home = {
      ...nextSettings.home,
      hasAnchor: true
    }
  }
  return nextSettings
}

const cloneDemoPlugins = (): PluginViewState[] => demoState.plugins.map((plugin) => normalizeDemoPluginViewState(plugin))

const getDemoPluginById = (pluginId: string): PluginViewState | null => (
  cloneDemoPlugins().find((plugin) => plugin.id === pluginId) || null
)

const requireDemoPlugin = (pluginId: string): PluginViewState => {
  const plugin = getDemoPluginById(pluginId)
  if (!plugin) throw new Error(`Plugin not found: ${pluginId}`)
  return plugin
}

const assertDemoPluginAllowed = (pluginId: string) => {
  const plugin = requireDemoPlugin(pluginId)
  if (plugin.blockStatus?.blocked) {
    throw new Error(`Plugin is blocked: ${(plugin.blockStatus.reasons || []).join(', ')}`)
  }
  return plugin
}

const assertDemoPluginEnabled = (pluginId: string) => {
  const plugin = assertDemoPluginAllowed(pluginId)
  if (!plugin.enabled) throw new Error('Plugin is disabled')
  return plugin
}

const requireDemoPluginService = (
  pluginId: string,
  serviceId: string,
  { requireEnabled = false }: { requireEnabled?: boolean } = {}
) => {
  const plugin = requireEnabled ? assertDemoPluginEnabled(pluginId) : requireDemoPlugin(pluginId)
  const service = plugin.entries?.services?.find((candidate) => candidate.id === serviceId)
  if (!service) throw new Error(`Plugin service not found: ${serviceId}`)
  return { plugin, service }
}

const assertDemoPluginNativeExecutionAllowed = (pluginId: string) => {
  const plugin = assertDemoPluginEnabled(pluginId)
  if (!plugin.nativeExecutionApproved) {
    throw new Error('Plugin native execution is not approved. Enable native process execution for this plugin in the Control Center before running its commands, services, or setup.')
  }
  return plugin
}

const requireDemoPluginNativeExecutionIfNeeded = (pluginId: string) => {
  const plugin = assertDemoPluginEnabled(pluginId)
  if (plugin.requiresNativeExecution) return assertDemoPluginNativeExecutionAllowed(pluginId)
  return plugin
}

const updateDemoPluginServiceRuntime = (pluginId: string, serviceId: string, runtime: PluginServiceRuntimeViewState) => {
  let found = false
  demoState.plugins = demoState.plugins.map((plugin) => {
    if (plugin.id !== pluginId) return plugin
    return {
      ...plugin,
      entries: {
        ...plugin.entries,
        services: (plugin.entries?.services || []).map((service) => (
          service.id === serviceId
            ? (found = true, {
                ...service,
                runtime: {
                  ...service.runtime,
                  ...runtime,
                  health: runtime.health
                    ? { ...runtime.health }
                    : service.runtime?.health
                      ? { ...service.runtime.health }
                      : service.health?.url
                        ? { status: 'unknown', url: service.health.url }
                        : { status: 'not-configured' }
                }
              })
            : service
        ))
      }
    }
  })
  if (!found) throw new Error(`Plugin service not found: ${serviceId}`)
  return { ...runtime }
}

const findDemoPluginServiceRuntimeStatus = (pluginId: string, serviceId: string): PluginServiceRuntimeViewState['status'] => {
  const plugin = demoState.plugins.find((candidate) => candidate.id === pluginId)
  const service = plugin?.entries?.services?.find((candidate) => candidate.id === serviceId)
  return service?.runtime?.status || 'stopped'
}

const updateDemoPluginServiceHealth = (pluginId: string, serviceId: string, health: PluginServiceHealthViewState) => {
  const runtime = updateDemoPluginServiceRuntime(pluginId, serviceId, {
    status: findDemoPluginServiceRuntimeStatus(pluginId, serviceId),
    health
  })
  return { health: runtime.health || health, runtime }
}

const updateDemoPluginServiceHealthPolicy = (pluginId: string, serviceId: string, policy: PluginServiceHealthPolicyViewState) => {
  let found = false
  const nextPolicy = {
    enabled: Boolean(policy.enabled),
    intervalMs: Number.isFinite(Number(policy.intervalMs))
      ? Math.min(300000, Math.max(15000, Number(policy.intervalMs)))
      : 30000
  }
  demoState.plugins = demoState.plugins.map((plugin) => {
    if (plugin.id !== pluginId) return plugin
    return {
      ...plugin,
      entries: {
        ...plugin.entries,
        services: (plugin.entries?.services || []).map((service) => (
          service.id === serviceId
            ? (found = true, { ...service, healthPolicy: nextPolicy })
            : service
        ))
      }
    }
  })
  if (!found) throw new Error(`Plugin service not found: ${serviceId}`)
  return nextPolicy
}

const updateDemoPluginSetupRuntime = (pluginId: string, setupId: string, runtime: PluginSetupRuntimeViewState) => {
  let found = false
  demoState.plugins = demoState.plugins.map((plugin) => {
    if (plugin.id !== pluginId) return plugin
    return {
      ...plugin,
      entries: {
        ...plugin.entries,
        setup: (plugin.entries?.setup || []).map((setup) => (
          setup.id === setupId
            ? (found = true, {
                ...setup,
                runtime: {
                  ...setup.runtime,
                  ...runtime
                }
              })
            : setup
        ))
      }
    }
  })
  if (!found) throw new Error(`Plugin setup entry not found: ${setupId}`)
  return { ...runtime }
}

const createDemoCreatorStudioDefaultFlowResult = async (prompt: string): Promise<CreatorStudioDefaultFlowResult> => {
  const normalizedPrompt = String(prompt || '').trim()
  if (!normalizedPrompt) throw new Error('请先输入 Creator Studio 请求')

  const plugin = demoState.plugins.find((candidate) => candidate.id === 'openpet.creator-studio')
  if (!plugin) throw new Error('未找到 Creator Studio 插件')
  if (!plugin.enabled || !plugin.runnable || plugin.blockStatus?.blocked) {
    throw new Error('请先启用 Creator Studio 插件')
  }
  if (plugin.requiresNativeExecution && !plugin.nativeExecutionApproved) {
    throw new Error('Plugin native execution is not approved. Enable native process execution for this plugin in the Control Center before running its commands, services, or setup.')
  }
  const health = await demoApi.checkImageGenerationHealth({})
  if (!health?.ok) {
    return {
      ok: true,
      state: 'blocked',
      message: '请先到 AI -> 模型 Provider -> 图片模型配置并保存可用模型，然后再开始生成',
      runId: '',
      lastCommandResult: null
    }
  }

  let lastCommandResult: PluginCommandRunResultViewState | null = null
  let lastRunId = ''

  try {
    let result = await demoApi.runPluginCommand('openpet.creator-studio', 'draft-task', {
      prompt: normalizedPrompt,
      originalPrompt: normalizedPrompt,
      backend: 'provider'
    })
    let run = getDemoCreatorStudioRun(result)
    let runId = getDemoCreatorStudioRunId(run)
    lastCommandResult = result
    lastRunId = runId

    while (runId) {
      const pendingQuestions = getDemoCreatorStudioQuestions(run)
      if (!pendingQuestions.length) break
      const question = pendingQuestions[0]
      const answer = resolveDemoCreatorStudioAutoAnswer(question)
      if (!answer) {
        return {
          ok: true,
          state: 'needs_details',
          message: `生成已暂停：run ${runId} 还需要人工补充信息。请点击“查看任务详情”。`,
          runId,
          lastCommandResult
        }
      }
      result = await demoApi.runPluginCommand('openpet.creator-studio', 'answer-question', {
        runId,
        questionId: String(question.id || ''),
        answer
      })
      run = getDemoCreatorStudioRun(result)
      runId = getDemoCreatorStudioRunId(run)
      lastCommandResult = result
      lastRunId = runId
    }

    if (runId && String(run?.taskStatus || '') !== 'confirmed') {
      result = await demoApi.runPluginCommand('openpet.creator-studio', 'confirm-task', { runId })
      run = getDemoCreatorStudioRun(result)
      runId = getDemoCreatorStudioRunId(run)
      lastCommandResult = result
      lastRunId = runId
    }

    if (runId) {
      result = await demoApi.runPluginCommand('openpet.creator-studio', 'run-step', { runId })
      run = getDemoCreatorStudioRun(result)
      runId = getDemoCreatorStudioRunId(run)
      lastCommandResult = result
      lastRunId = runId
    }

    if (runId && String(run?.status || '') === 'ready_for_review') {
      return {
        ok: true,
        state: 'review-required',
        message: `生成完成，run ${runId} 正在等待人工复查。审批、导入和激活需要分别执行。`,
        runId,
        lastCommandResult
      }
    }

    const resultRecord = lastCommandResult?.result && typeof lastCommandResult.result === 'object' && !Array.isArray(lastCommandResult.result)
      ? lastCommandResult.result as Record<string, unknown>
      : null
    return {
      ok: true,
      state: 'completed',
      message: String(resultRecord?.message || '生成流程已完成'),
      runId: lastRunId,
      lastCommandResult
    }
  } catch (error) {
    if (lastRunId) {
      return {
        ok: true,
        state: 'needs_details',
        message: `生成流程在 run ${lastRunId} 失败：${error instanceof Error ? error.message : '未知错误'}。请点击“查看任务详情”。`,
        runId: lastRunId,
        lastCommandResult
      }
    }
    throw error
  }
}

const sendDemoPetChatMessage = async ({ message, conversationId }: AiChatRequest = { message: '' }) => {
  const normalizedMessage = String(message || '').trim()
  const resolvedConversation = resolveDemoConversationContext(demoState.petPacks, { conversationId })
  const { conversationId: resolvedConversationId, petPackId, pack: activePack } = resolvedConversation
  const personaProfile = createDemoPersonaProfile(
    clonePetPacks({
      ...demoState.petPacks,
      activePackId: petPackId
    }),
    demoState.aiConfig,
    demoState.aiPersonaOverrides
  )
  const reply = `${personaProfile.effectivePersona.name}: ${normalizedMessage}`
  const decisions = Array.isArray(demoState.aiConfig.behavior?.decisions)
    ? demoState.aiConfig.behavior.decisions
    : []
  const nextId = decisions.reduce((max, decision) => Math.max(max, Number(decision.id) || 0), 0) + 1
  const timestamp = new Date().toISOString()
  demoState.aiConfig = cloneAiConfig({
    ...demoState.aiConfig,
    behavior: {
      ...demoState.aiConfig.behavior,
      decisions: [
        {
          id: nextId,
          timestamp,
          matched: true,
          type: 'playAction',
          ruleId: 'demo-chat',
          reason: `matched rule demo-chat for ${activePack?.id || 'legacy-cat'}`,
          actionId: 'wave',
          intent: 'greeting',
          inputSummary: `reply:${normalizedMessage.length} chars · intent:greeting`,
          replay: { reply, behaviorIntent: { intent: 'greeting', actionId: 'wave', confidence: 0.8 } }
        },
        ...decisions
      ].slice(0, 50)
    }
  })
  const nextMessages = cloneChatMessages([
    ...getDemoConversationMessages(demoState.petChatConversations, resolvedConversationId),
    { role: 'user', content: normalizedMessage },
    { role: 'assistant', content: reply }
  ])
  const nextBubble = {
    text: reply.slice(0, 80),
    source: 'ai',
    ttlMs: 6000,
    updatedAt: timestamp
  }
  demoState.petChatConversations = {
    ...demoState.petChatConversations,
    [resolvedConversationId]: nextMessages
  }
  demoState.petChatConversationBubbles = {
    ...demoState.petChatConversationBubbles,
    [resolvedConversationId]: nextBubble
  }
  syncActiveDemoConversationState()
  if (demoState.aiConfig.memory.enabled) {
    demoState.aiMemories = [
      createDemoMemory({
        id: `demo-memory-chat-${Date.now()}`,
        scope: 'petPack',
        petPackId,
        text: `${personaProfile.effectivePersona.name} recently discussed: ${normalizedMessage.slice(0, 120)}`,
        tags: ['demo-chat'],
        confidence: 0.62,
        importance: 0.42,
        sourceConversationId: resolvedConversationId,
        createdAt: timestamp,
        updatedAt: timestamp,
        lastEvidenceAt: timestamp,
        reason: 'Demo chat memory extraction'
      }),
      ...demoState.aiMemories
    ]
    demoState.aiMemoryJobs = [
      {
        id: `demo-memory-job-${Date.now()}`,
        petPackId,
        conversationId: resolvedConversationId,
        status: 'completed',
        createdAt: timestamp,
        updatedAt: timestamp,
        errorCode: '',
        appliedCount: 1,
        filteredCount: 0
      },
      ...demoState.aiMemoryJobs
    ].slice(0, 20)
  }
  writeDemoState()
  return {
    conversationId: resolvedConversationId,
    reply,
    messages: nextMessages,
    bubble: nextBubble,
    state: createDemoPetChatState(demoState),
    behavior: { matched: true, type: 'playAction', actionId: 'wave' },
    action: { actionId: 'wave', label: 'Wave' }
  }
}

const findDemoCatalogItem = (kind: CatalogInstallRequest['kind'], itemId: string) => {
  const collection = kind === 'plugin' ? demoState.catalog.plugins : demoState.catalog.petPacks
  return collection.find((item) => item.id === itemId)
}

const markDemoCatalogItemInstalled = (selection: CatalogInstallSelection): CatalogState => {
  const collectionKey = selection.kind === 'plugin' ? 'plugins' : 'petPacks'
  demoState.catalog = cloneCatalog({
    ...demoState.catalog,
    [collectionKey]: demoState.catalog[collectionKey].map((item) => (
      item.id === selection.itemId
        ? { ...item, installed: true, installedVersion: item.version, updateAvailable: false }
        : item
    ))
  })
  writeDemoState()
  return cloneCatalog(demoState.catalog)
}

const installDemoCatalogPlugin = (selection: CatalogPluginInstallSelection): PluginViewState[] => {
  const item = findDemoCatalogItem('plugin', selection.itemId) as CatalogPluginEntry | null
  if (!item) throw new Error('Catalog item not found')
  const existingPlugin = getDemoPluginById(item.id)
  const nextPlugin = createDemoInstalledCatalogPlugin(item, existingPlugin)
  demoState.plugins = [
    nextPlugin,
    ...demoState.plugins.filter((plugin) => plugin.id !== nextPlugin.id)
  ]
  appendDemoPluginLog(
    nextPlugin.id,
    selection.pluginReview.installMode === 'update' ? 'Plugin updated from catalog' : 'Plugin installed from catalog'
  )
  writeDemoState()
  return cloneDemoPlugins()
}

const installDemoCatalogPetPack = (selection: CatalogPetPackInstallSelection): PetPacksViewState => {
  const item = findDemoCatalogItem('pet-pack', selection.itemId) as CatalogPetPackEntry | null
  if (!item) throw new Error('Catalog item not found')
  const activePackId = demoState.petPacks.activePackId
  demoState.petPacks = normalizeDemoPetPacks({
    ...demoState.petPacks,
    packs: [
      {
        id: item.id,
        displayName: item.displayName,
        version: item.version,
        source: 'catalog',
        rootPath: `/demo/pet-packs/${item.id}`,
        active: item.id === activePackId,
        actionCount: item.actionCount || 0,
        defaultAction: 'idle',
        clickAction: 'wave'
      },
      ...demoState.petPacks.packs.filter((pack) => pack.id !== item.id)
    ]
  })
  writeDemoState()
  return clonePetPacks(demoState.petPacks)
}

export const demoControlCenterAPI: DemoControlCenterApi = {
  previewScale: () => {},
  importCursor: async () => {
    const cursor = createDemoCustomCursorRecord()
    demoState.settings = normalizeDemoSettings({
      ...demoState.settings,
      selectedCursorId: cursor.id,
      customCursors: [
        ...demoState.settings.customCursors.filter((item) => item.id !== cursor.id),
        cursor
      ]
    })
    writeDemoState()
    return {
      canceled: false,
      cursor
    }
  },
  getActions: async () => cloneActionsConfig(demoState.actionsConfig),
  inspectActionFrames: async ({ actionId } = {}) => {
    demoPendingActionFrameSelection = createDemoInspection(actionId)
    return cloneDemoInspectionResult(demoPendingActionFrameSelection)
  },
  reinspectActionFrames: async ({ selectionId, actionId } = {}) => {
    if (!selectionId || demoPendingActionFrameSelection?.selectionId !== selectionId) {
      throw new Error('Selected action frame folder is no longer available')
    }
    demoPendingActionFrameSelection = createDemoInspection(actionId)
    return cloneDemoInspectionResult(demoPendingActionFrameSelection, selectionId)
  },
  clearActionFrameSelection: async (payload) => {
    const selectionId = payload?.selectionId
    if (!selectionId || demoPendingActionFrameSelection?.selectionId === selectionId) {
      demoPendingActionFrameSelection = null
    }
    return { ok: true }
  },
  importActionFrames: async ({ selectionId, actionId, label } = {}) => {
    if (!selectionId || demoPendingActionFrameSelection?.selectionId !== selectionId) {
      throw new Error('Selected action frame folder is no longer available')
    }
    const normalizedActionId = String(actionId || '').trim() || 'custom-action'
    const normalizedLabel = String(label || '').trim() || normalizedActionId
    const importedAction = createDemoImportedAction(normalizedActionId, normalizedLabel)
    demoState.actionsConfig = cloneActionsConfig({
      ...demoState.actionsConfig,
      actions: [
        importedAction,
        ...demoState.actionsConfig.actions.filter((action) => action.id !== normalizedActionId)
      ]
    })
    demoPendingActionFrameSelection = null
    writeDemoState()
    return {
      ok: true,
      result: { importedAction: { ...importedAction } },
      animations: cloneActionsConfig(demoState.actionsConfig)
    }
  },
  playPetAction: async (
    actionId: string,
    options?: PetActionPlaybackOptions
  ): Promise<PetActionPlaybackResult> => {
    const g = globalThis as typeof globalThis & {
      __openpetDemoActionPlaybacks?: Array<{
        actionId: string
        options?: PetActionPlaybackOptions
        timestamp: number
      }>
    }
    if (!Array.isArray(g.__openpetDemoActionPlaybacks)) {
      g.__openpetDemoActionPlaybacks = []
    }
    g.__openpetDemoActionPlaybacks.push({
      actionId,
      ...(options ? { options } : {}),
      timestamp: Date.now()
    })
    return {
      ok: true,
      actionId,
      source: 'demo'
    }
  },
  getCompanionDiagnostics: async (): Promise<CompanionDiagnosticsViewState> => ({
    attention: null,
    focusedSessionKey: demoState.settings.companion.focusedSessionKey || undefined,
    attentionSessionCount: 0,
    queues: { notice: 0, dialogue: 0, action: 0 },
    active: { notice: false, action: false },
    decisions: [],
    audioLease: {
      active: false,
      ownerId: '',
      role: '',
      source: '',
      clipId: '',
      signalId: '',
      expiresAt: 0
    }
  }),
  saveActionsConfig: async (config) => {
    const triggerProposal = config?.triggerProposal
    const ruleProposal = triggerProposal && ['random', 'state', 'event'].includes(triggerProposal.type)
      ? triggerProposal
      : null
    const triggerRule = ruleProposal ? createDemoTriggerRuleFromProposal(ruleProposal) : null
    if (triggerProposal?.type === 'click') {
      demoState.actionsConfig = cloneActionsConfig({
        ...demoState.actionsConfig,
        clickAction: triggerProposal.actionId
      })
    } else if (triggerRule) {
      demoState.actionsConfig = cloneActionsConfig({
        ...demoState.actionsConfig,
        triggerRules: [...(demoState.actionsConfig.triggerRules || []), triggerRule]
      })
    } else if (!triggerProposal) {
      demoState.actionsConfig = cloneActionsConfig({
        ...demoState.actionsConfig,
        ...config
      })
    }
    writeDemoState()
    const triggerCode = triggerProposal?.type === 'click'
      ? 'applied'
      : (triggerRule ? 'rule_created' : 'no_binding_required')
    const triggerMessage = triggerProposal?.type === 'click'
      ? `Click trigger now uses action: ${triggerProposal.actionId}`
      : (triggerRule
          ? `Created host trigger rule ${triggerRule.id} for action: ${triggerProposal?.actionId || ''}`
          : `Action trigger proposal accepted for ${triggerProposal?.actionId || ''}`)
    return {
      animations: cloneActionsConfig(demoState.actionsConfig),
      ...(triggerProposal
        ? {
            triggerProposal: {
              ok: true,
              applied: triggerProposal.type === 'click',
              actionId: triggerProposal.actionId,
              type: triggerProposal.type,
              binding: triggerProposal.type === 'click' ? 'clickAction' : '',
              code: triggerCode,
              message: triggerMessage,
              triggerRule: triggerRule || undefined,
              triggerRuleId: triggerRule?.id || undefined,
              preview: triggerRule?.preview || undefined,
              acceptedAt: '2026-06-22T00:00:00.000Z',
              sourcePluginId: triggerProposal.sourcePluginId,
              sourceRunId: triggerProposal.sourceRunId,
              sourceCommandId: triggerProposal.sourceCommandId
            }
          }
        : {})
    }
  },
  previewActionTriggerProposal: async (proposal) => createDemoTriggerProposalPreview(proposal),
  submitActionTriggerProposal: async (proposal) => {
    const preview = createDemoTriggerProposalPreview(proposal)
    const item = createDemoTriggerProposalInboxItem(proposal, preview)
    demoState.actionsConfig = cloneActionsConfig({
      ...demoState.actionsConfig,
      triggerProposalInbox: [...demoState.actionsConfig.triggerProposalInbox, item]
    })
    writeDemoState()
    return { animations: cloneActionsConfig(demoState.actionsConfig), proposal: item }
  },
  acceptActionTriggerProposal: async (proposalId) => {
    const proposal = demoState.actionsConfig.triggerProposalInbox.find((item) => item.id === proposalId)
    if (!proposal) throw new Error('Trigger proposal not found')
    const response = await demoApi.saveActionsConfig({
      triggerProposal: {
        id: proposal.id,
        actionId: proposal.actionId,
        type: proposal.type,
        binding: proposal.binding || undefined,
        message: proposal.message || undefined,
        ruleSpec: proposal.ruleSpec,
        sourcePluginId: proposal.sourcePluginId,
        sourceRunId: proposal.sourceRunId,
        sourceCommandId: proposal.sourceCommandId
      }
    })
    const status: ActionTriggerProposalInboxStatus = response.triggerProposal?.applied
      ? 'applied'
      : (response.triggerProposal?.code === 'pending_host_rule' ? 'pending-host-rule' : 'accepted')
    const nextProposal = {
      ...proposal,
      status,
      triggerRuleId: response.triggerProposal?.triggerRuleId || '',
      resultCode: response.triggerProposal?.code || '',
      resultMessage: response.triggerProposal?.message || '',
      acceptedAt: response.triggerProposal?.acceptedAt || '',
      updatedAt: response.triggerProposal?.acceptedAt || '2026-06-22T00:00:00.000Z'
    }
    demoState.actionsConfig = cloneActionsConfig({
      ...(response.animations || demoState.actionsConfig),
      triggerProposalInbox: demoState.actionsConfig.triggerProposalInbox.map((item) => item.id === proposalId ? nextProposal : item)
    })
    writeDemoState()
    return { animations: cloneActionsConfig(demoState.actionsConfig), proposal: nextProposal, triggerProposal: response.triggerProposal }
  },
  rejectActionTriggerProposal: async (proposalId, reason = '') => {
    const proposal = demoState.actionsConfig.triggerProposalInbox.find((item) => item.id === proposalId)
    if (!proposal) throw new Error('Trigger proposal not found')
    const nextProposal = {
      ...proposal,
      status: 'rejected' as const,
      rejectionReason: reason,
      rejectedAt: '2026-06-22T00:00:00.000Z',
      updatedAt: '2026-06-22T00:00:00.000Z'
    }
    demoState.actionsConfig = cloneActionsConfig({
      ...demoState.actionsConfig,
      triggerProposalInbox: demoState.actionsConfig.triggerProposalInbox.map((item) => item.id === proposalId ? nextProposal : item)
    })
    writeDemoState()
    return { animations: cloneActionsConfig(demoState.actionsConfig), proposal: nextProposal }
  },
  setActionTriggerRuleStatus: async (ruleId, status) => {
    const rule = demoState.actionsConfig.triggerRules.find((item) => item.id === ruleId)
    if (!rule) throw new Error('Trigger rule not found')
    if (status !== 'active' && status !== 'disabled') {
      throw new Error(`Unsupported trigger rule status: ${status || 'unknown'}`)
    }
    const nextStatus: ActionTriggerRuleStatus = status
    const nextRule = {
      ...rule,
      status: nextStatus,
      updatedAt: '2026-06-22T00:00:00.000Z'
    }
    demoState.actionsConfig = cloneActionsConfig({
      ...demoState.actionsConfig,
      triggerRules: demoState.actionsConfig.triggerRules.map((item) => item.id === ruleId ? nextRule : item)
    })
    writeDemoState()
    return {
      animations: cloneActionsConfig(demoState.actionsConfig),
      rule: nextRule
    }
  },
  updateActionTriggerRule: async (payload) => {
    const rule = demoState.actionsConfig.triggerRules.find((item) => item.id === payload.ruleId)
    if (!rule) throw new Error('Trigger rule not found')
    const hasStatusUpdate = payload.status !== undefined
    const hasRuleSpecUpdate = payload.ruleSpec && typeof payload.ruleSpec === 'object'
    if (!hasStatusUpdate && !hasRuleSpecUpdate) {
      throw new Error('Trigger rule update must include status or ruleSpec')
    }
    if (hasStatusUpdate && payload.status !== 'active' && payload.status !== 'disabled') {
      throw new Error(`Unsupported trigger rule status: ${payload.status || 'unknown'}`)
    }
    const nextRule = {
      ...rule,
      ...(hasStatusUpdate ? { status: payload.status } : {}),
      ...(hasRuleSpecUpdate
        ? {
            ruleSpec: createDemoTriggerRuleSpec(rule.type, rule.actionId, {
              message: rule.message,
              ruleSpec: {
                ...(rule.ruleSpec || {}),
                ...(payload.ruleSpec || {}),
                ...(payload.ruleSpec?.schedule ? {
                  schedule: {
                    ...((rule.ruleSpec && 'schedule' in rule.ruleSpec && rule.ruleSpec.schedule) ? rule.ruleSpec.schedule : {}),
                    ...payload.ruleSpec.schedule
                  }
                } : {}),
                ...(payload.ruleSpec?.state ? {
                  state: {
                    ...((rule.ruleSpec && 'state' in rule.ruleSpec && rule.ruleSpec.state) ? rule.ruleSpec.state : {}),
                    ...payload.ruleSpec.state
                  }
                } : {}),
                ...(payload.ruleSpec?.event ? {
                  event: {
                    ...((rule.ruleSpec && 'event' in rule.ruleSpec && rule.ruleSpec.event) ? rule.ruleSpec.event : {}),
                    ...payload.ruleSpec.event
                  }
                } : {})
              }
            })
          }
        : {}),
      updatedAt: '2026-06-22T00:00:00.000Z'
    }
    demoState.actionsConfig = cloneActionsConfig({
      ...demoState.actionsConfig,
      triggerRules: demoState.actionsConfig.triggerRules.map((item) => item.id === payload.ruleId ? nextRule : item)
    })
    writeDemoState()
    return {
      animations: cloneActionsConfig(demoState.actionsConfig),
      rule: nextRule
    }
  },
  deleteActionTriggerRule: async (ruleId) => {
    const rule = demoState.actionsConfig.triggerRules.find((item) => item.id === ruleId)
    if (!rule) throw new Error('Trigger rule not found')
    demoState.actionsConfig = cloneActionsConfig({
      ...demoState.actionsConfig,
      triggerRules: demoState.actionsConfig.triggerRules.filter((item) => item.id !== ruleId)
    })
    writeDemoState()
    return {
      animations: cloneActionsConfig(demoState.actionsConfig),
      rule
    }
  },
  deleteAction: async (actionId) => {
    const normalizedActionId = String(actionId || '').trim()
    const existingAction = demoState.actionsConfig.actions.find((action) => action.id === normalizedActionId)
    if (!existingAction) throw new Error(`Action not found: ${normalizedActionId || 'unknown'}`)
    const remainingActions = demoState.actionsConfig.actions.filter((action) => action.id !== normalizedActionId)
    const fallbackActionId = remainingActions[0]?.id || ''
    demoState.actionsConfig = cloneActionsConfig({
      ...demoState.actionsConfig,
      actions: remainingActions,
      defaultAction: demoState.actionsConfig.defaultAction === normalizedActionId
        ? fallbackActionId
        : demoState.actionsConfig.defaultAction,
      clickAction: demoState.actionsConfig.clickAction === normalizedActionId
        ? fallbackActionId
        : demoState.actionsConfig.clickAction,
      triggerRules: demoState.actionsConfig.triggerRules.filter((rule) => rule.actionId !== normalizedActionId),
      triggerProposalInbox: demoState.actionsConfig.triggerProposalInbox.filter((proposal) => proposal.actionId !== normalizedActionId),
      triggerRuntimeDiagnostics: {
        ...demoState.actionsConfig.triggerRuntimeDiagnostics,
        currentState: {
          ...demoState.actionsConfig.triggerRuntimeDiagnostics.currentState,
          actionId: demoState.actionsConfig.triggerRuntimeDiagnostics.currentState.actionId === normalizedActionId
            ? ''
            : demoState.actionsConfig.triggerRuntimeDiagnostics.currentState.actionId
        }
      }
    })
    writeDemoState()
    return { animations: cloneActionsConfig(demoState.actionsConfig) }
  },
  listPetPacks: async () => clonePetPacks(demoState.petPacks),
  inspectPetPackDirectory: async () => {
    demoPendingPetPackSelection = createDemoPetPackInspectionResult()
    return cloneDemoPetPackInspectionResult(demoPendingPetPackSelection)
  },
  clearPetPackSelection: async (selectionId) => {
    if (!selectionId || demoPendingPetPackSelection?.selectionId === selectionId) {
      demoPendingPetPackSelection = null
    }
    return { ok: true }
  },
  importPetPack: async (selectionId) => {
    if (!selectionId || demoPendingPetPackSelection?.selectionId !== selectionId) {
      throw new Error('Selected pet pack is no longer available')
    }
    const pack = createDemoPetPackInspectionPack()
    demoState.petPacks = normalizeDemoPetPacks({
      ...demoState.petPacks,
      packs: [
        pack,
        ...demoState.petPacks.packs.filter((candidate) => candidate.id !== pack.id)
      ]
    })
    demoPendingPetPackSelection = null
    writeDemoState()
    return {
      pack: clonePetPacks({ activePackId: demoState.petPacks.activePackId, packs: [pack] }).packs[0],
      activePackId: demoState.petPacks.activePackId,
      petPacks: clonePetPacks(demoState.petPacks)
    }
  },
  exportPetPack: async (packId) => {
    const pack = demoState.petPacks.packs.find((candidate) => candidate.id === packId)
    if (!pack) throw new Error(`Pet pack not found: ${packId}`)
    return {
      canceled: false,
      packId,
      fileName: `${packId}.openpet-pet.zip`,
      outputPath: `/demo/exports/${packId}.openpet-pet.zip`,
      sha256: pack.packageHash || demoCatalogHash,
      byteSize: 16384 + Math.max(0, Number(pack.actionCount || 0)) * 1024
    }
  },
  setActivePetPack: async (packId) => {
    const existingPack = demoState.petPacks.packs.find((pack) => pack.id === packId)
    if (!existingPack) throw new Error(`Pet pack not found: ${packId}`)
    demoState.petPacks = normalizeDemoPetPacks({
      ...demoState.petPacks,
      activePackId: packId
    })
    syncActiveDemoConversationState()
    writeDemoState()
    const activePack = getActiveDemoPetPack()
    const result = {
      pack: activePack,
      activePackId: demoState.petPacks.activePackId,
      petPacks: clonePetPacks(demoState.petPacks),
      animations: cloneActionsConfig(demoState.actionsConfig)
    }
    emitDemoActivePetPackChanged(createDemoActivePetPackChangedEvent({
      activePackId: result.activePackId,
      pack: activePack || null
    }))
    return result
  },
  removePetPack: async (packId) => {
    const existingPack = demoState.petPacks.packs.find((pack) => pack.id === packId)
    if (!existingPack) throw new Error(`Pet pack not found: ${packId}`)
    const removedWasActive = demoState.petPacks.activePackId === packId
    if (removedWasActive) throw new Error('Cannot remove the active pet pack')
    const remainingPacks = demoState.petPacks.packs.filter((pack) => pack.id !== packId)
    demoState.petPacks = normalizeDemoPetPacks({
      ...demoState.petPacks,
      activePackId: demoState.petPacks.activePackId,
      packs: remainingPacks
    })
    writeDemoState()
    return {
      pack: { ...existingPack },
      activePackId: demoState.petPacks.activePackId,
      petPacks: clonePetPacks(demoState.petPacks)
    }
  },
  onActivePetPackChanged: (callback) => {
    if (typeof window === 'undefined') return () => {}
    const handler = (event: Event) => {
      const customEvent = event as CustomEvent<ActivePetPackChangedEvent>
      callback(customEvent.detail)
    }
    window.addEventListener(demoActivePetPackChangedEvent, handler)
    return () => window.removeEventListener(demoActivePetPackChangedEvent, handler)
  },
  getAiConfig: async () => cloneDemoAiConfig(demoState.aiConfig),
  saveAiConfig: async (config) => {
    const mergedDraft = cloneDemoAiConfig({
      ...demoState.aiConfig,
      ...config,
      ...(config?.vision ? {
        vision: {
          ...demoState.aiConfig.vision,
          ...config.vision
        }
      } : {})
    })
    const ownerPayload = buildProviderConfigSavePayload(
      mergedDraft,
      demoState.aiConfig
    )
    demoState.aiConfig = cloneDemoAiConfig({
      ...demoState.aiConfig,
      ...ownerPayload,
      ...(ownerPayload?.vision ? {
        vision: {
          ...demoState.aiConfig.vision,
          ...ownerPayload.vision
        }
      } : {})
    })
    writeDemoState()
    return cloneDemoAiConfig(demoState.aiConfig)
  },
  saveAiApiKey: async () => {
    demoState.aiConfig = cloneDemoAiConfig({ ...demoState.aiConfig, apiKeyRef: 'ai.default', hasApiKey: true })
    writeDemoState()
    return {
      apiKeyRef: 'ai.default',
      hasApiKey: true,
      updatedAt: new Date().toISOString()
    }
  },
  clearAiApiKey: async () => {
    demoState.aiConfig = cloneDemoAiConfig({
      ...demoState.aiConfig,
      hasApiKey: false
    })
    writeDemoState()
    return {
      apiKeyRef: demoState.aiConfig.apiKeyRef,
      hasApiKey: false
    }
  },
  saveAiVisionApiKey: async (apiKey) => {
    demoState.aiConfig = cloneDemoAiConfig({
      ...demoState.aiConfig,
      vision: {
        ...demoState.aiConfig.vision,
        hasApiKey: Boolean(String(apiKey || '').trim())
      }
    })
    writeDemoState()
    return {
      apiKeyRef: demoState.aiConfig.vision.apiKeyRef,
      hasApiKey: demoState.aiConfig.vision.hasApiKey,
      updatedAt: new Date().toISOString()
    }
  },
  clearAiVisionApiKey: async () => {
    demoState.aiConfig = cloneDemoAiConfig({
      ...demoState.aiConfig,
      vision: {
        ...demoState.aiConfig.vision,
        hasApiKey: false
      }
    })
    writeDemoState()
    return {
      apiKeyRef: demoState.aiConfig.vision.apiKeyRef,
      hasApiKey: false
    }
  },
  testAiConnection: async () => {
    if (!demoState.aiConfig.hasApiKey) {
      return {
        ok: false,
        provider: demoState.aiConfig.provider,
        baseUrl: demoState.aiConfig.baseUrl,
        model: demoState.aiConfig.model,
        hasApiKey: false,
        elapsedMs: 12,
        code: 'missing_api_key',
        message: 'AI API key is not configured',
        modelsProbe: 'failed',
        availableModels: [],
        currentModelDiscovered: false
      }
    }
    if (/models-timeout/i.test(demoState.aiConfig.baseUrl)) {
      return {
        ok: true,
        provider: demoState.aiConfig.provider,
        baseUrl: demoState.aiConfig.baseUrl,
        model: demoState.aiConfig.model,
        hasApiKey: true,
        elapsedMs: 12,
        reply: 'ok',
        code: 'ok',
        message: 'AI provider connection test succeeded',
        modelsProbe: 'timed_out',
        availableModels: [],
        currentModelDiscovered: false
      }
    }
    if (/models-failed/i.test(demoState.aiConfig.baseUrl)) {
      return {
        ok: true,
        provider: demoState.aiConfig.provider,
        baseUrl: demoState.aiConfig.baseUrl,
        model: demoState.aiConfig.model,
        hasApiKey: true,
        elapsedMs: 12,
        reply: 'ok',
        code: 'ok',
        message: 'AI provider connection test succeeded',
        modelsProbe: 'failed',
        availableModels: [],
        currentModelDiscovered: false
      }
    }
    if (/models-unavailable|combo\.example\.test|ai\.example\.test/i.test(demoState.aiConfig.baseUrl)) {
      return {
        ok: true,
        provider: demoState.aiConfig.provider,
        baseUrl: demoState.aiConfig.baseUrl,
        model: demoState.aiConfig.model,
        hasApiKey: true,
        elapsedMs: 12,
        reply: 'ok',
        code: 'ok',
        message: 'AI provider connection test succeeded',
        modelsProbe: 'unavailable',
        availableModels: [],
        currentModelDiscovered: false
      }
    }
    const availableModels = /healthy-models/i.test(demoState.aiConfig.baseUrl)
      ? ['gpt-4o-mini', 'deepseek-chat', 'openpet-chat-test']
      : ['gpt-4o-mini']
    persistDemoAiModelCatalog(availableModels)
    return {
      ok: true,
      provider: demoState.aiConfig.provider,
      baseUrl: demoState.aiConfig.baseUrl,
      model: demoState.aiConfig.model,
      hasApiKey: true,
      elapsedMs: 12,
      reply: 'ok',
      code: 'ok',
      message: 'AI provider connection test succeeded',
      modelsProbe: 'ok',
      availableModels,
      currentModelDiscovered: availableModels.includes(demoState.aiConfig.model)
    }
  },
  discoverAiModels: async () => {
    if (!demoState.aiConfig.hasApiKey) {
      return {
        ok: false,
        provider: demoState.aiConfig.provider,
        baseUrl: demoState.aiConfig.baseUrl,
        model: demoState.aiConfig.model,
        hasApiKey: false,
        models: [],
        code: 'missing_api_key',
        message: 'AI API key is not configured'
      }
    }
    if (/models-timeout/i.test(demoState.aiConfig.baseUrl)) {
      return {
        ok: false,
        provider: demoState.aiConfig.provider,
        baseUrl: demoState.aiConfig.baseUrl,
        model: demoState.aiConfig.model,
        hasApiKey: true,
        models: [],
        code: 'timeout',
        message: 'AI provider request timed out'
      }
    }
    if (/models-unavailable/i.test(demoState.aiConfig.baseUrl)) {
      return {
        ok: true,
        provider: demoState.aiConfig.provider,
        baseUrl: demoState.aiConfig.baseUrl,
        model: demoState.aiConfig.model,
        hasApiKey: true,
        models: [],
        code: 'provider_reachable_models_unavailable',
        message: 'AI provider is reachable, but the optional /models probe is unavailable'
      }
    }
    const models = /127\.0\.0\.1:11434|ollama|qwen/i.test(demoState.aiConfig.baseUrl)
      ? ['llama3.1:8b-instruct', 'qwen2.5:7b-instruct']
      : ['gpt-4.1-mini', 'gpt-4o-mini']
    persistDemoAiModelCatalog(models)
    return {
      ok: true,
      provider: demoState.aiConfig.provider,
      baseUrl: demoState.aiConfig.baseUrl,
      model: demoState.aiConfig.model,
      hasApiKey: true,
      models,
      code: 'ok',
      message: 'AI provider model discovery succeeded'
    }
  },
  discoverAiVisionModels: async () => {
    const visionConfig = demoState.aiConfig.vision
    if (!visionConfig.hasApiKey) {
      return {
        ok: false,
        provider: visionConfig.provider,
        baseUrl: visionConfig.baseUrl,
        model: visionConfig.model,
        hasApiKey: false,
        models: [],
        code: 'missing_api_key',
        message: 'Vision API key is not configured'
      }
    }
    if (/models-timeout/i.test(visionConfig.baseUrl)) {
      return {
        ok: false,
        provider: visionConfig.provider,
        baseUrl: visionConfig.baseUrl,
        model: visionConfig.model,
        hasApiKey: true,
        models: [],
        code: 'timeout',
        message: 'Vision provider request timed out'
      }
    }
    if (/models-unavailable/i.test(visionConfig.baseUrl)) {
      return {
        ok: true,
        provider: visionConfig.provider,
        baseUrl: visionConfig.baseUrl,
        model: visionConfig.model,
        hasApiKey: true,
        models: [],
        code: 'provider_reachable_models_unavailable',
        message: 'Vision provider is reachable, but the optional /models probe is unavailable'
      }
    }
    const models = /healthy-models|vision/i.test(visionConfig.baseUrl)
      ? ['gpt-4.1-mini', 'gpt-4o', 'qwen2.5-vl-7b-instruct']
      : ['gpt-4.1-mini']
    persistDemoVisionModelCatalog(models)
    return {
      ok: true,
      provider: visionConfig.provider,
      baseUrl: visionConfig.baseUrl,
      model: visionConfig.model,
      hasApiKey: true,
      models,
      code: 'ok',
      message: 'Vision provider model discovery succeeded'
    }
  },
  getAiPersonaProfile: async () => createDemoPersonaProfile(demoState.petPacks, demoState.aiConfig, demoState.aiPersonaOverrides),
  generateAiPersonaDraft: async ({ instruction } = {}) =>
    buildDemoPersonaDraft(demoState.petPacks, demoState.aiConfig, demoState.aiPersonaOverrides, instruction),
  saveAiPersonaOverride: async (override) => {
    const activePackId = demoState.petPacks.activePackId
    demoState.aiPersonaOverrides = cloneDemoPersonaOverrides({
      ...demoState.aiPersonaOverrides,
      [activePackId]: { ...(override || {}) }
    })
    writeDemoState()
    return createDemoPersonaProfile(demoState.petPacks, demoState.aiConfig, demoState.aiPersonaOverrides)
  },
  getAiMemoryProfile: async () => createDemoMemoryProfile(demoState.petPacks, demoState.aiMemories, demoState.aiMemoryJobs),
  deleteAiMemory: async (memoryId) => {
    demoState.aiMemories = demoState.aiMemories.map((memory) => (
      memory.id === memoryId
        ? createDemoMemory({ ...memory, status: 'deleted', updatedAt: new Date().toISOString() })
        : memory
    ))
    writeDemoState()
    return createDemoMemoryProfile(demoState.petPacks, demoState.aiMemories, demoState.aiMemoryJobs)
  },
  clearAiPetPackMemories: async () => {
    const activePackId = demoState.petPacks.activePackId
    demoState.aiMemories = demoState.aiMemories.map((memory) => (
      memory.scope === 'petPack' && memory.petPackId === activePackId
        ? createDemoMemory({ ...memory, status: 'deleted', updatedAt: new Date().toISOString() })
        : memory
    ))
    writeDemoState()
    return createDemoMemoryProfile(demoState.petPacks, demoState.aiMemories, demoState.aiMemoryJobs)
  },
  getImageGenerationConfig: async () => cloneImageGenerationConfig(demoState.imageGenerationConfig),
  saveImageGenerationConfig: async (config) => {
    const ownerPayload = buildImageGenerationConfigSavePayload(
      cloneImageGenerationConfig({ ...demoState.imageGenerationConfig, ...config }),
      demoState.imageGenerationConfig
    )
    demoState.imageGenerationConfig = cloneImageGenerationConfig({
      ...demoState.imageGenerationConfig,
      ...ownerPayload
    })
    writeDemoState()
    return cloneImageGenerationConfig(demoState.imageGenerationConfig)
  },
  saveImageGenerationApiKey: async (apiKey) => {
    const preview = apiKey ? `••••${apiKey.slice(-4)}` : ''
    demoState.imageGenerationConfig = cloneImageGenerationConfig({
      ...demoState.imageGenerationConfig,
      hasApiKey: Boolean(apiKey),
      apiKeyPreview: preview
    })
    writeDemoState()
    return {
      apiKeyRef: demoState.imageGenerationConfig.apiKeyRef,
      hasApiKey: Boolean(apiKey),
      apiKeyPreview: preview
    }
  },
  clearImageGenerationApiKey: async () => {
    demoState.imageGenerationConfig = cloneImageGenerationConfig({
      ...demoState.imageGenerationConfig,
      hasApiKey: false,
      apiKeyPreview: ''
    })
    writeDemoState()
    return {
      apiKeyRef: demoState.imageGenerationConfig.apiKeyRef,
      hasApiKey: false,
      apiKeyPreview: ''
    }
  },
  checkImageGenerationHealth: async () => {
    if (!demoState.imageGenerationConfig.hasApiKey) {
      return {
        ok: false,
        provider: demoState.imageGenerationConfig.provider,
        code: 'missing_api_key',
        message: 'Image generation API key is missing',
        modelsProbe: 'failed',
        availableModels: [],
        currentModelDiscovered: false
      }
    }
    if (
      /models-unavailable|image\.example\.test/i.test(demoState.imageGenerationConfig.baseUrl)
    ) {
      return {
        ok: true,
        provider: demoState.imageGenerationConfig.provider,
        code: 'provider_reachable_models_unavailable',
        message: 'Image Provider is reachable, but the optional /models probe is unavailable',
        modelsProbe: 'unavailable',
        availableModels: [],
        currentModelDiscovered: false
      }
    }
    const availableModels = /healthy-models/i.test(demoState.imageGenerationConfig.baseUrl)
      ? ['gpt-image-2', 'openpet-image-test', 'flux-dev-transparent']
      : ['gpt-image-2']
    persistDemoImageModelCatalog(availableModels)
    return {
      ok: true,
      provider: demoState.imageGenerationConfig.provider,
      code: 'provider_healthy',
      message: 'ok',
      modelsProbe: 'ok',
      availableModels,
      currentModelDiscovered: availableModels.includes(demoState.imageGenerationConfig.model),
      usage: /healthy-models/i.test(demoState.imageGenerationConfig.baseUrl)
        ? { estimatedCostUsd: 0 }
        : undefined
    }
  },
  discoverImageGenerationModels: async () => {
    if (!demoState.imageGenerationConfig.hasApiKey) {
      return {
        ok: false,
        provider: demoState.imageGenerationConfig.provider,
        baseUrl: demoState.imageGenerationConfig.baseUrl,
        model: demoState.imageGenerationConfig.model,
        hasApiKey: false,
        models: [],
        code: 'missing_api_key',
        message: 'Image generation API key is missing'
      }
    }
    if (/models-timeout/i.test(demoState.imageGenerationConfig.baseUrl)) {
      return {
        ok: false,
        provider: demoState.imageGenerationConfig.provider,
        baseUrl: demoState.imageGenerationConfig.baseUrl,
        model: demoState.imageGenerationConfig.model,
        hasApiKey: true,
        models: [],
        code: 'model_discovery_timeout',
        message: 'Image Provider model discovery timed out after 25000ms'
      }
    }
    if (
      /models-unavailable|image\.example\.test/i.test(demoState.imageGenerationConfig.baseUrl)
    ) {
      return {
        ok: true,
        provider: demoState.imageGenerationConfig.provider,
        baseUrl: demoState.imageGenerationConfig.baseUrl,
        model: demoState.imageGenerationConfig.model,
        hasApiKey: true,
        models: [],
        code: 'provider_reachable_models_unavailable',
        message: 'Image Provider is reachable, but the optional /models probe is unavailable'
      }
    }
    const models = /127\.0\.0\.1|localhost|local/i.test(demoState.imageGenerationConfig.baseUrl)
      ? ['flux-schnell', 'gpt-image-2']
      : ['gpt-image-2']
    persistDemoImageModelCatalog(models)
    return {
      ok: true,
      provider: demoState.imageGenerationConfig.provider,
      baseUrl: demoState.imageGenerationConfig.baseUrl,
      model: demoState.imageGenerationConfig.model,
      hasApiKey: true,
      models,
      code: 'ok',
      message: 'Image Provider model discovery succeeded'
    }
  },
  getVideoGenerationConfig: async () => cloneVideoGenerationConfig(demoState.videoGenerationConfig),
  saveVideoGenerationConfig: async (config) => {
    demoState.videoGenerationConfig = cloneVideoGenerationConfig({ ...demoState.videoGenerationConfig, ...config })
    writeDemoState()
    return cloneVideoGenerationConfig(demoState.videoGenerationConfig)
  },
  saveVideoGenerationApiKey: async (apiKey) => {
    const preview = apiKey ? `••••${apiKey.slice(-4)}` : ''
    demoState.videoGenerationConfig = cloneVideoGenerationConfig({ ...demoState.videoGenerationConfig, hasApiKey: Boolean(apiKey), apiKeyPreview: preview })
    writeDemoState()
    return { apiKeyRef: demoState.videoGenerationConfig.apiKeyRef, hasApiKey: Boolean(apiKey), apiKeyPreview: preview }
  },
  clearVideoGenerationApiKey: async () => {
    demoState.videoGenerationConfig = cloneVideoGenerationConfig({ ...demoState.videoGenerationConfig, hasApiKey: false, apiKeyPreview: '' })
    writeDemoState()
    return { apiKeyRef: demoState.videoGenerationConfig.apiKeyRef, hasApiKey: false, apiKeyPreview: '' }
  },
  discoverVideoGenerationModels: async () => {
    if (!demoState.videoGenerationConfig.hasApiKey) return { ok: false, provider: demoState.videoGenerationConfig.provider, baseUrl: demoState.videoGenerationConfig.baseUrl, model: demoState.videoGenerationConfig.model, hasApiKey: false, models: [], code: 'missing_api_key', message: 'Video generation API key is missing' }
    const models = ['grok-imagine-video-1.5', 'grok-imagine-video', 'muse-video']
    persistDemoVideoModelCatalog(models)
    return { ok: true, provider: demoState.videoGenerationConfig.provider, baseUrl: demoState.videoGenerationConfig.baseUrl, model: demoState.videoGenerationConfig.model, hasApiKey: true, models, code: 'ok', message: 'ok' }
  },
  getAiConversation: async (conversationId) => {
    const { conversationId: resolvedConversationId } = resolveDemoConversationContext(demoState.petPacks, { conversationId })
    return getDemoConversationMessages(demoState.petChatConversations, resolvedConversationId)
  },
  listAiConversations: async ({ entrypoint = 'control-center', petPackId = '' } = {}) => {
    const normalizedPetPackId = String(petPackId || '').trim()
    const conversations = Object.entries(demoState.petChatConversations)
      .map(([conversationId, messages]) => {
        const context = resolveDemoConversationContext(demoState.petPacks, { conversationId })
        return {
          conversationId,
          entrypoint,
          petPackId: context.petPackId,
          messageCount: messages.length,
          updatedAt: ''
        }
      })
      .filter((conversation) => !normalizedPetPackId || conversation.petPackId === normalizedPetPackId)
    return { conversations }
  },
  getAiConversationView: async (conversationId) => ({
    conversationId,
    messages: await demoApi.getAiConversation(conversationId)
  }),
  deleteAiConversation: async (conversationId) => {
    const normalizedConversationId = String(conversationId || '').trim()
    if (!normalizedConversationId || !demoState.petChatConversations[normalizedConversationId]) {
      throw new Error('Conversation not found')
    }
    delete demoState.petChatConversations[normalizedConversationId]
    delete demoState.petChatConversationBubbles[normalizedConversationId]
    syncActiveDemoConversationState()
    writeDemoState()
    return { deleted: true, conversationId: normalizedConversationId }
  },
  chat: sendDemoPetChatMessage,
  getPetChatState: async () => {
    syncDemoStateFromStorage()
    return createDemoPetChatState(demoState)
  },
  openPetBubbleChat: async () => {
    demoState.petBubbleChatState = {
      visible: true,
      hasWindow: true,
      pinned: Boolean(demoState.petBubbleChatState?.pinned),
      placement: typeof demoState.petBubbleChatState?.placement === 'string' && demoState.petBubbleChatState.placement
        ? demoState.petBubbleChatState.placement
        : 'above'
    }
    writeDemoState()
    return { ...demoState.petBubbleChatState }
  },
  exportAiTalkTraceDiagnostics: async (filters?: AiTalkTraceDiagnosticsFilters) =>
    buildDemoAiTalkTraceDiagnosticsExport(demoState, filters),
  openPetChatWindow: async () => {
    demoState.petChatWindowState = {
      visible: true,
      hasWindow: true,
      alwaysOnTop: demoState.petChatWindowState?.alwaysOnTop ?? true,
      hasUserBounds: Boolean(demoState.petChatWindowState?.hasUserBounds),
      bounds: demoState.petChatWindowState?.bounds || null
    }
    writeDemoState()
    return createDemoPetChatState(demoState)
  },
  sendPetChatMessage: sendDemoPetChatMessage,
  getAiBehavior: async () => cloneAiConfig(demoState.aiConfig).behavior,
  saveAiBehavior: async (config) => {
    demoState.aiConfig = cloneAiConfig({ ...demoState.aiConfig, behavior: { ...demoState.aiConfig.behavior, ...config } })
    writeDemoState()
    return demoState.aiConfig.behavior
  },
  getAiTalkTraceSummary: async ({ conversationId } = {}) => createDemoAiTalkTraceSummary(demoState, { conversationId }),
  exportAiTalkTrace: async ({ conversationId } = {}) => buildDemoAiTalkTraceExport(demoState, { conversationId }),
  getHatchPetAgentConfig: async () => cloneDemoHatchPetAgentConfig(
    demoState.hatchPetAgentConfig,
    demoState.hatchPetAgentHasDedicatedApiKey,
    demoState.aiConfig
  ),
  saveHatchPetAgentConfig: async (config) => {
    demoState.hatchPetAgentConfig = cloneDemoHatchPetAgentConfig({
      ...demoState.hatchPetAgentConfig,
      ...config,
      budgets: {
        ...demoState.hatchPetAgentConfig.budgets,
        ...(config.budgets || {})
      }
    }, demoState.hatchPetAgentHasDedicatedApiKey, demoState.aiConfig)
    writeDemoState()
    return cloneDemoHatchPetAgentConfig(
      demoState.hatchPetAgentConfig,
      demoState.hatchPetAgentHasDedicatedApiKey,
      demoState.aiConfig
    )
  },
  saveHatchPetAgentApiKey: async (apiKey) => {
    if (!String(apiKey || '').trim()) throw new Error('Hatch-pet API Key 不能为空')
    demoState.hatchPetAgentHasDedicatedApiKey = true
    demoState.hatchPetAgentConfig = cloneDemoHatchPetAgentConfig(
      demoState.hatchPetAgentConfig,
      true,
      demoState.aiConfig
    )
    writeDemoState()
    return {
      apiKeyRef: 'ai.hatch-pet',
      hasApiKey: true,
      updatedAt: '2026-07-15T00:00:00.000Z'
    }
  },
  clearHatchPetAgentApiKey: async () => {
    demoState.hatchPetAgentHasDedicatedApiKey = false
    demoState.hatchPetAgentConfig = cloneDemoHatchPetAgentConfig(
      demoState.hatchPetAgentConfig,
      false,
      demoState.aiConfig
    )
    writeDemoState()
    return {
      apiKeyRef: 'ai.hatch-pet',
      hasApiKey: false,
      updatedAt: '2026-07-15T00:00:00.000Z'
    }
  },
  checkHatchPetAgentCapability: async () => checkDemoHatchPetAgentCapability(
    demoState.hatchPetAgentConfig,
    demoState.hatchPetAgentHasDedicatedApiKey,
    demoState.aiConfig
  ),
  getHatchPetAgentRunStatus: async (runId) => buildDemoHatchPetAgentRunStatus(
    runId,
    demoState.hatchPetAgentConfig,
    demoState.hatchPetAgentHasDedicatedApiKey,
    demoState.aiConfig
  ),
  dryRunAiBehavior: async (payload) => dryRunDemoBehavior(
    demoState.actionsConfig.actions,
    demoState.aiConfig.behavior,
    payload || {}
  ),
  replayAiBehaviorDecision: async (decisionId) => {
    const decision = demoState.aiConfig.behavior.decisions.find((entry) => entry.id === Number(decisionId))
    if (!decision) throw new Error('Behavior decision not found')
    return {
      replayOf: decision.id,
      ...dryRunDemoBehavior(
        demoState.actionsConfig.actions,
        demoState.aiConfig.behavior,
        {
          reply: decision.replay?.reply || '',
          behaviorIntent: decision.replay?.behaviorIntent || null
        }
      )
    }
  },
  exportAiBehaviorDiagnostics: async () => JSON.stringify({
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    decisions: cloneAiConfig(demoState.aiConfig).behavior.decisions.map(({ replay: _replay, ...decision }) => ({
      ...decision,
      replayRedacted: true
    }))
  }, null, 2),
  clearAiBehaviorDecisions: async () => {
    demoState.aiConfig = cloneAiConfig({
      ...demoState.aiConfig,
      behavior: {
        ...demoState.aiConfig.behavior,
        decisions: []
      }
    })
    writeDemoState()
    return []
  },
  getPlugins: async () => cloneDemoPlugins(),
  setPluginEnabled: async (pluginId, enabled) => {
    if (enabled) assertDemoPluginAllowed(pluginId)
    demoState.plugins = demoState.plugins.map((plugin) => (
      plugin.id === pluginId
        ? {
            ...plugin,
            enabled,
            entries: enabled ? plugin.entries : cleanupDemoPluginRuntimeEntries(plugin.entries)
          }
        : plugin
    ))
    appendDemoPluginLog(pluginId, enabled ? 'Plugin enabled' : 'Plugin disabled')
    writeDemoState()
    const plugin = getDemoPluginById(pluginId)
    if (!plugin) throw new Error(`Plugin not found: ${pluginId}`)
    return plugin
  },
  setPluginNativeExecutionApproved: async (pluginId, approved) => {
    if (approved) assertDemoPluginAllowed(pluginId)
    demoState.plugins = demoState.plugins.map((plugin) => (
      plugin.id === pluginId
        ? {
            ...plugin,
            nativeExecutionApproved: approved,
            entries: approved ? plugin.entries : cleanupDemoPluginRuntimeEntries(plugin.entries)
          }
        : plugin
    ))
    appendDemoPluginLog(pluginId, approved ? 'Plugin native execution approved' : 'Plugin native execution revoked')
    writeDemoState()
    const plugin = getDemoPluginById(pluginId)
    if (!plugin) throw new Error(`Plugin not found: ${pluginId}`)
    return plugin
  },
  savePluginConfig: async (pluginId, config) => {
    const plugin = requireDemoPlugin(pluginId)
    const normalizedConfig = normalizeDemoPluginConfig(plugin, config || {})
    demoState.plugins = demoState.plugins.map((candidate) => (
      candidate.id === pluginId
        ? {
            ...candidate,
            config: normalizedConfig
          }
        : candidate
    ))
    appendDemoPluginLog(pluginId, 'Plugin config saved')
    writeDemoState()
    const updatedPlugin = getDemoPluginById(pluginId)
    if (!updatedPlugin) throw new Error(`Plugin not found: ${pluginId}`)
    return updatedPlugin
  },
  getImGatewaySecretState: async () => ({
    hasTelegramBotToken: Boolean(demoState.secrets?.imGatewayTelegramBotToken),
    hasQqOfficialAppId: Boolean(demoState.secrets?.imGatewayQqOfficialAppId),
    hasQqOfficialClientSecret: Boolean(demoState.secrets?.imGatewayQqOfficialClientSecret),
    hasQqOfficialCredentials: Boolean(demoState.secrets?.imGatewayQqOfficialAppId && demoState.secrets?.imGatewayQqOfficialClientSecret),
    hasWecomCredentials: Boolean(demoState.secrets?.imGatewayWecomCredentials)
  }),
  saveImGatewayTelegramBotToken: async (token) => {
    const normalized = String(token || '').trim()
    if (!normalized) throw new Error('Telegram bot token is required')
    demoState.secrets = {
      ...(demoState.secrets || {}),
      imGatewayTelegramBotToken: true
    }
    appendDemoPluginLog('openpet.im-gateway', 'IM Gateway Telegram token saved')
    writeDemoState()
    return demoControlCenterAPI.getImGatewaySecretState()
  },
  clearImGatewayTelegramBotToken: async () => {
    demoState.secrets = {
      ...(demoState.secrets || {}),
      imGatewayTelegramBotToken: false
    }
    appendDemoPluginLog('openpet.im-gateway', 'IM Gateway Telegram token cleared')
    writeDemoState()
    return demoControlCenterAPI.getImGatewaySecretState()
  },
  saveImGatewayQqOfficialCredentials: async ({ appId, clientSecret }) => {
    if (!String(appId || '').trim() || !String(clientSecret || '').trim()) throw new Error('QQ appId and clientSecret are required')
    demoState.secrets = { ...(demoState.secrets || {}), imGatewayQqOfficialAppId: true, imGatewayQqOfficialClientSecret: true }
    appendDemoPluginLog('openpet.im-gateway', 'IM Gateway QQ official credentials saved')
    writeDemoState()
    return demoControlCenterAPI.getImGatewaySecretState()
  },
  clearImGatewayQqOfficialCredentials: async () => {
    demoState.secrets = { ...(demoState.secrets || {}), imGatewayQqOfficialAppId: false, imGatewayQqOfficialClientSecret: false }
    appendDemoPluginLog('openpet.im-gateway', 'IM Gateway QQ official credentials cleared')
    writeDemoState()
    return demoControlCenterAPI.getImGatewaySecretState()
  },
  saveImGatewayWecomCredentials: async (credentials) => {
    if (!credentials?.corpSecret || !credentials?.token || !credentials?.encodingAesKey) throw new Error('WeCom credentials are required')
    demoState.secrets = { ...(demoState.secrets || {}), imGatewayWecomCredentials: true }
    appendDemoPluginLog('openpet.im-gateway', 'IM Gateway WeCom credentials saved')
    writeDemoState()
    return demoControlCenterAPI.getImGatewaySecretState()
  },
  clearImGatewayWecomCredentials: async () => {
    demoState.secrets = { ...(demoState.secrets || {}), imGatewayWecomCredentials: false }
    appendDemoPluginLog('openpet.im-gateway', 'IM Gateway WeCom credentials cleared')
    writeDemoState()
    return demoControlCenterAPI.getImGatewaySecretState()
  },
  getCreatorState: async () => createDemoCreatorState(),
  pickCreatorReferenceImage: async (): Promise<CreatorReferencePickerResult> => approveDemoCreatorReference(demoState.creatorReferencePickerPath || defaultDemoCreatorReferencePickerPath),
  bindCreatorReference: async ({ targetType, targetId, referenceToken }) => bindDemoCreatorReference({ targetType, targetId, referenceToken }),
  generateCreatorNewCharacter: async (
    payload: CreatorGenerateNewCharacterRequest & {
      creationMode?: 'live2d-rig' | 'skeleton-spine' | 'video-sprite' | 'image-sprite'
      decomposeBackend?: 'hybrid-quality' | 'see-through-http' | 'api-multiscale' | 'psd-import' | 'fixture'
    }
  ): Promise<CreatorWorkflowResult> => {
    const creationMode = payload.creationMode || 'video-sprite'
    const decomposeBackend = payload.decomposeBackend || 'hybrid-quality'
    const isRigMode = creationMode === 'live2d-rig' || creationMode === 'skeleton-spine'
    const isOfflineRigBackend = isRigMode && ['fixture', 'psd-import', 'see-through-http'].includes(decomposeBackend)
    const isFixtureRigBackend = isRigMode && decomposeBackend === 'fixture'
    const normalizedReferenceToken = String(payload.referenceImageToken || '').trim()
    const pendingSourcePath = normalizedReferenceToken
      ? (demoCreatorReferenceSelections.get(normalizedReferenceToken) || '')
      : (isFixtureRigBackend ? defaultDemoCreatorReferencePickerPath : '')
    if (!pendingSourcePath) throw new Error('Demo creator reference token is invalid or already used')
    const targetId = `demo-pack:${String(payload.characterName || 'new-character').trim() || 'new-character'}`
    const reference = createDemoCreatorReferenceFromSourcePath({
      targetType: 'pet-pack',
      targetId,
      sourcePath: pendingSourcePath,
      previous: demoCreatorReferences.get(getDemoCreatorReferenceKey('pet-pack', targetId)) || null
    })
    if (isUnsupportedDemoDefaultPathReference(pendingSourcePath) || isUnsupportedDemoDefaultPathReference(reference.fileName)) {
      return createUnsupportedDemoCreatorWorkflowResult({ reference })
    }
    const hatchPetAgent = createDemoHatchPetReadiness(
      demoState.hatchPetAgentConfig,
      demoState.hatchPetAgentHasDedicatedApiKey,
      demoState.aiConfig
    )
    if (!isOfflineRigBackend && !hatchPetAgent.ok) {
      return {
        ok: true,
        state: 'hatch-pet-not-ready',
        code: hatchPetAgent.code,
        message: `${hatchPetAgent.message}；请到 AI -> Hatch Pet Agent 完成配置`,
        run: null,
        hatchPetAgent
      }
    }
    if (normalizedReferenceToken) {
      const sourcePath = consumeDemoCreatorReferenceSourcePath(payload.referenceImageToken)
      if (sourcePath !== pendingSourcePath) throw new Error('Demo creator reference changed before generation')
    }
    demoCreatorReferences.set(getDemoCreatorReferenceKey('pet-pack', targetId), reference)
    const run = completeDemoCreatorRun({
      state: isRigMode ? 'review-required' : 'completed',
      mode: 'new-character',
      runId: `demo-new-character-${Date.now()}`,
      commandId: 'generate-new-character',
      message: `Imported demo character ${payload.characterName}`,
      importedPackId: targetId,
      activatedPackId: targetId
    })
    const rigProgress = isRigMode
      ? {
          phase: 'ready_for_review',
          phaseLabel: 'Rig QA 审查就绪',
          summary: `已完成 ${creationMode}（${decomposeBackend}）分层与自动绑定`,
          stages: [],
          actions: [],
          runStatus: 'ready_for_review',
          currentStep: 'rig_qa',
          failureReason: '',
          rigQa: createDemoRigQaReport(creationMode, decomposeBackend)
        }
      : undefined
    return {
      ok: true,
      state: isRigMode ? 'review-required' : 'completed',
      code: isRigMode ? 'rig_qa_review_required' : 'completed',
      message: isRigMode
        ? `Generated demo ${creationMode} rig for ${payload.characterName}`
        : `Imported demo character ${payload.characterName}`,
      run: {
        ...run,
        ...(isRigMode ? { mode: 'full-pet' } : {})
      },
      reference,
      activePet: getDemoActivePetSummary(),
      clickActionChange: null,
      basicActions: createDemoNewCharacterBasicActions(),
      diagnostics: createDemoCreatorDiagnostics(
        createDemoHatchPetAgentDiagnostics(
          demoState.hatchPetAgentConfig,
          demoState.hatchPetAgentHasDedicatedApiKey,
          demoState.aiConfig,
          run.runId,
          'generate-identity'
        ),
        rigProgress
      ) as CreatorWorkflowResult['diagnostics']
    }
  },
  generateCreatorExistingAction: async (payload: CreatorGenerateExistingActionRequest): Promise<CreatorWorkflowResult> => {
    const editableTarget = getDemoEditableCreatorTarget()
    const referenceKey = getDemoCreatorReferenceKey(editableTarget.targetType, editableTarget.targetId)
    const reference = payload.referenceImageToken
      ? (() => {
          const sourcePath = consumeDemoCreatorReferenceSourcePath(payload.referenceImageToken)
          const nextReference = createDemoCreatorReferenceFromSourcePath({
            targetType: editableTarget.targetType,
            targetId: editableTarget.targetId,
            sourcePath,
            previous: demoCreatorReferences.get(referenceKey) || null
          })
          if (isUnsupportedDemoDefaultPathReference(sourcePath) || isUnsupportedDemoDefaultPathReference(nextReference.fileName)) {
            return nextReference
          }
          demoCreatorReferences.set(referenceKey, nextReference)
          return nextReference
        })()
      : demoCreatorReferences.get(referenceKey) || null
    if (reference && isUnsupportedDemoDefaultPathReference(reference.fileName)) {
      return createUnsupportedDemoCreatorWorkflowResult({ reference })
    }
    const actionId = String(payload.actionName || 'custom-action').trim() || 'custom-action'
    const previousClickAction = demoState.actionsConfig.clickAction
    demoState.actionsConfig = cloneActionsConfig({
      ...demoState.actionsConfig,
      clickAction: actionId
    })
    writeDemoState()
    const run = completeDemoCreatorRun({
      state: 'completed',
      mode: 'existing-action',
      runId: `demo-existing-action-${Date.now()}`,
      commandId: 'generate-existing-action',
      message: `Imported demo action ${actionId}`,
      importedActionId: actionId
    })
    return {
      ok: true,
      state: 'completed',
      code: 'completed',
      message: `Imported demo action ${actionId}`,
      run,
      reference,
      importedAction: {
        actionId,
        label: actionId
      },
      clickAction: actionId,
      clickActionChange: {
        previousActionId: previousClickAction,
        currentActionId: actionId,
        importedActionId: actionId,
        canRestore: Boolean(previousClickAction && previousClickAction !== actionId)
      },
      basicActions: null,
      diagnostics: createDemoCreatorDiagnostics(
        createDemoHatchPetAgentDiagnostics(
          demoState.hatchPetAgentConfig,
          demoState.hatchPetAgentHasDedicatedApiKey,
          demoState.aiConfig,
          run.runId,
          'generate-action'
        )
      )
    }
  },
  retryCreatorAction: async (payload: CreatorRetryActionRequest): Promise<CreatorWorkflowResult> => {
    const run = completeDemoCreatorRun({
      state: 'review-required',
      mode: 'full-pet',
      runId: payload.runId,
      commandId: 'retry-action',
      message: `Repaired demo action ${payload.actionId}`
    })
    return {
      ok: true,
      state: 'review-required',
      code: 'action_repair_review_required',
      message: `动作 ${payload.actionId} 已重新生成，请复查`,
      run,
      basicActions: null,
      diagnostics: createDemoCreatorDiagnostics(
        createDemoHatchPetAgentDiagnostics(
          demoState.hatchPetAgentConfig,
          demoState.hatchPetAgentHasDedicatedApiKey,
          demoState.aiConfig,
          run.runId,
          'retry-action'
        )
      )
    }
  },
  retryCreatorIdentity: async (payload: CreatorRetryIdentityRequest): Promise<CreatorWorkflowResult> => {
    const run = completeDemoCreatorRun({
      state: 'review-required',
      mode: 'full-pet',
      runId: payload.runId,
      commandId: 'retry-identity',
      message: 'Regenerated demo canonical identity'
    })
    return {
      ok: true,
      state: 'review-required',
      code: 'identity_repair_review_required',
      message: 'Canonical identity 已重新生成，请复查全部动作',
      run,
      basicActions: null,
      diagnostics: createDemoCreatorDiagnostics(
        createDemoHatchPetAgentDiagnostics(
          demoState.hatchPetAgentConfig,
          demoState.hatchPetAgentHasDedicatedApiKey,
          demoState.aiConfig,
          run.runId,
          'retry-identity'
        )
      )
    }
  },
  acceptCreatorIdentity: async (payload: CreatorAcceptIdentityRequest): Promise<CreatorWorkflowResult> => {
    const run = completeDemoCreatorRun({
      state: 'review-required',
      mode: 'full-pet',
      runId: payload.runId,
      commandId: 'accept-identity',
      message: `Accepted demo identity ${payload.candidateId}`
    })
    return {
      ok: true,
      state: 'review-required',
      code: 'identity_accepted_review_required',
      message: `身份候选 ${payload.candidateId} 已接受，动作候选已生成，请复查`,
      run,
      diagnostics: createDemoCreatorDiagnostics(
        createDemoHatchPetAgentDiagnostics(
          demoState.hatchPetAgentConfig,
          demoState.hatchPetAgentHasDedicatedApiKey,
          demoState.aiConfig,
          run.runId,
          'review'
        )
      )
    }
  },
  acceptCreatorActionCandidate: async (payload: CreatorAcceptActionCandidateRequest): Promise<CreatorWorkflowResult> => {
    const run = completeDemoCreatorRun({
      state: 'review-required',
      mode: 'full-pet',
      runId: payload.runId,
      commandId: 'accept-action-candidate',
      message: `Accepted retained demo action candidate ${payload.actionId}/${payload.candidateId}`
    })
    return {
      ok: true,
      state: 'review-required',
      code: 'action_candidate_accepted_review_required',
      message: `动作候选 ${payload.candidateId} 已采用，未产生新的图片费用`,
      run,
      diagnostics: createDemoCreatorDiagnostics(
        createDemoHatchPetAgentDiagnostics(
          demoState.hatchPetAgentConfig,
          demoState.hatchPetAgentHasDedicatedApiKey,
          demoState.aiConfig,
          run.runId,
          'review'
        )
      )
    }
  },
  exportCreatorRecoveryBundle: async (payload: CreatorExportRecoveryBundleRequest): Promise<CreatorExportRecoveryBundleResult> => ({
    ok: true,
    code: 'recovery_bundle_ready',
    message: 'Demo 资产恢复包已验证',
    runId: payload.runId,
    relativePath: `runs/${payload.runId}/recovery/recovery.json`,
    sha256: 'd'.repeat(64),
    byteSize: 128
  }),
  importCreatorAvailableActions: async (payload: CreatorImportAvailableActionsRequest): Promise<CreatorWorkflowResult> => {
    const runId = String(payload?.runId || demoCreatorLastRun?.runId || 'demo-run').trim()
    return createDemoPartialActionsImportWorkflowResult(
      runId,
      createDemoHatchPetAgentDiagnostics(
        demoState.hatchPetAgentConfig,
        demoState.hatchPetAgentHasDedicatedApiKey,
        demoState.aiConfig,
        runId,
        'import-available-actions'
      )
    )
  },
  getCreatorLastRun: async (): Promise<CreatorLastRunResult> => ({
    ok: true,
    run: demoCreatorLastRun ? cloneCreatorLastRun(demoCreatorLastRun) : null
  }),
  getCreatorAssetPreview: async (payload) => ({
    ok: true,
    code: 'asset_preview_ready',
    message: 'ok',
    relativePath: String(payload?.relativePath || ''),
    previewDataUrl: demoPreviewPngDataUrl
  }),
  runCreatorStudioDefaultFlow: async (prompt) => createDemoCreatorStudioDefaultFlowResult(prompt),
  runPluginCommand: async (pluginId, commandId, payload) => {
    try {
      requireDemoPluginNativeExecutionIfNeeded(pluginId)
      let result: PluginCommandRunResultViewState
      if (pluginId === 'openpet.creator-studio' && commandId === 'draft-task') {
        result = createDemoCreatorStudioDraftTaskResult(payload)
      } else if (pluginId === 'openpet.creator-studio' && commandId === 'answer-question') {
        result = createDemoCreatorStudioAnswerResult(payload)
      } else if (pluginId === 'openpet.creator-studio' && commandId === 'confirm-task') {
        result = createDemoCreatorStudioConfirmResult(payload)
      } else if (pluginId === 'openpet.creator-studio' && commandId === 'run-step') {
        if (payload?.runId === 'run-demo-action-fail') {
          throw new Error('Provider backend timed out')
        }
        result = createDemoCreatorStudioGenerateResult(payload)
      } else if (pluginId === 'openpet.creator-studio' && commandId === 'approve-run') {
        result = createDemoCreatorStudioApproveResult(payload)
      } else if (pluginId === 'openpet.creator-studio' && commandId === 'import-approved-pet') {
        result = createDemoCreatorStudioImportResult(payload)
      } else if (pluginId === 'openpet.creator-studio' && commandId === 'import-approved-action') {
        result = createDemoCreatorStudioActionImportResult(payload)
      } else {
        result = {
          ok: true,
          pluginId,
          commandId,
          exitCode: 0,
          result: {
            ok: true,
            message: 'Demo command completed',
            ...(payload ? { payload } : {}),
            petSay: 'hello'
          }
        } satisfies PluginCommandRunResultViewState
      }
      appendDemoPluginLog(pluginId, 'Command completed', commandId)
      writeDemoState()
      return result
    } catch (error) {
      appendDemoPluginLog(
        pluginId,
        error instanceof Error ? error.message : 'Command failed',
        commandId,
        'error'
      )
      writeDemoState()
      throw error
    }
  },
  runPluginSetup: async (pluginId, setupId) => {
    try {
      assertDemoPluginNativeExecutionAllowed(pluginId)
      const runtime = updateDemoPluginSetupRuntime(pluginId, setupId, {
        status: 'succeeded',
        lastRunAt: new Date().toISOString(),
        exitCode: 0,
        error: ''
      })
      appendDemoPluginLog(pluginId, 'Setup completed', `setup:${setupId}`)
      writeDemoState()
      return { ok: true, pluginId, setupId, runtime }
    } catch (error) {
      appendDemoPluginLog(
        pluginId,
        error instanceof Error ? error.message : 'Setup failed',
        `setup:${setupId}`,
        'error'
      )
      writeDemoState()
      throw error
    }
  },
  openPluginDashboard: async (pluginId, dashboardId, options?: PluginDashboardOpenOptions): Promise<PluginDashboardOpenResult> => {
    try {
      const plugin = assertDemoPluginEnabled(pluginId)
      const dashboard = plugin.entries?.dashboards?.find((candidate) => candidate.id === dashboardId)
      if (!dashboard) throw new Error(`Plugin dashboard not found: ${dashboardId}`)
      const dashboardUrl = new URL(normalizeDemoHttpUrl(
        dashboard.url,
        'Plugin dashboard URL is invalid',
        'Plugin dashboard URL must use HTTP or HTTPS'
      ))
      const query = options?.query && typeof options.query === 'object' && !Array.isArray(options.query)
        ? options.query
        : {}
      for (const [key, value] of Object.entries(query)) {
        const normalizedKey = String(key || '').trim()
        const normalizedValue = String(value || '').trim()
        if (!normalizedKey || !normalizedValue) continue
        dashboardUrl.searchParams.set(normalizedKey, normalizedValue)
      }
      appendDemoPluginLog(pluginId, 'Dashboard opened', `dashboard:${dashboardId}`)
      writeDemoState()
      return { ok: true, pluginId, dashboardId, url: dashboardUrl.toString() }
    } catch (error) {
      appendDemoPluginLog(
        pluginId,
        error instanceof Error ? error.message : 'Dashboard open failed',
        `dashboard:${dashboardId}`,
        'error'
      )
      writeDemoState()
      throw error
    }
  },
  startPluginService: async (pluginId, serviceId) => {
    try {
      assertDemoPluginNativeExecutionAllowed(pluginId)
      const existingStatus = findDemoPluginServiceRuntimeStatus(pluginId, serviceId)
      if (existingStatus === 'running' || existingStatus === 'starting' || existingStatus === 'stopping') {
        throw new Error('Plugin service is already running')
      }
      const runtime = updateDemoPluginServiceRuntime(pluginId, serviceId, {
        status: 'running',
        pid: 4321,
        startedAt: new Date().toISOString()
      })
      appendDemoPluginLog(pluginId, 'Service started', `service:${serviceId}`)
      writeDemoState()
      return { ok: true, pluginId, serviceId, runtime }
    } catch (error) {
      appendDemoPluginLog(
        pluginId,
        error instanceof Error ? error.message : 'Service start failed',
        `service:${serviceId}`,
        'error'
      )
      writeDemoState()
      throw error
    }
  },
  stopPluginService: async (pluginId, serviceId) => {
    requireDemoPluginService(pluginId, serviceId)
    const existingStatus = findDemoPluginServiceRuntimeStatus(pluginId, serviceId)
    if (existingStatus !== 'running') throw new Error('Plugin service is not running')
    const runtime = updateDemoPluginServiceRuntime(pluginId, serviceId, {
      status: 'stopped',
      stoppedAt: new Date().toISOString()
    })
    appendDemoPluginLog(pluginId, 'Service stopped', `service:${serviceId}`)
    writeDemoState()
    return { ok: true, pluginId, serviceId, runtime }
  },
  checkPluginServiceHealth: async (pluginId, serviceId) => {
    try {
      const plugin = assertDemoPluginEnabled(pluginId)
      const service = plugin.entries?.services?.find((candidate) => candidate.id === serviceId)
      if (!service) throw new Error(`Plugin service not found: ${serviceId}`)
      const normalizedHealthUrl = normalizeDemoPluginServiceHealthUrl(service.health || {})
      const { health, runtime } = updateDemoPluginServiceHealth(pluginId, serviceId, {
        status: 'healthy',
        checkedAt: new Date().toISOString(),
        url: normalizedHealthUrl,
        statusCode: 200,
        message: 'OK'
      })
      appendDemoPluginLog(pluginId, 'Service health healthy', `service:${serviceId}`)
      writeDemoState()
      return { ok: true, pluginId, serviceId, health, runtime }
    } catch (error) {
      appendDemoPluginLog(
        pluginId,
        error instanceof Error ? error.message : 'Service health check failed',
        `service:${serviceId}`,
        'error'
      )
      writeDemoState()
      throw error
    }
  },
  savePluginServiceHealthPolicy: async (pluginId, serviceId, policy) => {
    const { service } = requireDemoPluginService(pluginId, serviceId, { requireEnabled: true })
    if (!service.health?.url) throw new Error('Plugin service health check is not configured')
    const nextPolicy = updateDemoPluginServiceHealthPolicy(pluginId, serviceId, policy)
    appendDemoPluginLog(
      pluginId,
      nextPolicy.enabled ? 'Service health policy saved' : 'Service health policy cleared',
      `service:${serviceId}`
    )
    writeDemoState()
    const plugin = cloneDemoPlugins().find((candidate) => candidate.id === pluginId)
    if (!plugin) throw new Error(`Plugin not found: ${pluginId}`)
    return plugin
  },
  inspectPluginPackage: async () => {
    const review = createDemoManualPluginReviewState(getDemoPluginById(demoManualPluginId))
    demoManualPluginSelection = review.selectionId || null
    return cloneDemoPluginPackageReview(review)
  },
  inspectPluginGithubRepository: async (repositoryUrl) => {
    const normalizedRepositoryUrl = validateDemoGithubRepositoryUrl(repositoryUrl)
    const baseReview = createDemoManualPluginReviewState(getDemoPluginById(demoManualPluginId))
    const review = {
      ...baseReview,
      selectionId: 'demo-github-plugin-selection',
      sourceType: 'github',
      plugin: {
        ...baseReview.plugin,
        description: `A GitHub package sample from ${normalizedRepositoryUrl}.`
      }
    }
    demoManualPluginSelection = review.selectionId || null
    return cloneDemoPluginPackageReview(review)
  },
  clearPluginSelection: async (selectionId) => {
    if (!selectionId || demoManualPluginSelection === selectionId) demoManualPluginSelection = null
    return { ok: true }
  },
  installPlugin: async (selectionId) => {
    if (selectionId !== demoManualPluginSelection) throw new Error('Selected plugin package is no longer available')
    const review = createDemoManualPluginReviewState(getDemoPluginById(demoManualPluginId))
    const nextPlugin = createDemoManualPlugin(review)
    demoState.plugins = [
      nextPlugin,
      ...demoState.plugins.filter((plugin) => plugin.id !== nextPlugin.id)
    ]
    appendDemoPluginLog(nextPlugin.id, 'Plugin installed')
    demoManualPluginSelection = null
    writeDemoState()
    return { ok: true, pluginId: nextPlugin.id, installMode: review.installMode, disabled: true, plugins: cloneDemoPlugins() }
  },
  updatePlugin: async (selectionId) => {
    if (selectionId !== demoManualPluginSelection) throw new Error('Selected plugin package is no longer available')
    const existingPlugin = getDemoPluginById(demoManualPluginId)
    const review = createDemoManualPluginReviewState(existingPlugin)
    if (review.installMode !== 'update' || !existingPlugin) throw new Error('Plugin is not installed yet')
    const nextPlugin = createDemoManualPlugin(review, existingPlugin)
    demoState.plugins = [
      nextPlugin,
      ...demoState.plugins.filter((plugin) => plugin.id !== nextPlugin.id)
    ]
    appendDemoPluginLog(nextPlugin.id, 'Plugin updated')
    demoManualPluginSelection = null
    writeDemoState()
    return { ok: true, pluginId: nextPlugin.id, installMode: 'update', disabled: true, plugins: cloneDemoPlugins() }
  },
  uninstallPlugin: async (pluginId, options?: PluginUninstallOptions) => {
    const existingPlugin = getDemoPluginById(pluginId)
    if (!existingPlugin) throw new Error(`Plugin not found: ${pluginId}`)
    demoState.plugins = demoState.plugins.filter((plugin) => plugin.id !== pluginId)
    appendDemoPluginLog(pluginId, options?.removeStorage ? 'Plugin uninstalled and storage removed' : 'Plugin uninstalled')
    writeDemoState()
    return {
      ok: true,
      pluginId,
      storageRemoved: Boolean(options?.removeStorage),
      plugins: cloneDemoPlugins()
    }
  },
  getPluginLogs: async (filters) => paginateEntries(filterDemoPluginLogs(demoState.pluginLogs, filters), filters || {}),
  exportPluginLogs: async (filters) => exportDemoPluginLogs(filterDemoPluginLogs(demoState.pluginLogs, filters), filters?.format),
  clearPluginLogs: async () => {
    demoState.pluginLogs = []
    writeDemoState()
    return []
  },
  clearPluginStorage: async (pluginId) => {
    demoState.plugins = demoState.plugins.map((plugin) => (
      plugin.id === pluginId
        ? {
            ...plugin,
            storage: {
              ...(plugin.storage || {}),
              keyCount: 0,
              byteSize: 0
            }
          }
        : plugin
    ))
    appendDemoPluginLog(pluginId, 'Plugin storage cleared')
    writeDemoState()
    const plugin = getDemoPluginById(pluginId)
    if (!plugin) throw new Error(`Plugin not found: ${pluginId}`)
    return plugin
  },
  getServiceStatus: async () => cloneServiceStatus(demoState.serviceStatus),
  saveServiceConfig: async (config) => {
    const { remoteSessionSecret: _remoteSessionSecret, clearRemoteSessionSecret: _clearRemoteSessionSecret, hasRemoteSessionSecret: _hasRemoteSessionSecret, ...safeConfig } = config
    const nextConfig = normalizeDemoServiceConfig(demoState.serviceStatus.config, safeConfig)
    if (
      nextConfig.enabled &&
      (!Number.isInteger(nextConfig.port) || nextConfig.port < 0 || nextConfig.port > 65535)
    ) {
      throw new Error('Local HTTP service port must be between 0 and 65535')
    }
    demoState.serviceStatus = cloneServiceStatus({
      config: nextConfig,
      runtime: {
        ...demoState.serviceStatus.runtime,
        host: nextConfig.host || '127.0.0.1',
        port: nextConfig.port,
        enabled: nextConfig.enabled
      }
    })
    demoState.serviceStatus = cloneServiceStatus({
      ...demoState.serviceStatus,
      config: {
        ...demoState.serviceStatus.config,
        logs: [
          nextDemoServiceLogEntry({
            method: 'POST',
            path: nextConfig.enabled ? '/service/start' : '/service/stop',
            statusCode: 200
          }),
          ...demoState.serviceStatus.config.logs
        ]
      }
    })
    writeDemoState()
    return cloneServiceStatus(demoState.serviceStatus)
  },
  getServiceLogs: async (filters) => paginateEntries(
    filterDemoServiceLogs(cloneServiceStatus(demoState.serviceStatus).config.logs, filters),
    filters || {}
  ),
  exportServiceLogs: async (filters) => exportDemoServiceLogs(
    filterDemoServiceLogs(cloneServiceStatus(demoState.serviceStatus).config.logs, filters),
    filters?.format
  ),
  clearServiceLogs: async () => {
    demoState.serviceStatus = cloneServiceStatus({
      ...demoState.serviceStatus,
      config: {
        ...demoState.serviceStatus.config,
        logs: []
      }
    })
    writeDemoState()
    return []
  },
  rotateServiceToken: async () => {
    demoState.serviceStatus = cloneServiceStatus({
      ...demoState.serviceStatus,
      config: {
        ...demoState.serviceStatus.config,
        token: 'demo-token-rotated',
        logs: [
          nextDemoServiceLogEntry({
            method: 'POST',
            path: '/service/token/rotate',
            statusCode: 200
          }),
          ...demoState.serviceStatus.config.logs
        ]
      },
      runtime: {
        ...demoState.serviceStatus.runtime,
        mcp: { ...demoState.serviceStatus.runtime.mcp, activeSessions: 0 }
      }
    })
    writeDemoState()
    return cloneServiceStatus(demoState.serviceStatus)
  },
  revokeMcpSessions: async () => {
    demoState.serviceStatus = cloneServiceStatus({
      ...demoState.serviceStatus,
      config: {
        ...demoState.serviceStatus.config,
        logs: [
          nextDemoServiceLogEntry({
            method: 'POST',
            path: '/service/mcp/revoke',
            statusCode: 200
          }),
          ...demoState.serviceStatus.config.logs
        ]
      },
      runtime: {
        ...demoState.serviceStatus.runtime,
        mcp: { ...demoState.serviceStatus.runtime.mcp, activeSessions: 0 }
      }
    })
    writeDemoState()
    return cloneServiceStatus(demoState.serviceStatus)
  },
  getCatalog: async () => cloneCatalog(demoState.catalog),
  prepareCatalogInstall: async ({ kind, itemId }) => {
    const item = findDemoCatalogItem(kind, itemId)
    if (!item) throw new Error('Catalog item not found')
    const selectionId = `demo-catalog-selection-${kind}-${itemId}`
    const selection: CatalogInstallSelection = kind === 'plugin' ? {
      kind,
      itemId,
      selectionId,
      sourcePackageHash: item.sha256 || demoCatalogHash,
      pluginReview: createDemoPluginReview(item as CatalogPluginEntry)
    } : {
      kind,
      itemId,
      selectionId,
      sourcePackageHash: item.sha256 || demoCatalogHash,
      petPackReview: createDemoPetPackReview(item as CatalogPetPackEntry)
    }
    demoCatalogSelections.set(selectionId, selection)
    return selection
  },
  installCatalogSelection: async (selectionId) => {
    const selection = demoCatalogSelections.get(selectionId)
    if (!selection) throw new Error('Catalog selection is no longer available')
    demoCatalogSelections.delete(selectionId)
    if (selection.kind === 'plugin') {
      return {
        ok: true,
        kind: selection.kind,
        itemId: selection.itemId,
        catalog: markDemoCatalogItemInstalled(selection),
        plugins: installDemoCatalogPlugin(selection)
      }
    }
    const petPacks = installDemoCatalogPetPack(selection)
    return {
      ok: true,
      kind: selection.kind,
      itemId: selection.itemId,
      catalog: markDemoCatalogItemInstalled(selection),
      petPacks,
      ...(petPacks.activePackId === selection.itemId ? { animations: cloneActionsConfig(demoState.actionsConfig) } : {})
    }
  },
  clearCatalogSelection: async (selectionId) => {
    demoCatalogSelections.delete(selectionId)
    return { ok: true }
  },
  addCatalogBlocklistEntry: async (entry) => {
    const blocklistKey = entry.type === 'packId' ? 'packIds' : entry.type === 'sha256' ? 'sha256' : 'pluginIds'
    const value = String(entry.value || '').trim()
    const localBlocklist = {
      ...demoState.catalog.localBlocklist,
      [blocklistKey]: value && !demoState.catalog.localBlocklist[blocklistKey].includes(value)
        ? [...demoState.catalog.localBlocklist[blocklistKey], value]
        : demoState.catalog.localBlocklist[blocklistKey]
    }
    demoState.catalog = cloneCatalog({ ...demoState.catalog, localBlocklist })
    writeDemoState()
    return { catalog: cloneCatalog(demoState.catalog), blocklist: demoState.catalog.localBlocklist }
  },
  removeCatalogBlocklistEntry: async (entry) => {
    const blocklistKey = entry.type === 'packId' ? 'packIds' : entry.type === 'sha256' ? 'sha256' : 'pluginIds'
    const value = String(entry.value || '').trim()
    const localBlocklist = {
      ...demoState.catalog.localBlocklist,
      [blocklistKey]: demoState.catalog.localBlocklist[blocklistKey].filter((candidate) => candidate !== value)
    }
    demoState.catalog = cloneCatalog({ ...demoState.catalog, localBlocklist })
    writeDemoState()
    return { catalog: cloneCatalog(demoState.catalog), blocklist: demoState.catalog.localBlocklist }
  },
  close: () => {}
}

demoApi = demoControlCenterAPI

if (typeof window !== 'undefined' && !window.controlCenterAPI) {
  window.controlCenterAPI = demoControlCenterAPI
}
