const crypto = require('crypto')
const { normalizeProviderResponseLimits } = require('./provider-response-limits.cjs')
const { connectPinnedHttps } = require('./plugin-network-client.cjs')
const {
  createSavedProviderModelCatalog,
  getScopedProviderModelCatalog
} = require('./provider-model-catalog.cjs')
const {
  assertProviderConfigPayload,
  assertProviderBaseUrl,
  createProviderOperationDetails,
  findOwnerFieldOverrides,
  sanitizeProviderBaseUrlForDisplay,
  validateProviderConfigInput
} = require('./provider-owner-policy.cjs')
const {
  DEFAULT_CONFIG,
  PROVIDER_GENERATION_TIMEOUT_MS,
  REQUESTED_PROVIDER_OUTPUT_COUNT,
  VERIFIED_CREATOR_WORKFLOW_IMAGE_MODELS,
  createAbortError,
  createCreatorWorkflowModelPolicy,
  createProviderModelAttempt,
  getConfigLogDetails,
  getMaxConcurrentJobs,
  getUrlHost,
  isPlainObject,
  isVerifiedCreatorWorkflowImageModel,
  maskSecret,
  normalizeConfig,
  normalizeImageModelCapabilityKey,
  normalizeImageTraceContext,
  normalizeProviderOutputCount,
  normalizeProviderPromptVariants,
  normalizeTimeoutMs,
  resolveImageRuntimeConfig,
  sanitizeErrorMessage,
  shouldTryFallbackImageModel,
  toPersistedConfig
} = require('./image-generation/config-and-url.cjs')
const {
  assertExactlyOneReferenceImage,
  ensureInsideDataDir,
  normalizeReferenceImages
} = require('./image-generation/reference-transport.cjs')
const {
  executeProviderImageRequest,
  probeProviderModels
} = require('./image-generation/provider-requests.cjs')

