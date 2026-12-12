import { fork as nodeFork } from "node:child_process"
import { randomBytes, timingSafeEqual } from "node:crypto"
import { existsSync } from "node:fs"
import { readFile, realpath, rename } from "node:fs/promises"
import { extname, isAbsolute, join, relative, resolve, sep } from "node:path"
import { Readable } from "node:stream"
import { pipeline } from "node:stream/promises"
import { fileURLToPath } from "node:url"

export const BRIDGE_VERSION = 1
export const DEFAULT_BIND_HOST = "127.0.0.1"
export const DEFAULT_PORT = 48_330
export const DEFAULT_BRIDGE_PORT = 48_331
export const DEFAULT_BACKEND_PORT = 48_332
export const DEFAULT_STARTUP_TIMEOUT_MS = 20_000
export const DEFAULT_SESSION_TTL_MS = 30_000
export const DEFAULT_WEB_TOKEN_TTL_MS = 4 * 60 * 60 * 1_000
export const DEFAULT_PROVIDER_KEYS_FILE = ""
export const CREATOR_EXECUTION_TIMEOUT_MS = 43_560_000
export const MAX_REQUEST_BYTES = 2 * 1024 * 1024
export const MAX_SESSION_BYTES = 1024 * 1024
export const MAX_WEB_LOGIN_BYTES = 16 * 1024
export const DEFAULT_MAX_WEB_LOGIN_FAILURES = 10
export const DEFAULT_WEB_LOGIN_FAILURE_WINDOW_MS = 60_000
export const HOP_BY_HOP_HEADERS = new Set([
	"connection",
	"keep-alive",
	"transfer-encoding",
	"proxy-authenticate",
	"proxy-authorization",
	"te",
	"trailers",
	"upgrade",
])
export const REQUEST_TYPES = new Set([
	"pet.command.request", "plugin.production.request", "dialog.request",
	"settings.apply.request", "settings.command.request", "secrets.persist.request",
	"catalog.request", "pet-packs.request", "ai.talk.request", "ai.host.request", "actions.request", "creator.request",
])
const LONG_RUNNING_CREATOR_OPERATIONS = new Set([
	"generate-character", "generate-action", "run-workflow", "retry-action", "retry-identity", "accept-identity", "accept-action-candidate",
])
const WINDOWS_RENAME_RETRYABLE_CODES = new Set(["EPERM", "EACCES", "EBUSY"])

export const shellRequestTimeoutMs = (body, fallback = 65_000) => (
	body?.type === "creator.request" && LONG_RUNNING_CREATOR_OPERATIONS.has(body.operation)
		? CREATOR_EXECUTION_TIMEOUT_MS
		: fallback
)

export function safeEqual(left, right) {
	if (typeof left !== "string" || typeof right !== "string") return false
	const a = Buffer.from(left)
	const b = Buffer.from(right)
	return a.length === b.length && timingSafeEqual(a, b)
}

export function readBearer(request) {
	const value = request.headers.authorization
	return typeof value === "string" && value.startsWith("Bearer ") ? value.slice(7) : ""
}

export function sendJson(response, status, value) {
	const body = JSON.stringify(value)
	response.writeHead(status, {
		"content-type": "application/json; charset=utf-8",
		"content-length": Buffer.byteLength(body),
		"cache-control": "no-store",
		"x-content-type-options": "nosniff",
	})
	response.end(body)
}

export function contentType(filePath) {
	return {
		".html": "text/html; charset=utf-8",
		".css": "text/css; charset=utf-8",
		".js": "text/javascript; charset=utf-8",
		".json": "application/json; charset=utf-8",
		".svg": "image/svg+xml",
		".png": "image/png",
		".jpg": "image/jpeg",
		".jpeg": "image/jpeg",
		".webp": "image/webp",
		".ico": "image/x-icon",
	}[extname(filePath).toLowerCase()] || "application/octet-stream"
}

