import React, { useEffect, useMemo, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { clearImageCandidateSession, createWebApi, getCreatorPackagePreviews, loadGeneratedImageCandidates, normalizeCreatorRun, readImageCandidateSession, restoreGeneratedImageCandidates, saveImageCandidateSession, submitImageCandidateJob } from './api.mjs'
import './styles.css'

type Json = Record<string, any>
type Job = Json & { jobId: string; status: string }
type Candidate = Json & {
  candidateId: string
  sha256: string
  relativePath: string
  technicalEligible: boolean
  recommended: boolean
}
type ActionReview = Json & { ok: boolean; candidates?: Candidate[]; failureCode?: string; warningCodes?: string[] }
type GeneratedReference = { relativePath: string; sha256: string; previewDataUrl: string }

type CreationMode = 'live2d-rig' | 'skeleton-spine' | 'video-sprite' | 'image-sprite'
type DecomposeBackend = 'hybrid-quality' | 'see-through-http' | 'api-multiscale' | 'psd-import' | 'fixture'

const CREATION_MODE_OPTIONS: ReadonlyArray<{ value: CreationMode; label: string }> = [
  { value: 'live2d-rig', label: 'Live2D 绑定' },
  { value: 'skeleton-spine', label: '骨架 / Spine' },
  { value: 'video-sprite', label: '视频 / 精灵' },
  { value: 'image-sprite', label: '纯图像精灵' }
]

const DECOMPOSE_BACKEND_OPTIONS: ReadonlyArray<{ value: DecomposeBackend; label: string }> = [
  { value: 'hybrid-quality', label: 'hybrid-quality（See-through + 云端精修）' },
  { value: 'see-through-http', label: 'see-through-http（本地 / Colab GPU Worker）' },
  { value: 'api-multiscale', label: 'api-multiscale（云端 VLM 多尺度）' },
  { value: 'psd-import', label: 'psd-import（PSD / 分层图导入）' },
  { value: 'fixture', label: 'fixture（离线测试模板）' }
]

const RIG_QA_CANONICAL_GATES = [
  'schema-valid',
  'mesh-integrity',
  'alpha-coverage',
  'motion-distinctness',
  'physics-stability',
  'ik-validity',
  'hit-areas-valid'
] as const

const api = createWebApi()

function isUnauthorizedError(reason: unknown): boolean {
  if (!reason || typeof reason !== 'object') return false
  const error = reason as { status?: unknown; message?: unknown }
  return error.status === 401 || (typeof error.message === 'string' && error.message.toLowerCase() === 'unauthorized')
}

function readFileBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(new Error('读取参考图失败'))
    reader.onload = () => resolve(String(reader.result || '').split(',', 2)[1] || '')
    reader.readAsDataURL(file)
  })
}

function Login({
  onLogin,
  notice
}: {
  onLogin: (password: string) => Promise<void>
  notice?: string
}) {
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  return <main className="login-page"><section className="login-card">
    <div className="eyebrow">OPENPET <span>/</span> PRIVATE MESH</div>
    <h1>连接 OpenPet</h1>
    <p>控制台通过 EasyTier 私有网络连接广州 Backend。生成由 Backend 执行；Provider session 由桌面端连接提供，导入需要 Shell。</p>
    <form onSubmit={async (event) => {
      event.preventDefault()
      setBusy(true)
      setError('')
      try { await onLogin(password) } catch (reason) { setError(reason instanceof Error ? reason.message : '登录失败') }
      finally { setBusy(false) }
    }}>
      <label>Web 密码<input type="password" value={password} onChange={(event) => setPassword(event.target.value)} autoFocus autoComplete="current-password" /></label>
      <button className="primary" disabled={busy || !password}>{busy ? '连接中…' : '进入控制台'}</button>
    </form>
    {notice && !error ? <div className="error" role="status">{notice}</div> : null}
    {error ? <div className="error" role="alert">{error}</div> : null}
  </section></main>
}

function IdentityCandidateCard({
  candidate,
  runId,
  selected,
  disabled,
  confirming,
  onSelect,
  onAccept,
  onConfirm,
  onCancel,
  onUnauthorized
}: {
  candidate: Candidate
  runId: string
  selected: boolean
  disabled: boolean
  confirming: boolean
  onSelect: () => void
  onAccept: () => void
  onConfirm: () => void
  onCancel: () => void
  onUnauthorized?: (reason: unknown) => void
}) {
  const [preview, setPreview] = useState('')
  const [previewError, setPreviewError] = useState('')

  useEffect(() => {
    let canceled = false
    if (!candidate.previewable || !candidate.relativePath) return undefined
    void api.assetPreview(runId, candidate.relativePath).then((value) => {
      if (!canceled && value?.ok && typeof value.previewDataUrl === 'string') setPreview(value.previewDataUrl)
      else if (!canceled) setPreviewError(value?.message || '候选图暂不可预览')
    }).catch((reason) => {
      if (canceled) return
      if (isUnauthorizedError(reason)) {
        onUnauthorized?.(reason)
        return
      }
      setPreviewError(reason instanceof Error ? reason.message : '候选图暂不可预览')
    })
    return () => { canceled = true }
  }, [candidate.previewable, candidate.relativePath, runId])

  return <article className={`candidate-card ${selected ? 'selected' : ''}`}>
    <button type="button" className="candidate-choice" onClick={onSelect} disabled={disabled} aria-pressed={selected}>
      {preview ? <img className="candidate-preview" src={preview} alt={`候选 ${candidate.candidateId}`} />
        : <span className="candidate-preview placeholder">{previewError || '正在加载候选图…'}</span>}
      <span className="candidate-copy">
        <strong>{candidate.candidateId}</strong>
        <span>{candidate.recommended ? '推荐候选' : candidate.technicalEligible ? '可选，有质量提示' : '技术校验未通过'}</span>
        {typeof candidate.score === 'number' ? <span>质量分 {candidate.score}</span> : null}
        {Array.isArray(candidate.qualityWarningCodes) && candidate.qualityWarningCodes.length
          ? <span className="warning-text">{candidate.qualityWarningCodes.join(' · ')}</span> : null}
        <code title={candidate.sha256}>{candidate.sha256.slice(0, 16)}…</code>
      </span>
      <span className="radio-mark" aria-hidden="true" />
    </button>
    {confirming ? <div className="override-confirmation">
      <strong>仍采用未达推荐标准的候选？</strong>
      <span>自动质量提示会保留在 run 记录中，后续动作将以此形象为准。</span>
      <div className="row"><button type="button" className="primary" disabled={disabled} onClick={onConfirm}>确认并继续</button><button type="button" className="ghost" onClick={onCancel}>返回</button></div>
    </div> : null}
    {!confirming && selected ? <button type="button" className="secondary candidate-accept" disabled={disabled || !candidate.technicalEligible || !candidate.sha256} onClick={candidate.recommended ? onAccept : onSelect}>
      {candidate.recommended ? '接受此形象并生成动作' : '查看质量提示并选择'}
    </button> : null}
  </article>
}

