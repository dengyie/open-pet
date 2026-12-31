const { inferActionKind } = require('../pet/pet-pack/schema')

const HIDDEN_MANUAL_ACTION_KINDS = new Set(['idle', 'working', 'waiting', 'failure'])

const MAX_CONTEXT_MENU_EXPRESSIONS = 16
const MAX_CONTEXT_MENU_POSES = 16
const MAX_CONTEXT_MENU_SKINS = 16
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype'])

const filterManualPetActions = (actions = []) => actions.filter((action) => {
  if (!action?.id) return false
  const kind = String(action.kind || inferActionKind(action.id) || 'custom').toLowerCase()
  return !HIDDEN_MANUAL_ACTION_KINDS.has(kind)
})

const normalizeContextMenuExpressions = (expressions = []) => {
  if (!Array.isArray(expressions)) return []
  const seen = new Set()
  const normalized = []
  for (const raw of expressions) {
    const name = typeof raw === 'string'
      ? raw.trim()
      : (typeof raw?.name === 'string' ? raw.name.trim() : (typeof raw?.id === 'string' ? raw.id.trim() : ''))
    if (!name || seen.has(name)) continue
    seen.add(name)
    normalized.push(name)
    if (normalized.length >= MAX_CONTEXT_MENU_EXPRESSIONS) break
  }
  return normalized
}

const normalizeContextMenuPoseEntries = (poseGroups = []) => {
  if (!Array.isArray(poseGroups)) return []
  const entries = []
  const seen = new Set()
  for (const group of poseGroups) {
    if (!group || typeof group !== 'object' || Array.isArray(group)) continue
    const groupId = typeof group.id === 'string' ? group.id.trim() : ''
    if (!groupId || FORBIDDEN_KEYS.has(groupId)) continue
    const partIds = Array.isArray(group.partIds) ? group.partIds : []
    const partLabels = group.partLabels && typeof group.partLabels === 'object' && !Array.isArray(group.partLabels)
      ? group.partLabels
      : null
    for (const rawPartId of partIds) {
      const partId = typeof rawPartId === 'string' ? rawPartId.trim() : ''
      if (!partId || FORBIDDEN_KEYS.has(partId)) continue
      const key = `${groupId}:${partId}`
      if (seen.has(key)) continue
      seen.add(key)
      const label = (partLabels && Object.prototype.hasOwnProperty.call(partLabels, partId) && typeof partLabels[partId] === 'string' && partLabels[partId].trim())
        ? partLabels[partId].trim()
        : partId
      entries.push({ groupId, partId, label })
      if (entries.length >= MAX_CONTEXT_MENU_POSES) return entries
    }
  }
  return entries
}

const normalizeContextMenuSkins = (skins = []) => {
  if (!Array.isArray(skins)) return []
  const seen = new Set()
  const normalized = []
  for (const raw of skins) {
    const name = typeof raw === 'string' ? raw.trim() : ''
    if (!name || FORBIDDEN_KEYS.has(name) || seen.has(name)) continue
    seen.add(name)
    normalized.push(name)
    if (normalized.length >= MAX_CONTEXT_MENU_SKINS) break
  }
  return normalized.length >= 2 ? normalized : []
}

const buildPetContextMenuItems = ({
  actions = [],
  expressions = [],
  poseGroups = [],
  skins = [],
  cameraPresets = false,
  canChat = false,
  onWalk = () => {},
  onAction = () => {},
  onExpression = () => {},
  onPosePart = () => {},
  onSkin = () => {},
  onCamera = () => {},
  onChat = () => {},
  onSettings = () => {},
  onQuit = () => {}
} = {}) => {
  const manualActions = filterManualPetActions(actions)
  const menuExpressions = normalizeContextMenuExpressions(expressions)
  const menuPoses = normalizeContextMenuPoseEntries(poseGroups)
  const menuSkins = normalizeContextMenuSkins(skins)
  const items = []

  if (manualActions.length > 0) {
    items.push({
      id: 'actions',
      type: 'submenu',
      label: '动作',
      submenu: [
        {
          id: 'walk',
          type: 'action',
          label: '散步',
          onSelect: onWalk
        },
        ...manualActions.map((action) => ({
          id: `action:${action.id}`,
          type: 'action',
          label: action.label || action.id,
          onSelect: () => onAction(action.id)
        }))
      ]
    })
  }

  if (menuExpressions.length > 0) {
    items.push({
      id: 'expressions',
      type: 'submenu',
      label: '表情',
      submenu: menuExpressions.map((exprName) => ({
        id: `expression:${exprName}`,
        type: 'action',
        label: exprName,
        onSelect: () => onExpression(exprName)
      }))
    })
  }

  if (menuPoses.length > 0) {
    items.push({
      id: 'poses',
      type: 'submenu',
      label: '装扮',
      submenu: menuPoses.map((entry) => ({
        id: `pose:${entry.groupId}:${entry.partId}`,
        type: 'action',
        label: entry.label,
        onSelect: () => onPosePart({ groupId: entry.groupId, partId: entry.partId })
      }))
    })
  }

  if (menuSkins.length >= 2) {
    items.push({
      id: 'skins',
      type: 'submenu',
      label: '皮肤',
      submenu: menuSkins.map((skinName) => ({
        id: `skin:${skinName}`,
        type: 'action',
        label: skinName,
        onSelect: () => onSkin(skinName)
      }))
    })
  }

  if (cameraPresets === true) {
    items.push({
      id: 'camera',
      type: 'submenu',
      label: '镜头',
      submenu: [
        { id: 'camera:full', type: 'action', label: '全身居中', onSelect: () => onCamera('full') },
        { id: 'camera:portrait', type: 'action', label: '半身特写', onSelect: () => onCamera('portrait') },
        { id: 'camera:reset', type: 'action', label: '重置镜头', onSelect: () => onCamera('reset') }
      ]
    })
  }

  if (canChat) {
    items.push({
      id: 'chat',
      type: 'action',
      label: '和宠物聊天',
      onSelect: onChat
    })
  }

  if (items.length > 0) items.push({ type: 'separator' })
  items.push({ id: 'settings', type: 'action', label: '设置', onSelect: onSettings })
  items.push({ type: 'separator' })
  items.push({ id: 'quit', type: 'action', label: '退出', onSelect: onQuit })

  return items
}

module.exports = {
  buildPetContextMenuItems,
  filterManualPetActions
}
