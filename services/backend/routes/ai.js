import { randomUUID } from "node:crypto"
import { ApiError, sendSuccess } from "../http/middleware.js"

export const AI_SECRET_ROUTES = Object.freeze([
	"PUT /ai/providers/:id/key",
	"DELETE /ai/providers/:id/key",
])

export const AI_ROUTES = Object.freeze([
	"POST /ai/images/generate",
	"POST /ai/images/web-generate",
	"GET /ai/images/preview",
	"GET /ai/images/config",
	"PATCH /ai/images/config",
	"PUT /ai/images/key",
	"DELETE /ai/images/key",
	"GET /ai/videos/config",
	"PATCH /ai/videos/config",
	"PUT /ai/videos/key",
	"DELETE /ai/videos/key",
	"GET /ai/videos/models",
])

const PROVIDER_KEY_IDS = new Set(["ai.default", "ai.vision"])

const AI_QUERY_FIELDS = new Map([
	["GET /ai/images/preview", ["relativePath"]],
])

function apiKey(body) {
	if (body === null || typeof body !== "object" || Array.isArray(body) || typeof body.apiKey !== "string" || body.apiKey.length > 4096 || Object.keys(body).some((key) => key !== "apiKey")) {
		throw new ApiError("VALIDATION_FAILED", "apiKey is required", { details: { field: "apiKey" } })
	}
	return body.apiKey
}

function maskedProviderKey(value) {
	return { configured: true, maskedTail: value.length > 4 ? "…" + value.slice(-4) : "…" }
}

function providerKeyView(result, fallback) {
	return {
		configured: result?.configured === true,
		maskedTail: typeof result?.maskedTail === "string" ? result.maskedTail : maskedProviderKey(fallback).maskedTail,
	}
}

function providerKeyId(value) {
	if (typeof value !== "string" || !PROVIDER_KEY_IDS.has(value)) {
		throw new ApiError("VALIDATION_FAILED", "Provider id is not supported", { details: { field: "providerId" } })
	}
	return value
}

async function persistProviderKey(operation) {
	try {
		return await operation()
	} catch (cause) {
		if (cause instanceof ApiError) throw cause
		throw new ApiError("BACKEND_UNAVAILABLE", "Provider key persistence unavailable", { cause })
	}
}

function imageApiKey(body) {
	const value = apiKey(body).trim()
	if (!value || value.length > 4096) throw new ApiError("VALIDATION_FAILED", "Image API key is invalid")
	return value
}

function containsCredential(value) {
	if (Array.isArray(value)) return value.some(containsCredential)
	if (!value || typeof value !== "object") return false
	return Object.entries(value).some(([key, entry]) => /api.?key|password|secret|token|credential/i.test(key) || containsCredential(entry))
}

export function registerAiSecretRoutes(router, { secrets, onChanged } = {}) {
	if (!router || typeof router.put !== "function" || typeof router.delete !== "function") {
		throw new TypeError("registerAiSecretRoutes requires router")
	}
	if (!secrets || typeof secrets.set !== "function" || typeof secrets.clear !== "function") {
		throw new TypeError("registerAiSecretRoutes requires secrets service")
	}
	const register = (method, path, handler) => registerAiRoute(router, method, path, handler)

	register("put", "/ai/providers/:id/key", async (ctx) => {
		const value = apiKey(ctx.body)
		const result = await persistProviderKey(() => secrets.set(providerKeyId(ctx.params.id), value))
		onChanged?.()
		return sendSuccess(ctx, providerKeyView(result, value))
	})
	register("delete", "/ai/providers/:id/key", async (ctx) => {
		await persistProviderKey(() => secrets.clear(providerKeyId(ctx.params.id)))
		onChanged?.()
		return sendSuccess(ctx, { configured: false, maskedTail: "" })
	})
}

const IMAGE_CONFIG_FIELDS = new Set(["provider", "baseUrl", "model", "organization", "project", "timeoutMs", "maxConcurrentJobs"])
const VIDEO_CONFIG_FIELDS = new Set(["provider", "baseUrl", "model", "timeoutMs", "maxConcurrentJobs"])