function ActionCandidateCard({
  candidate,
  actionId,
  runId,
  selected,
  disabled,
  confirming,
  onSelect,
  onAccept,
  onConfirm,
  onCancel,
  onUnauthorized
}: {
  candidate: Candidate
  actionId: string
  runId: string
  selected: boolean
  disabled: boolean
  confirming: boolean
  onSelect: () => void
  onAccept: () => void
  onConfirm: () => void
  onCancel: () => void
  onUnauthorized?: (reason: unknown) => void
}) {
  const [preview, setPreview] = useState('')
  const [previewError, setPreviewError] = useState('')

  useEffect(() => {
    let canceled = false
    if (!candidate.previewable || !candidate.relativePath) return undefined
    void api.assetPreview(runId, candidate.relativePath).then((value) => {
      if (!canceled && value?.ok && typeof value.previewDataUrl === 'string') setPreview(value.previewDataUrl)
      else if (!canceled) setPreviewError(value?.message || '候选图暂不可预览')
    }).catch((reason) => {
      if (canceled) return
      if (isUnauthorizedError(reason)) {
        onUnauthorized?.(reason)
        return
      }
      setPreviewError(reason instanceof Error ? reason.message : '候选图暂不可预览')
    })
    return () => { canceled = true }
  }, [candidate.previewable, candidate.relativePath, runId])

  return <article className={`candidate-card ${selected ? 'selected' : ''}`}>
    <button type="button" className="candidate-choice" onClick={onSelect} disabled={disabled} aria-pressed={selected}>
      {preview ? <img className="candidate-preview" src={preview} alt={`${actionId} 动作候选 ${candidate.candidateId}`} />
        : <span className="candidate-preview placeholder">{previewError || '正在加载候选图…'}</span>}
      <span className="candidate-copy">
        <strong>{candidate.candidateId}</strong>
        <span>{candidate.recommended ? '推荐候选' : candidate.technicalEligible ? '可选，有质量提示' : '技术校验未通过'}</span>
        {typeof candidate.score === 'number' ? <span>质量分 {candidate.score}</span> : null}
        {Array.isArray(candidate.qualityWarningCodes) && candidate.qualityWarningCodes.length
          ? <span className="warning-text">{candidate.qualityWarningCodes.join(' · ')}</span> : null}
        <code title={candidate.sha256}>{candidate.sha256?.slice(0, 16)}…</code>
      </span>
      <span className="radio-mark" aria-hidden="true" />
    </button>
    {confirming ? <div className="override-confirmation">
      <strong>仍采用未达推荐标准的动作？</strong>
      <span>动作质量提示会保留在 run 记录中。</span>
      <div className="row"><button type="button" className="primary" disabled={disabled} onClick={onConfirm}>确认采用</button><button type="button" className="ghost" onClick={onCancel}>返回</button></div>
    </div> : null}
    {!confirming && selected ? <button type="button" className="secondary candidate-accept" disabled={disabled || !candidate.technicalEligible || !/^[a-f0-9]{64}$/i.test(candidate.sha256)} onClick={candidate.recommended ? onAccept : onSelect}>
      {candidate.recommended ? '采用此动作候选' : '查看质量提示并选择'}
    </button> : null}
  </article>
}

function CreatorPackagePreview({
  run,
  omittedActionIds,
  onUnauthorized
}: {
  run: Json
  omittedActionIds: string[]
  onUnauthorized?: (reason: unknown) => void
}) {
  const previews = getCreatorPackagePreviews(run)
  const [images, setImages] = useState<Record<string, string>>({})
  const [errors, setErrors] = useState<Record<string, string>>({})

  useEffect(() => {
    let canceled = false
    setImages({})
    setErrors({})
    void Promise.all(previews.map(async (preview) => {
      try {
        const result = await api.assetPreview(preview.runId, preview.relativePath)
        if (result?.ok === false || typeof result?.previewDataUrl !== 'string') throw new Error(result?.message || '资源暂不可预览')
        return { kind: preview.kind, value: result.previewDataUrl }
      } catch (reason) {
        return {
          kind: preview.kind,
          error: reason instanceof Error ? reason.message : '资源暂不可预览',
          unauthorized: isUnauthorizedError(reason) ? reason : null
        }
      }
    })).then((results) => {
      if (canceled) return
      const unauthorizedResult = results.find((result) => 'unauthorized' in result && result.unauthorized)
      if (unauthorizedResult && 'unauthorized' in unauthorizedResult && unauthorizedResult.unauthorized) {
        onUnauthorized?.(unauthorizedResult.unauthorized)
        return
      }
      const nextImages: Record<string, string> = {}
      const nextErrors: Record<string, string> = {}
      results.forEach((result) => {
        if ('value' in result && result.value) nextImages[result.kind] = result.value
        if ('error' in result && result.error) nextErrors[result.kind] = result.error
      })
      setImages(nextImages)
      setErrors(nextErrors)
    })
    return () => { canceled = true }
  }, [run.runId, previews.map((preview) => `${preview.kind}:${preview.relativePath}`).join('|')])

  const packageState = run.qualityFirst?.package || null
  const visualEvaluation = packageState?.visualEvaluation || {}
  const recommended = visualEvaluation.recommended === true || visualEvaluation.gate?.ok === true
  const hasReview = previews.some((preview) => preview.kind === 'review-board')

  if (!previews.length && !omittedActionIds.length && !packageState) return null
  return <section className="panel package-preview-panel">
    <div className="panel-heading"><div><span className="step-number">03</span><h2>生成成品</h2><p>这里显示最近一次 Backend 打包的动作图和最终评估图。</p></div><span className={`tag ${recommended ? '' : 'tag-warning'}`}>{recommended ? '评估通过' : '需要复查'}</span></div>
    {previews.length ? <div className="package-preview-grid">{previews.map((preview) => <article className="package-preview-card" key={preview.kind}>
      <strong>{preview.label}</strong>
      {images[preview.kind] ? <img src={images[preview.kind]} alt={preview.label} /> : <div className="package-preview-placeholder">{errors[preview.kind] || '正在加载成品…'}</div>}
      <code title={preview.relativePath}>{preview.relativePath}</code>
    </article>)}</div> : <div className="empty-state package-empty-state"><strong>当前 run 没有可预览的最终包</strong><span>如果刚完成生成，请刷新页面；如果状态为 recovery-required，请先修复失败动作。</span></div>}
    {Array.isArray(visualEvaluation.qualityWarningCodes) && visualEvaluation.qualityWarningCodes.length ? <p className="warning-text package-note">最终评估提示：{visualEvaluation.qualityWarningCodes.join(' · ')}</p> : null}
    {Array.isArray(omittedActionIds) && omittedActionIds.length ? <p className="warning-text package-note">质量门省略动作：{omittedActionIds.join(' · ')}</p> : null}
    {!hasReview && previews.length ? <p className="muted package-note">最终评估图尚未生成，当前只显示可用的动作图。</p> : null}
  </section>
}

