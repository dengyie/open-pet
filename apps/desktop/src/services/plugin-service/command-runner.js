const { usesCreatorVideoActionPipeline } = require('../../../../../examples/plugins/creator-studio/lib/video-provider-capabilities')
const { cloneJsonValue } = require('../plugin-json-utils')
const { runLocalPluginCommand } = require('../local-plugin-runner-client')
const { createPluginBridgeKey, createPluginBridgeRunId, createPluginBridgeToken } = require('../plugin-command-bridge-server')
const { runPluginCommandEntryProcess } = require('../plugin-command-runner')
const { ensurePluginCreatorDirs } = require('../plugin-creator-asset-import')
const { sanitizePluginCommandResultValue, sanitizePluginCommandText } = require('../plugin-runtime-safety')
const {
  SDK_REGISTERED_COMMANDS,
  CREATOR_STUDIO_PLUGIN_ID,
  createPluginServiceKey
} = require('./constants')

/**
 * Create the plugin command executor supporting official JS, sandboxed local JS,
 * and native command entry processes.
 */
const createPluginCommandExecutor = ({
  projectRoot,
  getPlugins,
  getEnabledMap,
  assertPluginAllowed,
  getPluginConfig,
  createSdk,
  readCreatorNativeApproval,
  captureCreatorApprovalGuard,
  assertNativeExecutionAllowed,
  getCommandEntry,
  resolveCommandCwd,
  commandRuntimeRegistry,
  commandRuntimes,
  commandBridgeRuntimes,
  commandBridgeServer,
  createPluginBridgeHandlers,
  spawnCommandProcess,
  stopRuntimeProcessWithFallback,
  resolveStopWaiter,
  appendLog,
  commandProcessTimeoutMs,
  getHatchPetAgentService,
  videoGenerationModelService,
  attachQueuedTriggerProposal
}) => {
  const runCommandEntryProcess = async ({ plugin, commandEntry, commandId, payload, config, beforeSpawn, signal }) => {
    const pluginId = plugin.manifest.id
    const runtimeKey = createPluginServiceKey(pluginId, commandId)
    commandRuntimeRegistry.assertNotActive(pluginId, commandId)
    const bridgeState = {
      importedActionIds: new Set()
    }
    return runPluginCommandEntryProcess({
      plugin,
      projectRoot,
      commandEntry,
      commandId,
      payload,
      config,
      runtimeKey,
      commandRuntimes,
      commandBridgeRuntimes,
      commandBridgeServer,
      createPluginBridgeRunId,
      createPluginBridgeToken,
      createPluginBridgeKey,
      createPluginBridgeHandlers: (targetPlugin, targetCommandId, bridgeRunId) => createPluginBridgeHandlers(targetPlugin, targetCommandId, bridgeRunId, bridgeState),
      createPluginCreatorDirs: ensurePluginCreatorDirs,
      cloneJsonValue,
      resolveCommandCwd,
      beforeSpawn: () => {
        beforeSpawn?.()
        commandRuntimeRegistry.assertNotActive(pluginId, commandId)
        if (pluginId === CREATOR_STUDIO_PLUGIN_ID && commandId === 'retry-action' &&
          typeof payload?.runId === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/.test(payload.runId)) {
          const hatchPetAgentService = getHatchPetAgentService()
          const retryScope = {
            runId: payload.runId,
            actionId: payload.actionId,
            retryId: `retry-${createPluginBridgeRunId()}`
          }
          bridgeState.actionImageRetry = hatchPetAgentService?.openActionImageRetry?.(retryScope)
          if (!usesCreatorVideoActionPipeline(videoGenerationModelService?.getConfig?.())) {
            bridgeState.actionEvaluatorRetry = hatchPetAgentService?.openActionEvaluatorRetry?.(retryScope)
          }
        }
      },
      signal,
      spawnCommandProcess,
      stopRuntimeProcessWithFallback,
      resolveStopWaiter,
      appendLog,
      commandProcessTimeoutMs,
      transformParsedResult: (parsedResult) => attachQueuedTriggerProposal({
        pluginId,
        commandId,
        parsedResult,
        importedActionIds: Array.from(bridgeState.importedActionIds)
      })
    })
  }

  const runCommand = async (pluginId, commandId, payload = {}, { signal } = {}) => {
    try {
      signal?.throwIfAborted()
      const plugin = getPlugins().find((candidate) => candidate.manifest.id === pluginId)
      if (!plugin) throw new Error(`Plugin not found: ${pluginId}`)
      assertPluginAllowed(plugin.manifest)
      if (!getEnabledMap()[pluginId]) throw new Error('Plugin is disabled')
      appendLog({ pluginId, commandId, level: 'info', message: 'Command started' })
      let result
      const sdk = createSdk(plugin)
      if (typeof plugin.activate === 'function') {
        const returnedCommands = plugin.activate(sdk) || {}
        const commands = {
          ...returnedCommands,
          ...(sdk[SDK_REGISTERED_COMMANDS]?.() || {})
        }
        const handler = commands[commandId]
        if (typeof handler !== 'function') throw new Error(`Plugin command not found: ${commandId}`)
        result = await handler(payload)
      } else if (plugin.mainPath) {
        result = await runLocalPluginCommand({
          plugin,
          sdk,
          commandId,
          payload,
          config: getPluginConfig(plugin.manifest.id, plugin.configSchema)
        })
      } else if (plugin.manifest.entries?.commands?.length) {
        const isCreator = pluginId === CREATOR_STUDIO_PLUGIN_ID
        const assertCreatorApprovalCurrent = captureCreatorApprovalGuard(pluginId)
        const approved = isCreator && readCreatorNativeApproval
          ? (await readCreatorNativeApproval(pluginId)) === true
          : undefined
        assertCreatorApprovalCurrent?.()
        assertNativeExecutionAllowed(plugin.manifest, approved)
        const commandEntry = getCommandEntry(plugin, commandId)
        result = await runCommandEntryProcess({
          plugin,
          commandEntry,
          commandId,
          payload,
          config: getPluginConfig(plugin.manifest.id, plugin.configSchema),
          beforeSpawn: assertCreatorApprovalCurrent,
          signal
        })
      } else {
        throw new Error('Plugin is not runnable')
      }
      result = sanitizePluginCommandResultValue(result)
      appendLog({ pluginId, commandId, level: 'info', message: 'Command completed' })
      return result
    } catch (error) {
      if (signal?.aborted || error?.openpetLogged) throw error
      const sanitizedMessage = sanitizePluginCommandText(error?.message || 'Command failed')
      if (error && typeof error === 'object') error.message = sanitizedMessage
      appendLog({
        pluginId,
        commandId,
        level: 'error',
        message: sanitizedMessage
      })
      throw error
    }
  }

  return { runCommand }
}

module.exports = {
  createPluginCommandExecutor
}
