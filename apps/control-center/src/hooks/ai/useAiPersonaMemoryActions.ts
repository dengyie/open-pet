import { useState, type Dispatch, type SetStateAction } from 'react'
import { aiHttpApi } from '../../features/ai/api.ts'
import {
  cloneAiMemoryProfile,
  cloneAiPersonaProfile,
  cloneAiTalkTraceSummary,
  defaultAiMemoryProfile,
  defaultAiPersonaProfile
} from '../../lib/defaults.ts'
import { downloadTextFile } from '../../lib/download.ts'
import { messageFromError } from '../../lib/errors.ts'
import {
  buildPersonaOverrideFromDraft,
  personaToDraft,
  rebindTraceDiagnosticsFilters,
  type PersonaDraft
} from './formatters.ts'
import type {
  AiMemoryProfileViewState,
  AiPersonaDraftViewState,
  AiPersonaOverride,
  AiPersonaProfileViewState,
  AiTalkTraceDiagnosticsFilters,
  AiTalkTraceSummaryViewState
} from '@openpet/shared/src/openpet-contracts.ts'

interface UseAiPersonaMemoryActionsParams {
  setSaving: (nextSaving: boolean) => void
  setStatus: Dispatch<SetStateAction<string>>
}

/** Manages persona overrides, AI persona draft generation, long-term memory, and talk trace diagnostics. */
export function useAiPersonaMemoryActions({ setSaving, setStatus }: UseAiPersonaMemoryActionsParams) {
  const [personaProfile, setPersonaProfile] = useState<AiPersonaProfileViewState>(defaultAiPersonaProfile)
  const [memoryProfile, setMemoryProfile] = useState<AiMemoryProfileViewState>(defaultAiMemoryProfile)
  const [personaDraft, setPersonaDraft] = useState<PersonaDraft>(() => personaToDraft(defaultAiPersonaProfile.overridePersona))
  const [personaGenerationInstruction, setPersonaGenerationInstruction] = useState('')
  const [generatedPersonaDraft, setGeneratedPersonaDraft] = useState<AiPersonaDraftViewState | null>(null)
  const [traceDiagnosticsFilters, setTraceDiagnosticsFilters] = useState<AiTalkTraceDiagnosticsFilters>({})
  const [traceSummary, setTraceSummary] = useState<AiTalkTraceSummaryViewState | null>(null)

  const applyPersonaProfile = (profileInput: AiPersonaProfileViewState) => {
    const profile = cloneAiPersonaProfile(profileInput)
    setPersonaProfile(profile)
    setPersonaDraft(personaToDraft(profile.overridePersona))
    setGeneratedPersonaDraft((current) => (current?.petPackId === profile.petPackId ? current : null))
    return profile
  }

  const loadPersonaProfile = async () => applyPersonaProfile(await aiHttpApi.getAiPersonaProfile())

  const applyMemoryProfile = (profileInput: AiMemoryProfileViewState) => {
    const profile = cloneAiMemoryProfile(profileInput)
    setMemoryProfile(profile)
    return profile
  }

  const loadMemoryProfile = async () => applyMemoryProfile(await aiHttpApi.getAiMemoryProfile())

  const loadAiTalkTraceSummary = async (targetConversationId?: string) => {
    try {
      const summary = cloneAiTalkTraceSummary(await aiHttpApi.getAiTalkTraceSummary(
        targetConversationId ? { conversationId: targetConversationId } : undefined
      ))
      setTraceSummary(summary)
      return summary
    } catch (_) {
      setTraceSummary(null)
      return null
    }
  }

  const rebindTraceFilters = (petPackId: string, conversationId: string) => {
    setTraceDiagnosticsFilters((current) => rebindTraceDiagnosticsFilters({
      currentFilters: current,
      petPackId,
      conversationId
    }))
  }

  const resetPersonaDraftForPackChange = () => {
    setGeneratedPersonaDraft(null)
    setPersonaGenerationInstruction('')
  }

  const onChangePersonaDraft = (partial: Partial<PersonaDraft>) => {
    setPersonaDraft((current) => ({ ...current, ...partial }))
  }

  const savePersonaOverride = async (
    override: AiPersonaOverride,
    successStatus: string,
    errorFallback: string
  ) => {
    setSaving(true)
    setStatus('')
    try {
      applyPersonaProfile(await aiHttpApi.saveAiPersonaOverride(override))
      setGeneratedPersonaDraft(null)
      setStatus(successStatus)
    } catch (error) {
      setStatus(messageFromError(error, errorFallback))
    } finally {
      setSaving(false)
    }
  }

  const onResetPersonaOverride = () => savePersonaOverride({}, '宠物人格 override 已清空', '宠物人格重置失败')

  const onSavePersonaOverride = () => savePersonaOverride(
    buildPersonaOverrideFromDraft(personaDraft),
    '宠物人格 override 已保存',
    '宠物人格保存失败'
  )

  const onGeneratePersonaDraft = async () => {
    setSaving(true)
    setStatus('')
    try {
      const draft = await aiHttpApi.generateAiPersonaDraft({ instruction: personaGenerationInstruction })
      setGeneratedPersonaDraft(draft)
      setStatus('宠物人格草稿已生成，确认后才会写入本地 override')
    } catch (error) {
      setGeneratedPersonaDraft(null)
      setStatus(messageFromError(error, '宠物人格生成失败'))
    } finally {
      setSaving(false)
    }
  }

  const onApplyGeneratedPersonaDraft = async () => {
    if (!generatedPersonaDraft) return
    if (generatedPersonaDraft.petPackId !== personaProfile.petPackId) {
      setGeneratedPersonaDraft(null)
      setStatus('人格草稿已过期，请为当前宠物包重新生成')
      return
    }
    await savePersonaOverride(
      generatedPersonaDraft.draftPersona,
      '宠物人格草稿已应用',
      '应用人格草稿失败'
    )
  }

  const onDismissGeneratedPersonaDraft = () => setGeneratedPersonaDraft(null)

  const onRefreshMemoryProfile = async () => {
    setStatus('长期记忆刷新中')
    try {
      await loadMemoryProfile()
      setStatus('长期记忆已刷新')
    } catch (error) {
      setStatus(messageFromError(error, '长期记忆刷新失败'))
    }
  }

  const onDeleteMemory = async (memoryId: string) => {
    if (!memoryId) return
    setSaving(true)
    setStatus('删除长期记忆中')
    try {
      applyMemoryProfile(await aiHttpApi.deleteAiMemory(memoryId))
      setStatus('长期记忆已删除')
    } catch (error) {
      setStatus(messageFromError(error, '长期记忆删除失败'))
    } finally {
      setSaving(false)
    }
  }

  const onClearPetPackMemories = async () => {
    if (!window.confirm(`清空 ${memoryProfile.petPackDisplayName} 的宠物关系记忆？全局用户记忆不会被清空。`)) return
    setSaving(true)
    setStatus('清空当前宠物关系记忆中')
    try {
      applyMemoryProfile(await aiHttpApi.clearAiPetPackMemories())
      setStatus('当前宠物关系记忆已清空')
    } catch (error) {
      setStatus(messageFromError(error, '清空宠物关系记忆失败'))
    } finally {
      setSaving(false)
    }
  }

  const onChangeTraceDiagnosticsFilters = (partial: AiTalkTraceDiagnosticsFilters) => {
    setTraceDiagnosticsFilters({
      petPackId: String(partial.petPackId || '').trim(),
      conversationId: String(partial.conversationId || '').trim()
    })
  }

  const onExportAiTalkTraceDiagnostics = async () => {
    setStatus('')
    try {
      const content = await aiHttpApi.exportAiTalkTraceDiagnostics({
        petPackId: String(traceDiagnosticsFilters.petPackId || '').trim(),
        conversationId: String(traceDiagnosticsFilters.conversationId || '').trim()
      })
      downloadTextFile('openpet-ai-talk-trace-diagnostics.json', content, 'application/json;charset=utf-8')
      setStatus('AI Talk Trace 已导出')
    } catch (error) {
      setStatus(messageFromError(error, 'AI Talk Trace 导出失败'))
    }
  }

  return {
    personaProfile,
    memoryProfile,
    personaDraft,
    personaGenerationInstruction,
    generatedPersonaDraft,
    traceDiagnosticsFilters,
    traceSummary,
    setPersonaGenerationInstruction,
    applyPersonaProfile,
    loadPersonaProfile,
    applyMemoryProfile,
    loadMemoryProfile,
    loadAiTalkTraceSummary,
    rebindTraceFilters,
    resetPersonaDraftForPackChange,
    onChangePersonaDraft,
    onResetPersonaOverride,
    onSavePersonaOverride,
    onGeneratePersonaDraft,
    onApplyGeneratedPersonaDraft,
    onDismissGeneratedPersonaDraft,
    onRefreshMemoryProfile,
    onDeleteMemory,
    onClearPetPackMemories,
    onChangeTraceDiagnosticsFilters,
    onExportAiTalkTraceDiagnostics
  }
}
