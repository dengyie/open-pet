import type { AiBehaviorConfig, AiBehaviorResult } from '@openpet/shared/src/openpet-contracts.ts'
import { Toggle } from '../../components/Toggle.tsx'
import { CollapsibleAiSection } from './ProviderControls.tsx'

export type BehaviorSectionProps = {
  behavior: AiBehaviorConfig
  behaviorRulesText: string
  setBehaviorRulesText: (value: string) => void
  onChangeBehavior: (partial: Partial<AiBehaviorConfig>) => void
  onSaveBehavior: () => void | Promise<void>
  dryRunText: string
  setDryRunText: (value: string) => void
  dryRunResult: AiBehaviorResult | null
  onDryRunBehavior: () => void | Promise<void>
  replayDraft: string
  setReplayDraft: (value: string) => void
  replayResult: AiBehaviorResult | null
  behaviorStatus: string
  onReplayBehaviorDecision: () => void | Promise<void>
  onExportBehaviorDiagnostics: () => void | Promise<void>
  onClearBehaviorDecisions: () => void | Promise<void>
  saving: boolean
}

export function BehaviorSection({
  behavior,
  behaviorRulesText,
  setBehaviorRulesText,
  onChangeBehavior,
  onSaveBehavior,
  dryRunText,
  setDryRunText,
  dryRunResult,
  onDryRunBehavior,
  replayDraft,
  setReplayDraft,
  replayResult,
  behaviorStatus,
  onReplayBehaviorDecision,
  onExportBehaviorDiagnostics,
  onClearBehaviorDecisions,
  saving
}: BehaviorSectionProps) {
  const decisions = Array.isArray(behavior.decisions) ? behavior.decisions : []

  return (
    <CollapsibleAiSection title="Behavior" note="AI 回复到宠物动作的编排与诊断">
      <div className="section">
        {behaviorStatus ? (
          <div className="provider-feedback" data-testid="ai-behavior-status" aria-live="polite">
            <strong>Behavior 状态</strong>
            <span>{behaviorStatus}</span>
          </div>
        ) : null}
        <div className="field-row">
          <div>
            <div className="field-label">Behavior</div>
            <div className="field-note">AI 行为编排</div>
          </div>
          <Toggle ariaLabel="Enable AI behavior" checked={behavior.enabled} onChange={(enabled) => onChangeBehavior({ enabled })} />
        </div>

        <div className="field-row">
          <div>
            <div className="field-label">Provider tools</div>
            <div className="field-note">openpet_behavior tool_call</div>
          </div>
          <Toggle ariaLabel="Enable provider tools" checked={behavior.useTools} onChange={(useTools) => onChangeBehavior({ useTools })} />
        </div>

        <label className="field-row">
          <span className="field-label">Cooldown</span>
          <input
            className="text-input"
            type="number"
            min="0"
            value={behavior.cooldownMs}
            onChange={(event) => onChangeBehavior({ cooldownMs: Number(event.target.value) })}
          />
        </label>

        <label className="field-row tall">
          <span className="field-label">Rules JSON</span>
          <textarea
            className="text-input textarea behavior-rules"
            value={behaviorRulesText}
            onChange={(event) => setBehaviorRulesText(event.target.value)}
          />
        </label>

        <div className="field-row tall">
          <div className="field-label">Dry run</div>
          <div className="behavior-dry-run">
            <div className="inline-action">
              <input
                className="text-input"
                value={dryRunText}
                placeholder="输入一段 AI 回复"
                onChange={(event) => setDryRunText(event.target.value)}
              />
              <button type="button" className="ghost" onClick={onDryRunBehavior} disabled={!dryRunText.trim()}>
                测试
              </button>
              <button type="button" className="primary" onClick={onSaveBehavior} disabled={saving}>
                保存 Behavior
              </button>
            </div>
            {dryRunResult ? (
              <div className="behavior-result">
                <strong>{dryRunResult.matched ? 'Matched' : 'No match'}</strong>
                <span>{dryRunResult.reason}</span>
                {dryRunResult.actionId ? <span>{dryRunResult.actionId}</span> : null}
                {dryRunResult.ruleId ? <span>{dryRunResult.ruleId}</span> : null}
              </div>
            ) : null}
          </div>
        </div>

        <div className="field-row tall">
          <div>
            <div className="field-label">Decisions</div>
            <div className="field-note">{decisions.length} 条</div>
          </div>
          <div className="behavior-diagnostics">
            <div className="inline-action">
              <input
                className="text-input"
                value={replayDraft}
                placeholder="Decision ID"
                onChange={(event) => setReplayDraft(event.target.value)}
              />
              <button type="button" className="ghost" onClick={onReplayBehaviorDecision} disabled={!replayDraft.trim()}>
                Replay
              </button>
              <button type="button" className="ghost" onClick={onExportBehaviorDiagnostics} disabled={decisions.length === 0}>
                导出
              </button>
              <button type="button" className="danger-text" onClick={onClearBehaviorDecisions} disabled={decisions.length === 0}>
                清空
              </button>
            </div>

            {replayResult ? (
              <div className="behavior-result">
                <strong>{replayResult.matched ? 'Replay matched' : 'Replay no match'}</strong>
                <span>{replayResult.reason}</span>
                {replayResult.providerReason ? <span>{replayResult.providerReason}</span> : null}
                {replayResult.displayMode ? <span>{replayResult.displayMode}</span> : null}
                {replayResult.actionId ? <span>{replayResult.actionId}</span> : null}
              </div>
            ) : null}

            <div className="behavior-decision-list">
              {decisions.length === 0 ? (
                <div className="empty-chat">暂无决策记录</div>
              ) : decisions.slice(0, 8).map((decision) => (
                <div className="behavior-decision-row" key={decision.id}>
                  <div>
                    <strong>#{decision.id} {decision.matched ? 'matched' : 'blocked'}</strong>
                    <span>{decision.reason || decision.blockedReason || 'no reason'}</span>
                    {decision.inputSummary ? <span>{decision.inputSummary}</span> : null}
                  </div>
                  <div className="behavior-decision-meta">
                    {decision.ruleId ? <span>{decision.ruleId}</span> : null}
                    {decision.actionId ? <span>{decision.actionId}</span> : null}
                    {decision.displayMode ? <span>display: {decision.displayMode}</span> : null}
                    {decision.providerReason ? <span>provider: {decision.providerReason}</span> : null}
                    {decision.cooldown ? <span>cooldown</span> : null}
                    {decision.fallback ? <span>fallback</span> : null}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </CollapsibleAiSection>
  )
}
