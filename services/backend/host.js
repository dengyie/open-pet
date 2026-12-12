import { createServer } from "node:http"
import { mkdir, realpath } from "node:fs/promises"
import { randomBytes } from "node:crypto"
import { resolve } from "node:path"
import { pathToFileURL } from "node:url"
import { backendToShellEnvelopeSchema, shellToBackendEnvelopeSchema } from "@openpet/contracts"
import {
	BRIDGE_VERSION,
	DEFAULT_BACKEND_PORT,
	DEFAULT_BRIDGE_PORT,
	DEFAULT_PORT,
	MAX_REQUEST_BYTES,
	MAX_SESSION_BYTES,
	REQUEST_TYPES,
	handleWebLogin,
	isWebProxyRouteAllowed,
	proxyHttpRequest,
	readBearer,
	readJson,
	safeEqual,
	sendJson,
	serveStaticAsset,
	shellRequestTimeoutMs,
	stopChildProcess,
	tokenMatches,
	validateHostOptions,
	validateInit,
} from "./host/http-utils.js"
import { createResidentProviderKeyStore } from "./host/provider-keys.js"

function isAuthorizedDesktopSession(active, bearer) {
	if (!active || !bearer) return false
	if (active.resident) {
		return Boolean(active.desktopAttached && active.desktopSessionToken && safeEqual(bearer, active.desktopSessionToken))
	}
	return Boolean(active.ready?.sessionToken && safeEqual(bearer, active.ready.sessionToken))
}

