const createWindowServices = ({
  BrowserWindow,
  app,
  screen,
  getPetWindow,
  createSettingsWindow,
  createPetChatWindowManager,
  createPetBubbleChatWindowManager,
  petMovementPolicy,
  settingsService,
  appLogService,
  companionAudioLeaseService = null
}) => {
  let petChatWindowService = null
  let petBubbleChatWindowService = null

  petChatWindowService = createPetChatWindowManager({
    getPetWindow,
    settingsService,
    appLogService,
    BrowserWindow,
    screen,
    app,
    createSettingsWindow: () => createSettingsWindow(getPetWindow()),
    onShow: () => petBubbleChatWindowService?.hide?.({ source: 'pet-chat-window-opened' })
  })
  petBubbleChatWindowService = createPetBubbleChatWindowManager({
    getPetWindow,
    settingsService,
    appLogService,
    companionAudioLeaseService,
    BrowserWindow,
    screen,
    canShow: () => {
      const peerState = petChatWindowService?.getState?.()
      return peerState?.visible !== true && peerState?.opening !== true
    },
    onShow: () => petChatWindowService?.hide?.({ source: 'pet-bubble-chat-window-opened' })
  })

  return {
    petMovementPolicy,
    petChatWindowService,
    petBubbleChatWindowService
  }
}

module.exports = {
  createWindowServices
}
