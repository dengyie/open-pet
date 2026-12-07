import { useRef, useState, type Dispatch, type SetStateAction } from 'react'
import { aiHttpApi } from '../../features/ai/api.ts'
import { mergeSavedFields, shouldApplySaveResponse } from '../../lib/async-save-state.mjs'
import { cloneAiBehavior, defaultAiConfig } from '../../lib/defaults.ts'
import { downloadTextFile } from '../../lib/download.ts'
import { messageFromError } from '../../lib/errors.ts'
import { parseBehaviorRules } from './formatters.ts'
import type {
  AiBehaviorConfig,
  AiBehaviorResult,
  AiConfigViewState
} from '@openpet/shared/src/openpet-contracts.ts'

interface UseAiBehaviorActionsParams {
  setSaving: (nextSaving: boolean) => void
  setConfig: Dispatch<SetStateAction<AiConfigViewState>>
}

/** Manages AI behavior rule state, dry-run/replay evaluation, and diagnostics actions. */
export function useAiBehaviorActions({ setSaving, setConfig }: UseAiBehaviorActionsParams) {
  const [behavior, setBehavior] = useState<AiBehaviorConfig>(defaultAiConfig.behavior)
  const [behaviorRulesText, setBehaviorRulesText] = useState('[]')
  const [dryRunText, setDryRunText] = useState('')
  const [dryRunResult, setDryRunResult] = useState<AiBehaviorResult | null>(null)
  const [replayDraft, setReplayDraft] = useState('')
  const [replayResult, setReplayResult] = useState<AiBehaviorResult | null>(null)
  const [behaviorStatus, setBehaviorStatus] = useState('')
  const saveRevisionRef = useRef({ submitted: 0, applied: 0 })

  const applyBehaviorState = (
    nextBehaviorInput: AiBehaviorConfig | undefined,
    { syncConfig = true }: { syncConfig?: boolean } = {}
  ) => {
    const nextBehavior = cloneAiBehavior(nextBehaviorInput)
    setBehavior(nextBehavior)
    setBehaviorRulesText(JSON.stringify(nextBehavior.rules || [], null, 2))
    if (syncConfig) {
      setConfig((current) => ({ ...current, behavior: nextBehavior }))
    }
    return nextBehavior
  }

  const loadBehavior = async () => applyBehaviorState(await aiHttpApi.getAiBehavior(), { syncConfig: true })

  const onChangeBehavior = (partial: Partial<AiBehaviorConfig>) => {
    setBehavior((current) => ({ ...current, ...partial }))
  }

  const onSaveBehavior = async () => {
    setSaving(true)
    setBehaviorStatus('')
    try {
      const submittedRulesText = behaviorRulesText
      const parsedRules = parseBehaviorRules(submittedRulesText)
      const submittedBehavior = {
        enabled: behavior.enabled,
        useTools: behavior.useTools,
        cooldownMs: behavior.cooldownMs,
        rules: parsedRules
      }
      const revision = ++saveRevisionRef.current.submitted
      const savedBehavior = cloneAiBehavior(await aiHttpApi.saveAiBehavior(submittedBehavior))
      if (!shouldApplySaveResponse(revision, saveRevisionRef.current.applied)) return
      saveRevisionRef.current.applied = revision
      setBehavior((current) => cloneAiBehavior(mergeSavedFields({ current, submitted: submittedBehavior, saved: savedBehavior })))
      setBehaviorRulesText((current) => current === submittedRulesText ? JSON.stringify(savedBehavior.rules || [], null, 2) : current)
      setConfig((current) => ({
        ...current,
        behavior: cloneAiBehavior(mergeSavedFields({
          current: current.behavior,
          submitted: submittedBehavior,
          saved: savedBehavior
        }))
      }))
      setBehaviorStatus('Behavior 配置已保存')
    } catch (error) {
      setBehaviorStatus(messageFromError(error, 'Behavior 配置保存失败'))
    } finally {
      setSaving(false)
    }
  }

  const onDryRunBehavior = async () => {
    const reply = dryRunText.trim()
    if (!reply) return
    setBehaviorStatus('')
    try {
      const parsedRules = parseBehaviorRules(behaviorRulesText)
      const result = await aiHttpApi.dryRunAiBehavior({ reply, behavior: { ...behavior, rules: parsedRules } })
      setDryRunResult(result)
      setBehaviorStatus(result.matched ? `Dry run 命中：${result.reason}` : `Dry run 未命中：${result.reason}`)
    } catch (error) {
      setDryRunResult(null)
      setBehaviorStatus(messageFromError(error, 'Dry run 失败'))
    }
  }

  const onReplayBehaviorDecision = async () => {
    const decisionId = Number(replayDraft.trim())
    if (!Number.isFinite(decisionId) || decisionId <= 0) {
      setBehaviorStatus('请输入有效的决策 ID')
      return
    }
    setBehaviorStatus('')
    try {
      const result = await aiHttpApi.replayAiBehaviorDecision(decisionId)
      setReplayResult(result)
      setBehaviorStatus(result.matched ? `Replay 命中：${result.reason}` : `Replay 未命中：${result.reason}`)
    } catch (error) {
      setReplayResult(null)
      setBehaviorStatus(messageFromError(error, 'Replay 失败'))
    }
  }

  const onExportBehaviorDiagnostics = async () => {
    setBehaviorStatus('')
    try {
      const content = await aiHttpApi.exportAiBehaviorDiagnostics()
      downloadTextFile('openpet-ai-behavior-diagnostics.json', content, 'application/json;charset=utf-8')
      setBehaviorStatus('Behavior 诊断已导出')
    } catch (error) {
      setBehaviorStatus(messageFromError(error, 'Behavior 诊断导出失败'))
    }
  }

  const onClearBehaviorDecisions = async () => {
    if (!window.confirm('清空 AI 行为决策记录？')) return
    setBehaviorStatus('')
    try {
      await aiHttpApi.clearAiBehaviorDecisions()
      await loadBehavior()
      setReplayResult(null)
      setDryRunResult(null)
      setBehaviorStatus('Behavior 决策已清空')
    } catch (error) {
      setBehaviorStatus(messageFromError(error, '清空失败'))
    }
  }

  return {
    behavior,
    behaviorRulesText,
    dryRunText,
    dryRunResult,
    replayDraft,
    replayResult,
    behaviorStatus,
    setBehaviorRulesText,
    setDryRunText,
    setReplayDraft,
    applyBehaviorState,
    loadBehavior,
    onChangeBehavior,
    onSaveBehavior,
    onDryRunBehavior,
    onReplayBehaviorDecision,
    onExportBehaviorDiagnostics,
    onClearBehaviorDecisions
  }
}
