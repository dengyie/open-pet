import type {
  ActionEntry,
  PetPackInspectionResult,
  PetPackPreviewAction,
  PetPackRenderMode,
  PetPackRigInteropReport,
  PetPackRigSummary,
  PetPackSummary,
  PetPacksViewState
} from '@openpet/shared/src/openpet-contracts.ts'

export type PetPackRigSummaryLike = Partial<Omit<PetPackRigSummary, 'interopReport'>> & {
  interopReport?: PetPackRigInteropReport | null
}

export type PetPackWithV2 = Omit<PetPackSummary, 'rootPath' | 'renderMode' | 'rigSummary'> & {
  rootPath?: string
  renderMode?: PetPackRenderMode | string
  rigSummary?: PetPackRigSummaryLike | null
}

export const isRigRenderMode = (renderMode?: string): boolean => (
  renderMode === 'live2d-open'
  || renderMode === 'skeleton-spine'
  || renderMode === 'live2d-cubism'
)

export const resolveRenderModeBadge = (renderMode?: string): { label: 'Live2D' | 'Spine' | 'Cubism' | 'Sprite'; tone: string } => {
  switch (renderMode) {
    case 'live2d-open':
      return { label: 'Live2D', tone: 'badge-accent' }
    case 'skeleton-spine':
      return { label: 'Spine', tone: 'badge-accent' }
    case 'live2d-cubism':
      return { label: 'Cubism', tone: 'badge-warning' }
    default:
      return { label: 'Sprite', tone: 'badge-neutral' }
  }
}

export const getRigCapabilityChips = (
  rigSummary?: PetPackRigSummaryLike | null
): Array<{ key: string; label: string; kind?: 'stat' | 'feature' }> => {
  if (!rigSummary) return []
  const chips: Array<{ key: string; label: string; kind?: 'stat' | 'feature' }> = []
  if (typeof rigSummary.cubismVersion === 'number' && rigSummary.cubismVersion > 0) {
    chips.push({ key: 'cubismVersion', label: `Cubism v${rigSummary.cubismVersion}`, kind: 'feature' })
  }
  if (typeof rigSummary.boneCount === 'number') {
    chips.push({ key: 'bones', label: `bones ${rigSummary.boneCount}`, kind: 'stat' })
  }
  if (typeof rigSummary.partCount === 'number') {
    chips.push({ key: 'parts', label: `parts ${rigSummary.partCount}`, kind: 'stat' })
  }
  if (typeof rigSummary.ikCount === 'number' && rigSummary.ikCount > 0) {
    chips.push({ key: 'ik', label: `IK ${rigSummary.ikCount}`, kind: 'stat' })
  }
  if (typeof rigSummary.animationCount === 'number') {
    chips.push({ key: 'animations', label: `animations ${rigSummary.animationCount}`, kind: 'stat' })
  }
  if (typeof rigSummary.expressionCount === 'number' && rigSummary.expressionCount > 0) {
    chips.push({ key: 'expressions', label: `expressions ${rigSummary.expressionCount}`, kind: 'stat' })
  }
  if (typeof rigSummary.parameterCount === 'number' && rigSummary.parameterCount > 0) {
    chips.push({ key: 'parameters', label: `params ${rigSummary.parameterCount}`, kind: 'stat' })
  }
  if (typeof rigSummary.hitAreaCount === 'number' && rigSummary.hitAreaCount > 0) {
    chips.push({ key: 'hitAreas', label: `hitAreas ${rigSummary.hitAreaCount}`, kind: 'stat' })
  }
  if (rigSummary.hasPhysics) {
    chips.push({ key: 'physics', label: 'Physics', kind: 'feature' })
  }
  if (rigSummary.hasPose) {
    chips.push({ key: 'pose', label: 'Pose', kind: 'feature' })
  }
  if (rigSummary.hasDisplayInfo) {
    chips.push({ key: 'displayInfo', label: 'CDI', kind: 'feature' })
  }
  if (rigSummary.hasUserData) {
    const label = typeof rigSummary.userDataCount === 'number' && rigSummary.userDataCount > 0
      ? `UserData ${rigSummary.userDataCount}`
      : 'UserData'
    chips.push({ key: 'userData', label, kind: 'feature' })
  }
  if (Array.isArray(rigSummary.skins) && rigSummary.skins.length > 1) {
    chips.push({ key: 'skins', label: `Skins ${rigSummary.skins.length}`, kind: 'feature' })
  }
  return chips
}

export const shouldShowByoCubismNotice = (
  pack?: Pick<PetPackWithV2, 'renderMode' | 'rigSummary'> | null
): boolean => {
  if (!pack) return false
  const isCubism = pack.renderMode === 'live2d-cubism' || Boolean(pack.rigSummary?.requiresCubismCore)
  return isCubism && pack.rigSummary?.coreAvailable !== true
}

const getRigInteropWarnings = (rigSummary?: PetPackRigSummaryLike | null): string[] => (
  Array.isArray(rigSummary?.interopReport?.warnings)
    ? rigSummary.interopReport.warnings.filter(
        (warning): warning is string => typeof warning === 'string' && warning.trim().length > 0
      )
    : []
)

