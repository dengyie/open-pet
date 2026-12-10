const fs = require('fs')
const { usesCreatorVideoActionPipeline } = require('../../../../../examples/plugins/creator-studio/lib/video-provider-capabilities')
const {
  ensurePluginCreatorDirs,
  resolvePluginAssetPath,
  resolvePluginDataPath,
  sanitizeCreatorModelReferenceImages,
  normalizeCreatorImageTraceContext
} = require('../plugin-creator-asset-import')
const { isAgentAwarenessHealthTarget } = require('../plugin-health-monitor')
const { IM_GATEWAY_PLUGIN_ID } = require('../plugin-im-gateway-support')
const { CREATOR_STUDIO_PLUGIN_ID } = require('./constants')

const recordProviderReservationOutcome = (hatchPetAgentService, reservation, runId, outcome) => {
  if (!reservation) return
  if (outcome.error) {
    const httpStatus = String(outcome.error?.message || '').match(/HTTP\s+(\d{3})/i)?.[1]
    hatchPetAgentService.recordProviderCall({
      runId,
      reservationId: reservation.reservationId,
      budgetLedger: reservation.budgetLedger,
      ok: false,
      code: httpStatus ? `http-${httpStatus}` : String(outcome.error?.code || 'provider-request-error').slice(0, 80)
    })
    return
  }
  hatchPetAgentService.recordProviderCall({
    runId,
    reservationId: reservation.reservationId,
    budgetLedger: reservation.budgetLedger,
    ok: true,
    code: 'ok',
    estimatedCost: outcome.result?.usage?.estimatedCostUsd ?? null
  })
}

const stripOwnerControlledModelFields = (payload = {}) => {
  const {
    backend: _ignoredBackend,
    provider: _ignoredProvider,
    baseUrl: _ignoredBaseUrl,
    apiKeyRef: _ignoredApiKeyRef,
    model: _ignoredModel,
    runId: rawRunId,
    ...providerPayload
  } = payload
  const ignoredOwnerFields = ['provider', 'baseUrl', 'apiKeyRef', 'model']
    .filter((field) => Object.hasOwn(payload, field))
  return {
    providerPayload,
    runId: String(rawRunId || '').trim(),
    ignoredOwnerFields
  }
}

const resolveEvaluateBoardInput = (manifest, payload = {}) => {
  const board = payload.board && typeof payload.board === 'object' ? payload.board : {}
  const boardPath = resolvePluginDataPath(manifest, board.relativePath)
  if (!fs.statSync(boardPath).isFile()) throw new Error('Creator hatch-pet review board must be a file')
  return {
    path: boardPath,
    relativePath: String(board.relativePath || ''),
    sha256: String(board.sha256 || ''),
    regions: Array.isArray(board.regions) ? board.regions : []
  }
}

/**
 * Create implementation handlers for plugin command and service bridge routes,
 * plus host-driven Creator sprite evaluation.
 */
