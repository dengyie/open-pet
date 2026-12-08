import { useEffect, useRef, useState } from 'react'
import { controlCenterAPI as api } from '../api/control-center-api.ts'
import { aiHttpApi } from '../features/ai/api.ts'
import { aiTalkApi } from '../features/ai/talk-api.ts'
import { nextPetPackActivationEventId } from '../features/pet-packs/api.ts'
import { useSse } from './useSse.ts'
import {
  cloneAiConfig,
  cloneAiTalkTraceSummary,
  cloneChatMessages,
  cloneImageGenerationConfig,
  cloneVideoGenerationConfig,
  clonePetChatState,
  defaultAiConfig,
  defaultImageGenerationConfig,
  defaultVideoGenerationConfig,
  defaultPetChatState
} from '../lib/defaults.ts'
import { messageFromError } from '../lib/errors.ts'
import {
  buildProviderConfigSavePayload,
  buildImageGenerationConfigSavePayload,
  getProviderConfigChanges,
  getImageGenerationConfigChanges,
  hasImageGenerationConfigChanges,
  hasProviderConfigChanges,
  normalizeProviderBaseUrl,
  validateImageProviderConfig,
  validateProviderConfig
} from '../lib/ai-provider-config.ts'
import {
  applySavedAiConfigState,
  applySavedImageGenerationConfigState
} from '../lib/provider-config-state.ts'
import { formatProviderModelCatalogMeta } from '../lib/provider-model-catalog.ts'
import { mergeSavedFields, shouldApplySaveResponse } from '../lib/async-save-state.mjs'
import {
  buildHatchPetAgentConfigSaveRequest,
  cloneHatchPetAgentConfig,
  createChatModelDiscoveryFromConnectionTest,
  createImageModelDiscoveryFromHealth,
  defaultHatchPetAgentConfig,
  formatConnectionStatus,
  formatImageGenerationHealthStatus,
  formatModelDiscoveryStatus,
  getImageTransparencyCompatibilityHint,
  getMainConversationId
} from './ai/formatters.ts'
import { useAiBehaviorActions } from './ai/useAiBehaviorActions.ts'
import { useAiPersonaMemoryActions } from './ai/useAiPersonaMemoryActions.ts'
import type {
  AiConfigViewState,
  AiConnectionTestResult,
  ChatMessage,
  HatchPetAgentCapabilityResult,
  HatchPetAgentConfigView,
  ImageGenerationHealthCheckResult,
  ImageGenerationConfigViewState,
  VideoGenerationConfigViewState,
  ProviderModelDiscoveryResult,
  PetChatStateViewState,
  VisionConfigViewState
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
  const [config, setConfig] = useState<AiConfigViewState>(defaultAiConfig)
  const [activeConfig, setActiveConfig] = useState<AiConfigViewState>(defaultAiConfig)
  const [imageGenerationConfig, setImageGenerationConfig] = useState<ImageGenerationConfigViewState>(defaultImageGenerationConfig)
  const [activeImageGenerationConfig, setActiveImageGenerationConfig] = useState<ImageGenerationConfigViewState>(defaultImageGenerationConfig)
  const [videoGenerationConfig, setVideoGenerationConfig] = useState<VideoGenerationConfigViewState>(defaultVideoGenerationConfig)
  const [activeVideoGenerationConfig, setActiveVideoGenerationConfig] = useState<VideoGenerationConfigViewState>(defaultVideoGenerationConfig)
  const [hatchPetAgentConfig, setHatchPetAgentConfig] = useState<HatchPetAgentConfigView>(defaultHatchPetAgentConfig)
  const [activeHatchPetAgentConfig, setActiveHatchPetAgentConfig] = useState<HatchPetAgentConfigView>(defaultHatchPetAgentConfig)
  const [apiKeyDraft, setApiKeyDraft] = useState('')
  const [visionApiKeyDraft, setVisionApiKeyDraft] = useState('')
  const [imageApiKeyDraft, setImageApiKeyDraft] = useState('')
  const [videoApiKeyDraft, setVideoApiKeyDraft] = useState('')
  const [hatchPetAgentApiKeyDraft, setHatchPetAgentApiKeyDraft] = useState('')
  const [status, setStatus] = useState('')
  const [connectionStatus, setConnectionStatus] = useState('')
  const [visionStatus, setVisionStatus] = useState('')
  const [connectionTestResult, setConnectionTestResult] = useState<AiConnectionTestResult | null>(null)
  const [imageStatus, setImageStatus] = useState('')
  const [imageHealthStatus, setImageHealthStatus] = useState('')
  const [imageHealthResult, setImageHealthResult] = useState<ImageGenerationHealthCheckResult | null>(null)
  const [hatchPetAgentStatus, setHatchPetAgentStatus] = useState('')
  const [hatchPetAgentCapabilityResult, setHatchPetAgentCapabilityResult] = useState<HatchPetAgentCapabilityResult | null>(null)
  const [chatStatus, setChatStatus] = useState('')
  const [chatModelDiscovery, setChatModelDiscovery] = useState<ProviderModelDiscoveryResult | null>(null)
  const [chatModelDiscoveryStatus, setChatModelDiscoveryStatus] = useState('')
  const [visionModelDiscovery, setVisionModelDiscovery] = useState<ProviderModelDiscoveryResult | null>(null)
  const [visionModelDiscoveryStatus, setVisionModelDiscoveryStatus] = useState('')
  const [imageModelDiscovery, setImageModelDiscovery] = useState<ProviderModelDiscoveryResult | null>(null)
  const [imageModelDiscoveryStatus, setImageModelDiscoveryStatus] = useState('')
  const [videoModelDiscovery, setVideoModelDiscovery] = useState<ProviderModelDiscoveryResult | null>(null)
  const [videoModelDiscoveryStatus, setVideoModelDiscoveryStatus] = useState('')
  const [chatDraft, setChatDraft] = useState('')
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([])
  const [petChatState, setPetChatState] = useState<PetChatStateViewState>(defaultPetChatState)
  const [conversations, setConversations] = useState<Array<Record<string, unknown>>>([])
  const [conversationId, setConversationId] = useState('')
  const [conversationStatus, setConversationStatus] = useState('')
  const [chatting, setChatting] = useState(false)
  const saveRevisionRef = useRef({ provider: 0, image: 0 })
  const appliedSaveRevisionRef = useRef({ provider: 0, image: 0 })
  const behaviorActions = useAiBehaviorActions({ setSaving, setConfig })
  const personaMemory = useAiPersonaMemoryActions({ setSaving, setStatus })

  const applyPetChatState = (state: PetChatStateViewState) => {
    const nextState = clonePetChatState(state)
    setPetChatState(nextState)
    setChatMessages(nextState.messages)
    setConversationId(nextState.conversationId || getMainConversationId(nextState.petPack.id) || '')
    return nextState
  }

  const loadPetChatState = async () => applyPetChatState(await api.getPetChatState())

  const loadAiConfig = async ({ preserveDraft = false } = {}) => {
    const nextConfig = cloneAiConfig(await aiHttpApi.getAiConfig())
    setConfig((current) => applySavedAiConfigState({
      draftConfig: current,
      savedConfig: nextConfig,
      preserveDraft
    }).config)
    setActiveConfig(nextConfig)
    return nextConfig
  }

  const loadHatchPetAgentConfig = async ({ preserveDraft = false } = {}) => {
    const nextConfig = cloneHatchPetAgentConfig(await aiHttpApi.getHatchPetAgentConfig())
    setHatchPetAgentConfig((current) => preserveDraft ? current : nextConfig)
    setActiveHatchPetAgentConfig(nextConfig)
    return nextConfig
  }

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

  const loadVideoGenerationConfig = async ({ preserveDraft = false } = {}) => {
    const nextConfig = cloneVideoGenerationConfig(await aiTalkApi.getVideoConfig())
    setVideoGenerationConfig((current) => preserveDraft ? cloneVideoGenerationConfig({ ...current, apiKeyRef: nextConfig.apiKeyRef, hasApiKey: nextConfig.hasApiKey, apiKeyPreview: nextConfig.apiKeyPreview, modelCatalog: nextConfig.modelCatalog }) : nextConfig)
    setActiveVideoGenerationConfig(nextConfig)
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
      const nextConfig = cloneAiConfig(loadedConfig)
      setConfig(nextConfig)
      setActiveConfig(nextConfig)
      personaMemory.applyPersonaProfile(loadedPersonaProfile)
      personaMemory.applyMemoryProfile(loadedMemoryProfile)
      const nextImageGenerationConfig = cloneImageGenerationConfig(loadedImageGenerationConfig)
      setImageGenerationConfig(nextImageGenerationConfig)
      setActiveImageGenerationConfig(nextImageGenerationConfig)
      const nextVideoGenerationConfig = cloneVideoGenerationConfig(loadedVideoGenerationConfig)
      setVideoGenerationConfig(nextVideoGenerationConfig)
      setActiveVideoGenerationConfig(nextVideoGenerationConfig)
      const nextHatchPetAgentConfig = cloneHatchPetAgentConfig(loadedHatchPetAgentConfig)
      setHatchPetAgentConfig(nextHatchPetAgentConfig)
      setActiveHatchPetAgentConfig(nextHatchPetAgentConfig)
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

  const saveProviderConfigDraft = async () => {
    const submittedConfig = cloneAiConfig(config)
    const submittedActiveConfig = cloneAiConfig(activeConfig)
    const revision = ++saveRevisionRef.current.provider
    const validationError = validateProviderConfig(submittedConfig)
    if (validationError) throw new Error(validationError)
    const changedFields = getProviderConfigChanges(submittedConfig, submittedActiveConfig)
    const savedConfig = cloneAiConfig(await aiHttpApi.saveAiConfig(buildProviderConfigSavePayload(submittedConfig, submittedActiveConfig)))
    if (!shouldApplySaveResponse(revision, appliedSaveRevisionRef.current.provider)) {
      return { savedConfig, changedFields, applied: false }
    }
    appliedSaveRevisionRef.current.provider = revision
    setConfig((current) => cloneAiConfig(mergeSavedFields({
      current,
      submitted: submittedConfig,
      saved: savedConfig,
      fields: ['provider', 'baseUrl', 'model', 'systemPrompt', 'vision']
    })))
    setActiveConfig(savedConfig)
    return { savedConfig, changedFields, applied: true }
  }

  const saveApiKeyDraft = async () => {
    const key = apiKeyDraft.trim()
    if (!key) {
      if (apiKeyDraft) throw new Error('API Key 不能为空')
      return null
    }
    const result = await aiHttpApi.saveAiApiKey(key)
    setConfig((current) => ({ ...current, apiKeyRef: result.apiKeyRef, hasApiKey: result.hasApiKey }))
    setActiveConfig((current) => ({ ...current, apiKeyRef: result.apiKeyRef, hasApiKey: result.hasApiKey }))
    setApiKeyDraft('')
    return result
  }

  const hasUnsavedConfigChanges = hasProviderConfigChanges(config, activeConfig)
  const hasUnsavedApiKeyDraft = Boolean(apiKeyDraft.trim())
  const hasUnsavedVisionApiKeyDraft = Boolean(visionApiKeyDraft.trim())
  const hasUnsavedImageGenerationChanges = hasImageGenerationConfigChanges(imageGenerationConfig, activeImageGenerationConfig)
  const hasUnsavedImageApiKeyDraft = Boolean(imageApiKeyDraft.trim())
  const hatchPetAgentConfigDirty = JSON.stringify(buildHatchPetAgentConfigSaveRequest(hatchPetAgentConfig)) !==
    JSON.stringify(buildHatchPetAgentConfigSaveRequest(activeHatchPetAgentConfig))

  const onSave = async () => {
    setSaving(true)
    setStatus('')
    setConnectionStatus('保存聊天 Provider 中')
    try {
      const { changedFields, applied } = await saveProviderConfigDraft()
      if (!applied) return
      await loadPetChatState()
      setConnectionTestResult(null)
      setChatModelDiscovery(null)
      setChatModelDiscoveryStatus('')
      setVisionModelDiscovery(null)
      setVisionModelDiscoveryStatus('')
      setConnectionStatus(changedFields.length ? `AI 配置已保存：${changedFields.join(' / ')}` : 'AI 配置已保存')
    } catch (error) {
      setConnectionStatus(messageFromError(error, '保存失败'))
    } finally {
      setSaving(false)
    }
  }

  const onSaveHatchPetAgentConfig = async () => {
    setSaving(true)
    setHatchPetAgentStatus('保存 Hatch Pet Agent 配置中')
    try {
      if (hatchPetAgentConfig.configMode === 'override') {
        if (!hatchPetAgentConfig.provider.trim()) throw new Error('Hatch Pet Agent Provider 不能为空')
        if (!hatchPetAgentConfig.model.trim()) throw new Error('Hatch Pet Agent Model 不能为空')
        const parsedBaseUrl = new URL(hatchPetAgentConfig.baseUrl)
        if (!['http:', 'https:'].includes(parsedBaseUrl.protocol)) {
          throw new Error('Hatch Pet Agent Base URL 必须使用 HTTP 或 HTTPS')
        }
      }
      const saved = cloneHatchPetAgentConfig(await aiHttpApi.saveHatchPetAgentConfig(
        buildHatchPetAgentConfigSaveRequest(hatchPetAgentConfig)
      ))
      setHatchPetAgentConfig(saved)
      setActiveHatchPetAgentConfig(saved)
      setHatchPetAgentCapabilityResult(null)
      setHatchPetAgentStatus('Hatch Pet Agent 配置已保存')
    } catch (error) {
      setHatchPetAgentStatus(messageFromError(error, 'Hatch Pet Agent 配置保存失败'))
    } finally {
      setSaving(false)
    }
  }

  const onSaveHatchPetAgentApiKey = async () => {
    const apiKey = hatchPetAgentApiKeyDraft.trim()
    if (!apiKey) {
      setHatchPetAgentStatus('Hatch Pet Agent API Key 不能为空')
      return
    }
    setSaving(true)
    setHatchPetAgentStatus('保存 Hatch Pet Agent API Key 中')
    try {
      const result = await aiHttpApi.saveHatchPetAgentApiKey(apiKey)
      setHatchPetAgentApiKeyDraft('')
      await loadHatchPetAgentConfig({ preserveDraft: true })
      setHatchPetAgentConfig((current) => current.configMode === 'override'
        ? cloneHatchPetAgentConfig({ ...current, hasApiKey: result.hasApiKey })
        : current)
      setHatchPetAgentCapabilityResult(null)
      setHatchPetAgentStatus('Hatch Pet Agent API Key 已保存')
    } catch (error) {
      setHatchPetAgentStatus(messageFromError(error, 'Hatch Pet Agent API Key 保存失败'))
    } finally {
      setSaving(false)
    }
  }

  const onClearHatchPetAgentApiKey = async () => {
    setSaving(true)
    setHatchPetAgentStatus('清除 Hatch Pet Agent API Key 中')
    try {
      const result = await aiHttpApi.clearHatchPetAgentApiKey()
      setHatchPetAgentApiKeyDraft('')
      await loadHatchPetAgentConfig({ preserveDraft: true })
      setHatchPetAgentConfig((current) => current.configMode === 'override'
        ? cloneHatchPetAgentConfig({ ...current, hasApiKey: result.hasApiKey })
        : current)
      setHatchPetAgentCapabilityResult(null)
      setHatchPetAgentStatus('Hatch Pet Agent API Key 已清除')
    } catch (error) {
      setHatchPetAgentStatus(messageFromError(error, 'Hatch Pet Agent API Key 清除失败'))
    } finally {
      setSaving(false)
    }
  }

  const onCheckHatchPetAgentCapability = async () => {
    if (hatchPetAgentConfigDirty || hatchPetAgentApiKeyDraft.trim()) {
      setHatchPetAgentCapabilityResult(null)
      setHatchPetAgentStatus('请先保存 Hatch Pet Agent 配置和密钥草稿，再检查 capability。')
      return
    }
    setSaving(true)
    setHatchPetAgentStatus('检查 Hatch Pet Agent capability 中')
    setHatchPetAgentCapabilityResult(null)
    try {
      const result = await aiTalkApi.checkHatchCapability()
      setHatchPetAgentCapabilityResult(result)
      setHatchPetAgentStatus(result.message || (result.ok ? 'Capability supported' : 'Capability unsupported'))
    } catch (error) {
      setHatchPetAgentStatus(messageFromError(error, 'Hatch Pet Agent capability 检查失败'))
    } finally {
      setSaving(false)
    }
  }

  const onSaveImageGeneration = async () => {
    setSaving(true)
    setImageStatus('')
    setImageHealthStatus('')
    setImageHealthResult(null)
    try {
      const submittedConfig = cloneImageGenerationConfig(imageGenerationConfig)
      const submittedActiveConfig = cloneImageGenerationConfig(activeImageGenerationConfig)
      const revision = ++saveRevisionRef.current.image
      const validationError = validateImageProviderConfig(submittedConfig)
      if (validationError) throw new Error(validationError)
      const changedFields = getImageGenerationConfigChanges(submittedConfig, submittedActiveConfig)
      const savedConfig = cloneImageGenerationConfig(await aiTalkApi.saveImageConfig(
        buildImageGenerationConfigSavePayload(submittedConfig, submittedActiveConfig)
      ))
      if (!shouldApplySaveResponse(revision, appliedSaveRevisionRef.current.image)) return
      appliedSaveRevisionRef.current.image = revision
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

  const onSaveVideoGeneration = async () => {
    setSaving(true)
    setStatus('')
    try {
      const next = cloneVideoGenerationConfig(videoGenerationConfig)
      if (!next.baseUrl.trim() || !next.model.trim()) throw new Error('视频 Provider Base URL 和 Model 不能为空')
      const saved = cloneVideoGenerationConfig(await aiTalkApi.saveVideoConfig({
        provider: next.provider,
        baseUrl: normalizeProviderBaseUrl(next.baseUrl),
        model: next.model.trim(),
        timeoutMs: next.timeoutMs,
        maxConcurrentJobs: next.maxConcurrentJobs
      }))
      setVideoGenerationConfig(saved)
      setActiveVideoGenerationConfig(saved)
      setVideoModelDiscovery(null)
      setVideoModelDiscoveryStatus('')
      setStatus('视频 Provider 配置已保存')
    } catch (error) {
      setStatus(messageFromError(error, '视频 Provider 配置保存失败'))
    } finally {
      setSaving(false)
    }
  }

  const onSaveApiKey = async () => {
    setSaving(true)
    setStatus('')
    setConnectionStatus('保存 API Key 中')
    try {
      const result = await saveApiKeyDraft()
      if (!result) {
        setConnectionStatus('API Key 未修改')
      } else {
        await loadPetChatState()
        setConnectionTestResult(null)
        setChatModelDiscovery(null)
        setChatModelDiscoveryStatus('')
        setVisionModelDiscovery(null)
        setVisionModelDiscoveryStatus('')
        setConnectionStatus(result.updatedAt ? `API Key 已保存 · ${new Date(result.updatedAt).toLocaleString()}` : 'API Key 已保存')
      }
    } catch (error) {
      setConnectionStatus(messageFromError(error, '保存失败'))
    } finally {
      setSaving(false)
    }
  }

  const onSaveImageGenerationApiKey = async () => {
    setSaving(true)
    setImageStatus('')
    setImageHealthStatus('')
    setImageHealthResult(null)
    try {
      const key = imageApiKeyDraft.trim()
      if (!key) throw new Error('图片 API Key 不能为空')
      const result = await aiTalkApi.saveImageApiKey(key)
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
      setImageStatus('图片 API Key 已保存')
    } catch (error) {
      setImageStatus(messageFromError(error, '图片 API Key 保存失败'))
    } finally {
      setSaving(false)
    }
  }

  const onSaveVideoGenerationApiKey = async () => {
    setSaving(true)
    try {
      const key = videoApiKeyDraft.trim()
      if (!key) throw new Error('视频 API Key 不能为空')
      const result = await aiTalkApi.saveVideoApiKey(key)
      const apply = (current: VideoGenerationConfigViewState) => cloneVideoGenerationConfig({ ...current, hasApiKey: result.hasApiKey, apiKeyPreview: result.apiKeyPreview })
      setVideoGenerationConfig(apply)
      setActiveVideoGenerationConfig(apply)
      setVideoApiKeyDraft('')
      setVideoModelDiscovery(null)
      setVideoModelDiscoveryStatus('')
      setStatus('视频 API Key 已保存')
    } catch (error) {
      setStatus(messageFromError(error, '视频 API Key 保存失败'))
    } finally {
      setSaving(false)
    }
  }

  const onClearVideoGenerationApiKey = async () => {
    setSaving(true)
    try {
      const result = await aiTalkApi.clearVideoApiKey()
      const apply = (current: VideoGenerationConfigViewState) => cloneVideoGenerationConfig({ ...current, hasApiKey: result.hasApiKey, apiKeyPreview: result.apiKeyPreview })
      setVideoGenerationConfig(apply)
      setActiveVideoGenerationConfig(apply)
      setVideoApiKeyDraft('')
      setVideoModelDiscovery(null)
      setVideoModelDiscoveryStatus('')
      setStatus('视频 API Key 已清除')
    } catch (error) {
      setStatus(messageFromError(error, '视频 API Key 清除失败'))
    } finally {
      setSaving(false)
    }
  }

  const onDiscoverVideoGenerationModels = async () => {
    if (videoApiKeyDraft.trim()) {
      setVideoModelDiscoveryStatus('当前视频 API Key 草稿未保存；请先保存密钥后再刷新模型。')
      return
    }
    setSaving(true)
    setVideoModelDiscoveryStatus('视频模型探测中')
    try {
      const result = await aiTalkApi.discoverVideoModels()
      setVideoModelDiscovery(result)
      const config = result.ok ? await loadVideoGenerationConfig({ preserveDraft: true }) : activeVideoGenerationConfig
      setVideoModelDiscoveryStatus(`${result.ok ? `视频 Provider 已发现 ${result.models.length} 个模型` : (result.message || '视频模型探测失败')} ${formatProviderModelCatalogMeta(config.modelCatalog)}`.trim())
    } catch (error) {
      setVideoModelDiscovery(null)
      setVideoModelDiscoveryStatus(messageFromError(error, '视频模型探测失败'))
    } finally {
      setSaving(false)
    }
  }

  const onSaveVisionApiKey = async () => {
    setSaving(true)
    setVisionStatus('保存 Vision API Key 中')
    try {
      const key = visionApiKeyDraft.trim()
      if (!key) throw new Error('Vision API Key 不能为空')
      const result = await aiHttpApi.saveAiVisionApiKey(key)
      const applyResult = (current: AiConfigViewState) => cloneAiConfig({
        ...current,
        vision: {
          ...current.vision,
          apiKeyRef: result.apiKeyRef,
          hasApiKey: result.hasApiKey,
          effectiveHasApiKey: current.vision.mode === 'override' ? result.hasApiKey : current.vision.effectiveHasApiKey
        }
      })
      setConfig(applyResult)
      setActiveConfig(applyResult)
      setVisionApiKeyDraft('')
      setVisionModelDiscovery(null)
      setVisionModelDiscoveryStatus('')
      setVisionStatus(result.updatedAt ? `Vision API Key 已保存 · ${new Date(result.updatedAt).toLocaleString()}` : 'Vision API Key 已保存')
    } catch (error) {
      setVisionStatus(messageFromError(error, 'Vision API Key 保存失败'))
    } finally {
      setSaving(false)
    }
  }

  const onClearVisionApiKey = async () => {
    setSaving(true)
    setVisionStatus('清除 Vision API Key 中')
    try {
      const result = await aiHttpApi.clearAiVisionApiKey()
      const applyResult = (current: AiConfigViewState) => cloneAiConfig({
        ...current,
        vision: {
          ...current.vision,
          apiKeyRef: result.apiKeyRef,
          hasApiKey: result.hasApiKey,
          effectiveHasApiKey: current.vision.mode === 'override' ? result.hasApiKey : current.vision.effectiveHasApiKey
        }
      })
      setConfig(applyResult)
      setActiveConfig(applyResult)
      setVisionApiKeyDraft('')
      setVisionModelDiscovery(null)
      setVisionModelDiscoveryStatus('')
      setVisionStatus('Vision API Key 已清除')
    } catch (error) {
      setVisionStatus(messageFromError(error, 'Vision API Key 清除失败'))
    } finally {
      setSaving(false)
    }
  }

  const onClearImageGenerationApiKey = async () => {
    setSaving(true)
    setImageStatus('')
    setImageHealthStatus('')
    setImageHealthResult(null)
    try {
      const result = await aiTalkApi.clearImageApiKey()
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
      setImageStatus('图片 API Key 已清除')
    } catch (error) {
      setImageStatus(messageFromError(error, '图片 API Key 清除失败'))
    } finally {
      setSaving(false)
    }
  }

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

  const onDiscoverAiModels = async () => {
    if (hasUnsavedConfigChanges || hasUnsavedApiKeyDraft) {
      setChatModelDiscoveryStatus('当前聊天 Provider 配置有未保存修改；请先保存聊天配置和密钥后再刷新模型。')
      return
    }
    setSaving(true)
    setChatModelDiscoveryStatus('聊天模型探测中')
    try {
      const result = await aiHttpApi.discoverAiModels()
      const nextActiveConfig = result.ok && result.code === 'ok'
        ? await loadAiConfig({ preserveDraft: true })
        : activeConfig
      setChatModelDiscovery(result)
      setChatModelDiscoveryStatus(`${formatModelDiscoveryStatus('聊天 Provider', result)} ${formatProviderModelCatalogMeta(nextActiveConfig.modelCatalog)}`.trim())
    } catch (error) {
      setChatModelDiscovery(null)
      setChatModelDiscoveryStatus(messageFromError(error, '聊天模型探测失败'))
    } finally {
      setSaving(false)
    }
  }

  const onDiscoverVisionModels = async () => {
    if (config.vision.mode !== 'override') {
      setVisionModelDiscoveryStatus('当前 Vision 跟随聊天模型；无需单独刷新模型列表。')
      return
    }
    if (hasUnsavedConfigChanges || hasUnsavedVisionApiKeyDraft) {
      setVisionModelDiscoveryStatus('当前 Vision Provider 配置有未保存修改；请先保存聊天 Provider 和 Vision 密钥后再刷新模型。')
      return
    }
    setSaving(true)
    setVisionModelDiscoveryStatus('Vision 模型探测中')
    try {
      const result = await aiHttpApi.discoverAiVisionModels()
      const nextActiveConfig = result.ok && result.code === 'ok'
        ? await loadAiConfig({ preserveDraft: true })
        : activeConfig
      setVisionModelDiscovery(result)
      setVisionModelDiscoveryStatus(`${formatModelDiscoveryStatus('Vision Provider', result)} ${formatProviderModelCatalogMeta(nextActiveConfig.vision.modelCatalog)}`.trim())
    } catch (error) {
      setVisionModelDiscovery(null)
      setVisionModelDiscoveryStatus(messageFromError(error, 'Vision 模型探测失败'))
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

  const onTest = async () => {
    setSaving(true)
    setConnectionStatus('测试中')
    setConnectionTestResult(null)
    try {
      const result = await aiHttpApi.testAiConnection()
      const nextActiveConfig = result.modelsProbe === 'ok'
        ? await loadAiConfig({ preserveDraft: true })
        : activeConfig
      setConnectionTestResult(result)
      const discovery = createChatModelDiscoveryFromConnectionTest(result)
      setChatModelDiscovery(discovery)
      setChatModelDiscoveryStatus(`${formatModelDiscoveryStatus('聊天 Provider', discovery)} ${formatProviderModelCatalogMeta(nextActiveConfig.modelCatalog)}`.trim())
      setConnectionStatus(formatConnectionStatus({
        result,
        hasUnsavedConfigChanges,
        hasUnsavedApiKeyDraft
      }))
    } catch (error) {
      setConnectionTestResult(null)
      setConnectionStatus(messageFromError(error, '连接失败'))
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

  const paneProps = {
    config,
    activeConfig,
    imageGenerationConfig,
    activeImageGenerationConfig,
    videoGenerationConfig,
    activeVideoGenerationConfig,
    hatchPetAgentConfig,
    activeHatchPetAgentConfig,
    hatchPetAgentConfigDirty,
    hatchPetAgentApiKeyDraft,
    hatchPetAgentStatus,
    hatchPetAgentCapabilityResult,
    personaProfile: personaMemory.personaProfile,
    memoryProfile: personaMemory.memoryProfile,
    personaDraft: personaMemory.personaDraft,
    providerConfigDirty: hasProviderConfigChanges(config, activeConfig),
    providerConfigChanges: getProviderConfigChanges(config, activeConfig),
    providerConfigValidationError: validateProviderConfig(config),
    connectionTestResult,
    chatModelDiscovery,
    chatModelDiscoveryStatus,
    visionModelDiscovery,
    visionModelDiscoveryStatus,
    imageProviderValidationError: validateImageProviderConfig(imageGenerationConfig),
    imageModelDiscovery,
    imageModelDiscoveryStatus,
    videoModelDiscovery,
    videoModelDiscoveryStatus,
    imageTransparencyCompatibilityHint: getImageTransparencyCompatibilityHint(imageGenerationConfig.model),
    saving,
    status,
    connectionStatus,
    visionStatus,
    imageStatus,
    imageHealthStatus,
    imageHealthResult,
    chatStatus,
    hasUnsavedConfigChanges,
    hasUnsavedApiKeyDraft,
    hasUnsavedVisionApiKeyDraft,
    hasUnsavedImageGenerationChanges,
    hasUnsavedImageApiKeyDraft,
    apiKeyDraft,
    setApiKeyDraft,
    visionApiKeyDraft,
    setVisionApiKeyDraft,
    imageApiKeyDraft,
    setImageApiKeyDraft,
    videoApiKeyDraft,
    setVideoApiKeyDraft,
    setHatchPetAgentApiKeyDraft,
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
    onChange: (partial: Partial<AiConfigViewState>) => setConfig((current) => ({ ...current, ...partial })),
    onChangeVision: (partial: Partial<VisionConfigViewState>) => setConfig((current) => {
      const shouldHydrateFromChat = partial.mode === 'override' && current.vision.mode !== 'override'
      const baseVision = shouldHydrateFromChat
        ? {
            ...current.vision,
            provider: current.provider,
            baseUrl: current.baseUrl,
            model: current.model
          }
        : current.vision
      return cloneAiConfig({
        ...current,
        vision: {
          ...baseVision,
          ...partial
        }
      })
    }),
    onChangeImageGeneration: (partial: Partial<ImageGenerationConfigViewState>) => setImageGenerationConfig((current) => cloneImageGenerationConfig({
      ...current,
      ...partial
    })),
    onChangeVideoGeneration: (partial: Partial<VideoGenerationConfigViewState>) => setVideoGenerationConfig((current) => cloneVideoGenerationConfig({
      ...current,
      ...partial
    })),
    onChangeHatchPetAgent: (partial: Partial<HatchPetAgentConfigView>) => setHatchPetAgentConfig((current) => cloneHatchPetAgentConfig({
      ...current,
      ...partial,
      ...(partial.configMode === 'override' && current.configMode !== 'override'
        ? { hasApiKey: activeHatchPetAgentConfig.configMode === 'override' && activeHatchPetAgentConfig.hasApiKey }
        : {}),
      budgets: {
        ...current.budgets,
        ...(partial.budgets || {})
      }
    })),
    onSave,
    onSaveHatchPetAgentConfig,
    onSaveHatchPetAgentApiKey,
    onClearHatchPetAgentApiKey,
    onCheckHatchPetAgentCapability,
    onSaveImageGeneration,
    onSaveVideoGeneration,
    onSavePersonaOverride: personaMemory.onSavePersonaOverride,
    onResetPersonaOverride: personaMemory.onResetPersonaOverride,
    onGeneratePersonaDraft: personaMemory.onGeneratePersonaDraft,
    onApplyGeneratedPersonaDraft: personaMemory.onApplyGeneratedPersonaDraft,
    onDismissGeneratedPersonaDraft: personaMemory.onDismissGeneratedPersonaDraft,
    onSaveBehavior: behaviorActions.onSaveBehavior,
    onSaveApiKey,
    onSaveVisionApiKey,
    onClearVisionApiKey,
    onSaveImageGenerationApiKey,
    onClearImageGenerationApiKey,
    onSaveVideoGenerationApiKey,
    onClearVideoGenerationApiKey,
    onCheckImageGenerationHealth,
    onDiscoverAiModels,
    onDiscoverVisionModels,
    onDiscoverImageGenerationModels,
    onDiscoverVideoGenerationModels,
    onTest,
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