function validateImageConfig(value) {
	const config = bodyObject(value)
	if (Object.keys(config).some((key) => !IMAGE_CONFIG_FIELDS.has(key))) throw new ApiError("VALIDATION_FAILED", "Image config contains unsupported fields")
	for (const key of ["provider", "baseUrl", "model", "organization", "project"]) {
		if (config[key] !== undefined && (typeof config[key] !== "string" || config[key].length > 2000)) throw new ApiError("VALIDATION_FAILED", `Image config ${key} is invalid`)
	}
	if (config.provider !== undefined && !["openai-compatible", "openai"].includes(config.provider)) throw new ApiError("VALIDATION_FAILED", "Image provider is unsupported")
	if (config.timeoutMs !== undefined && (!Number.isInteger(config.timeoutMs) || config.timeoutMs < 1000 || config.timeoutMs > 300000)) throw new ApiError("VALIDATION_FAILED", "Image timeoutMs is invalid")
	if (config.maxConcurrentJobs !== undefined && (!Number.isInteger(config.maxConcurrentJobs) || config.maxConcurrentJobs < 1 || config.maxConcurrentJobs > 8)) throw new ApiError("VALIDATION_FAILED", "Image maxConcurrentJobs is invalid")
	return structuredClone(config)
}

function validateVideoConfig(value) {
	const config = bodyObject(value)
	if (Object.keys(config).some((key) => !VIDEO_CONFIG_FIELDS.has(key))) throw new ApiError("VALIDATION_FAILED", "Video config contains unsupported fields")
	for (const key of ["provider", "baseUrl", "model"]) {
		if (config[key] !== undefined && (typeof config[key] !== "string" || config[key].length > 2000)) throw new ApiError("VALIDATION_FAILED", `Video config ${key} is invalid`)
	}
	if (config.provider !== undefined && config.provider !== "openai-compatible") throw new ApiError("VALIDATION_FAILED", "Video provider is unsupported")
	if (config.timeoutMs !== undefined && (!Number.isInteger(config.timeoutMs) || config.timeoutMs < 1000 || config.timeoutMs > 600000)) throw new ApiError("VALIDATION_FAILED", "Video timeoutMs is invalid")
	if (config.maxConcurrentJobs !== undefined && (!Number.isInteger(config.maxConcurrentJobs) || config.maxConcurrentJobs < 1 || config.maxConcurrentJobs > 8)) throw new ApiError("VALIDATION_FAILED", "Video maxConcurrentJobs is invalid")
	return structuredClone(config)
}

function requireImageAi(ai) {
	if (!ai || typeof ai.getConfig !== "function" || typeof ai.saveConfig !== "function" || typeof ai.saveProviderApiKey !== "function" || typeof ai.clearProviderApiKey !== "function") {
		throw new ApiError("BACKEND_UNAVAILABLE", "Image AI service unavailable")
	}
	return ai
}

function requireVideoAi(ai) {
	if (!ai || typeof ai.getVideoConfig !== "function" || typeof ai.saveVideoConfig !== "function" || typeof ai.saveVideoProviderApiKey !== "function" || typeof ai.clearVideoProviderApiKey !== "function" || typeof ai.discoverVideoModels !== "function") {
		throw new ApiError("BACKEND_UNAVAILABLE", "Video AI service unavailable")
	}
	return ai
}

