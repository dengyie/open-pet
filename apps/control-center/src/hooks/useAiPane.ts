import { useEffect, useRef, useState } from 'react'
import { controlCenterAPI as api } from '../api/control-center-api.ts'
import { aiHttpApi } from '../features/ai/api.ts'
import { aiTalkApi } from '../features/ai/talk-api.ts'
import { nextPetPackActivationEventId } from '../features/pet-packs/api.ts'
import { useSse } from './useSse.ts'
import {
  cloneAiTalkTraceSummary,
  cloneChatMessages,
  cloneImageGenerationConfig,
  clonePetChatState,
  defaultImageGenerationConfig,
  defaultPetChatState
} from '../lib/defaults.ts'
import { messageFromError } from '../lib/errors.ts'
import {
  buildImageGenerationConfigSavePayload,
  getImageGenerationConfigChanges,
  hasImageGenerationConfigChanges,
  validateImageProviderConfig
} from '../lib/ai-provider-config.ts'
import { applySavedImageGenerationConfigState } from '../lib/provider-config-state.ts'
import { formatProviderModelCatalogMeta } from '../lib/provider-model-catalog.ts'
import { mergeSavedFields, shouldApplySaveResponse } from '../lib/async-save-state.mjs'
import {
  cloneHatchPetAgentConfig,
  createImageModelDiscoveryFromHealth,
  formatImageGenerationHealthStatus,
  formatModelDiscoveryStatus,
  getImageTransparencyCompatibilityHint,
  getMainConversationId
} from './ai/formatters.ts'
import { useAiBehaviorActions } from './ai/useAiBehaviorActions.ts'
import { useAiHatchSettingsActions } from './ai/useAiHatchSettingsActions.ts'
import { useAiPersonaMemoryActions } from './ai/useAiPersonaMemoryActions.ts'
import { useAiProviderSettingsActions } from './ai/useAiProviderSettingsActions.ts'
import { useAiVideoProviderActions } from './ai/useAiVideoProviderActions.ts'
import type {
  ChatMessage,
  HatchPetAgentConfigView,
  ImageGenerationConfigViewState,
  ImageGenerationHealthCheckResult,
  PetChatStateViewState,
  ProviderModelDiscoveryResult
} from '@openpet/shared/src/openpet-contracts.ts'
import type { AiPaneProps } from '../panes/AiPane.tsx'

