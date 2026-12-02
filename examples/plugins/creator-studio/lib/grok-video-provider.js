const crypto = require('node:crypto')
const fs = require('node:fs/promises')
const path = require('node:path')

const {
  DEFAULT_REQUEST_TIMEOUT_MS,
  discoverVideoModels,
  fetchBytes,
  fetchJson,
  isMuseVideoModel,
  isSupportedVideoModel,
  normalizeApiKey,
  normalizeBaseUrl,
  providerCapabilityError
} = require('./video-provider-capabilities')

const DEFAULT_POLL_INTERVAL_MS = 5_000
const DEFAULT_MAX_OUTPUT_BYTES = 256 * 1024 * 1024
const MAX_PROMPT_LENGTH = 8_000
const SAFE_FILENAME = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/
const VIDEO_MIME_TYPES = new Set(['video/mp4', 'video/webm', 'video/quicktime'])
const TERMINAL_SUCCESS = new Set(['completed', 'complete', 'succeeded', 'success', 'done'])
const TERMINAL_FAILURE = new Set(['failed', 'failure', 'canceled', 'cancelled', 'error'])

const grokVideoError = (message, code = 'grok_video_provider_invalid', details = {}) => {
  const error = providerCapabilityError(message, code, details)
  error.name = 'GrokVideoProviderError'
  return error
}

const sleep = (ms, signal) => new Promise((resolve, reject) => {
  if (signal?.aborted) {
    reject(signal.reason || grokVideoError('video generation was canceled', 'video_provider_canceled'))
    return
  }
  const cleanup = () => signal?.removeEventListener('abort', onAbort)
  const onResolve = () => {
    cleanup()
    resolve()
  }
  const onAbort = () => {
    clearTimeout(timer)
    cleanup()
    reject(signal.reason || grokVideoError('video generation was canceled', 'video_provider_canceled'))
  }
  const timer = setTimeout(onResolve, ms)
  signal?.addEventListener('abort', onAbort, { once: true })
})

const normalizeTaskId = (payload) => {
  const value = payload?.id || payload?.task_id || payload?.taskId || payload?.data?.id || payload?.data?.task_id
  const taskId = String(value || '').trim()
  if (!taskId || taskId.length > 256 || /[\u0000-\u001f\u007f]/.test(taskId)) throw grokVideoError('video provider did not return a task id', 'video_provider_invalid_response')
  return taskId
}

const normalizeStatus = (payload) => String(payload?.status || payload?.state || payload?.data?.status || '').trim().toLowerCase()

