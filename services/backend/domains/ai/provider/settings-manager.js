import { createRequire } from 'node:module'
import {
  DEFAULT_HATCH_PET_AGENT_CONFIG,
  assertProviderConfigPayload,
  buildEffectiveVisionConfig,
  createHatchPetAgentPublicConfig,
  createProviderOperationDetails,
  findOwnerFieldOverrides,
  getCapabilitySecretRef,
  getConfigLogDetails,
  getScopedProviderModelCatalog,
  isPlainObject,
  mergeHatchPetConfigWithoutDisplayDowngrade,
  normalizeConfig,
  normalizeEndpointForLog,
  normalizeHatchPetAgentConfig,
  normalizeVisionConfig,
  sanitizeBaseUrlForDisplay,
  validateProviderConfigInput
} from './config-helpers.js'
import { normalizeConversationStore } from './history-store.js'

const require = createRequire(import.meta.url)
const { createSavedProviderModelCatalog } = require('../../../../../packages/shared/runtime/provider-model-catalog.cjs')

const createProviderSettingsManager = ({
  settingsService,
  secretService,
  conversationStore = null,
  historyLimit,
  createRequestId,
  recordLog
}) => {
  const getRawConfig = () => normalizeConfig(settingsService.get().ai)
  const getStoredAiState = () => (isPlainObject(settingsService.get().ai) ? settingsService.get().ai : {})

  const getModelCatalog = (config = getRawConfig(), storedState = getStoredAiState()) => (
    getScopedProviderModelCatalog({
      capability: 'chat',
      provider: config.provider,
      baseUrl: config.baseUrl,
      catalog: storedState.modelCatalog,
      secrets: [secretService.getSecretValue(config.apiKeyRef)]
    })
  )

  const persistScopedModelCatalog = ({ capability, config, models, catalogField }) => {
    const nextCatalog = createSavedProviderModelCatalog({
      capability,
      provider: config.provider,
      baseUrl: config.baseUrl,
      models,
      fetchedAt: new Date().toISOString(),
      secrets: [secretService.getSecretValue(config.apiKeyRef)]
    })
    const write = settingsService.update((settings) => {
      const currentAi = isPlainObject(settings.ai) ? settings.ai : {}
      return {
        ...settings,
        ai: {
          ...normalizeConfig(currentAi),
          conversations: normalizeConversationStore(currentAi.conversations, historyLimit),
          modelCatalog: catalogField === 'modelCatalog' ? nextCatalog : currentAi.modelCatalog,
          visionModelCatalog: catalogField === 'visionModelCatalog' ? nextCatalog : currentAi.visionModelCatalog
        }
      }
    })
    return write && typeof write.then === 'function' ? write.then(() => nextCatalog) : nextCatalog
  }

  const persistModelCatalog = (config, models) => (
    persistScopedModelCatalog({
      capability: 'chat',
      config,
      models,
      catalogField: 'modelCatalog'
    })
  )

  const persistVisionModelCatalog = (visionConfig, models) => (
    persistScopedModelCatalog({
      capability: 'vision',
      config: visionConfig,
      models,
      catalogField: 'visionModelCatalog'
    })
  )

  const getConfig = () => {
    const config = getRawConfig()
    const storedState = getStoredAiState()
    const hatchPetKeyRef = config.hatchPet.configMode === 'follow-chat'
      ? config.apiKeyRef
      : config.hatchPet.apiKeyRef
    return {
      ...config,
      baseUrl: sanitizeBaseUrlForDisplay(config.baseUrl),
      hasApiKey: Boolean(secretService.getSecretValue(config.apiKeyRef)),
      vision: buildEffectiveVisionConfig({ config, secretService, storedState }),
      hatchPet: createHatchPetAgentPublicConfig(
        config.hatchPet,
        Boolean(secretService.getSecretValue(hatchPetKeyRef))
      ),
      modelCatalog: getModelCatalog(config, storedState)
    }
  }

  const buildNextAiConfig = (settings, partialConfig) => {
    const currentAi = isPlainObject(settings?.ai) ? settings.ai : {}
    const editableConfig = {}
    for (const field of ['enabled', 'provider', 'baseUrl', 'model', 'systemPrompt', 'memory']) {
      if (Object.hasOwn(partialConfig, field)) editableConfig[field] = partialConfig[field]
    }
    const merged = {
      ...currentAi,
      ...editableConfig,
      behavior: currentAi.behavior,
      baseUrl: Object.hasOwn(editableConfig, 'baseUrl')
        ? editableConfig.baseUrl
        : sanitizeBaseUrlForDisplay(currentAi.baseUrl)
    }
    const submittedVision = isPlainObject(partialConfig.vision) ? partialConfig.vision : {}
    const editableVision = {}
    for (const field of ['mode', 'provider', 'baseUrl', 'model']) {
      if (Object.hasOwn(submittedVision, field)) editableVision[field] = submittedVision[field]
    }
    const nextVision = normalizeVisionConfig({
      ...(isPlainObject(currentAi.vision) ? currentAi.vision : {}),
      ...editableVision,
      baseUrl: Object.hasOwn(editableVision, 'baseUrl')
        ? editableVision.baseUrl
        : sanitizeBaseUrlForDisplay(currentAi.vision?.baseUrl)
    })
    const nextHatchPet = normalizeHatchPetAgentConfig({
      ...mergeHatchPetConfigWithoutDisplayDowngrade(
        currentAi.hatchPet,
        partialConfig?.hatchPet
      )
    })
    let nextAi = {
      ...normalizeConfig({
        ...merged,
        vision: nextVision,
        hatchPet: nextHatchPet
      }),
      conversations: conversationStore ? settings?.ai?.conversations : normalizeConversationStore(settings?.ai?.conversations, historyLimit),
      modelCatalog: currentAi.modelCatalog,
      visionModelCatalog: currentAi.visionModelCatalog
    }
    const validated = validateProviderConfigInput({
      provider: nextAi.provider,
      baseUrl: nextAi.baseUrl,
      model: nextAi.model,
      label: 'AI'
    })
    nextAi = { ...nextAi, ...validated }
    if (nextVision.mode === 'override') {
      const validatedVision = validateProviderConfigInput({
        provider: nextVision.provider,
        baseUrl: nextVision.baseUrl,
        model: nextVision.model,
        label: 'Vision'
      })
      nextAi.vision = {
        ...nextAi.vision,
        ...validatedVision,
        apiKeyRef: getCapabilitySecretRef('vision')
      }
    }
    const hatchPetUpdatedProviderFields = isPlainObject(partialConfig?.hatchPet)
      && ['provider', 'baseUrl', 'model'].some((field) => Object.hasOwn(partialConfig.hatchPet, field))
    if (nextHatchPet.configMode === 'override' || hatchPetUpdatedProviderFields) {
      const validatedHatchPet = validateProviderConfigInput({
        provider: nextHatchPet.provider,
        baseUrl: nextHatchPet.baseUrl,
        model: nextHatchPet.model,
        label: 'Hatch Pet'
      })
      nextAi.hatchPet = {
        ...nextAi.hatchPet,
        ...validatedHatchPet,
        apiKeyRef: DEFAULT_HATCH_PET_AGENT_CONFIG.apiKeyRef
      }
    }
    return nextAi
  }

  const saveConfig = (partialConfig) => {
    assertProviderConfigPayload(partialConfig, 'AI Provider')
    const requestId = createRequestId()
    const ownerFieldOverrides = findOwnerFieldOverrides(partialConfig, {
      topLevel: ['apiKeyRef'],
      nested: { vision: ['apiKeyRef'], hatchPet: ['apiKeyRef'] }
    })
    if (ownerFieldOverrides.length) {
      recordLog({
        scope: 'ai-settings',
        level: 'warn',
        event: 'ai.settings.owner-fields.rejected',
        message: 'AI Provider owner-controlled fields were rejected',
        details: {
          ...createProviderOperationDetails({
            capability: 'chat',
            operation: 'save-config',
            config: getRawConfig(),
            configSource: 'chat',
            requestId,
            outcome: 'rejected'
          }),
          fields: ownerFieldOverrides
        }
      })
      throw new Error(`AI Provider owner-controlled fields cannot be changed: ${ownerFieldOverrides.join(', ')}`)
    }

    let savedAi = null
    const write = typeof settingsService.update === 'function'
      ? settingsService.update((settings) => {
          savedAi = buildNextAiConfig(settings, partialConfig)
          return { ...settings, ai: savedAi }
        })
      : (() => {
          const settings = settingsService.get()
          savedAi = buildNextAiConfig(settings, partialConfig)
          return settingsService.save({ ...settings, ai: savedAi })
        })()
    const finishSave = () => {
      recordLog({
        scope: 'ai-settings',
        level: 'info',
        event: 'ai.settings.saved',
        message: 'AI provider settings saved',
        details: {
          ...createProviderOperationDetails({
            capability: 'chat',
            operation: 'save-config',
            config: savedAi,
            configSource: 'chat',
            requestId,
            outcome: 'completed'
          }),
          ...getConfigLogDetails(savedAi)
        }
      })
      return getConfig()
    }
    return write && typeof write.then === 'function' ? write.then(finishSave) : finishSave()
  }

  const saveApiKey = (value) => {
    const apiKey = String(value || '').trim()
    if (!apiKey) throw new Error('API Key 不能为空')
    const config = getRawConfig()
    const requestId = createRequestId()
    const updatedAt = new Date().toISOString()
    secretService.setSecret({ id: config.apiKeyRef, value: apiKey, label: 'AI API Key' })
    recordLog({
      scope: 'ai-settings',
      level: 'info',
      event: 'ai.settings.api-key.saved',
      message: 'AI provider API key saved',
      details: {
        ...createProviderOperationDetails({
          capability: 'chat',
          operation: 'save-secret',
          config,
          configSource: 'chat',
          requestId,
          outcome: 'completed'
        }),
        ...getConfigLogDetails(config),
        apiKeyRef: config.apiKeyRef,
        updatedAt
      }
    })
    return {
      apiKeyRef: config.apiKeyRef,
      hasApiKey: true,
      updatedAt
    }
  }

  const saveVisionApiKey = (value) => {
    const apiKey = String(value || '').trim()
    if (!apiKey) throw new Error('Vision API Key 不能为空')
    const config = getRawConfig()
    const visionConfig = normalizeVisionConfig(config.vision)
    const requestId = createRequestId()
    const updatedAt = new Date().toISOString()
    secretService.setSecret({ id: visionConfig.apiKeyRef, value: apiKey, label: 'Vision API Key' })
    recordLog({
      scope: 'ai-settings',
      level: 'info',
      event: 'ai.settings.vision-api-key.saved',
      message: 'Vision provider API key saved',
      details: {
        ...createProviderOperationDetails({
          capability: 'vision',
          operation: 'save-secret',
          config: visionConfig,
          configSource: 'vision-override',
          requestId,
          outcome: 'completed'
        }),
        provider: visionConfig.provider,
        model: visionConfig.model,
        endpoint: normalizeEndpointForLog(visionConfig.baseUrl),
        apiKeyRef: visionConfig.apiKeyRef,
        updatedAt
      }
    })
    return {
      apiKeyRef: visionConfig.apiKeyRef,
      hasApiKey: true,
      updatedAt
    }
  }

  const clearVisionApiKey = () => {
    const config = getRawConfig()
    const visionConfig = normalizeVisionConfig(config.vision)
    const requestId = createRequestId()
    secretService.deleteSecret?.(visionConfig.apiKeyRef)
    recordLog({
      scope: 'ai-settings',
      level: 'info',
      event: 'ai.settings.vision-api-key.cleared',
      message: 'Vision provider API key cleared',
      details: {
        ...createProviderOperationDetails({
          capability: 'vision',
          operation: 'clear-secret',
          config: visionConfig,
          configSource: 'vision-override',
          requestId,
          outcome: 'completed'
        }),
        provider: visionConfig.provider,
        model: visionConfig.model,
        endpoint: normalizeEndpointForLog(visionConfig.baseUrl),
        apiKeyRef: visionConfig.apiKeyRef
      }
    })
    return {
      apiKeyRef: visionConfig.apiKeyRef,
      hasApiKey: false
    }
  }

  const getEffectiveVisionConfig = () => {
    const config = getRawConfig()
    const storedState = getStoredAiState()
    return buildEffectiveVisionConfig({ config, secretService, storedState })
  }

  return {
    getRawConfig,
    getStoredAiState,
    getModelCatalog,
    persistModelCatalog,
    persistVisionModelCatalog,
    getConfig,
    saveConfig,
    saveApiKey,
    saveVisionApiKey,
    clearVisionApiKey,
    getEffectiveVisionConfig
  }
}

export {
  createProviderSettingsManager
}
