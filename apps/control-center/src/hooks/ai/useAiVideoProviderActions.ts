import { useState } from 'react'
import { aiTalkApi } from '../../features/ai/talk-api.ts'
import { normalizeProviderBaseUrl } from '../../lib/ai-provider-config.ts'
import { cloneVideoGenerationConfig, defaultVideoGenerationConfig } from '../../lib/defaults.ts'
import { messageFromError } from '../../lib/errors.ts'
import { formatProviderModelCatalogMeta } from '../../lib/provider-model-catalog.ts'
import type { UseAiVideoProviderActionsParams } from './aiPaneTypes.ts'
import type {
  ProviderModelDiscoveryResult,
  VideoGenerationConfigViewState
} from '@openpet/shared/src/openpet-contracts.ts'

/** Manages video generation provider configuration, API key actions, and model discovery. */
export function useAiVideoProviderActions({ setSaving, setStatus }: UseAiVideoProviderActionsParams) {
  const [videoGenerationConfig, setVideoGenerationConfig] = useState<VideoGenerationConfigViewState>(defaultVideoGenerationConfig)
  const [activeVideoGenerationConfig, setActiveVideoGenerationConfig] = useState<VideoGenerationConfigViewState>(defaultVideoGenerationConfig)
  const [videoApiKeyDraft, setVideoApiKeyDraft] = useState('')
  const [videoModelDiscovery, setVideoModelDiscovery] = useState<ProviderModelDiscoveryResult | null>(null)
  const [videoModelDiscoveryStatus, setVideoModelDiscoveryStatus] = useState('')

  const applyInitialVideoGenerationConfig = (loadedConfig: VideoGenerationConfigViewState) => {
    const nextConfig = cloneVideoGenerationConfig(loadedConfig)
    setVideoGenerationConfig(nextConfig)
    setActiveVideoGenerationConfig(nextConfig)
    return nextConfig
  }

  const loadVideoGenerationConfig = async ({ preserveDraft = false } = {}) => {
    const nextConfig = cloneVideoGenerationConfig(await aiTalkApi.getVideoConfig())
    setVideoGenerationConfig((current) => preserveDraft
      ? cloneVideoGenerationConfig({
          ...current,
          apiKeyRef: nextConfig.apiKeyRef,
          hasApiKey: nextConfig.hasApiKey,
          apiKeyPreview: nextConfig.apiKeyPreview,
          modelCatalog: nextConfig.modelCatalog
        })
      : nextConfig)
    setActiveVideoGenerationConfig(nextConfig)
    return nextConfig
  }

  const onChangeVideoGeneration = (partial: Partial<VideoGenerationConfigViewState>) => {
    setVideoGenerationConfig((current) => cloneVideoGenerationConfig({
      ...current,
      ...partial
    }))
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

  const mutateVideoApiKey = async ({
    successStatus,
    errorFallback,
    execute
  }: {
    successStatus: string
    errorFallback: string
    execute: () => Promise<{ hasApiKey: boolean; apiKeyPreview: string }>
  }) => {
    setSaving(true)
    try {
      const result = await execute()
      const apply = (current: VideoGenerationConfigViewState) => cloneVideoGenerationConfig({
        ...current,
        hasApiKey: result.hasApiKey,
        apiKeyPreview: result.apiKeyPreview
      })
      setVideoGenerationConfig(apply)
      setActiveVideoGenerationConfig(apply)
      setVideoApiKeyDraft('')
      setVideoModelDiscovery(null)
      setVideoModelDiscoveryStatus('')
      setStatus(successStatus)
    } catch (error) {
      setStatus(messageFromError(error, errorFallback))
    } finally {
      setSaving(false)
    }
  }

  const onSaveVideoGenerationApiKey = () => mutateVideoApiKey({
    successStatus: '视频 API Key 已保存',
    errorFallback: '视频 API Key 保存失败',
    execute: async () => {
      const key = videoApiKeyDraft.trim()
      if (!key) throw new Error('视频 API Key 不能为空')
      return aiTalkApi.saveVideoApiKey(key)
    }
  })

  const onClearVideoGenerationApiKey = () => mutateVideoApiKey({
    successStatus: '视频 API Key 已清除',
    errorFallback: '视频 API Key 清除失败',
    execute: () => aiTalkApi.clearVideoApiKey()
  })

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

  return {
    videoGenerationConfig,
    activeVideoGenerationConfig,
    videoApiKeyDraft,
    setVideoApiKeyDraft,
    videoModelDiscovery,
    videoModelDiscoveryStatus,
    applyInitialVideoGenerationConfig,
    onChangeVideoGeneration,
    onSaveVideoGeneration,
    onSaveVideoGenerationApiKey,
    onClearVideoGenerationApiKey,
    onDiscoverVideoGenerationModels
  }
}
