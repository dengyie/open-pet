/**
 * Host-side Hatch-pet agent orchestrator: owns configuration, API key references,
 * capability checks, shadow planning runs, and delegates budget ledger & sprite
 * execution operations to cohesive helper modules under `./hatch-pet-agent/`.
 */

const crypto = require('crypto')
const {
  createHatchPetAgentPublicConfig,
  normalizeHatchPetAgentConfig,
  resolveHatchPetCompletionConfig,
  validateHatchPetDecision
} = require('./hatch-pet-agent-contracts')
const { reservePlannerCall } = require('./hatch-pet-agent-budget-ledger')
const { createHatchPetAgentStore } = require('./hatch-pet-agent-store')
const {
  CREATOR_STUDIO_PLUGIN_ID,
  HATCH_PET_API_KEY_REF,
  HATCH_PET_CAPABILITY_ATTEMPT_LIMIT,
  HATCH_PET_CAPABILITY_TIMEOUT_MS,
  HATCH_PET_CAPABILITY_TOOL_NAME,
  HATCH_PET_DECISION_TOOL_NAME,
  HATCH_PET_SHADOW_SYSTEM_PROMPT,
  HATCH_PET_SPRITE_PLAN_TOOL_NAME
} = require('./hatch-pet-agent/constants')
const {
  getCompletionCause,
  getStructuredRepairReason,
  isInvalidModelDecisionError,
  isPlainObject,
  isTransientStructuredProviderError,
  normalizeText,
  sanitizeErrorMessage
} = require('./hatch-pet-agent/provider-errors')
const {
  createCapabilityTool,
  createDecisionTool,
  createLegalDecisions,
  createSnapshotHash,
  sanitizeScope,
  sanitizeWorkflowEvidence
} = require('./hatch-pet-agent/tools-and-schemas')
const { createBudgetOperations } = require('./hatch-pet-agent/budget-ledger-store')
const { createSpriteOperations } = require('./hatch-pet-agent/sprite-operations')