export function registerAiRoutes(router, { jobs, ai, secrets } = {}) {
	if (!router || ["get", "post", "put", "patch", "delete"].some((method) => typeof router[method] !== "function")) throw new TypeError("registerAiRoutes requires router")
	const register = (method, path, handler) => registerAiRoute(router, method, path, handler)
	register("post", "/ai/images/generate", (ctx) => {
		if (!jobs?.insert) throw new ApiError("BACKEND_UNAVAILABLE", "Job service unavailable")
		const input = ctx.body
		if (!input || typeof input !== "object" || Array.isArray(input)) throw new ApiError("VALIDATION_FAILED", "Image generation input is required")
		if (containsCredential(input)) {
			throw new ApiError("VALIDATION_FAILED", "Image generation credentials are host-managed")
		}
		const id = `image-generate:${randomUUID()}`
		const job = jobs.insert({
			id,
			kind: "image.generate",
			input: { redacted: true, summary: "Image generation input withheld" },
			privateInput: input,
		})
		return sendSuccess(ctx, { jobId: job.id }, 202)
	})
	register("post", "/ai/images/web-generate", (ctx) => {
		if (!jobs?.insert) throw new ApiError("BACKEND_UNAVAILABLE", "Job service unavailable")
		if (typeof ai?.createWebImageInput !== "function") throw new ApiError("BACKEND_UNAVAILABLE", "Web image generation is unavailable")
		const input = ctx.body
		if (!input || typeof input !== "object" || Array.isArray(input)) throw new ApiError("VALIDATION_FAILED", "Image generation input is required")
		if (containsCredential(input)) throw new ApiError("VALIDATION_FAILED", "Image generation credentials are host-managed")
		const id = `image-generate:${randomUUID()}`
		const privateInput = ai.createWebImageInput(input, id)
		const job = jobs.insert({
			id,
			kind: "image.generate",
			input: { redacted: true, summary: "Web image generation input withheld" },
			privateInput,
		})
		return sendSuccess(ctx, { jobId: job.id }, 202)
	})
	register("get", "/ai/images/preview", (ctx) => {
		if (typeof ai?.previewGeneratedImage !== "function") throw new ApiError("BACKEND_UNAVAILABLE", "Image preview service unavailable")
		return sendSuccess(ctx, ai.previewGeneratedImage(ctx.query.relativePath))
	})
	register("get", "/ai/images/config", async (ctx) => sendSuccess(ctx, await requireImageAi(ai).getConfig()))
	register("patch", "/ai/images/config", async (ctx) => {
		const body = bodyObject(ctx.body)
		exactBodyKeys(body, ["config"])
		return sendSuccess(ctx, await requireImageAi(ai).saveConfig(validateImageConfig(body.config)))
	})
	register("put", "/ai/images/key", async (ctx) => {
		const body = bodyObject(ctx.body)
		exactBodyKeys(body, ["apiKey"])
		const result = await requireImageAi(ai).saveProviderApiKey(imageApiKey(body))
		return sendSuccess(ctx, { apiKeyRef: result.apiKeyRef, hasApiKey: result.hasApiKey, apiKeyPreview: result.apiKeyPreview })
	})
	register("delete", "/ai/images/key", async (ctx) => sendSuccess(ctx, await requireImageAi(ai).clearProviderApiKey()))
	register("get", "/ai/videos/config", async (ctx) => sendSuccess(ctx, await requireVideoAi(ai).getVideoConfig()))
	register("patch", "/ai/videos/config", async (ctx) => {
		const body = bodyObject(ctx.body)
		exactBodyKeys(body, ["config"])
		return sendSuccess(ctx, await requireVideoAi(ai).saveVideoConfig(validateVideoConfig(body.config)))
	})
	register("put", "/ai/videos/key", async (ctx) => {
		const body = bodyObject(ctx.body)
		exactBodyKeys(body, ["apiKey"])
		const result = await requireVideoAi(ai).saveVideoProviderApiKey(imageApiKey(body))
		return sendSuccess(ctx, result)
	})
	register("delete", "/ai/videos/key", async (ctx) => sendSuccess(ctx, await requireVideoAi(ai).clearVideoProviderApiKey()))
	register("get", "/ai/videos/models", async (ctx) => {
		const config = await requireVideoAi(ai).getVideoConfig()
		try {
			const result = await requireVideoAi(ai).discoverVideoModels()
			return sendSuccess(ctx, { ok: true, ...result, model: config.model, hasApiKey: config.hasApiKey })
		} catch (error) {
			if (error instanceof ApiError) throw error
			return sendSuccess(ctx, { ok: false, provider: config.provider, baseUrl: config.baseUrl, model: config.model, hasApiKey: config.hasApiKey, models: [], code: String(error?.code || "video_model_discovery_failed"), message: String(error?.message || "Video model discovery failed") })
		}
	})
}

function bodyObject(value) {
	if (!value || typeof value !== "object" || Array.isArray(value)) throw new ApiError("VALIDATION_FAILED", "Request body must be an object")
	return value
}

function exactBodyKeys(body, allowed) {
	if (Object.keys(body).some((key) => !allowed.includes(key))) throw new ApiError("VALIDATION_FAILED", "Request body contains unsupported fields")
}

function exactQueryKeys(query, allowed, label, hasDuplicateQueryKeys = false) {
	if (hasDuplicateQueryKeys || Object.keys(query ?? {}).some((key) => !allowed.includes(key))) throw new ApiError("VALIDATION_FAILED", `${label} contains unsupported query fields`)
}

function registerAiRoute(router, method, path, handler) {
	const route = `${method.toUpperCase()} ${path}`
	const register = router[method]
	if (typeof register !== "function") throw new TypeError(`AI router does not support ${method.toUpperCase()}`)
	register.call(router, path, async (ctx) => {
		exactQueryKeys(ctx.query, AI_QUERY_FIELDS.get(route) ?? [], route, ctx.hasDuplicateQueryKeys)
		return handler(ctx)
	})
}

export function validateHatchRunId(value) {
	if (typeof value !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(value)) throw new ApiError("VALIDATION_FAILED", "runId is invalid")
	return value
}

