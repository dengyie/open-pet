import { createRequire } from "node:module"
import { EVENT_SETTINGS_CHANGED, SETTINGS_CANONICAL_PATHS, SETTINGS_TRUSTED_PATHS, settingsCursorImportResultSchema, settingsPatchRequestSchema, settingsPreviewScaleRequestSchema, settingsPreviewScaleResponseSchema, settingsSchemaResponseSchema } from "@openpet/contracts"

import { ApiError, sendSuccess } from "../http/middleware.js"

const require = createRequire(import.meta.url)
const { validateLive2dPackPresetsInput } = require("../../../packages/shared/runtime/rig/live2d-presets.cjs")

const SETTINGS_ROUTES = Object.freeze([
	["GET", "/settings"],
	["PATCH", "/settings"],
	["POST", "/settings/cursor/import"],
	["POST", "/settings/preview-scale"],
	["GET", "/settings/schema"],
	["GET", "/settings/live2d-core"],
	["POST", "/settings/live2d-core"],
	["PUT", "/settings/rig-worker/token"],
	["DELETE", "/settings/rig-worker/token"],
	["POST", "/settings/rig-worker/test"],
])

const RIG_WORKER_SECRET_ID = "rigWorker.seeThroughToken"
const RIG_WORKER_BACKENDS = new Set(["hybrid-quality", "see-through-http", "api-multiscale", "psd-import", "fixture"])
const DEFAULT_RIG_WORKER_TEST_TIMEOUT_MS = 10_000
const MAX_RIG_WORKER_TEST_TIMEOUT_MS = 30_000

export const SETTINGS_SCHEMA = Object.freeze({
	version: 1,
	writablePaths: SETTINGS_CANONICAL_PATHS.filter((path) => !SETTINGS_TRUSTED_PATHS.includes(path)),
	trustedPaths: [...SETTINGS_TRUSTED_PATHS],
	scalePreview: { min: 0.5, max: 1.5, step: 0.01 },
	cursorImport: { extensions: ["png", "webp"], maxBytes: 512_000 },
})

function label(method, routePath) {
	return method + " " + routePath
}

function sanitizeValues(value, key = "") {
	if (key === "cubismCorePath") return undefined
	if (/api.?key|password|secret|token/i.test(key) && !/ref$/i.test(key)) return undefined
	if (Array.isArray(value)) return value.map((entry) => sanitizeValues(entry)).filter((entry) => entry !== undefined)
	if (!value || typeof value !== "object") return value
	return Object.fromEntries(Object.entries(value).flatMap(([entryKey, entryValue]) => {
		const sanitized = sanitizeValues(entryValue, entryKey)
		return sanitized === undefined ? [] : [[entryKey, sanitized]]
	}))
}

function normalizeSeeThroughUrl(rawUrl, { allowEmpty = true } = {}) {
	if (typeof rawUrl !== "string") {
		throw new ApiError("VALIDATION_FAILED", "rigWorker.seeThroughUrl 必须是字符串")
	}
	const trimmed = rawUrl.trim()
	if (!trimmed) {
		if (allowEmpty) return ""
		throw new ApiError("VALIDATION_FAILED", "See-Through GPU Worker URL 未配置")
	}
	let parsed
	try {
		parsed = new URL(trimmed)
	} catch {
		throw new ApiError("VALIDATION_FAILED", "See-Through GPU Worker URL 格式无效")
	}
	if (!["http:", "https:"].includes(parsed.protocol) || parsed.username || parsed.password) {
		throw new ApiError("VALIDATION_FAILED", "See-Through GPU Worker URL 只支持不含凭据的 http/https 地址")
	}
	return trimmed.replace(/\/+$/, "")
}

function validateRigWorkerPatchPath(path, value) {
	if (path === "live2d.enabled" && typeof value !== "boolean") {
		throw new ApiError("VALIDATION_FAILED", "live2d.enabled 必须是布尔值", { details: { path } })
	}
	if (path === "rigWorker.backend" && (typeof value !== "string" || !RIG_WORKER_BACKENDS.has(value))) {
		throw new ApiError("VALIDATION_FAILED", "rigWorker.backend 无效", { details: { path } })
	}
	if (path === "rigWorker.seeThroughUrl") {
		normalizeSeeThroughUrl(value, { allowEmpty: true })
	}
	if (path === "rigWorker.timeoutMs" && (typeof value !== "number" || !Number.isInteger(value) || value < 1000 || value > 600_000)) {
		throw new ApiError("VALIDATION_FAILED", "rigWorker.timeoutMs 必须是 1000 到 600000 之间的整数", { details: { path } })
	}
}