function WebRigQaPanel({
  runId,
  rigQa,
  onUnauthorized
}: {
  runId: string
  rigQa: Json
  onUnauthorized?: (reason: unknown) => void
}) {
  const [contactSheetUrl, setContactSheetUrl] = useState('')
  const [previewError, setPreviewError] = useState('')
  const contactSheetPath = String(rigQa.contactSheetRelativePath || rigQa.contactSheetPath || 'qa/contact-sheet.png').trim()

  useEffect(() => {
    let canceled = false
    setContactSheetUrl('')
    setPreviewError('')
    if (!runId || !contactSheetPath) return undefined
    void api.assetPreview(runId, contactSheetPath).then((res) => {
      if (canceled) return
      if (res?.ok !== false && typeof res?.previewDataUrl === 'string') setContactSheetUrl(res.previewDataUrl)
      else setPreviewError(res?.message || '3×2 QA Contact Sheet 暂不可预览')
    }).catch((reason) => {
      if (canceled) return
      if (isUnauthorizedError(reason)) {
        onUnauthorized?.(reason)
        return
      }
      setPreviewError(reason instanceof Error ? reason.message : '3×2 QA Contact Sheet 加载失败')
    })
    return () => { canceled = true }
  }, [runId, contactSheetPath])

  const rawGates = Array.isArray(rigQa.gates) ? rigQa.gates as Json[] : []
  const byId = new Map<string, Json>()
  for (const gate of rawGates) {
    if (gate && typeof gate.id === 'string' && gate.id) byId.set(gate.id, gate)
  }
  const gates: Json[] = []
  for (const id of RIG_QA_CANONICAL_GATES) {
    gates.push(byId.get(id) || { id, ok: undefined, detail: '' })
    byId.delete(id)
  }
  for (const extra of byId.values()) gates.push(extra)
  const passedCount = gates.filter((gate) => (gate.ok ?? gate.passed) === true).length
  const overallOk = typeof rigQa.ok === 'boolean'
    ? rigQa.ok
    : gates.every((gate) => (gate.ok ?? gate.passed) === true)

  return <section className="panel rig-qa-panel" data-testid="web-rig-qa-panel">
    <div className="panel-heading">
      <div>
        <span className="step-number">QA</span>
        <h2>Rig QA 质量门审查</h2>
        <p>{passedCount}/{gates.length} 项自动门禁通过 · renderMode: {rigQa.renderMode || '-'} · rigType: {rigQa.rigType || '-'}</p>
      </div>
      <span className={`tag ${overallOk ? '' : 'tag-error'}`}>{overallOk ? 'QA 通过' : 'QA 未通过'}</span>
    </div>
    <div className="rig-qa-gate-grid">
      {gates.map((gate) => {
        const passed = gate.ok ?? gate.passed
        const label = passed === true ? '通过' : passed === false ? '失败' : '待检'
        return <article className={`rig-qa-gate-card ${passed === true ? 'ok' : passed === false ? 'error' : ''}`.trim()} key={gate.id} data-testid={`web-rig-qa-gate-${gate.id}`}>
          <div className="run-heading">
            <code>{gate.id}</code>
            <span className={`tag ${passed === true ? '' : passed === false ? 'tag-error' : 'tag-warning'}`}>{label}</span>
          </div>
          {gate.detail ? <span className="muted">{gate.detail}</span> : null}
        </article>
      })}
    </div>
    {contactSheetPath ? <div className="rig-qa-sheet-box">
      <div className="run-heading"><strong>3×2 QA Contact Sheet</strong><code>{contactSheetPath}</code></div>
      {contactSheetUrl ? <img className="generated-preview" data-testid="web-rig-qa-contact-sheet" src={contactSheetUrl} alt="3x2 Rig QA Contact Sheet" />
        : <div className="package-preview-placeholder">{previewError || '正在加载 3×2 QA Contact Sheet…'}</div>}
    </div> : null}
  </section>
}