export function isPathWithin(rootPath, candidatePath) {
	const rel = relative(rootPath, candidatePath)
	if (rel === "") return true
	if (rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) return false
	if (process.platform === "win32") {
		const left = rootPath.toLowerCase()
		const right = candidatePath.toLowerCase()
		return right === left || right.startsWith(`${left}${sep}`)
	}
	return candidatePath === rootPath || candidatePath.startsWith(`${rootPath}${sep}`)
}

export function tokenMatches(expected, actual) {
	if (typeof expected !== "string" || typeof actual !== "string") return false
	const expectedBuf = Buffer.from(expected, "utf8")
	const actualBuf = Buffer.from(actual, "utf8")
	return expectedBuf.length > 0 && expectedBuf.length === actualBuf.length && timingSafeEqual(expectedBuf, actualBuf)
}

export async function renameWithWindowsRetry(sourcePath, targetPath) {
	for (let attempt = 0; ; attempt += 1) {
		try {
			await rename(sourcePath, targetPath)
			return
		} catch (error) {
			if (process.platform !== "win32" || attempt >= 4 || !WINDOWS_RENAME_RETRYABLE_CODES.has(error?.code)) {
				throw error
			}
			await new Promise((resolveWait) => setTimeout(resolveWait, 15 * (attempt + 1)))
		}
	}
}

export function safeStaticPath(root, pathname) {
	let decoded
	try { decoded = decodeURIComponent(pathname) } catch { return null }
	const requested = decoded === "/" ? "index.html" : decoded.replace(/^\/+/, "")
	if (!requested || requested.split("/").includes("..") || requested.includes("\\") || requested.includes("\0")) return null
	const rootPath = resolve(root)
	const candidate = resolve(rootPath, requested)
	if (!isPathWithin(rootPath, candidate)) return null
	return candidate
}

export function isWebProxyRouteAllowed(method, pathname) {
	const requestMethod = String(method || "GET").toUpperCase()
	let decodedPathname
	try { decodedPathname = decodeURIComponent(pathname) } catch { return false }
	if (requestMethod === "GET" && new Set([
		"/api/v1/health",
		"/api/v1/ai/images/preview",
		"/api/v1/creator/state",
		"/api/v1/creator/last-run",
		"/api/v1/creator/assets/preview",
	]).has(decodedPathname)) return true
	if (requestMethod === "GET" && /^\/api\/v1\/jobs\/[A-Za-z0-9._:-]{1,256}$/.test(decodedPathname)) return true
	if (requestMethod === "POST" && new Set([
		"/api/v1/ai/images/web-generate",
		"/api/v1/creator/characters/generate",
		"/api/v1/creator/export",
	]).has(decodedPathname)) return true
	return requestMethod === "POST" && /^\/api\/v1\/creator\/runs\/[A-Za-z0-9_-]{1,128}\/(?:retry-action|retry-identity|accept-identity|accept-action-candidate|import-actions)$/.test(decodedPathname)
}

export async function readRequestBuffer(request, limit) {
	const chunks = []
	let size = 0
	for await (const chunk of request) {
		size += chunk.length
		if (size > limit) {
			const error = new Error("request body too large")
			error.statusCode = 413
			throw error
		}
		chunks.push(chunk)
	}
	return Buffer.concat(chunks)
}

export async function readJson(request, limit) {
	const buffer = await readRequestBuffer(request, limit)
	try {
		return JSON.parse(buffer.toString("utf8"))
	} catch {
		const error = new Error("request body must be valid JSON")
		error.statusCode = 400
		throw error
	}
}

export async function readOptionalJson(request, limit) {
	const buffer = await readRequestBuffer(request, limit)
	if (buffer.length === 0) return undefined
	try {
		return JSON.parse(buffer.toString("utf8"))
	} catch {
		const error = new Error("request body must be valid JSON")
		error.statusCode = 400
		throw error
	}
}

