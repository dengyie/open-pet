// Provider health and Hatch-pet Agent readiness coordination for Creator workflows.
const {
  CREATOR_PROVIDER_HEALTH_CACHE_TTL_MS,
  createProviderHealthKey,
  normalizeText,
  withTimeout
} = require('./values')

const createCreatorReadiness = ({
  imageGenerationModelService,
  hatchPetAgentService,
  providerHealthTimeoutMs,
  nowMs,
  getActiveWorkflow
}) => {
  let providerHealthCache = null
  let providerHealthInFlight = null

  const getProviderHealthKey = () => createProviderHealthKey(
    imageGenerationModelService.getConfig(),
    imageGenerationModelService.getHealthCacheRevision?.()
  )

  const getProviderHealth = async ({ retryConfigChange = true, signal } = {}) => {
    signal?.throwIfAborted()
    const configKey = getProviderHealthKey()
    if (
      providerHealthCache?.key === configKey &&
      providerHealthCache.expiresAt > nowMs()
    ) {
      return providerHealthCache.result
    }
    if (providerHealthInFlight?.key === configKey) {
      const inFlight = providerHealthInFlight
      if (signal && signal !== inFlight.signal) {
        let onAbort
        try {
          const aborted = new Promise((_, reject) => {
            onAbort = () => reject(signal.reason)
            signal.addEventListener('abort', onAbort, { once: true })
          })
          return await Promise.race([inFlight.promise, aborted])
        } finally {
          signal.removeEventListener('abort', onAbort)
        }
      }
      try {
        return await inFlight.promise
      } catch (error) {
        if (!signal && inFlight.signal?.aborted) return getProviderHealth({ retryConfigChange })
        throw error
      }
    }

    const promise = (async () => {
      let result
      try {
        result = await withTimeout(
          imageGenerationModelService.checkHealth({ timeoutMs: providerHealthTimeoutMs, ...(signal ? { signal } : {}) }),
          providerHealthTimeoutMs,
          `Image Provider health check timed out after ${providerHealthTimeoutMs}ms`
        )
      } catch (error) {
        signal?.throwIfAborted()
        const message = normalizeText(error?.message || 'Provider health check failed')
        const isTimeout = /timed out/i.test(message)
        result = {
          ok: false,
          code: isTimeout ? 'health_check_timeout' : 'health_check_failed',
          message
        }
      }
      const currentConfigKey = getProviderHealthKey()
      if (currentConfigKey !== configKey) {
        if (retryConfigChange) return getProviderHealth({ retryConfigChange: false, signal })
        return {
          ok: false,
          code: 'provider_config_changed',
          message: 'Image Provider configuration changed during the health check; retry the request'
        }
      }
      if (result?.ok === true) {
        providerHealthCache = {
          key: configKey,
          result,
          expiresAt: nowMs() + CREATOR_PROVIDER_HEALTH_CACHE_TTL_MS
        }
      }
      return result
    })()
    const inFlight = { key: configKey, promise, signal }
    providerHealthInFlight = inFlight
    try {
      return await promise
    } finally {
      if (providerHealthInFlight === inFlight) providerHealthInFlight = null
    }
  }

  const getHatchPetStaticReadiness = () => {
    if (!hatchPetAgentService || typeof hatchPetAgentService.getGenerationReadiness !== 'function') {
      return {
        ok: false,
        code: 'hatch_pet_service_unavailable',
        message: 'Hatch Pet Agent readiness is unavailable'
      }
    }
    try {
      return hatchPetAgentService.getGenerationReadiness()
    } catch (error) {
      return {
        ok: false,
        code: 'hatch_pet_service_unavailable',
        message: normalizeText(error?.message || 'Hatch Pet Agent readiness check failed')
      }
    }
  }

  const getProviderHealthForState = async () => {
    const configKey = getProviderHealthKey()
    if (getActiveWorkflow?.() && providerHealthCache?.key === configKey) {
      return providerHealthCache.result
    }
    return getProviderHealth()
  }

  const checkHatchPetGenerationCapability = async (signal) => {
    const staticReadiness = getHatchPetStaticReadiness()
    if (!staticReadiness || staticReadiness.ok !== true) return staticReadiness
    if (typeof hatchPetAgentService.checkGenerationCapability !== 'function') {
      return {
        ...staticReadiness,
        ok: false,
        code: 'hatch_pet_service_unavailable',
        message: 'Hatch Pet Agent capability check is unavailable'
      }
    }
    try {
      return await hatchPetAgentService.checkGenerationCapability(signal ? { signal } : undefined)
    } catch (error) {
      signal?.throwIfAborted()
      return {
        ...staticReadiness,
        ok: false,
        code: 'hatch_pet_capability_check_failed',
        message: normalizeText(error?.message || 'Hatch Pet Agent capability check failed')
      }
    }
  }

  return {
    getProviderHealth,
    getProviderHealthForState,
    getHatchPetStaticReadiness,
    checkHatchPetGenerationCapability
  }
}

module.exports = { createCreatorReadiness }
