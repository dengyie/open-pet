import type {
  LocalHttpConfigViewState,
  PaginatedLogsViewState,
  ServiceLogEntry,
  ServiceStatusViewState
} from '@openpet/shared/src/openpet-contracts.ts'
import type {
  Live2dCoreStatus,
  RigWorkerSettingsViewState,
  RigWorkerTestResult
} from '../features/service/api.ts'
import { Button } from '../components/Button.tsx'
import { Card, CardHeader } from '../components/Card.tsx'
import { FieldRow, ReadonlyRow } from '../components/Field.tsx'
import { EmptyState, StatusLine } from '../components/Feedback.tsx'
import { PaneScaffold } from '../components/PaneScaffold.tsx'
import { Toggle } from '../components/Toggle.tsx'

type LogExportFormat = 'json' | 'csv'

export interface ServicePaneProps {
  serviceStatus: ServiceStatusViewState
  logs: ServiceLogEntry[]
  logsPage: PaginatedLogsViewState<ServiceLogEntry>
  status: string
  saving: boolean
  onChange: (partial: Partial<LocalHttpConfigViewState>) => void
  onSave: () => void | Promise<void>
  onRotateToken: () => void | Promise<void>
  onRevokeMcpSessions: () => void | Promise<void>
  onRefreshLogs: () => void | Promise<void>
  onPrevLogsPage?: () => void | Promise<void>
  onNextLogsPage?: () => void | Promise<void>
  onExportLogs: (format: LogExportFormat) => void | Promise<void>
  onClearLogs: () => void | Promise<void>
  remoteSessionSecretDraft: string
  hasRemoteSessionSecret: boolean
  onRemoteSessionSecretDraftChange: (value: string) => void
  onClearRemoteSessionSecret: () => void
  live2dCoreStatus?: Live2dCoreStatus
  rigWorkerSettings?: RigWorkerSettingsViewState
  rigWorkerTokenDraft?: string
  rigWorkerTestResult?: RigWorkerTestResult | null
  rigWorkerBusy?: boolean
  onPickLive2dCore?: () => void | Promise<void>
  onClearLive2dCore?: () => void | Promise<void>
  onChangeRigWorkerSettings?: (partial: Partial<RigWorkerSettingsViewState>) => void
  onChangeRigWorkerTokenDraft?: (value: string) => void
  onSaveRigWorker?: () => void | Promise<void>
  onClearRigWorkerToken?: () => void | Promise<void>
  onTestRigWorker?: () => void | Promise<void>
}

const formatLogTime = (timestamp: string) => {
  if (!timestamp) return ''
  const date = new Date(timestamp)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
}

