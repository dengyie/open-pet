const test = require('node:test')
const assert = require('node:assert/strict')
const { createWindowServices } = require('../../apps/desktop/src/services/bootstrap/create-window-services')

test('pet speech and interactive chat windows hide each other before showing', () => {
  const calls = []
  let petChatOptions
  let bubbleChatOptions
  let fullChatVisible = true
  const petChatWindowService = {
    getState: () => ({ visible: fullChatVisible }),
    hide: (options) => calls.push(['pet-chat-hide', options])
  }
  const petBubbleChatWindowService = { hide: (options) => calls.push(['bubble-chat-hide', options]) }

  createWindowServices({
    createPetChatWindowManager: (options) => {
      petChatOptions = options
      return petChatWindowService
    },
    createPetBubbleChatWindowManager: (options) => {
      bubbleChatOptions = options
      return petBubbleChatWindowService
    }
  })

  petChatOptions.onShow({ source: 'pet-double-click' })
  bubbleChatOptions.onShow({ source: 'pet-speech', mode: 'speech' })

  assert.equal(bubbleChatOptions.canShow({ mode: 'speech' }), false)
  fullChatVisible = false
  assert.equal(bubbleChatOptions.canShow({ mode: 'speech' }), true)
  assert.deepEqual(calls, [
    ['bubble-chat-hide', { source: 'pet-chat-window-opened' }],
    ['pet-chat-hide', { source: 'pet-bubble-chat-window-opened' }]
  ])
})