const scrubFailureText = (value, secret = '') => String(value || '')
  .replace(secret ? new RegExp(secret.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g') : /$^/, '[redacted]')
  .replace(/[\u0000-\u001f\u007f]/g, ' ')
  .replace(/Bearer\s+\S+/gi, 'Bearer [redacted]')
  .replace(/data:[^,\s]+,[A-Za-z0-9+/=]{24,}/gi, 'data:[redacted]')
  .replace(/\b(?:api[\s_-]*key|secret|credential|token)\b/gi, '[redacted]')
  .replace(/\b(?:sk|key)-[A-Za-z0-9_-]{12,}\b/gi, '[redacted]')
  .replace(/https?:\/\/\S+/gi, '[url]')
  .trim()
  .slice(0, 240)

const terminalFailureDetail = (payload, secret = '') => {
  const task = payload?.data && typeof payload.data === 'object' ? payload.data : payload
  const nested = task?.error && typeof task.error === 'object' ? task.error : task
  const code = scrubFailureText(nested?.code || task?.error_code || task?.code, secret)
  const message = scrubFailureText(nested?.message || task?.message || (typeof task?.error === 'string' ? task.error : ''), secret)
  if (!code && !message) return { detail: '', retryable: false }
  const retryable = typeof nested?.retryable === 'boolean'
    ? nested.retryable
    : typeof task?.retryable === 'boolean'
      ? task.retryable
      : /(?:timeout|timed out|deadline|connect|connection|temporar|overload|rate.?limit|\b429\b|\b5\d\d\b|unavailable|try again)/i.test(`${code} ${message}`)
  return { detail: [code, message].filter(Boolean).join(': '), retryable }
}

const terminalFailureCode = (detail) => {
  // Some Muse versions wrap an unacknowledged image-message submission in
  // generation_failed. This supplies no artistic verdict and cannot safely
  // authorize another paid task, even if the server suggests switching accounts.
  if (/\bsubmission_outcome_unknown\b|\bsubmission outcome unknown\b|带图消息提交状态未知/i.test(detail)) return 'video_generation_outcome_unknown'
  // These failures cannot be repaired by changing the action prompt. Keep the
  // accepted task, but stop both provider retries and creative replacements.
  if (/\b(?:upstream_attachment_broken|native_video_unavailable)\b|参考素材上传未确认|上游附件失效|附件[^。；;]{0,40}(?:从未|未能|没有|无法).{0,24}进入(?:生成)?上下文|零上传流量|zero upload traffic/i.test(detail)) return 'video_provider_unavailable'
  // Muse can accept a task and then fail before submitting the image message
  // when its web session cannot load the chat composer. This is a channel
  // outage, not an artistic rejection, so do not spend more creative tasks.
  if (/(?:页面加载超时|未出现聊天输入框|未确认会话失效|page\s+load\s+timeout|chat\s+input\s+(?:did\s+not\s+appear|unavailable))/i.test(detail)) return 'video_provider_unavailable'
  if (/(?:\b429\b|too many requests|rate.?limit|频控|限流)/i.test(detail)) return 'video_provider_rate_limited'
  if (/(?:provider_unavailable|service[ _-]unavailable|upstream unavailable|上游服务暂不可用)/i.test(detail)) return 'video_provider_unavailable'
  return 'video_generation_failed'
}

const normalizePrompt = (value) => {
  const prompt = String(value || '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim()
  if (!prompt || prompt.length > MAX_PROMPT_LENGTH) throw grokVideoError('video prompt is invalid')
  return prompt
}

const normalizePositiveInteger = (value, label, min, max) => {
  const normalized = Number(value)
  if (!Number.isInteger(normalized) || normalized < min || normalized > max) throw grokVideoError(`${label} is invalid`)
  return normalized
}

const VIDEO_ASPECT_RATIOS = new Set(['1:1', '16:9', '9:16', '4:3', '3:4', '3:2', '2:3'])

const normalizeAspectRatio = (value) => {
  const raw = String(value || '').trim()
  if (!raw) return '16:9'
  if (VIDEO_ASPECT_RATIOS.has(raw)) return raw
  const match = /^(\d{2,5})x(\d{2,5})$/i.exec(raw)
  if (!match) throw grokVideoError('video aspect ratio is invalid')
  const width = Number(match[1])
  const height = Number(match[2])
  const divisor = (a, b) => {
    while (b) [a, b] = [b, a % b]
    return a
  }
  const ratio = `${width / divisor(width, height)}:${height / divisor(width, height)}`
  if (!VIDEO_ASPECT_RATIOS.has(ratio)) throw grokVideoError('video aspect ratio is invalid')
  return ratio
}

const createRequestBody = ({ model, prompt, referenceDataUrl, seconds, size, request = {} } = {}) => {
  const body = { model, prompt }
  // Muse's gateway requires only the images array; single-image fields collide
  // with its legacy field conversion. Grok retains its native first-frame object.
  const muse = isMuseVideoModel(model)
  if (referenceDataUrl) {
    if (muse) body.images = [referenceDataUrl]
    else body.image = { url: referenceDataUrl }
  }
  // Muse ignores `seconds`. Keep caller durations intact and make its default
  // explicit using the six-second duration verified against the live channel.
  if (seconds !== undefined || muse) body.duration = muse ? Math.max(seconds ?? 6, 6) : seconds
  body.aspect_ratio = normalizeAspectRatio(request.aspect_ratio || size)
  body.resolution = String(request.resolution || '720p').trim().toLowerCase()
  if (!['480p', '720p', '1080p'].includes(body.resolution)) throw grokVideoError('video resolution is invalid')
  return body
}

const readReferenceDataUrl = async ({ referenceDataUrl, referencePath, referenceMimeType = 'image/png' } = {}) => {
  if (referenceDataUrl !== undefined) {
    const value = String(referenceDataUrl || '').trim()
    if (!/^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/i.test(value)) throw grokVideoError('video reference data URL is invalid')
    return value
  }
  if (!referencePath) return undefined
  const absolute = path.resolve(String(referencePath))
  const mimeType = String(referenceMimeType || '').toLowerCase()
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(mimeType)) throw grokVideoError('video reference MIME type is invalid')
  let bytes
  try {
    bytes = await fs.readFile(absolute)
  } catch {
    throw grokVideoError('video reference could not be read', 'video_reference_unavailable')
  }
  if (!bytes.length || bytes.length > 16 * 1024 * 1024) throw grokVideoError('video reference size is invalid')
  return `data:${mimeType};base64,${bytes.toString('base64')}`
}

const extractContentUrl = (payload) => {
  const value = payload?.url || payload?.content_url || payload?.download_url || payload?.data?.url || payload?.data?.content_url
  if (!value) return ''
  try {
    const url = new URL(String(value))
    if (!['http:', 'https:'].includes(url.protocol)) return ''
    return url.toString()
  } catch {
    return ''
  }
}

const validateDownloadUrl = (value, baseUrl) => {
  let url
  let base
  try {
    url = new URL(String(value || ''))
    base = new URL(baseUrl)
  } catch {
    return ''
  }
  const allowLocalHttp = base.protocol === 'http:' && url.origin === base.origin && ['127.0.0.1', 'localhost', '::1', '[::1]'].includes(url.hostname.toLowerCase())
  if ((url.protocol !== 'https:' && !allowLocalHttp) || url.username || url.password || url.hash) return ''
  if (allowLocalHttp) return url.toString()
  const rawHost = url.hostname.toLowerCase()
  const hostname = rawHost.startsWith('[') && rawHost.endsWith(']') ? rawHost.slice(1, -1) : rawHost
  if (
    !hostname ||
    hostname === 'localhost' ||
    hostname === '::' ||
    hostname === '::1' ||
    hostname.startsWith('fe80:') ||
    hostname.startsWith('fc') ||
    hostname.startsWith('fd') ||
    hostname.startsWith('::ffff:') ||
    hostname.endsWith('.localhost') ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal') ||
    !hostname.includes('.') ||
    /^0\./.test(hostname) ||
    /^127\./.test(hostname) ||
    /^10\./.test(hostname) ||
    /^169\.254\./.test(hostname) ||
    /^192\.168\./.test(hostname) ||
    /^172\.(?:1[6-9]|2\d|3[01])\./.test(hostname) ||
    /^100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(hostname)
  ) {
    return ''
  }
  return url.toString()
}

const throwIfAborted = (signal) => {
  if (signal?.aborted) throw signal.reason || grokVideoError('video generation was canceled', 'video_provider_canceled')
}

const createGrokVideoProvider = ({ baseUrl, apiKey, fetchImpl = globalThis.fetch, sleepImpl = sleep } = {}) => {
  const normalizedBaseUrl = normalizeBaseUrl(baseUrl)
  const normalizedApiKey = normalizeApiKey(apiKey)
  if (typeof fetchImpl !== 'function') throw grokVideoError('video provider fetch implementation is required')
  if (typeof sleepImpl !== 'function') throw grokVideoError('video provider sleep implementation is required')

  const requestJson = (options) => fetchJson({
    fetchImpl,
    baseUrl: normalizedBaseUrl,
    apiKey: normalizedApiKey,
    ...options
  })

  const discoverModels = (options = {}) => discoverVideoModels({
    baseUrl: normalizedBaseUrl,
    apiKey: normalizedApiKey,
    fetchImpl,
    ...options
  })

  const generateVideo = async ({
    model,
    prompt,
    referenceDataUrl,
    referencePath,
    referenceMimeType,
    seconds,
    size,
    request,
    outputDir,
    outputFileName = 'video.mp4',
    signal,
    timeoutMs = DEFAULT_REQUEST_TIMEOUT_MS,
    pollIntervalMs = DEFAULT_POLL_INTERVAL_MS,
    maxPolls = 120,
    maxOutputBytes = DEFAULT_MAX_OUTPUT_BYTES,
    onProgress,
    resumeTaskId
  } = {}) => {
    const resuming = resumeTaskId !== undefined
    const normalizedModel = String(model || '').trim()
    if (!isSupportedVideoModel(normalizedModel)) throw grokVideoError('video model is not supported', 'video_model_unsupported')
    const normalizedPrompt = resuming ? '' : normalizePrompt(prompt)
    const normalizedOutputDir = path.resolve(String(outputDir || ''))
    if (!outputDir || normalizedOutputDir === path.parse(normalizedOutputDir).root) throw grokVideoError('video output directory is invalid')
    const normalizedFileName = String(outputFileName || '').trim()
    if (!SAFE_FILENAME.test(normalizedFileName) || !/\.(?:mp4|webm|mov)$/i.test(normalizedFileName)) throw grokVideoError('video output file name is invalid')
    const normalizedPollInterval = normalizePositiveInteger(pollIntervalMs, 'pollIntervalMs', 100, 60_000)
    const normalizedMaxPolls = normalizePositiveInteger(maxPolls, 'maxPolls', 1, 720)
    const normalizedMaxBytes = normalizePositiveInteger(maxOutputBytes, 'maxOutputBytes', 1, 2 * 1024 * 1024 * 1024)
    const normalizedSeconds = seconds === undefined ? undefined : normalizePositiveInteger(seconds, 'seconds', 1, 30)
    const normalizedSize = size === undefined ? undefined : String(size).trim()
    if (normalizedSize !== undefined && !/^\d{2,5}x\d{2,5}$/.test(normalizedSize)) throw grokVideoError('video size is invalid')

    const outputPath = path.join(normalizedOutputDir, normalizedFileName)
    const taskReceiptPath = `${outputPath}.task.json`
    const downloadReceiptPath = `${outputPath}.download.json`
    const submissionProofPath = `${outputPath}.submission.json`
    // A repair must never spend another Provider call on an occupied destination.
    // Keep the exclusive write below as the final guard against concurrent writes.
    for (const occupiedPath of resuming ? [] : [outputPath, taskReceiptPath, downloadReceiptPath, submissionProofPath]) {
      try {
        await fs.lstat(occupiedPath)
        throw grokVideoError('video output or accepted task receipt already exists', 'video_output_conflict', { retryable: false })
      } catch (error) {
        if (error.code !== 'ENOENT') throw error
      }
    }
    let retainedTaskId
    if (resuming) {
      try {
        const stat = await fs.lstat(taskReceiptPath)
        if (!stat.isFile() || stat.isSymbolicLink() || path.dirname(await fs.realpath(taskReceiptPath)) !== await fs.realpath(normalizedOutputDir)) throw new Error('Invalid receipt path')
        const receipt = JSON.parse(await fs.readFile(taskReceiptPath, 'utf8'))
        if (receipt.schemaVersion !== 1 || typeof resumeTaskId !== 'string' || !/^[A-Za-z0-9_-]{1,256}$/.test(resumeTaskId) || receipt.taskId !== resumeTaskId || receipt.model !== normalizedModel) throw new Error('Receipt identity mismatch')
        retainedTaskId = resumeTaskId
        let outputExists = false
        try { await fs.lstat(outputPath); outputExists = true } catch (error) { if (error.code !== 'ENOENT') throw error }
        if (outputExists) {
          const outputStat = await fs.lstat(outputPath), proofStat = await fs.lstat(downloadReceiptPath)
          if (!outputStat.isFile() || !proofStat.isFile() || outputStat.isSymbolicLink() || proofStat.isSymbolicLink() || outputStat.size > normalizedMaxBytes) throw new Error('Invalid retained output')
          const proof = JSON.parse(await fs.readFile(downloadReceiptPath, 'utf8'))
          const bytes = await fs.readFile(outputPath)
          const sha256 = crypto.createHash('sha256').update(bytes).digest('hex')
          if (!bytes.length || proof.schemaVersion !== 1 || proof.taskId !== retainedTaskId || proof.model !== normalizedModel || proof.sha256 !== sha256 || proof.byteLength !== bytes.length || !VIDEO_MIME_TYPES.has(proof.mimeType)) throw new Error('Retained download proof mismatch')
          throwIfAborted(signal)
          return Object.freeze({ taskId: retainedTaskId, relativePath: normalizedFileName, absolutePath: outputPath, sha256, mimeType: proof.mimeType, byteLength: bytes.length, model: normalizedModel, reused: true })
        }
      } catch (_) {
        throwIfAborted(signal)
        throw grokVideoError('Accepted video task receipt is missing or invalid', 'video_recovery_invalid', { retryable: false })
      }
    }
    await fs.mkdir(normalizedOutputDir, { recursive: true })
    const reference = resuming ? undefined : await readReferenceDataUrl({ referenceDataUrl, referencePath, referenceMimeType })
    throwIfAborted(signal)
    let submit
    try {
      if (!resuming) {
        const body = createRequestBody({ model: normalizedModel, prompt: normalizedPrompt, referenceDataUrl: reference, seconds: normalizedSeconds, size: normalizedSize, request })
        let idempotencyKey
        if (isMuseVideoModel(normalizedModel)) {
          const requestSha256 = crypto.createHash('sha256').update(JSON.stringify(body)).digest('hex')
          const destination = path.join(await fs.realpath(normalizedOutputDir), normalizedFileName)
          idempotencyKey = `openpet-video-${crypto.createHash('sha256').update(JSON.stringify([normalizedBaseUrl, destination, requestSha256])).digest('hex')}`
          // Persist before POST. An occupied proof is an unresolved submission,
          // even if no accepted task receipt ever reached this process.
          await fs.writeFile(submissionProofPath, `${JSON.stringify({ schemaVersion: 1, model: normalizedModel, idempotencyKey, requestSha256 }, null, 2)}\n`, { flag: 'wx', mode: 0o600 })
            .catch(error => { throw grokVideoError('cannot persist video submission identity', error.code === 'EEXIST' ? 'video_output_conflict' : 'video_submission_proof_failed', { retryable: false }) })
          throwIfAborted(signal)
        }
        submit = await requestJson({
          url: `${normalizedBaseUrl}/videos`,
          method: 'POST',
          body,
          idempotencyKey,
          retainResponseOnAbort: true,
          signal,
          timeoutMs
        })
      }
    } catch (error) {
      throwIfAborted(signal)
      // A timeout or intermediary 5xx does not prove POST was rejected. The
      // caller retries whole generations, so replay would risk a second task.
      error.retryable = false
      error.stage = 'submit'
      throw error
    }
    let taskId
    try {
      taskId = resuming ? retainedTaskId : normalizeTaskId(submit)
    } catch (error) {
      error.stage = 'submit'
      error.retryable = false
      throw error
    }
    let acceptedStage = 'poll'
    try {
      // Persist identity as soon as the upstream accepts, before polling or
      // downloading. No credentials, signed URLs or inline reference bytes.
      if (!resuming) {
        await fs.writeFile(taskReceiptPath, `${JSON.stringify({ schemaVersion: 1, taskId, model: normalizedModel }, null, 2)}\n`, { flag: 'wx', mode: 0o600 })
          .catch(() => { throw grokVideoError('cannot persist accepted video task receipt', 'video_task_receipt_failed', { retryable: false }) })
      }
      throwIfAborted(signal)
      const readAcceptedTask = async (stage, read) => {
        for (let attempt = 0; attempt < 2; attempt += 1) {
          try {
            return await read()
          } catch (error) {
            throwIfAborted(signal)
            if (attempt === 0 && error.retryable === true && !signal?.aborted) {
              await sleepImpl(normalizedPollInterval, signal)
              throwIfAborted(signal)
              continue
            }
            // Keep the paid task identity available for diagnosis. Exhausted
            // reads must never become a fresh POST in runVideoAction's retry.
            error.retryable = false
            error.taskId = taskId
            error.stage = stage
            throw error
          }
        }
      }
      let statusPayload = resuming
        ? await readAcceptedTask('poll', () => requestJson({ url: `${normalizedBaseUrl}/videos/${encodeURIComponent(taskId)}`, signal, timeoutMs }))
        : submit
      for (let poll = 0; poll < normalizedMaxPolls; poll += 1) {
        const status = normalizeStatus(statusPayload)
        onProgress?.({ taskId, status: status || 'queued', poll: poll + 1, maxPolls: normalizedMaxPolls })
        if (TERMINAL_SUCCESS.has(status)) break
        if (TERMINAL_FAILURE.has(status)) {
          const failure = terminalFailureDetail(statusPayload, normalizedApiKey)
          const failureCode = terminalFailureCode(failure.detail)
          throw Object.assign(grokVideoError(
            failure.detail ? `video provider generation failed: ${failure.detail}` : 'video provider generation failed',
            failureCode,
            // A terminal task has already consumed a paid dispatch. Preserve its
            // identity and stop the Creator from replacing it during a channel
            // outage or rate-limit window.
            { retryable: failureCode === 'video_generation_failed' ? failure.retryable : false }
          ), { taskId, stage: 'poll', providerTaskStatus: status })
        }
        if (poll === normalizedMaxPolls - 1) {
          throw Object.assign(grokVideoError('video provider polling timed out', 'video_provider_timeout', { retryable: false }), { taskId, stage: 'poll' })
        }
        await sleepImpl(normalizedPollInterval, signal)
        throwIfAborted(signal)
        statusPayload = await readAcceptedTask('poll', () => requestJson({ url: `${normalizedBaseUrl}/videos/${encodeURIComponent(taskId)}`, signal, timeoutMs }))
      }

      throwIfAborted(signal)
      acceptedStage = 'content'
      let contentResult = await readAcceptedTask('content', () => fetchBytes({
        fetchImpl,
        url: `${normalizedBaseUrl}/videos/${encodeURIComponent(taskId)}/content`,
        apiKey: normalizedApiKey,
        signal,
        timeoutMs,
        accept: 'video/*,application/json',
        maxBytes: normalizedMaxBytes
      }))
      throwIfAborted(signal)
      let contentBytes = contentResult.bytes
      let contentType = String(contentResult.response.headers?.get?.('content-type') || '').split(';')[0].toLowerCase()
      if (contentType === 'application/json' || contentType.endsWith('+json')) {
        let contentPayload
        try {
          contentPayload = JSON.parse(contentBytes.toString('utf8'))
        } catch {
          throw grokVideoError('video provider content response is invalid', 'video_provider_invalid_response')
        }
        const contentUrl = validateDownloadUrl(extractContentUrl(contentPayload), normalizedBaseUrl)
        if (!contentUrl) throw grokVideoError('video provider content response is invalid', 'video_provider_invalid_response')
        contentResult = await readAcceptedTask('content', () => fetchBytes({ fetchImpl, url: contentUrl, apiKey: '', signal, timeoutMs, accept: 'video/*', maxBytes: normalizedMaxBytes }))
        throwIfAborted(signal)
        contentBytes = contentResult.bytes
        contentType = String(contentResult.response.headers?.get?.('content-type') || '').split(';')[0].toLowerCase()
      }
      if (!contentBytes.length || contentBytes.length > normalizedMaxBytes) throw grokVideoError('video content size is invalid', 'video_content_too_large')
      if (!VIDEO_MIME_TYPES.has(contentType)) contentType = normalizedFileName.endsWith('.webm') ? 'video/webm' : normalizedFileName.endsWith('.mov') ? 'video/quicktime' : 'video/mp4'
      await fs.writeFile(outputPath, contentBytes, { flag: 'wx' }).catch(async (error) => {
        if (error.code !== 'EEXIST') throw error
        throw grokVideoError('video output file already exists', 'video_output_conflict', { retryable: false })
      })
      const sha256 = crypto.createHash('sha256').update(contentBytes).digest('hex')
      await fs.writeFile(downloadReceiptPath, `${JSON.stringify({ schemaVersion: 1, taskId, model: normalizedModel, sha256, byteLength: contentBytes.length, mimeType: contentType }, null, 2)}\n`, { flag: 'wx', mode: 0o600 })
        .catch(() => { throw grokVideoError('Cannot persist downloaded video proof', 'video_download_receipt_failed', { retryable: false }) })
      onProgress?.({ taskId, status: 'downloaded', poll: undefined, maxPolls: normalizedMaxPolls })
      return Object.freeze({ taskId, relativePath: normalizedFileName, absolutePath: outputPath, sha256, mimeType: contentType, byteLength: contentBytes.length, model: normalizedModel })
    } catch (error) {
      if (error && typeof error === 'object') {
        error.taskId = taskId
        error.stage = error.stage || acceptedStage
        if (error.code !== 'video_generation_failed') error.retryable = false
      }
      throw error
    }
  }

  const resumeVideo = ({ taskId, ...options } = {}) => generateVideo({ ...options, resumeTaskId: taskId ?? '' })
  return Object.freeze({ provider: 'mango-api', baseUrl: normalizedBaseUrl, discoverModels, generateVideo, resumeVideo })
}

module.exports = {
  DEFAULT_MAX_OUTPUT_BYTES,
  DEFAULT_POLL_INTERVAL_MS,
  createGrokVideoProvider,
  grokVideoError,
  readReferenceDataUrl
}