function sanitizeLive2dCoreResult(rawResult, { includeCanceled = false } = {}) {
	if (!rawResult || typeof rawResult !== "object" || Array.isArray(rawResult)) {
		throw new ApiError("INTERNAL", "Shell Live2D Core 状态结果无效")
	}
	const configured = Boolean(rawResult.configured)
	const rawFileName = typeof rawResult.fileName === "string" ? rawResult.fileName : ""
	if (rawFileName.includes("/") || rawFileName.includes("\\") || /^[a-zA-Z]:/.test(rawFileName)) {
		throw new ApiError("INTERNAL", "Shell Live2D Core 文件名不能包含路径")
	}
	return {
		...(includeCanceled && rawResult.canceled !== undefined ? { canceled: Boolean(rawResult.canceled) } : {}),
		configured,
		fileName: configured ? rawFileName : "",
	}
}

export function parsePatch(body, { trusted = false } = {}) {
	const parsed = settingsPatchRequestSchema.safeParse(body)
	if (!parsed.success) {
		throw new ApiError("VALIDATION_FAILED", "设置 patch 参数无效", {
			details: { issues: parsed.error.issues },
		})
	}
	for (const path of Object.keys(parsed.data.patch)) {
		const segments = path.split(".")
		if (
			path.length === 0 ||
			segments.some(
				(segment) =>
					segment.length === 0 ||
					segment === "__proto__" ||
					segment === "constructor" ||
					segment === "prototype"
			)
		) {
			throw new ApiError("VALIDATION_FAILED", "设置路径无效", { details: { path } })
		}
		if (!SETTINGS_CANONICAL_PATHS.includes(path)) {
			throw new ApiError("PERMISSION_DENIED", "设置路径不允许", { details: { path } })
		}
		if (SETTINGS_TRUSTED_PATHS.includes(path) && !trusted) {
			throw new ApiError("PERMISSION_DENIED", "home anchor 只能由 Shell 进程持久化", { details: { path } })
		}
		validateRigWorkerPatchPath(path, parsed.data.patch[path])
		if (path === "live2d.packPresets") {
			const checked = validateLive2dPackPresetsInput(parsed.data.patch[path])
			if (!checked.ok) {
				throw new ApiError("VALIDATION_FAILED", checked.error || "live2d.packPresets 无效", { details: { path } })
			}
			parsed.data.patch[path] = checked.value
		}
	}
	return parsed.data
}

function readPath(value, path) {
	let current = value
	for (const segment of path.split(".")) {
		if (!current || typeof current !== "object" || Array.isArray(current) || !Object.hasOwn(current, segment)) return undefined
		current = current[segment]
	}
	return current
}

function sameValue(left, right) {
	if (Object.is(left, right)) return true
	if (Array.isArray(left) || Array.isArray(right)) {
		return Array.isArray(left) && Array.isArray(right) && left.length === right.length && left.every((value, index) => sameValue(value, right[index]))
	}
	if (!left || !right || typeof left !== "object" || typeof right !== "object") return false
	const keys = new Set([...Object.keys(left), ...Object.keys(right)])
	return [...keys].every((key) => sameValue(left[key], right[key]))
}

export function createSettingsMutationCoordinator({ emit } = {}) {
	let queue = Promise.resolve()
	let trustedQueue = Promise.resolve()
	let activeHttp = null

	const enqueue = (task) => {
		const run = queue.then(task)
		queue = run.catch(() => {})
		return run
	}

	return {
		runHttp(task) {
			return enqueue(async () => {
				const previous = activeHttp
				activeHttp = { deferredEvents: [] }
				try {
					return await task()
				} finally {
					activeHttp = previous
				}
			})
		},
		runTrusted(task) {
			if (!activeHttp) return enqueue(task)
			const run = trustedQueue.then(task)
			trustedQueue = run.catch(() => {})
			return run
		},
		runRead(task) {
			return enqueue(task)
		},
		waitForTrusted() {
			return trustedQueue
		},
		publish(name, payload) {
			if (activeHttp) activeHttp.deferredEvents.push([name, payload])
			else emit?.(name, payload)
		},
		consumeDeferredEvents() {
			const events = activeHttp?.deferredEvents ?? []
			if (activeHttp) activeHttp.deferredEvents = []
			return events
		},
	}
}