const createHatchPetAgentService = ({
  aiService,
  settingsService,
  secretService,
  configuration = null,
  pluginService,
  appLogService = null,
  idFactory = () => crypto.randomUUID(),
  now = () => new Date().toISOString()
} = {}) => {
  if (!aiService?.completeStructuredTool) throw new Error('AiService structured completion is required')
  if (!configuration && (!settingsService?.get || !settingsService?.update)) throw new Error('SettingsService is required')
  if (!configuration && (!secretService?.getSecretValue || !secretService?.setSecret)) throw new Error('SecretService is required')
  if (!pluginService?.getPluginCreatorDataDir) throw new Error('PluginService Creator data directory is required')
  const activeRunControllers = new Map()

  const recordLog = (entry) => {
    try {
      appLogService?.record?.({
        actor: 'system',
        scope: 'hatch-pet-agent',
        ...entry
      })
    } catch (_) {
      // Diagnostics must never break creator workflows.
    }
  }

  const getStoredAiConfig = () => {
    if (configuration) return configuration.getAiConfig()
    const settings = settingsService.get()
    return isPlainObject(settings.ai) ? settings.ai : {}
  }

  const normalizeStoredConfig = (value) => ({
    ...normalizeHatchPetAgentConfig(value),
    apiKeyRef: HATCH_PET_API_KEY_REF
  })

  const getStoredConfig = (aiConfig = getStoredAiConfig()) => normalizeStoredConfig(aiConfig.hatchPet)

  const getEffectiveCompletionConfig = (aiConfig = getStoredAiConfig()) => {
    const resolved = resolveHatchPetCompletionConfig({
      aiConfig,
      hatchPetConfig: getStoredConfig(aiConfig)
    })
    return resolved.source === 'hatch-pet-override'
      ? { ...resolved, apiKeyRef: HATCH_PET_API_KEY_REF }
      : resolved
  }

  const hasEffectiveApiKey = (completionConfig = getEffectiveCompletionConfig()) => {
    if (configuration) return configuration.getConfig().hasApiKey === true
    return Boolean(secretService.getSecretValue(completionConfig.apiKeyRef))
  }

  const getConfig = () => {
    if (configuration) return configuration.getConfig()
    const aiConfig = getStoredAiConfig()
    const stored = getStoredConfig(aiConfig)
    const effective = getEffectiveCompletionConfig(aiConfig)
    return {
      ...createHatchPetAgentPublicConfig(stored, hasEffectiveApiKey(effective)),
      configSource: effective.source,
      effectiveProvider: effective.provider,
      effectiveBaseUrl: createHatchPetAgentPublicConfig({
        ...stored,
        baseUrl: effective.baseUrl
      }, false).baseUrl,
      effectiveModel: effective.model
    }
  }

  const getGenerationReadiness = () => {
    const aiConfig = getStoredAiConfig()
    const stored = getStoredConfig(aiConfig)
    const effective = getEffectiveCompletionConfig(aiConfig)
    const base = {
      enabled: stored.enabled === true,
      configSource: normalizeText(effective.source, 80),
      provider: normalizeText(effective.provider, 160),
      model: normalizeText(effective.model, 160)
    }
    if (!base.enabled) {
      return {
        ok: false,
        code: 'hatch_pet_disabled',
        message: 'Hatch-pet Agent 未启用',
        ...base
      }
    }
    if (!base.provider || !base.model) {
      return {
        ok: false,
        code: 'hatch_pet_model_missing',
        message: 'Hatch-pet Agent 的 Provider 或模型未配置',
        ...base
      }
    }
    if (!hasEffectiveApiKey(effective)) {
      return {
        ok: false,
        code: 'hatch_pet_api_key_missing',
        message: 'Hatch-pet Agent 的有效模型 API key 未配置',
        ...base
      }
    }
    return {
      ok: true,
      code: 'hatch_pet_ready',
      message: 'Hatch-pet Agent 配置已就绪',
      ...base
    }
  }

  const saveConfig = (partialConfig = {}) => {
    if (configuration) return configuration.saveConfig(partialConfig)
    settingsService.update((settings) => {
      const currentAi = isPlainObject(settings.ai) ? settings.ai : {}
      const currentConfig = normalizeStoredConfig(currentAi.hatchPet)
      const partial = isPlainObject(partialConfig) ? partialConfig : {}
      const publicCurrent = createHatchPetAgentPublicConfig(currentConfig, false)
      const nextBaseUrl = typeof partial.baseUrl === 'string' &&
        partial.baseUrl === publicCurrent.baseUrl &&
        partial.baseUrl !== currentConfig.baseUrl
        ? currentConfig.baseUrl
        : partial.baseUrl
      const nextConfig = normalizeStoredConfig({
        ...currentConfig,
        ...partial,
        ...(nextBaseUrl ? { baseUrl: nextBaseUrl } : {}),
        apiKeyRef: HATCH_PET_API_KEY_REF,
        budgets: {
          ...currentConfig.budgets,
          ...(isPlainObject(partial.budgets) ? partial.budgets : {})
        }
      })
      return {
        ...settings,
        ai: {
          ...currentAi,
          hatchPet: nextConfig
        }
      }
    })
    const config = getConfig()
    recordLog({
      level: 'info',
      event: 'hatch-pet.settings.saved',
      message: 'Hatch-pet agent settings saved',
      details: {
        enabled: config.enabled,
        executionMode: config.executionMode,
        configMode: config.configMode,
        provider: config.provider,
        model: config.model
      }
    })
    return config
  }

  const saveApiKey = (value) => {
    if (configuration) return configuration.saveApiKey(value)
    const apiKey = String(value || '').trim()
    if (!apiKey) throw new Error('Hatch-pet API Key 不能为空')
    secretService.setSecret({ id: HATCH_PET_API_KEY_REF, value: apiKey, label: 'Hatch Pet Agent API Key' })
    return {
      apiKeyRef: HATCH_PET_API_KEY_REF,
      hasApiKey: true,
      updatedAt: now()
    }
  }

  const clearApiKey = () => {
    if (configuration) return configuration.clearApiKey()
    secretService.deleteSecret?.(HATCH_PET_API_KEY_REF)
    return {
      apiKeyRef: HATCH_PET_API_KEY_REF,
      hasApiKey: false,
      updatedAt: now()
    }
  }

  const checkCapability = async ({ signal } = {}) => {
    const completionConfig = getEffectiveCompletionConfig()
    const startedAt = Date.now()
    const request = {
      configOverride: completionConfig,
      timeoutMs: HATCH_PET_CAPABILITY_TIMEOUT_MS,
      ...(signal ? { signal } : {}),
      messages: [
        {
          role: 'system',
          content: 'Return the required hatch_pet_capability_check tool call with supported=true and schemaVersion=1.'
        },
        { role: 'user', content: 'Check structured hatch-pet tool capability.' }
      ],
      tool: createCapabilityTool()
    }
    for (let attempt = 1; attempt <= HATCH_PET_CAPABILITY_ATTEMPT_LIMIT; attempt += 1) {
      signal?.throwIfAborted()
      try {
        const result = await aiService.completeStructuredTool(request)
        const supported = result.arguments?.supported === true && result.arguments?.schemaVersion === 1
        return {
          ok: supported,
          code: supported ? 'ok' : 'structured_tool_not_supported',
          message: supported
            ? 'Hatch-pet structured tool capability is available'
            : 'Configured model did not confirm structured tool capability',
          provider: result.provider,
          model: result.model,
          elapsedMs: Date.now() - startedAt
        }
      } catch (error) {
        signal?.throwIfAborted()
        if (attempt < HATCH_PET_CAPABILITY_ATTEMPT_LIMIT && isTransientStructuredProviderError(getCompletionCause(error))) {
          recordLog({
            level: 'warn',
            event: 'hatch-pet.capability.retrying',
            message: 'Retrying transient Hatch-pet capability failure',
            details: {
              attempt,
              maxAttempts: HATCH_PET_CAPABILITY_ATTEMPT_LIMIT,
              provider: normalizeText(completionConfig.provider, 160),
              model: normalizeText(completionConfig.model, 160),
              errorName: normalizeText(error?.name, 80),
              providerStatus: Math.max(0, Number(error?.providerStatus) || 0),
              providerCode: normalizeText(error?.providerCode || error?.cause?.code || error?.code, 80)
            }
          })
          continue
        }
        return {
          ok: false,
          code: 'capability_check_failed',
          message: sanitizeErrorMessage(error),
          provider: completionConfig.provider,
          model: completionConfig.model,
          elapsedMs: Date.now() - startedAt
        }
      }
    }
    throw new Error('Hatch-pet capability check exhausted its attempts')
  }

  const checkGenerationCapability = async ({ signal } = {}) => {
    const readiness = getGenerationReadiness()
    if (!readiness.ok) return readiness
    const capability = await checkCapability({ signal })
    return {
      ...readiness,
      ...capability,
      enabled: readiness.enabled,
      configSource: readiness.configSource,
      provider: normalizeText(capability.provider || readiness.provider, 160),
      model: normalizeText(capability.model || readiness.model, 160)
    }
  }

  const createStore = () => createHatchPetAgentStore({
    dataDir: pluginService.getPluginCreatorDataDir(CREATOR_STUDIO_PLUGIN_ID),
    now
  })

  const {
    getBudget,
    openActionEvaluatorRetry,
    openActionImageRetry,
    persistBudgetLedger,
    recordProviderCall,
    renewBudgetWindow,
    reserveProviderCall,
    resolveBudgetLedger
  } = createBudgetOperations({
    pluginService,
    getStoredConfig,
    recordLog
  })

  const { evaluateSprite, planSprite } = createSpriteOperations({
    aiService,
    pluginService,
    getStoredConfig,
    getEffectiveCompletionConfig,
    hasEffectiveApiKey,
    resolveBudgetLedger,
    persistBudgetLedger,
    recordLog
  })

  const requestDecision = async ({ snapshot, legalDecisions, completionConfig, repairReason = '', signal }) => {
    const messages = [
      { role: 'system', content: HATCH_PET_SHADOW_SYSTEM_PROMPT },
      ...(repairReason
        ? [{
            role: 'system',
            content: `The previous tool arguments were invalid: ${normalizeText(repairReason, 240)}. Return a corrected tool call.`
          }]
        : []),
      { role: 'user', content: JSON.stringify(snapshot) }
    ]
    const completion = await aiService.completeStructuredTool({
      messages,
      tool: createDecisionTool(),
      configOverride: completionConfig,
      timeoutMs: 60000,
      signal
    })
    return {
      completion,
      decision: validateHatchPetDecision(completion.arguments, { legalDecisions }),
      completionConfig
    }
  }

  const createShadowDecision = async ({
    runId,
    mode,
    userIntent,
    stage,
    scope = {},
    workflowEvidence = {},
    signal = null
  } = {}) => {
    const config = getStoredConfig()
    if (!config.enabled) {
      return {
        status: 'disabled',
        code: 'hatch_pet_disabled',
        message: 'Hatch-pet shadow planning is disabled',
        decision: null
      }
    }
    const runKey = normalizeText(runId, 128)
    let controller = null
    if (signal) {
      controller = null
    } else {
      controller = new AbortController()
      activeRunControllers.set(runKey, controller)
      signal = controller.signal
    }
    const clearActiveRun = () => {
      if (controller && activeRunControllers.get(runKey) === controller) activeRunControllers.delete(runKey)
    }
    let store = null
    const decisionId = idFactory()
    const legalDecisions = createLegalDecisions({ mode, stage })
    try {
      const completionConfig = getEffectiveCompletionConfig()
      if (!hasEffectiveApiKey(completionConfig)) {
        throw new Error('Hatch-pet API key is not configured')
      }
      store = createStore()
      const snapshot = {
        schemaVersion: 1,
        executionMode: 'shadow',
        run: {
          runId: normalizeText(runId, 128),
          mode: normalizeText(mode, 80),
          stage: normalizeText(stage, 80)
        },
        userIntent: normalizeText(userIntent, 2000),
        scope: sanitizeScope(scope),
        legalDecisions,
        modelCandidates: [],
        budgets: config.budgets,
        workflowEvidence: sanitizeWorkflowEvidence(workflowEvidence),
        previousAttempts: []
      }
      const snapshotHash = createSnapshotHash(snapshot)
      store.initializeRun({
        runId,
        configSnapshot: {
          executionMode: 'shadow',
          configMode: config.configMode,
          provider: completionConfig.provider,
          model: completionConfig.model,
          configSource: completionConfig.source,
          systemPromptVersion: config.systemPromptVersion
        },
        state: {
          mode: 'shadow',
          stage: normalizeText(stage, 80),
          status: 'planning',
          lastDecisionId: ''
        },
        budgets: config.budgets
      })
      const promptSnapshot = store.writePromptSnapshot({
        runId,
        promptId: decisionId,
        snapshot: {
          toolName: HATCH_PET_DECISION_TOOL_NAME,
          systemPromptVersion: config.systemPromptVersion,
          snapshotHash,
          snapshot
        }
      })

      // 影子 planner 的模型调用同样占用 planner 预算：不记账会让影子模式绕过
      // 上限，与 planSprite / evaluateSprite 记在同一账本上才能反映真实用量。
      // 每次调用前重读磁盘账本，避免覆盖 await 期间落盘的 Provider 记账。
      const reserveShadowPlannerCall = () => {
        const ledger = reservePlannerCall(resolveBudgetLedger({ runId, limits: config.budgets, preferPersisted: true }))
        persistBudgetLedger({ runId, ledger })
      }

      let requested
      reserveShadowPlannerCall()
      try {
        requested = await requestDecision({ snapshot, legalDecisions, completionConfig, signal })
      } catch (error) {
        const cause = getCompletionCause(error)
        if (!isInvalidModelDecisionError(cause)) throw error
        reserveShadowPlannerCall()
        requested = await requestDecision({
          snapshot,
          legalDecisions,
          completionConfig,
          signal,
          repairReason: getStructuredRepairReason(cause)
        })
      }

      const record = store.appendDecision({
        runId,
        decision: {
          decisionId,
          mode: 'shadow',
          stage: snapshot.run.stage,
          scope: requested.decision.scope,
          decision: requested.decision,
          resultCode: 'shadow-recorded',
          provider: requested.completion.provider,
          model: requested.completion.model,
          configSource: requested.completionConfig.source,
          elapsedMs: requested.completion.elapsedMs,
          promptSnapshotRelativePath: promptSnapshot.relativePath,
          snapshotHash
        }
      })
      store.writeState({
        runId,
        state: {
          version: 1,
          mode: 'shadow',
          stage: snapshot.run.stage,
          status: 'shadow-recorded',
          lastDecisionId: decisionId
        }
      })
      recordLog({
        level: 'info',
        event: 'hatch-pet.shadow.completed',
        message: 'Hatch-pet shadow decision recorded',
        details: {
          runId: snapshot.run.runId,
          decisionId,
          decision: requested.decision.decision,
          provider: requested.completion.provider,
          model: requested.completion.model
        }
      })
      return {
        status: 'shadow-recorded',
        code: 'shadow_recorded',
        message: 'Hatch-pet shadow decision recorded; fixed Creator Studio workflow continued',
        decisionId,
        decision: requested.decision,
        recordedAt: record.recordedAt
      }
    } catch (error) {
      if (error?.name === 'AbortError') {
        try {
          store?.writeState?.({ runId, state: { version: 1, mode: 'shadow', stage: normalizeText(stage, 80), status: 'canceled', lastDecisionId: decisionId } })
        } catch (_) {}
        throw error
      }
      // 预算耗尽与模型返回非法是两类不同的失败：分开上报，运维才能区分
      // "用满配额"和"模型不合规"。
      const budgetCode = String(error?.code || '')
      const resultCode = isInvalidModelDecisionError(getCompletionCause(error))
        ? 'invalid_model_decision'
        : (budgetCode.startsWith('hatch_pet_') && budgetCode.includes('budget') ? budgetCode : 'hatch_pet_shadow_failed')
      try {
        store?.appendDecision?.({
          runId,
          decision: {
            decisionId,
            mode: 'shadow',
            stage: normalizeText(stage, 80),
            decision: null,
            resultCode,
            publicSummary: sanitizeErrorMessage(error)
          }
        })
        store?.writeState?.({
          runId,
          state: {
            version: 1,
            mode: 'shadow',
            stage: normalizeText(stage, 80),
            status: 'shadow-failed',
            failureCode: resultCode,
            lastDecisionId: decisionId
          }
        })
      } catch (_) {
        // Shadow failure recording remains best-effort and non-blocking.
      }
      recordLog({
        level: 'warn',
        event: 'hatch-pet.shadow.failed',
        message: 'Hatch-pet shadow planning failed',
        details: {
          runId: normalizeText(runId, 128),
          decisionId,
          resultCode,
          errorMessage: sanitizeErrorMessage(error)
        }
      })
      return {
        status: 'shadow-failed',
        code: 'hatch_pet_shadow_failed',
        message: 'Hatch-pet shadow planning failed; fixed Creator Studio workflow continued',
        decisionId,
        decision: null
      }
    } finally {
      clearActiveRun()
    }
  }

  const cancelRun = (runId) => {
    const controller = activeRunControllers.get(normalizeText(runId, 128))
    if (!controller || controller.signal.aborted) return false
    controller.abort()
    return true
  }

  const getRunStatus = (runId) => {
    try {
      const store = createStore()
      const state = store.readState(runId)
      const decisions = store.listDecisions(runId)
      return {
        ok: true,
        runId: normalizeText(runId, 128),
        state,
        decisions: decisions.slice(-20)
      }
    } catch (error) {
      return {
        ok: false,
        runId: normalizeText(runId, 128),
        state: null,
        decisions: [],
        code: 'hatch_pet_run_status_unavailable',
        message: sanitizeErrorMessage(error)
      }
    }
  }

  return {
    getConfig,
    getGenerationReadiness,
    saveConfig,
    saveApiKey,
    clearApiKey,
    checkCapability,
    checkGenerationCapability,
    createShadowDecision,
    cancelRun,
    evaluateSprite,
    planSprite,
    openActionImageRetry,
    openActionEvaluatorRetry,
    recordProviderCall,
    renewBudgetWindow,
    reserveProviderCall,
    getBudget,
    getRunStatus
  }
}

module.exports = {
  __testInternals: {
    createCapabilityTool,
    createDecisionTool,
    createLegalDecisions,
    sanitizeScope,
    sanitizeWorkflowEvidence
  },
  HATCH_PET_CAPABILITY_TOOL_NAME,
  HATCH_PET_DECISION_TOOL_NAME,
  HATCH_PET_SPRITE_PLAN_TOOL_NAME,
  createHatchPetAgentService
}
