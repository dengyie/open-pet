const fs = require('fs')
const path = require('path')
const { pipeline } = require('stream')
const { isPathInsideRoot } = require('../lib/fs-utils')

const SAFE_FRAME_FILE_PATTERN = /^\d{4}\.png$/
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]'])
const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])

const parseLoopbackHostHeader = (value) => {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  if (!trimmed || /[\s/@\\?#]/.test(trimmed)) return null
  try {
    const parsed = new URL(`http://${trimmed}`)
    if (parsed.username || parsed.password || parsed.pathname !== '/' || parsed.search || parsed.hash) return null
    const hostname = parsed.hostname.toLowerCase()
    if (!LOOPBACK_HOSTS.has(hostname)) return null
    return { hostname, host: parsed.host.toLowerCase(), port: parsed.port || '' }
  } catch {
    return null
  }
}

const isAllowedLoopbackOrigin = (originValue, hostInfo) => {
  if (typeof originValue !== 'string') return false
  const trimmed = originValue.trim()
  if (!trimmed || trimmed.endsWith('/')) return false
  try {
    const parsed = new URL(trimmed)
    if (parsed.protocol !== 'http:') return false
    if (parsed.username || parsed.password || parsed.pathname !== '/' || parsed.search || parsed.hash) return false
    const hostname = parsed.hostname.toLowerCase()
    if (!LOOPBACK_HOSTS.has(hostname)) return false
    if (hostInfo && parsed.host.toLowerCase() !== hostInfo.host) return false
    return true
  } catch {
    return false
  }
}

/**
 * Validates Host, request target URL, and mutating-request Origin/Sec-Fetch-Site/Content-Type
 * headers for loopback-only Creator Studio HTTP requests.
 */
const validateLoopbackRequest = (request) => {
  const headers = request?.headers || {}
  const hostHeader = headers.host
  let hostInfo = null
  if (hostHeader !== undefined) {
    hostInfo = parseLoopbackHostHeader(hostHeader)
    if (!hostInfo) {
      return { ok: false, statusCode: 403, error: 'Forbidden host' }
    }
  }
  let url
  try {
    url = new URL(request?.url || '/', 'http://127.0.0.1')
  } catch {
    return { ok: false, statusCode: 400, error: 'Invalid request URL' }
  }
  if (url.origin !== 'http://127.0.0.1') {
    return { ok: false, statusCode: 403, error: 'Forbidden request target' }
  }
  const method = String(request?.method || 'GET').toUpperCase()
  if (MUTATING_METHODS.has(method)) {
    const secFetchSite = String(headers['sec-fetch-site'] || '').trim().toLowerCase()
    if (secFetchSite === 'cross-site') {
      return { ok: false, statusCode: 403, error: 'Cross-site mutating requests are forbidden' }
    }
    if (headers.origin !== undefined && !isAllowedLoopbackOrigin(headers.origin, hostInfo)) {
      return { ok: false, statusCode: 403, error: 'Cross-origin mutating requests are forbidden' }
    }
    const contentType = typeof headers['content-type'] === 'string'
      ? headers['content-type'].trim().toLowerCase()
      : ''
    if (!/^application\/json(?:\s*;|$)/.test(contentType)) {
      return { ok: false, statusCode: 415, error: 'Content-Type must be application/json' }
    }
  }
  return { ok: true, hostInfo, url, method }
}

const sendJson = (response, statusCode, body) => {
  response.writeHead(statusCode, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
  response.end(JSON.stringify(body))
}

const streamFile = (response, contentType, filePath) => {
  response.writeHead(200, { 'Content-Type': contentType, 'Cache-Control': 'no-store' })
  pipeline(fs.createReadStream(filePath), response, () => {})
}

const sendPng = (response, filePath) => streamFile(response, 'image/png', filePath)

const sendWebp = (response, filePath) => streamFile(response, 'image/webp', filePath)

const sendGif = (response, filePath) => streamFile(response, 'image/gif', filePath)

const sendHtml = (response, dashboardPath) => {
  response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' })
  response.end(fs.readFileSync(dashboardPath, 'utf-8'))
}

const readJsonBody = (request, maxBytes = 64 * 1024) => new Promise((resolve, reject) => {
  let body = ''
  request.on('data', (chunk) => {
    body += chunk
    if (Buffer.byteLength(body) > maxBytes) {
      reject(new Error('Request body is too large'))
      request.destroy?.()
    }
  })
  request.on('end', () => {
    if (!body.trim()) {
      resolve({})
      return
    }
    try {
      resolve(JSON.parse(body))
    } catch (_) {
      reject(new Error('Request body must be valid JSON'))
    }
  })
  request.on('error', reject)
})

const assertPathInsideDataDir = ({ dataDir, targetPath, label }) => {
  const root = path.resolve(String(dataDir || ''))
  const target = path.resolve(String(targetPath || ''))
  if (!root || !isPathInsideRoot(root, target)) {
    throw new Error(`${label} must stay inside the Creator Studio data directory`)
  }
  const realRoot = fs.realpathSync.native(root)
  const realTarget = fs.realpathSync.native(fs.existsSync(target) ? target : path.dirname(target))
  if (!isPathInsideRoot(realRoot, realTarget, { allowEqual: true })) {
    throw new Error(`${label} must stay inside the Creator Studio data directory`)
  }
  return target
}

const toDataRelativePath = ({ dataDir, targetPath }) => {
  if (!dataDir || !targetPath) return ''
  const root = path.resolve(String(dataDir))
  const rawTarget = String(targetPath)
  const target = path.isAbsolute(rawTarget) ? path.resolve(rawTarget) : path.resolve(root, rawTarget)
  if (!isPathInsideRoot(root, target)) return ''
  const relative = path.relative(root, target)
  return relative.split(path.sep).join('/')
}

const normalizeRelativeArtifactPath = (value) => {
  if (typeof value !== 'string') return ''
  return value.trim().replace(/\\/g, '/')
}

const resolveDataRelativeArtifactPath = ({ dataDir, relativePath, label, expectedExtension = '' }) => {
  const normalizedPath = normalizeRelativeArtifactPath(relativePath)
  if (
    !normalizedPath ||
    path.isAbsolute(normalizedPath) ||
    normalizedPath.split('/').includes('..')
  ) {
    throw new Error(`${label} must be a data-relative path`)
  }
  if (expectedExtension && path.extname(normalizedPath).toLowerCase() !== expectedExtension) {
    throw new Error(`${label} must use ${expectedExtension} output`)
  }
  const targetPath = path.join(dataDir, ...normalizedPath.split('/'))
  const absolutePath = assertPathInsideDataDir({ dataDir, targetPath, label })
  if (!fs.existsSync(absolutePath)) throw new Error(`${label} is missing`)
  return absolutePath
}

const readJsonArtifact = ({ dataDir, targetPath, label }) => {
  if (!targetPath) return null
  try {
    const artifactPath = assertPathInsideDataDir({
      dataDir,
      targetPath,
      label
    })
    if (!fs.existsSync(artifactPath)) return null
    return JSON.parse(fs.readFileSync(artifactPath, 'utf-8'))
  } catch (_) {
    return null
  }
}

module.exports = {
  SAFE_FRAME_FILE_PATTERN,
  LOOPBACK_HOSTS,
  MUTATING_METHODS,
  parseLoopbackHostHeader,
  isAllowedLoopbackOrigin,
  validateLoopbackRequest,
  sendJson,
  streamFile,
  sendPng,
  sendWebp,
  sendGif,
  sendHtml,
  readJsonBody,
  assertPathInsideDataDir,
  toDataRelativePath,
  normalizeRelativeArtifactPath,
  resolveDataRelativeArtifactPath,
  readJsonArtifact
}