export function createBackendHost(options = {}) {
	const config = validateHostOptions(options)
	if (typeof config.fetchImpl !== "function") throw new TypeError("host requires fetch")
	const { readResidentProviderKeys, persistResidentProviderKey } = createResidentProviderKeyStore({
		providerKeysFile: config.providerKeysFile,
	})
	let server = null
	let session = null
	let closing = false
	let idleTimer = null
	const webTokens = new Map()
	const webLoginFailures = []

	function log(level, message, fields = {}) {
		try {
			config.logger?.[level]?.(message, fields)
		} catch {}
	}

	function touch(active = session) {
		if (!active || active !== session) return
		active.lastSeenAt = Date.now()
		clearTimeout(idleTimer)
		idleTimer = setTimeout(() => {
			if (session === active && Date.now() - active.lastSeenAt >= config.sessionTtlMs) {
				log("warn", "remote desktop session expired")
				if (active.resident) detachDesktop(active, "heartbeat-timeout")
				else void endSession(active, "heartbeat-timeout")
			}
		}, config.sessionTtlMs + 25)
		idleTimer.unref?.()
	}

	function failPending(active, reason) {
		for (const pending of [...active.pendingShell.values(), ...active.pendingBackend.values()]) {
			clearTimeout(pending.timer)
			pending.reject(new Error(reason))
		}
		active.pendingShell.clear()
		active.pendingBackend.clear()
	}

	// child.send throws synchronously once the IPC channel has closed (child crash
	// race). A throw inside the void-ed async message handler would surface as an
	// unhandledRejection and take the host down, so every reply path uses this.
	function safeChildSend(child, envelope) {
		try {
			child.send?.(envelope)
			return true
		} catch {
			return false
		}
	}

	async function endSession(active = session, reason = "client-request") {
		if (!active || active !== session || active.closing) return
		active.closing = true
		active.desktopSessionToken = ""
		clearTimeout(idleTimer)
		failPending(active, "remote Backend session ended")
		session = null
		webTokens.clear()
		await stopChildProcess(active.child)
		log("info", "remote Backend session stopped", { reason })
	}

	function detachDesktop(active, reason = "desktop-detached") {
		if (!active || active !== session || !active.resident) return
		active.desktopSessionToken = ""
		active.bridgeToken = ""
		active.bridgeReady = false
		active.desktopAttached = false
		clearTimeout(idleTimer)
		failPending(active, "desktop session detached")
		log("info", "resident Backend desktop bridge detached", { reason })
	}

	async function requestShell(active, envelope, waitForReply = true) {
		if (!active.bridgeReady || !active.bridgeToken) throw new Error("desktop Shell bridge is not connected")
		const controller = new AbortController()
		const timeoutMs = shellRequestTimeoutMs(envelope.body, config.bridgeRequestTimeoutMs)
		const timer = setTimeout(() => controller.abort(new Error("Shell bridge request timed out")), timeoutMs)
		timer.unref?.()
		const reply = waitForReply ? new Promise((resolveReply, rejectReply) => {
			active.pendingShell.set(envelope.id, { resolve: resolveReply, reject: rejectReply, timer })
		}) : null
		// Pre-attach a no-op rejection handler so failPending() during an in-flight
		// fetchImpl call cannot trigger an unhandledRejection before await reply.
		reply?.catch(() => {})
		try {
			const response = await config.fetchImpl(`http://127.0.0.1:${config.bridgePort}/message`, {
				method: "POST",
				headers: {
					"content-type": "application/json",
					authorization: `Bearer ${active.bridgeToken}`,
				},
				body: JSON.stringify({ envelope }),
				signal: controller.signal,
			})
			if (!response.ok) throw new Error(`Shell bridge returned ${response.status}`)
			const payload = await response.json().catch(() => null)
			if (reply) {
				const direct = payload?.envelope
				if (direct !== undefined) {
					const parsed = shellToBackendEnvelopeSchema.safeParse(direct)
					if (!parsed.success || parsed.data.id !== envelope.id) throw new Error("Shell bridge returned an invalid response")
					active.pendingShell.delete(envelope.id)
					return parsed.data
				}
				return await reply
			}
			return null
		} catch (error) {
			active.pendingShell.delete(envelope.id)
			throw error
		} finally {
			clearTimeout(timer)
		}
	}

	async function startSession(body, { resident = false } = {}) {
		if (resident) {
			if (session) return { status: 409, value: { ok: false, error: "resident Backend is already active" } }
			body = {
				bridgeToken: "",
				providerKeys: await readResidentProviderKeys(),
				legacyToken: null,
				localHttpConfig: { enabled: false, host: "127.0.0.1", port: 0 },
				appInfo: { name: "OpenPet Resident", version: "0.0.0", packaged: true, platform: process.platform, arch: process.arch },
			}
		} else {
			const validationError = validateInit(body)
			if (validationError) return { status: 400, value: { ok: false, error: validationError } }
		}
		if (session) {
			if (session.resident && !resident) {
				if (session.desktopAttached && session.bridgeReady) {
					return { status: 409, value: { ok: false, error: "a remote desktop bridge is already attached" } }
				}
				if (!session.ready) {
					return { status: 503, value: { ok: false, error: "resident Backend is starting" } }
				}
				const desktopSessionToken = randomBytes(32).toString("hex")
				session.desktopSessionToken = desktopSessionToken
				session.bridgeToken = body.bridgeToken
				session.bridgeReady = true
				session.desktopAttached = true
				touch(session)
				return { status: 200, value: { ok: true, data: { apiVersion: session.ready.apiVersion, sessionToken: desktopSessionToken, port: config.port } } }
			}
			return { status: 409, value: { ok: false, error: "a remote Backend session is already active" } }
		}
		const active = {
			bridgeToken: body.bridgeToken,
			bridgeReady: false,
			desktopSessionToken: "",
			child: null,
			ready: null,
			pendingShell: new Map(),
			pendingBackend: new Map(),
			lastSeenAt: Date.now(),
			closing: false,
			resident,
			desktopAttached: !resident,
		}
		session = active
		active.bridgeReady = !resident
		try {
			await mkdir(config.dataDir, { recursive: true, mode: 0o700 })
			const normalizedDataDir = await realpath(config.dataDir)
			const child = config.fork(config.entry, [], {
				cwd: config.rootDir,
				env: { ...process.env, OPENPET_REMOTE_BACKEND: "1" },
				stdio: ["ignore", "inherit", "inherit", "ipc"],
				serialization: "advanced",
				windowsHide: true,
			})
			active.child = child
			let startupSettled = false
			let startupCleanup = () => {}
			let rejectStartup = () => {}
			const startup = new Promise((resolveReady, rejectReady) => {
				rejectStartup = rejectReady
				const timer = setTimeout(() => {
					if (startupSettled) return
					startupSettled = true
					rejectReady(new Error("remote Backend startup timed out"))
				}, config.startupTimeoutMs)
				timer.unref?.()
				const cleanup = () => clearTimeout(timer)
				startupCleanup = cleanup
				active.onChildMessage = async (raw) => {
					if (!startupSettled && raw?.body?.type === "ready") {
						const parsed = backendToShellEnvelopeSchema.safeParse(raw)
						startupSettled = true
						cleanup()
						if (!parsed.success) rejectReady(new Error("remote Backend sent an invalid ready envelope"))
						else {
							active.ready = parsed.data.body
							resolveReady(parsed.data.body)
						}
						return
					}
					if (!startupSettled || session !== active) return
					const shellReply = shellToBackendEnvelopeSchema.safeParse(raw)
					if (shellReply.success) {
						const backendPending = active.pendingBackend.get(shellReply.data.id)
						if (backendPending) {
							active.pendingBackend.delete(shellReply.data.id)
							clearTimeout(backendPending.timer)
							backendPending.resolve(shellReply.data)
						}
						return
					}
					const parsed = backendToShellEnvelopeSchema.safeParse(raw)
					if (!parsed.success) {
						log("warn", "discarded invalid Backend bridge envelope")
						return
					}
					const envelope = parsed.data
					const pending = active.pendingShell.get(envelope.id)
					if (pending) {
						active.pendingShell.delete(envelope.id)
						clearTimeout(pending.timer)
						pending.resolve(envelope)
						return
					}
					if (active.resident && envelope.body.type === "secrets.persist.request") {
						try {
							await persistResidentProviderKey(envelope.body.providerId, envelope.body.value)
							safeChildSend(child, { v: BRIDGE_VERSION, id: envelope.id, at: Date.now(), body: { type: "secrets.persist.result", providerId: envelope.body.providerId, ok: true } })
						} catch (error) {
							log("warn", "resident Provider key persistence failed", { reason: error?.message || "persistence-failed" })
							safeChildSend(child, { v: BRIDGE_VERSION, id: envelope.id, at: Date.now(), body: { type: "secrets.persist.result", providerId: envelope.body.providerId, ok: false, error: "Provider key persistence failed" } })
						}
						return
					}
					const wantsReply = REQUEST_TYPES.has(envelope.body.type)
					if (active.resident && (!active.desktopAttached || !active.bridgeReady || !active.bridgeToken)) {
						if (wantsReply) {
							safeChildSend(child, { v: BRIDGE_VERSION, id: envelope.id, at: Date.now(), body: { type: "bridge.error", code: "BACKEND_UNAVAILABLE", message: "desktop Shell bridge is unavailable" } })
						}
						return
					}
					const attachedSessionToken = active.desktopSessionToken
					try {
						const reply = await requestShell(active, envelope, wantsReply)
						if (wantsReply && reply) safeChildSend(child, reply)
					} catch (error) {
						if (active.resident) {
							if (active.desktopAttached && active.desktopSessionToken === attachedSessionToken) {
								detachDesktop(active, "bridge-failed")
							}
						} else {
							active.bridgeReady = false
						}
						if (wantsReply) {
							log("warn", "Shell bridge request failed", { type: envelope.body.type, error: error.message })
							safeChildSend(child, { v: BRIDGE_VERSION, id: envelope.id, at: Date.now(), body: { type: "bridge.error", code: "BACKEND_UNAVAILABLE", message: "desktop Shell bridge is unavailable" } })
						}
					}
				}
			})
			child.on("message", (raw) => { void active.onChildMessage?.(raw) })
			child.once("error", (error) => {
				if (!startupSettled) {
					startupSettled = true
					startupCleanup()
					rejectStartup(error)
				}
			})
			child.once("exit", (code) => {
				if (!startupSettled) {
					startupSettled = true
					startupCleanup()
					rejectStartup(new Error(`remote Backend exited before ready (${code ?? "signal"})`))
				}
				if (session === active) {
					failPending(active, "remote Backend exited")
					session = null
					active.closing = true
					clearTimeout(idleTimer)
					log("warn", "remote Backend process exited", { code: code ?? null })
				}
			})
			const initEnvelope = {
				v: BRIDGE_VERSION,
				id: `host-init-${randomBytes(12).toString("hex")}`,
				at: Date.now(),
				body: {
					type: "init",
					userDataDir: normalizedDataDir,
					providerKeys: body.providerKeys,
					legacyToken: body.legacyToken ?? null,
					localHttpConfig: body.localHttpConfig ?? { enabled: false, host: "127.0.0.1", port: 0 },
					httpPort: config.backendPort,
					residentBackend: resident,
					appInfo: body.appInfo ?? { name: "OpenPet Remote", version: "0.0.0", packaged: true, platform: process.platform, arch: process.arch },
				},
			}
			const initParsed = shellToBackendEnvelopeSchema.safeParse(initEnvelope)
			if (!initParsed.success) throw new Error("remote Backend init data is invalid")
			child.send(initParsed.data)
			// Do not keep an extra host-side reference to cleartext credentials.
			for (const key of Object.keys(body.providerKeys)) delete body.providerKeys[key]
			const ready = await startup
			if (!resident) touch(active)
			return { status: 200, value: { ok: true, data: { apiVersion: ready.apiVersion, sessionToken: ready.sessionToken, port: config.port } } }
		} catch (error) {
			log("error", "remote Backend startup failed", { reason: error?.message || "startup-failed" })
			await endSession(active, "startup-failed")
			return { status: 503, value: { ok: false, error: "remote Backend startup failed" } }
		}
	}

	function authenticateRequest(request, active) {
		const bearer = readBearer(request)
		const webTokenExpiry = webTokens.get(bearer)
		const isWebToken = Number.isFinite(webTokenExpiry) && webTokenExpiry > Date.now()
		if (Number.isFinite(webTokenExpiry) && !isWebToken) webTokens.delete(bearer)
		const isSessionToken = isAuthorizedDesktopSession(active, bearer)
		return { bearer, isWebToken, isSessionToken }
	}

	async function handleControl(request, response, pathname) {
		if (request.method === "GET" && pathname === "/__openpet/health") {
			const value = { ok: true, status: session ? "ready" : "idle", apiVersion: "v1" }
			if (session?.resident) value.mode = "resident"
			sendJson(response, 200, value)
			return true
		}
		if (request.method === "POST" && pathname === "/__openpet/session") {
			if (request.headers.origin || String(request.headers["sec-fetch-site"] || "").toLowerCase() === "cross-site") {
				sendJson(response, 403, { ok: false, error: "forbidden origin" })
				return true
			}
			if (config.residentBackend && !config.sessionSecret && !config.allowUnauthenticatedSession) {
				sendJson(response, 403, { ok: false, error: "session authentication token is required in resident mode" })
				return true
			}
			if (config.sessionSecret && !tokenMatches(config.sessionSecret, readBearer(request))) {
				sendJson(response, 401, { ok: false, error: "unauthorized" })
				return true
			}
			let body
			try { body = await readJson(request, MAX_SESSION_BYTES) } catch (error) {
				sendJson(response, error.statusCode || 400, { ok: false, error: error.message })
				return true
			}
			const result = await startSession(body)
			sendJson(response, result.status, result.value)
			return true
		}
		if (request.method === "POST" && pathname === "/__openpet/web/login") {
			return handleWebLogin(request, response, config, webTokens, webLoginFailures)
		}
		if (request.method === "POST" && pathname === "/__openpet/web/logout") {
			const token = readBearer(request)
			if (token) webTokens.delete(token)
			sendJson(response, 200, { ok: true })
			return true
		}
		if (!pathname.startsWith("/__openpet/")) return false
		const active = session
		const { isWebToken, isSessionToken } = authenticateRequest(request, active)
		if (!active || (!isSessionToken && !isWebToken)) {
			sendJson(response, 401, { ok: false, error: "unauthorized" })
			return true
		}
		if (isWebToken && pathname !== "/__openpet/heartbeat") {
			sendJson(response, 403, { ok: false, error: "web token cannot control the desktop session" })
			return true
		}
		if (isSessionToken) touch(active)
		if (request.method === "POST" && pathname === "/__openpet/heartbeat") {
			sendJson(response, 200, { ok: true })
			return true
		}
		if (request.method === "POST" && pathname === "/__openpet/session/end") {
			sendJson(response, 202, { ok: true })
			if (active.resident) detachDesktop(active, "desktop-session-ended")
			else void endSession(active)
			return true
		}
		if (request.method === "POST" && pathname === "/__openpet/shell") {
			let envelope
			try { envelope = await readJson(request, MAX_REQUEST_BYTES) } catch (error) {
				sendJson(response, error.statusCode || 400, { ok: false, error: error.message })
				return true
			}
			const parsed = shellToBackendEnvelopeSchema.safeParse(envelope)
			if (!parsed.success || parsed.data.body.type === "init" || parsed.data.body.type === "shutdown") {
				sendJson(response, 400, { ok: false, error: "invalid Shell message" })
				return true
			}
			const message = parsed.data
			if (!active.child || active.closing) {
				sendJson(response, 503, { ok: false, error: "remote Backend is unavailable" })
				return true
			}
			const waiting = active.pendingShell.get(message.id)
			if (waiting) {
				active.pendingShell.delete(message.id)
				clearTimeout(waiting.timer)
				waiting.resolve(message)
				sendJson(response, 200, { ok: true })
				return true
			}
			if (message.body.type === "settings.persist.request") {
				const reply = new Promise((resolveReply, rejectReply) => {
					const timer = setTimeout(() => {
						active.pendingBackend.delete(message.id)
						rejectReply(new Error("Backend message timed out"))
					}, 60_000)
					timer.unref?.()
					active.pendingBackend.set(message.id, { resolve: resolveReply, reject: rejectReply, timer })
				})
				try {
					active.child.send(message)
					const result = await reply
					sendJson(response, 200, { ok: true, envelope: result })
				} catch {
					sendJson(response, 504, { ok: false, error: "Backend message failed" })
				}
				return true
			}
			active.child.send(message, (error) => {
				if (error) sendJson(response, 503, { ok: false, error: "remote Backend is unavailable" })
				else sendJson(response, 202, { ok: true })
			})
			return true
		}
		return false
	}

	async function handleProxy(request, response, pathname, search) {
		const active = session
		const { isWebToken, isSessionToken } = authenticateRequest(request, active)
		if (isWebToken && !isWebProxyRouteAllowed(request.method, pathname)) {
			sendJson(response, 403, { ok: false, error: "web token is not allowed to access this Backend route" })
			return
		}
		if (!active || !active.ready || active.closing) {
			sendJson(response, isWebToken ? 503 : 401, {
				ok: false,
				error: isWebToken ? "Backend session is offline" : "unauthorized",
			})
			return
		}
		if (!isSessionToken && !isWebToken) {
			sendJson(response, 401, { ok: false, error: "unauthorized" })
			return
		}
		if (isSessionToken) touch(active)
		await proxyHttpRequest({
			request,
			response,
			targetUrl: `http://127.0.0.1:${active.ready.port}${pathname}${search}`,
			sessionToken: active.ready.sessionToken,
			fetchImpl: config.fetchImpl,
		})
	}

	async function handle(request, response) {
		if (request.socket.remoteAddress !== "127.0.0.1" && request.socket.remoteAddress !== "::ffff:127.0.0.1") {
			sendJson(response, 403, { ok: false, error: "loopback clients only" })
			return
		}
		const url = new URL(request.url ?? "/", "http://127.0.0.1")
		try {
			if (url.pathname === "/" || url.pathname.startsWith("/assets/") || url.pathname.startsWith("/web-control/")) {
				if (await serveStaticAsset(config.webRoot, request, response, url.pathname)) return
			}
			if (await handleControl(request, response, url.pathname)) return
			if (url.pathname.startsWith("/__openpet/") || !url.pathname.startsWith("/api/v1/")) {
				sendJson(response, 404, { ok: false, error: "not found" })
				return
			}
			await handleProxy(request, response, url.pathname, url.search)
		} catch (error) {
			if (!response.headersSent) sendJson(response, 500, { ok: false, error: "remote Backend host error" })
			else response.destroy(error)
			log("error", "remote Backend host request failed", { path: url.pathname, reason: error?.message || "request-failed" })
		}
	}

	return {
		async listen() {
			if (server) return Promise.reject(new Error("Backend host already listening"))
			server = createServer((request, response) => { void handle(request, response) })
			// SSE/long-running streams over proxy must not be terminated after 70s.
			server.requestTimeout = 0
			server.headersTimeout = 75_000
			const address = await new Promise((resolveListen, rejectListen) => {
				server.once("error", rejectListen)
				server.listen(config.port, config.bindHost, () => {
					server.removeListener("error", rejectListen)
					resolveListen({ host: config.bindHost, port: server.address().port })
				})
			})
			if (config.residentBackend) {
				try {
					const result = await startSession(null, { resident: true })
					if (result.status !== 200) throw new Error(result.value.error || "resident Backend startup failed")
				} catch (error) {
					await new Promise((resolveClose) => server.close(resolveClose))
					server = null
					throw error
				}
			}
			return address
		},
		async close() {
			if (closing) return
			closing = true
			clearTimeout(idleTimer)
			await endSession(session, "host-shutdown")
			if (server) await new Promise((resolveClose) => server.close(resolveClose))
			server = null
		},
		getState: () => ({ status: session ? "ready" : "idle", mode: session?.resident ? "resident" : "session", port: config.port, bindHost: config.bindHost }),
	}
}

