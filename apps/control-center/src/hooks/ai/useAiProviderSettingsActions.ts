import { useRef, useState } from 'react'
import { aiHttpApi } from '../../features/ai/api.ts'
import {
  buildProviderConfigSavePayload,
  getProviderConfigChanges,
  hasProviderConfigChanges,
  validateProviderConfig
} from '../../lib/ai-provider-config.ts'
import { mergeSavedFields, shouldApplySaveResponse } from '../../lib/async-save-state.mjs'
import { cloneAiConfig, defaultAiConfig } from '../../lib/defaults.ts'
import { messageFromError } from '../../lib/errors.ts'
import { applySavedAiConfigState } from '../../lib/provider-config-state.ts'
import { formatProviderModelCatalogMeta } from '../../lib/provider-model-catalog.ts'
import {
  createChatModelDiscoveryFromConnectionTest,
  formatConnectionStatus,
  formatModelDiscoveryStatus
} from './formatters.ts'
import type { UseAiProviderSettingsActionsParams } from './aiPaneTypes.ts'
import type {
  AiConfigViewState,
  AiConnectionTestResult,
  ProviderModelDiscoveryResult,
  VisionConfigViewState
} from '@openpet/shared/src/openpet-contracts.ts'

/** Manages chat and vision provider configuration, API keys, model discovery, and connection tests. */
export function useAiProviderSettingsActions({
  setSaving,
  setStatus,
  loadPetChatState
}: UseAiProviderSettingsActionsParams) {
  const [config, setConfig] = useState<AiConfigViewState>(defaultAiConfig)
  const [activeConfig, setActiveConfig] = useState<AiConfigViewState>(defaultAiConfig)
  const [apiKeyDraft, setApiKeyDraft] = useState('')
  const [visionApiKeyDraft, setVisionApiKeyDraft] = useState('')
  const [connectionStatus, setConnectionStatus] = useState('')
  const [visionStatus, setVisionStatus] = useState('')
  const [connectionTestResult, setConnectionTestResult] = useState<AiConnectionTestResult | null>(null)
  const [chatModelDiscovery, setChatModelDiscovery] = useState<ProviderModelDiscoveryResult | null>(null)
  const [chatModelDiscoveryStatus, setChatModelDiscoveryStatus] = useState('')
  const [visionModelDiscovery, setVisionModelDiscovery] = useState<ProviderModelDiscoveryResult | null>(null)
  const [visionModelDiscoveryStatus, setVisionModelDiscoveryStatus] = useState('')
  const saveRevisionRef = useRef({ submitted: 0, applied: 0 })

  const applyInitialAiConfig = (loadedConfig: AiConfigViewState) => {
    const nextConfig = cloneAiConfig(loadedConfig)
    setConfig(nextConfig)
    setActiveConfig(nextConfig)
    return nextConfig
  }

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

  const saveProviderConfigDraft = async () => {
    const submittedConfig = cloneAiConfig(config)
    const submittedActiveConfig = cloneAiConfig(activeConfig)
    const revision = ++saveRevisionRef.current.submitted
    const validationError = validateProviderConfig(submittedConfig)
    if (validationError) throw new Error(validationError)
    const changedFields = getProviderConfigChanges(submittedConfig, submittedActiveConfig)
    const savedConfig = cloneAiConfig(await aiHttpApi.saveAiConfig(buildProviderConfigSavePayload(submittedConfig, submittedActiveConfig)))
    if (!shouldApplySaveResponse(revision, saveRevisionRef.current.applied)) {
      return { savedConfig, changedFields, applied: false }
    }
    saveRevisionRef.current.applied = revision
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

  const onChange = (partial: Partial<AiConfigViewState>) => {
    setConfig((current) => ({ ...current, ...partial }))
  }

  const onChangeVision = (partial: Partial<VisionConfigViewState>) => {
    setConfig((current) => {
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
    })
  }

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

  const mutateVisionApiKey = async ({
    pendingStatus,
    errorFallback,
    execute,
    formatSuccessStatus
  }: {
    pendingStatus: string
    errorFallback: string
    execute: () => Promise<{ apiKeyRef: string; hasApiKey: boolean; updatedAt?: string }>
    formatSuccessStatus: (result: { apiKeyRef: string; hasApiKey: boolean; updatedAt?: string }) => string
  }) => {
    setSaving(true)
    setVisionStatus(pendingStatus)
    try {
      const result = await execute()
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
      setVisionStatus(formatSuccessStatus(result))
    } catch (error) {
      setVisionStatus(messageFromError(error, errorFallback))
    } finally {
      setSaving(false)
    }
  }

  const onSaveVisionApiKey = () => mutateVisionApiKey({
    pendingStatus: '保存 Vision API Key 中',
    errorFallback: 'Vision API Key 保存失败',
    execute: async () => {
      const key = visionApiKeyDraft.trim()
      if (!key) throw new Error('Vision API Key 不能为空')
      return aiHttpApi.saveAiVisionApiKey(key)
    },
    formatSuccessStatus: (result) => (
      result.updatedAt ? `Vision API Key 已保存 · ${new Date(result.updatedAt).toLocaleString()}` : 'Vision API Key 已保存'
    )
  })

  const onClearVisionApiKey = () => mutateVisionApiKey({
    pendingStatus: '清除 Vision API Key 中',
    errorFallback: 'Vision API Key 清除失败',
    execute: () => aiHttpApi.clearAiVisionApiKey(),
    formatSuccessStatus: () => 'Vision API Key 已清除'
  })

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

  return {
    config,
    setConfig,
    activeConfig,
    apiKeyDraft,
    setApiKeyDraft,
    visionApiKeyDraft,
    setVisionApiKeyDraft,
    connectionStatus,
    visionStatus,
    connectionTestResult,
    chatModelDiscovery,
    chatModelDiscoveryStatus,
    visionModelDiscovery,
    visionModelDiscoveryStatus,
    hasUnsavedConfigChanges,
    hasUnsavedApiKeyDraft,
    hasUnsavedVisionApiKeyDraft,
    providerConfigDirty: hasUnsavedConfigChanges,
    providerConfigChanges: getProviderConfigChanges(config, activeConfig),
    providerConfigValidationError: validateProviderConfig(config),
    applyInitialAiConfig,
    onChange,
    onChangeVision,
    onSave,
    onSaveApiKey,
    onSaveVisionApiKey,
    onClearVisionApiKey,
    onDiscoverAiModels,
    onDiscoverVisionModels,
    onTest
  }
}
