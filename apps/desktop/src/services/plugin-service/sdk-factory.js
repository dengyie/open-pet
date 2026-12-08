const { normalizeNetworkRequest, readLimitedResponseText, requestPluginNetwork } = require('../plugin-network-client')
const { SDK_REGISTERED_COMMANDS } = require('./constants')

/**
 * Create the restricted SDK factory exposed to in-process/sandboxed JS plugins.
 */
const createPluginSdkFactory = ({
  storageStore,
  getPluginConfig,
  assertPermission,
  petService,
  aiService,
  resolveAddress,
  pluginNetworkConnect,
  pluginNetworkTimeoutMs
}) => {
  const runPluginNetworkRequest = async (manifest, payload) => {
    assertPermission(manifest, 'network')
    const { url, request } = normalizeNetworkRequest(manifest, payload)
    const response = await requestPluginNetwork({
      manifest,
      url,
      request,
      resolveAddress,
      connect: pluginNetworkConnect,
      timeoutMs: pluginNetworkTimeoutMs
    })
    const text = await readLimitedResponseText(response)
    return {
      ok: Boolean(response.ok),
      status: response.status,
      url: response.url || url,
      headers: {
        'content-type': response.headers?.get?.('content-type') || ''
      },
      text
    }
  }

  const runPluginAiChat = async (manifest, payload = {}) => {
    assertPermission(manifest, 'ai:chat')
    if (!aiService?.chat) throw new Error('AI service is not available')
    const message = typeof payload === 'string' ? payload : payload.message
    const conversationId = typeof payload === 'object' && payload?.conversationId
      ? `plugin:${manifest.id}:${payload.conversationId}`
      : `plugin:${manifest.id}`
    return aiService.chat({ message, conversationId })
  }

  const createSdk = (plugin) => {
    const manifest = plugin.manifest
    const registeredCommands = {}

    return {
      [SDK_REGISTERED_COMMANDS]: () => registeredCommands,
      config: {
        get: (key) => {
          const config = getPluginConfig(manifest.id, plugin.configSchema)
          return key ? config[key] : { ...config }
        }
      },
      storage: storageStore.createSdkStorage(manifest, assertPermission),
      pet: {
        say: async (payload) => {
          assertPermission(manifest, 'pet:say')
          const normalizedPayload = typeof payload === 'string' ? { text: payload } : { ...payload }
          return petService.say({ ...normalizedPayload, source: `plugin:${manifest.id}`, sourceSurface: 'plugin-runtime' })
        },
        playAction: async (actionIdOrPayload) => {
          assertPermission(manifest, 'pet:action')
          const payload = typeof actionIdOrPayload === 'string'
            ? { actionId: actionIdOrPayload }
            : { ...actionIdOrPayload }
          return petService.playAction({ ...payload, source: `plugin:${manifest.id}` })
        },
        setEvent: async (payload) => {
          assertPermission(manifest, 'pet:event')
          return petService.setEvent({ ...payload, source: `plugin:${manifest.id}` })
        }
      },
      ai: {
        chat: async (payload) => runPluginAiChat(manifest, payload)
      },
      network: {
        fetch: async (url, options = {}) => runPluginNetworkRequest(manifest, { url, options })
      },
      commands: {
        register: (command) => {
          if (!command?.id) throw new Error('Plugin command id is required')
          if (typeof command.handler !== 'function') throw new Error(`Plugin command handler is required: ${command.id}`)
          registeredCommands[command.id] = command.handler
          return command.id
        }
      }
    }
  }

  return { createSdk }
}

module.exports = {
  createPluginSdkFactory
}