const createPluginBridgeHandlerImplementations = ({
  petService,
  actionService,
  petPackService,
  aiTalkService,
  imageGenerationModelService,
  videoGenerationModelService,
  getHatchPetAgentService,
  getPluginDefinition,
  onPetPackActivated,
  creatorAssetImportSupport,
  appendLog,
  runCommand
}) => {
  const createPluginBridgeContext = () => {
    const snapshot = petService.getSnapshot?.() || {}
    const settings = snapshot.settings || {}
    const actions = snapshot.actions || {}
    return {
      petName: String(settings.name || 'OpenPet'),
      selectedPetId: String(settings.petPacks?.activePackId || 'legacy-cat'),
      currentActionId: String(actions.defaultAction || ''),
      personality: {
        tone: 'friendly',
        tags: ['companion', 'playful']
      }
    }
  }

  return {
    context: async (plugin, commandId) => {
      appendLog({ pluginId: plugin.manifest.id, commandId, level: 'info', message: 'Bridge context requested' })
      return { ok: true, context: createPluginBridgeContext() }
    },
    petSay: async (plugin, commandId, payload = {}) => {
      appendLog({ pluginId: plugin.manifest.id, commandId, level: 'info', message: 'Bridge pet.say invoked' })
      return {
        ok: true,
        result: petService.say({
          text: payload.text,
          ttlMs: payload.ttlMs,
          source: `plugin:${plugin.manifest.id}:bridge`,
          sourceSurface: 'plugin-bridge'
        })
      }
    },
    petAction: async (plugin, commandId, payload = {}) => {
      const actionId = String(payload.actionId || '')
      appendLog({
        pluginId: plugin.manifest.id,
        commandId,
        level: 'info',
        message: `Bridge pet.action invoked: ${actionId}`.slice(0, 240)
      })
      return {
        ok: true,
        result: petService.playAction({
          actionId,
          source: `plugin:${plugin.manifest.id}:bridge`
        })
      }
    },
    petEvent: async (plugin, commandId, payload = {}) => {
      const eventType = String(payload.type || '')
      appendLog({
        pluginId: plugin.manifest.id,
        commandId,
        level: 'info',
        message: `Bridge pet.event invoked: ${eventType}`.slice(0, 240)
      })
      return {
        ok: true,
        result: petService.setEvent({
          type: payload.type,
          message: payload.message,
          ttlMs: payload.ttlMs,
          source: `plugin:${plugin.manifest.id}:bridge`
        })
      }
    },
    petAttention: async (plugin, commandId, payload = {}) => {
      const serviceId = String(commandId || '').replace(/^service:/, '')
      if (!isAgentAwarenessHealthTarget({ pluginId: plugin.manifest.id, serviceId })) {
        throw new Error('pet:attention is reserved for the Agent Awareness service')
      }
      const allowedKeys = new Set(['sessionKey', 'status', 'eventId', 'ttlMs', 'activeTurn'])
      if (!payload || typeof payload !== 'object' || Array.isArray(payload) || Object.keys(payload).some((key) => !allowedKeys.has(key))) {
        throw new TypeError('Agent attention payload contains unsupported fields')
      }
      return {
        ok: true,
        result: petService.submitAttentionState({
          sessionKey: payload.sessionKey,
          status: payload.status,
          eventId: payload.eventId,
          ttlMs: payload.ttlMs,
          activeTurn: payload.activeTurn
        })
      }
    },
    creatorActionsRead: async (plugin, commandId) => {
      appendLog({ pluginId: plugin.manifest.id, commandId, level: 'info', message: 'Bridge creator.actions read invoked' })
      if (!actionService?.getPreviewConfig && !actionService?.getConfig) {
        throw new Error('Creator action read is not available')
      }
      const actions = actionService?.getPreviewConfig?.()
        || actionService?.getConfig?.()
        || { defaultAction: '', clickAction: '', actions: [] }
      return { ok: true, actions }
    },
    creatorActionsValidate: async (plugin, commandId, payload = {}) => {
      if (!actionService?.validateCreatorActionMutation) throw new Error('Creator action validation is not available')
      appendLog({ pluginId: plugin.manifest.id, commandId, level: 'info', message: 'Bridge creator.actions validate invoked' })
      return { ok: true, validation: actionService.validateCreatorActionMutation(payload) }
    },
    creatorActionsApply: async (plugin, commandId, payload = {}) => {
      if (!actionService?.applyCreatorActionMutation) throw new Error('Creator action apply is not available')
      appendLog({ pluginId: plugin.manifest.id, commandId, level: 'info', message: 'Bridge creator.actions apply invoked' })
      const actions = actionService.applyCreatorActionMutation(payload)
      return { ok: true, actions }
    },
    creatorTriggerProposalSubmit: async (plugin, commandId, bridgeRunId, payload = {}) => {
      if (!actionService?.submitTriggerProposal) throw new Error('Creator trigger proposal inbox is not available')
      appendLog({ pluginId: plugin.manifest.id, commandId, level: 'info', message: 'Bridge creator.trigger-proposals submit invoked' })
      const result = actionService.submitTriggerProposal({
        ...payload,
        sourcePluginId: plugin.manifest.id,
        sourceCommandId: commandId,
        sourceRunId: payload.sourceRunId || bridgeRunId
      })
      return { ok: true, proposal: result.proposal, actions: result.animations }
    },
    creatorPackManifestRead: async (plugin, commandId) => {
      if (!petPackService?.getActiveCreatorPackManifest) throw new Error('Creator pack manifest read is not available')
      appendLog({ pluginId: plugin.manifest.id, commandId, level: 'info', message: 'Bridge creator.pack-manifest read invoked' })
      return { ok: true, manifest: petPackService.getActiveCreatorPackManifest() }
    },
    creatorPackManifestValidate: async (plugin, commandId, payload = {}) => {
      if (!petPackService?.validateActiveCreatorPackManifestMutation) throw new Error('Creator pack manifest validation is not available')
      appendLog({ pluginId: plugin.manifest.id, commandId, level: 'info', message: 'Bridge creator.pack-manifest validate invoked' })
      return { ok: true, validation: petPackService.validateActiveCreatorPackManifestMutation(payload) }
    },
    creatorPackManifestApply: async (plugin, commandId, payload = {}) => {
      if (!petPackService?.applyActiveCreatorPackManifestMutation) throw new Error('Creator pack manifest apply is not available')
      appendLog({ pluginId: plugin.manifest.id, commandId, level: 'info', message: 'Bridge creator.pack-manifest apply invoked' })
      return { ok: true, manifest: petPackService.applyActiveCreatorPackManifestMutation(payload) }
    },
    creatorAssetsInspectFrames: (plugin, commandId, payload = {}) => (
      creatorAssetImportSupport.inspectFrames({ plugin, commandId, payload })
    ),
    creatorAssetsImportFrames: (plugin, commandId, bridgeState, payload = {}) => (
      creatorAssetImportSupport.importFrames({ plugin, commandId, payload, bridgeState })
    ),
    creatorAssetsPickFramesInspect: (plugin, commandId, payload = {}) => (
      creatorAssetImportSupport.pickFramesInspect({ plugin, commandId, payload })
    ),
    creatorAssetsPickFramesImport: (plugin, commandId, bridgeState, payload = {}) => (
      creatorAssetImportSupport.pickFramesImport({ plugin, commandId, payload, bridgeState })
    ),
    creatorPetPackInspectOutput: async (plugin, commandId, payload = {}) => {
      if (!petPackService?.inspectPackSource) throw new Error('Creator pet pack inspection is not available')
      const sourcePath = payload.dataRelativePath
        ? resolvePluginDataPath(plugin.manifest, payload.dataRelativePath)
        : resolvePluginAssetPath(plugin.manifest, payload.relativePath)
      appendLog({ pluginId: plugin.manifest.id, commandId, level: 'info', message: 'Bridge creator.pet-pack inspect-output invoked' })
      return { ok: true, inspection: await petPackService.inspectPackSource(sourcePath) }
    },
    creatorPetPackImportOutput: async (plugin, commandId, payload = {}) => {
      if (!petPackService?.importPack) throw new Error('Creator pet pack import is not available')
      const selectionId = String(payload.selectionId || '')
      appendLog({ pluginId: plugin.manifest.id, commandId, level: 'info', message: 'Bridge creator.pet-pack import-output invoked' })
      const expectedInstalledPackageHash = String(payload.expectedInstalledPackageHash || '')
      const imported = await petPackService.importPack(selectionId, { expectedInstalledPackageHash })
      const activated = payload.activate && imported?.pack?.id && petPackService?.setActivePack
        ? await petPackService.setActivePack(imported.pack.id)
        : null
      if (activated) {
        onPetPackActivated({
          pluginId: plugin.manifest.id,
          commandId,
          packId: imported.pack.id,
          imported,
          activated
        })
      }
      return { ok: true, imported, activated }
    },
    creatorModelSettingsRead: async (plugin, commandId) => {
      if (!imageGenerationModelService?.getConfig) throw new Error('Creator model settings are not available')
      appendLog({ pluginId: plugin.manifest.id, commandId, level: 'info', message: 'Bridge creator.model-settings read invoked' })
      const config = imageGenerationModelService.getConfig()
      const videoConfig = videoGenerationModelService?.getConfig?.() || null
      return {
        ok: true,
        config: {
          provider: config.provider,
          baseUrl: config.baseUrl,
          model: config.model,
          organization: config.organization,
          project: config.project,
          timeoutMs: config.timeoutMs,
          maxConcurrentJobs: config.maxConcurrentJobs,
          hasApiKey: config.hasApiKey,
          modelCatalog: config.modelCatalog,
          creatorWorkflowModelPolicy: config.creatorWorkflowModelPolicy,
          ...(videoConfig ? {
            videoGeneration: {
              provider: videoConfig.provider,
              baseUrl: videoConfig.baseUrl,
              model: videoConfig.model,
              timeoutMs: videoConfig.timeoutMs,
              maxConcurrentJobs: videoConfig.maxConcurrentJobs,
              hasApiKey: videoConfig.hasApiKey,
              modelCatalog: videoConfig.modelCatalog
            }
          } : {})
        }
      }
    },
    creatorModelHealthCheck: async (plugin, commandId) => {
      if (!imageGenerationModelService?.checkHealth) throw new Error('Creator model health check is not available')
      appendLog({ pluginId: plugin.manifest.id, commandId, level: 'info', message: 'Bridge creator.model-health-check invoked' })
      return { ok: true, result: await imageGenerationModelService.checkHealth({}) }
    },
    creatorModelImageGenerate: async (plugin, commandId, bridgeState, payload = {}, { signal } = {}) => {
      if (!imageGenerationModelService?.generateImage) throw new Error('Creator model image generation is not available')
      appendLog({ pluginId: plugin.manifest.id, commandId, level: 'info', message: 'Bridge creator.model-image-generate invoked' })
      const { providerPayload, runId, ignoredOwnerFields } = stripOwnerControlledModelFields(payload)
      if (ignoredOwnerFields.length) {
        appendLog({
          pluginId: plugin.manifest.id,
          commandId,
          level: 'warn',
          message: `Bridge ignored Provider owner-controlled fields: ${ignoredOwnerFields.join(', ')}`
        })
      }
      providerPayload.traceContext = normalizeCreatorImageTraceContext({
        runId,
        traceContext: payload.traceContext
      })
      const hatchPetAgentService = getHatchPetAgentService()
      const canAccountProviderCall = Boolean(
        plugin.manifest.id === CREATOR_STUDIO_PLUGIN_ID &&
        runId &&
        hatchPetAgentService?.reserveProviderCall &&
        hatchPetAgentService?.recordProviderCall
      )
      const matchesRetry = (retry) => canAccountProviderCall && retry?.runId === runId &&
        retry.actionId === providerPayload.traceContext.actionId
      const imageRetry = matchesRetry(bridgeState.actionImageRetry) ? bridgeState.actionImageRetry : null
      const evaluatorRetry = matchesRetry(bridgeState.actionEvaluatorRetry) ? bridgeState.actionEvaluatorRetry : null
      const canUseRetryAllowance = (imageRetry || evaluatorRetry) && !usesCreatorVideoActionPipeline(videoGenerationModelService?.getConfig?.())
      const actionImageRetry = canUseRetryAllowance ? imageRetry : null
      const actionEvaluatorRetry = canUseRetryAllowance ? evaluatorRetry : null
      const runProviderAttempt = async (operation, { timeoutMs } = {}) => {
        const reservation = canAccountProviderCall
          ? hatchPetAgentService.reserveProviderCall({
              runId,
              timeoutMs: Math.max(0, Number(timeoutMs) || 0),
              ...(actionImageRetry ? { actionImageRetry } : {}),
              ...(actionEvaluatorRetry ? { actionEvaluatorRetry } : {})
            })
          : null
        let result
        try {
          result = await operation()
        } catch (error) {
          recordProviderReservationOutcome(hatchPetAgentService, reservation, runId, { error })
          throw error
        }
        recordProviderReservationOutcome(hatchPetAgentService, reservation, runId, { result })
        return result
      }
      const generate = (options) => imageGenerationModelService.generateImage({
        ...providerPayload,
        signal,
        referenceImages: sanitizeCreatorModelReferenceImages(plugin.manifest, payload.referenceImages),
        output: {
          ...(payload.output || {}),
          dataDir: ensurePluginCreatorDirs(plugin.manifest).dataDir
        }
      }, options)
      const result = actionImageRetry
        ? await generate({ runProviderAttempt })
        : await runProviderAttempt(() => generate(), { timeoutMs: payload.timeoutMs })
      return { ok: true, result }
    },
    creatorModelVideoGenerate: async (plugin, commandId, payload = {}, { signal = null } = {}) => {
      if (!videoGenerationModelService?.generateVideo) throw new Error('Creator model video generation is not available')
      appendLog({ pluginId: plugin.manifest.id, commandId, level: 'info', message: 'Bridge creator.model-video-generate invoked' })
      const { providerPayload, runId } = stripOwnerControlledModelFields(payload)
      const hatchPetAgentService = getHatchPetAgentService()
      const canAccountProviderCall = Boolean(
        plugin.manifest.id === CREATOR_STUDIO_PLUGIN_ID &&
        payload.resumeTask === undefined &&
        runId &&
        hatchPetAgentService?.reserveProviderCall &&
        hatchPetAgentService?.recordProviderCall
      )
      const reservation = canAccountProviderCall
        ? hatchPetAgentService.reserveProviderCall({
            runId,
            timeoutMs: Math.max(0, Number(payload.timeoutMs) || 0)
          })
        : null
      let result
      try {
        result = await videoGenerationModelService.generateVideo({
          ...providerPayload,
          runId,
          signal,
          referenceImages: sanitizeCreatorModelReferenceImages(plugin.manifest, payload.referenceImages, {
            allowEmpty: Boolean(payload?.resumeTask)
          }),
          output: {
            ...(payload.output || {}),
            dataDir: ensurePluginCreatorDirs(plugin.manifest).dataDir
          }
        })
      } catch (error) {
        recordProviderReservationOutcome(hatchPetAgentService, reservation, runId, { error })
        throw error
      }
      recordProviderReservationOutcome(hatchPetAgentService, reservation, runId, { result })
      return { ok: true, result }
    },
    creatorHatchPetPlan: async (plugin, commandId, payload = {}, { signal = null } = {}) => {
      if (plugin.manifest.id !== CREATOR_STUDIO_PLUGIN_ID) throw new Error(`Plugin ${plugin.manifest.id} does not have Creator Studio hatch-pet planning ownership`)
      const hatchPetAgentService = getHatchPetAgentService()
      if (!hatchPetAgentService?.planSprite) throw new Error('Creator hatch-pet planning is not available')
      appendLog({ pluginId: plugin.manifest.id, commandId, level: 'info', message: 'Bridge creator.hatch-pet plan invoked' })
      return {
        ok: true,
        result: await hatchPetAgentService.planSprite({
          runId: String(payload.runId || ''),
          userIntent: String(payload.userIntent || ''),
          signal
        })
      }
    },
    creatorHatchPetEvaluate: async (plugin, commandId, bridgeState, payload = {}, { signal = null } = {}) => {
      if (plugin.manifest.id !== CREATOR_STUDIO_PLUGIN_ID) throw new Error(`Plugin ${plugin.manifest.id} does not have Creator Studio hatch-pet evaluation ownership`)
      const hatchPetAgentService = getHatchPetAgentService()
      if (!hatchPetAgentService?.evaluateSprite) throw new Error('Creator hatch-pet evaluation is not available')
      const board = resolveEvaluateBoardInput(plugin.manifest, payload)
      const actionEvaluatorRetry = !usesCreatorVideoActionPipeline(videoGenerationModelService?.getConfig?.())
        ? bridgeState.actionEvaluatorRetry : null
      appendLog({ pluginId: plugin.manifest.id, commandId, level: 'info', message: 'Bridge creator.hatch-pet evaluate invoked' })
      return {
        ok: true,
        result: await hatchPetAgentService.evaluateSprite({
          runId: String(payload.runId || ''),
          scope: String(payload.scope || ''),
          board,
          qa: payload.qa && typeof payload.qa === 'object' ? payload.qa : {},
          ...(actionEvaluatorRetry ? { actionEvaluatorRetry, finalPackageActionId: payload.finalPackageActionId } : {}),
          signal
        })
      }
    },
    creatorRepair: async (plugin, serviceId, { command, runId, actionId } = {}, { signal = null } = {}) => {
      if (plugin.manifest.id !== CREATOR_STUDIO_PLUGIN_ID || serviceId !== 'studio') {
        throw new Error(`Plugin ${plugin.manifest.id} does not have Creator Studio repair ownership`)
      }
      if (command !== 'retry-action' && command !== 'retry-identity') throw new Error('Invalid Creator repair command')
      if (typeof runId !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/.test(runId)) throw new Error('Invalid Creator repair run id')
      if (command === 'retry-action' && (typeof actionId !== 'string' || !/^[a-z][a-z-]*$/.test(actionId))) {
        throw new Error('Invalid Creator repair action id')
      }
      signal?.throwIfAborted()
      await getHatchPetAgentService()?.renewBudgetWindow?.({ runId, reason: command, force: true })
      signal?.throwIfAborted()
      const { result } = await runCommand(plugin.manifest.id, command, { runId, ...(command === 'retry-action' ? { actionId } : {}) }, { signal })
      return { ok: true, result }
    },
    aiChat: async (plugin, serviceId, payload = {}, { signal = null } = {}) => {
      if (!aiTalkService?.chatFromEntrypoint) throw new Error('AI talk service is not available')
      const message = typeof payload?.message === 'string' ? payload.message.trim() : ''
      const conversationKey = typeof payload?.conversationKey === 'string' ? payload.conversationKey.trim() : ''
      if (!message) throw new Error('AI chat message is empty')
      if (!conversationKey) throw new Error('AI chat conversationKey is required')
      if (conversationKey.length > 160 || !/^[A-Za-z0-9:_-]+$/.test(conversationKey)) {
        throw new Error('AI chat conversationKey is invalid')
      }
      appendLog({ pluginId: plugin.manifest.id, commandId: `service:${serviceId}`, level: 'info', message: 'Bridge ai.chat invoked' })
      const result = await aiTalkService.chatFromEntrypoint({
        message,
        conversationId: `plugin:${plugin.manifest.id}:service:${serviceId}:${conversationKey}`,
        entrypoint: plugin.manifest.id === IM_GATEWAY_PLUGIN_ID ? 'im-gateway' : 'plugin-service',
        requestId: typeof payload?.requestId === 'string' ? payload.requestId.trim().slice(0, 120) : '',
        signal
      })
      return {
        ok: true,
        result: {
          reply: typeof result?.reply === 'string' ? result.reply : '',
          requestId: typeof result?.requestId === 'string' ? result.requestId.slice(0, 120) : ''
        }
      }
    },
    runCreatorSpriteEvaluation: async (payload = {}, { signal } = {}) => {
      signal?.throwIfAborted()
      const hatchPetAgentService = getHatchPetAgentService()
      if (!hatchPetAgentService?.evaluateSprite) throw new Error('Creator hatch-pet evaluation is not available')
      const plugin = getPluginDefinition(CREATOR_STUDIO_PLUGIN_ID)
      if (!plugin) throw new Error('Creator Studio plugin is not available')
      const board = resolveEvaluateBoardInput(plugin.manifest, payload)
      return {
        ok: true,
        result: await hatchPetAgentService.evaluateSprite({
          runId: String(payload.runId || ''),
          scope: String(payload.scope || ''),
          board,
          qa: payload.qa && typeof payload.qa === 'object' ? payload.qa : {},
          signal
        })
      }
    }
  }
}

module.exports = {
  createPluginBridgeHandlerImplementations
}
