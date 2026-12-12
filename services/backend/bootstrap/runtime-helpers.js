import fs from "node:fs"
import { isAbsolute, relative, resolve, sep } from "node:path"
import { SETTINGS_CANONICAL_PATHS } from "@openpet/contracts"

import { ApiError } from "../http/middleware.js"

const AI_ROUTE_METHODS = [
	["getConfig", "Image AI service unavailable"],
	["saveConfig", "Image AI service unavailable"],
	["saveProviderApiKey", "Image AI service unavailable"],
	["clearProviderApiKey", "Image AI service unavailable"],
	["getVideoConfig", "Video AI service unavailable"],
	["saveVideoConfig", "Video AI service unavailable"],
	["saveVideoProviderApiKey", "Video AI service unavailable"],
	["clearVideoProviderApiKey", "Video AI service unavailable"],
	["discoverVideoModels", "Video AI service unavailable"],
	["createWebImageInput", "Web image generation is unavailable"],
	["previewGeneratedImage", "Image preview service unavailable"],
]

/** Reads a dotted settings path from a nested settings object. */
export function readSettingsPath(values, path) {
	let current = values
	for (const segment of path.split(".")) {
		if (current === null || typeof current !== "object" || Array.isArray(current) || !Object.hasOwn(current, segment)) return undefined
		current = current[segment]
	}
	return current
}

/** Writes a cloned value at a dotted settings path, creating intermediate objects. */
export function writeSettingsPath(values, path, value) {
	const segments = path.split(".")
	let current = values
	for (const segment of segments.slice(0, -1)) {
		if (current[segment] === null || typeof current[segment] !== "object" || Array.isArray(current[segment])) current[segment] = {}
		current = current[segment]
	}
	current[segments.at(-1)] = structuredClone(value)
}

/** Extracts the subset of canonical host-effect settings values for the given paths. */
export function hostEffectValues(values, paths) {
	const result = {}
	for (const path of SETTINGS_CANONICAL_PATHS) {
		if (!paths.includes(path)) continue
		const value = readSettingsPath(values, path)
		if (value !== undefined) writeSettingsPath(result, path, value)
	}
	return result
}

/** Creates the structured JSON stderr logger used by the backend sidecar. */
export function createLogger() {
	// 结构化日志走 stderr,stdout 留给将来可能的二进制/流式输出。
	// Shell 侧把两个流都转发进 app-log-service。
	let sanitize = (value) => value
	const safe = (value) => {
		try {
			return sanitize(value)
		} catch {
			return "[log-sanitization-failed]"
		}
	}
	const write = (level, message, fields) => {
		const sanitizedFields = safe(fields ?? {})
		const line = {
			at: new Date().toISOString(),
			level,
			message: safe(message),
			...(sanitizedFields && typeof sanitizedFields === "object" && !Array.isArray(sanitizedFields) ? sanitizedFields : {}),
		}
		process.stderr.write(JSON.stringify(line) + "\n")
	}
	return {
		info: (message, fields) => write("info", message, fields),
		warn: (message, fields) => write("warn", message, fields),
		error: (message, fields) => write("error", message, fields),
		setSanitizer: (next) => { sanitize = typeof next === "function" ? next : (value) => value },
	}
}

/** Checks whether target path is identical to or nested inside root. */
export function isSameOrInsidePath(root, target) {
	const rel = relative(root, target)
	if (rel === "") return true
	if (rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) return false
	if (process.platform === "win32") {
		const left = root.toLowerCase()
		const right = target.toLowerCase()
		return right === left || right.startsWith(`${left}${sep}`)
	}
	return target === root || target.startsWith(`${root}${sep}`)
}

/** Checks whether target path escapes root. */
export function pathIsOutside(root, target) {
	return !isSameOrInsidePath(root, target)
}

/** Resolves an existing file inside root after symlink canonicalization. */
export function containedFile(root, candidate, label) {
	const realRoot = fs.realpathSync.native(resolve(root))
	const target = resolve(candidate)
	if (!fs.existsSync(target) || !fs.statSync(target).isFile()) throw new ApiError("VALIDATION_FAILED", `${label} is missing`)
	const realTarget = fs.realpathSync.native(target)
	if (!isSameOrInsidePath(realRoot, realTarget) || realTarget === realRoot) {
		throw new ApiError("PERMISSION_DENIED", `${label} must stay inside the plugin data directory`)
	}
	return realTarget
}

