const test = require('node:test')
const assert = require('node:assert/strict')

const { IPC } = require('../../apps/desktop/src/shared/ipc-channels')

test('shared IPC contract exports stable frozen channel names', () => {
  for (const retiredChannel of [
    'PET_PACKS_LIST',
    'PET_PACKS_CLEAR_SELECTION',
    'PET_PACKS_IMPORT',
    'PET_PACKS_EXPORT',
    'PET_PACKS_SET_ACTIVE',
    'PET_PACKS_ACTIVE_CHANGED',
    'PET_PACKS_REMOVE',
    'CONTROL_CENTER_ACTIVE_PET_PACK_CHANGED'
  ]) {
    assert.equal(IPC[retiredChannel], undefined, `${retiredChannel} must stay retired after the Pet Packs cutover`)
  }
  assert.equal(IPC.PET_PACKS_INSPECT_DIRECTORY, 'pet-packs:inspect-directory')
  assert.equal(IPC.PET_SHOW_CONTEXT_MENU, 'pet:show-context-menu')
  assert.equal(IPC.PET_MENU_COMMAND, 'pet:menu-command')
  assert.equal(IPC.PET_REQUEST_FOCUS_FOR_CURSOR, 'pet:request-focus-for-cursor')
  assert.equal(IPC.PET_CHAT_OPEN, 'pet-chat:open')
  assert.equal(IPC.PET_CHAT_GET_STATE, 'pet-chat:get-state')
  assert.equal(IPC.PET_CHAT_SET_ALWAYS_ON_TOP, 'pet-chat:set-always-on-top')
  assert.equal(IPC.PET_CHAT_SEND_MESSAGE, 'pet-chat:send-message')
  assert.equal(IPC.PET_BUBBLE_CHAT_OPEN, 'pet-bubble-chat:open')
  assert.equal(IPC.PET_BUBBLE_CHAT_SHOW_MESSAGE, 'pet-bubble-chat:show-message')
  assert.equal(IPC.PET_BUBBLE_CHAT_SET_HIT_TEST_MODE, 'pet-bubble-chat:set-hit-test-mode')
  assert.deepEqual(Object.keys(IPC).filter((key) => key.startsWith('AI_')), [])
  for (const key of ['HATCH_PET_AGENT_GET_CONFIG', 'HATCH_PET_AGENT_SAVE_CONFIG', 'HATCH_PET_AGENT_SAVE_API_KEY', 'HATCH_PET_AGENT_CLEAR_API_KEY']) assert.equal(IPC[key], undefined)
  assert.deepEqual([
    IPC.HATCH_PET_AGENT_CHECK_CAPABILITY,
    IPC.HATCH_PET_AGENT_GET_RUN_STATUS
  ], [
    'hatch-pet-agent:check-capability',
    'hatch-pet-agent:get-run-status'
  ])
  for (const retiredChannel of [
    'ACTIONS_GET', 'ACTIONS_SAVE_CONFIG', 'ACTIONS_REINSPECT_FRAMES', 'ACTIONS_IMPORT_FRAMES',
    'ACTIONS_CLEAR_FRAME_SELECTION', 'ACTIONS_DELETE', 'ACTIONS_PREVIEW_TRIGGER_PROPOSAL',
    'ACTIONS_SUBMIT_TRIGGER_PROPOSAL', 'ACTIONS_ACCEPT_TRIGGER_PROPOSAL',
    'ACTIONS_REJECT_TRIGGER_PROPOSAL', 'ACTIONS_UPDATE_TRIGGER_RULE', 'ACTIONS_DELETE_TRIGGER_RULE',
    'ACTIONS_CHANGED'
  ]) assert.equal(IPC[retiredChannel], undefined, `${retiredChannel} must stay retired after the Actions HTTP cutover`)
  assert.equal(IPC.ACTIONS_INSPECT_FRAMES, 'actions:inspect-frames')
  for (const retiredChannel of [
    'SETTINGS_IMPORT_CURSOR', 'SETTINGS_PREVIEW_SCALE',
    'IMAGE_GENERATION_GET_CONFIG', 'IMAGE_GENERATION_SAVE_CONFIG',
    'IMAGE_GENERATION_SAVE_API_KEY', 'IMAGE_GENERATION_CLEAR_API_KEY',
    'IMAGE_GENERATION_CHECK_HEALTH', 'IMAGE_GENERATION_DISCOVER_MODELS',
    'PLUGINS_LIST', 'PLUGINS_SET_ENABLED', 'PLUGINS_SET_NATIVE_EXECUTION_APPROVED',
    'PLUGINS_SAVE_CONFIG', 'PLUGINS_GET_IM_GATEWAY_SECRET_STATE',
    'PLUGINS_SAVE_IM_GATEWAY_TELEGRAM_TOKEN', 'PLUGINS_CLEAR_IM_GATEWAY_TELEGRAM_TOKEN',
    'PLUGINS_RUN_CREATOR_STUDIO_DEFAULT_FLOW', 'PLUGINS_RUN_COMMAND', 'PLUGINS_RUN_SETUP',
    'PLUGINS_START_SERVICE', 'PLUGINS_STOP_SERVICE', 'PLUGINS_CHECK_SERVICE_HEALTH',
    'PLUGINS_SAVE_SERVICE_HEALTH_POLICY', 'PLUGINS_INSPECT_GITHUB_REPOSITORY',
    'PLUGINS_CLEAR_SELECTION', 'PLUGINS_INSTALL', 'PLUGINS_UPDATE', 'PLUGINS_UNINSTALL',
    'PLUGINS_GET_LOGS', 'PLUGINS_EXPORT_LOGS', 'PLUGINS_CLEAR_LOGS', 'PLUGINS_CLEAR_STORAGE'
  ]) assert.equal(IPC[retiredChannel], undefined, `${retiredChannel} must stay retired`)
  assert.equal(IPC.PLUGINS_OPEN_DASHBOARD, 'plugins:open-dashboard')
  assert.equal(IPC.PLUGINS_INSPECT_PACKAGE, 'plugins:inspect-package')
  assert.equal(IPC.CREATOR_PICK_REFERENCE_IMAGE, 'creator:pick-reference-image')
  for (const retiredCreatorChannel of [
    'CREATOR_GET_STATE', 'CREATOR_BIND_REFERENCE', 'CREATOR_GENERATE_NEW_CHARACTER',
    'CREATOR_GENERATE_EXISTING_ACTION', 'CREATOR_RETRY_ACTION', 'CREATOR_RETRY_IDENTITY',
    'CREATOR_ACCEPT_IDENTITY', 'CREATOR_ACCEPT_ACTION_CANDIDATE', 'CREATOR_EXPORT_RECOVERY_BUNDLE',
    'CREATOR_IMPORT_AVAILABLE_ACTIONS', 'CREATOR_GET_LAST_RUN', 'CREATOR_GET_ASSET_PREVIEW'
  ]) assert.equal(IPC[retiredCreatorChannel], undefined, `${retiredCreatorChannel} must stay retired after the Creator HTTP cutover`)
  assert.equal(IPC.SETTINGS_OPEN, 'settings:open')
  assert.equal(Object.isFrozen(IPC), true)
})