export function ServicePane({
  serviceStatus,
  logs,
  logsPage,
  status,
  saving,
  onChange,
  onSave,
  onRotateToken,
  onRevokeMcpSessions,
  onRefreshLogs,
  onPrevLogsPage,
  onNextLogsPage,
  onExportLogs,
  onClearLogs,
  remoteSessionSecretDraft,
  hasRemoteSessionSecret,
  onRemoteSessionSecretDraftChange,
  onClearRemoteSessionSecret,
  live2dCoreStatus = { configured: false, fileName: '' },
  rigWorkerSettings = { version: 0, seeThroughUrl: '', timeoutMs: 180000, hasToken: false },
  rigWorkerTokenDraft = '',
  rigWorkerTestResult = null,
  rigWorkerBusy = false,
  onPickLive2dCore,
  onClearLive2dCore,
  onChangeRigWorkerSettings,
  onChangeRigWorkerTokenDraft,
  onSaveRigWorker,
  onClearRigWorkerToken,
  onTestRigWorker
}: ServicePaneProps) {
  const config = serviceStatus.config
  const runtime = serviceStatus.runtime
  const isRemoteBackend = config.backendMode === 'remote'
  const endpoint = runtime.enabled && runtime.port
    ? isRemoteBackend
      ? `远端服务器 127.0.0.1:${runtime.port}/api/status（需 SSH 转发）`
      : `http://${runtime.host}:${runtime.port}/api/status`
    : '未启动'
  const mcpEndpoint = runtime.enabled && runtime.port
    ? isRemoteBackend
      ? `远端服务器 127.0.0.1:${runtime.port}/mcp（需 SSH 转发）`
      : `http://${runtime.host}:${runtime.port}/mcp`
    : '未启动'
  const backendConnectionLabel = runtime.backendConnectionStatus === 'ready'
    ? '已连接'
    : runtime.backendConnectionStatus === 'starting'
      ? '连接中'
      : runtime.backendConnectionStatus === 'degraded'
        ? '连接失败'
        : runtime.backendConnectionStatus === 'stopped' ? '已停止' : '未知'

  return (
    <PaneScaffold
      title="Service"
      description="Backend 连接和本地回环 HTTP API"
      actions={
        <>
          <Button variant="ghost" onClick={onRotateToken} disabled={saving}>轮换令牌</Button>
          <Button variant="primary" onClick={onSave} disabled={saving}>{saving ? '保存中' : '保存'}</Button>
        </>
      }
    >
      <Card>
        <FieldRow label="HTTP API" note={runtime.enabled ? '运行中' : '未启动'}>
          <Toggle ariaLabel="Enable HTTP API" checked={config.enabled} onChange={(enabled) => onChange({ enabled })} />
        </FieldRow>

        <label className="field-row">
          <span className="field-label">Backend 运行位置</span>
          <select className="text-input" value={config.backendMode || 'local'} onChange={(event) => onChange({ backendMode: event.target.value as 'local' | 'remote' })}>
            <option value="local">本机</option>
            <option value="remote">远端服务器（EasyTier / SSH）</option>
          </select>
        </label>
        {config.backendMode === 'remote' ? <>
          <label className="field-row"><span className="field-label">SSH alias</span><input className="text-input" value={config.sshAlias || ''} placeholder="例如 openpet-host" onChange={(event) => onChange({ sshAlias: event.target.value })} /></label>
          <label className="field-row"><span className="field-label">远端 host 端口</span><input className="text-input" type="number" min="1" max="65535" value={config.backendPort || 48330} onChange={(event) => onChange({ backendPort: Number(event.target.value) })} /></label>
          <label className="field-row"><span className="field-label">Resident session token</span><input className="text-input" type="password" autoComplete="new-password" maxLength={8192} value={remoteSessionSecretDraft} placeholder={hasRemoteSessionSecret ? '已配置，留空保持不变' : '输入远端 OPENPET_HOST_SESSION_TOKEN'} onChange={(event) => onRemoteSessionSecretDraftChange(event.target.value)} /></label>
          <div className="readonly-row"><span>Resident token</span><div className="inline-action"><strong>{hasRemoteSessionSecret ? '已配置' : '未配置'}</strong>{hasRemoteSessionSecret ? <Button variant="ghost" onClick={onClearRemoteSessionSecret} disabled={saving}>清除</Button> : null}</div></div>
        </> : null}

        <FieldRow label="监听地址" note="固定为本机回环地址">
          <input className="text-input" value="127.0.0.1" disabled />
        </FieldRow>

        <label className="field-row">
          <span className="field-label">端口</span>
          <input
            className="text-input"
            type="number"
            min="0"
            max="65535"
            value={config.port}
            onChange={(event) => onChange({ port: Number(event.target.value) })}
          />
        </label>

        <ReadonlyRow label={isRemoteBackend ? '远端回环端点' : '当前端点'} value={endpoint} mono />
        {isRemoteBackend ? <ReadonlyRow label="Backend 连接" value={backendConnectionLabel} /> : null}
        <ReadonlyRow label="访问令牌" value={config.token || '启用服务后生成'} mono />
        <ReadonlyRow label={isRemoteBackend ? '远端 MCP' : 'MCP'} value={mcpEndpoint} mono />

        <div className="readonly-row">
          <span>MCP Sessions</span>
          <div className="inline-action">
            <strong>{runtime.mcp?.activeSessions || 0}</strong>
            <Button variant="ghost" onClick={onRevokeMcpSessions} disabled={saving || !runtime.enabled || !(runtime.mcp?.activeSessions)}>
              撤销全部
            </Button>
          </div>
        </div>
      </Card>

      <Card className="service-live2d-rig-worker-card" >
        <div data-testid="service-live2d-rig-worker-card">
          <CardHeader
            title="Live2D & Rig Worker"
            description="BYO Live2D Cubism Core 本地运行时配置与 See-through GPU 分层 Worker"
          />

          <div className="readonly-row" data-testid="live2d-core-status">
            <span>BYO Live2D Cubism Core</span>
            <div className="inline-action">
              <strong>{live2dCoreStatus.configured ? `已配置: ${live2dCoreStatus.fileName}` : '未配置'}</strong>
              <Button
                variant="ghost"
                onClick={onPickLive2dCore}
                disabled={rigWorkerBusy || !onPickLive2dCore}
              >
                选择 Core JS
              </Button>
              <Button
                variant="ghost"
                onClick={onClearLive2dCore}
                disabled={rigWorkerBusy || !live2dCoreStatus.configured || !onClearLive2dCore}
              >
                清除
              </Button>
            </div>
          </div>

          <p className="field-note" data-testid="live2d-core-license-note">
            MIT / BYO 许可说明：OpenPet 核心引擎（含 openpet-rig-v1 与 Spine 解析）采用 100% MIT 协议，不内置任何专有 SDK。如需播放社区 .model3.json / .moc3 模型，请由您自行选择本地 live2dcubismcore.min.js（BYO Core）；本地文件路径仅由桌面 Shell 校验与保存，不会暴露给 HTTP 接口。
          </p>

          <label className="field-row" htmlFor="service-rig-worker-url">
            <span className="field-label">See-through GPU Worker URL</span>
            <input
              id="service-rig-worker-url"
              className="text-input"
              data-testid="rig-worker-url-input"
              type="url"
              value={rigWorkerSettings.seeThroughUrl}
              placeholder="http://127.0.0.1:8788"
              onChange={(event) => onChangeRigWorkerSettings?.({ seeThroughUrl: event.target.value })}
            />
          </label>

          <label className="field-row" htmlFor="service-rig-worker-timeout">
            <span className="field-label">Rig Worker 超时 (ms)</span>
            <input
              id="service-rig-worker-timeout"
              className="text-input"
              data-testid="rig-worker-timeout-input"
              type="number"
              min={5000}
              max={600000}
              step={1000}
              value={rigWorkerSettings.timeoutMs}
              onChange={(event) => onChangeRigWorkerSettings?.({ timeoutMs: Number(event.target.value) })}
            />
          </label>

          <label className="field-row" htmlFor="service-rig-worker-token">
            <span className="field-label">Rig Worker Bearer Token</span>
            <input
              id="service-rig-worker-token"
              className="text-input"
              data-testid="rig-worker-token-input"
              type="password"
              autoComplete="new-password"
              maxLength={8192}
              value={rigWorkerTokenDraft}
              placeholder={rigWorkerSettings.hasToken ? '已配置，留空保持不变' : '可选（保存在 Shell SecretService）'}
              onChange={(event) => onChangeRigWorkerTokenDraft?.(event.target.value)}
            />
          </label>

          <div className="readonly-row">
            <span>Worker Token 状态</span>
            <div className="inline-action">
              <strong data-testid="rig-worker-token-status">{rigWorkerSettings.hasToken ? '已配置' : '未配置'}</strong>
              <Button
                variant="ghost"
                onClick={onClearRigWorkerToken}
                disabled={rigWorkerBusy || !rigWorkerSettings.hasToken || !onClearRigWorkerToken}
              >
                清除 Token
              </Button>
            </div>
          </div>

          <div className="section-actions service-rig-worker-actions">
            <Button
              variant="ghost"
              onClick={onTestRigWorker}
              disabled={rigWorkerBusy || !onTestRigWorker}
            >
              测试连接
            </Button>
            <Button
              variant="primary"
              onClick={onSaveRigWorker}
              disabled={rigWorkerBusy || !onSaveRigWorker}
            >
              保存 Rig Worker
            </Button>
          </div>

          {rigWorkerTestResult ? (
            <div
              className={`provider-feedback ${rigWorkerTestResult.ok ? 'ok' : 'error'}`}
              data-testid="rig-worker-test-result"
            >
              <strong>{rigWorkerTestResult.ok ? 'Worker 连接正常' : 'Worker 连接异常'}</strong>
              <span>
                {rigWorkerTestResult.message || (rigWorkerTestResult.ok ? '健康检查通过' : '连接失败')}
                {rigWorkerTestResult.device ? ` · ${rigWorkerTestResult.device}` : ''}
                {rigWorkerTestResult.mode ? ` · ${rigWorkerTestResult.mode}` : ''}
                {typeof rigWorkerTestResult.vramMb === 'number' ? ` · ${rigWorkerTestResult.vramMb} MB VRAM` : ''}
              </span>
            </div>
          ) : null}
        </div>
      </Card>

      <div className="plugin-log-panel">
        <div className="plugin-log-header">
          <div>
            <h2>访问日志</h2>
            <span>第 {logsPage.page} / {logsPage.totalPages} 页 · 共 {logsPage.total} 条</span>
          </div>
          <div className="plugin-log-actions">
            <Button variant="ghost" onClick={onRefreshLogs}>刷新</Button>
            <Button variant="ghost" onClick={() => onExportLogs('json')} disabled={logs.length === 0}>JSON</Button>
            <Button variant="ghost" onClick={() => onExportLogs('csv')} disabled={logs.length === 0}>CSV</Button>
            <Button variant="ghost" onClick={onClearLogs} disabled={logs.length === 0}>清空</Button>
          </div>
        </div>
        <div className="plugin-log-list">
          {logs.length === 0 ? (
            <EmptyState>暂无请求</EmptyState>
          ) : logs.map((log) => (
            <div className={log.statusCode >= 400 ? 'plugin-log-row error service-log-row' : 'plugin-log-row service-log-row'} key={log.id}>
              <span>{formatLogTime(log.timestamp)}</span>
              <strong>{log.statusCode || '-'}</strong>
              <div>{log.method}</div>
              <p>{log.path}</p>
            </div>
          ))}
        </div>
        <div className="log-pagination">
          <Button variant="ghost" onClick={onPrevLogsPage} disabled={!onPrevLogsPage}>上一页</Button>
          <span>当前 {logs.length} 条 / 每页 {logsPage.pageSize} 条</span>
          <Button variant="ghost" onClick={onNextLogsPage} disabled={!onNextLogsPage}>下一页</Button>
        </div>
      </div>

      <StatusLine>{status}</StatusLine>
    </PaneScaffold>
  )
}
