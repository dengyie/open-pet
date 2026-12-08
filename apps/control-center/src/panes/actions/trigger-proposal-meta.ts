import type {
  ActionEntry,
  ActionTriggerProposalInboxItem,
  ActionTriggerProposalType,
  ActionTriggerRule,
  ActionTriggerRuleSpec,
  ActionTriggerRuleSpecInput,
  ActionTriggerRuntimeDecisionViewState
} from '@openpet/shared/src/openpet-contracts.ts'

export const triggerProposalDetails: Record<ActionTriggerProposalType, {
  label: string
  summary: string
  outcome: string
  boundary: string
  buttonLabel: string
}> = {
  click: {
    label: '点击',
    summary: '把选中的动作设为点击桌宠时播放的动作。',
    outcome: '接受后会立即把 clickAction 改成目标动作。',
    boundary: '只允许写入 host 拥有的 clickAction 绑定，不开放插件直接改配置。',
    buttonLabel: '应用点击触发'
  },
  manual: {
    label: '菜单',
    summary: '动作保留在动作库和菜单里，由用户手动触发。',
    outcome: '接受后只确认提案，不会修改默认动作或点击动作。',
    boundary: '菜单可见性由动作导入结果决定，当前无需额外触发规则。',
    buttonLabel: '确认菜单触发'
  },
  random: {
    label: '随机',
    summary: '建议作为随机/周期性行为使用。',
    outcome: '接受后会创建一条 host-owned random 规则。',
    boundary: '本轮保存最小规则；频率、冷却和冲突处理仍由后续规则编辑器扩展。',
    buttonLabel: '创建随机规则'
  },
  state: {
    label: '状态',
    summary: '建议由 hover、idle、心情、靠近等运行状态触发。',
    outcome: '接受后会创建一条 host-owned state 规则。',
    boundary: '本轮保存最小规则；状态条件和优先级仍由后续规则编辑器扩展。',
    buttonLabel: '创建状态规则'
  },
  event: {
    label: '事件',
    summary: '建议由插件事件、本地 API 事件或系统事件触发。',
    outcome: '接受后会创建一条 host-owned event 规则。',
    boundary: '本轮保存最小规则；事件来源、权限和参数匹配仍由后续规则编辑器扩展。',
    buttonLabel: '创建事件规则'
  },
  unbound: {
    label: '不绑定',
    summary: '动作导入后暂不配置自动触发。',
    outcome: '接受后只确认提案，不会修改任何触发绑定。',
    boundary: '用户之后仍可在 Actions 或未来规则编辑器里手动绑定。',
    buttonLabel: '确认不绑定'
  }
}

export const triggerProposalStatusLabel: Record<ActionTriggerProposalInboxItem['status'], string> = {
  pending: '待审核',
  accepted: '已接受',
  rejected: '已拒绝',
  applied: '已应用',
  'pending-host-rule': '待规则'
}

export const triggerRuntimeOutcomeLabel: Record<ActionTriggerRuntimeDecisionViewState['outcome'], string> = {
  matched: 'matched',
  skipped: 'skipped',
  blocked: 'blocked'
}

export const readSpecText = (value: unknown): string => (
  typeof value === 'string' && value.trim() ? value.trim() : ''
)

export const readSpecNumber = (value: unknown): number => (
  typeof value === 'number' && Number.isFinite(value) ? value : 0
)

export const createTriggerRuleEditDraft = (rule: ActionTriggerRule): ActionTriggerRuleSpecInput => {
  const spec = rule.ruleSpec && typeof rule.ruleSpec === 'object' ? rule.ruleSpec : undefined
  const summary = readSpecText(spec?.summary)
  if (rule.type === 'random') {
    const schedule = spec?.type === 'random' ? spec.schedule : { mode: 'opportunistic' as const }
    const mode = schedule.mode === 'interval' ? 'interval' : 'opportunistic'
    const intervalMs = readSpecNumber(schedule.intervalMs)
    return {
      type: 'random',
      summary,
      schedule: {
        mode,
        ...(intervalMs > 0 ? { intervalMs } : {})
      }
    }
  }
  if (rule.type === 'state') {
    const state = spec?.type === 'state' ? spec.state : { predicate: 'host.state.available', source: 'host' }
    return {
      type: 'state',
      summary,
      state: {
        predicate: readSpecText(state.predicate) || 'host.state.available',
        source: readSpecText(state.source) || 'host'
      }
    }
  }
  const event = spec?.type === 'event' ? spec.event : { name: 'openpet.event', source: 'host' }
  return {
    type: 'event',
    summary,
    event: {
      name: readSpecText(event.name) || 'openpet.event',
      source: readSpecText(event.source) || 'host'
    }
  }
}

export const getTriggerRuleSpecRows = (spec?: ActionTriggerRuleSpec | null): Array<[string, string]> => {
  if (!spec) return []
  const rows: Array<[string, string]> = []
  const summary = readSpecText(spec.summary)
  if (summary) rows.push(['意图', summary])

  if (spec.type === 'random') {
    const schedule = spec.schedule || {}
    const mode = readSpecText(schedule.mode) || 'opportunistic'
    rows.push(['调度', mode === 'interval' ? '固定间隔' : '机会触发'])
    const intervalMs = readSpecNumber(schedule.intervalMs)
    if (intervalMs > 0) rows.push(['间隔', `${Math.round(intervalMs / 1000)} 秒`])
  }

  if (spec.type === 'state') {
    const state = spec.state || {}
    rows.push(['状态条件', readSpecText(state.predicate) || 'host.state.available'])
    rows.push(['状态来源', readSpecText(state.source) || 'host'])
  }

  if (spec.type === 'event') {
    const event = spec.event || {}
    rows.push(['事件名', readSpecText(event.name) || 'openpet.event'])
    rows.push(['事件来源', readSpecText(event.source) || 'host'])
  }

  return rows
}

export const sortTriggerRules = (rules: ActionTriggerRule[]): ActionTriggerRule[] => (
  [...rules].sort((left, right) => (
    String(right.updatedAt || right.createdAt).localeCompare(String(left.updatedAt || left.createdAt))
  ))
)

export const sortTriggerProposals = (
  proposals: ActionTriggerProposalInboxItem[]
): ActionTriggerProposalInboxItem[] => (
  [...proposals].sort((left, right) => {
    if (left.status === 'pending' && right.status !== 'pending') return -1
    if (right.status === 'pending' && left.status !== 'pending') return 1
    return String(right.updatedAt || right.createdAt).localeCompare(String(left.updatedAt || left.createdAt))
  })
)

export const countTriggerRuntimeOutcomes = (
  decisions: ActionTriggerRuntimeDecisionViewState[]
): { matched: number; skipped: number; blocked: number } => (
  decisions.reduce((summary, entry) => {
    summary[entry.outcome] += 1
    return summary
  }, { matched: 0, skipped: 0, blocked: 0 })
)

export const findTargetAction = (
  actions: ActionEntry[],
  selectedActionId: string,
  defaultActionId: string
): ActionEntry | undefined => (
  actions.find((action) => action.id === selectedActionId)
  || actions.find((action) => action.id === defaultActionId)
  || actions[0]
)
