import { useState } from 'react'
import { aiHttpApi } from '../../features/ai/api.ts'
import { aiTalkApi } from '../../features/ai/talk-api.ts'
import { messageFromError } from '../../lib/errors.ts'
import {
  buildHatchPetAgentConfigSaveRequest,
  cloneHatchPetAgentConfig,
  defaultHatchPetAgentConfig
} from './formatters.ts'
import type { UseAiHatchSettingsActionsParams } from './aiPaneTypes.ts'
import type {
  HatchPetAgentCapabilityResult,
  HatchPetAgentConfigView
} from '@openpet/shared/src/openpet-contracts.ts'

/** Manages Hatch Pet Agent provider config, API key secret actions, and capability checks. */
export function useAiHatchSettingsActions({ setSaving }: UseAiHatchSettingsActionsParams) {
  const [hatchPetAgentConfig, setHatchPetAgentConfig] = useState<HatchPetAgentConfigView>(defaultHatchPetAgentConfig)
  const [activeHatchPetAgentConfig, setActiveHatchPetAgentConfig] = useState<HatchPetAgentConfigView>(defaultHatchPetAgentConfig)
  const [hatchPetAgentApiKeyDraft, setHatchPetAgentApiKeyDraft] = useState('')
  const [hatchPetAgentStatus, setHatchPetAgentStatus] = useState('')
  const [hatchPetAgentCapabilityResult, setHatchPetAgentCapabilityResult] = useState<HatchPetAgentCapabilityResult | null>(null)

  const applyInitialHatchPetAgentConfig = (loadedConfig: HatchPetAgentConfigView) => {
    const nextConfig = cloneHatchPetAgentConfig(loadedConfig)
    setHatchPetAgentConfig(nextConfig)
    setActiveHatchPetAgentConfig(nextConfig)
    return nextConfig
  }

  const loadHatchPetAgentConfig = async ({ preserveDraft = false } = {}) => {
    const nextConfig = cloneHatchPetAgentConfig(await aiHttpApi.getHatchPetAgentConfig())
    setHatchPetAgentConfig((current) => preserveDraft ? current : nextConfig)
    setActiveHatchPetAgentConfig(nextConfig)
    return nextConfig
  }

  const hatchPetAgentConfigDirty = JSON.stringify(buildHatchPetAgentConfigSaveRequest(hatchPetAgentConfig)) !==
    JSON.stringify(buildHatchPetAgentConfigSaveRequest(activeHatchPetAgentConfig))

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

  const mutateHatchApiKey = async ({
    pendingStatus,
    successStatus,
    errorFallback,
    execute
  }: {
    pendingStatus: string
    successStatus: string
    errorFallback: string
    execute: () => Promise<{ hasApiKey: boolean }>
  }) => {
    setSaving(true)
    setHatchPetAgentStatus(pendingStatus)
    try {
      const result = await execute()
      setHatchPetAgentApiKeyDraft('')
      await loadHatchPetAgentConfig({ preserveDraft: true })
      setHatchPetAgentConfig((current) => current.configMode === 'override'
        ? cloneHatchPetAgentConfig({ ...current, hasApiKey: result.hasApiKey })
        : current)
      setHatchPetAgentCapabilityResult(null)
      setHatchPetAgentStatus(successStatus)
    } catch (error) {
      setHatchPetAgentStatus(messageFromError(error, errorFallback))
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
    await mutateHatchApiKey({
      pendingStatus: '保存 Hatch Pet Agent API Key 中',
      successStatus: 'Hatch Pet Agent API Key 已保存',
      errorFallback: 'Hatch Pet Agent API Key 保存失败',
      execute: () => aiHttpApi.saveHatchPetAgentApiKey(apiKey)
    })
  }

  const onClearHatchPetAgentApiKey = () => mutateHatchApiKey({
    pendingStatus: '清除 Hatch Pet Agent API Key 中',
    successStatus: 'Hatch Pet Agent API Key 已清除',
    errorFallback: 'Hatch Pet Agent API Key 清除失败',
    execute: () => aiHttpApi.clearHatchPetAgentApiKey()
  })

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

  return {
    hatchPetAgentConfig,
    setHatchPetAgentConfig,
    activeHatchPetAgentConfig,
    hatchPetAgentConfigDirty,
    hatchPetAgentApiKeyDraft,
    setHatchPetAgentApiKeyDraft,
    hatchPetAgentStatus,
    hatchPetAgentCapabilityResult,
    applyInitialHatchPetAgentConfig,
    onSaveHatchPetAgentConfig,
    onSaveHatchPetAgentApiKey,
    onClearHatchPetAgentApiKey,
    onCheckHatchPetAgentCapability
  }
}
