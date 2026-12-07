import type {
  AiMemoryItemViewState,
  AiMemoryProfileViewState,
  AiPersonaDraftViewState,
  AiPersonaProfileViewState,
  AiTalkTraceDiagnosticsFilters,
  PetChatStateViewState
} from '@openpet/shared/src/openpet-contracts.ts'
import { CollapsibleAiSection } from './ProviderControls.tsx'

const formatMemoryScore = (value: number) => `${Math.round(Math.max(0, Math.min(1, Number(value) || 0)) * 100)}%`

function MemoryList({
  title,
  memories,
  emptyText,
  saving,
  onDeleteMemory
}: {
  title: string
  memories: AiMemoryItemViewState[]
  emptyText: string
  saving: boolean
  onDeleteMemory: (memoryId: string) => void | Promise<void>
}) {
  return (
    <div className="memory-column">
      <div className="memory-column-header">
        <strong>{title}</strong>
        <span>{memories.length} 条</span>
      </div>
      <div className="memory-list">
        {memories.length === 0 ? (
          <div className="empty-chat">{emptyText}</div>
        ) : memories.map((memory) => (
          <article className="memory-row" key={memory.id} data-testid={`ai-memory-${memory.id}`}>
            <div className="memory-row-main">
              <p>{memory.text}</p>
              <div className="memory-meta">
                <span>importance {formatMemoryScore(memory.importance)}</span>
                <span>confidence {formatMemoryScore(memory.confidence)}</span>
                {memory.updatedAt ? <span>{memory.updatedAt}</span> : null}
              </div>
              {memory.tags.length ? (
                <div className="memory-tags">
                  {memory.tags.map((tag) => <span key={tag}>{tag}</span>)}
                </div>
              ) : null}
            </div>
            <button
              type="button"
              className="danger-text"
              aria-label={`删除记忆 ${memory.id}`}
              onClick={() => onDeleteMemory(memory.id)}
              disabled={saving}
            >
              删除
            </button>
          </article>
        ))}
      </div>
    </div>
  )
}

export type MemorySectionProps = {
  memoryProfile: AiMemoryProfileViewState
  petChatState: PetChatStateViewState
  traceDiagnosticsFilters: AiTalkTraceDiagnosticsFilters
  saving: boolean
  onRefreshMemoryProfile: () => void | Promise<void>
  onExportAiTalkTraceDiagnostics: () => void | Promise<void>
  onClearPetPackMemories: () => void | Promise<void>
  onChangeTraceDiagnosticsFilters: (partial: AiTalkTraceDiagnosticsFilters) => void
  onDeleteMemory: (memoryId: string) => void | Promise<void>
}