function App() {
  const [loggedIn, setLoggedIn] = useState(api.hasToken())
  const [loginNotice, setLoginNotice] = useState('')
  const [health, setHealth] = useState<Json | null>(null)
  const [creator, setCreator] = useState<Json | null>(null)
  const [refreshing, setRefreshing] = useState(false)
  const [refreshError, setRefreshError] = useState('')
  const [name, setName] = useState('')
  const [prompt, setPrompt] = useState('')
  const [creationMode, setCreationMode] = useState<CreationMode>('video-sprite')
  const [decomposeBackend, setDecomposeBackend] = useState<DecomposeBackend>('hybrid-quality')
  const [file, setFile] = useState<File | null>(null)
  const [candidateCount, setCandidateCount] = useState(3)
  const [job, setJob] = useState<Job | null>(null)
  const [imageJob, setImageJob] = useState<Job | null>(null)
  const [imageJobRequestVersion, setImageJobRequestVersion] = useState(0)
  const [imageCandidates, setImageCandidates] = useState<GeneratedReference[]>([])
  const [selectedImageCandidate, setSelectedImageCandidate] = useState('')
  const [result, setResult] = useState<Json | null>(null)
  const [selectedCandidateId, setSelectedCandidateId] = useState('')
  const [confirmingCandidateId, setConfirmingCandidateId] = useState('')
  const [selectedActionCandidateKey, setSelectedActionCandidateKey] = useState('')
  const [confirmingActionCandidateKey, setConfirmingActionCandidateKey] = useState('')
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const imageRequestVersion = useRef(0)
  const busyOperationVersion = useRef(0)

  const resetWorkspaceState = ({ clearForm = false }: { clearForm?: boolean } = {}) => {
    imageRequestVersion.current += 1
    busyOperationVersion.current += 1
    setHealth(null)
    setCreator(null)
    setRefreshing(false)
    setRefreshError('')
    if (clearForm) {
      setName('')
      setPrompt('')
      setCreationMode('video-sprite')
      setDecomposeBackend('hybrid-quality')
      setFile(null)
    }
    setJob(null)
    setImageJob(null)
    setImageCandidates([])
    setSelectedImageCandidate('')
    setResult(null)
    setSelectedCandidateId('')
    setConfirmingCandidateId('')
    setSelectedActionCandidateKey('')
    setConfirmingActionCandidateKey('')
    setMessage('')
    setBusy(false)
  }

  const handleUnauthorizedError = (reason: unknown): boolean => {
    if (!isUnauthorizedError(reason)) return false
    api.clearToken()
    resetWorkspaceState()
    setLoggedIn(false)
    setLoginNotice('Web 登录会话已过期或失效，请重新输入密码连接。')
    return true
  }

  const reportError = (reason: unknown, fallback: string) => {
    if (handleUnauthorizedError(reason)) return
    setMessage(reason instanceof Error ? reason.message : fallback)
  }

  const runRefresh = async () => {
    const requestSessionRevision = api.sessionRevision()
    setRefreshing(true)
    setRefreshError('')
    try {
      const [nextHealth, nextCreator] = await Promise.all([api.health(), api.creatorState()])
      if (api.sessionRevision() !== requestSessionRevision) return
      setHealth(nextHealth)
      setCreator(nextCreator)
    } catch (reason) {
      if (api.sessionRevision() !== requestSessionRevision) return
      if (handleUnauthorizedError(reason)) return
      setHealth(null)
      setRefreshError(reason instanceof Error ? reason.message : 'Backend 不可用')
    } finally {
      if (api.sessionRevision() === requestSessionRevision) setRefreshing(false)
    }
  }

  useEffect(() => {
    if (!loggedIn) return undefined
    void runRefresh()
    return undefined
  }, [loggedIn])

  useEffect(() => {
    if (!loggedIn) return undefined
    const handlePageHide = () => {
      void api.logoutKeepalive()
    }
    window.addEventListener('pagehide', handlePageHide)
    return () => window.removeEventListener('pagehide', handlePageHide)
  }, [loggedIn])

  useEffect(() => {
    if (!loggedIn) return undefined
    const snapshot = readImageCandidateSession()
    if (!snapshot) return undefined
    let canceled = false
    const requestSessionRevision = api.sessionRevision()
    const requestVersion = imageRequestVersion.current
    setPrompt(snapshot.prompt)
    setSelectedImageCandidate(snapshot.selectedRelativePath)
    setImageJobRequestVersion(requestVersion)
    void restoreGeneratedImageCandidates(api, snapshot.jobId).then(({ job: restoredJob, candidates }) => {
      if (canceled || api.sessionRevision() !== requestSessionRevision || imageRequestVersion.current !== requestVersion) return
      setImageJob(restoredJob)
      if (restoredJob.status === 'succeeded') {
        setImageCandidates(candidates)
        const selected = candidates.some((candidate) => candidate.relativePath === snapshot.selectedRelativePath)
          ? snapshot.selectedRelativePath
          : ''
        setSelectedImageCandidate(selected)
        setMessage(candidates.length
          ? `已恢复 ${candidates.length} 张 Backend 候选参考图。`
          : '候选任务已完成，但候选图已过期或无法预览。')
      } else if (['failed', 'canceled', 'interrupted'].includes(restoredJob.status)) {
        setMessage(restoredJob.error?.message || `图片任务${restoredJob.status === 'failed' ? '失败' : '已停止'}`)
      }
    }).catch((reason) => {
      if (!canceled && api.sessionRevision() === requestSessionRevision) reportError(reason, '候选任务恢复失败')
    })
    return () => { canceled = true }
  }, [loggedIn])

  useEffect(() => {
    if (!job || !['queued', 'running'].includes(job.status)) return undefined
    let canceled = false
    let inFlight = false
    let completed = false
    const requestSessionRevision = api.sessionRevision()
    const isCurrentSession = () => !canceled && api.sessionRevision() === requestSessionRevision
    const poll = async () => {
      if (inFlight || completed || !isCurrentSession()) return
      inFlight = true
      try {
        const next = await api.job(job.jobId)
        if (!isCurrentSession()) return
        if (next.status === 'succeeded') {
          if (completed) return
          completed = true
          setJob(next)
          setResult(next.result || null)
          setMessage(next.result?.message || '任务完成，请检查生成结果。')
          await runRefresh()
        } else if (['failed', 'canceled', 'interrupted'].includes(next.status)) {
          completed = true
          setJob(next)
          setMessage(next.error?.message || `任务${next.status === 'failed' ? '失败' : '已停止'}`)
        } else {
          setJob(next)
        }
      } catch (reason) {
        if (isCurrentSession()) reportError(reason, '任务状态读取失败')
      } finally {
        inFlight = false
      }
    }
    void poll()
    const timer = window.setInterval(() => { void poll() }, 1500)
    return () => { canceled = true; window.clearInterval(timer) }
  }, [job?.jobId, job?.status])

  useEffect(() => {
    if (!imageJob || !['queued', 'running'].includes(imageJob.status)) return undefined
    let canceled = false
    let inFlight = false
    let completed = false
    const requestSessionRevision = api.sessionRevision()
    const isCurrentSession = () => !canceled && api.sessionRevision() === requestSessionRevision
    const poll = async () => {
      if (inFlight || completed || !isCurrentSession()) return
      inFlight = true
      try {
        const next = await api.job(imageJob.jobId)
        if (!isCurrentSession()) return
        if (next.status === 'succeeded') {
          if (completed) return
          completed = true
          const candidates: GeneratedReference[] = await loadGeneratedImageCandidates(api, next)
          if (isCurrentSession()) {
            setImageJob(next)
            if (imageRequestVersion.current !== imageJobRequestVersion) {
              setImageCandidates([])
              setSelectedImageCandidate('')
              setMessage('候选生成期间形象描述或参考图已更改，本次候选未应用。')
              return
            }
            if (candidates.length) {
              setImageCandidates(candidates)
              setSelectedImageCandidate('')
              setMessage(`Backend 已生成 ${candidates.length} 张候选参考图，请选择一张继续。`)
            } else {
              setMessage('图片任务已完成，但没有可预览且完整性校验通过的候选图。')
            }
          }
        } else if (['failed', 'canceled', 'interrupted'].includes(next.status)) {
          completed = true
          setImageJob(next)
          setMessage(next.error?.message || `图片任务${next.status === 'failed' ? '失败' : '已停止'}`)
        } else {
          setImageJob(next)
        }
      } catch (reason) {
        if (isCurrentSession()) reportError(reason, '图片任务状态读取失败')
      } finally {
        inFlight = false
      }
    }
    void poll()
    const timer = window.setInterval(() => { void poll() }, 1500)
    return () => { canceled = true; window.clearInterval(timer) }
  }, [imageJob?.jobId, imageJob?.status, imageJobRequestVersion])

  const rawRun = result?.run || creator?.backendLastRun || creator?.lastRun?.run || creator?.lastRun || null
  const diagnosticsFallback = result?.diagnostics || creator?.diagnostics || creator?.lastRun?.diagnostics || null
  const currentRun = normalizeCreatorRun(rawRun, diagnosticsFallback)
  const diagnostics = currentRun?.diagnostics || diagnosticsFallback
  const qualityFirst = currentRun?.qualityFirst || diagnostics?.progress?.qualityFirst || null
  const backendOwnedRun = currentRun?.creatorExecution === 'backend'
  const rigQa = currentRun?.rigQa || diagnostics?.progress?.rigQa || currentRun?.progress?.rigQa || null
  const isRigCreationMode = creationMode === 'live2d-rig' || creationMode === 'skeleton-spine'
  const isFixtureRigMode = isRigCreationMode && decomposeBackend === 'fixture'
  const identityReview = qualityFirst?.identityReview || null
  const candidates = (identityReview?.candidates || []) as Candidate[]
  const progress = useMemo(() => Math.max(0, Math.min(100, Number(job?.progress?.percent || 0))), [job?.progress?.percent])
  const backendOnline = health?.status === 'ok'
  const shellReady = creator?.dashboard?.available === true
  const active = Boolean(job && ['queued', 'running'].includes(job.status))
  const selectedReferenceCandidate = imageCandidates.find((candidate) => candidate.relativePath === selectedImageCandidate) || null
  const imageReference = selectedReferenceCandidate
    ? { relativePath: selectedReferenceCandidate.relativePath, sha256: selectedReferenceCandidate.sha256 }
    : null

  if (!loggedIn) return <Login notice={loginNotice} onLogin={async (password) => {
    await api.login(password)
    setLoginNotice('')
    setLoggedIn(true)
  }} />

  const schedule = (promise: Promise<Json>, success: string) => {
    const requestSessionRevision = api.sessionRevision()
    const busyVersion = ++busyOperationVersion.current
    setBusy(true)
    setMessage('')
    void promise.then((next) => {
      if (api.sessionRevision() !== requestSessionRevision) return
      setJob({ jobId: next.jobId, status: 'queued' })
      setMessage(success)
    }).catch((reason) => {
      if (api.sessionRevision() === requestSessionRevision) reportError(reason, '请求失败')
    }).finally(() => {
      if (busyOperationVersion.current === busyVersion) setBusy(false)
    })
  }

  const generateImagePreview = async () => {
    if (!backendOnline) {
      setMessage('Backend 当前离线，请确认连接后点击“刷新状态”。')
      return
    }
    if (!prompt.trim()) {
      setMessage('请先填写形象与风格描述。')
      return
    }
    if (file && (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > 1_100_000)) {
      throw new Error('参考图必须是 PNG、JPEG 或 WebP，且不能超过 1.1 MB。')
    }
    const requestVersion = ++imageRequestVersion.current
    const requestPrompt = prompt.trim()
    const requestFile = file
    const requestCandidateCount = candidateCount
    const busyVersion = ++busyOperationVersion.current
    setBusy(true)
    setImageCandidates([])
    setSelectedImageCandidate('')
    setMessage(`正在向 Backend 提交 ${requestCandidateCount} 张候选参考图任务。`)
    try {
      const referenceImage = requestFile ? {
        fileName: requestFile.name,
        mimeType: requestFile.type,
        dataBase64: await readFileBase64(requestFile)
      } : undefined
      if (imageRequestVersion.current !== requestVersion) {
        return
      }
      const next = await submitImageCandidateJob(api, {
        prompt: requestPrompt,
        candidateCount: requestCandidateCount,
        ...(referenceImage ? { referenceImage } : {})
      }, { isCurrent: () => imageRequestVersion.current === requestVersion })
      if (!next) {
        if (imageRequestVersion.current === requestVersion) setMessage('形象描述或参考图已更改，本次候选任务未应用。')
        return
      }
      setImageJobRequestVersion(requestVersion)
      setImageJob({ jobId: next.jobId, status: 'queued' })
    } finally {
      if (busyOperationVersion.current === busyVersion) setBusy(false)
    }
  }

  const generate = async () => {
    if (!backendOnline) {
      setMessage('Backend 当前离线，请确认连接后点击“刷新状态”。')
      return
    }
    if (!name.trim() || !prompt.trim() || (!file && !imageReference && !isFixtureRigMode)) {
      setMessage('完整生成需要宠物名称、形象描述和参考图，或先生成 Backend 图片预览。')
      return
    }
    if (!imageReference && file && (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > 1_100_000)) {
      throw new Error('参考图必须是 PNG、JPEG 或 WebP，且不能超过 1.1 MB。')
    }
    const referenceImage = imageReference || !file
      ? undefined
      : { fileName: file.name, mimeType: file.type, dataBase64: await readFileBase64(file) }
    schedule(api.generate({
      backend: 'web',
      runId: `web-${Date.now()}`,
      characterName: name.trim(),
      stylePrompt: prompt.trim(),
      ...(creationMode !== 'video-sprite' ? { creationMode } : {}),
      ...(isRigCreationMode ? { decomposeBackend } : {}),
      ...(imageReference ? { generatedImage: imageReference } : referenceImage ? { referenceImage } : {})
    }), 'Backend 全流程生成任务已提交。')
  }

  const acceptCandidate = (candidate: Candidate, override = false) => {
    if (!backendOnline || !currentRun?.runId || !candidate.technicalEligible || !/^[a-f0-9]{64}$/i.test(candidate.sha256)) return
    schedule(api.approveIdentity(currentRun.runId, {
      candidateId: candidate.candidateId,
      sha256: candidate.sha256,
      ...(override ? { qualityOverride: true, acknowledgedWarningCodes: candidate.qualityWarningCodes || [] } : {})
    }), `已提交候选 ${candidate.candidateId}，Backend 将继续生成动作。`)
    setConfirmingCandidateId('')
  }

  const acceptActionCandidate = (actionId: string, candidate: Candidate, override = false) => {
    if (!backendOnline || !currentRun?.runId || !candidate.technicalEligible || !/^[a-f0-9]{64}$/i.test(candidate.sha256)) return
    schedule(api.approveActionCandidate(currentRun.runId, {
      actionId,
      candidateId: candidate.candidateId,
      sha256: candidate.sha256,
      ...(override ? { qualityOverride: true, acknowledgedWarningCodes: candidate.qualityWarningCodes || [] } : {})
    }), `已提交 ${actionId} 动作候选 ${candidate.candidateId}，Backend 将继续校验并整理结果。`)
    setConfirmingActionCandidateKey('')
  }

  const logout = async () => {
    resetWorkspaceState({ clearForm: true })
    setLoginNotice('')
    setLoggedIn(false)
    await api.logout()
  }

  return <main className="app-shell">
    <header className="topbar">
      <div><div className="eyebrow">OPENPET <span>/</span> CREATOR STUDIO</div><h1>新宠物生成工作台</h1><p>广州 Backend · EasyTier 私有网络</p></div>
      <div className="top-actions">
        <div className={`connection-pill ${backendOnline ? 'online' : ''}`}><span />{backendOnline ? 'Backend 在线' : 'Backend 未连接'}</div>
        <div className={`connection-pill ${shellReady ? 'online' : ''}`}><span />{shellReady ? '桌面 Shell 在线' : '等待桌面 Shell'}</div>
        <button type="button" className="ghost" disabled={refreshing} onClick={() => void runRefresh()}>{refreshing ? '刷新中…' : '刷新状态'}</button>
        <button className="ghost" onClick={() => void logout()}>退出</button>
      </div>
    </header>

    <div className="architecture-note"><strong>链路说明</strong><span>活动 Backend session 由桌面端连接并提供 Provider key；图片和完整 Creator 质量优先流程由广州 Backend 生成、审核和打包；桌面 Shell 负责本机宠物库导入与激活。</span></div>
    {refreshError ? <div className="error row" role="alert" style={{ justifyContent: 'space-between' }}>
      <span>Backend 状态刷新失败：{refreshError}</span>
      <button type="button" className="secondary" disabled={refreshing} onClick={() => void runRefresh()}>{refreshing ? '重试中…' : '重试'}</button>
    </div> : null}
    {message ? <div className="message" role="status">{message}</div> : null}

    <section className="workspace-grid">
      <article className="panel create-panel">
        <div className="panel-heading"><div><span className="step-number">01</span><h2>定义新形象</h2><p>上传已有图片，或先生成候选参考图。</p></div><span className="tag">quality-first</span></div>
        <div className="mode-field">
          <span className="field-caption">生成模式</span>
          <div className="segmented" role="group" aria-label="生成模式" data-testid="web-creation-mode-selector">
            {CREATION_MODE_OPTIONS.map((option) => (
              <button
                key={option.value}
                type="button"
                className={creationMode === option.value ? 'active' : ''}
                aria-pressed={creationMode === option.value}
                data-testid={`web-creation-mode-${option.value}`}
                onClick={() => setCreationMode(option.value)}
              >
                {option.label}
              </button>
            ))}
          </div>
        </div>
        {isRigCreationMode ? <label>层分解后端<select data-testid="web-decompose-backend-select" value={decomposeBackend} onChange={(event) => setDecomposeBackend(event.target.value as DecomposeBackend)}>
          {DECOMPOSE_BACKEND_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
        </select></label> : null}
        <label>宠物名称<input value={name} onChange={(event) => setName(event.target.value)} placeholder="例如 Mango Fox" maxLength={100} /></label>
        <label>形象与风格描述<textarea value={prompt} onChange={(event) => { imageRequestVersion.current += 1; clearImageCandidateSession(); setPrompt(event.target.value); setImageCandidates([]); setSelectedImageCandidate('') }} placeholder="橘金色的小狐狸，明亮像素风，正面站立，透明背景" rows={4} maxLength={8000} /></label>
        <label>已有参考图（可选）<input type="file" accept="image/png,image/jpeg,image/webp" onChange={(event) => { imageRequestVersion.current += 1; clearImageCandidateSession(); setFile(event.target.files?.[0] || null); setImageCandidates([]); setSelectedImageCandidate('') }} /></label>
        <div className="row upload-row">
          <span className="muted">{file ? `${file.name} · 最大 1.1 MB` : '不上传图片时将直接按描述生成；上传时生成结果会参考此图'}</span>
        </div>
        <label>候选数量<select value={candidateCount} onChange={(event) => setCandidateCount(Number(event.target.value))}><option value={1}>1 张</option><option value={2}>2 张</option><option value={3}>3 张</option></select></label>
        {!backendOnline ? <p className="warning-text package-note" role="status">{refreshing ? '正在检查 Backend 连接状态…' : 'Backend 当前离线，已禁用生成与提交操作。请确认连接后点击“刷新状态”或“重试”。'}</p> : null}
        <button className="secondary wide" disabled={!backendOnline || busy || Boolean(imageJob && ['queued', 'running'].includes(imageJob.status)) || !prompt.trim()} onClick={() => void generateImagePreview().catch((reason) => reportError(reason, '候选参考图生成失败'))}>生成候选参考图（Backend）</button>
        <button className="primary wide" disabled={!backendOnline || busy || active || !name.trim() || !prompt.trim() || (!file && !imageReference && !isFixtureRigMode)} onClick={() => void generate().catch((reason) => reportError(reason, '生成任务提交失败'))}>提交 Backend 全流程生成</button>
        <p className="footnote">身份候选确认、动作生成与 QA、最终 package 都由 Backend 执行；活动 Provider session 由桌面端维持，Shell 负责本机导入和激活。</p>
      </article>

      <article className="panel task-panel">
        <div className="panel-heading"><div><span className="step-number">02</span><h2>生成进度</h2><p>进度由 Backend Job 队列汇报。</p></div><span className={`tag ${job?.status === 'failed' ? 'tag-error' : ''}`}>{job?.status || '尚未开始'}</span></div>
        {job ? <>
          <div className="progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress}><span style={{ width: `${progress}%` }} /></div>
          <div className="progress-label"><span>{job.progress?.phase || job.status}</span><strong>{progress}%</strong></div>
          {job.error?.message ? <div className="error" role="alert">{job.error.message}</div> : null}
        </> : <div className="empty-state"><span className="empty-icon">✦</span><strong>等待生成任务</strong><span>提交之后，这里会显示当前阶段与结果。</span></div>}
        {currentRun ? <div className="run-summary">
          <div className="run-heading"><span className="muted">最近的生成记录</span><code>{currentRun.runId || '处理中'}</code></div>
          <strong>{currentRun.message || currentRun.workflowState || qualityFirst?.phase || 'Creator 状态已更新'}</strong>
          {qualityFirst?.phase ? <span className="muted">阶段：{qualityFirst.phase}</span> : null}
        </div> : null}
        {imageJob ? <div className="run-summary image-run-summary">
          <div className="run-heading"><span className="muted">Backend 图片任务</span><code>{imageJob.jobId}</code></div>
          <strong>{imageJob.progress?.phase || imageJob.status}</strong>
          {imageJob.error?.message ? <div className="error" role="alert">{imageJob.error.message}</div> : null}
          {imageCandidates.length ? <>
            <div className="reference-candidate-grid">{imageCandidates.map((candidate, index) => <article className={`candidate-card ${selectedImageCandidate === candidate.relativePath ? 'selected' : ''}`} key={candidate.relativePath}>
              <button type="button" className="candidate-choice" onClick={() => {
                setSelectedImageCandidate(candidate.relativePath)
                if (imageJob?.jobId) saveImageCandidateSession({ jobId: imageJob.jobId, prompt, selectedRelativePath: candidate.relativePath })
              }} aria-pressed={selectedImageCandidate === candidate.relativePath}>
                <img className="candidate-preview" src={candidate.previewDataUrl} alt={`候选参考图 ${index + 1}`} />
                <span className="candidate-copy"><strong>候选 {index + 1}</strong><span>Backend SHA-256 已记录</span><code title={candidate.sha256}>{candidate.sha256.slice(0, 16)}…</code></span>
                <span className="radio-mark" aria-hidden="true" />
              </button>
            </article>)}</div>
            <button className="secondary wide" disabled={!backendOnline || busy || active || !name.trim() || !prompt.trim() || !imageReference} onClick={() => void generate().catch((reason) => reportError(reason, 'Creator 流程提交失败'))}>以选中候选图继续完整宠物流程</button>
          </> : null}
        </div> : null}
      </article>
    </section>

    {currentRun?.runId && rigQa ? <WebRigQaPanel
      runId={currentRun.runId}
      rigQa={rigQa}
      onUnauthorized={handleUnauthorizedError}
    /> : null}

    {currentRun?.runId && (qualityFirst?.package || qualityFirst?.packageReview || (qualityFirst?.omittedActionIds || []).length) ? <CreatorPackagePreview
      run={currentRun}
      omittedActionIds={Array.isArray(qualityFirst?.omittedActionIds) ? qualityFirst.omittedActionIds : []}
      onUnauthorized={handleUnauthorizedError}
    /> : null}

    {identityReview?.status === 'pending' && currentRun?.runId ? <section className="panel review-panel">
      <div className="panel-heading"><div><span className="step-number">03</span><h2>选择形象候选</h2><p>逐张查看候选图；只有你确认后才会开始生成动作。</p></div><span className="tag">等待人工选择</span></div>
      <div className="candidate-grid">{candidates.map((candidate) => <IdentityCandidateCard
        key={candidate.candidateId}
        candidate={candidate}
        runId={currentRun.runId}
        selected={selectedCandidateId === candidate.candidateId}
        disabled={!backendOnline || busy || active || (!backendOwnedRun && !shellReady) || !candidate.technicalEligible || !/^[a-f0-9]{64}$/i.test(candidate.sha256)}
        confirming={confirmingCandidateId === candidate.candidateId}
        onSelect={() => {
          setSelectedCandidateId(candidate.candidateId)
          if (!candidate.recommended) setConfirmingCandidateId(candidate.candidateId)
          else setConfirmingCandidateId('')
        }}
        onAccept={() => acceptCandidate(candidate)}
        onConfirm={() => acceptCandidate(candidate, true)}
        onCancel={() => setConfirmingCandidateId('')}
        onUnauthorized={handleUnauthorizedError}
      />)}</div>
    </section> : null}

    {identityReview?.status === 'failed' && currentRun?.runId ? <section className="panel recovery-panel">
      <div><span className="step-number">03</span><h2>身份生成失败</h2><p>可以重新运行身份生成；这会再次调用图片 Provider。</p></div>
      <button className="secondary" disabled={!backendOnline || busy || active || (!backendOwnedRun && !shellReady)} onClick={() => {
        if (!window.confirm('重新生成身份可能产生新的 Provider 用量，继续吗？')) return
        schedule(api.retryIdentity(currentRun.runId), '身份重试任务已提交。')
      }}>重试身份生成</button>
    </section> : null}

    {qualityFirst?.actionResults && Object.keys(qualityFirst.actionResults).length > 0 && currentRun?.runId ? <section className="panel review-panel">
      <div className="panel-heading"><div><span className="step-number">04</span><h2>动作候选与修复</h2><p>采用已有候选不新增图片费用；重试会重新调用图片 Provider。</p></div><span className="tag">{backendOwnedRun ? '广州 Backend 执行' : '桌面 Shell 执行'}</span></div>
      <div className="action-review-list">{Object.entries(qualityFirst.actionResults as Record<string, ActionReview>).map(([actionId, actionResult]) => {
        const candidates = Array.isArray(actionResult.candidates) ? actionResult.candidates : []
        const hasSelectableCandidates = candidates.some((candidate) => candidate.technicalEligible && /^[a-f0-9]{64}$/i.test(candidate.sha256 || ''))
        return <article className="action-review" key={actionId}>
          <div className="run-heading"><strong>{actionId}</strong><span className={`tag ${actionResult.ok ? '' : 'tag-error'}`}>{actionResult.ok ? '已通过' : actionResult.failureCode || '待处理'}</span></div>
          {actionResult.warningCodes?.length ? <p className="warning-text">{actionResult.warningCodes.join(' · ')}</p> : null}
          {candidates.length ? <div className="candidate-grid">{candidates.map((candidate) => {
            const candidateKey = `${actionId}:${candidate.candidateId}`
            return <ActionCandidateCard
              key={candidate.candidateId}
              candidate={candidate}
              actionId={actionId}
              runId={currentRun.runId}
              selected={selectedActionCandidateKey === candidateKey}
              disabled={!backendOnline || busy || active || (!backendOwnedRun && !shellReady) || actionResult.ok || !candidate.technicalEligible || !/^[a-f0-9]{64}$/i.test(candidate.sha256 || '')}
              confirming={confirmingActionCandidateKey === candidateKey}
              onSelect={() => {
                setSelectedActionCandidateKey(candidateKey)
                if (!candidate.recommended) setConfirmingActionCandidateKey(candidateKey)
                else setConfirmingActionCandidateKey('')
              }}
              onAccept={() => acceptActionCandidate(actionId, candidate)}
              onConfirm={() => acceptActionCandidate(actionId, candidate, true)}
              onCancel={() => setConfirmingActionCandidateKey('')}
              onUnauthorized={handleUnauthorizedError}
            />
          })}</div> : null}
          {!actionResult.ok ? <div className="row action-controls">
            {hasSelectableCandidates ? <span className="muted">可选择上方已生成候选，或重新生成此动作。</span> : <span className="muted">没有可采用的已生成候选。</span>}
            <button className="secondary" disabled={!backendOnline || busy || active || (!backendOwnedRun && !shellReady)} onClick={() => {
              if (!window.confirm(`重试 ${actionId} 会再次调用图片 Provider，继续吗？`)) return
              schedule(api.retryAction(currentRun.runId, actionId), `${actionId} 动作重试已提交。`)
            }}>重试动作</button>
          </div> : null}
        </article>
      })}</div>
    </section> : null}

    {qualityFirst?.phase === 'recovery-required' && currentRun?.runId ? <section className="panel recovery-panel">
      <div><span className="step-number">03</span><h2>需要恢复处理</h2><p>Backend 已在 Creator run 中保留恢复清单和生成证据。可先重试身份或动作；导入恢复包仍需桌面 Shell。</p></div>
      <button className="secondary" disabled={!backendOnline || busy || active || (!backendOwnedRun && !shellReady)} onClick={() => schedule(api.exportRecovery(currentRun.runId), '恢复包校验任务已提交。')}>校验恢复包</button>
    </section> : null}

    {currentRun?.runId && currentRun.mode !== 'web-image' && ['review-required', 'preview-ready', 'import-failed', 'ready_for_review'].includes(String(currentRun.workflowState)) ? <section className="panel import-panel">
      <div><span className="step-number">04</span><h2>检查并导入</h2><p>导入和激活会写入桌面宠物库；继续之前请确认形象与动作质量。</p></div>
      <button className="primary" disabled={!backendOnline || busy || active || !shellReady} onClick={() => {
        if (!window.confirm('确认将这次生成的可用动作导入并激活到桌面宠物库？')) return
        schedule(api.importActions(currentRun.runId), '导入任务已提交，等待桌面 Shell 完成操作。')
      }}>确认导入并激活</button>
    </section> : null}

    <footer className="footer-note">Provider key 和 Shell bridge token 不进入浏览器存储；Web 登录令牌只保存在当前页面内存。</footer>
  </main>
}

createRoot(document.getElementById('root')!).render(<React.StrictMode><App /></React.StrictMode>)