export function useAiPane(activeTab = 'ai') {
  const petPackEvents = useSse(['pet'])
  const lastHandledPetPackEventIdRef = useRef<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSavingState] = useState(false)
  const savingOperationCountRef = useRef(0)
  const setSaving = (nextSaving: boolean) => {
    savingOperationCountRef.current = Math.max(0, savingOperationCountRef.current + (nextSaving ? 1 : -1))
    setSavingState(savingOperationCountRef.current > 0)
  }

  const [status, setStatus] = useState('')
  const [imageGenerationConfig, setImageGenerationConfig] = useState<ImageGenerationConfigViewState>(defaultImageGenerationConfig)
  const [activeImageGenerationConfig, setActiveImageGenerationConfig] = useState<ImageGenerationConfigViewState>(defaultImageGenerationConfig)
  const [imageApiKeyDraft, setImageApiKeyDraft] = useState('')
  const [imageStatus, setImageStatus] = useState('')
  const [imageHealthStatus, setImageHealthStatus] = useState('')
  const [imageHealthResult, setImageHealthResult] = useState<ImageGenerationHealthCheckResult | null>(null)
  const [imageModelDiscovery, setImageModelDiscovery] = useState<ProviderModelDiscoveryResult | null>(null)
  const [imageModelDiscoveryStatus, setImageModelDiscoveryStatus] = useState('')
  const imageSaveRevisionRef = useRef({ submitted: 0, applied: 0 })

  const [chatStatus, setChatStatus] = useState('')
  const [chatDraft, setChatDraft] = useState('')
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([])
  const [petChatState, setPetChatState] = useState<PetChatStateViewState>(defaultPetChatState)
  const [conversations, setConversations] = useState<Array<Record<string, unknown>>>([])
  const [conversationId, setConversationId] = useState('')
  const [conversationStatus, setConversationStatus] = useState('')
  const [chatting, setChatting] = useState(false)

  const applyPetChatState = (state: PetChatStateViewState) => {
    const nextState = clonePetChatState(state)
    setPetChatState(nextState)
    setChatMessages(nextState.messages)
    setConversationId(nextState.conversationId || getMainConversationId(nextState.petPack.id) || '')
    return nextState
  }

  const loadPetChatState = async () => applyPetChatState(await api.getPetChatState())

  const providerSettings = useAiProviderSettingsActions({ setSaving, setStatus, loadPetChatState })
  const behaviorActions = useAiBehaviorActions({ setSaving, setConfig: providerSettings.setConfig })
  const personaMemory = useAiPersonaMemoryActions({ setSaving, setStatus })
  const hatchSettings = useAiHatchSettingsActions({ setSaving })
  const videoSettings = useAiVideoProviderActions({ setSaving, setStatus })
  const { activeHatchPetAgentConfig } = hatchSettings

  const loadImageGenerationConfig = async ({ preserveDraft = false } = {}) => {
    const nextConfig = cloneImageGenerationConfig(await aiTalkApi.getImageConfig())
    setImageGenerationConfig((current) => applySavedImageGenerationConfigState({
      draftConfig: current,
      savedConfig: nextConfig,
      preserveDraft
    }).imageGenerationConfig)
    setActiveImageGenerationConfig(nextConfig)
    return nextConfig
  }

  const loadConversations = async (petPackId = personaMemory.memoryProfile.petPackId) => {
    const result = await aiTalkApi.listConversations({ entrypoint: 'control-center', petPackId })
    const items = Array.isArray(result?.conversations) ? result.conversations : []
    setConversations(items)
    return items
  }

  const selectConversation = async (nextConversationId: string) => {
    const normalizedId = String(nextConversationId || '').trim()
    if (!normalizedId) return
    setConversationStatus('正在加载会话')
    try {
      const result = await aiTalkApi.getConversation(normalizedId)
      if (!Array.isArray(result.messages)) throw new Error('Conversation response is invalid')
      setConversationId(normalizedId)
      const messages = cloneChatMessages(result.messages as ChatMessage[])
      setChatMessages(messages)
      void personaMemory.loadAiTalkTraceSummary(normalizedId).catch(() => {})
      setConversationStatus('会话已加载')
    } catch (error) {
      setConversationStatus(messageFromError(error, '会话加载失败'))
    }
  }

  const deleteConversation = async (targetConversationId: string) => {
    const normalizedId = String(targetConversationId || '').trim()
    if (!normalizedId || normalizedId === petChatState.conversationId) return
    setConversationStatus('正在删除会话')
    try {
      await aiTalkApi.deleteConversation(normalizedId)
      await loadConversations(petChatState.petPack.id || personaMemory.memoryProfile.petPackId)
      setConversationId(petChatState.conversationId)
      setChatMessages(cloneChatMessages(petChatState.messages))
      void personaMemory.loadAiTalkTraceSummary(petChatState.conversationId).catch(() => {})
      setConversationStatus('会话已删除')
    } catch (error) {
      setConversationStatus(messageFromError(error, '会话删除失败'))
    }
  }

  const refreshBubbleChatState = async () => {
    const nextState = await api.getPetChatState()
    setPetChatState((current) => clonePetChatState({
      ...current,
      bubbleChat: nextState.bubbleChat
    }))
    return nextState
  }

  const refreshActivePetPackAiContext = async (reason = 'refresh') => {
    const [profile, memory, state, nextBehavior] = await Promise.all([
      aiHttpApi.getAiPersonaProfile(),
      aiHttpApi.getAiMemoryProfile(),
      api.getPetChatState(),
      aiHttpApi.getAiBehavior()
    ])
    const nextPersonaProfile = personaMemory.applyPersonaProfile(profile)
    personaMemory.applyMemoryProfile(memory)
    const nextPetChatState = applyPetChatState(state)
    setConversationId(nextPetChatState.conversationId || getMainConversationId(nextPetChatState.petPack.id) || '')
    const activePetPackId = String(nextPetChatState.petPack.id || nextPersonaProfile.petPackId || '').trim()
    const activeConversationId = String(nextPetChatState.conversationId || `control-center:${activePetPackId}:main`).trim()
    personaMemory.rebindTraceFilters(activePetPackId, activeConversationId)
    behaviorActions.applyBehaviorState(nextBehavior, { syncConfig: true })
    await personaMemory.loadAiTalkTraceSummary(getMainConversationId(nextPetChatState.petPack.id))
    void loadConversations(nextPetChatState.petPack.id).catch(() => {})
    if (reason === 'active-pet-pack-changed') {
      setStatus(`已切换到 ${nextPersonaProfile.petPackDisplayName || nextPersonaProfile.petPackId} 的 AI 上下文`)
    }
  }

  useEffect(() => {
    let mounted = true
    Promise.all([
      aiHttpApi.getAiConfig(),
      aiHttpApi.getAiPersonaProfile(),
      aiHttpApi.getAiMemoryProfile(),
      aiTalkApi.getImageConfig(),
      aiTalkApi.getVideoConfig(),
      aiHttpApi.getHatchPetAgentConfig(),
      api.getPetChatState(),
      aiHttpApi.getAiBehavior()
    ]).then(([loadedConfig, loadedPersonaProfile, loadedMemoryProfile, loadedImageGenerationConfig, loadedVideoGenerationConfig, loadedHatchPetAgentConfig, loadedPetChatState, loadedBehavior]) => {
      if (!mounted) return
      providerSettings.applyInitialAiConfig(loadedConfig)
      personaMemory.applyPersonaProfile(loadedPersonaProfile)
      personaMemory.applyMemoryProfile(loadedMemoryProfile)
      const nextImageGenerationConfig = cloneImageGenerationConfig(loadedImageGenerationConfig)
      setImageGenerationConfig(nextImageGenerationConfig)
      setActiveImageGenerationConfig(nextImageGenerationConfig)
      videoSettings.applyInitialVideoGenerationConfig(loadedVideoGenerationConfig)
      hatchSettings.applyInitialHatchPetAgentConfig(loadedHatchPetAgentConfig)
      const nextPetChatState = applyPetChatState(loadedPetChatState)
      behaviorActions.applyBehaviorState(loadedBehavior || loadedConfig?.behavior, { syncConfig: false })
      setLoading(false)
      void personaMemory.loadAiTalkTraceSummary(getMainConversationId(nextPetChatState.petPack.id))
      void loadConversations(nextPetChatState.petPack.id).catch(() => {})
    }).catch((error) => {
      if (!mounted) return
      setStatus(messageFromError(error, 'AI 配置加载失败'))
      setLoading(false)
    })
    return () => { mounted = false }
  }, [])

  useEffect(() => {
    if (activeTab !== 'ai') return
    void refreshActivePetPackAiContext('tab-active').catch(() => {})
  }, [activeTab])

  useEffect(() => {
    const eventId = nextPetPackActivationEventId(petPackEvents, lastHandledPetPackEventIdRef.current)
    if (!eventId) return
    lastHandledPetPackEventIdRef.current = eventId
    const eventPayload = petPackEvents.lastEventData
    if (eventPayload && typeof eventPayload === 'object' && 'petChatState' in eventPayload) {
      applyPetChatState((eventPayload as { petChatState: PetChatStateViewState }).petChatState)
    }
    personaMemory.resetPersonaDraftForPackChange()
    void refreshActivePetPackAiContext('active-pet-pack-changed').catch((error) => {
      setStatus(messageFromError(error, '刷新当前宠物 AI 上下文失败'))
    })
  }, [petPackEvents.lastEventId, petPackEvents.lastEventName])

  useEffect(() => {
    if (activeTab !== 'ai' || typeof window === 'undefined' || typeof document === 'undefined') return
    const handleWindowFocus = () => { void refreshBubbleChatState().catch(() => {}) }
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        void refreshBubbleChatState().catch(() => {})
      }
    }
    window.addEventListener('focus', handleWindowFocus)
    document.addEventListener('visibilitychange', handleVisibilityChange)
    return () => {
      window.removeEventListener('focus', handleWindowFocus)
      document.removeEventListener('visibilitychange', handleVisibilityChange)
    }
  }, [activeTab])

  const hasUnsavedImageGenerationChanges = hasImageGenerationConfigChanges(imageGenerationConfig, activeImageGenerationConfig)
  const hasUnsavedImageApiKeyDraft = Boolean(imageApiKeyDraft.trim())

  const onSaveImageGeneration = async () => {
    setSaving(true)
    setImageStatus('')
    setImageHealthStatus('')
    setImageHealthResult(null)
    try {
      const submittedConfig = cloneImageGenerationConfig(imageGenerationConfig)
      const submittedActiveConfig = cloneImageGenerationConfig(activeImageGenerationConfig)
      const revision = ++imageSaveRevisionRef.current.submitted
      const validationError = validateImageProviderConfig(submittedConfig)
      if (validationError) throw new Error(validationError)
      const changedFields = getImageGenerationConfigChanges(submittedConfig, submittedActiveConfig)
      const savedConfig = cloneImageGenerationConfig(await aiTalkApi.saveImageConfig(
        buildImageGenerationConfigSavePayload(submittedConfig, submittedActiveConfig)
      ))
      if (!shouldApplySaveResponse(revision, imageSaveRevisionRef.current.applied)) return
      imageSaveRevisionRef.current.applied = revision
      setImageGenerationConfig((current) => cloneImageGenerationConfig(mergeSavedFields({
        current,
        submitted: submittedConfig,
        saved: savedConfig
      })))
      setActiveImageGenerationConfig(savedConfig)
      setImageModelDiscovery(null)
      setImageModelDiscoveryStatus('')
      setImageStatus(changedFields.length ? `图片 Provider 配置已保存：${changedFields.join(' / ')}` : '图片 Provider 配置已保存')
    } catch (error) {
      setImageStatus(messageFromError(error, '图片 Provider 配置保存失败'))
    } finally {
      setSaving(false)
    }
  }

  const mutateImageApiKey = async ({
    successStatus,
    errorFallback,
    execute
  }: {
    successStatus: string
    errorFallback: string
    execute: () => Promise<{ hasApiKey: boolean; apiKeyPreview: string }>
  }) => {
    setSaving(true)
    setImageStatus('')
    setImageHealthStatus('')
    setImageHealthResult(null)
    try {
      const result = await execute()
      const applyKeyResult = (current: ImageGenerationConfigViewState) => cloneImageGenerationConfig({
        ...current,
        hasApiKey: result.hasApiKey,
        apiKeyPreview: result.apiKeyPreview
      })
      setImageGenerationConfig(applyKeyResult)
      setActiveImageGenerationConfig(applyKeyResult)
      setImageApiKeyDraft('')
      setImageModelDiscovery(null)
      setImageModelDiscoveryStatus('')
      setImageStatus(successStatus)
    } catch (error) {
      setImageStatus(messageFromError(error, errorFallback))
    } finally {
      setSaving(false)
    }
  }

  const onSaveImageGenerationApiKey = () => mutateImageApiKey({
    successStatus: '图片 API Key 已保存',
    errorFallback: '图片 API Key 保存失败',
    execute: async () => {
      const key = imageApiKeyDraft.trim()
      if (!key) throw new Error('图片 API Key 不能为空')
      return aiTalkApi.saveImageApiKey(key)
    }
  })

  const onClearImageGenerationApiKey = () => mutateImageApiKey({
    successStatus: '图片 API Key 已清除',
    errorFallback: '图片 API Key 清除失败',
    execute: () => aiTalkApi.clearImageApiKey()
  })

  const onCheckImageGenerationHealth = async () => {
    if (hasUnsavedImageGenerationChanges) {
      setImageHealthStatus('当前图片 Provider 配置有未保存修改；请先保存图片配置后再检查健康。')
      setImageHealthResult(null)
      return
    }
    if (hasUnsavedImageApiKeyDraft) {
      setImageHealthStatus('当前图片 API Key 草稿未保存；请先保存图片密钥后再检查健康。')
      setImageHealthResult(null)
      return
    }
    setSaving(true)
    setImageHealthStatus('图片 Provider 健康检查中')
    setImageHealthResult(null)
    try {
      const result = await aiTalkApi.checkImageHealth() as ImageGenerationHealthCheckResult
      const nextActiveImageConfig = result.modelsProbe === 'ok'
        ? await loadImageGenerationConfig({ preserveDraft: true })
        : activeImageGenerationConfig
      setImageHealthResult(result)
      const discovery = createImageModelDiscoveryFromHealth(result, nextActiveImageConfig)
      setImageModelDiscovery(discovery)
      setImageModelDiscoveryStatus(`${formatModelDiscoveryStatus('图片 Provider', discovery)} ${formatProviderModelCatalogMeta(nextActiveImageConfig.modelCatalog)}`.trim())
      setImageHealthStatus(formatImageGenerationHealthStatus(result))
    } catch (error) {
      setImageHealthResult(null)
      setImageModelDiscovery(null)
      setImageModelDiscoveryStatus('')
      setImageHealthStatus(messageFromError(error, '图片模型健康检查失败'))
    } finally {
      setSaving(false)
    }
  }

  const onDiscoverImageGenerationModels = async () => {
    if (hasUnsavedImageGenerationChanges || imageApiKeyDraft.trim()) {
      setImageModelDiscoveryStatus('当前图片 Provider 配置有未保存修改；请先保存图片配置和密钥后再刷新模型。')
      return
    }
    setSaving(true)
    setImageModelDiscoveryStatus('图片模型探测中')
    try {
      const result = await aiTalkApi.discoverImageModels() as ProviderModelDiscoveryResult
      const nextActiveImageConfig = result.ok && result.code === 'ok'
        ? await loadImageGenerationConfig({ preserveDraft: true })
        : activeImageGenerationConfig
      setImageModelDiscovery(result)
      setImageModelDiscoveryStatus(`${formatModelDiscoveryStatus('图片 Provider', result)} ${formatProviderModelCatalogMeta(nextActiveImageConfig.modelCatalog)}`.trim())
    } catch (error) {
      setImageModelDiscovery(null)
      setImageModelDiscoveryStatus(messageFromError(error, '图片模型探测失败'))
    } finally {
      setSaving(false)
    }
  }

  const onSendChat = async () => {
    const message = chatDraft.trim()
    if (!message || chatting) return
    if (!petChatState.ai.ready) {
      setChatStatus(petChatState.ai.reason || '请先配置 AI Provider')
      return
    }
    const nextMessages: ChatMessage[] = [...chatMessages, { role: 'user', content: message }]
    setChatMessages(nextMessages)
    setChatDraft('')
    setChatting(true)
    setChatStatus('')
    try {
      const result = await aiTalkApi.chat({ message, conversationId, entrypoint: 'control-center' })
      const fallbackMessages: ChatMessage[] = Array.isArray(result.messages)
        ? cloneChatMessages(result.messages)
        : [...nextMessages, { role: 'assistant', content: result.reply }]
      const nextState = result.state
        ? clonePetChatState(result.state)
        : clonePetChatState({ ...petChatState, messages: fallbackMessages, bubble: result.bubble })
      const resolvedConversationId = result.conversationId || conversationId || nextState.conversationId || ''
      const resolvedMessages = fallbackMessages
      const isMainConversation = resolvedConversationId === nextState.conversationId
      setPetChatState(clonePetChatState({
        ...nextState,
        ...(isMainConversation ? { conversationId: resolvedConversationId, messages: resolvedMessages } : {})
      }))
      setChatMessages(resolvedMessages)
      setConversationId(resolvedConversationId)
      if (result.action?.actionId) {
        setChatStatus(result.action.error
          ? `动作触发失败：${result.action.error}`
          : `已触发动作：${result.action.label || result.action.actionId}`)
      }
      await behaviorActions.loadBehavior()
      void personaMemory.loadMemoryProfile().catch(() => {})
      void personaMemory.loadAiTalkTraceSummary(resolvedConversationId || getMainConversationId(nextState.petPack.id)).catch(() => {})
      void loadConversations(nextState.petPack.id).catch(() => {})
    } catch (error) {
      setChatStatus(messageFromError(error, '发送失败'))
    } finally {
      setChatting(false)
    }
  }

  const onOpenDesktopChat = async () => {
    try {
      const nextState = clonePetChatState(await api.openPetChatWindow())
      setPetChatState(nextState)
      setChatStatus('已打开扩展聊天面板')
    } catch (error) {
      setChatStatus(messageFromError(error, '打开扩展聊天面板失败'))
    }
  }

  const onOpenBubbleChat = async () => {
    try {
      const bubbleChatState = await api.openPetBubbleChat()
      setPetChatState((current) => clonePetChatState({
        ...current,
        bubbleChat: {
          ...current.bubbleChat,
          ...bubbleChatState
        }
      }))
      setChatStatus('已打开默认气泡聊天')
    } catch (error) {
      setChatStatus(messageFromError(error, '打开默认气泡聊天失败'))
    }
  }

  const onChangeHatchPetAgent = (partial: Partial<HatchPetAgentConfigView>) => {
    hatchSettings.setHatchPetAgentConfig((current) => cloneHatchPetAgentConfig({
      ...current,
      ...partial,
      ...(partial.configMode === 'override' && current.configMode !== 'override'
        ? { hasApiKey: activeHatchPetAgentConfig.configMode === 'override' && activeHatchPetAgentConfig.hasApiKey }
        : {}),
      budgets: {
        ...current.budgets,
        ...(partial.budgets || {})
      }
    }))
  }

  const paneProps = {
    config: providerSettings.config,
    activeConfig: providerSettings.activeConfig,
    imageGenerationConfig,
    activeImageGenerationConfig,
    videoGenerationConfig: videoSettings.videoGenerationConfig,
    activeVideoGenerationConfig: videoSettings.activeVideoGenerationConfig,
    hatchPetAgentConfig: hatchSettings.hatchPetAgentConfig,
    activeHatchPetAgentConfig,
    hatchPetAgentConfigDirty: hatchSettings.hatchPetAgentConfigDirty,
    hatchPetAgentApiKeyDraft: hatchSettings.hatchPetAgentApiKeyDraft,
    hatchPetAgentStatus: hatchSettings.hatchPetAgentStatus,
    hatchPetAgentCapabilityResult: hatchSettings.hatchPetAgentCapabilityResult,
    personaProfile: personaMemory.personaProfile,
    memoryProfile: personaMemory.memoryProfile,
    personaDraft: personaMemory.personaDraft,
    providerConfigDirty: providerSettings.providerConfigDirty,
    providerConfigChanges: providerSettings.providerConfigChanges,
    providerConfigValidationError: providerSettings.providerConfigValidationError,
    connectionTestResult: providerSettings.connectionTestResult,
    chatModelDiscovery: providerSettings.chatModelDiscovery,
    chatModelDiscoveryStatus: providerSettings.chatModelDiscoveryStatus,
    visionModelDiscovery: providerSettings.visionModelDiscovery,
    visionModelDiscoveryStatus: providerSettings.visionModelDiscoveryStatus,
    imageProviderValidationError: validateImageProviderConfig(imageGenerationConfig),
    imageModelDiscovery,
    imageModelDiscoveryStatus,
    videoModelDiscovery: videoSettings.videoModelDiscovery,
    videoModelDiscoveryStatus: videoSettings.videoModelDiscoveryStatus,
    imageTransparencyCompatibilityHint: getImageTransparencyCompatibilityHint(imageGenerationConfig.model),
    saving,
    status,
    connectionStatus: providerSettings.connectionStatus,
    visionStatus: providerSettings.visionStatus,
    imageStatus,
    imageHealthStatus,
    imageHealthResult,
    chatStatus,
    hasUnsavedConfigChanges: providerSettings.hasUnsavedConfigChanges,
    hasUnsavedApiKeyDraft: providerSettings.hasUnsavedApiKeyDraft,
    hasUnsavedVisionApiKeyDraft: providerSettings.hasUnsavedVisionApiKeyDraft,
    hasUnsavedImageGenerationChanges,
    hasUnsavedImageApiKeyDraft,
    apiKeyDraft: providerSettings.apiKeyDraft,
    setApiKeyDraft: providerSettings.setApiKeyDraft,
    visionApiKeyDraft: providerSettings.visionApiKeyDraft,
    setVisionApiKeyDraft: providerSettings.setVisionApiKeyDraft,
    imageApiKeyDraft,
    setImageApiKeyDraft,
    videoApiKeyDraft: videoSettings.videoApiKeyDraft,
    setVideoApiKeyDraft: videoSettings.setVideoApiKeyDraft,
    setHatchPetAgentApiKeyDraft: hatchSettings.setHatchPetAgentApiKeyDraft,
    onChangePersonaDraft: personaMemory.onChangePersonaDraft,
    personaGenerationInstruction: personaMemory.personaGenerationInstruction,
    setPersonaGenerationInstruction: personaMemory.setPersonaGenerationInstruction,
    generatedPersonaDraft: personaMemory.generatedPersonaDraft,
    chatDraft,
    setChatDraft,
    chatMessages,
    petChatState,
    traceSummary: personaMemory.traceSummary ? cloneAiTalkTraceSummary(personaMemory.traceSummary) : null,
    conversations,
    conversationId,
    conversationStatus,
    chatting,
    behavior: behaviorActions.behavior,
    behaviorRulesText: behaviorActions.behaviorRulesText,
    dryRunText: behaviorActions.dryRunText,
    dryRunResult: behaviorActions.dryRunResult,
    replayDraft: behaviorActions.replayDraft,
    replayResult: behaviorActions.replayResult,
    behaviorStatus: behaviorActions.behaviorStatus,
    traceDiagnosticsFilters: personaMemory.traceDiagnosticsFilters,
    setDryRunText: behaviorActions.setDryRunText,
    setReplayDraft: behaviorActions.setReplayDraft,
    setBehaviorRulesText: behaviorActions.setBehaviorRulesText,
    onChangeBehavior: behaviorActions.onChangeBehavior,
    onChange: providerSettings.onChange,
    onChangeVision: providerSettings.onChangeVision,
    onChangeImageGeneration: (partial: Partial<ImageGenerationConfigViewState>) => setImageGenerationConfig((current) => cloneImageGenerationConfig({
      ...current,
      ...partial
    })),
    onChangeVideoGeneration: videoSettings.onChangeVideoGeneration,
    onChangeHatchPetAgent,
    onSave: providerSettings.onSave,
    onSaveHatchPetAgentConfig: hatchSettings.onSaveHatchPetAgentConfig,
    onSaveHatchPetAgentApiKey: hatchSettings.onSaveHatchPetAgentApiKey,
    onClearHatchPetAgentApiKey: hatchSettings.onClearHatchPetAgentApiKey,
    onCheckHatchPetAgentCapability: hatchSettings.onCheckHatchPetAgentCapability,
    onSaveImageGeneration,
    onSaveVideoGeneration: videoSettings.onSaveVideoGeneration,
    onSavePersonaOverride: personaMemory.onSavePersonaOverride,
    onResetPersonaOverride: personaMemory.onResetPersonaOverride,
    onGeneratePersonaDraft: personaMemory.onGeneratePersonaDraft,
    onApplyGeneratedPersonaDraft: personaMemory.onApplyGeneratedPersonaDraft,
    onDismissGeneratedPersonaDraft: personaMemory.onDismissGeneratedPersonaDraft,
    onSaveBehavior: behaviorActions.onSaveBehavior,
    onSaveApiKey: providerSettings.onSaveApiKey,
    onSaveVisionApiKey: providerSettings.onSaveVisionApiKey,
    onClearVisionApiKey: providerSettings.onClearVisionApiKey,
    onSaveImageGenerationApiKey,
    onClearImageGenerationApiKey,
    onSaveVideoGenerationApiKey: videoSettings.onSaveVideoGenerationApiKey,
    onClearVideoGenerationApiKey: videoSettings.onClearVideoGenerationApiKey,
    onCheckImageGenerationHealth,
    onDiscoverAiModels: providerSettings.onDiscoverAiModels,
    onDiscoverVisionModels: providerSettings.onDiscoverVisionModels,
    onDiscoverImageGenerationModels,
    onDiscoverVideoGenerationModels: videoSettings.onDiscoverVideoGenerationModels,
    onTest: providerSettings.onTest,
    onDryRunBehavior: behaviorActions.onDryRunBehavior,
    onReplayBehaviorDecision: behaviorActions.onReplayBehaviorDecision,
    onChangeTraceDiagnosticsFilters: personaMemory.onChangeTraceDiagnosticsFilters,
    onExportBehaviorDiagnostics: behaviorActions.onExportBehaviorDiagnostics,
    onExportAiTalkTraceDiagnostics: personaMemory.onExportAiTalkTraceDiagnostics,
    onClearBehaviorDecisions: behaviorActions.onClearBehaviorDecisions,
    onRefreshMemoryProfile: personaMemory.onRefreshMemoryProfile,
    onDeleteMemory: personaMemory.onDeleteMemory,
    onClearPetPackMemories: personaMemory.onClearPetPackMemories,
    onSendChat,
    onRefreshConversations: () => {
      setConversationStatus('正在刷新会话')
      void loadConversations(petChatState.petPack.id || personaMemory.memoryProfile.petPackId)
        .then(() => setConversationStatus('会话列表已刷新'))
        .catch((error) => setConversationStatus(messageFromError(error, '会话列表刷新失败')))
    },
    onSelectConversation: selectConversation,
    onDeleteConversation: deleteConversation,
    onOpenBubbleChat,
    onOpenDesktopChat
  } satisfies AiPaneProps

  return { loading, paneProps }
}