export function createSettingsMutationAuthority({ store, coordinator } = {}) {
	if (!store || typeof store.patch !== "function") throw new TypeError("settings authority 需要 settings store")
	if (!coordinator || typeof coordinator.publish !== "function") throw new TypeError("settings authority 需要 mutation coordinator")
	return {
		patch(request, { publish = true } = {}) {
			const result = store.patch(request)
			if (publish && result.changedPaths.length > 0) {
				coordinator.publish(EVENT_SETTINGS_CHANGED, { paths: result.changedPaths, version: result.version })
			}
			return result
		},
	}
}

export function registerSettingsRoutes({ router, store, emit, awaitHostApply, mutationCoordinator, mutationAuthority, commands, secrets, fetchImpl = globalThis.fetch, handlers = {} } = {}) {
	if (!router || typeof router.register !== "function") throw new TypeError("registerSettingsRoutes 需要 router")
	if (!store || typeof store.read !== "function" || typeof store.patch !== "function") {
		throw new TypeError("registerSettingsRoutes 需要 settings store")
	}
	if (typeof emit !== "undefined" && typeof emit !== "function") throw new TypeError("emit 必须是函数")

	const coordinator = mutationCoordinator ?? createSettingsMutationCoordinator({ emit })
	const authority = mutationAuthority ?? createSettingsMutationAuthority({ store, coordinator })
	if (!authority || typeof authority.patch !== "function") throw new TypeError("mutationAuthority 必须提供 patch")
	if (!coordinator || typeof coordinator.runHttp !== "function" || typeof coordinator.runTrusted !== "function") {
		throw new TypeError("mutationCoordinator 必须提供 runHttp/runTrusted")
	}
	const routeHandlers = {
		[label("GET", "/settings")]: (ctx) => coordinator.runRead(() => {
			const snapshot = store.read()
			const values = sanitizeValues(snapshot.values)
			if (typeof secrets?.get === "function") {
				const hasToken = Boolean(secrets.get(RIG_WORKER_SECRET_ID))
				const hasRigWorker = values.rigWorker && typeof values.rigWorker === "object" && !Array.isArray(values.rigWorker)
				if (hasRigWorker || hasToken) {
					values.rigWorker = { ...(hasRigWorker ? values.rigWorker : {}), hasToken }
				}
			}
			sendSuccess(ctx, { version: snapshot.version, values })
		}),
		[label("PATCH", "/settings")]: (ctx) => {
			const run = coordinator.runHttp(async () => {
				const request = parsePatch(ctx.body)
				const before = store.read()
				// HTTP publishes once, after host settlement, with the final canonical
				// version. The authority still owns the write, but defers this event.
				const result = authority.patch(request, { publish: false })
				if (result.changedPaths.length > 0 && typeof awaitHostApply === "function") {
					try {
						await awaitHostApply({ paths: result.changedPaths, version: result.version })
					} catch (error) {
						await coordinator.waitForTrusted()
						const current = store.read()
						const rollbackPatch = Object.fromEntries(result.changedPaths
							.filter((path) => sameValue(readPath(current.values, path), request.patch[path]))
							.map((path) => [path, readPath(before.values, path)]))
						try {
							if (Object.keys(rollbackPatch).length > 0) authority.patch({ ifVersion: current.version, patch: rollbackPatch }, { publish: false })
						} catch (rollbackError) {
							error.rollbackError = rollbackError
						}
						const settled = store.read()
						for (const [name, payload] of coordinator.consumeDeferredEvents()) {
							emit?.(name, { ...payload, version: settled.version })
						}
						throw new ApiError("BACKEND_UNAVAILABLE", "Shell 未能应用设置", { cause: error, details: { version: settled.version } })
					}
				}
				await coordinator.waitForTrusted()
				const settled = store.read()
				const deferred = coordinator.consumeDeferredEvents()
				if (result.changedPaths.length > 0) {
					const paths = [...new Set([
						...result.changedPaths,
						...deferred.flatMap(([, payload]) => payload.paths ?? []),
					])]
					emit?.(EVENT_SETTINGS_CHANGED, { paths, version: settled.version })
				}
				sendSuccess(ctx, { ...result, version: settled.version })
			})
			return run
		},
		[label("POST", "/settings/cursor/import")]: async (ctx) => {
			if (ctx.body !== undefined && ctx.body !== null && (typeof ctx.body !== "object" || Array.isArray(ctx.body) || Object.keys(ctx.body).length > 0)) {
				throw new ApiError("VALIDATION_FAILED", "指针导入不接受请求字段")
			}
			if (typeof commands?.importCursor !== "function") throw new ApiError("BACKEND_UNAVAILABLE", "指针导入不可用")
			const parsed = settingsCursorImportResultSchema.safeParse(await commands.importCursor())
			if (!parsed.success) throw new ApiError("INTERNAL", "Shell 指针导入结果无效")
			sendSuccess(ctx, parsed.data)
		},
		[label("POST", "/settings/preview-scale")]: async (ctx) => {
			const parsed = settingsPreviewScaleRequestSchema.safeParse(ctx.body)
			if (!parsed.success) throw new ApiError("VALIDATION_FAILED", "缩放预览参数无效", { details: { issues: parsed.error.issues } })
			if (typeof commands?.previewScale !== "function") throw new ApiError("BACKEND_UNAVAILABLE", "缩放预览不可用")
			const response = settingsPreviewScaleResponseSchema.safeParse(await commands.previewScale(parsed.data.scale))
			if (!response.success) throw new ApiError("INTERNAL", "Shell 缩放预览结果无效")
			sendSuccess(ctx, response.data)
		},
		[label("GET", "/settings/schema")]: (ctx) => {
			const parsed = settingsSchemaResponseSchema.safeParse(SETTINGS_SCHEMA)
			if (!parsed.success) throw new ApiError("INTERNAL", "Settings schema is invalid")
			sendSuccess(ctx, parsed.data)
		},
		[label("GET", "/settings/live2d-core")]: async (ctx) => {
			if (typeof commands?.getLive2dCore !== "function") {
				throw new ApiError("BACKEND_UNAVAILABLE", "Live2D Cubism Core 状态服务不可用")
			}
			const result = sanitizeLive2dCoreResult(await commands.getLive2dCore())
			sendSuccess(ctx, result)
		},
		[label("POST", "/settings/live2d-core")]: async (ctx) => {
			const body = ctx.body
			if (!body || typeof body !== "object" || Array.isArray(body) || Object.keys(body).some((key) => key !== "operation")) {
				throw new ApiError("VALIDATION_FAILED", "Live2D Cubism Core 操作参数无效")
			}
			if (body.operation === "pick") {
				if (typeof commands?.pickCubismCore !== "function") {
					throw new ApiError("BACKEND_UNAVAILABLE", "Live2D Cubism Core 选择器不可用")
				}
				const result = sanitizeLive2dCoreResult(await commands.pickCubismCore(), { includeCanceled: true })
				sendSuccess(ctx, result)
				return
			}
			if (body.operation === "clear") {
				if (typeof commands?.clearCubismCore !== "function") {
					throw new ApiError("BACKEND_UNAVAILABLE", "Live2D Cubism Core 清除不可用")
				}
				const result = sanitizeLive2dCoreResult(await commands.clearCubismCore())
				sendSuccess(ctx, result)
				return
			}
			throw new ApiError("VALIDATION_FAILED", "Live2D Cubism Core operation 仅支持 pick 或 clear")
		},
		[label("PUT", "/settings/rig-worker/token")]: async (ctx) => {
			const body = ctx.body
			if (!body || typeof body !== "object" || Array.isArray(body) || Object.keys(body).some((key) => key !== "token")) {
				throw new ApiError("VALIDATION_FAILED", "GPU Worker token 参数无效")
			}
			const token = typeof body.token === "string" ? body.token.trim() : ""
			if (!token) throw new ApiError("VALIDATION_FAILED", "GPU Worker token 不能为空")
			if (typeof secrets?.set !== "function") {
				throw new ApiError("BACKEND_UNAVAILABLE", "密钥存储服务不可用")
			}
			const status = await secrets.set(RIG_WORKER_SECRET_ID, token)
			sendSuccess(ctx, { configured: Boolean(status?.configured), maskedTail: typeof status?.maskedTail === "string" ? status.maskedTail : "" })
		},
		[label("DELETE", "/settings/rig-worker/token")]: async (ctx) => {
			if (ctx.body !== undefined && ctx.body !== null && (typeof ctx.body !== "object" || Array.isArray(ctx.body) || Object.keys(ctx.body).length > 0)) {
				throw new ApiError("VALIDATION_FAILED", "清除 GPU Worker token 不接受请求体字段")
			}
			if (typeof secrets?.clear !== "function") {
				throw new ApiError("BACKEND_UNAVAILABLE", "密钥存储服务不可用")
			}
			const status = await secrets.clear(RIG_WORKER_SECRET_ID)
			sendSuccess(ctx, { configured: Boolean(status?.configured), maskedTail: typeof status?.maskedTail === "string" ? status.maskedTail : "" })
		},
		[label("POST", "/settings/rig-worker/test")]: async (ctx) => {
			const body = ctx.body ?? {}
			if (!body || typeof body !== "object" || Array.isArray(body) || Object.keys(body).some((key) => !["seeThroughUrl", "timeoutMs"].includes(key))) {
				throw new ApiError("VALIDATION_FAILED", "GPU Worker 测试参数无效")
			}
			const values = store.read()?.values || {}
			const rawUrl = body.seeThroughUrl !== undefined ? body.seeThroughUrl : (values?.rigWorker?.seeThroughUrl ?? "")
			const baseUrl = normalizeSeeThroughUrl(rawUrl, { allowEmpty: false })
			const requestedTimeout = body.timeoutMs !== undefined ? body.timeoutMs : DEFAULT_RIG_WORKER_TEST_TIMEOUT_MS
			const probeTimeoutMs = Number.isFinite(Number(requestedTimeout))
				? Math.min(Math.max(Math.round(Number(requestedTimeout)), 1000), MAX_RIG_WORKER_TEST_TIMEOUT_MS)
				: DEFAULT_RIG_WORKER_TEST_TIMEOUT_MS
			const token = typeof secrets?.get === "function" ? secrets.get(RIG_WORKER_SECRET_ID) : ""
			const hasToken = Boolean(token)
			const startedAt = Date.now()
			try {
				const response = await fetchImpl(`${baseUrl}/health`, {
					method: "GET",
					headers: token ? { authorization: `Bearer ${token}` } : undefined,
					signal: typeof AbortSignal?.timeout === "function" ? AbortSignal.timeout(probeTimeoutMs) : undefined,
				})
				const elapsedMs = Date.now() - startedAt
				let payload = null
				try {
					payload = await response.json()
				} catch {
					payload = null
				}
				sendSuccess(ctx, {
					ok: Boolean(response.ok && payload?.ok !== false),
					configured: true,
					hasToken,
					statusCode: response.status,
					elapsedMs,
					...(typeof payload?.engine === "string" ? { engine: payload.engine } : {}),
					...(typeof payload?.device === "string" ? { device: payload.device } : {}),
					...(typeof payload?.vramMb === "number" ? { vramMb: payload.vramMb } : {}),
					...(typeof payload?.mode === "string" ? { mode: payload.mode } : {}),
					message: response.ok ? "See-Through GPU Worker 连接正常" : `See-Through GPU Worker 返回状态 ${response.status}`,
				})
			} catch (error) {
				const rawMessage = error?.message || "See-Through GPU Worker 连接失败"
				const safeMessage = typeof secrets?.sanitizeLogValue === "function"
					? secrets.sanitizeLogValue(rawMessage)
					: rawMessage
				sendSuccess(ctx, {
					ok: false,
					configured: true,
					hasToken,
					statusCode: 0,
					elapsedMs: Date.now() - startedAt,
					message: token ? String(safeMessage).split(token).join("[REDACTED]") : String(safeMessage),
				})
			}
		},
		...handlers,
	}

	for (const [method, routePath] of SETTINGS_ROUTES) router.register(method, routePath, routeHandlers[label(method, routePath)])

	return { routes: SETTINGS_ROUTES.map(([method, routePath]) => label(method, routePath)), mutationCoordinator: coordinator }
}

export const SETTINGS_ROUTES_LIST = Object.freeze(SETTINGS_ROUTES.map(([method, routePath]) => label(method, routePath)))
