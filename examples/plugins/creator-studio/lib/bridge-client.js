const http = require('node:http')
const https = require('node:https')

const postRepair = async (url, { method, headers, signal, body }) => {
  const endpoint = new URL(url)
  const transport = endpoint.protocol === 'https:' ? https : http
  const response = await new Promise((resolve, reject) => {
    const request = transport.request(endpoint, { method, headers, signal, timeout: 0 }, resolve)
    request.on('error', reject)
    request.end(body)
  })
  const chunks = []
  for await (const chunk of response) chunks.push(chunk)
  const status = response.statusCode
  return { ok: status >= 200 && status < 300, status, json: () => JSON.parse(Buffer.concat(chunks).toString('utf8')) }
}

const callBridge = async (route, payload = {}, { signal, repairToken } = {}) => {
  const hasCommandBridge = process.env.OPENPET_BRIDGE_URL && process.env.OPENPET_BRIDGE_TOKEN
  const baseUrl = hasCommandBridge ? process.env.OPENPET_BRIDGE_URL : process.env.OPENPET_SERVICE_BRIDGE_URL
  const token = hasCommandBridge ? process.env.OPENPET_BRIDGE_TOKEN : process.env.OPENPET_SERVICE_BRIDGE_TOKEN
  if (!baseUrl || !token) throw new Error('OpenPet bridge is not available')
  const isRepair = route === '/creator/repair'
  const post = isRepair ? postRepair : fetch
  let response
  let body
  try {
    response = await post(`${baseUrl}${route}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        ...(isRepair && repairToken ? { 'X-OpenPet-Creator-Studio-Repair-Token': repairToken } : {})
      },
      signal,
      body: JSON.stringify(payload)
    })
    body = await response.json()
  } catch (error) {
    // Losing this RPC does not establish that its paid POST was rejected.
    // Keep outer creative-candidate retries from submitting another video.
    if (route !== '/creator/model-video-generate' || signal?.aborted) throw error
    throw Object.assign(new Error('Video generation outcome is unknown after bridge transport loss'), {
      code: 'video_generation_outcome_unknown', retryable: false, cause: error
    })
  }
  if (!response.ok || body.ok === false) {
    const error = new Error(body.error || `OpenPet bridge request failed: ${response.status}`)
    if (isRepair && (response.status === 401 || response.status === 403)) error.statusCode = response.status
    const errorCode = String(body.errorCode || body.code || '').trim()
    if (/^[a-z0-9][a-z0-9_]{0,79}$/.test(errorCode)) error.code = errorCode
    if (typeof body.retryable === 'boolean') error.retryable = body.retryable
    if (/^[a-zA-Z0-9_-]{1,256}$/.test(String(body.errorDetails?.taskId || ''))) error.taskId = body.errorDetails.taskId
    if (['submit', 'poll', 'content'].includes(body.errorDetails?.stage)) error.stage = body.errorDetails.stage
    if (error.stage === 'submit' && Number.isInteger(body.errorDetails?.httpStatus) && body.errorDetails.httpStatus >= 400 && body.errorDetails.httpStatus <= 599) error.status = body.errorDetails.httpStatus
    if (error.stage === 'submit' && typeof body.errorDetails?.upstreamCode === 'string' && /^[A-Za-z0-9_.:-]{1,120}$/.test(body.errorDetails.upstreamCode)) error.upstreamCode = body.errorDetails.upstreamCode
    if (error.stage === 'submit' && typeof body.errorDetails?.providerRequestId === 'string' && /^[A-Za-z0-9_.:-]{1,160}$/.test(body.errorDetails.providerRequestId)) error.providerRequestId = body.errorDetails.providerRequestId
    if (error.stage === 'poll' && ['failed', 'failure', 'canceled', 'cancelled', 'error'].includes(body.errorDetails?.providerTaskStatus)) error.providerTaskStatus = body.errorDetails.providerTaskStatus
    if (Array.isArray(body?.errorDetails?.modelAttempts)) {
      error.modelAttempts = body.errorDetails.modelAttempts
    }
    if (body?.errorDetails?.completionError) error.completionError = body.errorDetails.completionError
    throw error
  }
  return body
}

module.exports = { callBridge }
