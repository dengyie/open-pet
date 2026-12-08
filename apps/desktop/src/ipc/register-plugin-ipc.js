const { IPC } = require('../shared/ipc-channels')

const registerPluginIpc = ({
  ipcMainService,
  dialogService,
  pluginService,
  pluginInstallService
}) => {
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
  ipcMainService.handle(IPC.PLUGINS_OPEN_DASHBOARD, (_event, payload = {}) => {
    const input = payload || {}
    return pluginService.openDashboard(input.pluginId, input.dashboardId, input.options || {})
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
}

module.exports = { registerPluginIpc }
