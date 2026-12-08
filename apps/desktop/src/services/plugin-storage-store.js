const { hasOwn, cloneJsonValue, getJsonByteSize } = require('./plugin-json-utils')
const { getPluginStorageStats: computePluginStorageStats } = require('./plugin-service-state')

const STORAGE_KEY_PATTERN = /^[a-zA-Z0-9_.:-]{1,128}$/
const MAX_PLUGIN_STORAGE_BYTES = 64 * 1024
const MAX_PLUGIN_STORAGE_VALUE_BYTES = 16 * 1024

const assertStorageKey = (key) => {
  if (typeof key !== 'string' || !STORAGE_KEY_PATTERN.test(key)) {
    throw new Error('Plugin storage key must be 1-128 characters using letters, numbers, _, ., :, or -')
  }
}

const assertStorageValueSize = (value) => {
  const byteSize = getJsonByteSize(value)
  if (byteSize > MAX_PLUGIN_STORAGE_VALUE_BYTES) {
    throw new Error(`Plugin storage value exceeds ${MAX_PLUGIN_STORAGE_VALUE_BYTES} bytes`)
  }
  return byteSize
}

const assertStorageSize = (storage) => {
  const byteSize = getJsonByteSize(storage)
  if (byteSize > MAX_PLUGIN_STORAGE_BYTES) {
    throw new Error(`Plugin storage exceeds ${MAX_PLUGIN_STORAGE_BYTES} bytes`)
  }
  return byteSize
}

/**
 * Create per-plugin key-value storage operations backed by persisted settings.
 */
const createPluginStorageStore = ({
  settingsService,
  getPluginDefinition = null,
  listPlugins = null,
  appendLog = () => {}
} = {}) => {
  if (!settingsService) throw new Error('settingsService is required')

  const getStorageMap = () => settingsService.get().plugins?.storage || {}

  const getPluginStorage = (pluginId) => cloneJsonValue(getStorageMap()[pluginId] || {}, 'value')

  const savePluginStorage = (pluginId, storage) => {
    assertStorageSize(storage)
    const clonedStorage = cloneJsonValue(storage, 'value')
    const settings = settingsService.get()
    settingsService.save({
      ...settings,
      plugins: {
        ...(settings.plugins || {}),
        storage: {
          ...(settings.plugins?.storage || {}),
          [pluginId]: clonedStorage
        }
      }
    })
    return clonedStorage
  }

  const getPluginStorageStats = (pluginId) => computePluginStorageStats(pluginId, {
    getPluginStorage,
    getJsonByteSize
  })

  const getStorageValue = (pluginId, key, fallbackValue) => {
    const storage = getPluginStorage(pluginId)
    if (key == null) return storage
    assertStorageKey(key)
    return hasOwn(storage, key) ? cloneJsonValue(storage[key], 'value') : fallbackValue
  }

  const setStorageValue = (pluginId, key, value) => {
    assertStorageKey(key)
    const storage = getPluginStorage(pluginId)
    const nextValue = cloneJsonValue(value, 'value')
    assertStorageValueSize(nextValue)
    savePluginStorage(pluginId, { ...storage, [key]: nextValue })
    return nextValue
  }

  const removeStorageValue = (pluginId, key) => {
    assertStorageKey(key)
    const storage = getPluginStorage(pluginId)
    delete storage[key]
    savePluginStorage(pluginId, storage)
    return true
  }

  const clearPluginStorage = (pluginId) => {
    savePluginStorage(pluginId, {})
    return true
  }

  const clearStorage = (pluginId) => {
    if (typeof getPluginDefinition === 'function') {
      const plugin = getPluginDefinition(pluginId)
      if (!plugin) throw new Error(`Plugin not found: ${pluginId}`)
    }
    savePluginStorage(pluginId, {})
    appendLog({ pluginId, level: 'info', message: 'Plugin storage cleared' })
    return typeof listPlugins === 'function'
      ? listPlugins().find((candidate) => candidate.id === pluginId)
      : getPluginStorageStats(pluginId)
  }

  const createSdkStorage = (manifest, assertPermission) => ({
    get: async (key, fallbackValue) => {
      assertPermission(manifest, 'storage')
      return getStorageValue(manifest.id, key, fallbackValue)
    },
    set: async (key, value) => {
      assertPermission(manifest, 'storage')
      return setStorageValue(manifest.id, key, value)
    },
    remove: async (key) => {
      assertPermission(manifest, 'storage')
      return removeStorageValue(manifest.id, key)
    },
    clear: async () => {
      assertPermission(manifest, 'storage')
      return clearPluginStorage(manifest.id)
    }
  })

  return {
    getStorageMap,
    getPluginStorage,
    savePluginStorage,
    getPluginStorageStats,
    getStorageValue,
    setStorageValue,
    removeStorageValue,
    clearPluginStorage,
    clearStorage,
    createSdkStorage
  }
}

module.exports = {
  STORAGE_KEY_PATTERN,
  MAX_PLUGIN_STORAGE_BYTES,
  MAX_PLUGIN_STORAGE_VALUE_BYTES,
  assertStorageKey,
  assertStorageValueSize,
  assertStorageSize,
  createPluginStorageStore
}
