const { IPC } = require('../shared/ipc-channels')

const registerAiIpc = ({
  ipcMainService,
  hatchPetAgentService
}) => {
  ipcMainService.handle(IPC.HATCH_PET_AGENT_CHECK_CAPABILITY, () => hatchPetAgentService.checkCapability())
  ipcMainService.handle(IPC.HATCH_PET_AGENT_GET_RUN_STATUS, (_event, payload) => (
    hatchPetAgentService.getRunStatus(payload?.runId || payload)
  ))
}

module.exports = { registerAiIpc }
