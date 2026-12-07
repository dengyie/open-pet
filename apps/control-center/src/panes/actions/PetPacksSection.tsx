import type {
  ActionEntry,
  PetPackInspectionResult,
  PetPackPreviewAction,
  PetPacksViewState
} from '@openpet/shared/src/openpet-contracts.ts'

function SpriteFrame({
  sprite,
  action,
  className = 'sprite-frame'
}: {
  sprite?: string
  action?: ActionEntry | PetPackPreviewAction | null
  className?: string
}) {
  if (!sprite || !action) return <div className="pet-pack-thumb" />
  const frameWidth = Number(action.frameWidth || 0)
  const frameHeight = Number(action.frameHeight || 0)
  if (!frameWidth || !frameHeight) return <div className="pet-pack-thumb" />

  const frameColumn = Number(action.frameColumn || 0)
  const frameRow = Number(action.frameRow || 0)
  const atlasColumns = Number(action.atlas?.columns || action.frameCount || 1)
  const atlasRows = Number(action.atlas?.rows || 1)

  return (
    <div
      className={className}
      style={{
        backgroundImage: `url(${sprite})`,
        backgroundPositionX: `${-(frameColumn * 52)}px`,
        backgroundPositionY: `${-(frameRow * 52)}px`,
        backgroundSize: `${atlasColumns * 52}px ${atlasRows * 52}px`
      }}
    />
  )
}

function PetPackInspectionReport({ report }: { report: PetPackInspectionResult | null }) {
  if (!report) return null
  const errors = Array.isArray(report.errors) ? report.errors : []
  const pack = report.pack
  const provenance = pack?.provenance || {}
  const conflict = pack?.conflict

  return (
    <div className={report.valid ? 'inspection-report' : 'inspection-report invalid'}>
      <div className="inspection-summary">
        <strong>{report.folderName || 'Pet pack'}</strong>
        <span>{pack ? `${pack.actionCount} 动作 · ${pack.version}` : '未读取到 manifest'}</span>
      </div>
      {pack?.previewSprite ? (
        <div className="pet-pack-preview">
          <SpriteFrame sprite={pack.previewSprite} action={pack.previewAction} />
          <div>
            <strong>{pack.displayName}</strong>
            <span>{pack.id}</span>
            <span>默认 {pack.defaultAction} · 点击 {pack.clickAction}</span>
            {provenance.sourceUrl ? <span>来源 {provenance.sourceUrl}</span> : null}
            {provenance.assetAuthor ? <span>作者 {provenance.assetAuthor}</span> : null}
            {provenance.license ? <span>许可 {provenance.license}</span> : null}
            {provenance.originalFormat ? <span>格式 {provenance.originalFormat}</span> : null}
            {conflict?.decision ? <span>冲突 {conflict.decision} · {conflict.installedVersion || 'none'} {'->'} {conflict.incomingVersion || 'none'}</span> : null}
          </div>
        </div>
      ) : null}
      {errors.length ? (
        <div className="inspection-block error">
          <strong>错误</strong>
          {errors.map((error) => <span key={error}>{error}</span>)}
        </div>
      ) : null}
    </div>
  )
}

export interface PetPacksSectionProps {
  petPacks: PetPacksViewState
  petPackInspection: PetPackInspectionResult | null
  working: boolean
  onInspectPetPack: () => void | Promise<void>
  onClearPetPackInspection: () => void | Promise<void>
  onImportPetPack: () => void | Promise<void>
  onExportPetPack: (packId: string) => void | Promise<void>
  onSetActivePetPack: (packId: string) => void | Promise<void>
  onRemovePetPack: (packId: string) => void | Promise<void>
}

export function PetPacksSection({
  petPacks,
  petPackInspection,
  working,
  onInspectPetPack,
  onClearPetPackInspection,
  onImportPetPack,
  onExportPetPack,
  onSetActivePetPack,
  onRemovePetPack
}: PetPacksSectionProps) {
  return (
    <div className="pet-pack-panel">
      <div className="plugin-log-header">
        <div>
          <h2>Pet Packs</h2>
          <span>当前 {petPacks.activePackId}</span>
        </div>
        <div className="plugin-log-actions">
          <button type="button" className="ghost" onClick={onInspectPetPack} disabled={working}>选择并检查</button>
          <button
            type="button"
            className="primary"
            onClick={onImportPetPack}
            disabled={working || !petPackInspection?.selectionId || !petPackInspection?.valid}
          >
            导入整包
          </button>
        </div>
      </div>

      {petPackInspection ? (
        <div className="inspection-row">
          <PetPackInspectionReport report={petPackInspection} />
          <button type="button" className="danger-text" onClick={onClearPetPackInspection} disabled={working}>
            清除选择
          </button>
        </div>
      ) : null}

      <div className="pet-pack-list">
        {petPacks.packs.length === 0 ? (
          <div className="empty-chat">暂无 Pet pack</div>
        ) : petPacks.packs.map((pack) => (
          <div className={pack.active ? 'pet-pack-row active' : 'pet-pack-row'} key={`${pack.source}:${pack.id}`}>
            <div className="pet-pack-identity">
              <SpriteFrame sprite={pack.previewSprite} action={pack.previewAction} />
              <div>
                <strong>{pack.displayName}</strong>
                <span>{pack.id} · {pack.version}</span>
                <span>{pack.source} · {pack.actionCount || 0} 动作</span>
                {pack.error ? <span className="danger-text">{pack.error}</span> : null}
              </div>
            </div>
            <div className="pet-pack-actions">
              <button type="button" className="ghost" disabled={working || pack.source === 'built-in' || pack.valid === false} onClick={() => onExportPetPack(pack.id)}>
                导出
              </button>
              <button type="button" className="ghost" disabled={working || pack.active || pack.valid === false} onClick={() => onSetActivePetPack(pack.id)}>
                {pack.active ? '使用中' : '启用'}
              </button>
              <button type="button" className="danger-text" disabled={working || pack.active || pack.source === 'built-in'} onClick={() => onRemovePetPack(pack.id)}>
                删除
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}
