const { IPC } = require('../shared/ipc-channels')

const registerPluginIpc = ({
  ipcMainService,
  dialogService,
  creatorStudioDefaultFlowService = null,
  pluginService,
  pluginInstallService,
  pluginGithubImportService,
  createPluginListView,
  createPluginMutationResult,
  createPluginViewState,
  createPluginCommandRunResult,
  createPluginSetupRunResult,
  createPluginServiceControlResult,
  createPluginServiceHealthCheckResult
}) => {
  ipcMainService.handle(IPC.PLUGINS_LIST, () => createPluginListView(pluginService.listPlugins()))
  ipcMainService.handle(IPC.PLUGINS_SET_ENABLED, (_event, payload = {}) => {
    const input = payload || {}
    return createPluginViewState(pluginService.setEnabled(input.pluginId, input.enabled))
  })
  ipcMainService.handle(IPC.PLUGINS_SET_NATIVE_EXECUTION_APPROVED, (_event, payload = {}) => {
    const input = payload || {}
    return createPluginViewState(pluginService.setNativeExecutionApproved(input.pluginId, input.approved))
  })
  ipcMainService.handle(IPC.PLUGINS_SAVE_CONFIG, (_event, payload = {}) => {
    const input = payload || {}
    return createPluginViewState(pluginService.saveConfig(input.pluginId, input.config))
  })
  ipcMainService.handle(IPC.PLUGINS_GET_IM_GATEWAY_SECRET_STATE, () => (
    pluginService.getImGatewaySecretState()
  ))
  ipcMainService.handle(IPC.PLUGINS_SAVE_IM_GATEWAY_TELEGRAM_TOKEN, (_event, payload) => (
    pluginService.saveImGatewayTelegramBotToken(payload?.token)
  ))
  ipcMainService.handle(IPC.PLUGINS_CLEAR_IM_GATEWAY_TELEGRAM_TOKEN, () => (
    pluginService.clearImGatewayTelegramBotToken()
  ))
  ipcMainService.handle(IPC.PLUGINS_SAVE_IM_GATEWAY_QQ_CREDENTIALS, (_event, payload) => (
    pluginService.saveImGatewayQqOfficialCredentials(payload || {})
  ))
  ipcMainService.handle(IPC.PLUGINS_CLEAR_IM_GATEWAY_QQ_CREDENTIALS, () => (
    pluginService.clearImGatewayQqOfficialCredentials()
  ))
  ipcMainService.handle(IPC.PLUGINS_SAVE_IM_GATEWAY_WECOM_CREDENTIALS, (_event, payload) => (
    pluginService.saveImGatewayWecomCredentials(payload || {})
  ))
  ipcMainService.handle(IPC.PLUGINS_CLEAR_IM_GATEWAY_WECOM_CREDENTIALS, () => (
    pluginService.clearImGatewayWecomCredentials()
  ))
  ipcMainService.handle(IPC.PLUGINS_RUN_CREATOR_STUDIO_DEFAULT_FLOW, (_event, payload) => {
    if (!creatorStudioDefaultFlowService?.runDefaultFlow) {
      throw new Error('Creator Studio default flow is not available')
    }
    return creatorStudioDefaultFlowService.runDefaultFlow({
      prompt: payload?.prompt
    })
  })
  ipcMainService.handle(IPC.PLUGINS_RUN_COMMAND, async (_event, payload = {}) => {
    const input = payload || {}
    return createPluginCommandRunResult(await pluginService.runCommand(input.pluginId, input.commandId, input.payload))
  })
  ipcMainService.handle(IPC.PLUGINS_RUN_SETUP, async (_event, payload = {}) => {
    const input = payload || {}
    return createPluginSetupRunResult(await pluginService.runSetup(input.pluginId, input.setupId))
  })
  ipcMainService.handle(IPC.PLUGINS_OPEN_DASHBOARD, (_event, payload = {}) => {
    const input = payload || {}
    return pluginService.openDashboard(input.pluginId, input.dashboardId, input.options || {})
  })
  ipcMainService.handle(IPC.PLUGINS_START_SERVICE, async (_event, payload = {}) => {
    const input = payload || {}
    return createPluginServiceControlResult(await pluginService.startService(input.pluginId, input.serviceId))
  })
  ipcMainService.handle(IPC.PLUGINS_STOP_SERVICE, (_event, payload = {}) => {
    const input = payload || {}
    return createPluginServiceControlResult(pluginService.stopService(input.pluginId, input.serviceId))
  })
  ipcMainService.handle(IPC.PLUGINS_CHECK_SERVICE_HEALTH, async (_event, payload = {}) => {
    const input = payload || {}
    return createPluginServiceHealthCheckResult(await pluginService.checkServiceHealth(input.pluginId, input.serviceId))
  })
  ipcMainService.handle(IPC.PLUGINS_SAVE_SERVICE_HEALTH_POLICY, (_event, payload = {}) => {
    const input = payload || {}
    return createPluginViewState(pluginService.saveServiceHealthPolicy(input.pluginId, input.serviceId, input.policy))
  })

  ipcMainService.handle(IPC.PLUGINS_INSPECT_PACKAGE, async () => {
    const selected = await dialogService.showOpenDialog({
      title: '选择插件目录或 OpenPet 插件包',
      properties: ['openFile', 'openDirectory'],
      filters: [
        { name: 'OpenPet Plugin Package', extensions: ['zip'] },
        { name: 'All Files', extensions: ['*'] }
      ]
    })
    if (selected.canceled || !selected.filePaths[0]) return { canceled: true }
    return { canceled: false, ...await pluginInstallService.inspectPluginPackage(selected.filePaths[0]) }
  })

  ipcMainService.handle(IPC.PLUGINS_INSPECT_GITHUB_REPOSITORY, async (_event, payload) => {
    if (!pluginGithubImportService?.inspectRepositoryUrl) throw new Error('GitHub plugin import is not available')
    return { canceled: false, ...await pluginGithubImportService.inspectRepositoryUrl(payload?.repositoryUrl) }
  })

  ipcMainService.handle(IPC.PLUGINS_CLEAR_SELECTION, (_event, payload = {}) => pluginInstallService.clearPendingSelection((payload || {}).selectionId))
  ipcMainService.handle(IPC.PLUGINS_INSTALL, (_event, payload = {}) => createPluginMutationResult(pluginInstallService.installPlugin((payload || {}).selectionId), pluginService.listPlugins()))
  ipcMainService.handle(IPC.PLUGINS_UPDATE, async (_event, payload = {}) => {
    const selectionId = (payload || {}).selectionId
    const pluginId = pluginInstallService.getPendingSelectionPluginId?.(selectionId)
    if (pluginId) await pluginService.stopPluginRuntime?.(pluginId)
    return createPluginMutationResult(pluginInstallService.updatePlugin(selectionId), pluginService.listPlugins())
  })
  ipcMainService.handle(IPC.PLUGINS_UNINSTALL, async (_event, payload = {}) => {
    const input = payload || {}
    if (input.pluginId) await pluginService.stopPluginRuntime?.(input.pluginId)
    return createPluginMutationResult(
      pluginInstallService.uninstallPlugin(input.pluginId, { removeStorage: Boolean(input.removeStorage) }),
      pluginService.listPlugins()
    )
  })

  ipcMainService.handle(IPC.PLUGINS_GET_LOGS, (_event, filters) => pluginService.getLogPage(filters))
  ipcMainService.handle(IPC.PLUGINS_EXPORT_LOGS, (_event, filters) => pluginService.exportLogs(filters))
  ipcMainService.handle(IPC.PLUGINS_CLEAR_LOGS, () => pluginService.clearLogs())
  ipcMainService.handle(IPC.PLUGINS_CLEAR_STORAGE, (_event, payload = {}) => createPluginViewState(
    pluginService.clearStorage((payload || {}).pluginId)
  ))
}

module.exports = { registerPluginIpc }