export function isAllowedSameOrigin(request) {
	if (String(request.headers["sec-fetch-site"] || "").toLowerCase() === "cross-site") return false
	const origin = request.headers.origin
	if (origin === undefined) return true
	const host = typeof request.headers.host === "string" ? request.headers.host.trim().toLowerCase() : ""
	if (!host || typeof origin !== "string") return false
	const normalizedOrigin = origin.trim().toLowerCase()
	return normalizedOrigin === `http://${host}` || normalizedOrigin === `https://${host}`
}

export function validateHostOptions(options) {
	const bindHost = options.bindHost ?? DEFAULT_BIND_HOST
	const port = options.port ?? DEFAULT_PORT
	const bridgePort = options.bridgePort ?? DEFAULT_BRIDGE_PORT
	const backendPort = options.backendPort ?? DEFAULT_BACKEND_PORT
	const dataDir = resolve(options.dataDir ?? "/var/lib/openpet")
	const entry = resolve(options.entry ?? fileURLToPath(new URL("../index.js", import.meta.url)))
	const webRoot = resolve(options.webRoot ?? join(options.rootDir ?? join(entry, "..", "..", ".."), "dist", "web-control"))
	const webPasswordFile = options.webPasswordFile ? resolve(options.webPasswordFile) : ""
	const providerKeysFile = options.providerKeysFile ? resolve(options.providerKeysFile) : DEFAULT_PROVIDER_KEYS_FILE
	if (bindHost !== DEFAULT_BIND_HOST) throw new TypeError("remote Backend host must bind to 127.0.0.1")
	for (const [name, value] of [["port", port], ["bridgePort", bridgePort], ["backendPort", backendPort]]) {
		const minimum = name === "port" ? 0 : 1
		if (!Number.isInteger(value) || value < minimum || value > 65_535) throw new TypeError(`${name} must be a valid TCP port`)
	}
	if (new Set([port, bridgePort, backendPort]).size !== 3) throw new TypeError("host, reverse bridge, and child Backend ports must be different")
	return {
		bindHost,
		port,
		bridgePort,
		backendPort,
		dataDir,
		entry,
		rootDir: resolve(options.rootDir ?? join(entry, "..", "..", "..")),
		startupTimeoutMs: options.startupTimeoutMs ?? DEFAULT_STARTUP_TIMEOUT_MS,
		sessionTtlMs: options.sessionTtlMs ?? DEFAULT_SESSION_TTL_MS,
		bridgeRequestTimeoutMs: options.bridgeRequestTimeoutMs ?? 65_000,
		webRoot,
		webPasswordFile,
		webPassword: typeof options.webPassword === "string" ? options.webPassword : "",
		webTokenTtlMs: options.webTokenTtlMs ?? DEFAULT_WEB_TOKEN_TTL_MS,
		maxWebLoginFailures: Number.isInteger(options.maxWebLoginFailures) && options.maxWebLoginFailures > 0 ? options.maxWebLoginFailures : DEFAULT_MAX_WEB_LOGIN_FAILURES,
		webLoginFailureWindowMs: Number.isInteger(options.webLoginFailureWindowMs) && options.webLoginFailureWindowMs > 0 ? options.webLoginFailureWindowMs : DEFAULT_WEB_LOGIN_FAILURE_WINDOW_MS,
		sessionSecret: typeof options.sessionSecret === "string" ? options.sessionSecret : (process.env.OPENPET_HOST_SESSION_TOKEN ?? ""),
		residentBackend: options.residentBackend === true,
		allowUnauthenticatedSession: options.allowUnauthenticatedSession === true,
		providerKeysFile,
		fork: options.fork ?? nodeFork,
		fetchImpl: options.fetchImpl ?? globalThis.fetch,
		logger: options.logger ?? null,
	}
}