function SpriteFrame({
  sprite,
  action,
  alt = '',
  className = 'sprite-frame'
}: {
  sprite?: string
  action?: ActionEntry | PetPackPreviewAction | null
  alt?: string
  className?: string
}) {
  if (!sprite) return <div className="pet-pack-thumb" />
  const frameWidth = Number(action?.frameWidth || 0)
  const frameHeight = Number(action?.frameHeight || 0)
  if (!action || !frameWidth || !frameHeight) {
    return <img className="pet-pack-thumb" src={sprite} alt={alt} />
  }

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

export function PetPackRigSummaryBlock({
  pack,
  testIdPrefix = 'pet-pack'
}: {
  pack: PetPackWithV2
  testIdPrefix?: string
}) {
  const rigSummary = pack.rigSummary
  const showByoCubismNote = shouldShowByoCubismNotice(pack)
  const interopWarnings = getRigInteropWarnings(rigSummary)
  const capabilityChips = getRigCapabilityChips(rigSummary)

  if (!capabilityChips.length && !interopWarnings.length && !showByoCubismNote) return null

  return (
    <div className="pet-pack-rig-summary" data-testid={`${testIdPrefix}-rig-summary`}>
      {capabilityChips.length ? (
        <div className="pet-pack-rig-stats">
          {capabilityChips.map((chip) => (
            <span key={chip.key} data-chip-kind={chip.kind || 'stat'}>
              {chip.label}
            </span>
          ))}
        </div>
      ) : null}
      {interopWarnings.length ? (
        <div className="pet-pack-rig-warnings" data-testid={`${testIdPrefix}-spine-warnings`}>
          <strong>Spine Interop 提示</strong>
          {interopWarnings.map((warning) => <span key={warning}>{warning}</span>)}
        </div>
      ) : null}
      {showByoCubismNote ? (
        <div className="pet-pack-byo-cubism-note" data-testid={`${testIdPrefix}-byo-cubism-note`}>
          <strong>BYO Cubism Core</strong>
          <span>尚未配置专有 live2dcubismcore.min.js。导入不受阻塞，桌宠会先以静态预览图运行；可在 Service -&gt; Live2D &amp; Rig Worker 配置本地 Core JS。</span>
        </div>
      ) : null}
    </div>
  )
}

function PetPackInspectionReport({ report }: { report: PetPackInspectionResult | null }) {
  if (!report) return null
  const errors = Array.isArray(report.errors) ? report.errors : []
  const warnings = Array.isArray(report.warnings) ? report.warnings : []
  const pack = (report.pack || null) as PetPackWithV2 | null
  const provenance = pack?.provenance || {}
  const conflict = pack?.conflict
  const renderBadge = pack ? resolveRenderModeBadge(pack.renderMode) : null

  return (
    <div className={report.valid ? 'inspection-report' : 'inspection-report invalid'}>
      <div className="inspection-summary">
        <div className="pet-pack-title-row">
          <strong>{report.folderName || 'Pet pack'}</strong>
          {renderBadge ? (
            <span className={`badge ${renderBadge.tone}`} data-testid="pet-pack-inspection-render-mode">
              {renderBadge.label}
            </span>
          ) : null}
        </div>
        <span>{pack ? `${pack.actionCount} 动作 · ${pack.version}` : '未读取到 manifest'}</span>
      </div>
      {pack ? (
        <div className="pet-pack-preview">
          <SpriteFrame sprite={pack.previewSprite} action={pack.previewAction} alt={pack.displayName} />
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
      {pack ? <PetPackRigSummaryBlock pack={pack} /> : null}
      {warnings.length ? (
        <div className="inspection-block warning" data-testid="pet-pack-inspection-warnings">
          <strong>提示</strong>
          {warnings.map((warning) => <span key={warning}>{warning}</span>)}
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
        ) : petPacks.packs.map((rawPack) => {
          const pack = rawPack as PetPackWithV2
          const renderBadge = resolveRenderModeBadge(pack.renderMode)
          const showRigSummary = isRigRenderMode(pack.renderMode)
          return (
            <div className={pack.active ? 'pet-pack-row active' : 'pet-pack-row'} key={`${pack.source}:${pack.id}`}>
              <div className="pet-pack-row-main">
                <div className="pet-pack-identity">
                  <SpriteFrame sprite={pack.previewSprite} action={pack.previewAction} alt={pack.displayName} />
                  <div>
                    <div className="pet-pack-title-row">
                      <strong>{pack.displayName}</strong>
                      <span className={`badge ${renderBadge.tone}`} data-testid={`pet-pack-render-mode-${pack.id}`}>
                        {renderBadge.label}
                      </span>
                    </div>
                    <span>{pack.id} · {pack.version}</span>
                    <span>{pack.source} · {pack.actionCount || 0} 动作</span>
                    {pack.error ? <span className="danger-text">{pack.error}</span> : null}
                  </div>
                </div>
                {showRigSummary ? (
                  <PetPackRigSummaryBlock pack={pack} testIdPrefix={`pet-pack-row-${pack.id}`} />
                ) : null}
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
          )
        })}
      </div>
    </div>
  )
}
