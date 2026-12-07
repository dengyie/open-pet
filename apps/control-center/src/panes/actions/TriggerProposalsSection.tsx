import { useEffect, useState } from 'react'
import type {
  ActionEntry,
  ActionTriggerProposalAcceptanceResult,
  ActionTriggerProposalInboxItem,
  ActionTriggerProposalPreviewResult,
  ActionTriggerProposalType,
  ActionTriggerRule,
  ActionTriggerRuleSpec,
  ActionTriggerRuleSpecInput,
  ActionTriggerRuleStatus,
  ActionTriggerRuleUpdateRequest,
  ActionTriggerRuntimeDiagnosticsViewState
} from '@openpet/shared/src/openpet-contracts.ts'
import {
  countTriggerRuntimeOutcomes,
  createTriggerRuleEditDraft,
  getTriggerRuleSpecRows,
  sortTriggerProposals,
  sortTriggerRules,
  triggerProposalDetails,
  triggerProposalStatusLabel,
  triggerRuntimeOutcomeLabel
} from './trigger-proposal-meta.ts'

function TriggerRuleSpecSummary({ spec }: { spec?: ActionTriggerRuleSpec | null }) {
  const rows = getTriggerRuleSpecRows(spec)
  if (!rows.length) return null
  return (
    <dl className="trigger-rule-spec" aria-label="结构化触发规则">
      {rows.map(([label, value]) => (
        <div key={`${label}:${value}`}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  )
}

function TriggerRulesPanel({
  rules,
  actions,
  working,
  onSetTriggerRuleStatus,
  onUpdateTriggerRule,
  onDeleteTriggerRule
}: {
  rules: ActionTriggerRule[]
  actions: ActionEntry[]
  working: boolean
  onSetTriggerRuleStatus: (ruleId: string, status: ActionTriggerRuleStatus) => void | Promise<void>
  onUpdateTriggerRule: (payload: ActionTriggerRuleUpdateRequest) => boolean | void | Promise<boolean | void>
  onDeleteTriggerRule: (ruleId: string) => void | Promise<void>
}) {
  const [editingRuleId, setEditingRuleId] = useState<string | null>(null)
  const [draftsByRuleId, setDraftsByRuleId] = useState<Record<string, ActionTriggerRuleSpecInput>>({})
  const activeRules = sortTriggerRules(rules)

  useEffect(() => {
    if (!editingRuleId) return
    if (activeRules.some((rule) => rule.id === editingRuleId)) return
    setEditingRuleId(null)
    setDraftsByRuleId((current) => {
      const next = { ...current }
      delete next[editingRuleId]
      return next
    })
  }, [activeRules, editingRuleId])

  const startEditing = (rule: ActionTriggerRule) => {
    setEditingRuleId(rule.id)
    setDraftsByRuleId((current) => ({
      ...current,
      [rule.id]: createTriggerRuleEditDraft(rule)
    }))
  }

  const cancelEditing = (ruleId: string) => {
    setEditingRuleId((current) => (current === ruleId ? null : current))
    setDraftsByRuleId((current) => {
      const next = { ...current }
      delete next[ruleId]
      return next
    })
  }

  const updateDraft = (ruleId: string, updater: (current: ActionTriggerRuleSpecInput) => ActionTriggerRuleSpecInput) => {
    setDraftsByRuleId((current) => {
      const existing = current[ruleId] || { summary: '' }
      return {
        ...current,
        [ruleId]: updater(existing)
      }
    })
  }

  const saveRule = async (rule: ActionTriggerRule) => {
    const draft = draftsByRuleId[rule.id] || createTriggerRuleEditDraft(rule)
    const result = await onUpdateTriggerRule({
      ruleId: rule.id,
      ruleSpec: draft
    })
    if (result === false) return
    cancelEditing(rule.id)
  }

  if (!activeRules.length) {
    return (
      <div className="trigger-inbox-card" aria-label="触发规则">
        <div className="trigger-review-header">
          <div>
            <strong>触发规则</strong>
            <span>接受 random / state / event 提案后，会在这里生成 host-owned 规则。</span>
          </div>
          <span className="trigger-badge applied">空</span>
        </div>
        <div className="empty-chat">暂无非点击触发规则</div>
      </div>
    )
  }
  return (
    <div className="trigger-inbox-card" aria-label="触发规则">
      <div className="trigger-review-header">
        <div>
          <strong>触发规则</strong>
          <span>{activeRules.filter((rule) => rule.status === 'active').length} 条启用 · {activeRules.length} 条总规则</span>
        </div>
        <span className="trigger-badge applied">Host rules</span>
      </div>
      <div className="trigger-inbox-grid">
        {activeRules.map((rule) => {
          const action = actions.find((candidate) => candidate.id === rule.actionId)
          const details = triggerProposalDetails[rule.type]
          const isEditing = editingRuleId === rule.id
          const draft = draftsByRuleId[rule.id] || createTriggerRuleEditDraft(rule)
          return (
            <div className={`trigger-inbox-item ${rule.status}`} key={rule.id}>
              <div className="trigger-inbox-main">
                <div>
                  <strong>{action?.label || rule.actionId}</strong>
                  <span>{rule.actionId} · {details.label} · {rule.status}</span>
                </div>
                <span className="trigger-badge applied">{rule.type}</span>
              </div>
              <p>{rule.preview || details.summary}</p>
              <TriggerRuleSpecSummary spec={rule.ruleSpec} />
              {isEditing ? (
                <div className="trigger-review-copy">
                  <label className="field-row trigger-review-row">
                    <span className="field-label">规则摘要</span>
                    <input
                      aria-label="规则摘要"
                      className="text-input"
                      value={draft.summary || ''}
                      onChange={(event) => updateDraft(rule.id, (current) => ({
                        ...current,
                        summary: event.target.value
                      }))}
                    />
                  </label>

                  {rule.type === 'random' ? (
                    <>
                      <div className="readonly-row trigger-review-row">
                        <span>调度模式</span>
                        <select
                          aria-label="调度模式"
                          className="text-input"
                          value={draft.schedule?.mode === 'interval' ? 'interval' : 'opportunistic'}
                          onChange={(event) => updateDraft(rule.id, (current) => ({
                            ...current,
                            schedule: {
                              ...(current.schedule || {}),
                              mode: event.target.value === 'interval' ? 'interval' : 'opportunistic'
                            }
                          }))}
                        >
                          <option value="opportunistic">机会触发</option>
                          <option value="interval">固定间隔</option>
                        </select>
                      </div>
                      {(draft.schedule?.mode || 'opportunistic') === 'interval' ? (
                        <label className="field-row trigger-review-row">
                          <span className="field-label">间隔毫秒</span>
                          <input
                            aria-label="间隔毫秒"
                            className="text-input"
                            type="number"
                            min={1000}
                            step={1000}
                            value={draft.schedule?.intervalMs ? String(draft.schedule.intervalMs) : ''}
                            onChange={(event) => updateDraft(rule.id, (current) => ({
                              ...current,
                              schedule: {
                                ...(current.schedule || {}),
                                mode: 'interval',
                                ...(event.target.value.trim() ? { intervalMs: Number(event.target.value) } : {})
                              }
                            }))}
                          />
                        </label>
                      ) : null}
                    </>
                  ) : null}

                  {rule.type === 'state' ? (
                    <>
                      <label className="field-row trigger-review-row">
                        <span className="field-label">状态条件</span>
                        <input
                          aria-label="状态条件"
                          className="text-input"
                          value={draft.state?.predicate || ''}
                          onChange={(event) => updateDraft(rule.id, (current) => ({
                            ...current,
                            state: {
                              ...(current.state || {}),
                              predicate: event.target.value
                            }
                          }))}
                        />
                      </label>
                      <label className="field-row trigger-review-row">
                        <span className="field-label">状态来源</span>
                        <input
                          aria-label="状态来源"
                          className="text-input"
                          value={draft.state?.source || ''}
                          onChange={(event) => updateDraft(rule.id, (current) => ({
                            ...current,
                            state: {
                              ...(current.state || {}),
                              source: event.target.value
                            }
                          }))}
                        />
                      </label>
                    </>
                  ) : null}

                  {rule.type === 'event' ? (
                    <>
                      <label className="field-row trigger-review-row">
                        <span className="field-label">事件名</span>
                        <input
                          aria-label="事件名"
                          className="text-input"
                          value={draft.event?.name || ''}
                          onChange={(event) => updateDraft(rule.id, (current) => ({
                            ...current,
                            event: {
                              ...(current.event || {}),
                              name: event.target.value
                            }
                          }))}
                        />
                      </label>
                      <label className="field-row trigger-review-row">
                        <span className="field-label">事件来源</span>
                        <input
                          aria-label="事件来源"
                          className="text-input"
                          value={draft.event?.source || ''}
                          onChange={(event) => updateDraft(rule.id, (current) => ({
                            ...current,
                            event: {
                              ...(current.event || {}),
                              source: event.target.value
                            }
                          }))}
                        />
                      </label>
                    </>
                  ) : null}
                </div>
              ) : null}
              <div className="trigger-inbox-meta">
                <span>Rule：{rule.id}</span>
                {rule.sourcePluginId ? <span>来源：{rule.sourcePluginId}</span> : null}
                {rule.sourceRunId ? <span>Run：{rule.sourceRunId}</span> : null}
              </div>
              <div className="inline-action">
                {isEditing ? (
                  <>
                    <button
                      type="button"
                      className="ghost"
                      disabled={working}
                      onClick={() => void saveRule(rule)}
                    >
                      保存规则
                    </button>
                    <button
                      type="button"
                      className="ghost"
                      disabled={working}
                      onClick={() => cancelEditing(rule.id)}
                    >
                      取消编辑
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      className="ghost"
                      disabled={working}
                      onClick={() => startEditing(rule)}
                    >
                      编辑规则
                    </button>
                    <button
                      type="button"
                      className="ghost"
                      disabled={working}
                      onClick={() => onSetTriggerRuleStatus(rule.id, rule.status === 'active' ? 'disabled' : 'active')}
                    >
                      {rule.status === 'active' ? '停用规则' : '启用规则'}
                    </button>
                    <button
                      type="button"
                      className="ghost"
                      disabled={working}
                      onClick={() => onDeleteTriggerRule(rule.id)}
                    >
                      删除规则
                    </button>
                  </>
                )}
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}

function TriggerRuntimeDiagnosticsCard({
  diagnostics,
  actions
}: {
  diagnostics: ActionTriggerRuntimeDiagnosticsViewState
  actions: ActionEntry[]
}) {
  const decisions = Array.isArray(diagnostics.decisions) ? diagnostics.decisions : []
  const counts = countTriggerRuntimeOutcomes(decisions)

  return (
    <div className="trigger-inbox-card" aria-label="触发规则运行时诊断">
      <div className="trigger-review-header">
        <div>
          <strong>触发规则运行时诊断</strong>
          <span>当前动作：{diagnostics.currentState?.actionId || '未记录'} · 最近 {decisions.length} 条</span>
        </div>
        <span className="trigger-badge pending">Runtime</span>
      </div>

      <div className="trigger-diagnostics-summary">
        <span>matched {counts.matched}</span>
        <span>skipped {counts.skipped}</span>
        <span>blocked {counts.blocked}</span>
      </div>

      {decisions.length ? (
        <div className="trigger-inbox-grid">
          {decisions.map((entry, index) => {
            const actionLabel = actions.find((action) => action.id === entry.actionId)?.label || entry.actionId
            return (
              <div className={`trigger-inbox-item ${entry.outcome === 'blocked' ? 'rejected' : (entry.outcome === 'matched' ? 'pending' : '')}`} key={`${entry.ruleId}:${index}`}>
                <div className="trigger-inbox-main">
                  <div>
                    <strong>{entry.ruleId}</strong>
                    <span>{triggerProposalDetails[entry.triggerType]?.label || entry.triggerType} · {triggerRuntimeOutcomeLabel[entry.outcome]}</span>
                  </div>
                  <span className={`trigger-badge ${entry.outcome === 'blocked' ? 'rejected' : (entry.outcome === 'matched' ? 'applied' : 'pending')}`}>
                    {triggerRuntimeOutcomeLabel[entry.outcome]}
                  </span>
                </div>
                <div className="trigger-inbox-meta">
                  <span>动作：{actionLabel || '未找到动作'}</span>
                  <span>绑定：{entry.binding || '-'}</span>
                  <span>来源：{entry.source || '-'}</span>
                  <span>原因：{entry.reason || '-'}</span>
                </div>
              </div>
            )
          })}
        </div>
      ) : (
        <div className="empty-chat">暂无运行时决策记录</div>
      )}
    </div>
  )
}

function TriggerProposalInbox({
  proposals,
  actions,
  working,
  rejectingProposalId,
  rejectProposalReason,
  onChangeRejectReason,
  onAccept,
  onStartReject,
  onCancelReject,
  onConfirmReject
}: {
  proposals: ActionTriggerProposalInboxItem[]
  actions: ActionEntry[]
  working: boolean
  rejectingProposalId: string | null
  rejectProposalReason: string
  onChangeRejectReason: (value: string) => void
  onAccept: (proposalId: string) => void | Promise<void>
  onStartReject: (proposalId: string) => void
  onCancelReject: () => void
  onConfirmReject: (proposalId: string) => void | Promise<void>
}) {
  const sortedProposals = sortTriggerProposals(proposals)

  if (!sortedProposals.length) {
    return (
      <div className="trigger-inbox-card" aria-label="触发提案 Inbox">
        <div className="trigger-review-header">
          <div>
            <strong>触发提案 Inbox</strong>
            <span>Creator Studio 和插件提交的触发建议会在这里等待用户确认。</span>
          </div>
          <span className="trigger-badge applied">空</span>
        </div>
        <div className="empty-chat">暂无待审核提案</div>
      </div>
    )
  }

  return (
    <div className="trigger-inbox-card" aria-label="触发提案 Inbox">
      <div className="trigger-review-header">
        <div>
          <strong>触发提案 Inbox</strong>
          <span>{sortedProposals.filter((proposal) => proposal.status === 'pending').length} 条待审核 · {sortedProposals.length} 条总记录</span>
        </div>
        <span className="trigger-badge pending">Review queue</span>
      </div>
      <div className="trigger-inbox-grid">
        {sortedProposals.map((proposal) => {
          const action = actions.find((candidate) => candidate.id === proposal.actionId)
          const details = triggerProposalDetails[proposal.type] || triggerProposalDetails.unbound
          const isPending = proposal.status === 'pending'
          const badgeTone = proposal.status === 'pending' || proposal.status === 'pending-host-rule'
            ? 'pending'
            : (proposal.status === 'rejected' ? 'rejected' : 'applied')
          return (
            <div className={`trigger-inbox-item ${proposal.status}`} key={proposal.id}>
              <div className="trigger-inbox-main">
                <div>
                  <strong>{action?.label || proposal.actionId}</strong>
                  <span>{proposal.actionId} · {details.label}</span>
                </div>
                <span className={`trigger-badge ${badgeTone}`}>
                  {triggerProposalStatusLabel[proposal.status] || proposal.status}
                </span>
              </div>
              {proposal.message ? <p>{proposal.message}</p> : <p>{details.summary}</p>}
              {proposal.preview ? <p>预览：{proposal.preview}</p> : null}
              <TriggerRuleSpecSummary spec={proposal.ruleSpec} />
              <div className="trigger-inbox-meta">
                {proposal.sourcePluginId ? <span>来源：{proposal.sourcePluginId}</span> : null}
                {proposal.sourceRunId ? <span>Run：{proposal.sourceRunId}</span> : null}
                {proposal.resultCode ? <span>结果：{proposal.resultCode}</span> : null}
                {proposal.rejectionReason ? <span>原因：{proposal.rejectionReason}</span> : null}
              </div>
              {isPending ? (
                rejectingProposalId === proposal.id ? (
                  <form
                    className="trigger-review-copy"
                    onSubmit={(event) => {
                      event.preventDefault()
                      void onConfirmReject(proposal.id)
                    }}
                  >
                    <label className="field-row trigger-review-row">
                      <span className="field-label">拒绝原因</span>
                      <input
                        aria-label="拒绝原因"
                        className="text-input"
                        placeholder="拒绝原因（可选）"
                        value={rejectProposalReason}
                        disabled={working}
                        onChange={(event) => onChangeRejectReason(event.target.value)}
                      />
                    </label>
                    <div className="inline-action">
                      <button type="submit" className="ghost" disabled={working}>
                        确认拒绝
                      </button>
                      <button type="button" className="ghost" disabled={working} onClick={onCancelReject}>
                        取消
                      </button>
                    </div>
                  </form>
                ) : (
                  <div className="inline-action">
                    <button type="button" className="ghost" disabled={working} onClick={() => onStartReject(proposal.id)}>
                      拒绝
                    </button>
                    <button type="button" className="primary" disabled={working} onClick={() => onAccept(proposal.id)}>
                      接受提案
                    </button>
                  </div>
                )
              ) : null}
            </div>
          )
        })}
      </div>
    </div>
  )
}

export interface TriggerProposalsSectionProps {
  actions: ActionEntry[]
  selectedAction?: ActionEntry
  selectedActionLabel: string
  proposals: ActionTriggerProposalInboxItem[]
  rules: ActionTriggerRule[]
  diagnostics: ActionTriggerRuntimeDiagnosticsViewState
  working: boolean
  triggerProposalType: ActionTriggerProposalType
  setTriggerProposalType: (value: ActionTriggerProposalType) => void
  triggerProposalNotes: string
  setTriggerProposalNotes: (value: string) => void
  triggerProposalPreview: ActionTriggerProposalPreviewResult | null
  lastTriggerProposalResult: ActionTriggerProposalAcceptanceResult | null
  onApplyTriggerProposal: () => void | Promise<void>
  onAcceptTriggerProposal: (proposalId: string) => void | Promise<void>
  rejectingProposalId: string | null
  rejectProposalReason: string
  setRejectProposalReason: (value: string) => void
  startRejectTriggerProposal: (proposalId: string) => void
  cancelRejectTriggerProposal: () => void
  confirmRejectTriggerProposal: (proposalId: string) => void | Promise<void>
  onSetTriggerRuleStatus: (ruleId: string, status: ActionTriggerRuleStatus) => void | Promise<void>
  onUpdateTriggerRule: (payload: ActionTriggerRuleUpdateRequest) => boolean | void | Promise<boolean | void>
  onDeleteTriggerRule: (ruleId: string) => void | Promise<void>
}

export function TriggerProposalsSection({
  actions,
  selectedAction,
  selectedActionLabel,
  proposals,
  rules,
  diagnostics,
  working,
  triggerProposalType,
  setTriggerProposalType,
  triggerProposalNotes,
  setTriggerProposalNotes,
  triggerProposalPreview,
  lastTriggerProposalResult,
  onApplyTriggerProposal,
  onAcceptTriggerProposal,
  rejectingProposalId,
  rejectProposalReason,
  setRejectProposalReason,
  startRejectTriggerProposal,
  cancelRejectTriggerProposal,
  confirmRejectTriggerProposal,
  onSetTriggerRuleStatus,
  onUpdateTriggerRule,
  onDeleteTriggerRule
}: TriggerProposalsSectionProps) {
  const triggerDetails = triggerProposalDetails[triggerProposalType]

  return (
    <>
      <div className="trigger-review-card" aria-label="触发建议审阅">
        <div className="trigger-review-header">
          <div>
            <strong>触发建议审阅</strong>
            <span>目标动作：{selectedActionLabel}</span>
          </div>
          <span className={triggerProposalType === 'click' ? 'trigger-badge applied' : 'trigger-badge pending'}>
            {triggerDetails.label}
          </span>
        </div>

        <div className="readonly-row trigger-review-row">
          <span>建议类型</span>
          <select
            className="text-input"
            value={triggerProposalType}
            onChange={(event) => setTriggerProposalType(event.target.value as ActionTriggerProposalType)}
          >
            <option value="click">点击</option>
            <option value="manual">菜单</option>
            <option value="random">随机</option>
            <option value="state">状态</option>
            <option value="event">事件</option>
            <option value="unbound">不绑定</option>
          </select>
        </div>

        <label className="field-row trigger-review-row">
          <span className="field-label">建议备注</span>
          <input
            className="text-input"
            value={triggerProposalNotes}
            placeholder={selectedAction?.id ? `目标动作 ${selectedAction.id}` : '选择动作后应用'}
            onChange={(event) => setTriggerProposalNotes(event.target.value)}
          />
        </label>

        <div className="trigger-review-copy">
          <span><strong>含义</strong>{triggerDetails.summary}</span>
          <span><strong>接受结果</strong>{triggerDetails.outcome}</span>
          <span><strong>边界</strong>{triggerDetails.boundary}</span>
        </div>

        {triggerProposalPreview ? (
          <div className={triggerProposalPreview.applied ? 'trigger-result applied' : 'trigger-result pending'}>
            <strong>应用前预览</strong>
            <span>{triggerProposalPreview.message}</span>
            <span>预览码：{triggerProposalPreview.code}</span>
            {triggerProposalPreview.preview ? <span>预览：{triggerProposalPreview.preview}</span> : null}
          </div>
        ) : null}

        {lastTriggerProposalResult ? (
          <div className={lastTriggerProposalResult.applied ? 'trigger-result applied' : 'trigger-result pending'}>
            <strong>{lastTriggerProposalResult.applied ? '最近结果：已应用' : '最近结果：已确认'}</strong>
            <span>{lastTriggerProposalResult.message}</span>
            <span>结果码：{lastTriggerProposalResult.code}</span>
            {lastTriggerProposalResult.preview ? <span>预览：{lastTriggerProposalResult.preview}</span> : null}
          </div>
        ) : null}

        <div className="inline-action">
          <button type="button" className="ghost" onClick={onApplyTriggerProposal} disabled={working || !selectedAction?.id}>
            {triggerDetails.buttonLabel}
          </button>
        </div>
      </div>

      <TriggerProposalInbox
        proposals={proposals}
        actions={actions}
        working={working}
        rejectingProposalId={rejectingProposalId}
        rejectProposalReason={rejectProposalReason}
        onChangeRejectReason={setRejectProposalReason}
        onAccept={onAcceptTriggerProposal}
        onStartReject={startRejectTriggerProposal}
        onCancelReject={cancelRejectTriggerProposal}
        onConfirmReject={confirmRejectTriggerProposal}
      />

      <TriggerRulesPanel
        rules={rules}
        actions={actions}
        working={working}
        onSetTriggerRuleStatus={onSetTriggerRuleStatus}
        onUpdateTriggerRule={onUpdateTriggerRule}
        onDeleteTriggerRule={onDeleteTriggerRule}
      />

      <TriggerRuntimeDiagnosticsCard
        diagnostics={diagnostics}
        actions={actions}
      />
    </>
  )
}