export function validateInit(body) {
	if (!body || typeof body !== "object" || Array.isArray(body)) return "session body must be an object"
	if (!body.providerKeys || typeof body.providerKeys !== "object" || Array.isArray(body.providerKeys)) return "providerKeys must be an object"
	if (Object.keys(body.providerKeys).length > 100) return "too many provider keys"
	for (const [id, value] of Object.entries(body.providerKeys)) {
		if (!id || id.length > 160 || typeof value !== "string" || !value.trim() || value.length > 8192) return "invalid provider key entry"
	}
	if (typeof body.bridgeToken !== "string" || !/^[a-f0-9]{64}$/.test(body.bridgeToken)) return "invalid Shell bridge token"
	if (body.legacyToken !== null && body.legacyToken !== undefined && typeof body.legacyToken !== "string") return "invalid local HTTP token"
	if (body.localHttpConfig !== undefined) {
		const local = body.localHttpConfig
		if (!local || typeof local !== "object" || typeof local.enabled !== "boolean" || typeof local.host !== "string" || !Number.isInteger(local.port)) return "invalid local HTTP config"
	}
	if (body.appInfo !== undefined && (!body.appInfo || typeof body.appInfo !== "object" || Array.isArray(body.appInfo))) return "invalid app info"
	return null
}

export async function serveStaticAsset(webRoot, request, response, pathname) {
	if (!new Set(["GET", "HEAD"]).has(request.method || "GET")) return false
	let filePath = safeStaticPath(webRoot, pathname)
	if (!filePath) { sendJson(response, 404, { ok: false, error: "not found" }); return true }
	if (!existsSync(filePath) && !extname(filePath)) filePath = safeStaticPath(webRoot, "/index.html")
	if (!filePath || !existsSync(filePath)) { sendJson(response, 404, { ok: false, error: "web control assets are unavailable" }); return true }
	try {
		const [rootRealPath, assetRealPath] = await Promise.all([realpath(webRoot), realpath(filePath)])
		if (!isPathWithin(rootRealPath, assetRealPath)) {
			sendJson(response, 404, { ok: false, error: "not found" })
			return true
		}
		const body = await readFile(assetRealPath)
		response.writeHead(200, {
			"content-type": contentType(assetRealPath),
			"cache-control": extname(assetRealPath).toLowerCase() === ".html" ? "no-store" : "public, max-age=300",
			"x-content-type-options": "nosniff",
			"x-frame-options": "DENY",
			"referrer-policy": "no-referrer",
			"content-security-policy": "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'",
			"content-length": body.byteLength,
		})
		if (request.method !== "HEAD") response.end(body)
		else response.end()
	} catch {
		sendJson(response, 404, { ok: false, error: "web control asset is unavailable" })
	}
	return true
}

export async function proxyHttpRequest({ request, response, targetUrl, sessionToken, fetchImpl }) {
	const headers = new Headers()
	for (const [name, value] of Object.entries(request.headers)) {
		const lower = name.toLowerCase()
		if (typeof value === "string" && !HOP_BY_HOP_HEADERS.has(lower) && !["host", "content-length", "authorization"].includes(lower)) {
			headers.set(name, value)
		}
	}
	headers.set("authorization", `Bearer ${sessionToken}`)
	let body
	if (!new Set(["GET", "HEAD"]).has(request.method || "GET")) {
		try {
			body = await readOptionalJson(request, MAX_REQUEST_BYTES)
		} catch (error) {
			sendJson(response, error.statusCode || 400, { ok: false, error: error.message })
			return
		}
	}
	const ac = new AbortController()
	const onAborted = () => ac.abort()
	const onClose = () => { if (!response.writableEnded) ac.abort() }
	request.once("aborted", onAborted)
	response.once("close", onClose)
	try {
		const upstream = await fetchImpl(targetUrl, {
			method: request.method,
			headers,
			...(body === undefined ? {} : { body: JSON.stringify(body) }),
			signal: ac.signal,
		})
		const responseHeaders = {}
		for (const [name, value] of upstream.headers.entries()) {
			if (!HOP_BY_HOP_HEADERS.has(name.toLowerCase())) responseHeaders[name] = value
		}
		response.writeHead(upstream.status, responseHeaders)
		if (!upstream.body) {
			response.end()
			return
		}
		try {
			await pipeline(Readable.fromWeb(upstream.body), response)
		} catch (error) {
			if (!response.headersSent && !response.destroyed) {
				sendJson(response, 502, { ok: false, error: "proxy stream failed" })
			} else if (!response.destroyed) {
				response.destroy(error)
			}
		}
	} catch (error) {
		if (!response.headersSent && !response.destroyed) sendJson(response, 502, { ok: false, error: "remote Backend proxy failed" })
		else if (!response.destroyed) response.destroy(error)
	} finally {
		request.removeListener("aborted", onAborted)
		response.removeListener("close", onClose)
	}
}