const createImageGenerationModelService = ({
  settingsService,
  secretService,
  fetchImpl = globalThis.fetch,
  resolveImageUrlAddress,
  connectImageUrl = connectPinnedHttps,
  now = () => new Date(),
  nowMs = () => Date.now(),
  appLogService,
  idFactory = () => crypto.randomUUID(),
  providerGenerationTimeoutMs,
  cloudGenerationTimeoutMs,
  providerResponseLimits = {},
  canPersistModelCatalog = () => true,
  awaitPersistence = false
} = {}) => {
  if (!settingsService) throw new Error('settingsService is required')
  if (!secretService) throw new Error('secretService is required')

  let activeProviderJobs = 0
  let healthCacheRevision = 0
  let runtimeModelCatalog
  const queuedProviderJobs = []
  const responseLimits = normalizeProviderResponseLimits(providerResponseLimits)

  const getStoredConfig = () => normalizeConfig(settingsService.get().models?.imageGeneration)
  const getStoredImageGenerationState = () => (
    isPlainObject(settingsService.get().models?.imageGeneration)
      ? settingsService.get().models.imageGeneration
      : {}
  )
  const scopeModelCatalog = (config, catalog) => (
    getScopedProviderModelCatalog({
      capability: 'image',
      provider: config.provider,
      baseUrl: config.baseUrl,
      catalog,
      secrets: [secretService.getSecretValue(config.apiKeyRef)]
    })
  )
  const getCreatorModelCatalog = (config, savedCatalog) => (
    savedCatalog.source === 'none' &&
    !canPersistModelCatalog() &&
    runtimeModelCatalog?.revision === getHealthCacheRevision()
      ? scopeModelCatalog(config, runtimeModelCatalog.catalog)
      : savedCatalog
  )
  const getProviderTimeoutMs = (config) => Math.max(1, Number(cloudGenerationTimeoutMs ?? providerGenerationTimeoutMs ?? config.timeoutMs ?? PROVIDER_GENERATION_TIMEOUT_MS) || PROVIDER_GENERATION_TIMEOUT_MS)

  const recordLog = (entry) => {
    try {
      appLogService?.record?.({
        actor: 'system',
        scope: 'image-generation',
        ...entry
      })
    } catch (_) {
      // Diagnostics must never break the creator workflow.
    }
  }

  const createProviderJobRelease = () => {
    let released = false
    return () => {
      if (released) return
      released = true
      activeProviderJobs = Math.max(0, activeProviderJobs - 1)
      drainProviderQueue()
    }
  }

  function drainProviderQueue () {
    while (queuedProviderJobs.length) {
      const next = queuedProviderJobs[0]
      if (activeProviderJobs >= next.maxConcurrentJobs) return
      queuedProviderJobs.shift()
      activeProviderJobs += 1
      next.resolve(createProviderJobRelease())
    }
  }

  const acquireProviderJobSlot = async ({ config, requestId, signal }) => {
    if (signal?.aborted) throw createAbortError(signal.reason)
    const maxConcurrentJobs = getMaxConcurrentJobs(config)
    if (!queuedProviderJobs.length && activeProviderJobs < maxConcurrentJobs) {
      activeProviderJobs += 1
      return createProviderJobRelease()
    }

    const queuedAtMs = nowMs()
    recordLog({
      level: 'info',
      event: 'imageGeneration.provider.queue.waiting',
      message: 'Image Provider request is waiting for a concurrency slot',
      details: {
        requestId,
        provider: config.provider,
        model: config.model,
        activeProviderJobs,
        queuedProviderJobs: queuedProviderJobs.length + 1,
        maxConcurrentJobs
      }
    })

    return await new Promise((resolve, reject) => {
      const queued = {
        maxConcurrentJobs,
        abortListener: null,
        resolve: (release) => {
          if (queued.abortListener) signal?.removeEventListener('abort', queued.abortListener)
          recordLog({
            level: 'info',
            event: 'imageGeneration.provider.queue.acquired',
            message: 'Image Provider request acquired a concurrency slot',
            details: {
              requestId,
              provider: config.provider,
              model: config.model,
              waitMs: nowMs() - queuedAtMs,
              activeProviderJobs,
              queuedProviderJobs: queuedProviderJobs.length,
              maxConcurrentJobs
            }
          })
          resolve(release)
        }
      }
      if (signal) {
        queued.abortListener = () => {
          const index = queuedProviderJobs.indexOf(queued)
          if (index !== -1) queuedProviderJobs.splice(index, 1)
          signal.removeEventListener('abort', queued.abortListener)
          reject(createAbortError(signal.reason))
        }
        signal.addEventListener('abort', queued.abortListener, { once: true })
      }
      queuedProviderJobs.push(queued)
      drainProviderQueue()
    })
  }

  const saveStoredConfig = (config) => {
    const settings = settingsService.get()
    const saved = settingsService.save({
      ...settings,
      models: {
        ...(isPlainObject(settings.models) ? settings.models : {}),
        imageGeneration: config
      }
    })
    return awaitPersistence ? Promise.resolve(saved) : saved
  }

  const persistModelCatalog = (config, models, revision) => {
    const nextCatalog = createSavedProviderModelCatalog({
      capability: 'image',
      provider: config.provider,
      baseUrl: config.baseUrl,
      models,
      fetchedAt: now().toISOString(),
      secrets: [secretService.getSecretValue(config.apiKeyRef)]
    })
    if (!canPersistModelCatalog()) {
      if (revision === getHealthCacheRevision() && scopeModelCatalog(getStoredConfig(), nextCatalog).source !== 'none') {
        runtimeModelCatalog = { catalog: nextCatalog, revision }
      }
      return nextCatalog
    }
    const current = getStoredImageGenerationState()
    const saved = saveStoredConfig({
      ...toPersistedConfig(current),
      modelCatalog: nextCatalog
    })
    return awaitPersistence ? Promise.resolve(saved).then(() => nextCatalog) : nextCatalog
  }

  const getHealthCacheRevision = () => {
    const secretRevision = secretService.getSecretRevision?.(getStoredConfig().apiKeyRef)
    return secretRevision === undefined ? healthCacheRevision : `${healthCacheRevision}:${secretRevision}`
  }

  const getConfig = () => {
    const config = getStoredConfig()
    const modelCatalog = scopeModelCatalog(config, getStoredImageGenerationState().modelCatalog)
    const secretValue = secretService.getSecretValue(config.apiKeyRef)
    return {
      ...config,
      baseUrl: sanitizeProviderBaseUrlForDisplay(config.baseUrl),
      hasApiKey: Boolean(secretValue),
      apiKeyPreview: maskSecret(secretValue),
      apiKeyLabel: 'Image API Key',
      modelCatalog,
      creatorWorkflowModelPolicy: createCreatorWorkflowModelPolicy({
        config,
        catalog: getCreatorModelCatalog(config, modelCatalog)
      })
    }
  }

  const saveConfig = (partialConfig) => {
    assertProviderConfigPayload(partialConfig, 'Image Provider')
    const current = getStoredConfig()
    const requestId = idFactory()
    const currentState = getStoredImageGenerationState()
    const ownerFieldOverrides = Object.hasOwn(partialConfig, 'apiKeyRef') && partialConfig.apiKeyRef !== current.apiKeyRef
      ? ['apiKeyRef']
      : []
    if (ownerFieldOverrides.length) {
      recordLog({
        scope: 'image-generation-settings',
        level: 'warn',
        event: 'imageGeneration.settings.owner-fields.rejected',
        message: 'Image Provider owner-controlled config fields were rejected',
        details: {
          ...createProviderOperationDetails({
            capability: 'image',
            operation: 'save-config',
            config: current,
            configSource: 'image',
            requestId,
            outcome: 'rejected'
          }),
          fields: ownerFieldOverrides
        }
      })
      throw new Error(`Image Provider owner-controlled fields cannot be changed: ${ownerFieldOverrides.join(', ')}`)
    }
    const validated = validateProviderConfigInput({
      provider: Object.hasOwn(partialConfig, 'provider') ? partialConfig.provider : current.provider,
      baseUrl: Object.hasOwn(partialConfig, 'baseUrl')
        ? partialConfig.baseUrl
        : sanitizeProviderBaseUrlForDisplay(current.baseUrl),
      model: Object.hasOwn(partialConfig, 'model') ? partialConfig.model : current.model,
      label: 'Image',
      allowedProviders: ['openai-compatible', 'openai']
    })
    const next = toPersistedConfig({
      ...current,
      ...(isPlainObject(partialConfig) ? partialConfig : {}),
      ...validated,
      apiKeyRef: current.apiKeyRef
    })
    next.modelCatalog = currentState.modelCatalog
    next.baseUrl = assertProviderBaseUrl(next.baseUrl)
    const saved = saveStoredConfig(next)
    const complete = () => {
      healthCacheRevision += 1
      recordLog({
        scope: 'image-generation-settings',
        level: 'info',
        event: 'imageGeneration.settings.saved',
        message: 'Image Provider settings saved',
        details: {
          ...createProviderOperationDetails({
            capability: 'image',
            operation: 'save-config',
            config: next,
            configSource: 'image',
            requestId,
            outcome: 'completed'
          }),
          ...getConfigLogDetails(next)
        }
      })
      return getConfig()
    }
    return awaitPersistence ? Promise.resolve(saved).then(complete) : complete()
  }

  const saveProviderApiKey = (apiKey) => {
    const config = getStoredConfig()
    const requestId = idFactory()
    const value = String(apiKey || '').trim()
    if (!value) throw new Error('Image Provider API Key 不能为空')
    const savedSecret = secretService.setSecret({
      id: config.apiKeyRef,
      value,
      label: 'Image API Key'
    })
    const complete = () => {
      healthCacheRevision += 1
      recordLog({
        scope: 'image-generation-settings',
        level: 'info',
        event: 'imageGeneration.settings.api-key.saved',
        message: 'Image Provider API key saved',
        details: {
          ...createProviderOperationDetails({
            capability: 'image',
            operation: 'save-secret',
            config,
            configSource: 'image',
            requestId,
            outcome: 'completed'
          }),
          ...getConfigLogDetails(config),
          apiKeyRef: config.apiKeyRef
        }
      })
      const saved = getConfig()
      return {
        apiKeyRef: saved.apiKeyRef,
        hasApiKey: saved.hasApiKey,
        apiKeyPreview: saved.apiKeyPreview
      }
    }
    return awaitPersistence ? Promise.resolve(savedSecret).then(complete) : complete()
  }

  const clearProviderApiKey = () => {
    const config = getStoredConfig()
    const requestId = idFactory()
    const deletedSecret = secretService.deleteSecret(config.apiKeyRef)
    const complete = () => {
      healthCacheRevision += 1
      recordLog({
        scope: 'image-generation-settings',
        level: 'info',
        event: 'imageGeneration.settings.api-key.cleared',
        message: 'Image Provider API key cleared',
        details: {
          ...createProviderOperationDetails({
            capability: 'image',
            operation: 'clear-secret',
            config,
            configSource: 'image',
            requestId,
            outcome: 'completed'
          }),
          ...getConfigLogDetails(config),
          apiKeyRef: config.apiKeyRef
        }
      })
      return {
        apiKeyRef: config.apiKeyRef,
        hasApiKey: false,
        apiKeyPreview: ''
      }
    }
    return awaitPersistence ? Promise.resolve(deletedSecret).then(complete) : complete()
  }

  const checkHealth = async (options = {}) => {
    const config = getStoredConfig()
    const revision = getHealthCacheRevision()
    let runtimeConfig = config
    const requestId = idFactory()
    const startedMs = nowMs()
    const timeoutMs = normalizeTimeoutMs(options?.timeoutMs, getProviderTimeoutMs(config))
    recordLog({
      level: 'info',
      event: 'imageGeneration.health.started',
      message: 'Image Provider health check started',
      details: {
        ...createProviderOperationDetails({
          capability: 'image',
          operation: 'health-check',
          config,
          configSource: 'image',
          requestId,
          outcome: 'started'
        }),
        requestId,
        provider: config.provider,
        model: config.model,
        baseUrlHost: getUrlHost(config.baseUrl),
        timeoutMs
      }
    })

    const completeHealth = (result, extraDetails = {}) => {
      recordLog({
        level: result.ok ? 'info' : 'error',
        event: result.ok ? 'imageGeneration.health.completed' : 'imageGeneration.health.failed',
        message: result.ok ? 'Image Provider health check completed' : 'Image Provider health check failed',
        details: {
          ...createProviderOperationDetails({
            capability: 'image',
            operation: 'health-check',
            config: runtimeConfig,
            configSource: 'image',
            requestId,
            outcome: result.ok ? 'completed' : 'failed'
          }),
          requestId,
          provider: runtimeConfig.provider,
          model: runtimeConfig.model,
          baseUrlHost: getUrlHost(config.baseUrl),
          durationMs: nowMs() - startedMs,
          errorCode: result.ok ? '' : result.code,
          timeoutMs,
          ...extraDetails
        }
      })
      return result
    }

    try {
      runtimeConfig = resolveImageRuntimeConfig(config)
      const baseUrl = assertProviderBaseUrl(runtimeConfig.baseUrl, 'Image Provider')
      const apiKey = secretService.getSecretValue(runtimeConfig.apiKeyRef)
      if (!apiKey) {
        return completeHealth({ ok: false, provider: config.provider, code: 'missing_api_key', message: 'Image generation API key is missing' })
      }
      const probe = await probeProviderModels({
        fetchImpl,
        baseUrl,
        apiKey,
        timeoutMs,
        timeoutMessage: `Image Provider health check timed out after ${timeoutMs}ms`,
        signal: options.signal,
        maxJsonBytes: responseLimits.imageJsonBytes
      })
      if (probe.kind === 'unavailable') {
        return completeHealth(
          {
            ok: true,
            provider: config.provider,
            code: 'provider_reachable_models_unavailable',
            message: probe.reason === 'http_status'
              ? 'Image Provider is reachable, but the optional /models probe is unavailable'
              : 'Image Provider is reachable, but the optional /models probe returned an unreadable or invalid response',
            modelsProbe: 'unavailable',
            availableModels: [],
            currentModelDiscovered: false
          },
          { status: probe.status, modelsProbe: 'unavailable' }
        )
      }
      if (probe.kind === 'http_error') {
        return completeHealth(
          {
            ok: false,
            provider: config.provider,
            code: probe.classifiedError.code,
            message: probe.classifiedError.message,
            modelsProbe: 'failed',
            availableModels: [],
            currentModelDiscovered: false
          },
          { status: probe.status, modelsProbe: 'failed' }
        )
      }
      await persistModelCatalog(runtimeConfig, probe.models, revision)
      return completeHealth(
        {
          ok: true,
          provider: config.provider,
          code: 'provider_healthy',
          message: 'Image Provider is reachable',
          modelsProbe: 'ok',
          availableModels: probe.models,
          currentModelDiscovered: probe.models.includes(config.model)
        },
        { status: probe.status, modelsProbe: 'ok', discoveredModelCount: probe.models.length }
      )
    } catch (error) {
      options.signal?.throwIfAborted()
      const errorMessage = sanitizeErrorMessage(error)
      const isTimeout = /health check timed out/i.test(errorMessage)
      return completeHealth(
        {
          ok: false,
          provider: config.provider,
          code: isTimeout ? 'health_check_timeout' : 'health_check_error',
          message: errorMessage,
          modelsProbe: isTimeout ? 'timed_out' : 'failed',
          availableModels: [],
          currentModelDiscovered: false
        },
        {
          modelsProbe: isTimeout ? 'timed_out' : 'failed',
          errorMessage
        }
      )
    }
  }

  const discoverModels = async () => {
    const config = getStoredConfig()
    const revision = getHealthCacheRevision()
    let runtimeConfig = config
    const requestId = idFactory()
    const startedMs = nowMs()
    let baseUrl = sanitizeProviderBaseUrlForDisplay(config.baseUrl)
    const timeoutMs = getProviderTimeoutMs(config)
    const hasApiKey = Boolean(secretService.getSecretValue(config.apiKeyRef))
    recordLog({
      level: 'info',
      event: 'imageGeneration.models.started',
      message: 'Image Provider model discovery started',
      details: {
        ...createProviderOperationDetails({
          capability: 'image',
          operation: 'discover-models',
          config,
          configSource: 'image',
          requestId,
          outcome: 'started'
        }),
        requestId,
        provider: config.provider,
        model: config.model,
        baseUrlHost: getUrlHost(baseUrl),
        timeoutMs
      }
    })

    const completeDiscovery = (result, extraDetails = {}) => {
      recordLog({
        level: result.ok ? 'info' : 'error',
        event: result.ok ? 'imageGeneration.models.completed' : 'imageGeneration.models.failed',
        message: result.ok ? 'Image Provider model discovery completed' : 'Image Provider model discovery failed',
        details: {
          ...createProviderOperationDetails({
            capability: 'image',
            operation: 'discover-models',
            config: runtimeConfig,
            configSource: 'image',
            requestId,
            outcome: result.ok ? 'completed' : 'failed'
          }),
          requestId,
          provider: runtimeConfig.provider,
          model: runtimeConfig.model,
          baseUrlHost: getUrlHost(baseUrl),
          durationMs: nowMs() - startedMs,
          errorCode: result.ok ? '' : result.code,
          modelCount: Array.isArray(result.models) ? result.models.length : 0,
          timeoutMs,
          ...extraDetails
        }
      })
      return result
    }

    try {
      runtimeConfig = resolveImageRuntimeConfig(config)
      baseUrl = assertProviderBaseUrl(runtimeConfig.baseUrl, 'Image Provider')
      const apiKey = secretService.getSecretValue(runtimeConfig.apiKeyRef)
      const baseResult = {
        provider: config.provider,
        baseUrl,
        model: config.model,
        hasApiKey
      }
      if (!apiKey) {
        return completeDiscovery({
          ok: false,
          ...baseResult,
          models: [],
          code: 'missing_api_key',
          message: 'Image generation API key is missing'
        })
      }
      const probe = await probeProviderModels({
        fetchImpl,
        baseUrl,
        apiKey,
        timeoutMs,
        timeoutMessage: `Image Provider model discovery timed out after ${timeoutMs}ms`,
        maxJsonBytes: responseLimits.imageJsonBytes
      })
      if (probe.kind === 'unavailable') {
        return completeDiscovery(
          {
            ok: true,
            ...baseResult,
            models: [],
            code: 'provider_reachable_models_unavailable',
            message: probe.reason === 'http_status'
              ? 'Image Provider is reachable, but the optional /models probe is unavailable'
              : 'Image Provider is reachable, but the optional /models probe returned an unreadable or invalid response'
          },
          { status: probe.status, modelsProbe: 'unavailable' }
        )
      }
      if (probe.kind === 'http_error') {
        return completeDiscovery(
          {
            ok: false,
            ...baseResult,
            models: [],
            code: probe.classifiedError.code,
            message: probe.classifiedError.message
          },
          { status: probe.status, modelsProbe: 'failed' }
        )
      }
      await persistModelCatalog(runtimeConfig, probe.models, revision)
      return completeDiscovery(
        {
          ok: true,
          ...baseResult,
          models: probe.models,
          code: 'ok',
          message: 'Image Provider model discovery succeeded'
        },
        { status: probe.status, modelsProbe: 'ok' }
      )
    } catch (error) {
      const errorMessage = sanitizeErrorMessage(error)
      const isTimeout = /model discovery timed out/i.test(errorMessage)
      return completeDiscovery({
        ok: false,
        provider: config.provider,
        baseUrl,
        model: config.model,
        hasApiKey,
        models: [],
        code: isTimeout ? 'model_discovery_timeout' : 'model_discovery_error',
        message: errorMessage
      }, {
        modelsProbe: isTimeout ? 'timed_out' : 'failed',
        errorMessage
      })
    }
  }

  const generateImage = async (request = {}, { runProviderAttempt = (operation) => operation() } = {}) => {
    const config = getStoredConfig()
    const requestId = idFactory()
    const ownerFieldOverrides = findOwnerFieldOverrides(request, {
      topLevel: ['provider', 'baseUrl', 'apiKeyRef', 'model']
    })
    if (ownerFieldOverrides.length) {
      recordLog({
        level: 'warn',
        event: 'imageGeneration.owner-fields.rejected',
        message: 'Image Provider owner-controlled request fields were rejected',
        details: {
          ...createProviderOperationDetails({
            capability: 'image',
            operation: 'generate',
            config,
            configSource: 'image',
            requestId,
            outcome: 'rejected'
          }),
          fields: ownerFieldOverrides
        }
      })
      throw new Error(`Image Provider owner-controlled fields cannot be changed: ${ownerFieldOverrides.join(', ')}`)
    }
    const {
      expectedModel,
      prompt,
      promptCompiler,
      promptVariants,
      output,
      constraints,
      timeoutMs,
      signal,
      traceContext,
      referenceImages = [],
      referenceDataDir,
      textToImage = false,
      outputCount = REQUESTED_PROVIDER_OUTPUT_COUNT
    } = request
    const requestedOutputCount = normalizeProviderOutputCount(outputCount)
    const normalizedTraceContext = normalizeImageTraceContext(traceContext)
    const recordRequestLog = (entry) => recordLog({
      ...entry,
      details: {
        ...(entry.details || {}),
        traceContext: normalizedTraceContext
      }
    })
    const expectedModelKey = normalizeImageModelCapabilityKey(expectedModel)
    const configuredModelKey = normalizeImageModelCapabilityKey(config.model)
    if (expectedModelKey && expectedModelKey !== configuredModelKey) {
      const error = new Error('Image Provider model configuration changed; recompile the image prompt for the current Host model')
      error.code = 'image_model_configuration_changed'
      throw error
    }
    let normalizedReferenceImages
    if (textToImage === true) {
      if (!Array.isArray(referenceImages) || referenceImages.length !== 0) {
        throw new Error('Text-to-image requests cannot contain reference images')
      }
      normalizedReferenceImages = []
    } else {
      assertExactlyOneReferenceImage(referenceImages)
      normalizedReferenceImages = await normalizeReferenceImages(referenceImages, {
        dataDir: referenceDataDir || output?.dataDir
      })
      assertExactlyOneReferenceImage(normalizedReferenceImages)
    }
    const variants = normalizeProviderPromptVariants({
      variants: promptVariants,
      prompt,
      promptCompiler,
      constraints,
      model: config.model
    })
    const variantByModel = new Map(variants.map((variant) => [
      normalizeImageModelCapabilityKey(variant.model),
      variant
    ]))
    const primaryVariant = variantByModel.get(configuredModelKey)
    if (!primaryVariant) {
      throw new Error('Image Provider prompt variants do not include the current Host model')
    }
    const modelCatalog = scopeModelCatalog(config, getStoredImageGenerationState().modelCatalog)
    const workflowPolicy = createCreatorWorkflowModelPolicy({
      config,
      catalog: getCreatorModelCatalog(config, modelCatalog)
    })
    const candidateModels = [
      config.model,
      ...(Array.isArray(workflowPolicy.fallbackModels) ? workflowPolicy.fallbackModels : [])
    ]
    const candidateVariants = candidateModels
      .map((model) => variantByModel.get(normalizeImageModelCapabilityKey(model)))
      .filter(Boolean)
    const normalizedPromptCompiler = primaryVariant.promptCompiler
    const startedMs = nowMs()
    const { relativeDir, targetDir } = ensureInsideDataDir({
      dataDir: output?.dataDir,
      dataRelativeDir: output?.dataRelativeDir
    })

    recordRequestLog({
      level: 'info',
      event: 'imageGeneration.request.started',
      message: 'Image generation request started',
      details: {
        ...createProviderOperationDetails({
          capability: 'image',
          operation: 'generate',
          config,
          configSource: 'image',
          requestId,
          outcome: 'started'
        }),
        ...(normalizedPromptCompiler || {}),
        requestId,
        provider: config.provider,
        model: config.model,
        width: primaryVariant.constraints.width,
        height: primaryVariant.constraints.height,
        requestedTransparent: Boolean(primaryVariant.constraints.transparent),
        referenceImageCount: normalizedReferenceImages.length,
        ...(textToImage === true ? {} : { multipartImageField: 'image' }),
        requestedOutputCount
      }
    })

    let releaseProviderJobSlot = null
    try {
      releaseProviderJobSlot = await acquireProviderJobSlot({ config, requestId, signal })
      const totalTimeoutMs = normalizeTimeoutMs(timeoutMs, getProviderTimeoutMs(config))
      const deadlineMs = Date.now() + totalTimeoutMs
      const modelAttempts = []
      let result = null
      for (const [index, variant] of candidateVariants.entries()) {
        const remainingTimeoutMs = index === 0
          ? totalTimeoutMs
          : Math.max(1, deadlineMs - Date.now())
        const attemptStartedMs = Date.now()
        try {
          if (signal?.aborted) throw createAbortError(signal.reason)
          result = await runProviderAttempt(() => executeProviderImageRequest({
            config: { ...config, model: variant.model },
            prompt: variant.prompt,
            promptCompiler: variant.promptCompiler,
            targetDir,
            relativeDir,
            constraints: variant.constraints,
            requestId,
            timeoutMs: remainingTimeoutMs,
            defaultTimeoutMs: getProviderTimeoutMs(config),
            referenceImages: normalizedReferenceImages,
            textToImage: textToImage === true,
            outputCount: requestedOutputCount,
            traceContext: normalizedTraceContext,
            signal,
            secretService,
            fetchImpl,
            resolveImageUrlAddress,
            connectImageUrl,
            now,
            nowMs,
            responseLimits,
            recordLog
          }), { timeoutMs: remainingTimeoutMs })
          modelAttempts.push(createProviderModelAttempt({
            model: variant.model,
            ok: true,
            timeoutMs: remainingTimeoutMs,
            durationMs: Date.now() - attemptStartedMs,
            requestId,
            traceContext: normalizedTraceContext
          }))
          break
        } catch (error) {
          if (signal?.aborted) throw createAbortError(signal.reason)
          modelAttempts.push(createProviderModelAttempt({
            model: variant.model,
            ok: false,
            timeoutMs: remainingTimeoutMs,
            durationMs: Date.now() - attemptStartedMs,
            error: error?.message || error,
            errorCode: error?.code,
            httpStatus: error?.httpStatus,
            requestId,
            traceContext: normalizedTraceContext
          }))
          const hasFallback = index < candidateVariants.length - 1 && Date.now() < deadlineMs
          if (!hasFallback || !shouldTryFallbackImageModel(error)) {
            error.modelAttempts = modelAttempts
            throw error
          }
        }
      }
      if (!result) throw new Error('Image Provider generation exhausted all Host model candidates')
      result.modelAttempts = modelAttempts
      recordRequestLog({
        level: 'info',
        event: 'imageGeneration.request.completed',
        message: 'Image generation request completed',
        details: {
          ...createProviderOperationDetails({
            capability: 'image',
            operation: 'generate',
            config: { ...config, model: result.model },
            configSource: 'image',
            requestId,
            outcome: 'completed'
          }),
          requestId,
          provider: config.provider,
          model: result.model,
          durationMs: nowMs() - startedMs,
          outputCount: result.outputs?.length || 0
        }
      })
      return result
    } catch (error) {
      recordRequestLog({
        level: 'error',
        event: 'imageGeneration.request.failed',
        message: 'Image generation request failed',
        details: {
          ...createProviderOperationDetails({
            capability: 'image',
            operation: 'generate',
            config,
            configSource: 'image',
            requestId,
            outcome: 'failed'
          }),
          requestId,
          provider: config.provider,
          model: config.model,
          durationMs: nowMs() - startedMs,
          errorMessage: sanitizeErrorMessage(error)
        }
      })
      throw error
    } finally {
      releaseProviderJobSlot?.()
    }
  }

  return {
    getConfig,
    getHealthCacheRevision,
    saveConfig,
    saveProviderApiKey,
    clearProviderApiKey,
    checkHealth,
    discoverModels,
    generateImage
  }
}

module.exports = {
  DEFAULT_IMAGE_GENERATION_MODEL_CONFIG: DEFAULT_CONFIG,
  VERIFIED_CREATOR_WORKFLOW_IMAGE_MODELS,
  createCreatorWorkflowModelPolicy,
  isVerifiedCreatorWorkflowImageModel,
  createImageGenerationModelService
}
