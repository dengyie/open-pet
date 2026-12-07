import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { randomBytes } from "node:crypto"
import { spawn } from "node:child_process"
import { createRequire } from "node:module"

import { ApiError } from "../../http/middleware.js"
import { PLUGIN_RUNTIME_PERMISSIONS } from "../../bridge/plugin-runtime-server.js"

const require = createRequire(import.meta.url)
const {
	createPluginEntryCwdResolver,
	createPluginProcessEnv,
	resolvePluginProcessLaunch,
} = require("../../../../apps/desktop/src/services/plugin-process-support.js")
const { createServiceProcessTree } = require("../../../../apps/desktop/src/services/service-process-tree.js")
const { sanitizeLogText } = require("../../../../apps/desktop/src/services/log-safety.js")

const STOP_GRACE_MS = 1_500
const POST_KILL_WAIT_MS = 200
const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..")

function serviceEntries(definition) {
	return definition?.manifest?.entries?.services ?? []
}

function processName(file) {
	return path.basename(file || process.execPath)
}

function creatorDirs(manifest) {
	const root = path.join(path.dirname(manifest.basePath), ".openpet", manifest.id)
	const dirs = {
		dataDir: path.join(root, "data"),
		cacheDir: path.join(root, "cache"),
		logDir: path.join(root, "logs"),
	}
	for (const dir of Object.values(dirs)) fs.mkdirSync(dir, { recursive: true })
	return dirs
}

function unsupportedBridgePermissions(plugin) {
	const supported = new Set(PLUGIN_RUNTIME_PERMISSIONS)
	const declared = plugin?.servicePermissions ?? plugin?.permissions
	return [...new Set(Array.isArray(declared) ? declared : [])]
		.filter((permission) => !supported.has(permission))
}