export function validateHatchConfig(value) {
	const config = bodyObject(value)
	const fields = new Set(["enabled", "configMode", "provider", "baseUrl", "model", "requireIdentityReviewBeforeActions", "budgets"])
	if (Object.keys(config).some((key) => !fields.has(key))) throw new ApiError("VALIDATION_FAILED", "Hatch config contains unsupported fields")
	for (const key of ["enabled", "requireIdentityReviewBeforeActions"]) if (config[key] !== undefined && typeof config[key] !== "boolean") throw new ApiError("VALIDATION_FAILED", "Hatch config " + key + " is invalid")
	if (config.configMode !== undefined && !["follow-chat", "override"].includes(config.configMode)) throw new ApiError("VALIDATION_FAILED", "Hatch configMode is invalid")
	for (const key of ["provider", "baseUrl", "model"]) if (config[key] !== undefined && (typeof config[key] !== "string" || config[key].length > 2000)) throw new ApiError("VALIDATION_FAILED", "Hatch config " + key + " is invalid")
	if (config.budgets !== undefined) {
		const limits = { maxIdentityRegenerations: [0, 10], maxActionAttemptsPerAction: [1, 20], maxEvaluationAttemptsPerArtifact: [1, 10], maxEvaluatorCalls: [1, 400], maxProviderCalls: [1, 400], maxElapsedMs: [1000, 86400000], maxEstimatedCost: [0.01, 100000] }
		if (!config.budgets || typeof config.budgets !== "object" || Array.isArray(config.budgets) || Object.keys(config.budgets).some((key) => !Object.hasOwn(limits, key))) throw new ApiError("VALIDATION_FAILED", "Hatch budgets are invalid")
		for (const [key, [min, max]] of Object.entries(limits)) {
			const entry = config.budgets[key]
			if (key === "maxEvaluatorCalls" && entry !== undefined && !Number.isInteger(entry)) throw new ApiError("VALIDATION_FAILED", "Hatch evaluator call budget must be an integer")
			if (entry !== undefined && !(key === "maxEstimatedCost" && entry === null) && (typeof entry !== "number" || !Number.isFinite(entry) || entry < min || entry > max)) throw new ApiError("VALIDATION_FAILED", "Hatch budget " + key + " is invalid")
		}
	}
	return structuredClone(config)
}

export function validateHatchStart(value) {
	const body = bodyObject(value)
	exactBodyKeys(body, ["runId", "mode", "userIntent", "stage", "scope", "workflowEvidence"])
	const runId = validateHatchRunId(body.runId)
	if (body.mode !== undefined && !["single-action", "full-pet"].includes(body.mode)) throw new ApiError("VALIDATION_FAILED", "mode is invalid")
	if (body.stage !== undefined && (typeof body.stage !== "string" || body.stage.length > 80)) throw new ApiError("VALIDATION_FAILED", "stage is invalid")
	if (body.userIntent !== undefined && (typeof body.userIntent !== "string" || body.userIntent.length > 2000)) throw new ApiError("VALIDATION_FAILED", "userIntent is invalid")
	const scope = body.scope === undefined ? {} : bodyObject(body.scope)
	if (Object.keys(scope).some((key) => key !== "actionId") || (scope.actionId !== undefined && (typeof scope.actionId !== "string" || scope.actionId.length > 80))) throw new ApiError("VALIDATION_FAILED", "scope is invalid")
	const evidence = body.workflowEvidence === undefined ? {} : bodyObject(body.workflowEvidence)
	const provider = evidence.provider === undefined ? {} : bodyObject(evidence.provider)
	if (Object.keys(evidence).some((key) => key !== "provider") || Object.keys(provider).some((key) => !["ready", "code", "message", "provider", "model"].includes(key))) throw new ApiError("VALIDATION_FAILED", "workflowEvidence is invalid")
	if (provider.ready !== undefined && typeof provider.ready !== "boolean") throw new ApiError("VALIDATION_FAILED", "workflowEvidence.provider.ready is invalid")
	for (const key of ["code", "message", "provider", "model"]) if (provider[key] !== undefined && (typeof provider[key] !== "string" || provider[key].length > (key === "message" ? 240 : 160))) throw new ApiError("VALIDATION_FAILED", "workflowEvidence.provider." + key + " is invalid")
	return {
		runId,
		...(body.mode === undefined ? {} : { mode: body.mode }),
		...(body.userIntent === undefined ? {} : { userIntent: body.userIntent }),
		...(body.stage === undefined ? {} : { stage: body.stage }),
		scope: structuredClone(scope),
		workflowEvidence: { provider: structuredClone(provider) },
	}
}