export function MemorySection({
  memoryProfile,
  petChatState,
  traceDiagnosticsFilters,
  saving,
  onRefreshMemoryProfile,
  onExportAiTalkTraceDiagnostics,
  onClearPetPackMemories,
  onChangeTraceDiagnosticsFilters,
  onDeleteMemory
}: MemorySectionProps) {
  const latestMemoryJob = memoryProfile.recentJobs[0]

  return (
    <CollapsibleAiSection title="长期记忆" note="查看和管理自动抽取的用户与宠物关系记忆">
      <div className="section memory-section" data-testid="ai-memory-profile">
        <div className="field-row">
          <div>
            <div className="field-label">当前宠物包</div>
            <div className="field-note">{memoryProfile.petPackDisplayName} · {memoryProfile.petPackId}</div>
          </div>
          <div className="inline-action">
            <button type="button" className="ghost" onClick={onRefreshMemoryProfile} disabled={saving}>
              刷新记忆
            </button>
            <button type="button" className="ghost" onClick={onExportAiTalkTraceDiagnostics}>
              导出 AI Talk Trace
            </button>
            <button type="button" className="danger-text" onClick={onClearPetPackMemories} disabled={saving || memoryProfile.petPackMemories.length === 0}>
              清空当前宠物记忆
            </button>
          </div>
        </div>

        <div className="field-row">
          <div>
            <div className="field-label">Trace 导出范围</div>
            <div className="field-note">导出 redacted 诊断时，可缩小到当前宠物包或当前主会话。</div>
          </div>
          <select
            className="text-input"
            value={traceDiagnosticsFilters.conversationId
              ? 'conversation'
              : (traceDiagnosticsFilters.petPackId ? 'petPack' : 'all')}
            onChange={(event) => {
              const nextMode = event.target.value
              if (nextMode === 'conversation') {
                onChangeTraceDiagnosticsFilters({
                  petPackId: petChatState.petPack.id || memoryProfile.petPackId,
                  conversationId: petChatState.conversationId || `control-center:${memoryProfile.petPackId}:main`
                })
                return
              }
              if (nextMode === 'petPack') {
                onChangeTraceDiagnosticsFilters({
                  petPackId: petChatState.petPack.id || memoryProfile.petPackId,
                  conversationId: ''
                })
                return
              }
              onChangeTraceDiagnosticsFilters({ petPackId: '', conversationId: '' })
            }}
            data-testid="ai-trace-filter-select"
          >
            <option value="all">全部 AI Talk 数据</option>
            <option value="petPack">仅当前宠物包</option>
            <option value="conversation">仅当前主会话</option>
          </select>
        </div>

        <div className="readonly-row">
          <strong>当前 Trace 过滤</strong>
          <span>
            {traceDiagnosticsFilters.conversationId
              ? `会话 ${traceDiagnosticsFilters.conversationId}`
              : traceDiagnosticsFilters.petPackId
                ? `宠物包 ${traceDiagnosticsFilters.petPackId}`
                : '不过滤，导出全部'}
          </span>
        </div>

        <div className="memory-grid">
          <MemoryList
            title="全局用户记忆"
            memories={memoryProfile.globalMemories}
            emptyText="暂无全局用户记忆"
            saving={saving}
            onDeleteMemory={onDeleteMemory}
          />
          <MemoryList
            title="当前宠物关系记忆"
            memories={memoryProfile.petPackMemories}
            emptyText="暂无当前宠物关系记忆"
            saving={saving}
            onDeleteMemory={onDeleteMemory}
          />
        </div>

        <div className="readonly-row">
          <strong>最近记忆任务</strong>
          {latestMemoryJob ? (
            <span>
              {latestMemoryJob.status} · applied {latestMemoryJob.appliedCount} · filtered {latestMemoryJob.filteredCount}
              {latestMemoryJob.errorCode ? ` · ${latestMemoryJob.errorCode}` : ''}
            </span>
          ) : <span>暂无后台抽取任务</span>}
        </div>
      </div>
    </CollapsibleAiSection>
  )
}

export type PersonaDraft = {
  name: string
  identity: string
  tone: string
  speakingStyle: string
  relationshipToUser: string
  actionStyle: string
  coreTraitsText: string
  boundariesText: string
}

export type PersonaOverrideSectionProps = {
  personaProfile: AiPersonaProfileViewState
  personaDraft: PersonaDraft
  personaGenerationInstruction: string
  generatedPersonaDraft: AiPersonaDraftViewState | null
  saving: boolean
  onChangePersonaDraft: (partial: Partial<PersonaDraft>) => void
  setPersonaGenerationInstruction: (value: string) => void
  onSavePersonaOverride: () => void | Promise<void>
  onResetPersonaOverride: () => void | Promise<void>
  onGeneratePersonaDraft: () => void | Promise<void>
  onApplyGeneratedPersonaDraft: () => void | Promise<void>
  onDismissGeneratedPersonaDraft: () => void | Promise<void>
}