export const __testInternals = { shellRequestTimeoutMs }

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
	const host = createBackendHost({
		rootDir: resolve(process.env.OPENPET_ROOT_DIR ?? process.cwd()),
		dataDir: resolve(process.env.OPENPET_DATA_DIR ?? "/var/lib/openpet"),
		port: Number(process.env.OPENPET_HOST_PORT ?? DEFAULT_PORT),
		bridgePort: Number(process.env.OPENPET_BRIDGE_PORT ?? DEFAULT_BRIDGE_PORT),
		backendPort: Number(process.env.OPENPET_BACKEND_PORT ?? DEFAULT_BACKEND_PORT),
		webPassword: process.env.OPENPET_WEB_CONTROL_PASSWORD ?? "",
		residentBackend: process.env.OPENPET_RESIDENT_BACKEND === "1",
		providerKeysFile: process.env.OPENPET_PROVIDER_KEYS_FILE ?? "",
		logger: console,
	})
	host.listen().then(({ host: bindHost, port }) => {
		console.info("OpenPet remote Backend host listening", { host: bindHost, port })
	}).catch((error) => {
		console.error("OpenPet remote Backend host failed to start", { reason: error?.message || "listen-failed" })
		process.exitCode = 1
	})
	const close = () => { void host.close().finally(() => process.exit(0)) }
	process.once("SIGTERM", close)
	process.once("SIGINT", close)
}