export function createPluginProcessRuntime({
	spawnProcess = spawn,
	platform = process.platform,
	execPath = process.execPath,
	electronVersion = process.versions.electron,
	processEnv = process.env,
	now = Date.now,
	logger,
	bridgeServer,
	stopGraceMs = STOP_GRACE_MS,
	postKillWaitMs = POST_KILL_WAIT_MS,
	signalProcessTree,
	setTimeoutImpl = setTimeout,
	clearTimeoutImpl = clearTimeout,
	onProcessExit,
} = {}) {
	const runtimes = new Map()
	const resolveCwd = createPluginEntryCwdResolver()
	const tree = signalProcessTree ? null : createServiceProcessTree({ platform })
	const signalTree = signalProcessTree ?? tree.signalServiceProcessTree
	const bridgeSessions = new Map()

	const start = async ({ plugin, definition }) => {
		const entries = serviceEntries(definition)
		if (entries.length === 0) return { processes: [] }
		if (bridgeServer?.listen) {
			const unsupported = unsupportedBridgePermissions(plugin)
			if (unsupported.length > 0) {
				throw new ApiError("BACKEND_UNAVAILABLE", "Plugin service requires runtime bridge capabilities unavailable in the backend", {
					details: { pluginId: plugin?.id ?? null, unsupportedPermissions: unsupported },
				})
			}
		}
		const dirs = creatorDirs(definition.manifest)
		const started = []
		runtimes.set(plugin.id, started)
		let startingServices = true
		let bridge = null
		try {
			if (bridgeServer?.listen) {
				const token = randomBytes(32).toString("base64url")
				bridge = await bridgeServer.listen({ pluginId: plugin.id, token })
				bridgeSessions.set(plugin.id, bridge)
			}
			for (const entry of entries) {
				const override = entry.platforms?.[platform] ?? {}
				const launch = resolvePluginProcessLaunch(override.command || entry.command, { platform, execPath, electronVersion })
				const cwd = resolveCwd(definition.manifest, override.cwd || entry.cwd || ".", "service")
				const startedAt = now()
				const child = spawnProcess(launch.file, launch.args, {
					cwd,
					detached: platform !== "win32",
					env: {
						...createPluginProcessEnv({ env: processEnv, platform, runAsNode: launch.runAsNode }),
						OPENPET_DATA_DIR: dirs.dataDir,
						OPENPET_CACHE_DIR: dirs.cacheDir,
						OPENPET_LOG_DIR: dirs.logDir,
						...(plugin?.id === "openpet.creator-studio" ? { OPENPET_APP_ROOT: PROJECT_ROOT } : {}),
						...(bridge ? {
							OPENPET_SERVICE_BRIDGE_URL: bridge.url,
							OPENPET_SERVICE_BRIDGE_TOKEN: bridge.token,
						} : {}),
					},
					shell: false,
					stdio: ["ignore", "pipe", "pipe"],
					windowsHide: true,
				})
				const runtime = {
					child,
					serviceId: entry.id,
					pid: Number(child.pid) || 0,
					processName: processName(launch.file),
					startedAt,
					stopping: false,
					exited: false,
				}
				started.push(runtime)
				const drainPipe = (stream, streamName) => {
					if (!stream) return
					if (typeof stream.on === "function") {
						stream.on("data", (chunk) => {
							const text = Buffer.isBuffer(chunk) ? chunk.toString("utf8") : String(chunk ?? "")
							const trimmed = sanitizeLogText(text, { maxChars: 240 })
							if (trimmed) {
								logger?.[streamName === "stderr" ? "warn" : "info"]?.("Plugin process output", {
									pluginId: plugin.id,
									serviceId: entry.id,
									stream: streamName,
									text: trimmed,
								})
							}
						})
						stream.on("error", () => {})
					}
					stream.resume?.()
				}
				drainPipe(child.stdout, "stdout")
				drainPipe(child.stderr, "stderr")
				child.once?.("exit", (code, signal) => {
					runtime.exited = true
					const currentList = runtimes.get(plugin.id) ?? []
					const remaining = currentList.filter((item) => item !== runtime && !item.exited)
					if (!startingServices) {
						if (remaining.length) runtimes.set(plugin.id, remaining)
						else {
							runtimes.delete(plugin.id)
							bridgeSessions.delete(plugin.id)
							void Promise.resolve(bridgeServer?.closePlugin?.(plugin.id)).catch((error) => {
								logger?.warn?.("Plugin runtime bridge cleanup failed", { pluginId: plugin.id, error: String(error) })
							})
						}
					} else {
						runtimes.set(plugin.id, remaining)
					}
					if (!runtime.stopping) {
						try {
							onProcessExit?.({
								pluginId: plugin.id,
								pid: runtime.pid,
								serviceId: runtime.serviceId,
								remainingCount: remaining.length,
								code: code ?? null,
								signal: signal ?? null,
							})
						} catch {}
					}
				})
				child.once?.("error", (error) => logger?.error?.("Plugin process failed", {
					pluginId: plugin.id, serviceId: entry.id, error: String(error),
				}))
			}
			startingServices = false
			const alive = started.filter((item) => !item.exited)
			if (alive.length > 0) {
				runtimes.set(plugin.id, alive)
			} else {
				runtimes.delete(plugin.id)
				bridgeSessions.delete(plugin.id)
				await Promise.resolve(bridgeServer?.closePlugin?.(plugin.id)).catch(() => {})
			}
			return { processes: started.map(({ pid, processName, startedAt, serviceId }) => ({ pid, processName, startedAt, serviceId })) }
		} catch (error) {
			startingServices = false
			runtimes.delete(plugin.id)
			for (const runtime of started) {
				if (runtime.exited) continue
				try { signalTree(runtime.pid, "SIGKILL") } catch {}
			}
			bridgeSessions.delete(plugin.id)
			await Promise.resolve(bridgeServer?.closePlugin?.(plugin.id)).catch(() => {})
			throw error
		}
	}

	const stop = async ({ plugin }) => {
		const active = runtimes.get(plugin.id) ?? []
		if (active.length === 0) {
			bridgeSessions.delete(plugin.id)
			await Promise.resolve(bridgeServer?.closePlugin?.(plugin.id)).catch(() => {})
			return { ok: true, alreadyStopped: true }
		}
		const pending = active.filter((runtime) => runtime.pid > 0 && !runtime.exited)
		if (pending.length === 0) {
			runtimes.delete(plugin.id)
			bridgeSessions.delete(plugin.id)
			await Promise.resolve(bridgeServer?.closePlugin?.(plugin.id)).catch(() => {})
			return { ok: true, alreadyStopped: true }
		}
		try {
			for (const runtime of active) runtime.stopping = true
			await Promise.all(pending.map((runtime) => new Promise((resolve, reject) => {
				let settled = false
				let killWaitTimer = null
				const finish = (error) => {
					if (settled) return
					settled = true
					clearTimeoutImpl(timer)
					if (killWaitTimer) clearTimeoutImpl(killWaitTimer)
					if (error) reject(error)
					else resolve()
				}
				if (runtime.exited) {
					finish()
					return
				}
				const timer = setTimeoutImpl(() => {
					try { signalTree(runtime.pid, "SIGKILL") } catch (error) { finish(error); return }
					if (runtime.exited) {
						finish()
						return
					}
					const waitMs = Number.isFinite(Number(postKillWaitMs)) ? Math.max(0, Number(postKillWaitMs)) : POST_KILL_WAIT_MS
					if (waitMs === 0) {
						finish()
						return
					}
					killWaitTimer = setTimeoutImpl(() => finish(), waitMs)
					killWaitTimer?.unref?.()
				}, stopGraceMs)
				timer?.unref?.()
				runtime.child.once?.("exit", () => finish())
				try { signalTree(runtime.pid, "SIGTERM") } catch (error) { finish(error) }
			})))
		} finally {
			runtimes.delete(plugin.id)
			bridgeSessions.delete(plugin.id)
			await Promise.resolve(bridgeServer?.closePlugin?.(plugin.id)).catch(() => {})
		}
		return { ok: true }
	}

	return { start, stop }
}

export const PLUGIN_PROCESS_STOP_GRACE_MS = STOP_GRACE_MS