export function PersonaOverrideSection({
  personaProfile,
  personaDraft,
  personaGenerationInstruction,
  generatedPersonaDraft,
  saving,
  onChangePersonaDraft,
  setPersonaGenerationInstruction,
  onSavePersonaOverride,
  onResetPersonaOverride,
  onGeneratePersonaDraft,
  onApplyGeneratedPersonaDraft,
  onDismissGeneratedPersonaDraft
}: PersonaOverrideSectionProps) {
  return (
    <CollapsibleAiSection title="Pet Persona Override" note="按当前宠物包覆盖 AI 人格">
      <div className="section">
        <div className="field-row">
          <div>
            <div className="field-label">Pet Persona Override</div>
            <div className="field-note">当前激活宠物包：{personaProfile.petPackDisplayName} · {personaProfile.petPackId}</div>
          </div>
          <div className="inline-action">
            <button type="button" className="ghost" onClick={onResetPersonaOverride} disabled={saving}>
              清空 override
            </button>
            <button type="button" className="primary" onClick={onSavePersonaOverride} disabled={saving}>
              保存人格 override
            </button>
          </div>
        </div>

        <label className="field-row">
          <span className="field-label">Name</span>
          <input
            className="text-input"
            value={personaDraft.name}
            placeholder={personaProfile.packPersona.name}
            onChange={(event) => onChangePersonaDraft({ name: event.target.value })}
          />
        </label>

        <label className="field-row">
          <span className="field-label">Identity</span>
          <input
            className="text-input"
            value={personaDraft.identity}
            placeholder={personaProfile.packPersona.identity}
            onChange={(event) => onChangePersonaDraft({ identity: event.target.value })}
          />
        </label>

        <label className="field-row">
          <span className="field-label">Tone</span>
          <input
            className="text-input"
            value={personaDraft.tone}
            placeholder={personaProfile.packPersona.tone}
            onChange={(event) => onChangePersonaDraft({ tone: event.target.value })}
          />
        </label>

        <label className="field-row">
          <span className="field-label">Speaking Style</span>
          <input
            className="text-input"
            value={personaDraft.speakingStyle}
            placeholder={personaProfile.packPersona.speakingStyle}
            onChange={(event) => onChangePersonaDraft({ speakingStyle: event.target.value })}
          />
        </label>

        <label className="field-row">
          <span className="field-label">Relationship</span>
          <input
            className="text-input"
            value={personaDraft.relationshipToUser}
            placeholder={personaProfile.packPersona.relationshipToUser}
            onChange={(event) => onChangePersonaDraft({ relationshipToUser: event.target.value })}
          />
        </label>

        <label className="field-row">
          <span className="field-label">Action Style</span>
          <input
            className="text-input"
            value={personaDraft.actionStyle}
            placeholder={personaProfile.packPersona.actionStyle}
            onChange={(event) => onChangePersonaDraft({ actionStyle: event.target.value })}
          />
        </label>

        <label className="field-row tall">
          <span className="field-label">Core Traits</span>
          <textarea
            className="text-input textarea"
            value={personaDraft.coreTraitsText}
            placeholder={personaProfile.packPersona.coreTraits.join('\n')}
            onChange={(event) => onChangePersonaDraft({ coreTraitsText: event.target.value })}
          />
        </label>

        <label className="field-row tall">
          <span className="field-label">Boundaries</span>
          <textarea
            className="text-input textarea"
            value={personaDraft.boundariesText}
            placeholder={personaProfile.packPersona.boundaries.join('\n')}
            onChange={(event) => onChangePersonaDraft({ boundariesText: event.target.value })}
          />
        </label>

        <div className="readonly-row">
          <strong>Compiled Persona Prompt</strong>
          <pre className="json-preview">{personaProfile.compiledPersonaPrompt || '暂无编译结果'}</pre>
        </div>

        <div className="readonly-row">
          <strong>Compiled System Prompt</strong>
          <pre className="json-preview">{personaProfile.compiledSystemPrompt || '暂无编译结果'}</pre>
        </div>

        <label className="field-row tall">
          <span className="field-label">生成说明</span>
          <textarea
            className="text-input textarea"
            value={personaGenerationInstruction}
            placeholder="例如：更活泼一点，但保持简短、可靠、适合工作陪伴"
            onChange={(event) => setPersonaGenerationInstruction(event.target.value)}
          />
        </label>

        <div className="field-row">
          <div>
            <div className="field-label">人格生成草稿</div>
            <div className="field-note">生成后先预览，确认后才写入本地 override</div>
          </div>
          <button type="button" className="ghost" onClick={onGeneratePersonaDraft} disabled={saving}>
            生成人格草稿
          </button>
        </div>

        {generatedPersonaDraft ? (
          <div className="readonly-row">
            <strong>Generated Persona Draft</strong>
            <pre className="json-preview">{generatedPersonaDraft.compiledPersonaPrompt}</pre>
            <div className="inline-action">
              <button type="button" className="primary" onClick={onApplyGeneratedPersonaDraft} disabled={saving}>
                应用草稿
              </button>
              <button type="button" className="ghost" onClick={onDismissGeneratedPersonaDraft} disabled={saving}>
                放弃草稿
              </button>
            </div>
          </div>
        ) : null}
      </div>
    </CollapsibleAiSection>
  )
}