/** Validates and normalizes a relative path so it stays inside root. */
export function containedRelative(root, value, label) {
	const raw = String(value || "").trim().replaceAll("\\", "/")
	if (!raw || raw.startsWith("/") || raw.split("/").includes("..") || /^[A-Za-z]:\//.test(raw)) {
		throw new ApiError("VALIDATION_FAILED", `${label} is invalid`)
	}
	const rootPath = resolve(root)
	const target = resolve(rootPath, raw)
	const rel = relative(rootPath, target)
	if (!rel || rel.startsWith("..") || pathIsOutside(rootPath, target)) {
		throw new ApiError("PERMISSION_DENIED", `${label} must stay inside the plugin data directory`)
	}
	return raw
}

/** Creates the initial mutable backend runtime state bag. */
export function createInitialRuntimeState(sessionToken) {
	return {
		sessionToken,
		startedAt: Date.now(),
		// ADR-010:密钥由 Shell 在 init 里一次性注入,只存在内存,不落盘、不出响应体。
		secrets: null,
		userDataDir: null,
		// ADR-009:/api/pet/* 与 /mcp 沿用旧 token,由 init 带入;没带就等于关掉这两个入口。
		legacyToken: null,
		appInfo: null,
		petState: null,
		degraded: false,
		degradedReason: null,
		db: null,
		settings: null,
		jobs: null,
		logs: null,
		service: null,
		catalog: null,
		petPacks: null,
		actions: null,
		plugins: null,
		commandServer: null,
		closePluginBridges: null,
		about: null,
		queue: null,
		runner: null,
		enqueueJob: null,
		ai: null,
		creator: null,
		hatchAgent: null,
		residentBackend: false,
		residentAiContext: null,
	}
}

/** Builds a lazy hatch-pet agent accessor bound to the backend runtime services. */
export function createHatchAgentFactory({ runtime, logger, createHatchPetAgentService }) {
	return () => {
		if (runtime.hatchAgent) return runtime.hatchAgent
		if (!runtime.aiChat || !runtime.settings || !runtime.secrets) {
			throw new ApiError("BACKEND_UNAVAILABLE", "Hatch-pet AI service is unavailable")
		}
		runtime.hatchAgent = createHatchPetAgentService({
			aiService: {
				completeStructuredTool: ({ signal, configOverride: _ignored, ...request } = {}) =>
					runtime.aiChat.complete({ method: "completeStructuredTool", capability: "hatch-pet", request }, { signal }),
				completeStructuredVisionTool: ({ signal, configOverride: _ignored, ...request } = {}) =>
					runtime.aiChat.complete({ method: "completeStructuredTool", capability: "hatch-pet-vision", request }, { signal }),
			},
			configuration: {
				getAiConfig: () => runtime.settings.read().values.ai || {},
				getConfig: () => runtime.aiChat.getHatchConfig(),
				saveConfig: (config) => { runtime.aiChat.saveConfig({ hatchPet: config }); return runtime.aiChat.getHatchConfig() },
				saveApiKey: async (value) => {
					const result = await runtime.secrets.set("ai.hatch-pet", value)
					runtime.aiChat.publishSnapshot()
					return { apiKeyRef: "ai.hatch-pet", hasApiKey: result.configured === true, updatedAt: new Date().toISOString() }
				},
				clearApiKey: async () => {
					await runtime.secrets.clear("ai.hatch-pet")
					runtime.aiChat.publishSnapshot()
					return { apiKeyRef: "ai.hatch-pet", hasApiKey: false, updatedAt: new Date().toISOString() }
				},
			},
			pluginService: {
				getPluginCreatorDataDir: (pluginId) => {
					if (!runtime.plugins?.runtimeDirs) throw new ApiError("BACKEND_UNAVAILABLE", "Creator plugin data directory is unavailable")
					return runtime.plugins.runtimeDirs(pluginId).dataDir
				},
			},
			appLogService: { record: (entry) => logger?.[entry.level || "info"]?.(entry.message, entry.details) },
		})
		return runtime.hatchAgent
	}
}

/** Creates the AI host request helper handling both desktop Shell and resident modes. */
export function createAiHostRequester({ runtime, shell }) {
	return async (operation, payload = {}) => {
		if (runtime.residentBackend) {
			if (operation === "context") return runtime.residentAiContext
			if (operation === "present") return payload.result
			throw new ApiError("BACKEND_UNAVAILABLE", "Desktop Shell AI capability is unavailable in resident Backend mode")
		}
		const reply = await shell.request({ type: "ai.host.request", operation, payload })
		if (!reply.body.ok) throw new Error(reply.body.error || "AI host request failed")
		return reply.body.result
	}
}

/** Creates the deferred AI route proxy bound to runtime.ai. */
export function createAiRouteProxy(runtime) {
	return Object.fromEntries(
		AI_ROUTE_METHODS.map(([method, unavailableMessage]) => [
			method,
			(...args) => {
				if (!runtime.ai?.[method]) throw new ApiError("BACKEND_UNAVAILABLE", unavailableMessage)
				return runtime.ai[method](...args)
			},
		]),
	)
}