export function stopChildProcess(child, graceMs = 5_000) {
	if (!child || child.exitCode !== null) return Promise.resolve()
	return new Promise((resolveStop) => {
		let sigtermTimer = null
		const timer = setTimeout(() => {
			try { child.kill("SIGKILL") } catch {}
		}, graceMs)
		timer.unref?.()
		child.once("exit", () => {
			clearTimeout(timer)
			clearTimeout(sigtermTimer)
			resolveStop()
		})
		// Deliver the graceful-shutdown envelope first and give the child a
		// moment to run its drain path; SIGTERM arrives only as the next step.
		// On Windows child.kill("SIGTERM") is TerminateProcess and would kill
		// the child before the queued envelope is ever processed.
		try {
			child.send?.({ v: BRIDGE_VERSION, id: `host-shutdown-${Date.now()}`, at: Date.now(), body: { type: "shutdown" } })
		} catch {}
		sigtermTimer = setTimeout(() => {
			try { child.kill?.("SIGTERM") } catch {}
		}, 250)
		sigtermTimer.unref?.()
	})
}

export async function handleWebLogin(request, response, config, webTokens, webLoginFailures) {
	if (!isAllowedSameOrigin(request)) {
		sendJson(response, 403, { ok: false, error: "forbidden origin" })
		return true
	}
	const cutoff = Date.now() - config.webLoginFailureWindowMs
	while (webLoginFailures.length > 0 && webLoginFailures[0] <= cutoff) {
		webLoginFailures.shift()
	}
	if (webLoginFailures.length >= config.maxWebLoginFailures) {
		sendJson(response, 429, { ok: false, error: "too many failed login attempts" })
		return true
	}
	let body
	try { body = await readJson(request, MAX_WEB_LOGIN_BYTES) } catch (error) {
		sendJson(response, error.statusCode || 400, { ok: false, error: error.message })
		return true
	}
	const password = typeof body?.password === "string" ? body.password : ""
	let configuredPassword = config.webPassword
	if (!configuredPassword && config.webPasswordFile && existsSync(config.webPasswordFile)) {
		try { configuredPassword = (await readFile(config.webPasswordFile, "utf8")).trim() } catch {}
	}
	if (!configuredPassword) {
		sendJson(response, 503, { ok: false, error: "web control is not configured" })
		return true
	}
	if (Object.keys(body ?? {}).length !== 1 || password.length > 4096 || !safeEqual(password, configuredPassword)) {
		webLoginFailures.push(Date.now())
		sendJson(response, 401, { ok: false, error: "invalid web password" })
		return true
	}
	for (const [issuedToken, expiresAt] of webTokens) if (expiresAt <= Date.now()) webTokens.delete(issuedToken)
	while (webTokens.size >= 8) {
		webTokens.delete(webTokens.keys().next().value)
	}
	const token = randomBytes(32).toString("hex")
	const expiresAt = Date.now() + config.webTokenTtlMs
	webTokens.set(token, expiresAt)
	sendJson(response, 200, { ok: true, data: { token, expiresAt } })
	return true
}
