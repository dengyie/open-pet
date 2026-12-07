import type { CompletedActionFrameInspectionResult } from '@openpet/shared/src/openpet-contracts.ts'

export interface ActionImportDraftFields {
  actionId: string
  label: string
}

function FrameInspectionReport({ report }: { report: CompletedActionFrameInspectionResult | null }) {
  if (!report) return null
  const inspection = report.inspection || {}
  const frames = Array.isArray(inspection.frames) ? inspection.frames : []
  const skippedFiles = Array.isArray(inspection.skippedFiles) ? inspection.skippedFiles : []
  const errors = Array.isArray(inspection.errors) ? inspection.errors : []
  const warnings = Array.isArray(inspection.warnings) ? inspection.warnings : []

  return (
    <div className={inspection.valid ? 'inspection-report' : 'inspection-report invalid'}>
      <div className="inspection-summary">
        <strong>{report.folderName}</strong>
        <span>{inspection.frameCount || 0} 帧 · 最大尺寸 {inspection.maxWidth || 0}x{inspection.maxHeight || 0}</span>
      </div>
      {errors.length ? (
        <div className="inspection-block error">
          <strong>错误</strong>
          {errors.map((error) => <span key={error}>{error}</span>)}
        </div>
      ) : null}
      {warnings.length ? (
        <div className="inspection-block">
          <strong>提示</strong>
          {warnings.map((warning) => <span key={warning}>{warning}</span>)}
        </div>
      ) : null}
      {skippedFiles.length ? (
        <div className="inspection-block">
          <strong>已忽略文件</strong>
          <span>{skippedFiles.join(' · ')}</span>
        </div>
      ) : null}
      {frames.length ? (
        <div className="frame-list">
          {frames.slice(0, 8).map((frame) => (
            <span key={frame.fileName}>{frame.fileName} · {frame.width}x{frame.height}</span>
          ))}
          {frames.length > 8 ? <span>还有 {frames.length - 8} 帧</span> : null}
        </div>
      ) : null}
    </div>
  )
}

export interface ActionImportHeaderActionsProps {
  importDraft: ActionImportDraftFields
  importInspection: CompletedActionFrameInspectionResult | null
  working: boolean
  onInspect: () => void | Promise<void>
  onReinspect: () => void | Promise<void>
  onImport: () => void | Promise<void>
}

export function ActionImportHeaderActions({
  importDraft,
  importInspection,
  working,
  onInspect,
  onReinspect,
  onImport
}: ActionImportHeaderActionsProps) {
  return (
    <>
      <button type="button" className="ghost" onClick={onInspect} disabled={working || !importDraft.actionId.trim()}>
        {working ? '处理中' : '选择并检查'}
      </button>
      <button type="button" className="ghost" onClick={onReinspect} disabled={working || !importInspection?.selectionId}>
        重新检查
      </button>
      <button
        type="button"
        className="primary"
        onClick={onImport}
        disabled={working || !importDraft.actionId.trim() || !importInspection?.selectionId || !importInspection?.inspection?.valid}
      >
        确认导入
      </button>
    </>
  )
}

export interface ActionImportSectionProps {
  importDraft: ActionImportDraftFields
  importInspection: CompletedActionFrameInspectionResult | null
  working: boolean
  onChangeImportDraft: (partial: Partial<ActionImportDraftFields>, clearInspection?: boolean) => void
  onClearInspection: () => void | Promise<void>
}

export function ActionImportSection({
  importDraft,
  importInspection,
  working,
  onChangeImportDraft,
  onClearInspection
}: ActionImportSectionProps) {
  return (
    <>
      <label className="field-row">
        <span className="field-label">Action ID</span>
        <input
          className="text-input"
          value={importDraft.actionId}
          placeholder="wave"
          onChange={(event) => onChangeImportDraft({ actionId: event.target.value }, true)}
        />
      </label>

      <label className="field-row">
        <span className="field-label">显示名称</span>
        <input
          className="text-input"
          value={importDraft.label}
          placeholder="挥手"
          onChange={(event) => onChangeImportDraft({ label: event.target.value })}
        />
      </label>

      {importInspection ? (
        <div className="inspection-row">
          <FrameInspectionReport report={importInspection} />
          <button type="button" className="danger-text" onClick={onClearInspection} disabled={working}>
            清除选择
          </button>
        </div>
      ) : null}
    </>
  )
}
