const { inferActionKind } = require('../pet/pet-pack/schema')

const HIDDEN_MANUAL_ACTION_KINDS = new Set(['idle', 'working', 'waiting', 'failure'])

const MAX_CONTEXT_MENU_EXPRESSIONS = 16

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

const buildPetContextMenuItems = ({
  actions = [],
  expressions = [],
  canChat = false,
  onWalk = () => {},
  onAction = () => {},
  onExpression = () => {},
  onChat = () => {},
  onSettings = () => {},
  onQuit = () => {}
} = {}) => {
  const manualActions = filterManualPetActions(actions)
  const menuExpressions = normalizeContextMenuExpressions(expressions)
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
